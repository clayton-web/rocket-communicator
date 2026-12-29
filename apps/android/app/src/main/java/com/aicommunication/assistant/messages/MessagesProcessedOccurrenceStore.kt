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
 * Bounded encrypted set of automatic-intake occurrence ids already accepted or dropped.
 *
 * Stores ids only, never message text. Used so notification re-posts, stacked updates,
 * sync retries, and process restarts do not enqueue the same message again. Cleared
 * when automatic intake is turned off or notification access is revoked.
 */
class MessagesProcessedOccurrenceStore private constructor(
    private val prefs: SharedPreferences
) {
    constructor(context: Context) : this(openEncryptedPreferences(context.applicationContext))

    private val adapter =
        ownerApiMoshi().adapter<List<ProcessedMessagesOccurrence>>(
            Types.newParameterizedType(List::class.java, ProcessedMessagesOccurrence::class.java)
        )

    fun contains(sourceOccurrenceId: String, nowMs: Long = System.currentTimeMillis()): Boolean =
        readAll(nowMs).any { it.sourceOccurrenceId == sourceOccurrenceId }

    fun remember(sourceOccurrenceId: String, nowMs: Long = System.currentTimeMillis()) {
        if (sourceOccurrenceId.isBlank()) return
        val current = readAll(nowMs).filterNot { it.sourceOccurrenceId == sourceOccurrenceId }
        val next =
            (
                current +
                    ProcessedMessagesOccurrence(
                        sourceOccurrenceId = sourceOccurrenceId,
                        recordedAt = Instant.ofEpochMilli(nowMs).toString()
                    )
                ).takeLast(MAX_ITEMS)
        writeAll(next)
    }

    fun clear() {
        prefs.edit().remove(KEY).apply()
    }

    private fun readAll(nowMs: Long): List<ProcessedMessagesOccurrence> {
        val raw = prefs.getString(KEY, null) ?: return emptyList()
        val items =
            try {
                adapter.fromJson(raw).orEmpty()
            } catch (_: Exception) {
                emptyList()
            }
        val live = items.filter { it.sourceOccurrenceId.isNotBlank() && !isExpired(it, nowMs) }
            .takeLast(MAX_ITEMS)
        if (live.size != items.size) {
            writeAll(live)
        }
        return live
    }

    private fun writeAll(items: List<ProcessedMessagesOccurrence>) {
        prefs.edit().putString(KEY, adapter.toJson(items)).apply()
    }

    private fun isExpired(item: ProcessedMessagesOccurrence, nowMs: Long): Boolean = try {
        nowMs - Instant.parse(item.recordedAt).toEpochMilli() > TTL_MS
    } catch (_: Exception) {
        true
    }

    companion object {
        internal const val FILE_NAME = "aicaa_messages_intake_processed"
        internal const val KEY = "aicaa.messages.intake.processed.v1"
        const val MAX_ITEMS = 200
        const val TTL_MS = 7L * 24L * 60L * 60L * 1000L

        internal fun forTests(prefs: SharedPreferences) = MessagesProcessedOccurrenceStore(prefs)

        fun inMemory(): MessagesProcessedOccurrenceStore =
            MessagesProcessedOccurrenceStore(InMemoryProcessedPreferences())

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
            FailClosedProcessedPreferences
        }
    }
}

@JsonClass(generateAdapter = false)
internal data class ProcessedMessagesOccurrence(
    @Json(name = "sourceOccurrenceId") val sourceOccurrenceId: String,
    @Json(name = "recordedAt") val recordedAt: String
)

private class InMemoryProcessedPreferences : SharedPreferences {
    private val values = mutableMapOf<String, Any?>()

    override fun getAll(): MutableMap<String, *> = values.toMutableMap()
    override fun getString(key: String?, defValue: String?): String? =
        values[key] as? String ?: defValue
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? {
        val stored = values[key] as? MutableSet<*> ?: return defValues
        return stored.filterIsInstance<String>().toMutableSet()
    }
    override fun getInt(key: String?, defValue: Int): Int = values[key] as? Int ?: defValue
    override fun getLong(key: String?, defValue: Long): Long = values[key] as? Long ?: defValue
    override fun getFloat(key: String?, defValue: Float): Float = values[key] as? Float ?: defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean =
        values[key] as? Boolean ?: defValue
    override fun contains(key: String?): Boolean = values.containsKey(key)
    override fun edit(): SharedPreferences.Editor = InMemoryProcessedEditor(values)
    override fun registerOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
}

private class InMemoryProcessedEditor(
    private val values: MutableMap<String, Any?>
) : SharedPreferences.Editor {
    private val pending = mutableMapOf<String, Any?>()
    private val removals = mutableSetOf<String>()
    private var clearAll = false

    override fun putString(key: String?, value: String?): SharedPreferences.Editor {
        if (key != null) pending[key] = value
        return this
    }
    override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor {
        if (key != null) pending[key] = values
        return this
    }
    override fun putInt(key: String?, value: Int): SharedPreferences.Editor {
        if (key != null) pending[key] = value
        return this
    }
    override fun putLong(key: String?, value: Long): SharedPreferences.Editor {
        if (key != null) pending[key] = value
        return this
    }
    override fun putFloat(key: String?, value: Float): SharedPreferences.Editor {
        if (key != null) pending[key] = value
        return this
    }
    override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor {
        if (key != null) pending[key] = value
        return this
    }
    override fun remove(key: String?): SharedPreferences.Editor {
        if (key != null) removals += key
        return this
    }
    override fun clear(): SharedPreferences.Editor {
        clearAll = true
        return this
    }
    override fun commit(): Boolean {
        apply()
        return true
    }
    override fun apply() {
        if (clearAll) values.clear()
        removals.forEach { values.remove(it) }
        values.putAll(pending)
        pending.clear()
        removals.clear()
        clearAll = false
    }
}

private object FailClosedProcessedPreferences : SharedPreferences {
    override fun getAll(): MutableMap<String, *> = mutableMapOf<String, Any>()
    override fun getString(key: String?, defValue: String?): String? = defValue
    override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
        defValues
    override fun getInt(key: String?, defValue: Int): Int = defValue
    override fun getLong(key: String?, defValue: Long): Long = defValue
    override fun getFloat(key: String?, defValue: Float): Float = defValue
    override fun getBoolean(key: String?, defValue: Boolean): Boolean = defValue
    override fun contains(key: String?): Boolean = false
    override fun edit(): SharedPreferences.Editor = FailClosedProcessedEditor
    override fun registerOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(
        listener: SharedPreferences.OnSharedPreferenceChangeListener?
    ) = Unit
}

private object FailClosedProcessedEditor : SharedPreferences.Editor {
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
