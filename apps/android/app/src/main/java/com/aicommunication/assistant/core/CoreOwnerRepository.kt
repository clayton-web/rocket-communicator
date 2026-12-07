package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult

/**
 * Owner Core calls through the shared [com.aicommunication.assistant.network.OwnerApiExecutor].
 * No second HTTP stack.
 */
data class CorePendingApproval(
    val approvalId: String? = null,
    val summary: String? = null,
    val expiresAt: String? = null,
    val actionHash: String? = null
)

data class CoreSpend(
    val committed: Double? = null,
    val calculated: Double? = null,
    val measurementClass: String? = null
)

data class PresentedCoreVisibility(
    val statusLine: String,
    val detail: String?,
    val showApprovalActions: Boolean
)

data class CoreVisibility(
    val waitingForApproval: Boolean = false,
    val unresolved: Boolean = false,
    val externalAction: String? = null,
    val detail: String? = null
)

data class CoreTurnPayload(
    val requestId: String? = null,
    val status: String? = null,
    val workflowId: String? = null,
    val verificationReference: String? = null,
    val outcomeKind: String? = null,
    val created: Boolean? = null,
    val pendingApproval: CorePendingApproval? = null,
    val spend: CoreSpend? = null,
    val visibility: CoreVisibility? = null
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

    suspend fun readState(requestId: String): OwnerApiResult<CoreTurnPayload> =
        get(CoreTurnBodies.statePath(requestId), CoreTurnPayload::class.java)

    suspend fun sendObjective(
        idempotencyKey: String,
        targetUrl: String,
        capabilityId: String?,
        objective: String?
    ): OwnerApiResult<CoreTurnPayload> = send(
        OwnerApiRequest.Method.POST,
        "/api/v1/core/turns",
        CoreTurnPayload::class.java,
        CoreTurnBodies.runObjective(idempotencyKey, targetUrl, capabilityId, objective)
    )

    suspend fun confirm(approvalId: String, actionHash: String): OwnerApiResult<CoreTurnPayload> =
        send(
            OwnerApiRequest.Method.POST,
            "/api/v1/core/confirm",
            CoreTurnPayload::class.java,
            CoreTurnBodies.confirm(approvalId, actionHash)
        )

    suspend fun reject(approvalId: String, actionHash: String): OwnerApiResult<CoreTurnPayload> =
        send(
            OwnerApiRequest.Method.POST,
            "/api/v1/core/reject",
            CoreTurnPayload::class.java,
            CoreTurnBodies.reject(approvalId, actionHash)
        )
}
