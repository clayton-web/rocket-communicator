package com.aicommunication.assistant.owner

import java.net.URI
import java.security.MessageDigest

/**
 * Same action digest as `actionDigestFromHashes` in packages/s2-action/src/binding.ts.
 * The shared vector is POST https://10.88.1.1:8443/submit with the hashes in the tests.
 */
object S2ActionDigest {
    const val VERSION = "S2-ACTION-V2"
    const val TTL_MS = 120_000L

    fun hostFromUrl(url: String): String? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        val host = uri.host ?: return null
        if (host.isEmpty()) return null
        val defaultPort = when (uri.scheme) {
            "https" -> 443
            "http" -> 80
            else -> return null
        }
        return if (uri.port == -1 || uri.port == defaultPort) host else "$host:${uri.port}"
    }

    fun fromHashes(
        method: String,
        url: String,
        host: String,
        bodySha256: String,
        contentType: String,
        cookieSha256: String
    ): String = sha256Hex(
        listOf(
            VERSION,
            method,
            url,
            host,
            bodySha256,
            contentType.trim(),
            cookieSha256
        ).joinToString("\n")
    )

    fun sha256Hex(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    /** Content type only. The phone does not have the body, so it does not show a size. */
    fun bodyLabel(contentType: String): String = when {
        contentType.trim().startsWith("application/json") -> "json"
        contentType.trim().startsWith("application/x-www-form-urlencoded") -> "form"
        else -> contentType.trim()
    }
}
