package com.aicommunication.assistant.ui.conversation

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
import com.aicommunication.assistant.core.voice.VoicePhase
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
class ConversationVoiceScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    private fun setConversation(
        state: ConversationUiState = ConversationUiState(),
        voice: VoiceUiState = VoiceUiState(),
        voiceActions: VoiceActions = VoiceActions()
    ) {
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = state,
                        actions = ConversationActions(),
                        voice = voice,
                        voiceActions = voiceActions
                    )
                }
            }
        }
    }

    @Test
    fun defaultConversationHidesVoiceControls() {
        setConversation()
        composeRule.onNodeWithTag("voice_speak").assertDoesNotExist()
        composeRule.onNodeWithTag("rocket_pulse").assertDoesNotExist()
        composeRule.onNodeWithTag("composer_send").assertIsDisplayed()
    }

    @Test
    fun enabledVoiceShowsSpeakAndKeepsTextComposer() {
        var spoken = 0
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(draft = "Typed follow-up"),
                        actions = ConversationActions(),
                        voice = VoiceUiState(enabled = true, phase = VoicePhase.Idle),
                        voiceActions = VoiceActions(onSpeak = { spoken++ })
                    )
                }
            }
        }
        composeRule.onNodeWithTag("voice_speak").assertIsDisplayed().performClick()
        composeRule.onNodeWithTag("composer_input").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsDisplayed()
        composeRule.onNodeWithTag("rocket_pulse_standby", useUnmergedTree = true)
            .assertIsDisplayed()
        assertEquals(1, spoken)
    }

    @Test
    fun listeningAndSpeakingStatesAreVisibleAndStoppable() {
        var stoppedPlayback = 0
        composeRule.setContent {
            AicaaFoundationTheme {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(
                            turns = listOf(
                                ConversationTurn(
                                    key = "r1",
                                    requestId = "r1",
                                    parentRequestId = null,
                                    kind = TurnKind.Ask,
                                    message = "Hello",
                                    answer = "Written answer stays.",
                                    phase = TurnPhase.Answered
                                )
                            )
                        ),
                        actions = ConversationActions(),
                        voice = VoiceUiState(
                            enabled = true,
                            phase = VoicePhase.Speaking,
                            speaking = true
                        ),
                        voiceActions = VoiceActions(onStopPlayback = { stoppedPlayback++ })
                    )
                }
            }
        }
        composeRule.onNodeWithTag("voice_status").assertIsDisplayed()
        composeRule.onNodeWithTag("rocket_pulse_speaking", useUnmergedTree = true)
            .assertIsDisplayed()
        composeRule.onNodeWithTag("voice_stop_speaking").assertIsDisplayed().performClick()
        composeRule.onNodeWithTag("turn_correct").assertIsDisplayed()
        assertEquals(1, stoppedPlayback)
    }

    @Test
    fun permissionDenialMessageDoesNotHideTextSend() {
        setConversation(
            state = ConversationUiState(draft = "Still typed"),
            voice = VoiceUiState(
                enabled = true,
                phase = VoicePhase.PermissionDenied,
                statusMessage = "Microphone access is off.",
                alert = true
            )
        )
        composeRule.onNodeWithTag("voice_status").assertIsDisplayed()
        composeRule.onNodeWithTag("rocket_pulse_error", useUnmergedTree = true)
            .assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsDisplayed()
    }
}
