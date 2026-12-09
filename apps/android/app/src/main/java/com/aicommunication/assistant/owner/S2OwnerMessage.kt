package com.aicommunication.assistant.owner

import java.net.URI
import java.security.SecureRandom
import java.time.Instant

/**
 * Canonical S2 owner message. The bytes match `approvalPayload` in
 * packages/s2-action/src/owner-crypto.ts, including the trailing newline.
 */
object S2OwnerMessage {
    const val VERSION = "S2-OWNER-V2"

    fun canonical(
        actionId: String,
        digest: String,
        expiresAtEpochMs: Long,
        cost: String,
        approvalNonce: String
    ): String = listOf(
        VERSION,
        actionId,
        digest,
        expiresAtEpochMs.toString(),
        cost,
        approvalNonce,
        ""
    ).joinToString("\n")

    fun newApprovalNonce(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    /** Shape of the body, not its bytes. The digest still binds the exact body. */
    fun summarizeBody(contentType: String, sizeBytes: Int): String {
        val kind = when {
            contentType.startsWith("application/json") -> "json"
            contentType.startsWith("application/x-www-form-urlencoded") -> "form"
            else -> "body"
        }
        return "$kind, $sizeBytes bytes"
    }
}

data class BoundActionFields(
    val actionId: String,
    val method: String,
    val url: String,
    val bodySummary: String,
    val cost: String,
    val digest: String,
    val expiresAtEpochMs: Long
)

data class ActionPresentation(
    val method: String,
    val origin: String,
    val path: String,
    val bodySummary: String,
    val cost: String,
    val expiresAt: String
)

/** Origin and path come from the URL that the digest binds. A bad URL is not shown. */
fun actionPresentation(fields: BoundActionFields): ActionPresentation? {
    val uri = runCatching { URI(fields.url) }.getOrNull() ?: return null
    if (uri.scheme != "https" && uri.scheme != "http") return null
    val host = uri.host ?: return null
    if (host.isEmpty() || fields.method.isBlank() || fields.actionId.isBlank()) return null
    if (fields.digest.isBlank() || fields.cost.isBlank()) return null
    val port = if (uri.port == -1) "" else ":${uri.port}"
    val query = if (uri.rawQuery.isNullOrEmpty()) "" else "?${uri.rawQuery}"
    val path = (uri.rawPath?.takeIf { it.isNotEmpty() } ?: "/") + query
    return ActionPresentation(
        method = fields.method,
        origin = "${uri.scheme}://$host$port",
        path = path,
        bodySummary = fields.bodySummary,
        cost = fields.cost,
        expiresAt = Instant.ofEpochMilli(fields.expiresAtEpochMs).toString()
    )
}

fun interface OwnerPayloadSigner {
    fun sign(payload: ByteArray, onSigned: (ByteArray) -> Unit, onError: (String) -> Unit)
}
