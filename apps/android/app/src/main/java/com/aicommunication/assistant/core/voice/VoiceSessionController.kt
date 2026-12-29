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

    fun snapshot(): VoiceUiState = state

    fun onSpeakTapped() {
        if (!enabled || released) return
        if (state.phase == VoicePhase.Speaking) {
            stopPlayback()
            return
        }
        if (state.phase == VoicePhase.Listening) {
            capture.stopListening()
            publish(state.copy(phase = VoicePhase.Processing, capturing = true))
            return
        }
        if (!permission.granted()) {
            publish(
                state.copy(
                    phase = VoicePhase.NeedsConsent,
                    statusMessage = CONSENT,
                    capturing = false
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
            state.copy(
                phase = VoicePhase.PermissionDenied,
                statusMessage = PERMISSION_DENIED,
                capturing = false,
                partialTranscript = ""
            )
        )
    }

    fun onPermissionRevoked() {
        if (!enabled) return
        if (!permission.granted()) onPermissionDenied()
    }

    fun cancelListening() {
        if (state.phase != VoicePhase.Listening && state.phase != VoicePhase.Processing) return
        generation += 1
        stopCapture(cancel = true)
        publish(
            idle().copy(statusMessage = "Listening cancelled. Nothing was sent.")
        )
    }

    fun stopPlayback() {
        playback.stop()
        if (state.phase == VoicePhase.Speaking || state.speaking) {
            publish(idle().copy(statusMessage = null))
        }
    }

    /** Stops capture and playback. Does not cancel a submitted Core request. */
    fun endVoiceInteraction() {
        generation += 1
        stopCapture(cancel = true)
        playback.stop()
        pendingVoiceKey = null
        pendingVoiceRequestId = null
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

    fun handlePartial(callbackGeneration: Int, text: String) {
        if (!accepts(callbackGeneration)) return
        if (state.phase != VoicePhase.Listening) return
        publish(state.copy(partialTranscript = text))
    }

    fun handleFinal(callbackGeneration: Int, text: String) {
        if (!accepts(callbackGeneration)) return
        latency.recognitionDone()
        stopCapture(cancel = false)
        val committed = text.trim()
        if (committed.isEmpty()) {
            publish(idle().copy(statusMessage = "No speech was recognized. Nothing was sent."))
            return
        }
        if (committed.length > MESSAGE_MAX) {
            publish(
                idle().copy(
                    statusMessage = "That instruction is too long to send. You can edit it as text."
                )
            )
            return
        }
        publish(
            state.copy(
                phase = VoicePhase.Processing,
                capturing = false,
                partialTranscript = ""
            )
        )
        latency.submitted()
        val submitted = submitCommitted(committed)
        if (!submitted) {
            publish(
                idle().copy(
                    statusMessage = if (!canSubmit()) {
                        "Rocket is still on the last message. The spoken text was kept for review."
                    } else {
                        "The spoken instruction was not sent."
                    }
                )
            )
        }
    }

    fun handleCaptureError(callbackGeneration: Int, message: String) {
        if (!accepts(callbackGeneration)) return
        stopCapture(cancel = true)
        publish(idle().copy(statusMessage = message))
    }

    fun handleCaptureEnded(callbackGeneration: Int) {
        if (!accepts(callbackGeneration)) return
        if (state.phase == VoicePhase.Listening) {
            stopCapture(cancel = true)
            publish(idle().copy(statusMessage = "Listening ended. Nothing was sent."))
        }
    }

    fun onListenTimeout() {
        if (state.phase != VoicePhase.Listening) return
        if (clock() - listenStartedAt < MAX_CAPTURE_MS) return
        capture.stopListening()
        publish(state.copy(phase = VoicePhase.Processing, statusMessage = "Stopped listening."))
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
                    capturing = false
                )
            )
            return
        }
        generation += 1
        val current = generation
        listenStartedAt = clock()
        latency.captureStarted()
        boundConversationId = conversationId()
        capture.start(
            current,
            object : VoiceCapture.Listener {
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
            }
        )
        publish(
            state.copy(
                phase = VoicePhase.Listening,
                capturing = true,
                partialTranscript = "",
                statusMessage = "Listening… tap again to stop."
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
            publish(idle().copy(statusMessage = "Preparing speech playback…"))
            return false
        }
        spokenStore.markSpoken(requestId)
        if (!report.playbackAllowed) {
            publish(
                idle().copy(
                    statusMessage = report.limitation ?: VoicePrivacy.TTS_UNAVAILABLE
                )
            )
            return true
        }
        playback.speak(requestId, text) {
            if (state.phase == VoicePhase.Speaking) publish(idle())
        }
        latency.playbackStarted()
        publish(
            state.copy(
                phase = VoicePhase.Speaking,
                speaking = true,
                capturing = false,
                statusMessage = "Speaking… tap to stop."
            )
        )
        return true
    }

    private fun accepts(callbackGeneration: Int): Boolean =
        enabled && !released && callbackGeneration == generation

    private fun stopCapture(cancel: Boolean) {
        if (cancel) capture.cancel() else capture.stopListening()
        if (!capture.capturing) {
            publish(state.copy(capturing = false))
        }
    }

    private fun idle() = VoiceUiState(enabled = enabled, phase = VoicePhase.Idle)

    private fun publish(next: VoiceUiState) {
        state = next
        onState(next)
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
    }
}
