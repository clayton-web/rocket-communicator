package com.aicommunication.assistant.core.conversation

import com.aicommunication.assistant.contracts.models.ErrorCode
import com.aicommunication.assistant.core.CoreConversationPage
import com.aicommunication.assistant.core.conversation.FakeConversationBackend.Companion.item
import com.aicommunication.assistant.core.conversation.FakeConversationBackend.Companion.payload
import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Process death, network changes and failed history loads. Synthetic data only. */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationRobustnessTest {
    private val dispatcher = StandardTestDispatcher()
    private lateinit var backend: FakeConversationBackend
    private lateinit var store: InMemoryConversationThreadStore

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        backend = FakeConversationBackend()
        store = InMemoryConversationThreadStore()
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun viewModel() = ConversationViewModel(backend = backend, threadStore = store)

    @Test
    fun draftSurvivesProcessDeath() = runTest(dispatcher) {
        val first = viewModel()
        first.start()
        first.onDraftChanged("Half-written question")
        // Process death: a new view model over the same store.
        val second = viewModel()
        second.start()
        advanceUntilIdle()
        assertEquals("Half-written question", second.state.value.draft)
    }

    @Test
    fun unsentMessageTextIsKeptForProcessDeathAndClearedOnceRecorded() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Connectivity
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Send this later")
        vm.send()
        advanceUntilIdle()
        assertEquals(TurnPhase.NotSent, vm.state.value.turns.single().phase)
        assertEquals("Send this later", store.draft())

        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "OK"))
        vm.retry(vm.state.value.turns.single().key)
        advanceUntilIdle()
        assertNull(store.draft())
    }

    @Test
    fun sendInterruptedByProcessDeathIsNotOfferedAgainOnceTheServerRecordedIt() =
        runTest(dispatcher) {
            // The send reached the server, but the app died before the reply arrived.
            store.setLatestRequestId("r1")
            store.setDraft("Recorded already")
            backend.conversationResults += OwnerApiResult.Success(
                CoreConversationPage(listOf(item("r1", "completed", "Recorded already", "A")), null)
            )
            backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "completed")))
            val vm = viewModel()
            vm.start()
            advanceUntilIdle()
            assertEquals("", vm.state.value.draft)
            assertNull(store.draft())
        }

    @Test
    fun failedHistoryLoadShowsTheFailedStateAndRecoversOnReload() = runTest(dispatcher) {
        store.setLatestRequestId("r1")
        backend.conversationResults += OwnerApiResult.Connectivity
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(listOf(item("r1", "completed", "Hi", "Hello")), null)
        )
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "completed")))
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        assertTrue(vm.state.value.historyFailed)
        assertEquals(ConversationBanner.Offline, vm.state.value.banner)

        vm.onNetworkAvailable()
        advanceUntilIdle()
        assertFalse(vm.state.value.historyFailed)
        assertNull(vm.state.value.banner)
        assertEquals(listOf("r1"), vm.state.value.turns.map { it.requestId })
    }

    @Test
    fun resumeRetriesAFailedHistoryLoad() = runTest(dispatcher) {
        store.setLatestRequestId("r1")
        backend.conversationResults +=
            OwnerApiResult.HttpError(503, ErrorCode.NOT_FOUND, "Unavailable", null)
        backend.conversationResults += OwnerApiResult.Success(
            CoreConversationPage(listOf(item("r1", "completed", "Hi", "Hello")), null)
        )
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "completed")))
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        assertTrue(vm.state.value.historyFailed)
        vm.onResume()
        advanceUntilIdle()
        assertFalse(vm.state.value.historyFailed)
        assertEquals(1, vm.state.value.turns.size)
    }

    @Test
    fun networkBackClearsOfflineButNeverResendsOnItsOwn() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Connectivity
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Hello")
        vm.send()
        advanceUntilIdle()
        assertEquals(ConversationBanner.Offline, vm.state.value.banner)
        vm.onNetworkAvailable()
        advanceUntilIdle()
        assertNull(vm.state.value.banner)
        assertEquals(1, backend.asks.size)
        assertEquals(TurnPhase.NotSent, vm.state.value.turns.single().phase)
    }

    @Test
    fun correctionTextIsKeptForProcessDeath() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "completed", answer = "A"))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Frist")
        vm.send()
        advanceUntilIdle()
        vm.startCorrection("r1")
        assertEquals("Frist", store.draft())
    }

    @Test
    fun missingThreadIsNotTreatedAsAFailedLoad() = runTest(dispatcher) {
        store.setLatestRequestId("gone")
        backend.conversationResults +=
            OwnerApiResult.HttpError(404, ErrorCode.NOT_FOUND, "Not found", null)
        val vm = viewModel()
        vm.start()
        advanceUntilIdle()
        assertFalse(vm.state.value.historyFailed)
    }

    @Test
    fun backgroundingPausesStatusChecksWithoutCancellingTheRequest() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "running"))
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "running")))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Keep going")
        vm.send()
        runCurrent()
        advanceTimeBy(1_000)
        runCurrent()
        val readsBeforePause = backend.stateReads.size
        assertTrue(readsBeforePause > 0)

        vm.onActivityStopped()
        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(readsBeforePause, backend.stateReads.size)
        assertTrue(backend.cancels.isEmpty())

        vm.onResume()
        runCurrent()
        assertTrue(backend.stateReads.size > readsBeforePause)
        assertTrue(backend.cancels.isEmpty())
        vm.onActivityStopped()
    }

    @Test
    fun leavingConversationPausesStatusChecksUntilTheConversationReturns() = runTest(dispatcher) {
        backend.askResults += OwnerApiResult.Success(payload("r1", "running"))
        backend.stateSequence("r1", OwnerApiResult.Success(payload("r1", "running")))
        val vm = viewModel()
        vm.start()
        vm.onDraftChanged("Keep going")
        vm.send()
        runCurrent()
        advanceTimeBy(1_000)
        runCurrent()
        val readsBeforeLeave = backend.stateReads.size
        assertTrue(readsBeforeLeave > 0)

        vm.setConversationVisible(false)
        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(readsBeforeLeave, backend.stateReads.size)
        assertTrue(backend.cancels.isEmpty())

        vm.setConversationVisible(true)
        runCurrent()
        assertTrue(backend.stateReads.size > readsBeforeLeave)
        assertTrue(backend.cancels.isEmpty())
        vm.setConversationVisible(false)
    }
}
