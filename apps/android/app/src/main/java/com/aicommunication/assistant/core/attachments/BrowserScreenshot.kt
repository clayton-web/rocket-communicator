package com.aicommunication.assistant.core.attachments

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Only HTTPS signed links from attachment detail. Do not forward auth or follow redirects. */
internal suspend fun loadBrowserScreenshot(url: String): Bitmap? = withContext(Dispatchers.IO) {
    val maxBytes = 1_500_000
    try {
        val parsed = URL(url)
        if (parsed.protocol != "https") return@withContext null
        val connection = parsed.openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 10_000
            connection.readTimeout = 10_000
            if (connection.responseCode != 200 ||
                connection.contentLength > maxBytes
            ) {
                return@withContext null
            }
            val bytes = connection.inputStream.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val n = input.read(buffer)
                    if (n == -1) break
                    if (out.size() + n > maxBytes) return@withContext null
                    out.write(buffer, 0, n)
                }
                out.toByteArray()
            }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 ||
                bounds.outHeight <= 0 ||
                bounds.outMimeType != "image/jpeg"
            ) {
                return@withContext null
            }
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 2048) sample *= 2
            BitmapFactory.decodeByteArray(
                bytes,
                0,
                bytes.size,
                BitmapFactory.Options().apply { inSampleSize = sample }
            )
        } finally {
            connection.disconnect()
        }
    } catch (_: java.io.IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}
