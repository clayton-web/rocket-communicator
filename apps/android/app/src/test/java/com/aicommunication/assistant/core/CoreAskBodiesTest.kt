package com.aicommunication.assistant.core

import org.junit.Assert.assertEquals
import org.junit.Test

class CoreAskBodiesTest {
    @Test
    fun askWithoutParent() {
        assertEquals(
            "{\"idempotencyKey\":\"key-12345\",\"kind\":\"ask\"," +
                "\"message\":\"Hi \\\"there\\\"\\n\"}",
            CoreTurnBodies.ask("key-12345", "Hi \"there\"\n", null)
        )
    }

    @Test
    fun askFollowUpCarriesParent() {
        assertEquals(
            "{\"idempotencyKey\":\"key-12345\",\"kind\":\"ask\"," +
                "\"message\":\"and?\",\"parentRequestId\":\"req_1\"}",
            CoreTurnBodies.ask("key-12345", "and?", "req_1")
        )
    }

    @Test
    fun controlCharactersAreEscaped() {
        assertEquals(
            "{\"idempotencyKey\":\"key-12345\",\"kind\":\"ask\",\"message\":\"a\\u0001b\"}",
            CoreTurnBodies.ask("key-12345", "a\u0001b", null)
        )
    }

    @Test
    fun conversationPathEncodesAndBoundsTheLimit() {
        assertEquals(
            "/api/v1/core/conversation?requestId=req_1&limit=20",
            CoreTurnBodies.conversationPath("req_1", null, 20)
        )
        assertEquals(
            "/api/v1/core/conversation?requestId=req_1&cursor=a%3Ab&limit=50",
            CoreTurnBodies.conversationPath("req_1", "a:b", 500)
        )
    }

    @Test
    fun conversationsPathBoundsTheLimit() {
        assertEquals("/api/v1/core/conversations?limit=30", CoreTurnBodies.conversationsPath())
        assertEquals("/api/v1/core/conversations?limit=30", CoreTurnBodies.conversationsPath(80))
    }
}
