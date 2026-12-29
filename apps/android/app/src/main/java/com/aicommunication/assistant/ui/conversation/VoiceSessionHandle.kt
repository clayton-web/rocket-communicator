package com.aicommunication.assistant.ui.conversation

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.aicommunication.assistant.BuildConfig
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.core.voice.AndroidLocalTtsSpeaker
import com.aicommunication.assistant.core.voice.AndroidOnDeviceSpeechRecognizer
import com.aicommunication.assistant.core.voice.AndroidRecognitionSupport
import com.aicommunication.assistant.core.voice.AndroidVoiceAudioFocus
import com.aicommunication.assistant.core.voice.AndroidVoicePermission
import com.aicommunication.assistant.core.voice.AndroidVoicePrivacyProbe
import com.aicommunication.assistant.core.voice.PreferencesVoiceSpokenStore
import com.aicommunication.assistant.core.voice.VoiceSessionController
import com.aicommunication.assistant.core.voice.VoiceUiState
import kotlinx.coroutines.delay

/** Foreground voice wiring for the existing conversation. Hidden when the flag is off. */
class VoiceSessionHandle(
    val state: VoiceUiState,
    val actions: VoiceActions,
    val controller: VoiceSessionController?
)

@Composable
fun rememberVoiceSession(
    conversation: ConversationUiState,
    viewModel: ConversationViewModel?,
    conversationVisible: Boolean,
    hostStopped: Boolean
): VoiceSessionHandle {
    if (!BuildConfig.VOICE_ENABLED || viewModel == null) {
        return VoiceSessionHandle(VoiceUiState(), VoiceActions(), null)
    }
    return rememberEnabledVoiceSession(
        conversation = conversation,
        viewModel = viewModel,
        conversationVisible = conversationVisible,
        hostStopped = hostStopped
    )
}

@Composable
private fun rememberEnabledVoiceSession(
    conversation: ConversationUiState,
    viewModel: ConversationViewModel,
    conversationVisible: Boolean,
    hostStopped: Boolean
): VoiceSessionHandle {
    val context = LocalContext.current
    var voiceState by remember { mutableStateOf(VoiceUiState(enabled = true)) }
    val permission = remember { AndroidVoicePermission(context) }
    val capture = remember { AndroidOnDeviceSpeechRecognizer(context) }
    val tts = remember { AndroidLocalTtsSpeaker(context) }
    val support = remember { AndroidRecognitionSupport(context) }
    val privacy = remember {
        AndroidVoicePrivacyProbe(
            context,
            tts,
            languageModelReady = { support.languageModelReady() },
            languageCheckPending = { support.languageCheckPending() }
        )
    }
    val spoken = remember {
        PreferencesVoiceSpokenStore(
            context.getSharedPreferences(
                PreferencesVoiceSpokenStore.PREFERENCES_NAME,
                android.content.Context.MODE_PRIVATE
            )
        )
    }
    val controller = remember {
        VoiceSessionController(
            enabled = true,
            permission = permission,
            privacy = privacy,
            capture = capture,
            playback = tts,
            spokenStore = spoken,
            submitCommitted = viewModel::sendCommittedSpeech,
            conversationId = { viewModel.conversationEpoch.toString() },
            canSubmit = {
                val current = viewModel.state.value
                !current.busy &&
                    !current.draftTooLong &&
                    (current.activeTurn == null || current.correctingKey != null)
            },
            onState = { voiceState = it }
        )
    }
    val focus = remember {
        AndroidVoiceAudioFocus(context) { controller.onAudioFocusLost() }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) controller.onConsentAccepted() else controller.onPermissionDenied()
    }

    var ttsEpoch by remember { mutableStateOf(0) }
    var supportEpoch by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) {
        tts.onReady = { ttsEpoch += 1 }
        if (tts.isInitialized()) ttsEpoch += 1
        support.refresh { supportEpoch += 1 }
    }

    LaunchedEffect(conversation.turns, conversation.loadingHistory, ttsEpoch, supportEpoch) {
        val lastVoice = conversation.turns.lastOrNull { viewModel.isVoiceOrigin(it) }
        if (lastVoice != null) controller.noteSubmittedTurn(lastVoice.key)
        controller.onConversationChanged(viewModel.conversationEpoch.toString())
        controller.onTurnsUpdated(conversation.turns, viewModel.conversationEpoch.toString())
    }

    LaunchedEffect(voiceState.capturing, voiceState.speaking) {
        when {
            voiceState.capturing -> focus.requestCapture()
            voiceState.speaking -> focus.requestPlayback()
            else -> focus.abandon()
        }
    }

    LaunchedEffect(voiceState.capturing) {
        while (voiceState.capturing) {
            delay(1_000)
            controller.onListenTimeout()
        }
    }

    LaunchedEffect(conversationVisible, hostStopped) {
        if (!conversationVisible || hostStopped) controller.endVoiceInteraction()
        controller.onPermissionRevoked()
    }

    DisposableEffect(controller) {
        onDispose {
            controller.release()
            focus.abandon()
        }
    }

    val actions = VoiceActions(
        onSpeak = {
            if (support.languageCheckPending()) {
                support.refresh {
                    supportEpoch += 1
                    controller.onSpeakTapped()
                }
            } else {
                controller.onSpeakTapped()
            }
        },
        onCancelListening = { controller.cancelListening() },
        onStopPlayback = { controller.stopPlayback() },
        onEndVoice = { controller.endVoiceInteraction() },
        onConsentAllow = {
            permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        },
        onConsentDeny = { controller.onPermissionDenied() }
    )
    return VoiceSessionHandle(voiceState, actions, controller)
}
