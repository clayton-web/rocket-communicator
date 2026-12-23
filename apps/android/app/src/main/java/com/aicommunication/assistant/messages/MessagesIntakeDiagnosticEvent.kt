package com.aicommunication.assistant.messages

import java.time.Instant

/**
 * Privacy-safe record of one Google Messages notification delivery.
 *
 * Carries timestamps, presence flags, counts, and reason codes only. Never stores
 * message text, sender names, phone numbers, or raw notification keys.
 */
data class MessagesIntakeDiagnosticEvent(
    val recordedAtMs: Long,
    val deliverySource: String,
    val shape: MessagesNotificationShape,
    val candidateCount: Int,
    val topLevelOutcome: String,
    val automaticIntakeEnabled: Boolean,
    val outcomes: List<String>
) {
    fun debugLine(): String {
        val time = Instant.ofEpochMilli(recordedAtMs).toString()
        val outcomeText =
            if (outcomes.isEmpty()) {
                "none"
            } else {
                outcomes.joinToString(",")
            }
        return "t=$time src=$deliverySource auto=$automaticIntakeEnabled " +
            "cand=$candidateCount top=$topLevelOutcome outcomes=$outcomeText " +
            shape.debugLine()
    }
}
