package com.aicommunication.assistant.core

/**
 * JSON bodies for the four Core routes. The run body carries a loopback URL, not a raw
 * instruction, and there is no instruction field to persist.
 */
object CoreTurnBodies {
    fun run(idempotencyKey: String, targetUrl: String): String = buildString {
        append("{\"idempotencyKey\":")
        append(json(idempotencyKey))
        append(",\"kind\":\"run\",\"targetUrl\":")
        append(json(targetUrl))
        append("}")
    }

    fun report(idempotencyKey: String, from: String, to: String): String = buildString {
        append("{\"idempotencyKey\":")
        append(json(idempotencyKey))
        append(",\"kind\":\"report\",\"from\":")
        append(json(from))
        append(",\"to\":")
        append(json(to))
        append("}")
    }

    fun runObjective(
        idempotencyKey: String,
        targetUrl: String,
        capabilityId: String?,
        objective: String?,
        parentRequestId: String? = null
    ): String = buildString {
        append("{\"idempotencyKey\":")
        append(json(idempotencyKey))
        append(",\"kind\":\"run\",\"targetUrl\":")
        append(json(targetUrl))
        if (capabilityId != null) {
            append(",\"capabilityId\":")
            append(json(capabilityId))
        }
        if (objective != null) {
            append(",\"objective\":")
            append(json(objective))
        }
        if (parentRequestId != null) {
            append(",\"parentRequestId\":")
            append(json(parentRequestId))
        }
        append("}")
    }

    /** Longest owner message the ask contract accepts. */
    const val ASK_MESSAGE_MAX = 16_000

    const val CONVERSATION_PAGE_SIZE = 20

    fun ask(idempotencyKey: String, message: String, parentRequestId: String?): String =
        askWithAttachments(idempotencyKey, message, parentRequestId, emptyList())

    /** An ask that sends uploaded attachments with it (attachmentIds, at most 10). */
    fun askWithAttachments(
        idempotencyKey: String,
        message: String,
        parentRequestId: String?,
        attachmentIds: List<String>
    ): String = buildString {
        append("{\"idempotencyKey\":")
        append(json(idempotencyKey))
        append(",\"kind\":\"ask\",\"message\":")
        append(json(message))
        if (parentRequestId != null) {
            append(",\"parentRequestId\":")
            append(json(parentRequestId))
        }
        if (attachmentIds.isNotEmpty()) {
            append(",\"attachmentIds\":[")
            append(attachmentIds.joinToString(",") { json(it) })
            append("]")
        }
        append("}")
    }

    fun conversationsPath(limit: Int = 30): String =
        "/api/v1/core/conversations?limit=${limit.coerceIn(1, 30)}"

    fun conversationPath(requestId: String, cursor: String?, limit: Int): String = buildString {
        append("/api/v1/core/conversation?requestId=")
        append(requestId.encodeForQuery())
        if (cursor != null) {
            append("&cursor=")
            append(cursor.encodeForQuery())
        }
        append("&limit=")
        append(limit.coerceIn(1, 50))
    }

    fun cancel(idempotencyKey: String, parentRequestId: String): String = buildString {
        append("{\"idempotencyKey\":")
        append(json(idempotencyKey))
        append(",\"kind\":\"cancel\",\"parentRequestId\":")
        append(json(parentRequestId))
        append("}")
    }

    fun reject(approvalId: String, actionHash: String): String = decision(approvalId, actionHash)

    fun confirmSigned(
        approvalId: String,
        actionHash: String,
        s2ActionId: String,
        ownerPayload: String,
        ownerSignature: String
    ): String = buildString {
        append("{\"approvalId\":")
        append(json(approvalId))
        append(",\"actionHash\":")
        append(json(actionHash))
        append(",\"s2ActionId\":")
        append(json(s2ActionId))
        append(",\"ownerPayload\":")
        append(json(ownerPayload))
        append(",\"ownerSignature\":")
        append(json(ownerSignature))
        append("}")
    }

    private fun decision(approvalId: String, actionHash: String): String = buildString {
        append("{\"approvalId\":")
        append(json(approvalId))
        append(",\"actionHash\":")
        append(json(actionHash))
        append("}")
    }

    fun statePath(requestId: String): String =
        "/api/v1/core/state?requestId=${requestId.encodeForQuery()}"

    private fun json(value: String): String = buildString {
        append('"')
        for (ch in value) {
            when (ch) {
                '\\' -> append("\\\\")
                '"' -> append("\\\"")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else ->
                    if (ch < ' ') {
                        append("\\u")
                        append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        append(ch)
                    }
            }
        }
        append('"')
    }

    private fun String.encodeForQuery(): String = buildString {
        for (ch in this@encodeForQuery) {
            if (ch.isLetterOrDigit() || ch == '-' || ch == '_' || ch == '.') {
                append(ch)
            } else {
                append('%')
                append(ch.code.toString(16).uppercase().padStart(2, '0'))
            }
        }
    }
}
