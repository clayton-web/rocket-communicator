package com.aicommunication.assistant.core.conversation

import android.content.SharedPreferences

/**
 * Remembers which thread the app opens into. Only the newest request id is kept on the
 * phone; message text stays on the server (90-day retention applies there).
 */
interface ConversationThreadStore {
    fun latestRequestId(): String?

    fun setLatestRequestId(requestId: String?)
}

class PreferencesConversationThreadStore(
    private val preferences: SharedPreferences
) : ConversationThreadStore {
    override fun latestRequestId(): String? =
        preferences.getString(KEY_LATEST, null)?.takeIf { it.isNotBlank() }

    override fun setLatestRequestId(requestId: String?) {
        preferences.edit().apply {
            if (requestId == null) remove(KEY_LATEST) else putString(KEY_LATEST, requestId)
        }.apply()
    }

    companion object {
        const val PREFERENCES_NAME = "core_conversation"
        private const val KEY_LATEST = "latest_request_id"
    }
}

class InMemoryConversationThreadStore(private var latest: String? = null) :
    ConversationThreadStore {
    override fun latestRequestId(): String? = latest

    override fun setLatestRequestId(requestId: String?) {
        latest = requestId
    }
}
