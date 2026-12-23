package com.aicommunication.assistant.core.voice

import android.util.Log
import com.aicommunication.assistant.BuildConfig

/**
 * Debug timing for one voice turn. Separates recognition initialization, recognition
 * completion, Core submission/processing, response delivery, and TTS start/playback.
 * Android-only; never sent to the server.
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
    private var recognizerReadyAt = 0L
    private var recognitionDoneAt = 0L
    private var submittedAt = 0L
    private var settledAt = 0L
    private var playbackRequestedAt = 0L
    private var playbackStartedAt = 0L
    private var playbackFinishedAt = 0L

    fun captureStarted() {
        captureStartedAt = clock()
        recognizerReadyAt = 0L
        recognitionDoneAt = 0L
        submittedAt = 0L
        settledAt = 0L
        playbackRequestedAt = 0L
        playbackStartedAt = 0L
        playbackFinishedAt = 0L
    }

    fun recognizerReady() {
        if (recognizerReadyAt == 0L) recognizerReadyAt = clock()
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

    fun playbackRequested() {
        playbackRequestedAt = clock()
    }

    fun playbackStarted() {
        playbackStartedAt = clock()
        emit(summary())
    }

    fun playbackFinished() {
        playbackFinishedAt = clock()
        emit(summary())
    }

    fun summary(): String {
        val recognitionInit = delta(captureStartedAt, recognizerReadyAt)
        val recognitionComplete = delta(
            if (recognizerReadyAt != 0L) recognizerReadyAt else captureStartedAt,
            recognitionDoneAt
        )
        val recognition = delta(captureStartedAt, recognitionDoneAt)
        val queueWait = delta(recognitionDoneAt, submittedAt)
        val core = delta(submittedAt, settledAt)
        val retrieve = delta(settledAt, playbackRequestedAt)
        val ttsInit = delta(playbackRequestedAt, playbackStartedAt)
        val playback = delta(playbackStartedAt, playbackFinishedAt)
        return "voice-latency recognitionInitMs=$recognitionInit " +
            "recognitionCompleteMs=$recognitionComplete recognitionMs=$recognition " +
            "queueWaitMs=$queueWait coreMs=$core retrieveMs=$retrieve " +
            "ttsInitMs=$ttsInit playbackMs=$playback"
    }

    private fun delta(start: Long, end: Long): Long =
        if (start == 0L || end == 0L) -1L else (end - start).coerceAtLeast(0L)

    companion object {
        const val TAG = "RocketVoice"
    }
}
