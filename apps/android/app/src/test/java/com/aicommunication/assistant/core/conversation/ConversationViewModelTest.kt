package com.aicommunication.assistant.core.conversation

import com.aicommunication.assistant.contracts.models.ErrorCode
import com.aicommunication.assistant.core.CoreConversationPage
import com.aicommunication.assistant.core.CorePendingApproval
import com.aicommunication.assistant.core.conversation.FakeConversationBackend.Companion.item
import com.aicommunication.assistant.core.conversation.FakeConversationBackend.Companion.payload
import com.aicommunication.assistant.core.conversation.FakeConversationBackend.Companion.summary
import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConversationViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private lateinit var backend: FakeConversationBackend
    private lateinit var store: InMemoryConversationThreadStore
    private var keys = 0
    private var invalidated = 0

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        backend = FakeConversationBackend()
        store = InMemoryConversationThreadStore()
        keys = 0
        invalidated = 0
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun viewModel(attachments: Boolean = false) = ConversationViewModel(
        backend = backend,
        threadStore = store,
        onSessionInvalidated = { invalidated++ },
        attachmentsEnabled = attachments,
        newKey = { "key-${++keys}" }
    )

    @Test
    fun freshInstallOpensAnEmptyConversationWithoutNetwork() = runTest(dispatcher) {
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        assertTrue(vm.state.value.turns.isEmpty())
        assertTrue(backend.conversationReads.isEmpty())
    }

    @Test
    fun opensIntoTheRememberedThreadOldestFirst() = runTest(dispatcher) {
        store.setLatestRequestId("r2")
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                items = listOf(
                    item("r2", "completed", "And the parking?", "One stall.", parent = "r1"),
                    item("r1", "completed", "Describe the unit.", "Two bedrooms.")
                ),
                nextCursor = "c1"
            )
        )
        backend.stateSequence(
            "r2",
            OwnerApiResult.Success(payload("r2", "completed", history = listOf("r2", "r1")))
        )
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        val s = vm.state.value
        assertEquals(listOf("r1", "r2"), s.turns.map { it.requestId })
        assertEquals("Two bedrooms.", s.turns[0].answer)
        assertEquals("c1", s.olderCursor)
        assertEquals(listOf("r2", "r1"), s.recent.map { it.requestId })
    }

    @Test
    fun sendShowsSendingThenFollowsToTheAnswerAndRemembersTheThread() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.stateSequence(
            "r1",
            OwnerApiResult.Success(payload("r1", "running")),
            OwnerApiResult.Success(payload("r1", "completed", answer = "Here you go."))
        )
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("  Summarize the strata minutes.  ")
        vm.send()
        assertEquals(TurnPhase.Sending, vm.state.value.turns.single().phase)
        assertEquals("", vm.state.value.draft)
        advanceUntilIdle()
        val turn = vm.state.value.turns.single()
        assertEquals("r1", turn.requestId)
        assertEquals(TurnPhase.Answered, turn.phase)
        assertEquals("Here you go.", turn.answer)
        assertEquals("Summarize the strata minutes.", backend.asks.single().message)
        assertNull(backend.asks.single().parent)
        assertEquals("r1", store.latestRequestId())
    }

    @Test
    fun followUpCarriesTheNewestRequestAsParent() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "A"))
        backend.askResults +=
            OwnerApiResult.Success(payload("r2", "completed", answer = "B", parent = "r1"))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("First")
        vm.send()
        advanceUntilIdle()
        vm.onDraftChanged("And a follow-up")
        vm.send()
        advanceUntilIdle()
        assertEquals(listOf(null, "r1"), backend.asks.map { it.parent })
        assertEquals("r2", store.latestRequestId())
    }

    @Test
    fun oneRequestAtATimeUnlessCorrecting() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.stateSequence(
            "r1",
            OwnerApiResult.Success(payload("r1", "running")),
            OwnerApiResult.Success(payload("r1", "completed", answer = "Done"))
        )
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Long job")
        vm.send()
        // Let the ask land, but keep the follow from running to its 180 s bound.
        dispatcher.scheduler.runCurrent()
        vm.onDraftChanged("Another question")
        assertFalse(vm.state.value.canSend)
        vm.startCorrection("r1")
        assertTrue(vm.state.value.canSend)
        assertEquals("Long job", vm.state.value.draft)
    }

    @Test
    fun correctionCancelsTheRunningRequestFirst() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.askResults +=
            OwnerApiResult.Success(payload("r2", "completed", answer = "Fixed", parent = "r1"))
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "cancelled")))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Price it at 2400")
        vm.send()
        dispatcher.scheduler.runCurrent()
        vm.startCorrection("r1")
        vm.onDraftChanged("Price it at 2450")
        vm.send()
        advanceUntilIdle()
        assertEquals(listOf("r1"), backend.cancels)
        assertEquals(TurnPhase.Cancelled, vm.state.value.turns.first { it.requestId == "r1" }.phase)
        assertEquals("Price it at 2450", backend.asks.last().message)
        assertNull(vm.state.value.correctingKey)
    }

    @Test
    fun offlineSendIsKeptAndRetryReusesTheSameKey() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Connectivity
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "OK"))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Hello")
        vm.send()
        advanceUntilIdle()
        val unsent = vm.state.value.turns.single()
        assertEquals(TurnPhase.NotSent, unsent.phase)
        assertEquals(TurnNotice.Offline, unsent.notice)
        assertEquals(ConversationBanner.Offline, vm.state.value.banner)
        vm.retry(unsent.key)
        advanceUntilIdle()
        assertEquals(listOf("key-1", "key-1"), backend.asks.map { it.key })
        assertEquals(TurnPhase.Answered, vm.state.value.turns.single().phase)
    }

    @Test
    fun unauthorizedInvalidatesTheSession() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Unauthorized
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Hello")
        vm.send()
        advanceUntilIdle()
        assertEquals(1, invalidated)
        assertEquals(ConversationBanner.SignedOut, vm.state.value.banner)
    }

    @Test
    fun cancelOfAFinishedRequestSays409AlreadyFinished() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.stateSequence(
            "r1",
            OwnerApiResult.Success(payload("r1", "completed", answer = "Done"))
        )
        backend.cancelResults +=
            OwnerApiResult.HttpError(409, ErrorCode.ALREADY_TERMINAL, "Already terminal", null)
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Quick one")
        vm.send()
        dispatcher.scheduler.runCurrent()
        vm.cancel("r1")
        advanceUntilIdle()
        val turn = vm.state.value.turns.single()
        assertEquals(TurnPhase.Answered, turn.phase)
        assertEquals(TurnNotice.AlreadyFinished, turn.notice)
    }

    @Test
    fun awaitingApprovalCarriesThePendingApprovalAndRejectSettles() = runTest(dispatcher) {
        val approval =
            CorePendingApproval(approvalId = "a1", summary = "Send it", actionHash = "h1")
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.stateSequence(
            "r1",
            OwnerApiResult.Success(
                payload("r1", "awaiting_approval").copy(pendingApproval = approval)
            )
        )
        backend.decisionResults += OwnerApiResult.Success(payload("r1", "cancelled"))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Prepare and send")
        vm.send()
        advanceUntilIdle()
        val waiting = vm.state.value.turns.single()
        assertEquals(TurnPhase.NeedsApproval, waiting.phase)
        assertEquals("a1", waiting.pendingApproval?.approvalId)
        vm.rejectApproval(waiting.key)
        advanceUntilIdle()
        assertEquals(listOf("a1"), backend.rejects)
        assertEquals(TurnPhase.Cancelled, vm.state.value.turns.single().phase)
        assertNull(vm.state.value.turns.single().pendingApproval)
    }

    @Test
    fun missingThreadStartsFresh() = runTest(dispatcher) {
        store.setLatestRequestId("gone")
        backend.conversationResults +=
            OwnerApiResult.HttpError(404, ErrorCode.NOT_FOUND, "Not found", null)
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        assertNull(store.latestRequestId())
        assertTrue(vm.state.value.turns.isEmpty())
        assertNull(vm.state.value.banner)
    }

    @Test
    fun retainedTextIsHiddenPastRetention() = runTest(dispatcher) {
        store.setLatestRequestId("r1")
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                listOf(item("r1", "completed", "old", "old answer", retained = false)),
                null
            )
        )
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "completed")))
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        val turn = vm.state.value.turns.single()
        assertFalse(turn.textRetained)
        assertNull(turn.message)
        assertNull(turn.answer)
    }

    @Test
    fun loadOlderPrependsWithoutDuplicates() = runTest(dispatcher) {
        store.setLatestRequestId("r3")
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                listOf(item("r3", "completed", "c", "C"), item("r2", "completed", "b", "B")),
                "cur"
            )
        )
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                listOf(item("r2", "completed", "b", "B"), item("r1", "completed", "a", "A")),
                null
            )
        )
        backend.stateSequence("r3", OwnerApiResult.Success(payload("r3", "completed")))
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        vm.loadOlder()
        advanceUntilIdle()
        assertEquals(listOf("r1", "r2", "r3"), vm.state.value.turns.map { it.requestId })
        assertEquals("r3" to "cur", backend.conversationReads.last())
        assertNull(vm.state.value.olderCursor)
    }

    @Test
    fun previousConversationCanBeReopenedFromTheList() = runTest(dispatcher) {
        backend.conversationListResults += OwnerApiResult.Success(
            com.aicommunication.assistant.core.CoreConversationList(
                listOf(summary("r_old", "Phone conversation"))
            )
        )
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(
                items = listOf(item("r_old", "completed", "Phone conversation", "Saved.")),
                nextCursor = null
            )
        )
        backend.stateSequence(
            "r_old",
            OwnerApiResult.Success(payload("r_old", "completed", history = listOf("r_old")))
        )
        val vm = viewModel()
        vm.newConversation()
        vm.openConversations()
        advanceUntilIdle()
        assertEquals(listOf("r_old"), vm.state.value.conversations.map { it.requestId })
        vm.openThread("r_old")
        advanceUntilIdle()
        assertEquals("r_old", store.latestRequestId())
        assertEquals(listOf("r_old"), vm.state.value.turns.map { it.requestId })
        assertFalse(vm.state.value.conversationsOpen)
    }

    @Test
    fun newConversationForgetsTheThreadAndSendsWithoutParent() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "A"))
        backend.askResults += OwnerApiResult.Success(payload("r9", "completed", answer = "B"))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("One")
        vm.send()
        advanceUntilIdle()
        vm.newConversation()
        assertNull(store.latestRequestId())
        vm.onDraftChanged("Unrelated")
        vm.send()
        advanceUntilIdle()
        assertNull(backend.asks.last().parent)
        assertEquals(listOf("r9"), vm.state.value.turns.map { it.requestId })
    }

    @Test
    fun overLongDraftCannotBeSent() = runTest(dispatcher) {
        val vm = viewModel()
        vm.onDraftChanged("x".repeat(ConversationUiState.MESSAGE_MAX + 1))
        assertTrue(vm.state.value.draftTooLong)
        assertFalse(vm.state.value.canSend)
        vm.send()
        assertTrue(backend.asks.isEmpty())
    }

    @Test
    fun committedSpeechUsesTheOrdinaryAskPathAndParent() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "A"))
        backend.askResults +=
            OwnerApiResult.Success(payload("r2", "completed", answer = "B", parent = "r1"))
        val vm = viewModel()
        vm.start()
        assertTrue(vm.sendCommittedSpeech("First spoken instruction"))
        advanceUntilIdle()
        assertTrue(vm.sendCommittedSpeech("Follow up by voice"))
        advanceUntilIdle()
        assertEquals(
            listOf("First spoken instruction", "Follow up by voice"),
            backend.asks.map { it.message }
        )
        assertEquals(listOf(null, "r1"), backend.asks.map { it.parent })
        assertTrue(vm.isVoiceOrigin(vm.state.value.turns.last()))
        vm.onDraftChanged("Typed continuation")
        vm.send()
        advanceUntilIdle()
        assertEquals("Typed continuation", backend.asks.last().message)
        assertEquals("r2", backend.asks.last().parent)
    }

    @Test
    fun spokenTranscriptStaysInTheComposerWhenARequestIsAlreadyRunning() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "pending"))
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "running")))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Long job")
        vm.send()
        dispatcher.scheduler.runCurrent()
        assertFalse(vm.sendCommittedSpeech("Spoken follow-up"))
        assertEquals("Spoken follow-up", vm.state.value.draft)
        assertEquals(1, backend.asks.size)
        vm.onActivityStopped()
    }

    @Test
    fun spokenTranscriptDoesNotOverwriteTypedComposerText() = runTest(dispatcher) {
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Typed already")
        assertFalse(vm.sendCommittedSpeech("Spoken instead"))
        assertEquals("Typed already", vm.state.value.draft)
        assertTrue(backend.asks.isEmpty())
    }

    @Test
    fun spokenRetryReusesTheSameIdempotencyKey() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Connectivity
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "OK"))
        val vm = viewModel()
        vm.start()
        assertTrue(vm.sendCommittedSpeech("Hello by voice"))
        advanceUntilIdle()
        val unsent = vm.state.value.turns.single()
        vm.retry(unsent.key)
        advanceUntilIdle()
        assertEquals(listOf("key-1", "key-1"), backend.asks.map { it.key })
        assertTrue(backend.confirms.isEmpty())
        assertTrue(backend.cancels.isEmpty())
    }

    @Test
    fun attachmentsAreIgnoredWhenTheFlagIsOffAndCanBeSentWhenOn() = runTest(dispatcher) {
        val off = viewModel(attachments = false)
        off.addAttachments(listOf(PendingAttachment("content://x/1", "a.jpg", "image/jpeg", true)))
        assertTrue(off.state.value.attachments.isEmpty())
        val on = viewModel(attachments = true)
        on.addAttachments(listOf(PendingAttachment("content://x/1", "a.jpg", "image/jpeg", true)))
        on.onDraftChanged("With photo")
        // Attachments can now be sent with the message (upload wiring).
        assertTrue(on.state.value.canSend)
        on.removeAttachment("content://x/1")
        assertTrue(on.state.value.canSend)
    }
}
