package com.aicommunication.assistant.tasks

import com.aicommunication.assistant.capture.TaskSuggestionWire
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Hand-written Gmail intake/review wire DTOs (S7, D179).
 *
 * Generated [com.aicommunication.assistant.contracts.models.GmailReviewResponse] embeds the
 * polymorphic [com.aicommunication.assistant.contracts.models.TaskSuggestion] tree, which Moshi
 * cannot decode without a custom adapter stack. Review proposals therefore reuse the existing
 * [TaskSuggestionWire] shape already proven against manual capture.
 *
 * Intake items stay narrow: enough to select a message and Review with Rocket, not a
 * communication-event browser.
 */
@JsonClass(generateAdapter = false)
data class GmailIntakeItemWire(
    @Json(name = "id")
    val id: String,
    @Json(name = "fromAddress")
    val fromAddress: String,
    @Json(name = "receivedAt")
    val receivedAt: String,
    @Json(name = "subject")
    val subject: String? = null,
    @Json(name = "snippet")
    val snippet: String? = null,
    @Json(name = "category")
    val category: String? = null,
    @Json(name = "attentionLevel")
    val attentionLevel: String? = null,
    @Json(name = "state")
    val state: String? = null,
    @Json(name = "laterUntil")
    val laterUntil: String? = null,
    @Json(name = "inboxEligible")
    val inboxEligible: Boolean? = null,
    @Json(name = "hasAttachments")
    val hasAttachments: Boolean? = null,
    @Json(name = "threadMessageCount")
    val threadMessageCount: Int? = null
)

@JsonClass(generateAdapter = false)
data class GmailIntakePageWire(
    @Json(name = "items")
    val items: List<GmailIntakeItemWire> = emptyList(),
    @Json(name = "nextCursor")
    val nextCursor: String? = null,
    @Json(name = "sendingEnabled")
    val sendingEnabled: Boolean? = null
)

@JsonClass(generateAdapter = false)
data class GmailReviewRequestWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String
)

@JsonClass(generateAdapter = false)
data class GmailReviewResponseWire(
    @Json(name = "idempotentReplay")
    val idempotentReplay: Boolean,
    @Json(name = "interpretedAt")
    val interpretedAt: String,
    /** 0..10 canonical pending proposals; an empty list is truthful success, not a failure. */
    @Json(name = "taskSuggestions")
    val taskSuggestions: List<TaskSuggestionWire>
)

internal fun GmailIntakeItemWire.reviewSourceText(): String = subject?.takeIf { it.isNotBlank() }
    ?: snippet?.takeIf { it.isNotBlank() }
    ?: fromAddress

@JsonClass(generateAdapter = false)
data class CreateGmailSenderExclusionRequestWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String
)

@JsonClass(generateAdapter = false)
data class GmailSenderExclusionWire(
    @Json(name = "id")
    val id: String,
    @Json(name = "createdAt")
    val createdAt: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceDecisionRequestWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String,
    @Json(name = "decision")
    val decision: String,
    @Json(name = "laterUntil")
    val laterUntil: String? = null
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceCorrectionRequestWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String,
    @Json(name = "category")
    val category: String,
    @Json(name = "attentionLevel")
    val attentionLevel: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceDecisionResponseWire(
    @Json(name = "id")
    val id: String,
    @Json(name = "state")
    val state: String,
    @Json(name = "laterUntil")
    val laterUntil: String? = null,
    @Json(name = "category")
    val category: String,
    @Json(name = "attentionLevel")
    val attentionLevel: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceHistoryMessageWire(
    @Json(name = "id")
    val id: String,
    @Json(name = "fromAddress")
    val fromAddress: String,
    @Json(name = "receivedAt")
    val receivedAt: String,
    @Json(name = "subject")
    val subject: String? = null,
    @Json(name = "snippet")
    val snippet: String? = null,
    @Json(name = "excerpt")
    val excerpt: String? = null,
    @Json(name = "excerptAvailable")
    val excerptAvailable: Boolean = false,
    @Json(name = "hasAttachments")
    val hasAttachments: Boolean = false
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceHistoryWire(
    @Json(name = "threadId")
    val threadId: String,
    @Json(name = "messages")
    val messages: List<EmailIntelligenceHistoryMessageWire> = emptyList()
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceAttachmentItemWire(
    @Json(name = "attachmentId")
    val attachmentId: String,
    @Json(name = "filename")
    val filename: String,
    @Json(name = "mimeType")
    val mimeType: String,
    @Json(name = "sizeBytes")
    val sizeBytes: Long? = null
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceAttachmentListWire(
    @Json(name = "items")
    val items: List<EmailIntelligenceAttachmentItemWire> = emptyList()
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceSuggestedReplyWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String,
    @Json(name = "toAddress")
    val toAddress: String,
    @Json(name = "subject")
    val subject: String,
    @Json(name = "suggestedBody")
    val suggestedBody: String,
    @Json(name = "suggestedHash")
    val suggestedHash: String,
    @Json(name = "suggestionSource")
    val suggestionSource: String = "fallback",
    @Json(name = "fallbackReason")
    val fallbackReason: String? = null,
    @Json(name = "invoiceLikely")
    val invoiceLikely: Boolean = false,
    @Json(name = "accountingRecipient")
    val accountingRecipient: String? = null
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceInstructionRequestWire(
    @Json(name = "instruction")
    val instruction: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceReplyRequestWire(
    @Json(name = "body")
    val body: String,
    @Json(name = "suggestedBody")
    val suggestedBody: String? = null,
    @Json(name = "toAddress")
    val toAddress: String,
    @Json(name = "preparedToAddress")
    val preparedToAddress: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceForwardPrepareRequestWire(
    @Json(name = "kind")
    val kind: String,
    @Json(name = "recipientEmail")
    val recipientEmail: String? = null,
    @Json(name = "ownerIntro")
    val ownerIntro: String? = null
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceForwardPreviewWire(
    @Json(name = "communicationEventId")
    val communicationEventId: String,
    @Json(name = "kind")
    val kind: String,
    @Json(name = "recipientEmail")
    val recipientEmail: String? = null,
    @Json(name = "accountingRecipient")
    val accountingRecipient: String? = null,
    @Json(name = "invoiceLikely")
    val invoiceLikely: Boolean = false,
    @Json(name = "subject")
    val subject: String,
    @Json(name = "ownerIntro")
    val ownerIntro: String,
    @Json(name = "previewText")
    val previewText: String
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceForwardSendRequestWire(
    @Json(name = "kind")
    val kind: String,
    @Json(name = "recipientEmail")
    val recipientEmail: String,
    @Json(name = "ownerIntro")
    val ownerIntro: String,
    @Json(name = "suggestedIntro")
    val suggestedIntro: String? = null
)

@JsonClass(generateAdapter = false)
data class EmailIntelligenceSendResponseWire(
    @Json(name = "id")
    val id: String,
    @Json(name = "status")
    val status: String,
    @Json(name = "providerMessageId")
    val providerMessageId: String? = null,
    @Json(name = "providerThreadId")
    val providerThreadId: String? = null
)
