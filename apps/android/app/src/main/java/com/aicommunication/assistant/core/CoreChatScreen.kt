package com.aicommunication.assistant.core

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.owner.OwnerApprovalScreen
import com.aicommunication.assistant.owner.OwnerPayloadSigner
import com.aicommunication.assistant.owner.S2OwnerMessage
import com.aicommunication.assistant.owner.actionPresentation
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import kotlinx.coroutines.launch

@Composable
fun CoreChatScreen(
    repository: CoreOwnerRepository,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    signer: OwnerPayloadSigner? = null
) {
    val scope = rememberCoroutineScope()
    var fixtureUrl by remember { mutableStateOf("http://127.0.0.1:9/synthetic") }
    var objective by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var requestId by remember { mutableStateOf("") }
    var approvalId by remember { mutableStateOf("") }
    var actionHash by remember { mutableStateOf("") }
    var s2Action by remember { mutableStateOf<S2PendingAction?>(null) }
    var history by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var waiting by remember { mutableStateOf(false) }
    var attemptKey by remember { mutableStateOf<String?>(null) }
    var attemptObjective by remember { mutableStateOf<String?>(null) }
    var followId by remember { mutableStateOf<String?>(null) }
    var followToken by remember { mutableStateOf(0) }
    var following by remember { mutableStateOf(false) }
    var followTimedOut by remember { mutableStateOf(false) }
    fun apply(result: OwnerApiResult<CoreTurnPayload>) {
        val payload = (result as? OwnerApiResult.Success)?.value
        approvalId = payload?.pendingApproval?.approvalId.orEmpty()
        actionHash = payload?.pendingApproval?.actionHash.orEmpty()
        s2Action = payload?.pendingApproval?.s2
        if (payload?.requestId != null) requestId = payload.requestId
        val presented = payload?.let { presentCoreVisibility(it) }
        waiting = presented?.showApprovalActions == true
        status = renderCoreResult(result)
    }

    // PR72 F1: a new action replaces the active follow, so a stale follow cannot overwrite it.
    fun supersedeFollow() {
        followId = null
        followToken += 1
    }

    // Follows the request after Run objective. Leaving the screen cancels this.
    LaunchedEffect(followToken) {
        val id = followId ?: return@LaunchedEffect
        following = true
        followTimedOut = false
        try {
            val end = CoreTurnPolling.follow(
                read = { repository.readState(id) },
                onUpdate = { update ->
                    if (!followUpdateApplies(id, followId)) return@follow
                    if (update is OwnerApiResult.Success) {
                        apply(update)
                    } else {
                        status = renderCoreResult(update)
                    }
                }
            )
            followTimedOut = end == CoreTurnPolling.End.TimedOut
            // Settled, not replaced (that cancels before here): same text is a new question.
            attemptKey = null
            attemptObjective = null
        } finally {
            following = false
        }
    }

    Column(
        modifier = modifier.fillMaxSize().padding(24.dp).testTag("core_chat"),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(text = stringResource(R.string.core_chat_title), color = AicaaColors.ink)
        Text(text = stringResource(R.string.core_chat_body), color = AicaaColors.muted)
        OutlinedTextField(
            value = fixtureUrl,
            onValueChange = { fixtureUrl = it },
            modifier = Modifier.fillMaxWidth().testTag("core_fixture_url"),
            label = { Text(stringResource(R.string.core_chat_url_label)) }
        )
        OutlinedTextField(
            value = objective,
            onValueChange = {
                objective = it
                val held = heldObjectiveAttempt(attemptKey, attemptObjective, it)
                attemptKey = held.first
                attemptObjective = held.second
            },
            modifier = Modifier.fillMaxWidth().testTag("core_objective"),
            label = { Text(stringResource(R.string.core_objective_label)) }
        )
        AicaaFilledButton(
            onClick = {
                val text = objective
                val key = step6ObjectiveAttemptKey(
                    attemptKey,
                    attemptObjective,
                    text,
                    "android-objective-${System.nanoTime()}"
                )
                attemptKey = key
                attemptObjective = text
                supersedeFollow()
                busy = true
                scope.launch {
                    val sent = repository.sendObjective(
                        key,
                        fixtureUrl,
                        "step6.readonly",
                        text.ifBlank { null },
                        requestId.ifBlank { null }
                    )
                    apply(sent)
                    val started = (sent as? OwnerApiResult.Success)?.value
                    if (started?.requestId != null && !CoreTurnPolling.shouldStop(started.status)) {
                        // The key stays held while following, so a repeat tap maps to this request.
                        followId = started.requestId
                        followToken += 1
                    } else if (started != null) {
                        attemptKey = null
                        attemptObjective = null
                    }
                    busy = false
                }
            },
            enabled = objectiveSubmitEnabled(busy, following, objective),
            modifier = Modifier.fillMaxWidth().testTag("core_objective_button")
        ) {
            Text(stringResource(R.string.core_objective_send))
        }
        AicaaFilledButton(
            onClick = {
                supersedeFollow()
                busy = true
                scope.launch {
                    val sent = repository.sendRun(
                        "android-run-${fixtureUrl.hashCode()}",
                        fixtureUrl
                    )
                    apply(sent)
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_send_button")
        ) {
            Text(stringResource(R.string.core_chat_send))
        }
        if (requestId.isNotEmpty()) {
            AicaaTextButton(
                onClick = {
                    supersedeFollow()
                    busy = true
                    scope.launch {
                        apply(repository.sendCancel("android-cancel-$requestId", requestId))
                        busy = false
                    }
                },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("core_cancel_button")
            ) {
                Text(stringResource(R.string.core_chat_cancel))
            }
        }
        AicaaTextButton(
            onClick = {
                supersedeFollow()
                busy = true
                scope.launch {
                    status = renderCoreResult(
                        repository.sendReport(
                            "android-report",
                            "2026-12-01T00:00:00.000Z",
                            "2026-12-05T00:00:00.000Z"
                        )
                    )
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_report_button")
        ) {
            Text(stringResource(R.string.core_chat_report))
        }
        AicaaTextButton(
            onClick = {
                supersedeFollow()
                busy = true
                scope.launch {
                    val state = repository.readState(requestId)
                    history = renderCoreResult(state)
                    apply(state)
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_history_button")
        ) {
            Text(stringResource(R.string.core_chat_history))
        }
        val bound = boundActionOf(s2Action)
        val presentation = bound?.let { actionPresentation(it) }
        if (waiting && approvalId.isNotEmpty() && bound != null && presentation != null) {
            OwnerApprovalScreen(
                presentation = presentation,
                confirmEnabled = !busy && signer != null,
                onConfirm = {
                    val payloadSigner = signer ?: return@OwnerApprovalScreen
                    supersedeFollow()
                    busy = true
                    val payload = S2OwnerMessage.canonical(
                        bound.actionId,
                        bound.digest,
                        bound.expiresAtEpochMs,
                        bound.cost,
                        bound.nonce
                    )
                    payloadSigner.sign(
                        payload.toByteArray(Charsets.UTF_8),
                        onSigned = { signature ->
                            scope.launch {
                                apply(
                                    repository.confirmSigned(
                                        approvalId,
                                        actionHash,
                                        bound,
                                        payload,
                                        signature
                                    )
                                )
                                busy = false
                            }
                        },
                        onError = { message ->
                            status = message
                            busy = false
                        }
                    )
                },
                onReject = {
                    supersedeFollow()
                    busy = true
                    scope.launch {
                        apply(repository.reject(approvalId, actionHash))
                        busy = false
                    }
                }
            )
        } else if (waiting && approvalId.isNotEmpty() && s2Action != null) {
            Text(
                text = stringResource(R.string.owner_approval_hidden),
                modifier = Modifier.testTag("owner_approval_hidden"),
                color = AicaaColors.ink
            )
        } else if (waiting && approvalId.isNotEmpty()) {
            Text(
                text = stringResource(R.string.core_confirm_unavailable),
                modifier = Modifier.testTag("core_confirm_unavailable"),
                color = AicaaColors.ink
            )
            AicaaTextButton(
                onClick = {
                    supersedeFollow()
                    busy = true
                    scope.launch {
                        apply(repository.reject(approvalId, actionHash))
                        busy = false
                    }
                },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("core_reject_button")
            ) {
                Text(stringResource(R.string.core_reject))
            }
        }
        if (following) {
            Text(
                text = stringResource(R.string.core_following),
                modifier = Modifier.testTag("core_following"),
                color = AicaaColors.muted
            )
        } else if (followTimedOut) {
            Text(
                text = stringResource(R.string.core_follow_timed_out),
                modifier = Modifier.testTag("core_follow_timed_out"),
                color = AicaaColors.muted
            )
        }
        Text(text = status, modifier = Modifier.testTag("core_status"), color = AicaaColors.ink)
        Text(text = history, modifier = Modifier.testTag("core_history"), color = AicaaColors.ink)
        AicaaTextButton(onClick = onBack, modifier = Modifier.testTag("core_back_button")) {
            Text(stringResource(R.string.core_chat_back))
        }
    }
}

/**
 * A new tap gets a new idempotency key. A retry of that same tap, with the same
 * text, reuses the key. A different question does not.
 */
internal fun step6ObjectiveAttemptKey(
    heldKey: String?,
    heldObjective: String?,
    objective: String,
    freshKey: String
): String {
    if (heldKey != null && heldObjective == objective) return heldKey
    return freshKey
}

/**
 * TEMPORARY UX CORRECTION (Director ruling Dec 13, 2026, pt246u), not an architectural limit:
 * Run objective is disabled while a question is being sent or followed, so repeated taps cannot
 * create duplicate requests. The server accepts concurrent requests and keeps idempotency per
 * key. To re-enable concurrent interaction later, drop the [following] term here; nothing else
 * depends on it.
 */
internal fun objectiveSubmitEnabled(
    busy: Boolean,
    following: Boolean,
    objective: String
): Boolean = !busy && !following && objective.isNotBlank()

/** Editing the text releases the held key; the same text keeps it (PR72 F2, defect 3). */
internal fun heldObjectiveAttempt(
    heldKey: String?,
    heldObjective: String?,
    objective: String
): Pair<String?, String?> =
    if (heldKey != null && heldObjective == objective) heldKey to heldObjective else null to null

/** A follow only applies updates while it is still the active follow (PR72 F1). */
internal fun followUpdateApplies(followedId: String, activeFollowId: String?): Boolean =
    followedId == activeFollowId

internal fun renderCoreResult(result: OwnerApiResult<CoreTurnPayload>): String = when (result) {
    is OwnerApiResult.Success -> {
        val presented = presentCoreVisibility(result.value)
        listOfNotNull(
            presented.statusLine.ifBlank { null },
            presented.detail,
            result.value.outcomeKind?.let { "outcome $it" },
            result.value.errorClass
                ?.takeIf { it != result.value.outcomeKind }
                ?.let { "error $it" },
            result.value.answer,
            result.value.verificationReference?.let { "verification $it" },
            result.value.spend?.measurementClass?.let { measurement ->
                "spend $measurement"
            }
        ).joinToString(". ").ifBlank { "recorded" }
    }
    is OwnerApiResult.HttpError -> result.message
    OwnerApiResult.Unauthorized -> "unauthorized"
    OwnerApiResult.NotConfigured -> "not configured"
    OwnerApiResult.Connectivity -> "offline"
    is OwnerApiResult.Unexpected -> result.message
}
