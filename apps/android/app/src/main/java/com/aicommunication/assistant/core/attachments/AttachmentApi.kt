package com.aicommunication.assistant.core.attachments

import com.aicommunication.assistant.core.conversation.PendingAttachment
import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerApiRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult
import com.squareup.moshi.Json
import java.io.ByteArrayOutputStream
import java.util.UUID

/** One attachment as the server describes it (contracts CoreAttachment). */
data class CoreAttachmentDto(
    @Json(name = "attachmentId") val attachmentId: String? = null,
    @Json(name = "kind") val kind: String? = null,
    @Json(name = "contentType") val contentType: String? = null,
    @Json(name = "byteSize") val byteSize: Long? = null,
    @Json(name = "fileName") val fileName: String? = null,
    @Json(name = "requestId") val requestId: String? = null,
    @Json(name = "origin") val origin: String? = null,
    @Json(name = "producer") val producer: String? = null,
    @Json(name = "available") val available: Boolean? = null,
    @Json(name = "downloadUrl") val downloadUrl: String? = null,
    @Json(name = "downloadUrlExpiresAt") val downloadUrlExpiresAt: String? = null
)

/** A file ready to upload: bytes already prepared (photos shrunk, metadata stripped). */
data class PreparedUpload(
    val bytes: ByteArray,
    val fileName: String,
    val contentType: String
) {
    override fun equals(other: Any?): Boolean =
        other is PreparedUpload && bytes.contentEquals(other.bytes) &&
            fileName == other.fileName && contentType == other.contentType

    override fun hashCode(): Int = bytes.contentHashCode()
}

/** Reads a picked attachment and prepares it for upload. Null when it cannot be read. */
fun interface AttachmentPreparer {
    suspend fun prepare(attachment: PendingAttachment): PreparedUpload?
}

/** The attachment calls the conversation needs. */
interface AttachmentTransport {
    suspend fun upload(upload: PreparedUpload): OwnerApiResult<CoreAttachmentDto>

    /** Metadata plus a short-lived signed link while the attachment is available. */
    suspend fun detail(attachmentId: String): OwnerApiResult<CoreAttachmentDto>

    suspend fun delete(attachmentId: String): OwnerApiResult<CoreAttachmentDto>
}

class CoreAttachmentTransport(executor: OwnerApiExecutor) :
    OwnerApiRepository(executor), AttachmentTransport {

    override suspend fun upload(upload: PreparedUpload): OwnerApiResult<CoreAttachmentDto> {
        val boundary = "rocket-" + UUID.randomUUID().toString().replace("-", "")
        val body = multipartBody(boundary, upload)
        return executor.execute(
            OwnerApiRequest(
                method = OwnerApiRequest.Method.POST,
                path = "/api/v1/core/attachments",
                rawBody = body,
                rawContentType = "multipart/form-data; boundary=" + boundary
            ),
            CoreAttachmentDto::class.java
        )
    }

    override suspend fun detail(attachmentId: String): OwnerApiResult<CoreAttachmentDto> = get(
        "/api/v1/core/attachments/" + attachmentId.encodeAttachmentId(),
        CoreAttachmentDto::class.java
    )

    override suspend fun delete(attachmentId: String): OwnerApiResult<CoreAttachmentDto> = send(
        OwnerApiRequest.Method.DELETE,
        "/api/v1/core/attachments/" + attachmentId.encodeAttachmentId(),
        CoreAttachmentDto::class.java
    )

    companion object {
        const val MAX_UPLOAD_BYTES = 4 * 1024 * 1024

        fun multipartBody(boundary: String, upload: PreparedUpload): ByteArray {
            val safeName = upload.fileName
                .replace(Regex("[\"\\\r\n\"]"), "_")
                .ifBlank { "attachment" }
            val head = (
                "--" + boundary + "\r\n" +
                    "Content-Disposition: form-data; name=\"file\"; filename=\"" + safeName +
                    "\"\r\n" +
                    "Content-Type: " + upload.contentType + "\r\n\r\n"
                ).toByteArray(Charsets.UTF_8)
            val tail = ("\r\n--" + boundary + "--\r\n").toByteArray(Charsets.UTF_8)
            return ByteArrayOutputStream(head.size + upload.bytes.size + tail.size).apply {
                write(head)
                write(upload.bytes)
                write(tail)
            }.toByteArray()
        }
    }
}

private fun String.encodeAttachmentId(): String =
    if (matches(Regex("^att_[0-9a-f]{32}$"))) this else "invalid"
