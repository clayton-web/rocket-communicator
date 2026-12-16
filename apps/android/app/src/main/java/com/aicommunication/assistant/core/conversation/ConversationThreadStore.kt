package com.aicommunication.assistant.core.conversation

import android.content.SharedPreferences

/**
 * Remembers which thread the app opens into. Only the newest request id is kept on the
 * phone; message text stays on the server (90-day retention applies there).
 */
interface ConversationThreadStore {
    fun latestRequestId(): String?

    fun setLatestRequestId(requestId: String?)

    /**
     * The unsent composer text, kept so process death or a closed app does not lose it.
     * App-private storage, excluded from backup with the rest of the app (allowBackup=false).
     */
    fun draft(): String? = null

    fun setDraft(draft: String?) = Unit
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

    override fun draft(): String? = preferences.getString(
        KEY_DRAFT,
        null
    )?.takeIf { it.isNotEmpty() }

    override fun setDraft(draft: String?) {
        preferences.edit().apply {
            if (draft.isNullOrEmpty()) remove(KEY_DRAFT) else putString(KEY_DRAFT, draft)
        }.apply()
    }

    companion object {
        const val PREFERENCES_NAME = "core_conversation"
        private const val KEY_LATEST = "latest_request_id"
        private const val KEY_DRAFT = "composer_draft"
    }
}

class InMemoryConversationThreadStore(
    private var latest: String? = null,
    private var draft: String? = null
) : ConversationThreadStore {
    override fun latestRequestId(): String? = latest

    override fun setLatestRequestId(requestId: String?) {
        latest = requestId
    }

    override fun draft(): String? = draft?.takeIf { it.isNotEmpty() }

    override fun setDraft(draft: String?) {
        this.draft = draft
    }
}
