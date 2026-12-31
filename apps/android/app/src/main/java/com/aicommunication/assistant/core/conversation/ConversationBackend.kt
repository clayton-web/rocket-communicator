package com.aicommunication.assistant.core.conversation

import com.aicommunication.assistant.core.CoreConversationList
import com.aicommunication.assistant.core.CoreConversationPage
import com.aicommunication.assistant.core.CoreEmailDraft
import com.aicommunication.assistant.core.CoreEmailDraftAttachment
import com.aicommunication.assistant.core.CoreEmailDraftState
import com.aicommunication.assistant.core.CoreOwnerRepository
import com.aicommunication.assistant.core.CoreTurnPayload
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.owner.BoundActionFields

/** The Core calls the conversation needs. Production delegates to [CoreOwnerRepository]. */
interface ConversationBackend {
    suspend fun ask(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?
    ): OwnerApiResult<CoreTurnPayload>

    /** An ask with uploaded attachments. Defaults to a plain ask for older fakes. */
    suspend fun askWithAttachments(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?,
        attachmentIds: List<String>
    ): OwnerApiResult<CoreTurnPayload> = ask(idempotencyKey, message, parentRequestId)

    suspend fun readEmailDraft(requestId: String): OwnerApiResult<CoreEmailDraftState> =
        OwnerApiResult.Unexpected("email draft unavailable")

    suspend fun decideEmailDraft(
        requestId: String,
        action: String,
        from: String,
        draft: CoreEmailDraft
    ): OwnerApiResult<CoreEmailDraftState> = OwnerApiResult.Unexpected("email draft unavailable")

    suspend fun saveEmailDraftToGmail(
        requestId: String,
        from: String,
        draft: CoreEmailDraft,
        recreate: Boolean = false
    ): OwnerApiResult<CoreEmailDraftState> = OwnerApiResult.Unexpected("email draft unavailable")

    suspend fun changeEmailDraftAttachment(
        requestId: String,
        from: String,
        action: String,
        key: String,
        draft: CoreEmailDraft,
        replacement: CoreEmailDraftAttachment? = null
    ): OwnerApiResult<CoreEmailDraftState> = OwnerApiResult.Unexpected("email draft unavailable")

    suspend fun state(requestId: String): OwnerApiResult<CoreTurnPayload>

    suspend fun conversation(
        requestId: String,
        cursor: String?
    ): OwnerApiResult<CoreConversationPage>

    suspend fun listConversations(): OwnerApiResult<CoreConversationList> =
        OwnerApiResult.Unexpected("conversation list unavailable")

    suspend fun cancel(idempotencyKey: String, requestId: String): OwnerApiResult<CoreTurnPayload>

    suspend fun confirm(
        approvalId: String,
        actionHash: String,
        action: BoundActionFields,
        ownerPayload: String,
        ownerSignature: ByteArray
    ): OwnerApiResult<CoreTurnPayload>

    suspend fun reject(approvalId: String, actionHash: String): OwnerApiResult<CoreTurnPayload>
}

class CoreConversationBackend(private val repository: CoreOwnerRepository) : ConversationBackend {
    override suspend fun ask(idempotencyKey: String, message: String, parentRequestId: String?) =
        repository.sendAsk(idempotencyKey, message, parentRequestId)

    override suspend fun askWithAttachments(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?,
        attachmentIds: List<String>
    ) = if (attachmentIds.isEmpty()) {
        repository.sendAsk(idempotencyKey, message, parentRequestId)
    } else {
        repository.sendAskWithAttachments(idempotencyKey, message, parentRequestId, attachmentIds)
    }

    override suspend fun readEmailDraft(requestId: String) = repository.readEmailDraft(requestId)

    override suspend fun decideEmailDraft(
        requestId: String,
        action: String,
        from: String,
        draft: CoreEmailDraft
    ) = repository.decideEmailDraft(requestId, action, from, draft)

    override suspend fun saveEmailDraftToGmail(
        requestId: String,
        from: String,
        draft: CoreEmailDraft,
        recreate: Boolean
    ) = repository.saveEmailDraftToGmail(requestId, from, draft, recreate)

    override suspend fun changeEmailDraftAttachment(
        requestId: String,
        from: String,
        action: String,
        key: String,
        draft: CoreEmailDraft,
        replacement: CoreEmailDraftAttachment?
    ) = repository.changeEmailDraftAttachment(requestId, from, action, key, draft, replacement)

    override suspend fun state(requestId: String) = repository.readState(requestId)

    override suspend fun conversation(requestId: String, cursor: String?) =
        repository.readConversation(requestId, cursor)

    override suspend fun listConversations() = repository.listConversations()

    override suspend fun cancel(idempotencyKey: String, requestId: String) =
        repository.sendCancel(idempotencyKey, requestId)

    override suspend fun confirm(
        approvalId: String,
        actionHash: String,
        action: BoundActionFields,
        ownerPayload: String,
        ownerSignature: ByteArray
    ) = repository.confirmSigned(approvalId, actionHash, action, ownerPayload, ownerSignature)

    override suspend fun reject(approvalId: String, actionHash: String) =
        repository.reject(approvalId, actionHash)
}
