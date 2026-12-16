package com.aicommunication.assistant.ui.conversation

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.core.conversation.RecentRequest
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Activity: recent Core requests and the existing tools (Tasks, Gmail, Messages, owner key,
 * sign out), one tap from the conversation. Organization history carries no message text.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActivityScreen(
    recent: List<RecentRequest>,
    onBack: () -> Unit,
    onOpenRequest: (String) -> Unit,
    onNewConversation: () -> Unit,
    onOpenTools: () -> Unit,
    onOpenDiagnostics: () -> Unit,
    modifier: Modifier = Modifier,
    zone: ZoneId = ZoneId.systemDefault()
) {
    Scaffold(
        modifier = modifier.fillMaxSize().testTag("activity_screen"),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.conversation_activity)) },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.testTag("activity_back")) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = stringResource(R.string.core_chat_back)
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(vertical = 8.dp)
        ) {
            item {
                Column(
                    modifier = Modifier.padding(horizontal = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(0.dp)
                ) {
                    AicaaTextButton(
                        onClick = onNewConversation,
                        modifier = Modifier.testTag("activity_new_conversation")
                    ) { Text(stringResource(R.string.conversation_new)) }
                    AicaaTextButton(
                        onClick = onOpenTools,
                        modifier = Modifier.testTag("activity_tools")
                    ) { Text(stringResource(R.string.activity_tools)) }
                    AicaaTextButton(
                        onClick = onOpenDiagnostics,
                        modifier = Modifier.testTag("activity_diagnostics")
                    ) { Text(stringResource(R.string.activity_diagnostics)) }
                }
                HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                Text(
                    text = stringResource(R.string.activity_recent),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
                )
            }
            if (recent.isEmpty()) {
                item {
                    Text(
                        text = stringResource(R.string.activity_empty),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp).testTag("activity_empty")
                    )
                }
            }
            items(recent, key = { it.requestId }) { item ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenRequest(item.requestId) }
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .testTag("activity_item"),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = workflowLabel(item.workflowId),
                            style = MaterialTheme.typography.bodyLarge
                        )
                        Text(
                            text = formatCreatedAt(item.createdAt, zone),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Text(
                        text = statusLabel(item.status),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }
}

@Composable
private fun workflowLabel(workflowId: String): String = when {
    workflowId == "step6.readonly" -> stringResource(R.string.activity_kind_conversation)
    workflowId.contains("cancel") -> stringResource(R.string.activity_kind_cancel)
    workflowId.contains("report") -> stringResource(R.string.activity_kind_report)
    workflowId.startsWith("synthetic") -> stringResource(R.string.activity_kind_diagnostic)
    else -> workflowId
}

@Composable
private fun statusLabel(status: String): String = when (status) {
    "pending" -> stringResource(R.string.activity_status_queued)
    "running" -> stringResource(R.string.activity_status_running)
    "awaiting_approval" -> stringResource(R.string.activity_status_approval)
    "completed" -> stringResource(R.string.activity_status_done)
    "failed" -> stringResource(R.string.activity_status_failed)
    "cancelled" -> stringResource(R.string.activity_status_cancelled)
    "outcome_uncertain" -> stringResource(R.string.activity_status_uncertain)
    else -> status
}

internal fun formatCreatedAt(createdAt: String, zone: ZoneId): String = runCatching {
    DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.CANADA)
        .withZone(zone)
        .format(Instant.parse(createdAt))
}.getOrDefault(createdAt)
