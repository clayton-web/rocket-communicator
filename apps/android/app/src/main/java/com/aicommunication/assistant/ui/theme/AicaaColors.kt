package com.aicommunication.assistant.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * Android-local Rocket Communicator colour tokens (D175 / S4.3), in two palettes.
 *
 * Hand-written against the authorized palette. Not generated from `packages/ui` (D116).
 * `#52525B` is deliberately absent: disabled state keeps Material's onSurface alpha
 * derivation, which is more legible than that token on these surfaces (D175).
 *
 * rc4 (Director direction Dec 15, 2026, pt8u §C): the app follows the system light or dark
 * setting. [AicaaDarkPalette] keeps the D175 values unchanged. [AicaaLightPalette] is the
 * warm, understated light counterpart. Both are pinned by AicaaThemeGuardTest.
 */
data class AicaaPalette(
    val background: Color,
    val surface: Color,
    val raised: Color,
    val soft: Color,
    val coolSurface: Color,
    val structuralBorder: Color,
    val strongBorder: Color,
    val informationalBorder: Color,
    val ink: Color,
    val muted: Color,
    val outline: Color,
    val primary: Color,
    val onPrimary: Color,
    val info: Color,
    val focus: Color,
    val success: Color,
    val warning: Color,
    val destructive: Color,
    val onError: Color
)

val AicaaDarkPalette =
    AicaaPalette(
        background = Color(0xFF050506),
        surface = Color(0xFF0B0B0D),
        raised = Color(0xFF121216),
        soft = Color(0xFF18181D),
        coolSurface = Color(0xFF171A21),
        structuralBorder = Color(0xFF2B2B33),
        strongBorder = Color(0xFF454550),
        informationalBorder = Color(0xFF343946),
        ink = Color(0xFFF5F5F7),
        muted = Color(0xFFA1A1AA),
        outline = Color(0xFF7C7C87),
        primary = Color(0xFFE10613),
        onPrimary = Color(0xFFFFFFFF),
        info = Color(0xFF8FA3BF),
        focus = Color(0xFFD4D4D8),
        success = Color(0xFF22C55E),
        warning = Color(0xFFF59E0B),
        destructive = Color(0xFFEF4444),
        onError = Color(0xFF050506)
    )

val AicaaLightPalette =
    AicaaPalette(
        background = Color(0xFFFBF8F4),
        surface = Color(0xFFFFFDFA),
        raised = Color(0xFFF4EFE8),
        soft = Color(0xFFEEE7DD),
        coolSurface = Color(0xFFEDEBE6),
        structuralBorder = Color(0xFFE3DACE),
        strongBorder = Color(0xFFC8BCAC),
        informationalBorder = Color(0xFFD6CFC5),
        ink = Color(0xFF27221D),
        muted = Color(0xFF6E655B),
        outline = Color(0xFF8E8478),
        primary = Color(0xFFC8102E),
        onPrimary = Color(0xFFFFFFFF),
        info = Color(0xFF4E6380),
        focus = Color(0xFF5C5248),
        success = Color(0xFF2E7D4F),
        warning = Color(0xFFA35F0B),
        destructive = Color(0xFFC0392B),
        onError = Color(0xFFFFFFFF)
    )

val LocalAicaaPalette = staticCompositionLocalOf { AicaaDarkPalette }

/** The current palette's tokens. Read inside composition; values follow the system theme. */
object AicaaColors {
    val background: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.background
    val surface: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.surface
    val raised: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.raised
    val soft: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.soft
    val coolSurface: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.coolSurface
    val structuralBorder: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.structuralBorder
    val strongBorder: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.strongBorder
    val informationalBorder: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.informationalBorder
    val ink: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.ink
    val muted: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.muted
    val outline: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.outline
    val primary: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.primary
    val onPrimary: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.onPrimary
    val info: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.info
    val focus: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.focus
    val success: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.success
    val warning: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.warning
    val destructive: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.destructive
    val onError: Color
        @Composable @ReadOnlyComposable
        get() = LocalAicaaPalette.current.onError
}
