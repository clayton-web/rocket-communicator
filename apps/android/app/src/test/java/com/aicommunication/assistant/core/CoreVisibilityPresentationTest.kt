package com.aicommunication.assistant.core

import com.aicommunication.assistant.network.ownerApiMoshi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoreVisibilityPresentationTest {
    private val payload = CoreTurnPayload(
        requestId = "cr_1",
        status = "awaiting_approval",
        pendingApproval = CorePendingApproval(approvalId = "cap_1", actionHash = "abc"),
        visibility = CoreVisibility(
            waitingForApproval = true,
            unresolved = false,
            externalAction = "none_recorded",
            detail = "waiting for approval"
        )
    )

    @Test
    fun waitingForApproval_showsTheServerDetailAndTheActions() {
        val presented = presentCoreVisibility(payload)
        assertEquals("status awaiting_approval", presented.statusLine)
        assertEquals("Waiting for approval", presented.detail)
        assertTrue(presented.showApprovalActions)
    }

    @Test
    fun unresolved_showsTheServerDetail() {
        val presented = presentCoreVisibility(
            payload.copy(
                status = "outcome_uncertain",
                pendingApproval = null,
                visibility = CoreVisibility(
                    waitingForApproval = false,
                    unresolved = true,
                    externalAction = "unknown",
                    detail = "expired or abandoned approval"
                )
            )
        )
        assertEquals("expired or abandoned approval", presented.detail)
        assertFalse(presented.showApprovalActions)
    }

    @Test
    fun externalActionUnknown_isShownFromTheServerField() {
        val presented = presentCoreVisibility(
            payload.copy(
                status = "failed",
                pendingApproval = null,
                visibility = CoreVisibility(
                    waitingForApproval = false,
                    unresolved = false,
                    externalAction = "unknown",
                    detail = null
                )
            )
        )
        assertEquals("External action unknown", presented.detail)
    }

    @Test
    fun externalActionNoneRecorded_isShownFromTheServerField() {
        val presented = presentCoreVisibility(
            payload.copy(
                status = "failed",
                pendingApproval = null,
                visibility = CoreVisibility(
                    waitingForApproval = false,
                    unresolved = false,
                    externalAction = "none_recorded",
                    detail = null
                )
            )
        )
        assertEquals("External action none recorded", presented.detail)
        assertFalse(presented.showApprovalActions)
    }

    @Test
    fun visibilityAbsent_showsStatusOnly() {
        val presented = presentCoreVisibility(
            payload.copy(status = "completed", pendingApproval = null, visibility = null)
        )
        assertEquals("status completed", presented.statusLine)
        assertNull(presented.detail)
        assertFalse(presented.showApprovalActions)
    }

    @Test
    fun decodesAServerJsonSampleIntoCoreTurnPayload() {
        val json = """
            {"requestId":"cr_1","status":"failed","workflowId":"unresolved",
            "visibility":{"waitingForApproval":false,"unresolved":false,
            "externalAction":"none_recorded","detail":null}}
        """.trimIndent()
        val decoded = ownerApiMoshi().adapter(CoreTurnPayload::class.java).fromJson(json)
        assertEquals("cr_1", decoded?.requestId)
        assertEquals(false, decoded?.visibility?.unresolved)
        assertEquals("none_recorded", decoded?.visibility?.externalAction)
        val presented = presentCoreVisibility(decoded!!)
        assertEquals("External action none recorded", presented.detail)
        assertFalse(presented.showApprovalActions)
    }
}
