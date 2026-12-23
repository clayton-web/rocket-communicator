package com.aicommunication.assistant.ui.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.core.voice.PulseStatusFallbacks
import com.aicommunication.assistant.core.voice.RocketPulseMapping
import com.aicommunication.assistant.core.voice.RocketPulseState
import com.aicommunication.assistant.core.voice.VoicePhase
import com.aicommunication.assistant.core.voice.VoiceSessionController
import com.aicommunication.assistant.core.voice.VoiceUiState
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaTextButton

data class VoiceActions(
    val onSpeak: () -> Unit = {},
    val onCancelListening: () -> Unit = {},
    val onStopPlayback: () -> Unit = {},
    val onEndVoice: () -> Unit = {},
    val onConsentAllow: () -> Unit = {},
    val onConsentDeny: () -> Unit = {}
)

@Composable
fun VoiceStatusBar(voice: VoiceUiState, actions: VoiceActions, speakEnabled: Boolean = true) {
    if (!voice.showControls) return
    val pulse = RocketPulseMapping.from(voice)
    val pulseClick: (() -> Unit)? = when (pulse) {
        RocketPulseState.Processing -> null
        RocketPulseState.Speaking -> actions.onStopPlayback
        RocketPulseState.Listening, RocketPulseState.Initializing -> actions.onSpeak
        RocketPulseState.Standby, RocketPulseState.Error ->
            if (speakEnabled) actions.onSpeak else null
    }
    val fallbacks = PulseStatusFallbacks(
        standby = stringResource(R.string.voice_standby),
        initializing = stringResource(R.string.voice_initializing),
        listening = stringResource(R.string.voice_listening),
        processing = stringResource(R.string.voice_processing),
        speaking = stringResource(R.string.voice_speaking),
        error = stringResource(R.string.voice_error)
    )
    val message = RocketPulseMapping.statusText(voice, fallbacks)
    val statusColor = if (pulse == RocketPulseState.Error) {
        AicaaColors.warning
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp)
            .testTag("voice_status")
            .semantics { liveRegion = LiveRegionMode.Polite }
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            RocketPulse(
                state = pulse,
                intensity = if (pulse == RocketPulseState.Listening) voice.voiceIntensity else 0f,
                contentDescription = message,
                onClick = pulseClick,
                enabled = pulseClick != null
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = message,
                    style = MaterialTheme.typography.labelMedium,
                    color = statusColor,
                    modifier = Modifier.testTag("voice_status_text")
                )
                if (pulse == RocketPulseState.Listening && voice.partialTranscript.isNotBlank()) {
                    Text(
                        text = voice.partialTranscript,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier
                            .padding(top = 2.dp)
                            .testTag("voice_partial")
                    )
                }
            }
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (voice.phase == VoicePhase.Listening ||
                voice.phase == VoicePhase.Initializing ||
                (voice.phase == VoicePhase.Processing && !voice.submitted)
            ) {
                AicaaTextButton(
                    onClick = actions.onCancelListening,
                    modifier = Modifier.testTag("voice_cancel_listening")
                ) {
                    Text(stringResource(R.string.voice_cancel_listening))
                }
            }
            if (voice.phase == VoicePhase.Speaking) {
                AicaaTextButton(
                    onClick = actions.onStopPlayback,
                    modifier = Modifier.testTag("voice_stop_speaking")
                ) {
                    Text(stringResource(R.string.voice_stop_speaking))
                }
            }
            if (voice.phase != VoicePhase.Idle && voice.phase != VoicePhase.Hidden) {
                AicaaTextButton(
                    onClick = actions.onEndVoice,
                    modifier = Modifier.testTag("voice_end")
                ) {
                    Text(stringResource(R.string.voice_end))
                }
            }
        }
    }
}

@Composable
fun VoiceSpeakButton(voice: VoiceUiState, enabled: Boolean, actions: VoiceActions) {
    if (!voice.showControls) return
    val label = when (voice.phase) {
        VoicePhase.Listening, VoicePhase.Initializing ->
            stringResource(R.string.voice_stop_listening)
        VoicePhase.Speaking -> stringResource(R.string.voice_stop_speaking)
        else -> stringResource(R.string.voice_speak)
    }
    AicaaTextButton(
        onClick = {
            if (voice.phase == VoicePhase.Speaking) {
                actions.onStopPlayback()
            } else {
                actions.onSpeak()
            }
        },
        enabled = enabled || voice.phase == VoicePhase.Listening ||
            voice.phase == VoicePhase.Initializing ||
            voice.phase == VoicePhase.Speaking,
        modifier = Modifier.testTag("voice_speak")
    ) {
        Text(label)
    }
}

@Composable
fun VoiceConsentDialog(voice: VoiceUiState, actions: VoiceActions) {
    if (voice.phase != VoicePhase.NeedsConsent) return
    AlertDialog(
        onDismissRequest = actions.onConsentDeny,
        title = { Text(stringResource(R.string.voice_consent_title)) },
        text = { Text(voice.statusMessage ?: VoiceSessionController.CONSENT) },
        confirmButton = {
            AicaaTextButton(
                onClick = actions.onConsentAllow,
                modifier = Modifier.testTag("voice_consent_allow")
            ) {
                Text(stringResource(R.string.voice_consent_allow))
            }
        },
        dismissButton = {
            AicaaTextButton(
                onClick = actions.onConsentDeny,
                modifier = Modifier.testTag("voice_consent_deny")
            ) {
                Text(stringResource(R.string.voice_consent_deny))
            }
        },
        modifier = Modifier.testTag("voice_consent")
    )
}
