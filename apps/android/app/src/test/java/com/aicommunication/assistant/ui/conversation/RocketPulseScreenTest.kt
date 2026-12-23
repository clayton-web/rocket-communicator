package com.aicommunication.assistant.ui.conversation

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.voice.VoicePhase
import com.aicommunication.assistant.core.voice.VoiceSessionController
import com.aicommunication.assistant.core.voice.VoiceUiState
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class RocketPulseScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun standbyInitializingListeningProcessingSpeakingAndErrorAreDistinct() {
        val voice = mutableStateOf(VoiceUiState(enabled = true, phase = VoicePhase.Idle))
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(),
                        actions = ConversationActions(),
                        voice = voice.value
                    )
                }
            }
        }
        composeRule.onNodeWithTag("rocket_pulse_standby", useUnmergedTree = true)
            .assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Initializing,
            capturing = true,
            statusMessage = VoiceSessionController.INITIALIZING
        )
        composeRule.onNodeWithTag("rocket_pulse_initializing", useUnmergedTree = true)
            .assertIsDisplayed()
        composeRule.onNodeWithText(VoiceSessionController.INITIALIZING).assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Listening,
            capturing = true,
            micActive = true,
            voiceIntensity = 0.7f,
            partialTranscript = "Compare the three units",
            statusMessage = VoiceSessionController.LISTENING
        )
        composeRule.onNodeWithTag("rocket_pulse_listening", useUnmergedTree = true)
            .assertIsDisplayed()
        composeRule.onNodeWithTag("voice_partial").assertIsDisplayed()
        composeRule.onNodeWithText("Compare the three units").assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Processing,
            statusMessage = VoiceSessionController.PROCESSING
        )
        composeRule.onNodeWithTag("rocket_pulse_processing", useUnmergedTree = true)
            .assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Speaking,
            speaking = true,
            statusMessage = VoiceSessionController.SPEAKING
        )
        composeRule.onNodeWithTag("rocket_pulse_speaking", useUnmergedTree = true)
            .assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Idle,
            alert = true,
            statusMessage = "Listening cancelled. Nothing was sent."
        )
        composeRule.onNodeWithTag("rocket_pulse_error", useUnmergedTree = true)
            .assertIsDisplayed()
        composeRule.onNodeWithText("Listening cancelled. Nothing was sent.").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_input").assertIsDisplayed()
    }

    @Test
    fun listeningPulseIsHiddenWhenMicIsInactive() {
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(),
                        actions = ConversationActions(),
                        voice = VoiceUiState(
                            enabled = true,
                            phase = VoicePhase.Listening,
                            capturing = false,
                            micActive = false,
                            statusMessage = VoiceSessionController.PROCESSING
                        )
                    )
                }
            }
        }
        composeRule.onNodeWithTag("rocket_pulse_listening", useUnmergedTree = true)
            .assertDoesNotExist()
        composeRule.onNodeWithTag("rocket_pulse_processing", useUnmergedTree = true)
            .assertIsDisplayed()
    }

    @Test
    fun cancelListeningHidesAfterTheSpokenTurnIsSubmitted() {
        val voice = mutableStateOf(
            VoiceUiState(
                enabled = true,
                phase = VoicePhase.Listening,
                capturing = true,
                micActive = true,
                statusMessage = VoiceSessionController.LISTENING
            )
        )
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(),
                        actions = ConversationActions(),
                        voice = voice.value
                    )
                }
            }
        }
        composeRule.onNodeWithTag("voice_cancel_listening").assertIsDisplayed()
        composeRule.onNodeWithText("Cancel listening").assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Processing,
            submitted = false,
            statusMessage = VoiceSessionController.PROCESSING
        )
        composeRule.onNodeWithTag("voice_cancel_listening").assertIsDisplayed()
        composeRule.onNodeWithTag("voice_end").assertIsDisplayed()

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Processing,
            submitted = true,
            statusMessage = VoiceSessionController.PROCESSING
        )
        composeRule.onNodeWithTag("voice_cancel_listening").assertDoesNotExist()
        composeRule.onNodeWithTag("voice_end").assertIsDisplayed()
        composeRule.onNodeWithText("End voice").assertIsDisplayed()
    }

    @Test
    fun tappingRocketPulseStartsFinishesAndStopsWithoutSubmittingDuringProcessing() {
        var spoken = 0
        var stopped = 0
        val voice = mutableStateOf(VoiceUiState(enabled = true, phase = VoicePhase.Idle))
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(),
                        actions = ConversationActions(),
                        voice = voice.value,
                        voiceActions = VoiceActions(
                            onSpeak = { spoken++ },
                            onStopPlayback = { stopped++ }
                        )
                    )
                }
            }
        }
        composeRule.onNodeWithTag("rocket_pulse").assertIsDisplayed().performClick()
        assertEquals(1, spoken)

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Listening,
            capturing = true,
            micActive = true,
            statusMessage = VoiceSessionController.LISTENING
        )
        composeRule.onNodeWithTag("rocket_pulse").performClick()
        assertEquals(2, spoken)

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Processing,
            submitted = true,
            statusMessage = VoiceSessionController.PROCESSING
        )
        composeRule.onNodeWithTag("rocket_pulse").performClick()
        assertEquals(2, spoken)

        voice.value = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Speaking,
            speaking = true,
            statusMessage = VoiceSessionController.SPEAKING
        )
        composeRule.onNodeWithTag("rocket_pulse").performClick()
        assertEquals(1, stopped)
        composeRule.onNodeWithTag("voice_speak").assertIsDisplayed()
    }
}
