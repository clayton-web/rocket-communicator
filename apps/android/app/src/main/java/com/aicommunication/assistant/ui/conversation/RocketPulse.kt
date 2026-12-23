package com.aicommunication.assistant.ui.conversation

import android.provider.Settings
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.aicommunication.assistant.core.voice.RocketPulseState
import kotlin.math.PI
import kotlin.math.sin

/** When false, Rocket Pulse draws a still frame so unit tests can reach idle. */
val LocalRocketPulseAnimate = staticCompositionLocalOf { true }

/** When false, Rocket Pulse freezes because the host is no longer visible. */
val LocalRocketPulseVisible = staticCompositionLocalOf { true }

object RocketPulseMotion {
    fun shouldAnimate(
        state: RocketPulseState,
        reduceMotion: Boolean,
        visible: Boolean,
        allowAnimate: Boolean
    ): Boolean = allowAnimate &&
        visible &&
        !reduceMotion &&
        state != RocketPulseState.Standby
}

@Composable
fun RocketPulse(
    state: RocketPulseState,
    intensity: Float,
    contentDescription: String,
    modifier: Modifier = Modifier,
    size: Dp = 96.dp,
    reduceMotion: Boolean = rememberReduceMotion(),
    onClick: (() -> Unit)? = null,
    enabled: Boolean = onClick != null
) {
    val visible = LocalRocketPulseVisible.current && rememberHostVisible()
    val animate = RocketPulseMotion.shouldAnimate(
        state = state,
        reduceMotion = reduceMotion,
        visible = visible,
        allowAnimate = LocalRocketPulseAnimate.current
    )
    val phase = rememberPulsePhase(animate)
    val voiceLevel = if (state == RocketPulseState.Listening) {
        intensity.coerceIn(0f, 1f)
    } else {
        0f
    }
    Box(
        modifier = modifier
            .size(size)
            .testTag("rocket_pulse")
            .then(
                if (onClick != null) {
                    Modifier.clickable(
                        enabled = enabled,
                        role = Role.Button,
                        onClick = onClick
                    )
                } else {
                    Modifier
                }
            )
            .semantics(mergeDescendants = true) {
                this.contentDescription = contentDescription
                if (onClick != null) role = Role.Button
            }
    ) {
        Canvas(
            modifier = Modifier
                .size(size)
                .testTag("rocket_pulse_${state.name.lowercase()}")
        ) {
            drawApprovedPulse(state, voiceLevel, phase, animate)
        }
    }
}

@Composable
private fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f
        ) == 0f
    }
}

@Composable
private fun rememberHostVisible(): Boolean {
    val lifecycleOwner = LocalLifecycleOwner.current
    var visible by remember(lifecycleOwner) {
        mutableStateOf(
            lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        )
    }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, _ ->
            visible = lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    return visible
}

@Composable
private fun rememberPulsePhase(animate: Boolean): Float {
    if (!animate) return 0.28f
    val transition = rememberInfiniteTransition(label = "rocketPulse")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2_400, easing = LinearEasing)
        ),
        label = "pulsePhase"
    )
    return phase
}

private fun DrawScope.drawApprovedPulse(
    state: RocketPulseState,
    intensity: Float,
    phase: Float,
    animate: Boolean
) {
    val unit = size.minDimension / 240f
    translate(
        left = (size.width - 240f * unit) / 2f,
        top = (size.height - 240f * unit) / 2f
    ) {
        scale(scaleX = unit, scaleY = unit, pivot = Offset.Zero) {
            val center = Offset(120f, 120f)
            val wave = (sin(phase * 2f * PI).toFloat() + 1f) / 2f
            val active = state != RocketPulseState.Standby
            val energyColor = energyColorFor(state)
            val glow = if (active) {
                0.45f + wave * 0.25f + intensity * 0.30f
            } else {
                0.25f
            }
            val orbInner = if (state == RocketPulseState.Error) {
                Color(0xFF8A4A12)
            } else {
                Color(0xFF194C83)
            }
            val orbMid = if (state == RocketPulseState.Error) {
                Color(0xFF5A3208)
            } else {
                Color(0xFF092B58)
            }
            val orbOuter = if (state == RocketPulseState.Error) {
                Color(0xFF2A1806)
            } else {
                Color(0xFF04142E)
            }

            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        energyColor.copy(alpha = 0.18f),
                        energyColor.copy(alpha = 0.12f),
                        Color.Transparent
                    ),
                    center = center,
                    radius = 119f
                ),
                radius = 119f,
                center = center
            )
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(orbInner, orbMid, orbOuter),
                    center = Offset(105f, 95f),
                    radius = 130f
                ),
                radius = 94f,
                center = center
            )
            for (i in 8 downTo 1) {
                drawCircle(
                    color = energyColor.copy(alpha = glow * 0.045f),
                    radius = 94f,
                    center = center,
                    style = Stroke(i * 2f)
                )
            }
            drawCircle(
                color = energyColor.copy(alpha = glow),
                radius = 94f,
                center = center,
                style = Stroke(1.6f)
            )

            if (active && state != RocketPulseState.Processing) {
                repeat(3) { index ->
                    val speed = when (state) {
                        RocketPulseState.Speaking -> 2f
                        RocketPulseState.Error -> 1.5f
                        else -> 1f
                    }
                    val progress = (phase * speed + index / 3f) % 1f
                    val radius = 68f + progress * 43f + intensity * 5f
                    val opacity = (
                        (1f - progress) * (0.55f + intensity * 0.35f)
                        ).coerceIn(0f, 1f)
                    drawCircle(
                        color = energyColor.copy(alpha = opacity * 0.12f),
                        radius = radius,
                        center = center,
                        style = Stroke(8f)
                    )
                    drawCircle(
                        color = energyColor.copy(alpha = opacity),
                        radius = radius,
                        center = center,
                        style = Stroke(1.7f)
                    )
                }
            }

            if (state == RocketPulseState.Processing ||
                state == RocketPulseState.Initializing
            ) {
                repeat(3) { index ->
                    val angle = phase * 360f + index * 120f
                    drawArc(
                        color = energyColor.copy(alpha = 0.8f),
                        startAngle = angle,
                        sweepAngle = 65f,
                        useCenter = false,
                        topLeft = Offset(17f, 17f),
                        size = Size(206f, 206f),
                        style = Stroke(width = 2.5f, cap = StrokeCap.Round)
                    )
                }
            }

            val hover = if (active && animate) {
                sin(phase * 2f * PI).toFloat() * 2.5f
            } else {
                0f
            }
            translate(hover, -hover) {
                drawRocketArtwork(
                    engineActive = active,
                    flameIntensity = 0.75f + wave * 0.25f + intensity * 0.25f,
                    starGlow = 0.7f + wave * 0.3f
                )
            }
        }
    }
}

private fun energyColorFor(state: RocketPulseState): Color = when (state) {
    RocketPulseState.Standby -> Color(0xFF315C91)
    RocketPulseState.Initializing -> Color(0xFF559DFF)
    RocketPulseState.Listening -> Color(0xFF28D9FF)
    RocketPulseState.Processing -> Color(0xFF347BFF)
    RocketPulseState.Speaking -> Color(0xFF83CFFF)
    RocketPulseState.Error -> Color(0xFFFFB347)
}

private fun DrawScope.drawRocketArtwork(
    engineActive: Boolean,
    flameIntensity: Float,
    starGlow: Float
) {
    val white = Color(0xFFFFFAF4)
    val dark = Color(0xFF101725)

    rotate(degrees = -42f, pivot = Offset(120f, 130f)) {
        drawOval(
            brush = Brush.linearGradient(
                listOf(Color(0xFF51D9FF), Color(0xFF176BFF), Color(0xFF1438A8))
            ),
            topLeft = Offset(32f, 91f),
            size = Size(176f, 76f),
            style = Stroke(10f)
        )
        drawOval(
            color = white.copy(alpha = 0.95f),
            topLeft = Offset(28f, 87f),
            size = Size(184f, 84f),
            style = Stroke(2.5f)
        )
    }

    rotate(degrees = 43f, pivot = Offset(120f, 120f)) {
        if (engineActive) {
            scale(scaleX = 1f, scaleY = flameIntensity, pivot = Offset(120f, 159f)) {
                val flame = Path().apply {
                    moveTo(104f, 154f)
                    cubicTo(94f, 175f, 111f, 190f, 120f, 213f)
                    cubicTo(129f, 190f, 146f, 175f, 136f, 154f)
                    close()
                }
                drawPath(
                    path = flame,
                    color = Color(0xFFFFA000).copy(alpha = 0.18f),
                    style = Stroke(12f)
                )
                drawPath(
                    path = flame,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            Color(0xFFFFF7AC),
                            Color(0xFFFFD800),
                            Color(0xFFFF7100),
                            Color(0xFFFF3600)
                        ),
                        startY = 154f,
                        endY = 213f
                    )
                )
                drawPath(
                    flame,
                    white,
                    style = Stroke(3.5f, join = StrokeJoin.Round)
                )
                val innerFlame = Path().apply {
                    moveTo(112f, 157f)
                    quadraticTo(106f, 176f, 120f, 196f)
                    quadraticTo(134f, 176f, 128f, 157f)
                    close()
                }
                drawPath(innerFlame, Color(0xFFFFFF73))
            }
        }

        val leftFin = Path().apply {
            moveTo(96f, 109f)
            cubicTo(75f, 119f, 72f, 142f, 78f, 164f)
            lineTo(105f, 146f)
            close()
        }
        val rightFin = Path().apply {
            moveTo(144f, 109f)
            cubicTo(165f, 119f, 168f, 142f, 162f, 164f)
            lineTo(135f, 146f)
            close()
        }
        listOf(leftFin, rightFin).forEach { fin ->
            drawPath(
                fin,
                brush = Brush.linearGradient(
                    listOf(Color(0xFF515A6C), dark, Color.Black)
                )
            )
            drawPath(fin, white, style = Stroke(4f, join = StrokeJoin.Round))
        }

        val body = Path().apply {
            moveTo(120f, 29f)
            cubicTo(91f, 45f, 86f, 77f, 91f, 109f)
            quadraticTo(94f, 135f, 105f, 153f)
            lineTo(135f, 153f)
            quadraticTo(146f, 135f, 149f, 109f)
            cubicTo(154f, 77f, 149f, 45f, 120f, 29f)
            close()
        }
        drawPath(
            path = body,
            brush = Brush.horizontalGradient(
                colors = listOf(
                    Color(0xFFFF9A54),
                    Color(0xFFFF4D13),
                    Color(0xFFE51400),
                    Color(0xFF9C0800)
                ),
                startX = 89f,
                endX = 151f
            )
        )
        val highlight = Path().apply {
            moveTo(112f, 54f)
            cubicTo(96f, 77f, 98f, 105f, 105f, 127f)
            cubicTo(103f, 95f, 112f, 75f, 124f, 58f)
            close()
        }
        drawPath(highlight, Color(0xFFFFD3B6).copy(alpha = 0.72f))

        val nose = Path().apply {
            moveTo(120f, 29f)
            cubicTo(106f, 36f, 96f, 50f, 93f, 66f)
            quadraticTo(120f, 59f, 147f, 66f)
            cubicTo(144f, 50f, 134f, 36f, 120f, 29f)
            close()
        }
        drawPath(
            nose,
            brush = Brush.horizontalGradient(
                colors = listOf(
                    Color(0xFF697180),
                    Color(0xFF202632),
                    Color(0xFF080B11)
                ),
                startX = 93f,
                endX = 147f
            )
        )
        val noseHighlight = Path().apply {
            moveTo(120f, 35f)
            quadraticTo(106f, 43f, 101f, 57f)
            lineTo(111f, 54f)
            quadraticTo(115f, 43f, 120f, 35f)
            close()
        }
        drawPath(noseHighlight, Color.White.copy(alpha = 0.55f))
        drawPath(body, white, style = Stroke(4.5f, join = StrokeJoin.Round))
        drawPath(nose, white, style = Stroke(3f, join = StrokeJoin.Round))
        drawCircle(
            color = Color(0xFFB21A08),
            radius = 16f,
            center = Offset(121f, 91f)
        )
        drawCircle(color = white, radius = 13.5f, center = Offset(120f, 89f))

        val nozzle = Path().apply {
            moveTo(105f, 150f)
            lineTo(135f, 150f)
            lineTo(131f, 160f)
            lineTo(109f, 160f)
            close()
        }
        drawPath(nozzle, dark)
        drawPath(nozzle, white, style = Stroke(2f))

        val centerFin = Path().apply {
            moveTo(120f, 116f)
            quadraticTo(111f, 135f, 114f, 166f)
            lineTo(126f, 166f)
            quadraticTo(129f, 135f, 120f, 116f)
            close()
        }
        drawPath(
            centerFin,
            brush = Brush.horizontalGradient(
                listOf(Color(0xFF63748D), dark),
                startX = 113f,
                endX = 127f
            )
        )
        drawPath(centerFin, white, style = Stroke(2.5f, join = StrokeJoin.Round))
    }

    drawRocketStar(Offset(79f, 52f), 13f, starGlow)
    drawRocketStar(Offset(53f, 76f), 9f, starGlow)
    drawRocketStar(Offset(83f, 83f), 5f, starGlow)
}

private fun DrawScope.drawRocketStar(center: Offset, radius: Float, glow: Float) {
    drawCircle(
        brush = Brush.radialGradient(
            colors = listOf(
                Color(0xFFFFD900).copy(alpha = glow * 0.35f),
                Color.Transparent
            ),
            center = center,
            radius = radius * 1.8f
        ),
        radius = radius * 1.8f,
        center = center
    )
    val star = Path().apply {
        moveTo(center.x, center.y - radius)
        quadraticTo(
            center.x + radius * 0.15f,
            center.y - radius * 0.15f,
            center.x + radius,
            center.y
        )
        quadraticTo(
            center.x + radius * 0.15f,
            center.y + radius * 0.15f,
            center.x,
            center.y + radius
        )
        quadraticTo(
            center.x - radius * 0.15f,
            center.y + radius * 0.15f,
            center.x - radius,
            center.y
        )
        quadraticTo(
            center.x - radius * 0.15f,
            center.y - radius * 0.15f,
            center.x,
            center.y - radius
        )
        close()
    }
    drawPath(
        star,
        brush = Brush.verticalGradient(
            colors = listOf(Color.White, Color(0xFFFFF176), Color(0xFFFFC400)),
            startY = center.y - radius,
            endY = center.y + radius
        )
    )
}
