package com.aicommunication.assistant.messages

import android.content.Context
import android.content.SharedPreferences

/**
 * Owner opt-in for automatic Messages Intelligence intake.
 *
 * Disabled by default. Turning it off is local revocation of automatic upload.
 * Manual D181 review remains available either way.
 */
class MessagesAutomaticIntakeSettings(
    private val prefs: SharedPreferences
) {
    fun isEnabled(): Boolean = prefs.getBoolean(KEY_ENABLED, false)

    fun setEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    companion object {
        const val PREFS_NAME = "aicaa_messages_intelligence"
        const val KEY_ENABLED = "automatic_intake_enabled"

        fun from(context: Context): MessagesAutomaticIntakeSettings =
            MessagesAutomaticIntakeSettings(
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            )
    }
}
