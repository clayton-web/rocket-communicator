package com.aicommunication.assistant.ui.conversation

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import com.aicommunication.assistant.core.CorePendingApproval
import com.aicommunication.assistant.core.conversation.ConversationBanner
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnPhase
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
 * Local preview images for review, synthetic data only. Skipped unless RC4_SCREENSHOTS_DIR
 * is set, so CI never writes files.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp-xxhdpi")
class ConversationPreviewImages {
    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private fun turn(
        id: String,
        message: String,
        answer: String?,
        phase: TurnPhase,
        approval: CorePendingApproval? = null
    ) = ConversationTurn(
        id,
        id,
        null,
        TurnKind.Ask,
        message,
        answer,
        phase,
        pendingApproval = approval
    )

    @Test
    fun writePreviewImages() {
        val dir = System.getenv("RC4_SCREENSHOTS_DIR")
        assumeTrue(dir != null)
        val outDir = File(dir!!).apply { mkdirs() }
        val answered = turn(
            "r1",
            "Compare the three synthetic units for me.",
            "Here is a quick comparison:\n\n| Unit | Beds | Rent |\n|---|---|---|\n" +
                "| A | 1 | 2,100 |\n| B | 2 | 2,350 |\n| C | 2 | 2,480 |\n\n" +
                "**B** is the best value. Details: https://example.com/units\n\n" +
                "[Floor plans](https://example.com/plans.pdf)",
            TurnPhase.Answered
        )
        val approval = CorePendingApproval(
            approvalId = "a1",
            summary = "Publish the approved synthetic draft",
            actionHash = "h"
        )
        val scenes = listOf(
            "empty" to ConversationUiState(),
            "thread" to ConversationUiState(
                turns = listOf(
                    answered,
                    turn("r2", "Make the second one warmer and shorter.", null, TurnPhase.Working)
                ),
                draft = "Also add parking"
            ),
            "approval" to ConversationUiState(
                turns = listOf(
                    answered,
                    turn("r3", "Go ahead and publish it.", null, TurnPhase.NeedsApproval, approval)
                )
            )
        )
        val dark = mutableStateOf(false)
        val scene = mutableStateOf(ConversationUiState())
        composeRule.setContent {
            AicaaFoundationTheme(darkTheme = dark.value) {
                ConversationScreen(state = scene.value, actions = ConversationActions())
            }
        }
        for (isDark in listOf(false, true)) {
            for ((name, state) in scenes) {
                dark.value = isDark
                scene.value = state
                composeRule.mainClock.advanceTimeBy(500)
                composeRule.waitForIdle()
                val view = composeRule.activity.window.decorView
                val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
                view.draw(Canvas(bitmap))
                val mode = if (isDark) "dark" else "light"
                File(outDir, "rc4-$name-$mode.png").outputStream().use {
                    bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
            }
        }
    }

    @Test
    @Config(qualifiers = "w320dp-h700dp-xhdpi")
    fun writeNarrowLargeFontAndFailedHistoryImages() {
        val dir = System.getenv("RC4_SCREENSHOTS_DIR")
        assumeTrue(dir != null)
        val outDir = File(dir!!).apply { mkdirs() }
        val wide = turn(
            "r1",
            "Show the synthetic comparable table.",
            "Comparables:\n\n| Address | Beds | Baths | Sq ft | Rent | Available |\n" +
                "|---|---|---|---|---|---|\n" +
                "| 100 Example St | 2 | 1 | 820 | 2,350 | Jan 1 |\n" +
                "| 200 Sample Ave | 2 | 2 | 910 | 2,480 | Now |\n\n" +
                List(10) { "Paragraph ${it + 1}. " + "A longer synthetic explanation. ".repeat(6) }
                    .joinToString("\n\n"),
            TurnPhase.Answered
        )
        val fontScale = mutableStateOf(1f)
        val scene = mutableStateOf<ConversationUiState>(ConversationUiState(turns = listOf(wide)))
        composeRule.setContent {
            val density = LocalDensity.current
            CompositionLocalProvider(
                LocalDensity provides Density(density.density, fontScale.value)
            ) {
                AicaaFoundationTheme(darkTheme = false) {
                    ConversationScreen(state = scene.value, actions = ConversationActions())
                }
            }
        }
        fun snap(name: String) {
            composeRule.mainClock.advanceTimeBy(500)
            composeRule.waitForIdle()
            val view = composeRule.activity.window.decorView
            val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
            File(outDir, "rc4-$name.png").outputStream().use {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        }
        snap("narrow-table-long-answer-100")
        fontScale.value = 2f
        snap("narrow-table-long-answer-200")
        fontScale.value = 1f
        scene.value = ConversationUiState(historyFailed = true, banner = ConversationBanner.Offline)
        snap("history-failed")
    }
}
