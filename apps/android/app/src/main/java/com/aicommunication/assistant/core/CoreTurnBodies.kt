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

    fun statePath(requestId: String): String =
        "/api/v1/core/state?requestId=${requestId.encodeForQuery()}"

    private fun json(value: String): String = buildString {
        append('"')
        for (ch in value) {
            when (ch) {
                '\\' -> append("\\\\")
                '"' -> append("\\\"")
                else -> append(ch)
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
