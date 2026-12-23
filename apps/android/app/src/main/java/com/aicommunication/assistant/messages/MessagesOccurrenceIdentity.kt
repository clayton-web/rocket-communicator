package com.aicommunication.assistant.messages

import java.security.MessageDigest

/**
 * Per-message automatic-intake identity.
 *
 * Google Messages reuses [StatusBarNotification.key] for a conversation, so the raw
 * notification key cannot identify one message. MessagingStyle timestamps distinguish
 * identical consecutive text. The persisted id is a one-way digest so message text is
 * not stored in `sourceOccurrenceId`. Manual Review still uses the notification key.
 */
object MessagesOccurrenceIdentity {
    const val PREFIX = "mi1_"
    const val MAX_LENGTH = 128

    fun from(observation: MessagesNotificationObservation, displayText: String): String {
        val message = observation.messages.singleOrNull()
        val canonical =
            if (message != null && message.timestampMs > 0L) {
                listOf(
                    "v=1",
                    "key=${observation.notificationKey}",
                    "ts=${message.timestampMs}",
                    "text=$displayText",
                    "sender=${message.senderName.orEmpty()}",
                    "ordinal=${message.ordinal}"
                ).joinToString("\n")
            } else {
                listOf(
                    "v=1-fallback",
                    "key=${observation.notificationKey}",
                    "text=$displayText"
                ).joinToString("\n")
            }
        val digest = sha256Hex(canonical)
        val id = PREFIX + digest
        return if (id.length <= MAX_LENGTH) id else id.take(MAX_LENGTH)
    }

    private fun sha256Hex(value: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    }
}
