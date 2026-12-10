package com.aicommunication.assistant.ui

import android.app.Application
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.filter
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onChildren
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.owner.OwnerKeystore
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h1200dp")
class OwnerKeyCheckScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun showsSpkiCopyAndTestSign() {
        var copied = false
        val pem = "-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n"
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(
                        spkiPem = pem,
                        spkiSha256 = "abc",
                        backing = "StrongBox; inside secure hardware"
                    ),
                    onCopy = { copied = true },
                    onTestSign = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_check").assertIsDisplayed()
        composeRule.onNodeWithTag("owner_spki").assertIsDisplayed()
        composeRule.onNodeWithText("SPKI SHA-256: abc").assertIsDisplayed()
        composeRule.onNodeWithTag("owner_spki_copy").performClick()
        assertTrue(copied)
        composeRule.onNodeWithTag("owner_key_test_sign").assertIsDisplayed()
    }

    @Test
    fun showsScreenLockMessageAndHidesTheKey() {
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(screenLockMissing = true),
                    onCopy = {},
                    onTestSign = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_no_screen_lock").assertIsDisplayed()
        composeRule.onNodeWithText("Owner signing key is not available on this device.")
            .assertIsDisplayed()
    }

    @Test
    fun signTimeInvalidationShowsTheReenrollButton() {
        val failed = ownerKeyCheckAfterSignError(
            OwnerKeyCheckState(spkiPem = "pem"),
            OwnerKeystore.REENROLL_MESSAGE
        )
        assertTrue(failed.needsReenrollment)
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = failed,
                    onCopy = {},
                    onTestSign = {},
                    onReenroll = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_reenroll").assertIsDisplayed()
        composeRule.onNodeWithText("FAIL").assertIsDisplayed()
    }

    @Test
    fun showsReenrollWhenTheKeyCannotBeReused() {
        var replaced = false
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(
                        needsReenrollment = true,
                        error = "This owner key cannot be used."
                    ),
                    onCopy = {},
                    onTestSign = {},
                    onReenroll = { replaced = true }
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_check")
            .onChildren()
            .filter(hasTestTag("owner_key_reenroll"))
            .assertCountEquals(0)
        composeRule.onNodeWithTag("owner_key_reenroll").assertIsEnabled().performClick()
        assertTrue(replaced)
    }

    @Test
    fun createButton_isEnabledAndCallsCreationWhenThereIsNoKey() {
        var created = false
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(offerCreate = true),
                    onCopy = {},
                    onTestSign = {},
                    onReenroll = { created = true }
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_check")
            .onChildren()
            .filter(hasTestTag("owner_key_reenroll"))
            .assertCountEquals(0)
        composeRule.onNodeWithTag("owner_key_reenroll").assertIsEnabled().performClick()
        assertTrue(created)
    }

    @Test
    fun arbitraryError_isShownAndDoesNotOfferCreate() {
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(
                        error = "ProviderException: keystore failed",
                        offerCreate = false
                    ),
                    onCopy = {},
                    onTestSign = {},
                    onReenroll = {}
                )
            }
        }
        composeRule.onNodeWithText("ProviderException: keystore failed").assertIsDisplayed()
        composeRule.onAllNodesWithTag("owner_key_reenroll").assertCountEquals(0)
    }

    @Test
    fun showsPassOrFail() {
        composeRule.setContent {
            AicaaFoundationTheme {
                OwnerKeyCheckScreen(
                    state = OwnerKeyCheckState(spkiPem = "pem", signResult = "PASS"),
                    onCopy = {},
                    onTestSign = {}
                )
            }
        }
        composeRule.onNodeWithTag("owner_key_sign_result").assertIsDisplayed()
        composeRule.onNodeWithText("PASS").assertIsDisplayed()
    }
}
