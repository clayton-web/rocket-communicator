package com.aicommunication.assistant.core.voice

import android.util.Log
import com.aicommunication.assistant.BuildConfig

/**
 * Debug timing for one voice turn. Separates recognition, queue wait, Core processing,
 * response retrieval and playback. Android-only; never sent to the server.
 */
class VoiceLatency(
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val emit: (String) -> Unit = { line ->
        // Unit tests run without the Android Log mock. Debug builds still record the line.
        runCatching {
            if (BuildConfig.DEBUG) Log.d(TAG, line)
        }
    }
) {
    private var captureStartedAt = 0L
    private var recognitionDoneAt = 0L
    private var submittedAt = 0L
    private var settledAt = 0L
    private var playbackStartedAt = 0L

    fun captureStarted() {
        captureStartedAt = clock()
        recognitionDoneAt = 0L
        submittedAt = 0L
        settledAt = 0L
        playbackStartedAt = 0L
    }

    fun recognitionDone() {
        recognitionDoneAt = clock()
    }

    fun submitted() {
        submittedAt = clock()
    }

    fun settled() {
        settledAt = clock()
    }

    fun playbackStarted() {
        playbackStartedAt = clock()
        emit(summary())
    }

    fun summary(): String {
        val recognition = delta(captureStartedAt, recognitionDoneAt)
        val queueWait = delta(recognitionDoneAt, submittedAt)
        val core = delta(submittedAt, settledAt)
        val retrieve = delta(settledAt, playbackStartedAt)
        val playback = if (playbackStartedAt == 0L) -1L else 0L
        return "voice-latency recognitionMs=$recognition queueWaitMs=$queueWait " +
            "coreMs=$core retrieveMs=$retrieve playbackStartMs=$playback"
    }

    private fun delta(start: Long, end: Long): Long =
        if (start == 0L || end == 0L) -1L else (end - start).coerceAtLeast(0L)

    companion object {
        const val TAG = "RocketVoice"
    }
}
