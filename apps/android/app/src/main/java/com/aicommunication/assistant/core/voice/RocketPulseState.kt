package com.aicommunication.assistant.core.voice

/** Visual Rocket Pulse states. Listening is shown only while the microphone is active. */
enum class RocketPulseState {
    Standby,
    Initializing,
    Listening,
    Processing,
    Speaking,
    Error
}

object RocketPulseMapping {
    fun from(voice: VoiceUiState): RocketPulseState {
        if (voice.alert ||
            voice.phase == VoicePhase.PermissionDenied ||
            voice.phase == VoicePhase.Unavailable ||
            voice.phase == VoicePhase.NeedsConsent
        ) {
            return RocketPulseState.Error
        }
        return when (voice.phase) {
            VoicePhase.Hidden, VoicePhase.Idle -> RocketPulseState.Standby
            VoicePhase.Initializing -> RocketPulseState.Initializing
            VoicePhase.Listening ->
                if (voice.micActive) RocketPulseState.Listening else RocketPulseState.Processing
            VoicePhase.Processing -> RocketPulseState.Processing
            VoicePhase.Speaking ->
                if (voice.speaking) RocketPulseState.Speaking else RocketPulseState.Processing
            VoicePhase.NeedsConsent,
            VoicePhase.PermissionDenied,
            VoicePhase.Unavailable -> RocketPulseState.Error
        }
    }

    fun statusText(voice: VoiceUiState, fallbacks: PulseStatusFallbacks): String {
        val pulse = from(voice)
        voice.statusMessage?.takeIf { it.isNotBlank() }?.let { return it }
        return when (pulse) {
            RocketPulseState.Standby -> fallbacks.standby
            RocketPulseState.Initializing -> fallbacks.initializing
            RocketPulseState.Listening -> fallbacks.listening
            RocketPulseState.Processing -> fallbacks.processing
            RocketPulseState.Speaking -> fallbacks.speaking
            RocketPulseState.Error -> fallbacks.error
        }
    }
}

data class PulseStatusFallbacks(
    val standby: String,
    val initializing: String,
    val listening: String,
    val processing: String,
    val speaking: String,
    val error: String
)
