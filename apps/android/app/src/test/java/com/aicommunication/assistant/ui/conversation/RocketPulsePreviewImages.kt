package com.aicommunication.assistant.ui.conversation

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.voice.RocketPulseState
import com.aicommunication.assistant.core.voice.VoicePhase
import com.aicommunication.assistant.core.voice.VoiceSessionController
import com.aicommunication.assistant.core.voice.VoiceUiState
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import java.io.File
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Local Rocket Pulse preview images. Skipped unless RV003_SCREENSHOTS_DIR is set,
 * so CI never writes files.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp-xxhdpi")
class RocketPulsePreviewImages {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun writePulsePreviewImages() {
        val dir = System.getenv("RV003_SCREENSHOTS_DIR")
        assumeTrue(dir != null)
        val outDir = File(dir!!).apply { mkdirs() }
        val scenes = listOf(
            RocketPulseState.Standby to 0f,
            RocketPulseState.Initializing to 0f,
            RocketPulseState.Listening to 0.75f,
            RocketPulseState.Processing to 0f,
            RocketPulseState.Speaking to 0f,
            RocketPulseState.Error to 0f
        )
        val featured = mutableStateOf<Pair<RocketPulseState, Float>?>(null)
        composeRule.setContent {
            AicaaFoundationTheme(darkTheme = true) {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    val current = featured.value
                    if (current == null) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(AicaaColors.background)
                                .padding(24.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp)
                        ) {
                            scenes.forEach { (state, intensity) ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(16.dp)
                                ) {
                                    RocketPulse(
                                        state = state,
                                        intensity = intensity,
                                        contentDescription = state.name
                                    )
                                    Text(text = state.name, color = AicaaColors.ink)
                                }
                            }
                        }
                    } else {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(AicaaColors.background)
                                .padding(32.dp),
                            verticalArrangement = Arrangement.Center,
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            RocketPulse(
                                state = current.first,
                                intensity = current.second,
                                contentDescription = current.first.name,
                                size = 160.dp
                            )
                            Text(
                                text = current.first.name,
                                color = AicaaColors.ink,
                                modifier = Modifier.padding(top = 16.dp)
                            )
                        }
                    }
                }
            }
        }
        fun snap(name: String) {
            composeRule.waitForIdle()
            val view = composeRule.activity.window.decorView
            val bitmap = Bitmap.createBitmap(
                view.width.coerceAtLeast(1),
                view.height.coerceAtLeast(1),
                Bitmap.Config.ARGB_8888
            )
            view.draw(Canvas(bitmap))
            File(outDir, name).outputStream().use {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        }
        snap("rv003-rocket-pulse-states.png")
        scenes.forEach { scene ->
            featured.value = scene
            snap("rv003-rocket-pulse-${scene.first.name.lowercase()}.png")
        }
    }

    @Test
    fun writeConversationPulsePreview() {
        val dir = System.getenv("RV003_SCREENSHOTS_DIR")
        assumeTrue(dir != null)
        val outDir = File(dir!!).apply { mkdirs() }
        composeRule.setContent {
            AicaaFoundationTheme(darkTheme = true) {
                CompositionLocalProvider(LocalRocketPulseAnimate provides false) {
                    ConversationScreen(
                        state = ConversationUiState(),
                        actions = ConversationActions(),
                        voice = VoiceUiState(
                            enabled = true,
                            phase = VoicePhase.Listening,
                            capturing = true,
                            micActive = true,
                            voiceIntensity = 0.7f,
                            partialTranscript = "Compare the three synthetic units.",
                            statusMessage = VoiceSessionController.LISTENING
                        )
                    )
                }
            }
        }
        composeRule.waitForIdle()
        val view = composeRule.activity.window.decorView
        val bitmap = Bitmap.createBitmap(
            view.width.coerceAtLeast(1),
            view.height.coerceAtLeast(1),
            Bitmap.Config.ARGB_8888
        )
        view.draw(Canvas(bitmap))
        File(outDir, "rv003-conversation-listening.png").outputStream().use {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
    }
}
