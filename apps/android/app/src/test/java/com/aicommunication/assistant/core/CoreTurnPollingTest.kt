package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreTurnPollingTest {
    private fun payload(status: String, answer: String? = null, outcome: String? = null) =
        OwnerApiResult.Success(
            CoreTurnPayload(
                requestId = "cr_1",
                status = status,
                answer = answer,
                outcomeKind = outcome,
                errorClass = outcome
            )
        )

    @Test
    fun stopsOnTheAnswerAndShowsEveryRead() = runTest {
        val reads = ArrayDeque(
            listOf(
                payload("running"),
                payload("running"),
                payload("completed", answer = "Weather and housing sites.", outcome = "answer")
            )
        )
        val seen = mutableListOf<OwnerApiResult<CoreTurnPayload>>()
        var now = 0L
        val end = CoreTurnPolling.follow(
            read = { reads.removeFirst() },
            onUpdate = { seen += it },
            sleep = { now += it },
            clock = { now }
        )
        assertEquals(CoreTurnPolling.End.Settled, end)
        assertEquals(3, seen.size)
        val last = (seen.last() as OwnerApiResult.Success).value
        assertEquals("Weather and housing sites.", last.answer)
        assertTrue(reads.isEmpty())
    }

    @Test
    fun stopsOnAFailureAndKeepsTheSanitizedOutcome() = runTest {
        var now = 0L
        var last: OwnerApiResult<CoreTurnPayload>? = null
        val end = CoreTurnPolling.follow(
            read = { payload("failed", outcome = "model-error:400:unsupported_parameter") },
            onUpdate = { last = it },
            sleep = { now += it },
            clock = { now }
        )
        assertEquals(CoreTurnPolling.End.Settled, end)
        val text = renderCoreResult(last!!)
        assertTrue(text.contains("status failed"))
        assertTrue(text.contains("model-error:400:unsupported_parameter"))
    }

    @Test
    fun keepsReadingThroughAConnectivityDropThenStops() = runTest {
        val reads = ArrayDeque(
            listOf(OwnerApiResult.Connectivity, payload("cancelled"))
        )
        var now = 0L
        val end = CoreTurnPolling.follow(
            read = { reads.removeFirst() },
            onUpdate = {},
            sleep = { now += it },
            clock = { now }
        )
        assertEquals(CoreTurnPolling.End.Settled, end)
    }

    @Test
    fun stopsWhenSignedOut() = runTest {
        var reads = 0
        val end = CoreTurnPolling.follow(
            read = {
                reads += 1
                OwnerApiResult.Unauthorized
            },
            onUpdate = {},
            sleep = {},
            clock = { 0L }
        )
        assertEquals(CoreTurnPolling.End.SignedOut, end)
        assertEquals(1, reads)
    }

    @Test
    fun backsOffThenKeepsReadingSlowlyUntilTheAnswerArrives() = runTest {
        var now = 0L
        var reads = 0
        var slowed = 0
        val waits = mutableListOf<Long>()
        val end = CoreTurnPolling.follow(
            read = {
                reads += 1
                if (now > CoreTurnPolling.MAX_POLL_DURATION_MS + CoreTurnPolling.SLOW_POLL_MS) {
                    payload("completed", answer = "Late answer.")
                } else {
                    payload("running")
                }
            },
            onUpdate = {},
            sleep = {
                waits += it
                now += it
            },
            clock = { now },
            onSlow = { slowed += 1 }
        )
        assertEquals(CoreTurnPolling.End.Settled, end)
        assertEquals(1_000L, waits.first())
        assertTrue(waits.contains(5_000L))
        assertEquals(CoreTurnPolling.SLOW_POLL_MS, waits.last())
        assertEquals(1, slowed)
        assertTrue(now > CoreTurnPolling.MAX_POLL_DURATION_MS)
        assertTrue(reads > 10)
    }

    @Test
    fun stopStatusesCoverTerminalAndApprovalStates() {
        assertTrue(CoreTurnPolling.shouldStop("completed"))
        assertTrue(CoreTurnPolling.shouldStop("failed"))
        assertTrue(CoreTurnPolling.shouldStop("awaiting_approval"))
        assertFalse(CoreTurnPolling.shouldStop("running"))
        assertFalse(CoreTurnPolling.shouldStop(null))
    }

    @Test
    fun rendersTheErrorClassOnlyWhenItAddsSomething() {
        val same = renderCoreResult(payload("failed", outcome = "model-error:500:unknown"))
        assertEquals(1, Regex("model-error:500:unknown").findAll(same).count())
        val differs = renderCoreResult(
            OwnerApiResult.Success(
                CoreTurnPayload(
                    status = "failed",
                    outcomeKind = "failed",
                    errorClass = "spend_limit"
                )
            )
        )
        assertTrue(differs.contains("error spend_limit"))
    }
}
