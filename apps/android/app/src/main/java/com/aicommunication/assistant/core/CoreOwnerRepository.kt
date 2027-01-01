package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.owner.BoundActionFields
import com.aicommunication.assistant.owner.S2ActionDigest
import com.aicommunication.assistant.owner.actionPresentation
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * Owner Core calls through the shared [com.aicommunication.assistant.network.OwnerApiExecutor].
 * No second HTTP stack.
 */
data class S2PendingAction(
    val actionId: String? = null,
    val method: String? = null,
    val url: String? = null,
    val host: String? = null,
    val bodySha256: String? = null,
    val contentType: String? = null,
    val cookieSha256: String? = null,
    val cost: String? = null,
    val digest: String? = null,
    val expiresAtEpochMs: Long? = null,
    val nonce: String? = null
)

data class CorePendingApproval(
    val approvalId: String? = null,
    val summary: String? = null,
    val expiresAt: String? = null,
    val actionHash: String? = null,
    val s2: S2PendingAction? = null
)

data class CoreSpend(
    val committed: Double? = null,
    val calculated: Double? = null,
    val countedAgainstCeiling: Double? = null,
    val measurementClass: String? = null
)

/** One row of the organization history page. It carries no message text. */
data class CoreHistoryItem(
    val id: String? = null,
    val status: String? = null,
    val workflowId: String? = null,
    val createdAt: String? = null
)

data class CoreHistoryPage(
    val items: List<CoreHistoryItem>? = null
)

/** One turn of GET /api/v1/core/conversation (actor-scoped, newest first). */
/** One attachment on a conversation turn (contracts CoreAttachment). */
data class CoreAttachmentSummary(
    val attachmentId: String? = null,
    val kind: String? = null,
    val contentType: String? = null,
    val byteSize: Long? = null,
    val fileName: String? = null,
    val origin: String? = null,
    val producer: String? = null,
    val available: Boolean? = null
)

data class CoreConversationItem(
    val requestId: String? = null,
    val parentRequestId: String? = null,
    val createdAt: String? = null,
    val status: String? = null,
    val kind: String? = null,
    val workflowId: String? = null,
    val message: String? = null,
    val answer: String? = null,
    val textRetained: Boolean? = null,
    val outcomeKind: String? = null,
    val errorClass: String? = null,
    val attachments: List<CoreAttachmentSummary>? = null,
    val hasEmailDraft: Boolean? = null
)

data class CoreConversationPage(
    val items: List<CoreConversationItem>? = null,
    val nextCursor: String? = null
)

data class CoreConversationSummary(
    val requestId: String? = null,
    val updatedAt: String? = null,
    val preview: String? = null,
    val textRetained: Boolean? = null
)

data class CoreConversationList(
    val items: List<CoreConversationSummary>? = null
)

data class PresentedCoreVisibility(
    val statusLine: String,
    val detail: String?,
    val showApprovalActions: Boolean
)

fun boundActionOf(
    pending: S2PendingAction?,
    nowEpochMs: Long = System.currentTimeMillis()
): BoundActionFields? {
    if (pending == null) return null
    val actionId = pending.actionId ?: return null
    val method = pending.method ?: return null
    val url = pending.url ?: return null
    val host = pending.host ?: return null
    val bodySha256 = pending.bodySha256 ?: return null
    val contentType = pending.contentType ?: return null
    val cookieSha256 = pending.cookieSha256 ?: return null
    val cost = pending.cost ?: return null
    val digest = pending.digest ?: return null
    val expiresAtEpochMs = pending.expiresAtEpochMs ?: return null
    val nonce = pending.nonce ?: return null
    if (!nonce.matches(Regex("^[0-9a-f]{32,128}$"))) return null
    if (expiresAtEpochMs < nowEpochMs) return null
    if (expiresAtEpochMs > nowEpochMs + S2ActionDigest.TTL_MS) return null
    val derivedHost = S2ActionDigest.hostFromUrl(url) ?: return null
    if (host != derivedHost) return null
    val recomputed = S2ActionDigest.fromHashes(
        method,
        url,
        derivedHost,
        bodySha256,
        contentType,
        cookieSha256
    )
    if (recomputed != digest) return null
    val fields = BoundActionFields(
        actionId = actionId,
        method = method,
        url = url,
        host = derivedHost,
        contentType = contentType,
        cost = cost,
        digest = digest,
        expiresAtEpochMs = expiresAtEpochMs,
        nonce = nonce
    )
    if (actionPresentation(fields) == null) return null
    return fields
}

data class CoreVisibility(
    val waitingForApproval: Boolean = false,
    val unresolved: Boolean = false,
    val externalAction: String? = null,
    val detail: String? = null
)

data class CoreExecutionAvailability(
    val state: String? = null,
    val title: String? = null,
    val detail: String? = null
)

data class CoreTurnPayload(
    val requestId: String? = null,
    val status: String? = null,
    val workflowId: String? = null,
    val verificationReference: String? = null,
    val outcomeKind: String? = null,
    val errorClass: String? = null,
    val answer: String? = null,
    val created: Boolean? = null,
    val pendingApproval: CorePendingApproval? = null,
    val spend: CoreSpend? = null,
    val visibility: CoreVisibility? = null,
    val parentRequestId: String? = null,
    val history: CoreHistoryPage? = null,
    val executionAvailability: CoreExecutionAvailability? = null,
    val hasEmailDraft: Boolean? = null,
    val resultAttachments: List<CoreAttachmentSummary>? = null
)

data class CoreEmailDraftAttachment(
    val key: String = "",
    val source: String = "",
    val sourceMessageId: String? = null,
    val attachmentId: String? = null,
    val filename: String? = null
)

data class CoreEmailDraftManifestItem(
    val key: String = "",
    val filename: String = "",
    val sizeBytes: Long? = null,
    val status: String = "",
    val reason: String? = null,
    val draftAttachmentId: String? = null
)

data class CoreEmailDraft(
    val to: List<String> = emptyList(),
    val cc: List<String> = emptyList(),
    val bcc: List<String> = emptyList(),
    val subject: String = "",
    val body: String = "",
    val replyToMessageId: String? = null,
    val gmailDraftId: String? = null,
    val gmailMessageId: String? = null,
    val gmailThreadId: String? = null,
    val gmailDraftMissing: Boolean? = null,
    val attachments: List<CoreEmailDraftAttachment>? = null,
    val manifest: List<CoreEmailDraftManifestItem>? = null
)

data class CoreEmailLearningProposal(val id: String, val body: String)

data class CoreEmailDraftState(
    val draft: CoreEmailDraft,
    val from: String,
    val status: String,
    val updatedAt: String? = null,
    val signatureAvailable: Boolean = false,
    val sendEnabled: Boolean = false,
    val learningProposal: CoreEmailLearningProposal? = null,
    val composeEnabled: Boolean = false,
    val gmailSaveStatus: String? = null,
    val gmailSaveMessage: String? = null,
    val gmailDraftUrl: String? = null,
    val attached: List<CoreEmailDraftManifestItem> = emptyList(),
    val notAttached: List<CoreEmailDraftManifestItem> = emptyList()
)

class CoreOwnerRepository(
    executor: com.aicommunication.assistant.network.OwnerApiExecutor
) : OwnerApiRepository(executor) {
    suspend fun sendRun(
        idempotencyKey: String,
        targetUrl: String
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.run(idempotencyKey, targetUrl)
    )

    suspend fun sendReport(
        idempotencyKey: String,
        from: String,
        to: String
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.report(idempotencyKey, from, to)
    )

    /** Free-form owner message (kind ask). parentRequestId makes it a follow-up. */
    suspend fun sendAsk(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.ask(idempotencyKey, message, parentRequestId)
    )

    /** The thread ending at [requestId], newest first, scoped to the signed-in owner. */
    /** An ask that sends uploaded attachments with it. */
    suspend fun sendAskWithAttachments(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?,
        attachmentIds: List<String>
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.askWithAttachments(idempotencyKey, message, parentRequestId, attachmentIds)
    )

    suspend fun readConversation(
        requestId: String,
        cursor: String? = null,
        limit: Int = CoreTurnBodies.CONVERSATION_PAGE_SIZE
    ): OwnerApiResult<CoreConversationPage> = get(
        CoreTurnBodies.conversationPath(requestId, cursor, limit),
        CoreConversationPage::class.java
    )

    suspend fun listConversations(limit: Int = 30): OwnerApiResult<CoreConversationList> = get(
        CoreTurnBodies.conversationsPath(limit),
        CoreConversationList::class.java
    )

    suspend fun readEmailDraft(requestId: String): OwnerApiResult<CoreEmailDraftState> = get(
        "/api/v1/core/email-draft?requestId=" + java.net.URLEncoder.encode(requestId, "UTF-8"),
        CoreEmailDraftState::class.java
    )

    suspend fun decideEmailDraft(
        requestId: String,
        action: String,
        from: String,
        draft: CoreEmailDraft
    ): OwnerApiResult<CoreEmailDraftState> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/email-draft",
        CoreEmailDraftState::class.java,
        JSONObject().put("requestId", requestId).put("action", action).put("from", from)
            .put(
                "draft",
                JSONObject().put("to", JSONArray(draft.to)).put("cc", JSONArray(draft.cc))
                    .put(
                        "bcc",
                        JSONArray(draft.bcc)
                    ).put("subject", draft.subject).put("body", draft.body)
                    .put("replyToMessageId", draft.replyToMessageId ?: JSONObject.NULL)
                    .put("gmailDraftId", draft.gmailDraftId ?: JSONObject.NULL)
                    .put("gmailMessageId", draft.gmailMessageId ?: JSONObject.NULL)
                    .put("gmailThreadId", draft.gmailThreadId ?: JSONObject.NULL)
                    .put("attachments", attachmentsJson(draft.attachments))
            ).toString()
    )

    suspend fun saveEmailDraftToGmail(
        requestId: String,
        from: String,
        draft: CoreEmailDraft,
        recreate: Boolean = false
    ): OwnerApiResult<CoreEmailDraftState> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/email-draft/save",
        CoreEmailDraftState::class.java,
        JSONObject()
            .put("requestId", requestId)
            .put("from", from)
            .put("recreate", recreate)
            .put("draft", draftJson(draft))
            .toString()
    )

    suspend fun changeEmailDraftAttachment(
        requestId: String,
        from: String,
        action: String,
        key: String,
        draft: CoreEmailDraft,
        replacement: CoreEmailDraftAttachment? = null
    ): OwnerApiResult<CoreEmailDraftState> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/email-draft/attachments",
        CoreEmailDraftState::class.java,
        JSONObject()
            .put("requestId", requestId)
            .put("from", from)
            .put("action", action)
            .put("key", key)
            .put("draft", draftJson(draft))
            .apply {
                if (replacement != null) {
                    put(
                        "replacement",
                        JSONObject()
                            .put("key", replacement.key)
                            .put("source", replacement.source)
                            .put("sourceMessageId", replacement.sourceMessageId ?: JSONObject.NULL)
                            .put("attachmentId", replacement.attachmentId ?: JSONObject.NULL)
                            .put("filename", replacement.filename ?: JSONObject.NULL)
                    )
                }
            }
            .toString()
    )

    private fun attachmentsJson(items: List<CoreEmailDraftAttachment>?): JSONArray {
        val array = JSONArray()
        items.orEmpty().forEach { item ->
            array.put(
                JSONObject()
                    .put("key", item.key)
                    .put("source", item.source)
                    .put("sourceMessageId", item.sourceMessageId ?: JSONObject.NULL)
                    .put("attachmentId", item.attachmentId ?: JSONObject.NULL)
                    .put("filename", item.filename ?: JSONObject.NULL)
            )
        }
        return array
    }

    private fun draftJson(draft: CoreEmailDraft): JSONObject = JSONObject()
        .put("to", JSONArray(draft.to))
        .put("cc", JSONArray(draft.cc))
        .put("bcc", JSONArray(draft.bcc))
        .put("subject", draft.subject)
        .put("body", draft.body)
        .put("replyToMessageId", draft.replyToMessageId ?: JSONObject.NULL)
        .put("gmailDraftId", draft.gmailDraftId ?: JSONObject.NULL)
        .put("gmailMessageId", draft.gmailMessageId ?: JSONObject.NULL)
        .put("gmailThreadId", draft.gmailThreadId ?: JSONObject.NULL)
        .put("attachments", attachmentsJson(draft.attachments))

    suspend fun readState(requestId: String): OwnerApiResult<CoreTurnPayload> =
        get(CoreTurnBodies.statePath(requestId), CoreTurnPayload::class.java)

    suspend fun sendCancel(
        idempotencyKey: String,
        parentRequestId: String
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.cancel(idempotencyKey, parentRequestId)
    )

    suspend fun confirmSigned(
        approvalId: String,
        actionHash: String,
        action: BoundActionFields,
        ownerPayload: String,
        ownerSignature: ByteArray
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/confirm",
        CoreTurnPayload::class.java,
        CoreTurnBodies.confirmSigned(
            approvalId,
            actionHash,
            action.actionId,
            ownerPayload,
            Base64.getEncoder().encodeToString(ownerSignature)
        )
    )

    suspend fun reject(approvalId: String, actionHash: String): OwnerApiResult<CoreTurnPayload> =
        send(
            OwnerApiRequest.Method.POST,
            "/api/v1/core/reject",
            CoreTurnPayload::class.java,
            CoreTurnBodies.reject(approvalId, actionHash)
        )
}
