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
import com.aicommunication.assistant.core.voice.VoicePhase
import com.aicommunication.assistant.core.voice.VoiceSessionController
import com.aicommunication.assistant.core.voice.VoiceUiState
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
fun VoiceStatusBar(voice: VoiceUiState, actions: VoiceActions) {
    if (!voice.showControls) return
    val message = when (voice.phase) {
        VoicePhase.Listening -> voice.partialTranscript.ifBlank {
            stringResource(R.string.voice_listening)
        }
        VoicePhase.Processing -> stringResource(R.string.voice_processing)
        VoicePhase.Speaking -> stringResource(R.string.voice_speaking)
        else -> voice.statusMessage
    } ?: return
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp)
            .testTag("voice_status")
            .semantics { liveRegion = LiveRegionMode.Polite }
    ) {
        Text(
            text = message,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (voice.phase == VoicePhase.Listening || voice.phase == VoicePhase.Processing) {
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
        VoicePhase.Listening -> stringResource(R.string.voice_stop_listening)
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
