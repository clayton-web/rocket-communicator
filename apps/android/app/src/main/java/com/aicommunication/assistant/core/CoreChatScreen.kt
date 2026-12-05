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
    var status by remember { mutableStateOf("") }
    var requestId by remember { mutableStateOf("") }
    var history by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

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
        AicaaFilledButton(
            onClick = {
                busy = true
                scope.launch {
                    val sent = repository.sendRun(
                        "android-run-${fixtureUrl.hashCode()}",
                        fixtureUrl
                    )
                    status = render(sent)
                    requestId = payloadId(sent)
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
                    history = render(repository.readState(requestId))
                    busy = false
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("core_history_button")
        ) {
            Text(stringResource(R.string.core_chat_history))
        }
        Text(text = status, modifier = Modifier.testTag("core_status"), color = AicaaColors.ink)
        Text(text = history, modifier = Modifier.testTag("core_history"), color = AicaaColors.ink)
        AicaaTextButton(onClick = onBack, modifier = Modifier.testTag("core_back_button")) {
            Text(stringResource(R.string.core_chat_back))
        }
    }
}

private fun render(result: OwnerApiResult<CoreTurnPayload>): String = when (result) {
    is OwnerApiResult.Success ->
        listOfNotNull(
            result.value.status?.let { "status $it" },
            result.value.outcomeKind?.let { "outcome $it" },
            result.value.verificationReference?.let { "verification $it" }
        ).joinToString(". ").ifBlank { "recorded" }
    is OwnerApiResult.HttpError -> result.message
    OwnerApiResult.Unauthorized -> "unauthorized"
    OwnerApiResult.NotConfigured -> "not configured"
    OwnerApiResult.Connectivity -> "offline"
    is OwnerApiResult.Unexpected -> result.message
}

private fun payloadId(result: OwnerApiResult<CoreTurnPayload>): String =
    (result as? OwnerApiResult.Success)?.value?.requestId.orEmpty()
