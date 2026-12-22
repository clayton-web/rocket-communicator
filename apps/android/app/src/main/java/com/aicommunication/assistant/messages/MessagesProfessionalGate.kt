package com.aicommunication.assistant.messages

import com.aicommunication.assistant.tasks.RecipientWire

/**
 * Device-local professional authorization before automatic upload.
 *
 * Known non-personal Recipients may upload. Unknown senders upload only when a
 * professional, urgency, or sensitive keyword matches. Ambiguous unknown-sender
 * texts stay on device. Mirrors the server `decideMessagesIntake` persist rule.
 */
object MessagesProfessionalGate {
    private val professionalKeywords =
        listOf(
            "tenant",
            "tenants",
            "unit",
            "showing",
            "offer",
            "strata",
            "lease",
            "listing",
            "closing",
            "inspection",
            "viewing",
            "lockbox",
            "mls",
            "commission",
            "buyer",
            "seller",
            "landlord",
            "rent",
            "maintenance",
            "repair",
            "leak",
            "invoice",
            "vendor",
            "contractor"
        )
    private val urgencyKeywords =
        listOf(
            "urgent",
            "asap",
            "immediately",
            "emergency",
            "eviction",
            "arrears",
            "notice to vacate",
            "legal notice",
            "court",
            "overdue"
        )
    private val sensitiveKeywords =
        listOf(
            "eviction",
            "arrears",
            "deposit",
            "rtb",
            "legal",
            "lawsuit",
            "termination"
        )

    fun isAuthorizedForUpload(
        senderLabel: String,
        senderPhone: String?,
        text: String,
        recipients: List<RecipientWire>
    ): Boolean {
        if (MessagesPersonalFilter.isKnownPersonal(senderLabel, senderPhone, recipients)) {
            return false
        }
        if (matchesKnownProfessional(senderLabel, senderPhone, recipients)) {
            return true
        }
        return hasProfessionalSignal(text)
    }

    private fun matchesKnownProfessional(
        senderLabel: String,
        senderPhone: String?,
        recipients: List<RecipientWire>
    ): Boolean {
        val phone = MessagesPhone.normalize(senderPhone) ?: MessagesPhone.normalize(senderLabel)
        val name = senderLabel.trim().lowercase()
        return recipients.any { recipient ->
            val recipientPhone = MessagesPhone.normalize(recipient.phone)
            (phone != null && recipientPhone == phone) ||
                recipient.displayName.trim().lowercase() == name
        }
    }

    private fun hasProfessionalSignal(text: String): Boolean {
        val haystack = text.take(1024)
        return professionalKeywords.any { containsKeyword(haystack, it) } ||
            urgencyKeywords.any { containsKeyword(haystack, it) } ||
            sensitiveKeywords.any { containsKeyword(haystack, it) }
    }

    private fun containsKeyword(haystack: String, keyword: String): Boolean {
        val escaped = Regex.escape(keyword)
        return Regex("(?:^|[^a-z0-9])$escaped(?:$|[^a-z0-9])", RegexOption.IGNORE_CASE)
            .containsMatchIn(haystack)
    }
}
