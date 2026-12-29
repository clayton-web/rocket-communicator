package com.aicommunication.assistant.messages

import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.network.ownerApiMoshi
import java.util.UUID

/**
 * Owner Google Messages Review with Rocket via the shared A9.1 networking stack (D181).
 *
 * Review POSTs one explicitly selected eligible occurrence. It creates no Task, assignment,
 * capability, or SMS side effect. Notification arrival never calls this repository.
 */
class MessagesOwnerRepository(
    executor: OwnerApiExecutor
) : OwnerApiRepository(executor) {
    private val reviewRequestAdapter =
        ownerApiMoshi().adapter(MessagesReviewRequestWire::class.java)
    private val intakeRequestAdapter =
        ownerApiMoshi().adapter(MessagesIntakeRequestWire::class.java)
    private val decisionRequestAdapter =
        ownerApiMoshi().adapter(CommunicationsAttentionDecisionRequestWire::class.java)

    suspend fun createReview(
        idempotencyKey: String,
        sourceOccurrenceId: String,
        selectedText: String,
        observedAt: String
    ): OwnerApiResult<MessagesReviewResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/messages/reviews",
        clazz = MessagesReviewResponseWire::class.java,
        jsonBody =
        reviewRequestAdapter.toJson(
            MessagesReviewRequestWire(
                sourceOccurrenceId = sourceOccurrenceId,
                selectedText = selectedText,
                observedAt = observedAt
            )
        ),
        headers =
        mapOf(
            "Content-Type" to "application/json",
            "Idempotency-Key" to idempotencyKey
        )
    )

    suspend fun createIntake(
        idempotencyKey: String,
        sourceOccurrenceId: String,
        selectedText: String,
        observedAt: String,
        senderLabel: String,
        senderPhone: String?
    ): OwnerApiResult<MessagesIntakeResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/messages/intake",
        clazz = MessagesIntakeResponseWire::class.java,
        jsonBody =
        intakeRequestAdapter.toJson(
            MessagesIntakeRequestWire(
                sourceOccurrenceId = sourceOccurrenceId,
                selectedText = selectedText,
                observedAt = observedAt,
                senderLabel = senderLabel,
                senderPhone = senderPhone
            )
        ),
        headers =
        mapOf(
            "Content-Type" to "application/json",
            "Idempotency-Key" to idempotencyKey
        )
    )

    suspend fun listAttention(): OwnerApiResult<CommunicationsAttentionListWire> =
        get("/api/v1/attention/communications", CommunicationsAttentionListWire::class.java)

    suspend fun decideAttention(
        communicationEventId: String,
        decision: String,
        laterUntil: String?
    ): OwnerApiResult<CommunicationsAttentionDecisionResponseWire> = send(
        method = OwnerApiRequest.Method.POST,
        path = "/api/v1/attention/communications/decisions",
        clazz = CommunicationsAttentionDecisionResponseWire::class.java,
        jsonBody =
        decisionRequestAdapter.toJson(
            CommunicationsAttentionDecisionRequestWire(
                communicationEventId = communicationEventId,
                decision = decision,
                laterUntil = laterUntil
            )
        ),
        headers = mapOf("Content-Type" to "application/json")
    )

    companion object {
        /** Messages-review-specific namespace; satisfies the contracted Idempotency-Key format. */
        fun newIdempotencyKey(): String = "messages-review-${UUID.randomUUID()}"

        fun newIntakeIdempotencyKey(): String = "messages-intake-${UUID.randomUUID()}"
    }
}
