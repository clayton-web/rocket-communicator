package com.aicommunication.assistant.core.voice

/**
 * Decides whether local capture and playback may start. A missing on-device engine or
 * language model is a hard stop: the client never opens the default (possibly cloud)
 * recognizer and never selects a network TTS voice.
 */
object VoicePrivacy {
    const val RECOGNITION_UNAVAILABLE =
        "On-device speech recognition is not available on this phone. " +
            "Rocket will not send audio to a cloud recognizer. You can keep typing."

    const val LANGUAGE_UNAVAILABLE =
        "The on-device speech model for this language is not installed. " +
            "Rocket will not fall back to cloud recognition. You can keep typing."

    const val TTS_UNAVAILABLE =
        "No installed speech voice can play without a network connection. " +
            "The written answer stays on screen. You can keep typing."

    const val LANGUAGE_CHECKING =
        "Checking whether on-device speech is ready. You can keep typing."

    fun evaluate(
        onDeviceRecognitionAvailable: Boolean,
        languageModelReady: Boolean,
        localTtsVoiceAvailable: Boolean,
        languageCheckPending: Boolean = false,
        ttsReady: Boolean = true
    ): VoicePrivacyReport {
        val limitation = when {
            !onDeviceRecognitionAvailable -> RECOGNITION_UNAVAILABLE
            languageCheckPending -> LANGUAGE_CHECKING
            !languageModelReady -> LANGUAGE_UNAVAILABLE
            ttsReady && !localTtsVoiceAvailable -> TTS_UNAVAILABLE
            else -> null
        }
        return VoicePrivacyReport(
            onDeviceRecognitionAvailable = onDeviceRecognitionAvailable,
            languageModelReady = languageModelReady && !languageCheckPending,
            localTtsVoiceAvailable = localTtsVoiceAvailable,
            recognitionRequiresNetwork = !onDeviceRecognitionAvailable,
            synthesisRequiresNetwork = ttsReady && !localTtsVoiceAvailable,
            limitation = limitation,
            languageCheckPending = languageCheckPending,
            ttsReady = ttsReady
        )
    }
}
