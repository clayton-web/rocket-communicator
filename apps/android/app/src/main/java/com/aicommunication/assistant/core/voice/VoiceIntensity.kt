package com.aicommunication.assistant.core.voice

/**
 * Smooths [android.speech.RecognitionListener.onRmsChanged] into a 0..1 level.
 * RMS is ignored unless the microphone is actually listening.
 */
object VoiceIntensity {
    const val MIN_DB = -2f
    const val MAX_DB = 10f
    const val SMOOTHING = 0.35f

    fun normalize(rmsdB: Float): Float = ((rmsdB - MIN_DB) / (MAX_DB - MIN_DB)).coerceIn(0f, 1f)

    fun smooth(previous: Float, rmsdB: Float, micActive: Boolean): Float {
        if (!micActive) return 0f
        val next = normalize(rmsdB)
        return (previous + (next - previous) * SMOOTHING).coerceIn(0f, 1f)
    }
}
