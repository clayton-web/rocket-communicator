package com.aicommunication.assistant.core.conversation

import com.aicommunication.assistant.core.CoreConversationItem
import com.aicommunication.assistant.core.CoreConversationList
import com.aicommunication.assistant.core.CoreConversationPage
import com.aicommunication.assistant.core.CoreConversationSummary
import com.aicommunication.assistant.core.CoreHistoryItem
import com.aicommunication.assistant.core.CoreHistoryPage
import com.aicommunication.assistant.core.CoreTurnPayload
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.owner.BoundActionFields

/** Scripted Core backend for conversation tests. Synthetic data only. */
class FakeConversationBackend : ConversationBackend {
    data class AskCall(val key: String, val message: String, val parent: String?)

    val asks = mutableListOf<AskCall>()
    val cancels = mutableListOf<String>()
    val stateReads = mutableListOf<String>()
    val conversationReads = mutableListOf<Pair<String, String?>>()
    val rejects = mutableListOf<String>()
    val confirms = mutableListOf<String>()

    val askResults = ArrayDeque<OwnerApiResult<CoreTurnPayload>>()
    val cancelResults = ArrayDeque<OwnerApiResult<CoreTurnPayload>>()
    val conversationResults = ArrayDeque<OwnerApiResult<CoreConversationPage>>()
    val conversationListResults = ArrayDeque<OwnerApiResult<CoreConversationList>>()
    var conversationListReads = 0
    val decisionResults = ArrayDeque<OwnerApiResult<CoreTurnPayload>>()

    /** State reads per request id; the last entry repeats. */
    val states = mutableMapOf<String, ArrayDeque<OwnerApiResult<CoreTurnPayload>>>()

    fun stateSequence(id: String, vararg results: OwnerApiResult<CoreTurnPayload>) {
        states[id] = ArrayDeque(results.toList())
    }

    override suspend fun ask(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?
    ): OwnerApiResult<CoreTurnPayload> {
        asks += AskCall(idempotencyKey, message, parentRequestId)
        return askResults.removeFirstOrNull() ?: OwnerApiResult.Unexpected("no scripted ask")
    }

    override suspend fun state(requestId: String): OwnerApiResult<CoreTurnPayload> {
        stateReads += requestId
        val queue = states[requestId] ?: return OwnerApiResult.Unexpected("no scripted state")
        return if (queue.size > 1) queue.removeFirst() else queue.first()
    }

    override suspend fun conversation(
        requestId: String,
        cursor: String?
    ): OwnerApiResult<CoreConversationPage> {
        conversationReads += requestId to cursor
        return conversationResults.removeFirstOrNull()
            ?: OwnerApiResult.Unexpected("no scripted page")
    }

    override suspend fun listConversations(): OwnerApiResult<CoreConversationList> {
        conversationListReads += 1
        return conversationListResults.removeFirstOrNull()
            ?: OwnerApiResult.Success(CoreConversationList(emptyList()))
    }

    override suspend fun cancel(
        idempotencyKey: String,
        requestId: String
    ): OwnerApiResult<CoreTurnPayload> {
        cancels += requestId
        return cancelResults.removeFirstOrNull()
            ?: OwnerApiResult.Success(payload("cancel-of-$requestId", "completed"))
    }

    override suspend fun confirm(
        approvalId: String,
        actionHash: String,
        action: BoundActionFields,
        ownerPayload: String,
        ownerSignature: ByteArray
    ): OwnerApiResult<CoreTurnPayload> {
        confirms += approvalId
        return decisionResults.removeFirstOrNull()
            ?: OwnerApiResult.Unexpected("no scripted decision")
    }

    override suspend fun reject(
        approvalId: String,
        actionHash: String
    ): OwnerApiResult<CoreTurnPayload> {
        rejects += approvalId
        return decisionResults.removeFirstOrNull()
            ?: OwnerApiResult.Unexpected("no scripted decision")
    }

    companion object {
        fun payload(
            id: String,
            status: String,
            answer: String? = null,
            parent: String? = null,
            history: List<String> = emptyList()
        ) = CoreTurnPayload(
            requestId = id,
            status = status,
            workflowId = "step6.readonly",
            answer = answer,
            parentRequestId = parent,
            created = true,
            history = CoreHistoryPage(
                history.map {
                    CoreHistoryItem(it, "completed", "step6.readonly", "2026-12-15T23:00:00.000Z")
                }
            )
        )

        fun item(
            id: String,
            status: String,
            message: String?,
            answer: String?,
            parent: String? = null,
            kind: String = "ask",
            retained: Boolean = true
        ) = CoreConversationItem(
            requestId = id,
            parentRequestId = parent,
            createdAt = "2026-12-15T23:00:00.000Z",
            status = status,
            kind = kind,
            workflowId = "step6.readonly",
            message = message,
            answer = answer,
            textRetained = retained
        )

        fun summary(
            id: String,
            preview: String?,
            updatedAt: String = "2026-12-15T23:00:00.000Z",
            retained: Boolean = true
        ) = CoreConversationSummary(
            requestId = id,
            updatedAt = updatedAt,
            preview = preview,
            textRetained = retained
        )
    }
}
