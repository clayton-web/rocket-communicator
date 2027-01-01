package com.aicommunication.assistant.ui.conversation

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.core.CorePendingApproval
import com.aicommunication.assistant.core.conversation.ConversationBanner
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.PendingAttachment
import com.aicommunication.assistant.core.conversation.RecentRequest
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Synthetic data only. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class ConversationScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    private fun turn(
        id: String,
        message: String?,
        answer: String?,
        phase: TurnPhase,
        approval: CorePendingApproval? = null
    ) = ConversationTurn(
        key = id,
        requestId = id,
        parentRequestId = null,
        kind = TurnKind.Ask,
        message = message,
        answer = answer,
        phase = phase,
        pendingApproval = approval
    )

    private val answered = turn(
        "r1",
        "Compare the three synthetic units.",
        "Here is the comparison:\n\n| Unit | Rent |\n|---|---|\n| A | 2,100 |\n| B | 2,350 |\n\n" +
            "[Floor plan](https://example.com/plan.pdf)",
        TurnPhase.Answered
    )

    private fun show(
        state: ConversationUiState,
        actions: ConversationActions = ConversationActions(),
        dark: Boolean = false
    ) {
        composeRule.setContent {
            AicaaFoundationTheme(darkTheme = dark) {
                ConversationScreen(state = state, actions = actions)
            }
        }
    }

    @Test
    fun emptyConversationInvitesAMessage() {
        show(ConversationUiState())
        composeRule.onNodeWithTag("conversation_empty").assertIsDisplayed()
        composeRule.onNodeWithText("What can I help with?").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsNotEnabled()
    }

    @Test
    fun sharedBrowserScreenshotRendersInline() {
        val screenshot = com.aicommunication.assistant.core.conversation.TurnAttachment(
            attachmentId = "att_shot",
            fileName = "browser-screenshot.jpg",
            isImage = true,
            fromAssistant = true,
            available = true,
            producer = "browser-screenshot"
        )
        val reply = turn("shot", "Show the browser", "Here is the page.", TurnPhase.Answered)
            .copy(attachments = listOf(screenshot))
        show(
            ConversationUiState(turns = listOf(reply)),
            ConversationActions(
                loadScreenshot = {
                    android.graphics.Bitmap.createBitmap(
                        320,
                        180,
                        android.graphics.Bitmap.Config.ARGB_8888
                    )
                }
            )
        )
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("browser_screenshot_att_shot").assertIsDisplayed()
    }

    @Test
    fun answeredTurnRendersBubbleTableAndDocument() {
        show(ConversationUiState(turns = listOf(answered)))
        composeRule.onNodeWithText("Compare the three synthetic units.").assertIsDisplayed()
        composeRule.onNodeWithTag("rich_table").assertIsDisplayed()
        composeRule.onNodeWithText("2,350").assertIsDisplayed()
        composeRule.onNodeWithTag("rich_document").assertIsDisplayed()
        composeRule.onNodeWithTag("turn_correct").assertIsDisplayed()
    }

    @Test
    fun workingTurnShowsProgressAndCancel() {
        var cancelled: String? = null
        show(
            ConversationUiState(
                turns = listOf(turn("r2", "Draft a reply", null, TurnPhase.Working)),
                draft = "next"
            ),
            ConversationActions(onCancel = { cancelled = it })
        )
        composeRule.onNodeWithTag("turn_status").assertIsDisplayed()
        composeRule.onNodeWithTag("conversation_subtitle").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_one_at_a_time").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsNotEnabled()
        composeRule.onNodeWithTag("turn_cancel").performClick()
        assertEquals("r2", cancelled)
    }

    @Test
    fun waitingTurnExplainsReconnectAndKeepsCancel() {
        show(
            ConversationUiState(
                turns = listOf(
                    turn("r4", "Draft a reply", null, TurnPhase.Working).copy(
                        executionAvailability =
                        com.aicommunication.assistant.core.CoreExecutionAvailability(
                            state = "waiting",
                            title = "Waiting for execution computer",
                            detail = "This request is waiting for the execution " +
                                "computer to reconnect. You can cancel it."
                        )
                    )
                )
            )
        )
        composeRule.onAllNodesWithText("Waiting for execution computer")
            .fetchSemanticsNodes()
            .also { assertEquals(2, it.size) }
        composeRule.onNodeWithText(
            "This request is waiting for the execution computer to reconnect. " +
                "You can cancel it."
        ).assertIsDisplayed()
        composeRule.onNodeWithTag("turn_cancel").assertIsDisplayed()
        composeRule.onNodeWithText("Working on it…").assertDoesNotExist()
    }

    @Test
    fun stoppedTurnDoesNotPromiseReconnect() {
        show(
            ConversationUiState(
                turns = listOf(
                    turn("r5", "Draft a reply", null, TurnPhase.Working).copy(
                        executionAvailability =
                        com.aicommunication.assistant.core.CoreExecutionAvailability(
                            state = "stopped",
                            title = "Execution computer is stopped",
                            detail = "The execution computer was stopped. This request " +
                                "will not resume on its own. You can cancel it."
                        )
                    )
                )
            )
        )
        composeRule.onAllNodesWithText("Execution computer is stopped")
            .fetchSemanticsNodes()
            .also { assertEquals(2, it.size) }
        composeRule.onNodeWithText(
            "The execution computer was stopped. This request will not resume " +
                "on its own. You can cancel it."
        ).assertIsDisplayed()
        composeRule.onNodeWithText("Waiting for execution computer").assertDoesNotExist()
    }

    @Test
    fun sendIsEnabledWithADraftAndCallsSend() {
        var sent = 0
        show(ConversationUiState(draft = "Hello"), ConversationActions(onSend = { sent++ }))
        composeRule.onNodeWithTag("composer_send").assertIsEnabled().performClick()
        assertEquals(1, sent)
    }

    @Test
    fun approvalWithoutASignedActionOffersOnlyReject() {
        var rejected: String? = null
        val approval =
            CorePendingApproval(
                approvalId = "a1",
                summary = "Post the synthetic draft",
                actionHash = "h"
            )
        show(
            ConversationUiState(
                turns = listOf(turn("r3", "Post it", null, TurnPhase.NeedsApproval, approval))
            ),
            ConversationActions(onReject = { rejected = it })
        )
        composeRule.onNodeWithTag("approval_card").assertIsDisplayed()
        composeRule.onNodeWithText("Post the synthetic draft").assertIsDisplayed()
        composeRule.onNodeWithTag("core_confirm_unavailable").assertIsDisplayed()
        composeRule.onNodeWithTag("core_reject_button").performClick()
        assertEquals("r3", rejected)
    }

    @Test
    fun unsentTurnOffersRetry() {
        var retried: String? = null
        show(
            ConversationUiState(
                turns = listOf(turn("local-1", "Hello", null, TurnPhase.NotSent)),
                banner = ConversationBanner.Offline
            ),
            ConversationActions(onRetry = { retried = it })
        )
        composeRule.onNodeWithTag("conversation_banner").assertIsDisplayed()
        composeRule.onNodeWithTag("turn_retry").performClick()
        assertEquals("local-1", retried)
    }

    @Test
    fun attachmentsAreListedAndCanBeSent() {
        show(
            ConversationUiState(
                draft = "With a photo",
                attachmentsEnabled = true,
                attachments = listOf(
                    PendingAttachment("content://synthetic/1", "kitchen.jpg", "image/jpeg", true)
                )
            )
        )
        composeRule.onNodeWithTag("composer_attach").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_attachments").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_attachments_unavailable").assertDoesNotExist()
        composeRule.onNodeWithTag("composer_send").assertIsEnabled()
    }

    @Test
    fun attachButtonIsHiddenWhenTheFlagIsOff() {
        show(ConversationUiState(draft = "x"))
        composeRule.onNodeWithTag("composer_attach").assertDoesNotExist()
    }

    @Test
    fun conversationsPickerListsAndOpensAPreviousThread() {
        var opened: String? = null
        show(
            ConversationUiState(
                conversationsOpen = true,
                conversations = listOf(
                    com.aicommunication.assistant.core.conversation.ConversationSummary(
                        "r_old",
                        "2026-12-19T18:00:00.000Z",
                        "Phone conversation",
                        true
                    )
                )
            ),
            ConversationActions(onOpenConversation = { opened = it })
        )
        composeRule.onNodeWithTag("conversation_picker").assertIsDisplayed()
        composeRule.onNodeWithText("Phone conversation").assertIsDisplayed()
        composeRule.onNodeWithTag("conversation_picker_item").performClick()
        assertEquals("r_old", opened)
    }

    @Test
    fun activityListsRecentRequestsAndOpensOne() {
        var opened: String? = null
        composeRule.setContent {
            AicaaFoundationTheme(darkTheme = false) {
                ActivityScreen(
                    recent = listOf(
                        RecentRequest(
                            "r1",
                            "completed",
                            "step6.readonly",
                            "2026-12-15T23:05:00.000Z"
                        )
                    ),
                    onBack = {},
                    onOpenRequest = { opened = it },
                    onNewConversation = {},
                    onOpenTools = {},
                    onOpenDiagnostics = {},
                    zone = ZoneId.of("America/Vancouver")
                )
            }
        }
        composeRule.onNodeWithText("Conversation").assertIsDisplayed()
        composeRule.onNodeWithText("Done").assertIsDisplayed()
        composeRule.onNodeWithTag("activity_item").performClick()
        assertEquals("r1", opened)
    }
}
