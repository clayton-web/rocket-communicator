package com.aicommunication.assistant.ui

import androidx.compose.ui.graphics.Color
import com.aicommunication.assistant.ui.theme.AicaaDarkColorScheme
import com.aicommunication.assistant.ui.theme.AicaaDarkPalette
import com.aicommunication.assistant.ui.theme.AicaaLightColorScheme
import com.aicommunication.assistant.ui.theme.AicaaLightPalette
import com.aicommunication.assistant.ui.theme.AicaaMinButtonHeight
import com.aicommunication.assistant.ui.theme.AicaaPalette
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * D175 / S4.3 Android presentation guards. These pins must be updated in the same reviewed
 * slice as any later value change — never deleted, loosened, skipped, or bypassed.
 *
 * rc4 (Director direction Dec 15, 2026, pt8u §C, "follow Android system light/dark
 * settings"): the dark pins are unchanged and now name AicaaDarkPalette; the light palette
 * and light scheme are pinned the same way, and both schemes must assign every role.
 */
class AicaaThemeGuardTest {
    @Test
    fun pinsAuthorizedAndroidTokenValues() {
        assertEquals(Color(0xFF050506), AicaaDarkPalette.background)
        assertEquals(Color(0xFF0B0B0D), AicaaDarkPalette.surface)
        assertEquals(Color(0xFF121216), AicaaDarkPalette.raised)
        assertEquals(Color(0xFF18181D), AicaaDarkPalette.soft)
        assertEquals(Color(0xFF171A21), AicaaDarkPalette.coolSurface)
        assertEquals(Color(0xFF2B2B33), AicaaDarkPalette.structuralBorder)
        assertEquals(Color(0xFF454550), AicaaDarkPalette.strongBorder)
        assertEquals(Color(0xFF343946), AicaaDarkPalette.informationalBorder)
        assertEquals(Color(0xFFF5F5F7), AicaaDarkPalette.ink)
        assertEquals(Color(0xFFA1A1AA), AicaaDarkPalette.muted)
        assertEquals(Color(0xFF7C7C87), AicaaDarkPalette.outline)
        assertEquals(Color(0xFFE10613), AicaaDarkPalette.primary)
        assertEquals(Color(0xFFFFFFFF), AicaaDarkPalette.onPrimary)
        assertEquals(Color(0xFF8FA3BF), AicaaDarkPalette.info)
        assertEquals(Color(0xFFD4D4D8), AicaaDarkPalette.focus)
        assertEquals(Color(0xFF22C55E), AicaaDarkPalette.success)
        assertEquals(Color(0xFFF59E0B), AicaaDarkPalette.warning)
        assertEquals(Color(0xFFEF4444), AicaaDarkPalette.destructive)
        assertEquals(Color(0xFF050506), AicaaDarkPalette.onError)
        assertEquals(44, AicaaMinButtonHeight.value.toInt())
    }

    @Test
    fun pinsAuthorizedAndroidLightTokenValues() {
        assertEquals(Color(0xFFFBF8F4), AicaaLightPalette.background)
        assertEquals(Color(0xFFFFFDFA), AicaaLightPalette.surface)
        assertEquals(Color(0xFFF4EFE8), AicaaLightPalette.raised)
        assertEquals(Color(0xFFEEE7DD), AicaaLightPalette.soft)
        assertEquals(Color(0xFFEDEBE6), AicaaLightPalette.coolSurface)
        assertEquals(Color(0xFFE3DACE), AicaaLightPalette.structuralBorder)
        assertEquals(Color(0xFFC8BCAC), AicaaLightPalette.strongBorder)
        assertEquals(Color(0xFFD6CFC5), AicaaLightPalette.informationalBorder)
        assertEquals(Color(0xFF27221D), AicaaLightPalette.ink)
        assertEquals(Color(0xFF6E655B), AicaaLightPalette.muted)
        assertEquals(Color(0xFF8E8478), AicaaLightPalette.outline)
        assertEquals(Color(0xFFC8102E), AicaaLightPalette.primary)
        assertEquals(Color(0xFFFFFFFF), AicaaLightPalette.onPrimary)
        assertEquals(Color(0xFF4E6380), AicaaLightPalette.info)
        assertEquals(Color(0xFF5C5248), AicaaLightPalette.focus)
        assertEquals(Color(0xFF2E7D4F), AicaaLightPalette.success)
        assertEquals(Color(0xFFA35F0B), AicaaLightPalette.warning)
        assertEquals(Color(0xFFC0392B), AicaaLightPalette.destructive)
        assertEquals(Color(0xFFFFFFFF), AicaaLightPalette.onError)
    }

    @Test
    fun lightSchemeMapsEveryRoleToTheLightPaletteLikeTheDarkScheme() {
        val light = AicaaLightColorScheme
        val p: AicaaPalette = AicaaLightPalette
        val expected =
            mapOf(
                light.primary to p.primary,
                light.onPrimary to p.onPrimary,
                light.primaryContainer to p.raised,
                light.onPrimaryContainer to p.ink,
                light.secondary to p.info,
                light.secondaryContainer to p.coolSurface,
                light.background to p.background,
                light.onBackground to p.ink,
                light.surface to p.surface,
                light.onSurface to p.ink,
                light.surfaceVariant to p.soft,
                light.onSurfaceVariant to p.muted,
                light.error to p.destructive,
                light.outline to p.outline,
                light.outlineVariant to p.structuralBorder,
                light.surfaceContainer to p.raised,
                light.surfaceContainerHighest to p.soft,
                light.surfaceContainerLowest to p.background
            )
        expected.forEach { (actual, wanted) -> assertEquals(wanted, actual) }
        val authorized =
            setOf(
                p.background, p.surface, p.raised, p.soft, p.coolSurface, p.structuralBorder,
                p.ink, p.muted, p.outline, p.primary, p.onPrimary, p.info, p.destructive, p.onError
            )
        listOf(
            light.primary, light.onPrimary, light.primaryContainer, light.onPrimaryContainer,
            light.inversePrimary, light.secondary, light.onSecondary, light.secondaryContainer,
            light.onSecondaryContainer, light.tertiary, light.onTertiary, light.tertiaryContainer,
            light.onTertiaryContainer, light.background, light.onBackground, light.surface,
            light.onSurface, light.surfaceVariant, light.onSurfaceVariant, light.surfaceTint,
            light.inverseSurface, light.inverseOnSurface, light.error, light.onError,
            light.errorContainer, light.onErrorContainer, light.outline, light.outlineVariant,
            light.scrim, light.surfaceBright, light.surfaceDim, light.surfaceContainer,
            light.surfaceContainerHigh, light.surfaceContainerHighest, light.surfaceContainerLow,
            light.surfaceContainerLowest
        ).forEach { color ->
            assertTrue(
                "light scheme role $color is outside the authorized set",
                color in authorized
            )
        }
    }

    @Test
    fun pinsExplicitThirtySixRoleMaterialMapping() {
        val roles =
            mapOf(
                "primary" to AicaaDarkColorScheme.primary,
                "onPrimary" to AicaaDarkColorScheme.onPrimary,
                "primaryContainer" to AicaaDarkColorScheme.primaryContainer,
                "onPrimaryContainer" to AicaaDarkColorScheme.onPrimaryContainer,
                "inversePrimary" to AicaaDarkColorScheme.inversePrimary,
                "secondary" to AicaaDarkColorScheme.secondary,
                "onSecondary" to AicaaDarkColorScheme.onSecondary,
                "secondaryContainer" to AicaaDarkColorScheme.secondaryContainer,
                "onSecondaryContainer" to AicaaDarkColorScheme.onSecondaryContainer,
                "tertiary" to AicaaDarkColorScheme.tertiary,
                "onTertiary" to AicaaDarkColorScheme.onTertiary,
                "tertiaryContainer" to AicaaDarkColorScheme.tertiaryContainer,
                "onTertiaryContainer" to AicaaDarkColorScheme.onTertiaryContainer,
                "background" to AicaaDarkColorScheme.background,
                "onBackground" to AicaaDarkColorScheme.onBackground,
                "surface" to AicaaDarkColorScheme.surface,
                "onSurface" to AicaaDarkColorScheme.onSurface,
                "surfaceVariant" to AicaaDarkColorScheme.surfaceVariant,
                "onSurfaceVariant" to AicaaDarkColorScheme.onSurfaceVariant,
                "surfaceTint" to AicaaDarkColorScheme.surfaceTint,
                "inverseSurface" to AicaaDarkColorScheme.inverseSurface,
                "inverseOnSurface" to AicaaDarkColorScheme.inverseOnSurface,
                "error" to AicaaDarkColorScheme.error,
                "onError" to AicaaDarkColorScheme.onError,
                "errorContainer" to AicaaDarkColorScheme.errorContainer,
                "onErrorContainer" to AicaaDarkColorScheme.onErrorContainer,
                "outline" to AicaaDarkColorScheme.outline,
                "outlineVariant" to AicaaDarkColorScheme.outlineVariant,
                "scrim" to AicaaDarkColorScheme.scrim,
                "surfaceBright" to AicaaDarkColorScheme.surfaceBright,
                "surfaceDim" to AicaaDarkColorScheme.surfaceDim,
                "surfaceContainer" to AicaaDarkColorScheme.surfaceContainer,
                "surfaceContainerHigh" to AicaaDarkColorScheme.surfaceContainerHigh,
                "surfaceContainerHighest" to AicaaDarkColorScheme.surfaceContainerHighest,
                "surfaceContainerLow" to AicaaDarkColorScheme.surfaceContainerLow,
                "surfaceContainerLowest" to AicaaDarkColorScheme.surfaceContainerLowest
            )

        assertEquals(36, roles.size)
        assertEquals(AicaaDarkPalette.primary, roles.getValue("primary"))
        assertEquals(AicaaDarkPalette.onPrimary, roles.getValue("onPrimary"))
        assertEquals(AicaaDarkPalette.raised, roles.getValue("primaryContainer"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("onPrimaryContainer"))
        assertEquals(AicaaDarkPalette.primary, roles.getValue("inversePrimary"))
        assertEquals(AicaaDarkPalette.info, roles.getValue("secondary"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("onSecondary"))
        assertEquals(AicaaDarkPalette.coolSurface, roles.getValue("secondaryContainer"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("onSecondaryContainer"))
        assertEquals(AicaaDarkPalette.muted, roles.getValue("tertiary"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("onTertiary"))
        assertEquals(AicaaDarkPalette.soft, roles.getValue("tertiaryContainer"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("onTertiaryContainer"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("background"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("onBackground"))
        assertEquals(AicaaDarkPalette.surface, roles.getValue("surface"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("onSurface"))
        assertEquals(AicaaDarkPalette.soft, roles.getValue("surfaceVariant"))
        assertEquals(AicaaDarkPalette.muted, roles.getValue("onSurfaceVariant"))
        assertEquals(AicaaDarkPalette.surface, roles.getValue("surfaceTint"))
        assertEquals(AicaaDarkPalette.ink, roles.getValue("inverseSurface"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("inverseOnSurface"))
        assertEquals(AicaaDarkPalette.destructive, roles.getValue("error"))
        assertEquals(AicaaDarkPalette.onError, roles.getValue("onError"))
        assertEquals(AicaaDarkPalette.soft, roles.getValue("errorContainer"))
        assertEquals(AicaaDarkPalette.destructive, roles.getValue("onErrorContainer"))
        assertEquals(AicaaDarkPalette.outline, roles.getValue("outline"))
        assertEquals(AicaaDarkPalette.structuralBorder, roles.getValue("outlineVariant"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("scrim"))
        assertEquals(AicaaDarkPalette.soft, roles.getValue("surfaceBright"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("surfaceDim"))
        assertEquals(AicaaDarkPalette.raised, roles.getValue("surfaceContainer"))
        assertEquals(AicaaDarkPalette.raised, roles.getValue("surfaceContainerHigh"))
        assertEquals(AicaaDarkPalette.soft, roles.getValue("surfaceContainerHighest"))
        assertEquals(AicaaDarkPalette.surface, roles.getValue("surfaceContainerLow"))
        assertEquals(AicaaDarkPalette.background, roles.getValue("surfaceContainerLowest"))

        val authorized =
            setOf(
                AicaaDarkPalette.background,
                AicaaDarkPalette.surface,
                AicaaDarkPalette.raised,
                AicaaDarkPalette.soft,
                AicaaDarkPalette.coolSurface,
                AicaaDarkPalette.structuralBorder,
                AicaaDarkPalette.ink,
                AicaaDarkPalette.muted,
                AicaaDarkPalette.outline,
                AicaaDarkPalette.primary,
                AicaaDarkPalette.onPrimary,
                AicaaDarkPalette.info,
                AicaaDarkPalette.destructive,
                AicaaDarkPalette.onError
            )
        roles.values.forEach { color ->
            assertTrue("scheme role $color is outside the authorized set", color in authorized)
        }
    }

    @Test
    fun themeSourceAssignsEveryMaterialRoleExplicitly() {
        val theme = read("src/main/java/com/aicommunication/assistant/ui/theme/Theme.kt")
        assertTrue(theme.contains("darkColorScheme("))
        assertTrue(theme.contains("lightColorScheme("))
        MATERIAL_ROLE_NAMES.forEach { role ->
            val count = Regex("""\b$role =""").findAll(theme).count()
            assertEquals("Theme.kt must assign $role explicitly in both schemes", 2, count)
        }
    }

    @Test
    fun presentationLayerOmitsLegacyAndBaselineColours() {
        presentationFiles().forEach { file ->
            val text = stripComments(file.readText())
            FORBIDDEN_HEX.forEach { hex ->
                assertFalse(
                    "${file.name} still contains forbidden $hex",
                    containsHex(text, hex)
                )
            }
        }
    }

    @Test
    fun disabledTokenIsAbsentBecauseMaterialAlphaIsRetained() {
        presentationFiles().forEach { file ->
            assertFalse(
                "${file.name} must not introduce #52525B; Material alpha is retained (D175)",
                containsHex(stripComments(file.readText()), "52525B")
            )
        }
    }

    @Test
    fun composeScreensDoNotContainColourLiterals() {
        screenFiles().forEach { file ->
            val text = file.readText()
            assertFalse(
                "${file.name} contains Color( where a theme role exists",
                COLOR_LITERAL.containsMatchIn(text)
            )
            assertFalse(
                "${file.name} contains a hex colour literal",
                HEX_LITERAL.containsMatchIn(text)
            )
        }
    }

    @Test
    fun doesNotIntroduceShapesMotionOrTypographyMigration() {
        presentationFiles().forEach { file ->
            val text = file.readText()
            SHAPE_APIS.forEach { token ->
                assertFalse("${file.name} introduces $token", text.contains(token))
            }
            MOTION_APIS.forEach { token ->
                // RV-003 authorizes Rocket Pulse animation in this one conversation control.
                val pulseMotion =
                    file.name == "RocketPulse.kt" && token == "rememberInfiniteTransition"
                assertFalse("${file.name} introduces $token", !pulseMotion && text.contains(token))
            }
            FONT_APIS.forEach { token ->
                assertFalse("${file.name} introduces $token", text.contains(token))
            }
        }
        assertFalse(File(androidAppRoot(), "src/main/res/font").exists())
        assertFalse(File(androidAppRoot(), "src/main/res/anim").exists())
        val theme = read("src/main/java/com/aicommunication/assistant/ui/theme/Theme.kt")
        assertFalse(theme.contains("shapes ="))
        assertFalse(theme.contains("typography ="))
    }

    @Test
    fun xmlWindowThemeIsDarkWithAuthorizedBackground() {
        val xml = read("src/main/res/values-night/themes.xml")
        assertTrue(xml.contains("parent=\"android:Theme.Material.NoActionBar\""))
        assertTrue(xml.contains("android:windowBackground\">#050506"))
        assertTrue(xml.contains("android:windowLightStatusBar\">false"))
        assertTrue(xml.contains("android:windowLightNavigationBar\">false"))
        assertFalse(xml.contains("Theme.Material.Light"))
    }

    @Test
    fun xmlWindowThemeIsLightWithAuthorizedBackgroundOutsideNightMode() {
        val xml = read("src/main/res/values/themes.xml")
        assertTrue(xml.contains("parent=\"android:Theme.Material.NoActionBar\""))
        assertTrue(xml.contains("android:windowBackground\">#FBF8F4"))
        assertTrue(xml.contains("android:windowLightStatusBar\">true"))
        assertTrue(xml.contains("android:windowLightNavigationBar\">true"))
        assertFalse(xml.contains("Theme.Material.Light"))
    }

    private fun androidAppRoot(): File {
        var dir = File(System.getProperty("user.dir")!!)
        repeat(8) {
            val candidate = File(dir, "src/main/AndroidManifest.xml")
            if (candidate.exists()) return dir
            val nested = File(dir, "app/src/main/AndroidManifest.xml")
            if (nested.exists()) return File(dir, "app")
            dir = dir.parentFile ?: return File(System.getProperty("user.dir")!!)
        }
        error("Could not locate apps/android/app from ${System.getProperty("user.dir")}")
    }

    private fun read(relative: String): String = File(androidAppRoot(), relative).readText()

    private fun presentationFiles(): List<File> {
        val root = androidAppRoot()
        return listOf(
            File(root, "src/main/java/com/aicommunication/assistant/ui"),
            File(root, "src/main/java/com/aicommunication/assistant/MainActivity.kt"),
            File(root, "src/main/res/values/themes.xml"),
            File(root, "src/main/res/values-night/themes.xml")
        ).flatMap { path ->
            if (path.isDirectory) path.walkTopDown().filter { it.isFile }.toList() else listOf(path)
        }
    }

    private fun screenFiles(): List<File> =
        File(androidAppRoot(), "src/main/java/com/aicommunication/assistant/ui")
            .listFiles { file -> file.isFile && file.extension == "kt" }
            .orEmpty()
            .toList()

    private fun containsHex(text: String, hex: String): Boolean {
        return Regex("(?i)(#|0xFF?)$hex").containsMatchIn(text)
    }

    private fun stripComments(text: String): String = text
        .replace(Regex("""/\*[\s\S]*?\*/"""), "")
        .replace(Regex("""<!--[\s\S]*?-->"""), "")
        .replace(Regex("""//.*"""), "")

    companion object {
        private val COLOR_LITERAL = Regex("""Color\s*\(""")
        private val HEX_LITERAL = Regex("""(?:#|0xFF?)[0-9A-Fa-f]{6}""")

        private val MATERIAL_ROLE_NAMES =
            listOf(
                "primary",
                "onPrimary",
                "primaryContainer",
                "onPrimaryContainer",
                "inversePrimary",
                "secondary",
                "onSecondary",
                "secondaryContainer",
                "onSecondaryContainer",
                "tertiary",
                "onTertiary",
                "tertiaryContainer",
                "onTertiaryContainer",
                "background",
                "onBackground",
                "surface",
                "onSurface",
                "surfaceVariant",
                "onSurfaceVariant",
                "surfaceTint",
                "inverseSurface",
                "inverseOnSurface",
                "error",
                "onError",
                "errorContainer",
                "onErrorContainer",
                "outline",
                "outlineVariant",
                "scrim",
                "surfaceBright",
                "surfaceDim",
                "surfaceContainer",
                "surfaceContainerHigh",
                "surfaceContainerHighest",
                "surfaceContainerLow",
                "surfaceContainerLowest"
            )

        private val FORBIDDEN_HEX =
            listOf(
                "1C1917",
                "57534E",
                "F5F5F4",
                "0F766E",
                "B91C1C",
                "B45309",
                "44403C",
                "E7E5E4",
                "E6E0E9",
                "ECE6F0",
                "49454F",
                "625B71",
                "79747E",
                "CAC4D0",
                "B3261E",
                "F9DEDC",
                "410E0B",
                "D0BCFF",
                "141218",
                "F2B8B5",
                "6750A4",
                "EADDFF",
                "381E72",
                "4F378B"
            )

        private val SHAPE_APIS =
            listOf("RoundedCornerShape", "CutCornerShape", "AbsoluteRoundedCornerShape", "Shapes(")

        private val MOTION_APIS =
            listOf(
                "AnimatedVisibility",
                "Crossfade",
                "animateContentSize",
                "animateColorAsState",
                "animateFloatAsState",
                "animateDpAsState",
                "rememberInfiniteTransition",
                "updateTransition",
                "Animatable("
            )

        private val FONT_APIS = listOf("FontFamily", "Typography(", "res/font", "R.font")
    }
}
