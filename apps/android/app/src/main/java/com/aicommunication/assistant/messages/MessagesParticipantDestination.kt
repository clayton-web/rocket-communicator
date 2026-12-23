package com.aicommunication.assistant.messages

/**
 * Fail-closed validation for the Google Messages participant-destination extra.
 *
 * Accepts only one non-blank phone-like value. Blank, multi-participant, or
 * malformed values are treated as absent so eligibility stays MISSING_SENDER.
 */
object MessagesParticipantDestination {
    fun validated(raw: String?): String? {
        val trimmed = raw?.trim()?.ifBlank { null } ?: return null
        if (trimmed.contains(',') || trimmed.contains(';')) return null
        if (trimmed.any { it.isWhitespace() }) return null
        return if (MessagesPhone.normalize(trimmed) != null) trimmed else null
    }
}
