package com.aicommunication.assistant.core.voice

import android.content.Context
import android.os.Build
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * Caches whether the current language is installed for on-device recognition.
 * API 33+ uses [SpeechRecognizer.checkRecognitionSupport]. Older APIs cannot query
 * the model; the physical S24 check remains required.
 */
class AndroidRecognitionSupport(
    private val context: Context
) {
    @Volatile
    private var installed = Build.VERSION.SDK_INT < 33

    @Volatile
    private var checked = Build.VERSION.SDK_INT < 33

    fun languageModelReady(): Boolean = installed

    fun languageCheckPending(): Boolean = !checked

    fun refresh(onDone: () -> Unit = {}) {
        if (Build.VERSION.SDK_INT < 33) {
            installed = SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
            checked = true
            onDone()
            return
        }
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
            installed = false
            checked = true
            onDone()
            return
        }
        val recognizer = try {
            @Suppress("DEPRECATION")
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: UnsupportedOperationException) {
            installed = false
            checked = true
            onDone()
            return
        }
        recognizer.checkRecognitionSupport(
            AndroidOnDeviceSpeechRecognizer.recognizerIntent(Locale.getDefault()),
            context.mainExecutor,
            object : RecognitionSupportCallback {
                override fun onSupportResult(recognitionSupport: RecognitionSupport) {
                    installed = AndroidVoicePrivacyProbe.languageInstalled(
                        recognitionSupport.installedOnDeviceLanguages
                    )
                    recognizer.destroy()
                    checked = true
                    onDone()
                }

                override fun onError(error: Int) {
                    // A failed support check is not treated as permission to use the cloud.
                    installed = false
                    recognizer.destroy()
                    checked = true
                    onDone()
                }
            }
        )
    }
}
