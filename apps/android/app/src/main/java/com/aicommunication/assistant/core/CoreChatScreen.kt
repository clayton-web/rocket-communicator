package com.aicommunication.assistant.core

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import kotlinx.coroutines.launch

@Composable
fun CoreChatScreen(
    repository: CoreOwnerRepository,
    onBack: () -> Unit,
    modifier: Modifier = Modifier
) {
    val scope = rememberCoroutineScope()
    var fixtureUrl by remember { mutableStateOf("http://127.0.0.1:9/synthetic") }
    var objective by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var requestId by remember { mutableStateOf("") }
    var approvalId by remember { mutableStateOf("") }
    var actionHash by remember { mutableStateOf("") }
    var history by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun apply(result: OwnerApiResult<CoreTurnPayload>) {
        val payload = (result as? OwnerApiResult.Success)?.value
        approvalId = payload?.pendingApproval?.approvalId.orEmpty()
        actionHash = payload?.pendingApproval?.actionHash.orEmpty()
        if (payload?.requestId != null) requestId = payload.requestId
        status = render(result)
    }
    val waiting = approvalId.isNotEmpty() && status.contains("Waiting")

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
            onValueChange = { objective = it },
            modifier = Modifier.fillMaxWidth().testTag("core_objective"),
            label = { Text(stringResource(R.string.core_objective_label)) }
        )
        AicaaFilledButton(
            onClick = {
                busy = true
                scope.launch {
                    val sent = repository.sendObjective(
                        "android-objective-${objective.hashCode()}",
                        fixtureUrl,
                        "synthetic-ai-browse",
                        objective.ifBlank { null }
                    )
                    apply(sent)
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_objective_button")
        ) {
            Text(stringResource(R.string.core_objective_send))
        }
        AicaaFilledButton(
            onClick = {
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
        AicaaTextButton(
            onClick = {
                busy = true
                scope.launch {
                    status = render(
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
                busy = true
                scope.launch {
                    val state = repository.readState(requestId)
                    history = render(state)
                    apply(state)
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_history_button")
        ) {
            Text(stringResource(R.string.core_chat_history))
        }
        if (waiting && approvalId.isNotEmpty()) {
            Text(
                text = stringResource(R.string.core_waiting_approval),
                modifier = Modifier.testTag("core_approval_card"),
                color = AicaaColors.ink
            )
            AicaaFilledButton(
                onClick = {
                    busy = true
                    scope.launch {
                        apply(repository.confirm(approvalId, actionHash))
                        busy = false
                    }
                },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("core_confirm_button")
            ) {
                Text(stringResource(R.string.core_confirm))
            }
            AicaaTextButton(
                onClick = {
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
        Text(text = status, modifier = Modifier.testTag("core_status"), color = AicaaColors.ink)
        Text(text = history, modifier = Modifier.testTag("core_history"), color = AicaaColors.ink)
        AicaaTextButton(onClick = onBack, modifier = Modifier.testTag("core_back_button")) {
            Text(stringResource(R.string.core_chat_back))
        }
    }
}

private fun render(result: OwnerApiResult<CoreTurnPayload>): String = when (result) {
    is OwnerApiResult.Success -> {
        val waiting = result.value.status == "awaiting_approval"
        val uncertain =
            result.value.status == "outcome_uncertain" || result.value.status == "cancelled"
        listOfNotNull(
            if (waiting) "Waiting for approval" else result.value.status?.let { "status $it" },
            result.value.outcomeKind?.let { "outcome $it" },
            result.value.verificationReference?.let { "verification $it" },
            if (uncertain) "External action unknown" else null,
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
