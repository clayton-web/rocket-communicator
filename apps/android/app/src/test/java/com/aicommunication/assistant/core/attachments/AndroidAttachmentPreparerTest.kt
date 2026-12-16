package com.aicommunication.assistant.core.attachments

import android.app.Application
import android.content.Context
import android.graphics.BitmapFactory
import androidx.test.core.app.ApplicationProvider
import com.aicommunication.assistant.core.conversation.PendingAttachment
import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Local synthetic check of the phone-side preparation: resize, JPEG re-encode, EXIF/GPS strip,
 * PDF pass-through and size limits. Runs only when ATT_FIXTURES_DIR names a directory of
 * synthetic fixtures, so ordinary CI runs skip it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class AndroidAttachmentPreparerTest {
    private val fixtures: File? = System.getenv("ATT_FIXTURES_DIR")?.let(::File)?.takeIf {
        it.isDirectory
    }
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun copy(name: String): File {
        val dir = File(context.cacheDir, "att-fixtures").apply { mkdirs() }
        return File(dir, name).also { fixtures!!.resolve(name).copyTo(it, overwrite = true) }
    }

    private fun picked(file: File, image: Boolean) = PendingAttachment(
        uri = "file://" + file.absolutePath,
        displayName = file.name,
        mimeType = if (image) "image/jpeg" else "application/pdf",
        isImage = image
    )

    @Test
    fun phonePhotoIsResizedReencodedAndStrippedOfExifAndGps() = runTest {
        assumeTrue(fixtures != null)
        val source = copy("phone-4000x3000-orient6-gps.jpg")
        assertTrue(source.length() > 4L * 1024 * 1024)
        val prepared = AndroidAttachmentPreparer(context).prepare(picked(source, true))
        assertNotNull(prepared)
        prepared!!
        assertEquals("image/jpeg", prepared.contentType)
        assertTrue(prepared.bytes.size <= CoreAttachmentTransport.MAX_UPLOAD_BYTES)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(prepared.bytes, 0, prepared.bytes.size, bounds)
        assertTrue(
            maxOf(bounds.outWidth, bounds.outHeight) <= AndroidAttachmentPreparer.PHOTO_LONG_EDGE
        )
        // Source is stored landscape with orientation 6; the upload must be upright (portrait).
        assertEquals(2250, bounds.outWidth)
        assertEquals(3000, bounds.outHeight)
        val text = String(prepared.bytes, Charsets.ISO_8859_1)
        assertTrue("EXIF marker present", !text.contains("Exif\u0000\u0000"))
        assertTrue("camera make present", !text.contains("SyntheticPhone"))
        File(fixtures, "out").mkdirs()
        File(fixtures, "out/phone-prepared.jpg").writeBytes(prepared.bytes)
        println(
            "PREPARED photo in=" + source.length() + " out=" + prepared.bytes.size +
                " dims=" + bounds.outWidth + "x" + bounds.outHeight
        )
    }

    @Test
    fun smallPngBecomesJpegAndPdfPassesThrough() = runTest {
        assumeTrue(fixtures != null)
        val png = AndroidAttachmentPreparer(context).prepare(picked(copy("small.png"), true))
        assertNotNull(png)
        assertEquals("image/jpeg", png!!.contentType)
        assertEquals("small.jpg", png.fileName)
        val pdf = copy("synthetic-note.pdf")
        val out = AndroidAttachmentPreparer(context).prepare(picked(pdf, false))
        assertNotNull(out)
        assertEquals("application/pdf", out!!.contentType)
        assertTrue(out.bytes.contentEquals(pdf.readBytes()))
        File(fixtures, "out").mkdirs()
        File(fixtures, "out/small-prepared.jpg").writeBytes(png.bytes)
    }

    @Test
    fun oversizedPdfIsRefusedOnThePhone() = runTest {
        assumeTrue(fixtures != null)
        val dir = File(context.cacheDir, "att-fixtures").apply { mkdirs() }
        val big = File(dir, "big.pdf").apply {
            writeBytes(
                byteArrayOf(0x25, 0x50, 0x44, 0x46) +
                    ByteArray(CoreAttachmentTransport.MAX_UPLOAD_BYTES)
            )
        }
        assertNull(AndroidAttachmentPreparer(context).prepare(picked(big, false)))
    }
}
