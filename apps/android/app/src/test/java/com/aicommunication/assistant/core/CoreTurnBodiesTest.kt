package com.aicommunication.assistant.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class CoreTurnBodiesTest {
    @Test
    fun runBody_hasNoInstructionField() {
        val body = CoreTurnBodies.run("tap-key-0001", "http://127.0.0.1:9/ok")
        assertEquals(
            "{\"idempotencyKey\":\"tap-key-0001\",\"kind\":\"run\"," +
                "\"targetUrl\":\"http://127.0.0.1:9/ok\"}",
            body
        )
        assertFalse(body.contains("instruction"))
    }

    @Test
    fun repeatedRun_isTheSameBody() {
        val first = CoreTurnBodies.run("tap-key-0001", "http://127.0.0.1:9/ok")
        val second = CoreTurnBodies.run("tap-key-0001", "http://127.0.0.1:9/ok")
        assertEquals(first, second)
    }

    @Test
    fun reportBody_asksForTheDeterministicWindow() {
        val body = CoreTurnBodies.report(
            "report-key-01",
            "2026-12-01T00:00:00.000Z",
            "2026-12-02T00:00:00.000Z"
        )
        assertEquals(
            "{\"idempotencyKey\":\"report-key-01\",\"kind\":\"report\"," +
                "\"from\":\"2026-12-01T00:00:00.000Z\"," +
                "\"to\":\"2026-12-02T00:00:00.000Z\"}",
            body
        )
    }
}
