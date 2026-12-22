package com.aicommunication.assistant.messages

import com.aicommunication.assistant.tasks.RecipientWire

/**
 * Device-local known-personal exclusion before any automatic upload.
 *
 * Recipients labeled personal/family/friend/private are excluded by phone or display name.
 * If the Recipient list cannot be loaded, automatic intake fails closed.
 */
object MessagesPersonalFilter {
    private val personalLabels =
        setOf(
            "personal",
            "family",
            "friend",
            "friends",
            "private",
            "spouse",
            "partner",
            "relative",
            "household"
        )

    fun isKnownPersonal(
        senderLabel: String,
        senderPhone: String?,
        recipients: List<RecipientWire>
    ): Boolean {
        val phone = MessagesPhone.normalize(senderPhone) ?: MessagesPhone.normalize(senderLabel)
        val name = senderLabel.trim().lowercase()
        return recipients.any { recipient ->
            val label = recipient.relationshipLabel?.trim()?.lowercase().orEmpty()
            if (label !in personalLabels) return@any false
            val recipientPhone = MessagesPhone.normalize(recipient.phone)
            (phone != null && recipientPhone == phone) ||
                recipient.displayName.trim().lowercase() == name
        }
    }
}
