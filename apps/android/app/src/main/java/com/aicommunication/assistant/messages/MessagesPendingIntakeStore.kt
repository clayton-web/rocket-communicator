package com.aicommunication.assistant.messages

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.aicommunication.assistant.network.ownerApiMoshi
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Types
import java.time.Instant

/**
 * Bounded encrypted retry queue for automatic Messages intake.
 *
 * At most 25 items, 24-hour TTL, no archive. Cleared on successful upload, when
 * the Owner turns automatic intake off, or when notification access is revoked.
 * A repeated occurrence keeps the original idempotency key.
 */
class MessagesPendingIntakeStore private constructor(
    private val prefs: SharedPreferences
) {
    constructor(context: Context) : this(openEncryptedPreferences(context.applicationContext))

    private val adapter =
        ownerApiMoshi().adapter<List<PendingMessagesIntake>>(
            Types.newParameterizedType(List::class.java, PendingMessagesIntake::class.java)
        )

    fun readAll(nowMs: Long = System.currentTimeMillis()): List<PendingMessagesIntake> {
        val raw = prefs.getString(KEY, null) ?: return emptyList()
        val items =
            try {
                adapter.fromJson(raw).orEmpty()
            } catch (_: Exception) {
                emptyList()
            }
        val live = items.filter { it.isUsable() && !isExpired(it, nowMs) }.take(MAX_ITEMS)
        if (live.size != items.size) {
            writeAll(live)
        }
        return live
    }

    fun enqueue(item: PendingMessagesIntake, nowMs: Long = System.currentTimeMillis()) {
        val current = readAll(nowMs)
        if (current.any { it.sourceOccurrenceId == item.sourceOccurrenceId }) {
            return
        }
        writeAll((current + item).takeLast(MAX_ITEMS))
    }

    fun remove(sourceOccurrenceId: String, nowMs: Long = System.currentTimeMillis()) {
        writeAll(readAll(nowMs).filterNot { it.sourceOccurrenceId == sourceOccurrenceId })
    }

    fun clear() {
        prefs.edit().remove(KEY).apply()
    }

    private fun writeAll(items: List<PendingMessagesIntake>) {
        prefs.edit().putString(KEY, adapter.toJson(items)).apply()
    }

    private fun isExpired(item: PendingMessagesIntake, nowMs: Long): Boolean = try {
        nowMs - Instant.parse(item.createdAt).toEpochMilli() > TTL_MS
    } catch (_: Exception) {
        true
    }

    companion object {
        internal const val FILE_NAME = "aicaa_messages_intake_pending"
        internal const val KEY = "aicaa.messages.intake.pending.v1"
        const val MAX_ITEMS = 25
        const val TTL_MS = 24L * 60L * 60L * 1000L

        internal fun forTests(prefs: SharedPreferences) = MessagesPendingIntakeStore(prefs)

        private fun openEncryptedPreferences(context: Context): SharedPreferences = try {
            EncryptedSharedPreferences.create(
                context,
                FILE_NAME,
                MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build(),
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            FailClosedIntakePreferences
        }
    }
}

@JsonClass(generateAdapter = false)
data class PendingMessagesIntake(
    @Json(name = "idempotencyKey") val idempotencyKey: String,
    @Json(name = "sourceOccurrenceId") val sourceOccurrenceId: String,
    @Json(name = "selectedText") val selectedText: String,
    @Json(name = "observedAt") val observedAt: String,
    @Json(name = "senderLabel") val senderLabel: String,
    @Json(name = "senderPhone") val senderPhone: String? = null,
    @Json(name = "createdAt") val createdAt: String
) {
    fun isUsable(): Boolean = idempotencyKey.isNotBlank() &&
        sourceOccurrenceId.isNotBlank() &&
        selectedText.isNotBlank() &&
        observedAt.isNotBlank() &&
        senderLabel.isNotBlank()

    override fun toString(): String = "PendingMessagesIntake(idempotencyKey=$idempotencyKey, " +
        "sourceOccurrenceId=$sourceOccurrenceId, observedAt=$observedAt, " +
        "createdAt=$createdAt, selectedText=<redacted>)"
}

private object FailClosedIntakePreferences : SharedPreferences {
    override fun getAll(): MutableMap<String, *> = mutableMapOf<String, Any>()
    override fun getString(key: String?, defValue: String?): String? = defValue
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
        defValues
    override fun getInt(key: String?, defValue: Int): Int = defValue
    override fun getLong(key: String?, defValue: Long): Long = defValue
    override fun getFloat(key: String?, defValue: Float): Float = defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean = defValue
    override fun contains(key: String?): Boolean = false
    override fun edit(): SharedPreferences.Editor = FailClosedIntakeEditor
    override fun registerOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
}

private object FailClosedIntakeEditor : SharedPreferences.Editor {
    override fun putString(key: String?, value: String?): SharedPreferences.Editor = this
    override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor =
        this
    override fun putInt(key: String?, value: Int): SharedPreferences.Editor = this
    override fun putLong(key: String?, value: Long): SharedPreferences.Editor = this
    override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = this
    override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = this
    override fun remove(key: String?): SharedPreferences.Editor = this
    override fun clear(): SharedPreferences.Editor = this
    override fun commit(): Boolean = true
    override fun apply() = Unit
}
