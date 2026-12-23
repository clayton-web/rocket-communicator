package com.aicommunication.assistant.core.voice

import com.aicommunication.assistant.ui.conversation.RocketPulseMotion
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RocketPulseAndLatencyTest {
    private val fallbacks = PulseStatusFallbacks(
        standby = "Ready",
        initializing = "Preparing",
        listening = "Listening",
        processing = "Working",
        speaking = "Speaking",
        error = "Interrupted"
    )

    @Test
    fun pulseMapsAllSixStatesFromActualVoiceState() {
        assertEquals(
            RocketPulseState.Standby,
            RocketPulseMapping.from(VoiceUiState(enabled = true, phase = VoicePhase.Idle))
        )
        assertEquals(
            RocketPulseState.Initializing,
            RocketPulseMapping.from(
                VoiceUiState(enabled = true, phase = VoicePhase.Initializing, capturing = true)
            )
        )
        assertEquals(
            RocketPulseState.Listening,
            RocketPulseMapping.from(
                VoiceUiState(
                    enabled = true,
                    phase = VoicePhase.Listening,
                    capturing = true,
                    micActive = true
                )
            )
        )
        assertEquals(
            RocketPulseState.Processing,
            RocketPulseMapping.from(VoiceUiState(enabled = true, phase = VoicePhase.Processing))
        )
        assertEquals(
            RocketPulseState.Speaking,
            RocketPulseMapping.from(
                VoiceUiState(enabled = true, phase = VoicePhase.Speaking, speaking = true)
            )
        )
        assertEquals(
            RocketPulseState.Error,
            RocketPulseMapping.from(
                VoiceUiState(
                    enabled = true,
                    phase = VoicePhase.Idle,
                    alert = true,
                    statusMessage = "Listening cancelled. Nothing was sent."
                )
            )
        )
    }

    @Test
    fun listeningPulseIsNeverShownWhenTheMicrophoneIsInactive() {
        val inactive = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Listening,
            capturing = false,
            micActive = false
        )
        assertEquals(RocketPulseState.Processing, RocketPulseMapping.from(inactive))
        val initializing = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Initializing,
            capturing = true,
            micActive = false
        )
        assertEquals(RocketPulseState.Initializing, RocketPulseMapping.from(initializing))
    }

    @Test
    fun statusTextKeepsPartialTranscriptionSeparateFromTheListeningLabel() {
        val voice = VoiceUiState(
            enabled = true,
            phase = VoicePhase.Listening,
            capturing = true,
            micActive = true,
            partialTranscript = "Compare the three",
            statusMessage = VoiceSessionController.LISTENING
        )
        assertEquals(
            VoiceSessionController.LISTENING,
            RocketPulseMapping.statusText(voice, fallbacks)
        )
        assertEquals("Compare the three", voice.partialTranscript)
    }

    @Test
    fun rmsSmoothingRespondsOnlyWhileTheMicrophoneIsActive() {
        val quiet = VoiceIntensity.smooth(0f, -2f, micActive = true)
        val louder = VoiceIntensity.smooth(quiet, 10f, micActive = true)
        assertTrue(louder > quiet)
        assertEquals(0f, VoiceIntensity.smooth(louder, 10f, micActive = false))
        assertEquals(0f, VoiceIntensity.normalize(-20f))
        assertEquals(1f, VoiceIntensity.normalize(20f))
    }

    @Test
    fun latencySummarySeparatesTheFiveVoiceStages() {
        var now = 1_000L
        val latency = VoiceLatency(clock = { now }, emit = {})
        latency.captureStarted()
        now = 1_180L
        latency.recognizerReady()
        now = 2_000L
        latency.recognitionDone()
        now = 2_040L
        latency.submitted()
        now = 5_040L
        latency.settled()
        now = 5_100L
        latency.playbackRequested()
        now = 5_260L
        latency.playbackStarted()
        now = 6_000L
        latency.playbackFinished()
        val summary = latency.summary()
        assertTrue(summary.contains("recognitionInitMs=180"))
        assertTrue(summary.contains("recognitionCompleteMs=820"))
        assertTrue(summary.contains("queueWaitMs=40"))
        assertTrue(summary.contains("coreMs=3000"))
        assertTrue(summary.contains("retrieveMs=60"))
        assertTrue(summary.contains("ttsInitMs=160"))
        assertTrue(summary.contains("playbackMs=740"))
    }

    @Test
    fun pulseAnimationStopsWhenInactiveHiddenOrReducedMotion() {
        assertFalse(
            RocketPulseMotion.shouldAnimate(
                state = RocketPulseState.Standby,
                reduceMotion = false,
                visible = true,
                allowAnimate = true
            )
        )
        assertFalse(
            RocketPulseMotion.shouldAnimate(
                state = RocketPulseState.Listening,
                reduceMotion = true,
                visible = true,
                allowAnimate = true
            )
        )
        assertFalse(
            RocketPulseMotion.shouldAnimate(
                state = RocketPulseState.Listening,
                reduceMotion = false,
                visible = false,
                allowAnimate = true
            )
        )
        assertTrue(
            RocketPulseMotion.shouldAnimate(
                state = RocketPulseState.Listening,
                reduceMotion = false,
                visible = true,
                allowAnimate = true
            )
        )
    }

    @Test
    fun errorAndInterruptionStayAmberMapped() {
        assertEquals(
            RocketPulseState.Error,
            RocketPulseMapping.from(
                VoiceUiState(enabled = true, phase = VoicePhase.PermissionDenied, alert = true)
            )
        )
        assertEquals(
            RocketPulseState.Error,
            RocketPulseMapping.from(
                VoiceUiState(enabled = true, phase = VoicePhase.Unavailable, alert = true)
            )
        )
        assertFalse(
            RocketPulseMapping.from(
                VoiceUiState(enabled = true, phase = VoicePhase.Idle)
            ) == RocketPulseState.Error
        )
    }
}
