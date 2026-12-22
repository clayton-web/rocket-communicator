package com.aicommunication.assistant.core.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager

/** Foreground audio focus for capture and playback. Loss ends the voice interaction. */
class AndroidVoiceAudioFocus(
    context: Context,
    private val onLost: () -> Unit
) {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private var request: AudioFocusRequest? = null

    private val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS ||
            change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
        ) {
            onLost()
        }
    }

    fun requestCapture() = request(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)

    fun requestPlayback() = request(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)

    fun abandon() {
        val current = request ?: return
        audioManager?.abandonAudioFocusRequest(current)
        request = null
    }

    private fun request(gain: Int) {
        abandon()
        val focus = AudioFocusRequest.Builder(gain)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setOnAudioFocusChangeListener(listener)
            .build()
        request = focus
        audioManager?.requestAudioFocus(focus)
    }
}
