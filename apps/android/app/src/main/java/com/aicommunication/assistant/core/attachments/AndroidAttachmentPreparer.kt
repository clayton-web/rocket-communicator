package com.aicommunication.assistant.core.attachments

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.net.Uri
import com.aicommunication.assistant.core.conversation.PendingAttachment
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Reads a picked photo or document through the content resolver.
 *
 * Photos are re-encoded as JPEG with the long edge at most [PHOTO_LONG_EDGE] px, which keeps
 * them under the 4 MB upload limit and drops EXIF metadata (including location). Documents
 * (PDF) are sent as they are. Returns null when the file cannot be read or is too large.
 */
class AndroidAttachmentPreparer(context: Context) : AttachmentPreparer {
    private val resolver = context.applicationContext.contentResolver

    override suspend fun prepare(attachment: PendingAttachment): PreparedUpload? =
        withContext(Dispatchers.IO) {
            val uri = runCatching { Uri.parse(attachment.uri) }.getOrNull()
                ?: return@withContext null
            val raw = runCatching {
                resolver.openInputStream(uri)?.use { input ->
                    val out = ByteArrayOutputStream()
                    val buffer = ByteArray(64 * 1024)
                    var total = 0
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > MAX_READ_BYTES) return@use null
                        out.write(buffer, 0, read)
                    }
                    out.toByteArray()
                }
            }.getOrNull() ?: return@withContext null

            if (attachment.isImage) {
                val jpeg = shrinkPhoto(raw) ?: return@withContext null
                PreparedUpload(jpeg, jpegName(attachment.displayName), "image/jpeg")
            } else {
                if (raw.size > CoreAttachmentTransport.MAX_UPLOAD_BYTES) {
                    return@withContext null
                }
                PreparedUpload(
                    raw,
                    attachment.displayName.ifBlank { "document.pdf" },
                    "application/pdf"
                )
            }
        }

    private fun shrinkPhoto(raw: ByteArray): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PHOTO_LONG_EDGE) {
            sample *= 2
        }
        val decoded = BitmapFactory.decodeByteArray(
            raw,
            0,
            raw.size,
            BitmapFactory.Options().apply { inSampleSize = sample }
        ) ?: return null
        // Re-encoding drops EXIF, including the orientation tag, so apply it to the pixels first;
        // otherwise portrait phone photos are stored sideways.
        val upright = applyOrientation(decoded, raw)
        val longEdge = maxOf(upright.width, upright.height)
        val bitmap = if (longEdge > PHOTO_LONG_EDGE) {
            val scale = PHOTO_LONG_EDGE.toFloat() / longEdge
            Bitmap.createScaledBitmap(
                upright,
                (upright.width * scale).toInt().coerceAtLeast(1),
                (upright.height * scale).toInt().coerceAtLeast(1),
                true
            )
        } else {
            upright
        }
        for (quality in intArrayOf(90, 80, 70)) {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
            if (out.size() <= CoreAttachmentTransport.MAX_UPLOAD_BYTES) return out.toByteArray()
        }
        return null
    }

    private fun applyOrientation(bitmap: Bitmap, raw: ByteArray): Bitmap {
        val orientation = runCatching {
            ExifInterface(ByteArrayInputStream(raw)).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        if (orientation !in ORIENTATIONS_TO_FIX) return bitmap
        // Pixel copy rather than a Matrix transform: same result, and it behaves the same under
        // Robolectric's graphics shadows, which return blank bitmaps from Matrix transforms.
        val w = bitmap.width
        val h = bitmap.height
        val src = IntArray(w * h)
        bitmap.getPixels(src, 0, w, 0, 0, w, h)
        val swap = orientation == ExifInterface.ORIENTATION_ROTATE_90 ||
            orientation == ExifInterface.ORIENTATION_ROTATE_270 ||
            orientation == ExifInterface.ORIENTATION_TRANSPOSE ||
            orientation == ExifInterface.ORIENTATION_TRANSVERSE
        val ow = if (swap) h else w
        val oh = if (swap) w else h
        val dst = IntArray(ow * oh)
        for (y in 0 until h) {
            for (x in 0 until w) {
                val (nx, ny) = when (orientation) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> (h - 1 - y) to x
                    ExifInterface.ORIENTATION_ROTATE_180 -> (w - 1 - x) to (h - 1 - y)
                    ExifInterface.ORIENTATION_ROTATE_270 -> y to (w - 1 - x)
                    ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> (w - 1 - x) to y
                    ExifInterface.ORIENTATION_FLIP_VERTICAL -> x to (h - 1 - y)
                    ExifInterface.ORIENTATION_TRANSPOSE -> y to x
                    else -> (h - 1 - y) to (w - 1 - x) // TRANSVERSE
                }
                dst[ny * ow + nx] = src[y * w + x]
            }
        }
        return runCatching {
            Bitmap.createBitmap(dst, ow, oh, Bitmap.Config.ARGB_8888)
        }.getOrDefault(bitmap)
    }

    private fun jpegName(name: String): String {
        val base = name.substringBeforeLast('.', name).ifBlank { "photo" }
        return "$base.jpg"
    }

    companion object {
        const val PHOTO_LONG_EDGE = 3000
        private val ORIENTATIONS_TO_FIX = setOf(
            ExifInterface.ORIENTATION_ROTATE_90,
            ExifInterface.ORIENTATION_ROTATE_180,
            ExifInterface.ORIENTATION_ROTATE_270,
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL,
            ExifInterface.ORIENTATION_FLIP_VERTICAL,
            ExifInterface.ORIENTATION_TRANSPOSE,
            ExifInterface.ORIENTATION_TRANSVERSE
        )
        private const val MAX_READ_BYTES = 40 * 1024 * 1024
    }
}
