package com.aicommunication.assistant.ui.conversation

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import com.aicommunication.assistant.core.conversation.ConversationBanner
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.RichBlock
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** TalkBack labels, 200% font, failed history, long answers and narrow tables. Synthetic data. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class ConversationAccessibilityTest {
    @get:Rule
    val composeRule = createComposeRule()

    private fun turn(id: String, message: String?, answer: String?, phase: TurnPhase) =
        ConversationTurn(id, id, null, TurnKind.Ask, message, answer, phase)

    private fun show(
        state: ConversationUiState,
        fontScale: Float = 1f,
        actions: ConversationActions = ConversationActions()
    ) {
        composeRule.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
                AicaaFoundationTheme(darkTheme = false) {
                    ConversationScreen(state = state, actions = actions)
                }
            }
        }
    }

    @Test
    fun talkBackLabelsNameTheComposerSendAndOwnerMessages() {
        show(
            ConversationUiState(
                turns = listOf(turn("r1", "Hello there", "Hi!", TurnPhase.Answered))
            )
        )
        composeRule.onNodeWithContentDescription("Message Rocket").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("Send").assertHasClickAction()
        composeRule.onNodeWithContentDescription("You said: Hello there").assertIsDisplayed()
        composeRule.onNodeWithContentDescription("New conversation").assertHasClickAction()
        composeRule.onNodeWithContentDescription("Activity").assertHasClickAction()
        composeRule.onNodeWithText("Conversations").assertHasClickAction()
    }

    @Test
    fun fontScale200KeepsComposerSendAndAnswerReachable() {
        show(
            ConversationUiState(
                turns = listOf(
                    turn(
                        "r1",
                        "Compare the synthetic units please.",
                        "| Unit | Beds | Rent |\n|---|---|---|\n" +
                            "| A | 1 | 2,100 |\n| B | 2 | 2,350 |",
                        TurnPhase.Answered
                    )
                ),
                draft = "Next question"
            ),
            fontScale = 2f
        )
        composeRule.onNodeWithTag("composer_input").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsDisplayed()
        composeRule.onNodeWithTag("rich_table").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("2,350").assertExists()
    }

    @Test
    fun failedHistoryLoadOffersTryAgainInsteadOfTheEmptyGreeting() {
        var reloads = 0
        show(
            ConversationUiState(historyFailed = true, banner = ConversationBanner.Offline),
            actions = ConversationActions(onReload = { reloads++ })
        )
        composeRule.onNodeWithTag("conversation_history_failed").assertIsDisplayed()
        composeRule.onNodeWithTag("conversation_empty").assertDoesNotExist()
        composeRule.onNodeWithTag("conversation_history_retry").performClick()
        assertEquals(1, reloads)
    }

    @Test
    fun longAnswerIsCollapsedWithShowMore() {
        val paragraph = "This is a synthetic paragraph that repeats to make a long answer. "
        val answer = List(12) { paragraph.repeat(4) }.joinToString("\n\n")
        show(
            ConversationUiState(
                turns = listOf(turn("r1", "Tell me everything", answer, TurnPhase.Answered))
            )
        )
        composeRule.onNodeWithTag("rich_answer_toggle").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Show more").performClick()
        composeRule.onNodeWithText("Show less").assertExists()
    }

    @Test
    fun leadingBlocksCutsOnBlockBoundaries() {
        val blocks = listOf(
            RichBlock.Paragraph("a".repeat(40)),
            RichBlock.Paragraph("b".repeat(40)),
            RichBlock.Paragraph("c".repeat(40))
        )
        assertEquals(2, leadingBlocks(blocks, 80).size)
        assertEquals(1, leadingBlocks(blocks, 10).size)
        assertTrue(leadingBlocks(emptyList(), 10).isEmpty())
    }
}
