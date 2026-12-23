package com.aicommunication.assistant.core.voice

import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class VoiceSessionControllerTest {
    private lateinit var permission: FakeVoicePermission
    private lateinit var privacy: FakeVoicePrivacy
    private lateinit var capture: FakeVoiceCapture
    private lateinit var playback: FakeVoicePlayback
    private lateinit var spoken: MemoryVoiceSpokenStore
    private val submitted = mutableListOf<String>()
    private var conversationId = "thread-1"
    private var canSubmit = true
    private var cancelledTasks = 0
    private lateinit var controller: VoiceSessionController

    @Before
    fun setUp() {
        permission = FakeVoicePermission(true)
        privacy = FakeVoicePrivacy()
        capture = FakeVoiceCapture()
        playback = FakeVoicePlayback()
        spoken = MemoryVoiceSpokenStore()
        submitted.clear()
        conversationId = "thread-1"
        canSubmit = true
        cancelledTasks = 0
        controller = VoiceSessionController(
            enabled = true,
            permission = permission,
            privacy = privacy,
            capture = capture,
            playback = playback,
            spokenStore = spoken,
            submitCommitted = { text ->
                submitted += text
                canSubmit
            },
            conversationId = { conversationId },
            canSubmit = { canSubmit }
        )
    }

    private fun turn(
        id: String,
        phase: TurnPhase,
        answer: String? = null,
        message: String = "Spoken instruction"
    ) = ConversationTurn(
        key = id,
        requestId = id,
        parentRequestId = null,
        kind = TurnKind.Ask,
        message = message,
        answer = answer,
        phase = phase
    )

    @Test
    fun committedFinalSpeechIsSubmittedAndPartialSpeechIsNot() {
        controller.onSpeakTapped()
        capture.emitPartial("Compare the")
        assertEquals(emptyList<String>(), submitted)
        capture.emitFinal("Compare the three synthetic units.")
        assertEquals(emptyList<String>(), submitted)
        controller.onSpeakTapped()
        assertEquals(listOf("Compare the three synthetic units."), submitted)
    }

    @Test
    fun cancelledSpeechIsNeverSubmitted() {
        controller.onSpeakTapped()
        capture.emitPartial("Send the email")
        controller.cancelListening()
        capture.emitFinal("Send the email now", generation = 1)
        assertEquals(emptyList<String>(), submitted)
        assertFalse(capture.capturing)
    }

    @Test
    fun delayedCallbackAfterConversationChangeDoesNotSubmit() {
        controller.onSpeakTapped()
        val generation = capture.lastGeneration
        controller.onConversationChanged("thread-2")
        controller.handleFinal(generation, "Should not send")
        assertEquals(emptyList<String>(), submitted)
    }

    @Test
    fun spokenReplyIsPlayedOnceForTheMatchingRequest() {
        controller.onSpeakTapped()
        capture.emitFinal("Summarize the minutes.")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        val answered = turn("r1", TurnPhase.Answered, "The minutes cover parking.")
        controller.onTurnsUpdated(listOf(answered), "thread-1")
        controller.onTurnsUpdated(listOf(answered), "thread-1")
        assertEquals(1, playback.spoken.size)
        assertEquals("r1", playback.spoken.single().first)
        assertTrue(playback.spoken.single().second.contains("parking"))
    }

    @Test
    fun switchingConversationsStopsUnrelatedPlayback() {
        controller.onSpeakTapped()
        capture.emitFinal("Hello")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        controller.onTurnsUpdated(
            listOf(turn("r1", TurnPhase.Answered, "Hi there.")),
            "thread-1"
        )
        assertTrue(playback.speaking)
        controller.onConversationChanged("thread-2")
        assertFalse(playback.speaking)
        assertTrue(playback.stopCount >= 1)
    }

    @Test
    fun stoppingPlaybackLeavesTheWrittenAnswerAlone() {
        controller.onSpeakTapped()
        capture.emitFinal("Hello")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        val answered = turn("r1", TurnPhase.Answered, "Full written answer.")
        controller.onTurnsUpdated(listOf(answered), "thread-1")
        controller.stopPlayback()
        assertEquals("Full written answer.", answered.answer)
        assertEquals(VoicePhase.Idle, controller.state.phase)
    }

    @Test
    fun tenConsecutiveVoiceTurnsSubmitAndSpeak() {
        repeat(10) { index ->
            controller.onSpeakTapped()
            capture.emitFinal("Turn $index")
            controller.onSpeakTapped()
            val id = "r$index"
            controller.noteSubmittedTurn(id)
            controller.onTurnsUpdated(
                listOf(turn(id, TurnPhase.Answered, "Answer $index")),
                "thread-1"
            )
            playback.finish()
        }
        assertEquals(10, submitted.size)
        assertEquals(10, playback.spoken.size)
    }

    @Test
    fun micIsReleasedAfterCompletionCancelNavigationLockAndFocusLoss() {
        controller.onSpeakTapped()
        capture.emitFinal("Done speaking")
        controller.onSpeakTapped()
        assertFalse(capture.capturing)

        controller.onSpeakTapped()
        controller.cancelListening()
        assertTrue(capture.cancelCount >= 1)
        assertFalse(capture.capturing)

        controller.onSpeakTapped()
        controller.endVoiceInteraction()
        assertFalse(capture.capturing)

        controller.onSpeakTapped()
        controller.onHostStopped()
        assertFalse(capture.capturing)

        controller.onSpeakTapped()
        controller.onAudioFocusLost()
        assertFalse(capture.capturing)
        assertFalse(playback.speaking)
    }

    @Test
    fun playbackStopsPromptlyAndCleansUp() {
        controller.onSpeakTapped()
        capture.emitFinal("Hello")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        controller.onTurnsUpdated(
            listOf(turn("r1", TurnPhase.Answered, "Spoken answer.")),
            "thread-1"
        )
        controller.stopPlayback()
        assertFalse(playback.speaking)
        controller.release()
        assertEquals(1, playback.shutdownCount)
        assertTrue(capture.destroyed)
    }

    @Test
    fun permissionDenialAndLaterRevocationFallBackToText() {
        permission.granted = false
        controller.onSpeakTapped()
        assertEquals(VoicePhase.NeedsConsent, controller.state.phase)
        controller.onPermissionDenied()
        assertEquals(VoicePhase.PermissionDenied, controller.state.phase)
        assertEquals(0, capture.startCount)
        assertEquals(emptyList<String>(), submitted)

        permission.granted = true
        controller.onSpeakTapped()
        assertEquals(VoicePhase.Listening, controller.state.phase)
        permission.granted = false
        controller.onPermissionRevoked()
        assertEquals(VoicePhase.PermissionDenied, controller.state.phase)
        assertFalse(capture.capturing)
    }

    @Test
    fun unavailableOnDeviceRecognitionDoesNotStartCaptureOrCloudFallback() {
        privacy.report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = false,
            languageModelReady = false,
            localTtsVoiceAvailable = true
        )
        controller.onSpeakTapped()
        assertEquals(VoicePhase.Unavailable, controller.state.phase)
        assertEquals(0, capture.startCount)
        assertTrue(controller.state.statusMessage!!.contains("will not send audio"))
    }

    @Test
    fun missingLocalTtsVoiceKeepsTheWrittenAnswer() {
        privacy.report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = false
        )
        controller.onSpeakTapped()
        capture.emitFinal("Hello")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        controller.onTurnsUpdated(
            listOf(turn("r1", TurnPhase.Answered, "Written only.")),
            "thread-1"
        )
        assertEquals(emptyList<Pair<String, String>>(), playback.spoken)
        assertTrue(controller.state.statusMessage!!.contains("written answer"))
    }

    @Test
    fun consequentialApprovalDoesNotAutoConfirm() {
        controller.onSpeakTapped()
        capture.emitFinal("Send the draft email to the tenant.")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r9")
        controller.onTurnsUpdated(
            listOf(turn("r9", TurnPhase.NeedsApproval, message = "Send the draft email.")),
            "thread-1"
        )
        assertEquals(listOf("Send the draft email to the tenant."), submitted)
        assertTrue(playback.spoken.single().second.contains("approval"))
        assertEquals(0, cancelledTasks)
    }

    @Test
    fun endingVoiceDoesNotCancelAnUnderlyingTask() {
        controller.onSpeakTapped()
        capture.emitFinal("Start the long review.")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r3")
        controller.onTurnsUpdated(listOf(turn("r3", TurnPhase.Working)), "thread-1")
        controller.endVoiceInteraction()
        controller.onHostStopped()
        assertEquals(0, cancelledTasks)
        assertEquals(listOf("Start the long review."), submitted)
    }

    @Test
    fun busyConversationKeepsSpokenTextForReview() {
        canSubmit = false
        controller.onSpeakTapped()
        capture.emitFinal("Follow up on the last answer.")
        controller.onSpeakTapped()
        assertEquals(listOf("Follow up on the last answer."), submitted)
        assertTrue(controller.state.statusMessage!!.contains("kept for review"))
    }

    @Test
    fun pendingLanguageCheckDoesNotStartCaptureOrClaimTheModelIsMissing() {
        privacy.report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = true,
            languageCheckPending = true
        )
        controller.onSpeakTapped()
        assertEquals(0, capture.startCount)
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertTrue(controller.state.statusMessage!!.contains("Checking"))
    }

    @Test
    fun playbackWaitsUntilLocalTtsIsReadyThenSpeaksOnce() {
        privacy.report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = false,
            ttsReady = false
        )
        controller.onSpeakTapped()
        capture.emitFinal("Hello")
        controller.onSpeakTapped()
        controller.noteSubmittedTurn("r1")
        val answered = turn("r1", TurnPhase.Answered, "Ready now.")
        controller.onTurnsUpdated(listOf(answered), "thread-1")
        assertEquals(emptyList<Pair<String, String>>(), playback.spoken)
        assertFalse(spoken.alreadySpoken("r1"))
        privacy.report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = true
        )
        controller.noteSubmittedTurn("r1")
        controller.onTurnsUpdated(listOf(answered), "thread-1")
        assertEquals(1, playback.spoken.size)
        assertTrue(spoken.alreadySpoken("r1"))
    }

    @Test
    fun initializingDoesNotClaimTheMicrophoneIsListening() {
        capture.autoReady = false
        controller.onSpeakTapped()
        assertEquals(VoicePhase.Initializing, controller.state.phase)
        assertTrue(controller.state.capturing)
        assertFalse(controller.state.micActive)
        assertEquals(0f, controller.state.voiceIntensity)
        capture.emitRms(8f)
        assertEquals(VoicePhase.Listening, controller.state.phase)
        assertTrue(controller.state.micActive)
    }

    @Test
    fun rmsUpdatesIntensityOnlyWhileListening() {
        controller.onSpeakTapped()
        capture.emitRms(10f)
        val listeningLevel = controller.state.voiceIntensity
        assertTrue(listeningLevel > 0f)
        capture.emitEndOfSpeech()
        assertEquals(VoicePhase.Initializing, controller.state.phase)
        assertFalse(controller.state.micActive)
        assertEquals(0f, controller.state.voiceIntensity)
        capture.emitRms(10f)
        assertEquals(0f, controller.state.voiceIntensity)
    }

    @Test
    fun partialTranscriptionIsKeptWhileListeningAndNeverSubmitted() {
        controller.onSpeakTapped()
        capture.emitPartial("Compare the three")
        assertEquals("Compare the three", controller.state.partialTranscript)
        assertEquals(emptyList<String>(), submitted)
        assertEquals(VoicePhase.Listening, controller.state.phase)
        assertTrue(controller.state.micActive)
    }

    @Test
    fun cancelAfterSubmittedTurnDoesNotClaimNothingWasSent() {
        controller.onSpeakTapped()
        capture.emitFinal("Compare the three synthetic units.")
        controller.onSpeakTapped()
        assertEquals(listOf("Compare the three synthetic units."), submitted)
        assertEquals(VoicePhase.Processing, controller.state.phase)
        assertTrue(controller.state.submitted)
        controller.cancelListening()
        assertEquals(VoicePhase.Processing, controller.state.phase)
        assertTrue(controller.state.submitted)
        assertFalse(controller.state.alert)
        assertEquals(VoiceSessionController.PROCESSING, controller.state.statusMessage)
        assertEquals(listOf("Compare the three synthetic units."), submitted)
    }

    @Test
    fun captureErrorsAndCancellationsRaiseTheAmberAlert() {
        controller.onSpeakTapped()
        controller.cancelListening()
        assertTrue(controller.state.alert)
        assertEquals(VoicePhase.Idle, controller.state.phase)
        controller.onSpeakTapped()
        capture.emitError("Speech recognition stopped. Nothing was sent. You can keep typing.")
        assertTrue(controller.state.alert)
        assertFalse(controller.state.micActive)
        assertFalse(capture.capturing)
    }

    @Test
    fun briefPauseAppendsCommittedTextAndKeepsListeningUntilFinishOrSilence() {
        controller.onSpeakTapped()
        capture.emitFinal("Compare the three")
        assertEquals(emptyList<String>(), submitted)
        assertEquals(VoicePhase.Listening, controller.state.phase)
        assertTrue(controller.state.partialTranscript.contains("Compare the three"))
        capture.emitFinal("synthetic units.")
        assertEquals(emptyList<String>(), submitted)
        controller.onSpeakTapped()
        assertEquals(listOf("Compare the three synthetic units."), submitted)
        assertEquals(VoicePhase.Processing, controller.state.phase)
    }

    @Test
    fun followUpSilenceAfterBufferedSpeechSubmitsTheCombinedTranscriptOnce() {
        controller.onSpeakTapped()
        capture.emitFinal("Compare the three")
        capture.emitEnded()
        assertEquals(listOf("Compare the three"), submitted)
        capture.emitEnded()
        assertEquals(listOf("Compare the three"), submitted)
    }

    @Test
    fun cancelDiscardsBufferedSegmentsAndSubmitsNothing() {
        controller.onSpeakTapped()
        capture.emitFinal("Send the email")
        controller.cancelListening()
        capture.emitFinal("now", generation = capture.lastGeneration)
        assertEquals(emptyList<String>(), submitted)
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertTrue(controller.state.statusMessage!!.contains("Nothing was sent"))
    }

    @Test
    fun failedCancelledUnsentAndUncertainTurnsLeaveProcessing() {
        fun submitAndTrack(id: String) {
            controller.onSpeakTapped()
            capture.emitFinal("Spoken $id")
            controller.onSpeakTapped()
            controller.noteSubmittedTurn(id)
        }
        submitAndTrack("fail")
        controller.onTurnsUpdated(listOf(turn("fail", TurnPhase.Failed)), "thread-1")
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertTrue(controller.state.alert)
        playback.finish()

        submitAndTrack("cancel")
        controller.onTurnsUpdated(listOf(turn("cancel", TurnPhase.Cancelled)), "thread-1")
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertFalse(controller.state.alert)

        submitAndTrack("unsent")
        controller.onTurnsUpdated(listOf(turn("unsent", TurnPhase.NotSent)), "thread-1")
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertTrue(controller.state.alert)

        submitAndTrack("uncertain")
        controller.onTurnsUpdated(listOf(turn("uncertain", TurnPhase.Uncertain)), "thread-1")
        assertEquals(VoicePhase.Idle, controller.state.phase)
        assertTrue(controller.state.alert)
    }

    @Test
    fun defaultOffControllerStaysHidden() {
        val off = VoiceSessionController(
            enabled = false,
            permission = permission,
            privacy = privacy,
            capture = capture,
            playback = playback,
            spokenStore = spoken,
            submitCommitted = {
                submitted += it
                true
            },
            conversationId = { conversationId },
            canSubmit = { true }
        )
        off.onSpeakTapped()
        assertEquals(VoicePhase.Hidden, off.state.phase)
        assertEquals(0, capture.startCount)
    }
}
