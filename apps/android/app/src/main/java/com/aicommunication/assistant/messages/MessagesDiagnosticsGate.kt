package com.aicommunication.assistant.messages

import java.net.URI
import java.net.URISyntaxException

/**
 * Development-only gate for Messages notification diagnostics.
 *
 * Debug builds may record. Signed isolated-dev APKs may record only when the
 * compiled API host is the isolated Messages Intelligence test deployment.
 * Production hosts stay off.
 */
object MessagesDiagnosticsGate {
    const val ISOLATED_DEV_API_HOST = "rocket-communicator-dev.vercel.app"

    fun enabled(debugBuild: Boolean, apiBaseUrl: String): Boolean {
        if (debugBuild) return true
        return apiHost(apiBaseUrl) == ISOLATED_DEV_API_HOST
    }

    internal fun apiHost(apiBaseUrl: String): String? = try {
        URI(apiBaseUrl.trim()).host?.lowercase()?.takeIf { it.isNotBlank() }
    } catch (_: URISyntaxException) {
        null
    }
}
