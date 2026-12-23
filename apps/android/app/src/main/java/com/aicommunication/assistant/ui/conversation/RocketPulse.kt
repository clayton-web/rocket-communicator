package com.aicommunication.assistant.ui.conversation

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.core.voice.RocketPulseState
import kotlin.math.cos
import kotlin.math.sin

/** When false, Rocket Pulse draws a still frame so unit tests can reach idle. */
val LocalRocketPulseAnimate = staticCompositionLocalOf { true }

@Composable
fun RocketPulse(
    state: RocketPulseState,
    intensity: Float,
    contentDescription: String,
    modifier: Modifier = Modifier,
    size: Dp = 72.dp
) {
    val motion = rememberPulseMotion(state, intensity)
    Box(
        modifier = modifier
            .size(size)
            .testTag("rocket_pulse")
            .semantics { this.contentDescription = contentDescription }
    ) {
        Canvas(
            modifier = Modifier
                .size(size)
                .testTag("rocket_pulse_${state.name.lowercase()}")
        ) {
            drawPulse(state, intensity.coerceIn(0f, 1f), motion)
        }
    }
}

private data class PulseMotion(
    val orbit: Float,
    val pulse: Float,
    val bob: Float,
    val flame: Float
)

@Composable
private fun rememberPulseMotion(state: RocketPulseState, intensity: Float): PulseMotion {
    if (!LocalRocketPulseAnimate.current) {
        return PulseMotion(
            orbit = if (state == RocketPulseState.Processing) 48f else 0f,
            pulse = when (state) {
                RocketPulseState.Speaking -> 0.72f
                RocketPulseState.Listening -> 0.45f + intensity * 0.4f
                RocketPulseState.Initializing -> 0.35f
                RocketPulseState.Error -> 0.4f
                else -> 0.18f
            },
            bob = if (state == RocketPulseState.Processing ||
                state == RocketPulseState.Listening
            ) {
                0.35f
            } else {
                0f
            },
            flame = when (state) {
                RocketPulseState.Processing, RocketPulseState.Speaking -> 0.85f
                RocketPulseState.Listening -> 0.35f + intensity * 0.4f
                RocketPulseState.Initializing -> 0.25f
                else -> 0f
            }
        )
    }
    val transition = rememberInfiniteTransition(label = "rocket_pulse")
    val orbit by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = if (state == RocketPulseState.Processing) 1_600 else 8_000,
                easing = LinearEasing
            )
        ),
        label = "orbit"
    )
    val pulse by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when (state) {
                    RocketPulseState.Speaking -> 700
                    RocketPulseState.Listening -> 1_100
                    RocketPulseState.Initializing -> 1_400
                    RocketPulseState.Error -> 900
                    else -> 2_400
                },
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )
    val bob by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = if (state == RocketPulseState.Standby) 3_200 else 900,
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Reverse
        ),
        label = "bob"
    )
    val flame by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 280, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "flame"
    )
    return PulseMotion(orbit = orbit, pulse = pulse, bob = bob, flame = flame)
}

private fun DrawScope.drawPulse(state: RocketPulseState, intensity: Float, motion: PulseMotion) {
    val cx = size.width / 2f
    val cy = size.height / 2f
    val radius = size.minDimension / 2f
    val amber = state == RocketPulseState.Error
    val orbInner = if (amber) Color(0xFFB86A12) else Color(0xFF1B6CFF)
    val orbMid = if (amber) Color(0xFF6A3A08) else Color(0xFF0A2A6B)
    val orbOuter = if (amber) Color(0xFF3A2208) else Color(0xFF041433)
    val ring = if (amber) Color(0xFFFFC14D) else Color(0xFF6EC8FF)
    val glow = if (amber) Color(0x66FFB020) else Color(0x6638A0FF)

    drawCircle(
        brush = Brush.radialGradient(
            colors = listOf(orbInner, orbMid, orbOuter),
            center = Offset(cx, cy),
            radius = radius
        ),
        radius = radius * 0.96f,
        center = Offset(cx, cy)
    )

    val ringCount = 3
    for (index in 0 until ringCount) {
        val base = radius * (0.42f + index * 0.16f)
        val expand = when (state) {
            RocketPulseState.Listening -> intensity * radius * 0.10f
            RocketPulseState.Speaking -> motion.pulse * radius * 0.12f
            RocketPulseState.Initializing -> motion.pulse * radius * 0.05f
            RocketPulseState.Error -> motion.pulse * radius * 0.04f
            RocketPulseState.Processing -> motion.pulse * radius * 0.03f
            RocketPulseState.Standby -> motion.pulse * radius * 0.02f
        }
        val alpha = when (state) {
            RocketPulseState.Standby -> 0.28f + motion.pulse * 0.12f
            RocketPulseState.Listening -> 0.45f + intensity * 0.45f
            RocketPulseState.Speaking -> 0.40f + motion.pulse * 0.45f
            RocketPulseState.Error -> 0.55f + motion.pulse * 0.25f
            else -> 0.50f + motion.pulse * 0.25f
        }
        val stroke = Stroke(
            width = radius * 0.035f,
            cap = StrokeCap.Round
        )
        if (state == RocketPulseState.Processing) {
            rotate(motion.orbit + index * 28f, Offset(cx, cy)) {
                drawArc(
                    color = ring.copy(alpha = alpha),
                    startAngle = 18f,
                    sweepAngle = 250f,
                    useCenter = false,
                    topLeft = Offset(cx - base - expand, cy - base - expand),
                    size = Size((base + expand) * 2f, (base + expand) * 2f),
                    style = stroke
                )
            }
        } else {
            drawCircle(
                color = ring.copy(alpha = alpha),
                radius = base + expand,
                center = Offset(cx, cy),
                style = stroke
            )
        }
    }

    drawCircle(
        color = glow,
        radius = radius * (0.78f + motion.pulse * 0.08f),
        center = Offset(cx, cy),
        style = Stroke(width = radius * 0.08f)
    )

    val enginesOn = state == RocketPulseState.Processing ||
        state == RocketPulseState.Speaking ||
        (state == RocketPulseState.Listening && intensity > 0.12f) ||
        state == RocketPulseState.Initializing
    val bobPx = when (state) {
        RocketPulseState.Standby, RocketPulseState.Error -> 0f
        RocketPulseState.Initializing -> (motion.bob - 0.5f) * radius * 0.03f
        else -> (motion.bob - 0.5f) * radius * 0.07f
    }
    rotate(degrees = 42f, pivot = Offset(cx, cy + bobPx)) {
        drawRocket(
            center = Offset(cx, cy + bobPx),
            scale = radius / 52f,
            enginesOn = enginesOn,
            flame = if (enginesOn) motion.flame else 0f,
            dimmed = state == RocketPulseState.Standby || state == RocketPulseState.Error
        )
    }
}

private fun DrawScope.drawRocket(
    center: Offset,
    scale: Float,
    enginesOn: Boolean,
    flame: Float,
    dimmed: Boolean
) {
    val body = Path().apply {
        moveTo(center.x, center.y - 28f * scale)
        cubicTo(
            center.x + 11f * scale,
            center.y - 18f * scale,
            center.x + 12f * scale,
            center.y + 6f * scale,
            center.x + 8f * scale,
            center.y + 16f * scale
        )
        lineTo(center.x - 8f * scale, center.y + 16f * scale)
        cubicTo(
            center.x - 12f * scale,
            center.y + 6f * scale,
            center.x - 11f * scale,
            center.y - 18f * scale,
            center.x,
            center.y - 28f * scale
        )
        close()
    }
    val nose = Path().apply {
        moveTo(center.x, center.y - 28f * scale)
        cubicTo(
            center.x + 8f * scale,
            center.y - 20f * scale,
            center.x + 8.5f * scale,
            center.y - 12f * scale,
            center.x + 7f * scale,
            center.y - 8f * scale
        )
        lineTo(center.x - 7f * scale, center.y - 8f * scale)
        cubicTo(
            center.x - 8.5f * scale,
            center.y - 12f * scale,
            center.x - 8f * scale,
            center.y - 20f * scale,
            center.x,
            center.y - 28f * scale
        )
        close()
    }
    val leftFin = Path().apply {
        moveTo(center.x - 7f * scale, center.y + 1f * scale)
        lineTo(center.x - 20f * scale, center.y + 18f * scale)
        lineTo(center.x - 6f * scale, center.y + 14f * scale)
        close()
    }
    val rightFin = Path().apply {
        moveTo(center.x + 7f * scale, center.y + 1f * scale)
        lineTo(center.x + 20f * scale, center.y + 18f * scale)
        lineTo(center.x + 6f * scale, center.y + 14f * scale)
        close()
    }
    if (enginesOn && flame > 0f) {
        val flamePath = Path().apply {
            moveTo(center.x - 5f * scale, center.y + 16f * scale)
            quadraticTo(
                center.x,
                center.y + (22f + 14f * flame) * scale,
                center.x + 5f * scale,
                center.y + 16f * scale
            )
            quadraticTo(
                center.x,
                center.y + (20f + 6f * flame) * scale,
                center.x - 5f * scale,
                center.y + 16f * scale
            )
            close()
        }
        drawPath(
            flamePath,
            brush = Brush.verticalGradient(
                colors = listOf(Color(0xFFFFF176), Color(0xFFFF9800), Color(0x00FF6D00)),
                startY = center.y + 16f * scale,
                endY = center.y + (28f + 12f * flame) * scale
            )
        )
    }
    drawPath(leftFin, Color(0xFF1A1A1A))
    drawPath(rightFin, Color(0xFF1A1A1A))
    drawPath(
        body,
        brush = Brush.verticalGradient(
            colors = listOf(
                if (dimmed) Color(0xFFE24A32) else Color(0xFFFF5A3A),
                Color(0xFFE10613),
                Color(0xFFB10E16)
            ),
            startY = center.y - 20f * scale,
            endY = center.y + 16f * scale
        )
    )
    drawPath(nose, Color(0xFF161616))
    drawPath(
        body,
        color = Color.White,
        style = Stroke(width = 2.6f * scale)
    )
    drawCircle(
        color = Color.White,
        radius = 4.4f * scale,
        center = Offset(center.x, center.y - 4f * scale)
    )
    drawCircle(
        color = Color(0xFFD32F2F),
        radius = 4.4f * scale,
        center = Offset(center.x, center.y - 4f * scale),
        style = Stroke(width = 1.1f * scale)
    )
    // Small sparkle near the nose, matching the approved artwork.
    val sparkle = Offset(center.x - 16f * scale, center.y - 18f * scale)
    drawSpark(sparkle, 3.2f * scale, Color(0xFFFFE082))
}

private fun DrawScope.drawSpark(center: Offset, radius: Float, color: Color) {
    val path = Path()
    for (i in 0 until 8) {
        val angle = Math.toRadians((i * 45).toDouble())
        val r = if (i % 2 == 0) radius else radius * 0.38f
        val point = Offset(
            center.x + (cos(angle) * r).toFloat(),
            center.y + (sin(angle) * r).toFloat()
        )
        if (i == 0) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y)
    }
    path.close()
    drawPath(path, color)
}
