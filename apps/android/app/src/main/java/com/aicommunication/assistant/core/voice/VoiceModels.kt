package com.aicommunication.assistant.core.voice

/** Visible voice interaction state. Capture and playback stay in the foreground. */
enum class VoicePhase {
    Hidden,
    Idle,
    NeedsConsent,
    Initializing,
    Listening,
    Processing,
    Speaking,
    Unavailable,
    PermissionDenied
}

data class VoiceUiState(
    val enabled: Boolean = false,
    val phase: VoicePhase = VoicePhase.Hidden,
    val partialTranscript: String = "",
    val statusMessage: String? = null,
    val capturing: Boolean = false,
    val speaking: Boolean = false,
    val micActive: Boolean = false,
    val voiceIntensity: Float = 0f,
    val alert: Boolean = false,
    val submitted: Boolean = false
) {
    val showControls: Boolean
        get() = enabled && phase != VoicePhase.Hidden
}

/**
 * Local-processing facts. Cloud recognition or synthesis is never selected as a fallback.
 * Some of these facts can only be confirmed on the physical Galaxy S24.
 */
data class VoicePrivacyReport(
    val onDeviceRecognitionAvailable: Boolean,
    val languageModelReady: Boolean,
    val localTtsVoiceAvailable: Boolean,
    val recognitionRequiresNetwork: Boolean,
    val synthesisRequiresNetwork: Boolean,
    val limitation: String?,
    val languageCheckPending: Boolean = false,
    val ttsReady: Boolean = true
) {
    val captureAllowed: Boolean
        get() = onDeviceRecognitionAvailable && languageModelReady && !recognitionRequiresNetwork

    val playbackAllowed: Boolean
        get() = localTtsVoiceAvailable && !synthesisRequiresNetwork
}

interface VoicePermission {
    fun granted(): Boolean
}

interface VoicePrivacyProbe {
    fun report(): VoicePrivacyReport
}

interface VoiceCapture {
    interface Listener {
        fun onPartial(generation: Int, text: String)
        fun onFinal(generation: Int, text: String)
        fun onError(generation: Int, message: String)
        fun onEnded(generation: Int)
        fun onReady(generation: Int) {}
        fun onEndOfSpeech(generation: Int) {}
        fun onRms(generation: Int, rmsdB: Float) {}
    }

    val capturing: Boolean

    fun start(generation: Int, listener: Listener)

    fun stopListening()

    fun cancel()

    fun destroy()
}

interface VoicePlayback {
    val speaking: Boolean

    fun speak(utteranceId: String, text: String, onDone: () -> Unit, onStart: () -> Unit = {})

    fun stop()

    fun shutdown()
}

interface VoiceSpokenStore {
    fun alreadySpoken(requestId: String): Boolean

    fun markSpoken(requestId: String)
}

class MemoryVoiceSpokenStore : VoiceSpokenStore {
    private val spoken = mutableSetOf<String>()

    override fun alreadySpoken(requestId: String): Boolean = requestId in spoken

    override fun markSpoken(requestId: String) {
        spoken += requestId
    }
}
