package com.aicommunication.assistant.core.voice

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale

/**
 * Plays answers with an installed voice that does not require a network connection.
 * Network voices are never selected.
 */
class AndroidLocalTtsSpeaker(
    context: Context
) : VoicePlayback, TextToSpeech.OnInitListener {
    private val tts = TextToSpeech(context.applicationContext, this)
    private var initialized = false
    private var ready = false
    private var localVoice: Voice? = null
    private var done: (() -> Unit)? = null
    private var started: (() -> Unit)? = null
    var onReady: (() -> Unit)? = null
    override var speaking: Boolean = false
        private set

    override fun onInit(status: Int) {
        initialized = true
        ready = status == TextToSpeech.SUCCESS
        if (ready) localVoice = selectLocalVoice(tts)
        onReady?.invoke()
    }

    fun isInitialized(): Boolean = initialized

    fun localVoiceAvailable(): Boolean = ready && localVoice != null

    override fun speak(utteranceId: String, text: String, onDone: () -> Unit, onStart: () -> Unit) {
        val voice = localVoice
        if (!ready || voice == null || voice.isNetworkConnectionRequired) {
            onDone()
            return
        }
        tts.voice = voice
        done = onDone
        started = onStart
        speaking = true
        tts.setOnUtteranceProgressListener(progress)
        val result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        if (result != TextToSpeech.SUCCESS) {
            speaking = false
            done = null
            started = null
            onDone()
        }
    }

    override fun stop() {
        speaking = false
        tts.stop()
        val callback = done
        done = null
        started = null
        callback?.invoke()
    }

    override fun shutdown() {
        stop()
        tts.shutdown()
        ready = false
        localVoice = null
    }

    private val progress = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {
            speaking = true
            val callback = started
            started = null
            callback?.invoke()
        }

        override fun onDone(utteranceId: String?) {
            speaking = false
            val callback = done
            done = null
            callback?.invoke()
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            speaking = false
            val callback = done
            done = null
            callback?.invoke()
        }
    }

    companion object {
        fun selectLocalVoice(tts: TextToSpeech, locale: Locale = Locale.getDefault()): Voice? {
            val voices = tts.voices ?: return null
            return voices
                .filter { voice ->
                    !voice.isNetworkConnectionRequired &&
                        voice.locale.language.equals(locale.language, ignoreCase = true) &&
                        TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in
                        (voice.features ?: emptySet())
                }
                .maxByOrNull { it.quality }
        }
    }
}
