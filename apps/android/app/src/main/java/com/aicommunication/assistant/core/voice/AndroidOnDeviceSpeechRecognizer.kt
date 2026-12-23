package com.aicommunication.assistant.core.voice

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * On-device speech recognition only. [SpeechRecognizer.createOnDeviceSpeechRecognizer] is
 * required because [RecognizerIntent.EXTRA_PREFER_OFFLINE] does not guarantee local
 * processing. The default [SpeechRecognizer.createSpeechRecognizer] path is never used.
 *
 * Those factory methods are marked deprecated in current platform docs in favour of
 * EXTRA_PREFER_OFFLINE; RV-002 keeps the dedicated on-device factory anyway.
 */
class AndroidOnDeviceSpeechRecognizer(
    private val context: Context
) : VoiceCapture {
    private var recognizer: SpeechRecognizer? = null
    private var listener: VoiceCapture.Listener? = null
    private var generation = 0
    override var capturing: Boolean = false
        private set

    override fun start(generation: Int, listener: VoiceCapture.Listener) {
        destroyRecognizer()
        this.generation = generation
        this.listener = listener
        if (Build.VERSION.SDK_INT < 31 ||
            !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        ) {
            capturing = false
            listener.onError(generation, VoicePrivacy.RECOGNITION_UNAVAILABLE)
            return
        }
        val created = try {
            @Suppress("DEPRECATION")
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: UnsupportedOperationException) {
            capturing = false
            listener.onError(generation, VoicePrivacy.RECOGNITION_UNAVAILABLE)
            return
        }
        recognizer = created
        created.setRecognitionListener(callback)
        capturing = true
        created.startListening(recognizerIntent())
    }

    override fun stopListening() {
        recognizer?.stopListening()
    }

    override fun cancel() {
        capturing = false
        recognizer?.cancel()
        destroyRecognizer()
    }

    override fun destroy() {
        capturing = false
        destroyRecognizer()
        listener = null
    }

    private fun destroyRecognizer() {
        recognizer?.destroy()
        recognizer = null
        capturing = false
    }

    private val callback = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            listener?.onReady(generation)
        }

        override fun onBeginningOfSpeech() {
            listener?.onReady(generation)
        }

        override fun onRmsChanged(rmsdB: Float) {
            listener?.onRms(generation, rmsdB)
        }

        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() {
            capturing = false
            listener?.onEndOfSpeech(generation)
        }

        override fun onError(error: Int) {
            capturing = false
            val current = generation
            val target = listener
            destroyRecognizer()
            target?.onError(current, messageFor(error))
        }

        override fun onResults(results: Bundle?) {
            capturing = false
            val current = generation
            val target = listener
            val text = firstResult(results)
            destroyRecognizer()
            if (text.isNullOrBlank()) {
                target?.onEnded(current)
            } else {
                target?.onFinal(current, text)
            }
        }

        override fun onPartialResults(partialResults: Bundle?) {
            val text = firstResult(partialResults) ?: return
            listener?.onPartial(generation, text)
        }

        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    companion object {
        fun recognizerIntent(locale: Locale = Locale.getDefault()): Intent =
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                )
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale.toLanguageTag())
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, "com.aicommunication.assistant")
                // Hints only. The on-device engine may ignore them. They never select cloud.
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 5_000L)
                putExtra(
                    RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS,
                    4_000L
                )
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 5_000L)
            }

        private fun firstResult(bundle: Bundle?): String? =
            bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()

        private fun messageFor(error: Int): String = when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                VoiceSessionController.PERMISSION_DENIED
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                VoicePrivacy.RECOGNITION_UNAVAILABLE
            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ->
                VoicePrivacy.LANGUAGE_UNAVAILABLE
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                "No speech was recognized. Nothing was sent."
            else -> "Speech recognition stopped. Nothing was sent. You can keep typing."
        }
    }
}
