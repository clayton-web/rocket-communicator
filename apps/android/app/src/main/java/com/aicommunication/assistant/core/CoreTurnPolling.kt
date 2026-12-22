package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.delay

/**
 * Follows one Core request after Run objective until it reaches a state that
 * needs no more polling. The caller runs it in a composition-scoped coroutine,
 * so leaving the screen cancels it.
 */
object CoreTurnPolling {
    /** States the worker or the owner has to change; polling stops on these. */
    val STOP_STATUSES = setOf(
        "completed",
        "failed",
        "cancelled",
        "outcome_uncertain",
        "awaiting_approval"
    )

    /** Upper bound on the original follow window. The worker's own answer deadline is 60 s. */
    const val MAX_POLL_DURATION_MS = 180_000L

    /** After the original window, keep reading so a late answer still appears. */
    const val SLOW_POLL_MS = 15_000L

    enum class End { Settled, SignedOut, TimedOut }

    fun shouldStop(status: String?): Boolean = status != null && status in STOP_STATUSES

    /** 1 s for the first 5 reads, then 2 s up to read 15, then 5 s. */
    fun delayMs(attempt: Int): Long = when {
        attempt < 5 -> 1_000L
        attempt < 15 -> 2_000L
        else -> 5_000L
    }

    fun waitMs(attempt: Int, elapsedMs: Long): Long =
        if (elapsedMs >= MAX_POLL_DURATION_MS) SLOW_POLL_MS else delayMs(attempt)

    suspend fun follow(
        read: suspend () -> OwnerApiResult<CoreTurnPayload>,
        onUpdate: (OwnerApiResult<CoreTurnPayload>) -> Unit,
        sleep: suspend (Long) -> Unit = { delay(it) },
        clock: () -> Long = System::currentTimeMillis,
        onSlow: () -> Unit = {}
    ): End {
        val started = clock()
        var attempt = 0
        var slowed = false
        while (true) {
            val elapsed = clock() - started
            if (elapsed >= MAX_POLL_DURATION_MS && !slowed) {
                slowed = true
                onSlow()
            }
            sleep(waitMs(attempt, elapsed))
            attempt += 1
            val result = read()
            when (result) {
                is OwnerApiResult.Success -> {
                    onUpdate(result)
                    if (shouldStop(result.value.status)) return End.Settled
                }
                OwnerApiResult.Unauthorized, OwnerApiResult.NotConfigured -> {
                    onUpdate(result)
                    return End.SignedOut
                }
                // A dropped connection or a server error is shown and read again
                // on the next interval, including the reduced-frequency window.
                else -> onUpdate(result)
            }
        }
    }
}
