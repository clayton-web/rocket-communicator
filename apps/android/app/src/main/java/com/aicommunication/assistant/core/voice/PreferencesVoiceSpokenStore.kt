package com.aicommunication.assistant.core.voice

import android.content.SharedPreferences

/** Remembers spoken request ids so polling or recreation does not replay an answer. */
class PreferencesVoiceSpokenStore(
    private val preferences: SharedPreferences
) : VoiceSpokenStore {
    override fun alreadySpoken(requestId: String): Boolean =
        preferences.getStringSet(KEY, emptySet())?.contains(requestId) == true

    override fun markSpoken(requestId: String) {
        val next = (preferences.getStringSet(KEY, emptySet()) ?: emptySet()).toMutableSet()
        next += requestId
        preferences.edit().putStringSet(KEY, next).apply()
    }

    companion object {
        const val PREFERENCES_NAME = "core_voice"
        private const val KEY = "spoken_request_ids"
    }
}
