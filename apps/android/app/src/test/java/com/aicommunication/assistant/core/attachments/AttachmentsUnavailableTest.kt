package com.aicommunication.assistant.core.attachments

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import com.aicommunication.assistant.contracts.models.ErrorCode
import com.aicommunication.assistant.core.CoreConversationPage
import com.aicommunication.assistant.core.CorePendingApproval
import com.aicommunication.assistant.core.conversation.ConversationBackend
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.core.conversation.FakeConversationBackend
import com.aicommunication.assistant.core.conversation.InMemoryConversationThreadStore
import com.aicommunication.assistant.core.conversation.PendingAttachment
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.ui.SignInScreen
import com.aicommunication.assistant.ui.conversation.ConversationActions
import com.aicommunication.assistant.ui.conversation.ConversationScreen
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Server ATTACHMENTS_ENABLED off: attachment routes return 403. Ordinary conversation,
 * history, sign-in and the approval card must stay usable. Synthetic data only.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class AttachmentsUnavailableTest {
    private val dispatcher = StandardTestDispatcher()

    @get:Rule
    val composeRule = createComposeRule()

    private class RecordingBackend(
        val fake: FakeConversationBackend
    ) : ConversationBackend by fake {
        val sentAttachments = mutableListOf<List<String>>()

        override suspend fun askWithAttachments(
            idempotencyKey: String,
            message: String,
            parentRequestId: String?,
            attachmentIds: List<String>
        ): OwnerApiResult<com.aicommunication.assistant.core.CoreTurnPayload> {
            sentAttachments += attachmentIds
            return fake.ask(idempotencyKey, message, parentRequestId)
        }
    }

    private class ForbiddenTransport : AttachmentTransport {
        var uploads = 0
        var details = 0

        override suspend fun upload(upload: PreparedUpload): OwnerApiResult<CoreAttachmentDto> {
            uploads += 1
            return OwnerApiResult.HttpError(403, ErrorCode.FORBIDDEN, "Attachments are off.", null)
        }

        override suspend fun detail(attachmentId: String): OwnerApiResult<CoreAttachmentDto> {
            details += 1
            return OwnerApiResult.HttpError(403, ErrorCode.FORBIDDEN, "Attachments are off.", null)
        }

        override suspend fun delete(attachmentId: String) =
            OwnerApiResult.HttpError(403, ErrorCode.FORBIDDEN, "Attachments are off.", null)
    }

    private val preparer = AttachmentPreparer { item ->
        PreparedUpload(byteArrayOf(1, 2, 3), item.displayName, "image/jpeg")
    }

    private val photo =
        PendingAttachment("content://synthetic/1", "kitchen.jpg", "image/jpeg", true)

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun viewModel(
        backend: ConversationBackend,
        transport: AttachmentTransport,
        store: InMemoryConversationThreadStore = InMemoryConversationThreadStore()
    ) = ConversationViewModel(
        backend,
        store,
        {},
        true,
        transport,
        preparer
    )

    @Test
    fun a403UploadSendsNothingAndLeavesTheComposerReady() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        val backend = RecordingBackend(fake)
        val transport = ForbiddenTransport()
        val vm = viewModel(backend, transport)
        vm.addAttachments(listOf(photo))
        vm.onDraftChanged("Photo")
        vm.send()
        advanceUntilIdle()

        assertEquals(1, transport.uploads)
        assertTrue(fake.asks.isEmpty())
        assertTrue(backend.sentAttachments.isEmpty())
        assertEquals(listOf(photo), vm.state.value.attachments)
        assertEquals("Photo", vm.state.value.draft)
        assertTrue(vm.state.value.turns.isEmpty())
        assertTrue(vm.state.value.canSend)
    }

    @Test
    fun historyPlainAskAndApprovalStillWorkAfterAttachment403() = runTest(dispatcher) {
        val store = InMemoryConversationThreadStore()
        store.setLatestRequestId("r2")
        val fake = FakeConversationBackend()
        fake.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                items = listOf(
                    FakeConversationBackend.item(
                        "r2",
                        "completed",
                        "And the parking?",
                        "One stall.",
                        parent = "r1"
                    ),
                    FakeConversationBackend.item(
                        "r1",
                        "completed",
                        "Describe the unit.",
                        "Two bedrooms."
                    )
                )
            )
        )
        fake.stateSequence(
            "r2",
            OwnerApiResult.Success(
                FakeConversationBackend.payload("r2", "completed", history = listOf("r2", "r1"))
            )
        )
        fake.askResults += OwnerApiResult.Success(FakeConversationBackend.payload("r3", "queued"))
        fake.stateSequence(
            "r3",
            OwnerApiResult.Success(
                FakeConversationBackend.payload("r3", "awaiting_approval").copy(
                    pendingApproval = CorePendingApproval(
                        approvalId = "a1",
                        summary = "Send it",
                        actionHash = "h1"
                    )
                )
            )
        )
        val backend = RecordingBackend(fake)
        val transport = ForbiddenTransport()
        val vm = viewModel(backend, transport, store)
        vm.start()
        advanceUntilIdle()
        assertEquals(listOf("r1", "r2"), vm.state.value.turns.map { it.requestId })
        assertEquals("Two bedrooms.", vm.state.value.turns[0].answer)

        vm.addAttachments(listOf(photo))
        vm.onDraftChanged("Photo")
        vm.send()
        advanceUntilIdle()
        assertTrue(backend.sentAttachments.isEmpty())
        assertEquals(listOf("r1", "r2"), vm.state.value.turns.map { it.requestId })

        vm.removeAttachment(photo.uri)
        vm.onDraftChanged("No files")
        vm.send()
        advanceUntilIdle()
        assertEquals(1, fake.asks.size)
        assertEquals("No files", fake.asks.single().message)
        assertEquals(TurnPhase.NeedsApproval, vm.state.value.turns.last().phase)
        assertEquals("a1", vm.state.value.turns.last().pendingApproval?.approvalId)

        val opened = mutableListOf<String>()
        val collector = launch { vm.openAttachmentUrls.collect { opened += it } }
        vm.openAttachment("att_" + "a".repeat(32))
        advanceUntilIdle()
        collector.cancel()
        assertEquals(1, transport.details)
        assertTrue(opened.isEmpty())
    }

    @Test
    fun conversationSignInAndApprovalStayOnScreenWhenAttachmentsAreRefused() = runTest(dispatcher) {
        val fake = FakeConversationBackend()
        val backend = RecordingBackend(fake)
        val vm = viewModel(backend, ForbiddenTransport())
        vm.addAttachments(listOf(photo))
        vm.onDraftChanged("Photo")
        vm.send()
        advanceUntilIdle()

        val history = ConversationTurn(
            key = "r1",
            requestId = "r1",
            parentRequestId = null,
            kind = TurnKind.Ask,
            message = "Describe the unit.",
            answer = "Two bedrooms.",
            phase = TurnPhase.Answered
        )
        val approval = ConversationTurn(
            key = "r2",
            requestId = "r2",
            parentRequestId = "r1",
            kind = TurnKind.Ask,
            message = "Post it",
            answer = null,
            phase = TurnPhase.NeedsApproval,
            pendingApproval = CorePendingApproval(
                approvalId = "a1",
                summary = "Post the synthetic draft",
                actionHash = "h"
            )
        )
        composeRule.setContent {
            AicaaFoundationTheme {
                ConversationScreen(
                    state = vm.state.value.copy(turns = listOf(history, approval)),
                    actions = ConversationActions()
                )
            }
        }
        composeRule.onNodeWithTag("conversation_screen").assertIsDisplayed()
        composeRule.onNodeWithText("Describe the unit.").assertIsDisplayed()
        composeRule.onNodeWithText("Two bedrooms.").assertIsDisplayed()
        composeRule.onNodeWithTag("approval_card").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_input").assertIsDisplayed()
        composeRule.onNodeWithTag("composer_send").assertIsEnabled()
        composeRule.onNodeWithTag("composer_attachments").assertIsDisplayed()
    }

    @Test
    fun signInScreenStaysAvailableWhenAttachmentsAreOff() {
        composeRule.setContent {
            AicaaFoundationTheme {
                SignInScreen(
                    errorMessage = null,
                    connectivityIssue = false,
                    signingIn = false,
                    onSignIn = {},
                    onRetry = {}
                )
            }
        }
        composeRule.onNodeWithTag("sign_in_screen").assertIsDisplayed()
        composeRule.onNodeWithText("Sign in with Google").assertIsDisplayed()
    }
}
