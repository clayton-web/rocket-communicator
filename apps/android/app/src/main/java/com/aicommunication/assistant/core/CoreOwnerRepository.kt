package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult

/**
 * Owner Core calls through the shared [com.aicommunication.assistant.network.OwnerApiExecutor].
 * No second HTTP stack.
 */
data class CoreTurnPayload(
    val requestId: String? = null,
    val status: String? = null,
    val workflowId: String? = null,
    val verificationReference: String? = null,
    val outcomeKind: String? = null,
    val created: Boolean? = null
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
}
