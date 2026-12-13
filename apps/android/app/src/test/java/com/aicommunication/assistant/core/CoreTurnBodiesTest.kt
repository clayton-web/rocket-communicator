package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.ownerApiMoshi
import com.aicommunication.assistant.owner.actionPresentation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
    fun objectiveBody_carriesCapabilityAndObjectiveWithoutAnInstructionField() {
        val body = CoreTurnBodies.runObjective(
            "tap-key-0002",
            "http://127.0.0.1:9/ok",
            "synthetic-ai-browse",
            "Read the fixture"
        )
        assertEquals(
            "{\"idempotencyKey\":\"tap-key-0002\",\"kind\":\"run\"," +
                "\"targetUrl\":\"http://127.0.0.1:9/ok\"," +
                "\"capabilityId\":\"synthetic-ai-browse\"," +
                "\"objective\":\"Read the fixture\"}",
            body
        )
        assertFalse(body.contains("\"instruction\""))
    }

    @Test
    fun step6AttemptKey_isFreshPerTapAndStableOnlyForThatTap() {
        assertEquals("key-1", step6ObjectiveAttemptKey(null, null, "same", "key-1"))
        assertEquals("key-1", step6ObjectiveAttemptKey("key-1", "same", "same", "key-2"))
        assertEquals("key-3", step6ObjectiveAttemptKey("key-1", "same", "other", "key-3"))
        assertEquals("key-4", step6ObjectiveAttemptKey(null, "same", "same", "key-4"))
    }

    @Test
    fun objectiveFollowUp_carriesTheParentAndCancelNamesThatParent() {
        val followUp = CoreTurnBodies.runObjective(
            "tap-key-0003",
            "http://127.0.0.1:9/ok",
            "step6.readonly",
            "And the trend?",
            "cr_parent"
        )
        assertEquals(
            "{\"idempotencyKey\":\"tap-key-0003\",\"kind\":\"run\"," +
                "\"targetUrl\":\"http://127.0.0.1:9/ok\"," +
                "\"capabilityId\":\"step6.readonly\"," +
                "\"objective\":\"And the trend?\"," +
                "\"parentRequestId\":\"cr_parent\"}",
            followUp
        )
        assertEquals(
            "{\"idempotencyKey\":\"cancel-cr_parent\",\"kind\":\"cancel\"," +
                "\"parentRequestId\":\"cr_parent\"}",
            CoreTurnBodies.cancel("cancel-cr_parent", "cr_parent")
        )
    }

    @Test
    fun reject_bindsApprovalIdAndActionHash() {
        assertEquals(
            "{\"approvalId\":\"cap_1\",\"actionHash\":\"abc\"}",
            CoreTurnBodies.reject("cap_1", "abc")
        )
    }

    @Test
    fun confirmSigned_usesTheExistingRouteAndEscapesTheCanonicalMessage() {
        val body = CoreTurnBodies.confirmSigned(
            "cap_1",
            "abc",
            "abcdef0123456789",
            "S2-OWNER-V2\nline",
            "c2ln"
        )
        assertEquals(
            "{\"approvalId\":\"cap_1\",\"actionHash\":\"abc\"," +
                "\"s2ActionId\":\"abcdef0123456789\"," +
                "\"ownerPayload\":\"S2-OWNER-V2\\nline\"," +
                "\"ownerSignature\":\"c2ln\"}",
            body
        )
        assertFalse(body.contains("/api/"))
    }

    @Test
    fun pendingApproval_recomputesTheDigestAndRefusesAMismatch() {
        val now = 1_700_000_000_000L
        val json = """
            {"approvalId":"cap_1","actionHash":"abc","s2":{
              "actionId":"abcdef0123456789","method":"POST",
              "url":"https://10.88.1.1:8443/submit","host":"10.88.1.1:8443",
              "bodySha256":"8575c7bfc1f181354887fe1ae7d3e3675bf73b249ff8fc92cf9c0317cf4703ad",
              "contentType":"application/x-www-form-urlencoded",
              "cookieSha256":"c9dd64414b1f0e1286190eedab1e976de363b2b6d6d435f84ea20c510248bdb7",
              "cost":"0",
              "digest":"9371100dbe14d2e23e9cdbe45df505a5a424697a16bef823b82f782d56bbe4a4",
              "expiresAtEpochMs":1700000060000,
              "nonce":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            }}
        """.trimIndent()
        val pending = ownerApiMoshi().adapter(CorePendingApproval::class.java).fromJson(json)
        val bound = boundActionOf(pending?.s2, now)
        assertNotNull(bound)
        assertEquals("POST", bound?.method)
        assertEquals("form", bound?.let { actionPresentation(it)?.bodySummary })
        assertFalse(bound?.contentType?.contains("24 bytes") ?: true)
        val mismatched = pending?.s2?.copy(digest = "00".repeat(32))
        assertNull(boundActionOf(mismatched, now))
        assertNull(boundActionOf(pending?.s2?.copy(expiresAtEpochMs = now - 1), now))
        assertNull(boundActionOf(pending?.s2?.copy(expiresAtEpochMs = now + 120_001), now))
        assertNotNull(boundActionOf(pending?.s2?.copy(expiresAtEpochMs = now + 120_000), now))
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
