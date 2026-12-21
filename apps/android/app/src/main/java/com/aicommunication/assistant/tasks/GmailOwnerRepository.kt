package com.aicommunication.assistant.tasks

import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.network.ownerApiMoshi
import java.util.UUID

/**
 * Gmail Owner APIs via the shared A9.1 networking stack.
 *
 * Connection status remains the A9.3 handoff gate. Intake list and Review with Rocket are S7
 * (D179): they create no Task, assignment, capability, or email side effect.
 */
class GmailOwnerRepository(
    executor: OwnerApiExecutor
) : OwnerApiRepository(executor) {
    private val reviewRequestAdapter = ownerApiMoshi().adapter(GmailReviewRequestWire::class.java)
    private val exclusionRequestAdapter =
        ownerApiMoshi().adapter(CreateGmailSenderExclusionRequestWire::class.java)
    private val decisionRequestAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceDecisionRequestWire::class.java)
    private val correctionRequestAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceCorrectionRequestWire::class.java)
    private val instructionRequestAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceInstructionRequestWire::class.java)
    private val replyRequestAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceReplyRequestWire::class.java)
    private val forwardPrepareAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceForwardPrepareRequestWire::class.java)
    private val forwardSendAdapter =
        ownerApiMoshi().adapter(EmailIntelligenceForwardSendRequestWire::class.java)

    suspend fun getConnection(): OwnerApiResult<GmailConnectionWire> =
        get("/api/v1/gmail/connection", GmailConnectionWire::class.java)

    suspend fun listIntake(
        cursor: String? = null,
        limit: Int = DEFAULT_INTAKE_LIMIT
    ): OwnerApiResult<GmailIntakePageWire> {
        val path =
            buildString {
                append("/api/v1/gmail/intake?limit=")
                append(limit)
                if (!cursor.isNullOrBlank()) {
                    append("&cursor=")
                    append(cursor)
                }
            }
        return get(path, GmailIntakePageWire::class.java)
    }

    suspend fun createReview(
        idempotencyKey: String,
        communicationEventId: String
    ): OwnerApiResult<GmailReviewResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/reviews",
        clazz = GmailReviewResponseWire::class.java,
        jsonBody =
        reviewRequestAdapter.toJson(GmailReviewRequestWire(communicationEventId)),
        headers =
        mapOf(
            "Content-Type" to "application/json",
            "Idempotency-Key" to idempotencyKey
        )
    )

    suspend fun excludeSender(
        communicationEventId: String
    ): OwnerApiResult<GmailSenderExclusionWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/sender-exclusions",
        clazz = GmailSenderExclusionWire::class.java,
        jsonBody =
        exclusionRequestAdapter.toJson(
            CreateGmailSenderExclusionRequestWire(communicationEventId)
        ),
        headers = mapOf("Content-Type" to "application/json")
    )

    suspend fun removeSenderExclusion(
        exclusionId: String
    ): OwnerApiResult<GmailSenderExclusionWire> = send(
        method = OwnerApiRequest.Method.DELETE,
        path = "/api/v1/gmail/sender-exclusions/$exclusionId",
        clazz = GmailSenderExclusionWire::class.java
    )

    suspend fun listEmailIntelligenceReview(
        cursor: String? = null,
        limit: Int = DEFAULT_INTAKE_LIMIT
    ): OwnerApiResult<GmailIntakePageWire> {
        val path =
            buildString {
                append("/api/v1/gmail/intelligence/review?limit=")
                append(limit)
                if (!cursor.isNullOrBlank()) {
                    append("&cursor=")
                    append(cursor)
                }
            }
        return get(path, GmailIntakePageWire::class.java)
    }

    suspend fun recordEmailIntelligenceDecision(
        communicationEventId: String,
        decision: String,
        laterUntil: String? = null
    ): OwnerApiResult<EmailIntelligenceDecisionResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/decisions",
        clazz = EmailIntelligenceDecisionResponseWire::class.java,
        jsonBody =
        decisionRequestAdapter.toJson(
            EmailIntelligenceDecisionRequestWire(
                communicationEventId = communicationEventId,
                decision = decision,
                laterUntil = laterUntil
            )
        ),
        headers = mapOf("Content-Type" to "application/json")
    )

    suspend fun correctEmailIntelligenceClassification(
        communicationEventId: String,
        category: String,
        attentionLevel: String
    ): OwnerApiResult<EmailIntelligenceDecisionResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/corrections",
        clazz = EmailIntelligenceDecisionResponseWire::class.java,
        jsonBody =
        correctionRequestAdapter.toJson(
            EmailIntelligenceCorrectionRequestWire(
                communicationEventId = communicationEventId,
                category = category,
                attentionLevel = attentionLevel
            )
        ),
        headers = mapOf("Content-Type" to "application/json")
    )

    suspend fun listEmailIntelligenceHistory(
        communicationEventId: String
    ): OwnerApiResult<EmailIntelligenceHistoryWire> = get(
        "/api/v1/gmail/intelligence/review/$communicationEventId/history",
        EmailIntelligenceHistoryWire::class.java
    )

    suspend fun listEmailIntelligenceAttachments(
        communicationEventId: String
    ): OwnerApiResult<EmailIntelligenceAttachmentListWire> = get(
        "/api/v1/gmail/intelligence/review/$communicationEventId/attachments",
        EmailIntelligenceAttachmentListWire::class.java
    )

    suspend fun downloadEmailIntelligenceAttachment(
        communicationEventId: String,
        attachmentId: String
    ): OwnerApiResult<ByteArray> = executor.executeBytes(
        OwnerApiRequest(
            method = OwnerApiRequest.Method.GET,
            path =
            "/api/v1/gmail/intelligence/review/$communicationEventId/attachments/" +
                attachmentId
        )
    )

    suspend fun getEmailIntelligenceSuggestedReply(
        communicationEventId: String
    ): OwnerApiResult<EmailIntelligenceSuggestedReplyWire> = get(
        "/api/v1/gmail/intelligence/review/$communicationEventId/suggested-reply",
        EmailIntelligenceSuggestedReplyWire::class.java
    )

    suspend fun regenerateEmailIntelligenceSuggestedReply(
        communicationEventId: String,
        instruction: String
    ): OwnerApiResult<EmailIntelligenceSuggestedReplyWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/review/$communicationEventId/suggested-reply",
        clazz = EmailIntelligenceSuggestedReplyWire::class.java,
        jsonBody =
        instructionRequestAdapter.toJson(EmailIntelligenceInstructionRequestWire(instruction)),
        headers = mapOf("Content-Type" to "application/json")
    )

    suspend fun sendEmailIntelligenceReply(
        communicationEventId: String,
        body: String,
        suggestedBody: String?,
        toAddress: String,
        preparedToAddress: String,
        idempotencyKey: String
    ): OwnerApiResult<EmailIntelligenceSendResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/review/$communicationEventId/reply",
        clazz = EmailIntelligenceSendResponseWire::class.java,
        jsonBody =
        replyRequestAdapter.toJson(
            EmailIntelligenceReplyRequestWire(
                body = body,
                suggestedBody = suggestedBody,
                toAddress = toAddress,
                preparedToAddress = preparedToAddress
            )
        ),
        headers =
        mapOf(
            "Content-Type" to "application/json",
            "Idempotency-Key" to idempotencyKey
        ),
        readTimeoutSeconds = EI_SEND_READ_TIMEOUT_SECONDS
    )

    suspend fun prepareEmailIntelligenceForward(
        communicationEventId: String,
        kind: String,
        recipientEmail: String?,
        ownerIntro: String?
    ): OwnerApiResult<EmailIntelligenceForwardPreviewWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/review/$communicationEventId/forward/prepare",
        clazz = EmailIntelligenceForwardPreviewWire::class.java,
        jsonBody =
        forwardPrepareAdapter.toJson(
            EmailIntelligenceForwardPrepareRequestWire(
                kind = kind,
                recipientEmail = recipientEmail,
                ownerIntro = ownerIntro
            )
        ),
        headers = mapOf("Content-Type" to "application/json")
    )

    suspend fun sendEmailIntelligenceForward(
        communicationEventId: String,
        kind: String,
        recipientEmail: String,
        ownerIntro: String,
        suggestedIntro: String?,
        idempotencyKey: String
    ): OwnerApiResult<EmailIntelligenceSendResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/gmail/intelligence/review/$communicationEventId/forward",
        clazz = EmailIntelligenceSendResponseWire::class.java,
        jsonBody =
        forwardSendAdapter.toJson(
            EmailIntelligenceForwardSendRequestWire(
                kind = kind,
                recipientEmail = recipientEmail,
                ownerIntro = ownerIntro,
                suggestedIntro = suggestedIntro
            )
        ),
        headers =
        mapOf(
            "Content-Type" to "application/json",
            "Idempotency-Key" to idempotencyKey
        ),
        readTimeoutSeconds = EI_SEND_READ_TIMEOUT_SECONDS
    )

    companion object {
        const val DEFAULT_INTAKE_LIMIT = 25

        /** Longer than the 30 s Gmail send timeout so the client can observe the server outcome. */
        const val EI_SEND_READ_TIMEOUT_SECONDS = 45L

        /** Gmail-review-specific namespace; satisfies the contracted Idempotency-Key format. */
        fun newIdempotencyKey(): String = "gmail-review-${UUID.randomUUID()}"

        fun newSendIdempotencyKey(): String = "gmail-ei-send-${UUID.randomUUID()}"
    }
}

fun GmailConnectionWire.isConnected(): Boolean = status.equals("connected", ignoreCase = true)

fun GmailConnectionWire.needsSendReconsent(): Boolean {
    if (!isConnected()) return false
    if (requiresSendReconsent == true) return true
    if (canSend == false) return true
    return false
}

fun GmailConnectionWire.canHandoffSend(): Boolean = isConnected() && !needsSendReconsent()
