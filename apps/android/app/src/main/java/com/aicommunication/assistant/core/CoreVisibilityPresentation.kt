package com.aicommunication.assistant.core

/**
 * Renders the server visibility value. It does not infer lifecycle from status.
 */
fun presentCoreVisibility(payload: CoreTurnPayload): PresentedCoreVisibility {
    val statusLine = payload.status?.let { "status $it" }.orEmpty()
    val visibility = payload.visibility
        ?: return PresentedCoreVisibility(statusLine, null, false)
    val detail = when {
        visibility.waitingForApproval -> "Waiting for approval"
        visibility.unresolved -> visibility.detail
        visibility.externalAction == "unknown" -> "External action unknown"
        visibility.externalAction == "none_recorded" -> "External action none recorded"
        else -> null
    }
    val showApproval =
        visibility.waitingForApproval && payload.pendingApproval?.approvalId != null
    return PresentedCoreVisibility(statusLine, detail, showApproval)
}
