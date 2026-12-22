package com.aicommunication.assistant.network

/**
 * Central request description for Owner APIs (A9.1). Path is relative to [ApiConfig] base
 * (e.g. `/api/v1/session`). No Task-specific fields.
 */
data class OwnerApiRequest(
    val method: Method,
    val path: String,
    val headers: Map<String, String> = emptyMap(),
    val jsonBody: String? = null,
    /** A non-JSON body (multipart upload). Used only when set; jsonBody is then ignored. */
    val rawBody: ByteArray? = null,
    val rawContentType: String? = null,
    val requiresAuthentication: Boolean = true,
    /** Optional read timeout for this call. Null keeps the shared client timeout. */
    val readTimeoutSeconds: Long? = null
) {
    enum class Method {
        GET,
        POST,
        PUT,
        PATCH,
        DELETE
    }
}
