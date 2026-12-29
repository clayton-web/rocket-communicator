package com.aicommunication.assistant.core.voice

import android.content.Context
import android.os.Build
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * Runtime privacy probe. Language-model installation on API 31–32 cannot be queried with
 * checkRecognitionSupport; that confirmation is left to the physical Galaxy S24.
 */
class AndroidVoicePrivacyProbe(
    private val context: Context,
    private val tts: AndroidLocalTtsSpeaker,
    private val languageModelReady: () -> Boolean = { true },
    private val languageCheckPending: () -> Boolean = { false }
) : VoicePrivacyProbe {
    override fun report(): VoicePrivacyReport {
        val onDevice = Build.VERSION.SDK_INT >= 31 &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        val pending = onDevice && Build.VERSION.SDK_INT >= 33 && languageCheckPending()
        val languageReady = if (!onDevice) {
            false
        } else if (Build.VERSION.SDK_INT >= 33) {
            languageModelReady()
        } else {
            // API 31–32: availability of the on-device service is the only platform check.
            true
        }
        return VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = onDevice,
            languageModelReady = languageReady,
            localTtsVoiceAvailable = tts.localVoiceAvailable(),
            languageCheckPending = pending,
            ttsReady = tts.isInitialized()
        )
    }

    companion object {
        fun languageInstalled(
            installedOnDeviceLanguages: Collection<String>,
            locale: Locale = Locale.getDefault()
        ): Boolean {
            val tag = locale.toLanguageTag()
            val language = locale.language
            return installedOnDeviceLanguages.any { candidate ->
                candidate.equals(tag, ignoreCase = true) ||
                    candidate.equals(language, ignoreCase = true) ||
                    candidate.startsWith("$language-", ignoreCase = true)
            }
        }
    }
}
