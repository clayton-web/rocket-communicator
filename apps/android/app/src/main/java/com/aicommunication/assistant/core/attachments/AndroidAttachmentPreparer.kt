package com.aicommunication.assistant.core.attachments

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import com.aicommunication.assistant.core.conversation.PendingAttachment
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
        val longEdge = maxOf(decoded.width, decoded.height)
        val bitmap = if (longEdge > PHOTO_LONG_EDGE) {
            val scale = PHOTO_LONG_EDGE.toFloat() / longEdge
            Bitmap.createScaledBitmap(
                decoded,
                (decoded.width * scale).toInt().coerceAtLeast(1),
                (decoded.height * scale).toInt().coerceAtLeast(1),
                true
            )
        } else {
            decoded
        }
        for (quality in intArrayOf(90, 80, 70)) {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
            if (out.size() <= CoreAttachmentTransport.MAX_UPLOAD_BYTES) return out.toByteArray()
        }
        return null
    }

    private fun jpegName(name: String): String {
        val base = name.substringBeforeLast('.', name).ifBlank { "photo" }
        return "$base.jpg"
    }

    companion object {
        const val PHOTO_LONG_EDGE = 3000
        private const val MAX_READ_BYTES = 40 * 1024 * 1024
    }
}
