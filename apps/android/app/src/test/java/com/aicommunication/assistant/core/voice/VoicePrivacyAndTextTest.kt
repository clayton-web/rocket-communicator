package com.aicommunication.assistant.core.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoicePrivacyAndTextTest {
    @Test
    fun missingOnDeviceEngineIsAHardStop() {
        val report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = false,
            languageModelReady = true,
            localTtsVoiceAvailable = true
        )
        assertFalse(report.captureAllowed)
        assertTrue(report.recognitionRequiresNetwork)
        assertEquals(VoicePrivacy.RECOGNITION_UNAVAILABLE, report.limitation)
    }

    @Test
    fun missingLanguageModelIsAHardStop() {
        val report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = false,
            localTtsVoiceAvailable = true
        )
        assertFalse(report.captureAllowed)
        assertEquals(VoicePrivacy.LANGUAGE_UNAVAILABLE, report.limitation)
    }

    @Test
    fun networkTtsIsNotTreatedAsLocalPlayback() {
        val report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = false
        )
        assertTrue(report.captureAllowed)
        assertFalse(report.playbackAllowed)
        assertTrue(report.synthesisRequiresNetwork)
    }

    @Test
    fun pendingLanguageCheckIsNotReportedAsAMissingModel() {
        val report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = true,
            languageCheckPending = true
        )
        assertFalse(report.captureAllowed)
        assertEquals(VoicePrivacy.LANGUAGE_CHECKING, report.limitation)
        assertTrue(report.languageCheckPending)
    }

    @Test
    fun uninitializedTtsIsNotTreatedAsAMissingLocalVoice() {
        val report = VoicePrivacy.evaluate(
            onDeviceRecognitionAvailable = true,
            languageModelReady = true,
            localTtsVoiceAvailable = false,
            ttsReady = false
        )
        assertFalse(report.ttsReady)
        assertFalse(report.playbackAllowed)
        assertFalse(report.synthesisRequiresNetwork)
        assertEquals(null, report.limitation)
    }

    @Test
    fun spokenRenderingKeepsWordsAndDropsMarkup() {
        val spoken = SpokenText.forPlayback(
            "See [the plan](https://example.com/plan.pdf) and `code`.\n\n" +
                "| A | B |\n|---|---|\n| 1 | 2 |"
        )
        assertTrue(spoken.contains("the plan"))
        assertFalse(spoken.contains("https://"))
        assertFalse(spoken.contains("`"))
    }
}
