package com.aicommunication.assistant.core.voice

import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.TurnPhase

/**
 * Push-to-talk session for the existing conversation. Only a committed final transcript
 * is submitted, and only through the ordinary ask path supplied by [submitCommitted].
 * Ending voice never cancels a Core request.
 */
class VoiceSessionController(
    private val enabled: Boolean,
    private val permission: VoicePermission,
    private val privacy: VoicePrivacyProbe,
    private val capture: VoiceCapture,
    private val playback: VoicePlayback,
    private val spokenStore: VoiceSpokenStore,
    private val submitCommitted: (String) -> Boolean,
    private val conversationId: () -> String?,
    private val canSubmit: () -> Boolean,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val latency: VoiceLatency = VoiceLatency(),
    private val onState: (VoiceUiState) -> Unit = {}
) {
    var state: VoiceUiState = if (enabled) {
        VoiceUiState(enabled = true, phase = VoicePhase.Idle)
    } else {
        VoiceUiState()
    }
        private set

    private var generation = 0
    private var boundConversationId: String? = null
    private var pendingVoiceKey: String? = null
    private var pendingVoiceRequestId: String? = null
    private var listenStartedAt = 0L
    private var released = false
    private var committedSubmitted = false
    private var finishRequested = false
    private val committedSegments = mutableListOf<String>()

    fun snapshot(): VoiceUiState = state

    fun onSpeakTapped() {
        if (!enabled || released) return
        if (state.phase == VoicePhase.Speaking) {
            stopPlayback()
            return
        }
        if (state.phase == VoicePhase.Listening || state.phase == VoicePhase.Initializing) {
            finishListening()
            return
        }
        if (state.phase == VoicePhase.Processing && !committedSubmitted) {
            finishListening()
            return
        }
        if (!permission.granted()) {
            publish(
                state.copy(
                    phase = VoicePhase.NeedsConsent,
                    statusMessage = CONSENT,
                    capturing = false,
                    micActive = false,
                    voiceIntensity = 0f,
                    alert = false
                )
            )
            return
        }
        startCaptureIfLocal()
    }

    fun onConsentAccepted() {
        if (!enabled || released) return
        if (!permission.granted()) {
            onPermissionDenied()
            return
        }
        startCaptureIfLocal()
    }

    fun onPermissionDenied() {
        stopCapture(cancel = true)
        publish(
            idle().copy(
                phase = VoicePhase.PermissionDenied,
                statusMessage = PERMISSION_DENIED,
                alert = true
            )
        )
    }

    fun onPermissionRevoked() {
        if (!enabled) return
        if (!permission.granted()) onPermissionDenied()
    }

    fun cancelListening() {
        if (committedSubmitted) return
        if (state.phase != VoicePhase.Listening &&
            state.phase != VoicePhase.Processing &&
            state.phase != VoicePhase.Initializing
        ) {
            return
        }
        generation += 1
        clearCommittedBuffer()
        stopCapture(cancel = true)
        publish(idle(alert = true, statusMessage = "Listening cancelled. Nothing was sent."))
    }

    fun stopPlayback() {
        playback.stop()
        latency.playbackFinished()
        if (state.phase == VoicePhase.Speaking || state.speaking) {
            publish(idle())
        }
    }

    /** Stops capture and playback. Does not cancel a submitted Core request. */
    fun endVoiceInteraction() {
        generation += 1
        clearCommittedBuffer()
        stopCapture(cancel = true)
        playback.stop()
        pendingVoiceKey = null
        pendingVoiceRequestId = null
        committedSubmitted = false
        if (enabled && !released) publish(idle())
    }

    fun onHostStopped() = endVoiceInteraction()

    fun onAudioFocusLost() = endVoiceInteraction()

    fun onConversationChanged(newConversationId: String?) {
        if (boundConversationId == null) {
            boundConversationId = newConversationId
            return
        }
        if (boundConversationId != newConversationId) {
            endVoiceInteraction()
            boundConversationId = newConversationId
        }
    }

    fun handleReady(callbackGeneration: Int) {
        if (!accepts(callbackGeneration)) return
        if (state.phase != VoicePhase.Initializing && state.phase != VoicePhase.Listening) return
        markListeningReady()
    }

    fun handleRms(callbackGeneration: Int, rmsdB: Float) {
        if (!accepts(callbackGeneration)) return
        if (state.phase == VoicePhase.Initializing && state.capturing) markListeningReady()
        if (state.phase != VoicePhase.Listening || !state.micActive) {
            if (state.voiceIntensity != 0f) publish(state.copy(voiceIntensity = 0f))
            return
        }
        publish(
            state.copy(
                voiceIntensity = VoiceIntensity.smooth(
                    state.voiceIntensity,
                    rmsdB,
                    micActive = true
                )
            )
        )
    }

    fun handleEndOfSpeech(callbackGeneration: Int) {
        if (!accepts(callbackGeneration)) return
        if (state.phase != VoicePhase.Listening && state.phase != VoicePhase.Initializing) return
        publish(
            state.copy(
                phase = if (finishRequested) VoicePhase.Processing else VoicePhase.Initializing,
                capturing = false,
                micActive = false,
                voiceIntensity = 0f,
                statusMessage = if (finishRequested) PROCESSING else INITIALIZING
            )
        )
    }

    fun handlePartial(callbackGeneration: Int, text: String) {
        if (!accepts(callbackGeneration)) return
        if (state.phase == VoicePhase.Initializing) markListeningReady()
        if (state.phase != VoicePhase.Listening) return
        publish(state.copy(partialTranscript = liveTranscript(text)))
    }

    fun handleFinal(callbackGeneration: Int, text: String) {
        if (!accepts(callbackGeneration)) return
        latency.recognitionDone()
        val committed = text.trim()
        if (committed.isNotEmpty()) {
            committedSegments += committed
        }
        if (finishRequested || clock() - listenStartedAt >= MAX_CAPTURE_MS) {
            submitBufferedOrEmpty()
            return
        }
        if (committed.isEmpty()) {
            if (committedSegments.isNotEmpty()) {
                submitBufferedOrEmpty()
            } else {
                stopCapture(cancel = true)
                publish(
                    idle(
                        alert = true,
                        statusMessage = "No speech was recognized. Nothing was sent."
                    )
                )
            }
            return
        }
        val combined = combinedCommitted()
        if (combined.length > MESSAGE_MAX) {
            clearCommittedBuffer()
            stopCapture(cancel = true)
            publish(
                idle(
                    alert = true,
                    statusMessage = "That instruction is too long to send. You can edit it as text."
                )
            )
            return
        }
        continueCapture()
    }

    fun handleCaptureError(callbackGeneration: Int, message: String) {
        if (!accepts(callbackGeneration)) return
        if (committedSegments.isNotEmpty() && isSilenceEnd(message)) {
            submitBufferedOrEmpty()
            return
        }
        clearCommittedBuffer()
        stopCapture(cancel = true)
        publish(idle(alert = true, statusMessage = message))
    }

    fun handleCaptureEnded(callbackGeneration: Int) {
        if (!accepts(callbackGeneration)) return
        if (committedSegments.isNotEmpty()) {
            submitBufferedOrEmpty()
            return
        }
        if (state.phase == VoicePhase.Listening ||
            state.phase == VoicePhase.Initializing ||
            state.phase == VoicePhase.Processing
        ) {
            stopCapture(cancel = true)
            publish(idle(alert = true, statusMessage = "Listening ended. Nothing was sent."))
        }
    }

    fun onListenTimeout() {
        if (state.phase != VoicePhase.Listening && state.phase != VoicePhase.Initializing) return
        if (clock() - listenStartedAt < MAX_CAPTURE_MS) return
        finishRequested = true
        if (committedSegments.isNotEmpty() && !capture.capturing) {
            submitBufferedOrEmpty()
            return
        }
        capture.stopListening()
        publish(
            state.copy(
                phase = VoicePhase.Processing,
                micActive = false,
                voiceIntensity = 0f,
                statusMessage = "Stopped listening."
            )
        )
    }

    fun noteSubmittedTurn(turnKey: String) {
        pendingVoiceKey = turnKey
        pendingVoiceRequestId = null
    }

    fun onTurnsUpdated(turns: List<ConversationTurn>, currentConversationId: String?) {
        // A newly recorded request id is the same conversation. Only an explicit
        // thread change should call onConversationChanged.
        if (boundConversationId == null) boundConversationId = currentConversationId
        val pendingKey = pendingVoiceKey
        if (pendingKey != null) {
            val match = turns.firstOrNull { it.key == pendingKey || it.requestId == pendingKey }
            if (match?.requestId != null) {
                pendingVoiceRequestId = match.requestId
                pendingVoiceKey = match.requestId
            }
        }
        val requestId = pendingVoiceRequestId ?: return
        val turn = turns.firstOrNull { it.requestId == requestId } ?: return
        if (turn.phase == TurnPhase.NeedsApproval) {
            if (speakIfLocal(
                    requestId,
                    "This needs your approval on screen. Nothing was approved by voice."
                )
            ) {
                pendingVoiceKey = null
                pendingVoiceRequestId = null
            }
            return
        }
        if (turn.phase == TurnPhase.Failed ||
            turn.phase == TurnPhase.NotSent ||
            turn.phase == TurnPhase.Uncertain
        ) {
            pendingVoiceKey = null
            pendingVoiceRequestId = null
            committedSubmitted = false
            publish(
                idle(
                    alert = true,
                    statusMessage = when (turn.phase) {
                        TurnPhase.NotSent -> "The spoken instruction was not sent."
                        TurnPhase.Uncertain -> "The spoken instruction outcome is uncertain."
                        else -> "I couldn't finish that."
                    }
                )
            )
            return
        }
        if (turn.phase == TurnPhase.Cancelled) {
            pendingVoiceKey = null
            pendingVoiceRequestId = null
            committedSubmitted = false
            publish(idle())
            return
        }
        if (turn.phase != TurnPhase.Answered) return
        val answer = turn.answer ?: return
        latency.settled()
        if (speakIfLocal(requestId, SpokenText.forPlayback(answer).ifBlank { answer })) {
            pendingVoiceKey = null
            pendingVoiceRequestId = null
        }
    }

    fun release() {
        released = true
        generation += 1
        stopCapture(cancel = true)
        playback.shutdown()
        capture.destroy()
    }

    private fun startCaptureIfLocal() {
        val report = privacy.report()
        if (!report.captureAllowed) {
            publish(
                state.copy(
                    phase = if (report.languageCheckPending) {
                        VoicePhase.Idle
                    } else {
                        VoicePhase.Unavailable
                    },
                    statusMessage = report.limitation ?: VoicePrivacy.RECOGNITION_UNAVAILABLE,
                    capturing = false,
                    micActive = false,
                    voiceIntensity = 0f,
                    alert = !report.languageCheckPending
                )
            )
            return
        }
        committedSubmitted = false
        finishRequested = false
        clearCommittedBuffer()
        listenStartedAt = clock()
        latency.captureStarted()
        boundConversationId = conversationId()
        beginCaptureSegment(resetTranscript = true)
    }

    private fun finishListening() {
        finishRequested = true
        if (committedSegments.isNotEmpty() && !capture.capturing) {
            submitBufferedOrEmpty()
            return
        }
        capture.stopListening()
        publish(
            state.copy(
                phase = VoicePhase.Processing,
                capturing = capture.capturing,
                micActive = false,
                voiceIntensity = 0f,
                statusMessage = PROCESSING
            )
        )
        if (committedSegments.isNotEmpty() && !capture.capturing) {
            submitBufferedOrEmpty()
        }
    }

    private fun continueCapture() {
        if (clock() - listenStartedAt >= MAX_CAPTURE_MS) {
            submitBufferedOrEmpty()
            return
        }
        beginCaptureSegment(resetTranscript = false)
    }

    private fun beginCaptureSegment(resetTranscript: Boolean) {
        generation += 1
        val current = generation
        publish(
            state.copy(
                phase = VoicePhase.Initializing,
                capturing = true,
                micActive = false,
                voiceIntensity = 0f,
                partialTranscript = if (resetTranscript) "" else combinedCommitted(),
                statusMessage = INITIALIZING,
                alert = false
            )
        )
        capture.start(current, captureListener())
    }

    private fun captureListener() = object : VoiceCapture.Listener {
        override fun onPartial(generation: Int, text: String) {
            handlePartial(generation, text)
        }

        override fun onFinal(generation: Int, text: String) {
            handleFinal(generation, text)
        }

        override fun onError(generation: Int, message: String) {
            handleCaptureError(generation, message)
        }

        override fun onEnded(generation: Int) {
            handleCaptureEnded(generation)
        }

        override fun onReady(generation: Int) {
            handleReady(generation)
        }

        override fun onEndOfSpeech(generation: Int) {
            handleEndOfSpeech(generation)
        }

        override fun onRms(generation: Int, rmsdB: Float) {
            handleRms(generation, rmsdB)
        }
    }

    private fun submitBufferedOrEmpty() {
        val combined = combinedCommitted()
        clearCommittedBuffer()
        finishRequested = false
        stopCapture(cancel = true)
        if (combined.isEmpty()) {
            publish(
                idle(
                    alert = true,
                    statusMessage = "No speech was recognized. Nothing was sent."
                )
            )
            return
        }
        if (combined.length > MESSAGE_MAX) {
            publish(
                idle(
                    alert = true,
                    statusMessage = "That instruction is too long to send. You can edit it as text."
                )
            )
            return
        }
        publish(
            state.copy(
                phase = VoicePhase.Processing,
                capturing = false,
                micActive = false,
                voiceIntensity = 0f,
                partialTranscript = "",
                statusMessage = PROCESSING,
                alert = false
            )
        )
        val submitted = submitCommitted(combined)
        if (submitted) {
            committedSubmitted = true
            latency.submitted()
            publish(state.copy(submitted = true))
        }
        if (!submitted) {
            publish(
                idle(
                    alert = true,
                    statusMessage = if (!canSubmit()) {
                        "Rocket is still on the last message. The spoken text was kept for review."
                    } else {
                        "The spoken instruction was not sent."
                    }
                )
            )
        }
    }

    private fun combinedCommitted(): String = committedSegments.joinToString(" ").trim()

    private fun liveTranscript(partial: String): String {
        val committed = combinedCommitted()
        return when {
            committed.isEmpty() -> partial
            partial.isBlank() -> committed
            else -> "$committed $partial"
        }
    }

    private fun clearCommittedBuffer() {
        committedSegments.clear()
        finishRequested = false
    }

    private fun isSilenceEnd(message: String): Boolean =
        message.contains("No speech was recognized") ||
            message.contains("Listening ended")

    private fun markListeningReady() {
        if (state.phase == VoicePhase.Listening && state.micActive) return
        latency.recognizerReady()
        publish(
            state.copy(
                phase = VoicePhase.Listening,
                capturing = true,
                micActive = true,
                statusMessage = LISTENING,
                partialTranscript = liveTranscript(""),
                alert = false
            )
        )
    }

    /** Returns true when this request no longer needs a later playback retry. */
    private fun speakIfLocal(requestId: String, text: String): Boolean {
        if (spokenStore.alreadySpoken(requestId)) {
            publish(idle())
            return true
        }
        val report = privacy.report()
        if (!report.ttsReady) {
            publish(
                state.copy(
                    phase = VoicePhase.Processing,
                    capturing = false,
                    micActive = false,
                    speaking = false,
                    statusMessage = "Preparing speech playback…",
                    alert = false
                )
            )
            return false
        }
        spokenStore.markSpoken(requestId)
        if (!report.playbackAllowed) {
            publish(
                idle(
                    alert = true,
                    statusMessage = report.limitation ?: VoicePrivacy.TTS_UNAVAILABLE
                )
            )
            return true
        }
        latency.playbackRequested()
        publish(
            state.copy(
                phase = VoicePhase.Processing,
                speaking = false,
                capturing = false,
                micActive = false,
                voiceIntensity = 0f,
                statusMessage = "Preparing speech playback…",
                alert = false
            )
        )
        playback.speak(
            requestId,
            text,
            onDone = {
                latency.playbackFinished()
                if (state.phase == VoicePhase.Speaking ||
                    (state.phase == VoicePhase.Processing && !state.capturing)
                ) {
                    publish(idle())
                }
            },
            onStart = {
                latency.playbackStarted()
                publish(
                    state.copy(
                        phase = VoicePhase.Speaking,
                        speaking = true,
                        capturing = false,
                        micActive = false,
                        statusMessage = SPEAKING,
                        alert = false
                    )
                )
            }
        )
        return true
    }

    private fun accepts(callbackGeneration: Int): Boolean =
        enabled && !released && callbackGeneration == generation

    private fun stopCapture(cancel: Boolean) {
        if (cancel) capture.cancel() else capture.stopListening()
        publish(
            state.copy(
                capturing = false,
                micActive = false,
                voiceIntensity = 0f
            )
        )
    }

    private fun idle(alert: Boolean = false, statusMessage: String? = null): VoiceUiState {
        committedSubmitted = false
        return VoiceUiState(
            enabled = enabled,
            phase = VoicePhase.Idle,
            statusMessage = statusMessage,
            alert = alert
        )
    }

    private fun publish(next: VoiceUiState) {
        state = next.copy(submitted = committedSubmitted)
        onState(state)
    }

    companion object {
        const val MAX_CAPTURE_MS = 120_000L
        const val MESSAGE_MAX = 1_800
        const val CONSENT =
            "Rocket needs the microphone to hear this instruction. Speech stays on this phone " +
                "when on-device recognition is available. Audio is not stored. You can keep typing."
        const val PERMISSION_DENIED =
            "Microphone access is off. Voice stays unavailable and written " +
                "conversation still works."
        const val INITIALIZING = "Preparing speech recognition…"
        const val LISTENING = "Listening… tap Rocket to send."
        const val PROCESSING = "Working on the spoken instruction…"
        const val SPEAKING = "Speaking… tap to stop."
    }
}
