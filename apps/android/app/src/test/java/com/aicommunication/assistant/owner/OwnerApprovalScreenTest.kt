package com.aicommunication.assistant.owner

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class OwnerApprovalScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    private val fields = BoundActionFields(
        actionId = "abcdef0123456789",
        method = "POST",
        url = "https://10.88.1.1:8443/submit",
        host = "10.88.1.1:8443",
        contentType = "application/x-www-form-urlencoded",
        cost = "0",
        digest = "ab".repeat(32),
        expiresAtEpochMs = 1_700_000_000_000L,
        nonce = "n".repeat(64)
    )

    @Test
    fun screen_showsBoundFieldsAndDoesNotShowTheRawBody() {
        val shown = actionPresentation(fields) ?: error("presentation")
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerApprovalScreen(
                    presentation = shown,
                    confirmEnabled = true,
                    onConfirm = {},
                    onReject = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_approval").assertIsDisplayed()
        composeRule.onNodeWithTag("owner_approval_credential").assertIsDisplayed()
        composeRule.onNodeWithText("Confirm with your fingerprint or your screen lock.")
            .assertIsDisplayed()
        composeRule.onNodeWithText("Method POST").assertIsDisplayed()
        composeRule.onNodeWithText("Origin https://10.88.1.1:8443").assertIsDisplayed()
        composeRule.onNodeWithText("Path /submit").assertIsDisplayed()
        composeRule.onNodeWithText("Body form").assertIsDisplayed()
        composeRule.onNodeWithText("Cost 0").assertIsDisplayed()
        composeRule.onNodeWithText("Expires 2023-11-14T22:13:20Z").assertIsDisplayed()
        composeRule.onNodeWithText("s2-secret-body-value", substring = true).assertDoesNotExist()
    }

    @Test
    fun confirm_signsTheCanonicalMessage() {
        val shown = actionPresentation(fields) ?: error("presentation")
        val signer = SyntheticP256Signer()
        var signed: ByteArray? = null
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerApprovalScreen(
                    presentation = shown,
                    confirmEnabled = true,
                    onConfirm = {
                        val payload = S2OwnerMessage.canonical(
                            fields.actionId,
                            fields.digest,
                            fields.expiresAtEpochMs,
                            fields.cost,
                            "n".repeat(64)
                        )
                        signer.sign(
                            payload.toByteArray(),
                            onSigned = { signed = it },
                            onError = { error(it) }
                        )
                    },
                    onReject = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_approval_confirm").performClick()
        val signature = signed ?: error("not signed")
        val payload = S2OwnerMessage.canonical(
            fields.actionId,
            fields.digest,
            fields.expiresAtEpochMs,
            fields.cost,
            "n".repeat(64)
        ).toByteArray()
        assertTrue(signer.verify(payload, signature))
        assertEquals(0x30, signature[0].toInt() and 0xff)
    }
}
