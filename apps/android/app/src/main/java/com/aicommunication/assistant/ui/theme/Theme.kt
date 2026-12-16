package com.aicommunication.assistant.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider

/**
 * Complete Material 3 schemes (D175), one per system theme. Every role is assigned
 * explicitly in both, so no baseline Material default or violet can reach rendered UI.
 */
internal val AicaaDarkColorScheme =
    darkColorScheme(
        primary = AicaaDarkPalette.primary,
        onPrimary = AicaaDarkPalette.onPrimary,
        primaryContainer = AicaaDarkPalette.raised,
        onPrimaryContainer = AicaaDarkPalette.ink,
        inversePrimary = AicaaDarkPalette.primary,
        secondary = AicaaDarkPalette.info,
        onSecondary = AicaaDarkPalette.background,
        secondaryContainer = AicaaDarkPalette.coolSurface,
        onSecondaryContainer = AicaaDarkPalette.ink,
        tertiary = AicaaDarkPalette.muted,
        onTertiary = AicaaDarkPalette.background,
        tertiaryContainer = AicaaDarkPalette.soft,
        onTertiaryContainer = AicaaDarkPalette.ink,
        background = AicaaDarkPalette.background,
        onBackground = AicaaDarkPalette.ink,
        surface = AicaaDarkPalette.surface,
        onSurface = AicaaDarkPalette.ink,
        surfaceVariant = AicaaDarkPalette.soft,
        onSurfaceVariant = AicaaDarkPalette.muted,
        surfaceTint = AicaaDarkPalette.surface,
        inverseSurface = AicaaDarkPalette.ink,
        inverseOnSurface = AicaaDarkPalette.background,
        error = AicaaDarkPalette.destructive,
        onError = AicaaDarkPalette.onError,
        errorContainer = AicaaDarkPalette.soft,
        onErrorContainer = AicaaDarkPalette.destructive,
        outline = AicaaDarkPalette.outline,
        outlineVariant = AicaaDarkPalette.structuralBorder,
        scrim = AicaaDarkPalette.background,
        surfaceBright = AicaaDarkPalette.soft,
        surfaceDim = AicaaDarkPalette.background,
        surfaceContainer = AicaaDarkPalette.raised,
        surfaceContainerHigh = AicaaDarkPalette.raised,
        surfaceContainerHighest = AicaaDarkPalette.soft,
        surfaceContainerLow = AicaaDarkPalette.surface,
        surfaceContainerLowest = AicaaDarkPalette.background
    )

internal val AicaaLightColorScheme =
    lightColorScheme(
        primary = AicaaLightPalette.primary,
        onPrimary = AicaaLightPalette.onPrimary,
        primaryContainer = AicaaLightPalette.raised,
        onPrimaryContainer = AicaaLightPalette.ink,
        inversePrimary = AicaaLightPalette.primary,
        secondary = AicaaLightPalette.info,
        onSecondary = AicaaLightPalette.background,
        secondaryContainer = AicaaLightPalette.coolSurface,
        onSecondaryContainer = AicaaLightPalette.ink,
        tertiary = AicaaLightPalette.muted,
        onTertiary = AicaaLightPalette.background,
        tertiaryContainer = AicaaLightPalette.soft,
        onTertiaryContainer = AicaaLightPalette.ink,
        background = AicaaLightPalette.background,
        onBackground = AicaaLightPalette.ink,
        surface = AicaaLightPalette.surface,
        onSurface = AicaaLightPalette.ink,
        surfaceVariant = AicaaLightPalette.soft,
        onSurfaceVariant = AicaaLightPalette.muted,
        surfaceTint = AicaaLightPalette.surface,
        inverseSurface = AicaaLightPalette.ink,
        inverseOnSurface = AicaaLightPalette.background,
        error = AicaaLightPalette.destructive,
        onError = AicaaLightPalette.onError,
        errorContainer = AicaaLightPalette.soft,
        onErrorContainer = AicaaLightPalette.destructive,
        outline = AicaaLightPalette.outline,
        outlineVariant = AicaaLightPalette.structuralBorder,
        scrim = AicaaLightPalette.background,
        surfaceBright = AicaaLightPalette.soft,
        surfaceDim = AicaaLightPalette.background,
        surfaceContainer = AicaaLightPalette.raised,
        surfaceContainerHigh = AicaaLightPalette.raised,
        surfaceContainerHighest = AicaaLightPalette.soft,
        surfaceContainerLow = AicaaLightPalette.surface,
        surfaceContainerLowest = AicaaLightPalette.background
    )

/** Follows the system light or dark setting (rc4). */
@Composable
fun AicaaFoundationTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    val palette = if (darkTheme) AicaaDarkPalette else AicaaLightPalette
    val selection =
        TextSelectionColors(
            handleColor = palette.focus,
            backgroundColor = palette.focus.copy(alpha = 0.4f)
        )
    CompositionLocalProvider(
        LocalAicaaPalette provides palette,
        LocalTextSelectionColors provides selection
    ) {
        MaterialTheme(
            colorScheme = if (darkTheme) AicaaDarkColorScheme else AicaaLightColorScheme,
            content = content
        )
    }
}
