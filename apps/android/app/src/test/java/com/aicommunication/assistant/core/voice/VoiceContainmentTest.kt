package com.aicommunication.assistant.core.voice

import android.app.Application
import com.aicommunication.assistant.BuildConfig
import com.aicommunication.assistant.core.CoreTurnBodies
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class VoiceContainmentTest {
    @Test
    fun voiceFlagDefaultsOff() {
        assertFalse(BuildConfig.VOICE_ENABLED)
    }

    @Test
    fun askBodyStaysAnOrdinaryAskTurn() {
        val body = CoreTurnBodies.ask("android-ask-1", "Send the draft after I approve.", "r1")
        assertTrue(body.contains("\"kind\":\"ask\""))
        assertTrue(body.contains("\"idempotencyKey\":\"android-ask-1\""))
        assertTrue(body.contains("\"parentRequestId\":\"r1\""))
        assertFalse(body.contains("voice"))
        assertFalse(body.contains("\"kind\":\"run\""))
    }

    @Test
    fun manifestHasMicPermissionAndNoBackgroundMicService() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android.permission.RECORD_AUDIO"))
        assertFalse(manifest.contains("FOREGROUND_SERVICE_MICROPHONE"))
        assertFalse(manifest.contains("FOREGROUND_SERVICE"))
    }

    @Test
    fun productionRecognizerUsesOnDeviceFactoryOnly() {
        val source = File(
            "src/main/java/com/aicommunication/assistant/core/voice/" +
                "AndroidOnDeviceSpeechRecognizer.kt"
        ).readText()
        assertTrue(source.contains("createOnDeviceSpeechRecognizer"))
        assertTrue(source.contains("isOnDeviceRecognitionAvailable"))
        assertTrue(source.contains("onRmsChanged"))
        assertTrue(source.contains("EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 5_000L"))
        assertTrue(
            source.contains("EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS")
        )
        assertTrue(source.contains("4_000L"))
        assertTrue(source.contains("EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 5_000L"))
        assertFalse(source.contains("createSpeechRecognizer("))
        assertFalse(source.contains("AudioRecord"))
    }

    @Test
    fun localTtsRejectsNetworkVoices() {
        val source = File(
            "src/main/java/com/aicommunication/assistant/core/voice/AndroidLocalTtsSpeaker.kt"
        ).readText()
        assertTrue(source.contains("isNetworkConnectionRequired"))
        assertTrue(source.contains("KEY_FEATURE_NOT_INSTALLED"))
    }

    @Test
    fun releaseSigningAndSpendFilesAreUntouchedByVoiceSources() {
        val voiceDir = File("src/main/java/com/aicommunication/assistant/core/voice")
        val blob = voiceDir.walkTopDown().filter { it.extension == "kt" }.joinToString("\n") {
            it.readText()
        }
        assertFalse(blob.contains("PRICE_CATALOG"))
        assertFalse(blob.contains("ROCKET_ANDROID_KEYSTORE"))
        assertFalse(blob.contains("spend"))
    }
}
