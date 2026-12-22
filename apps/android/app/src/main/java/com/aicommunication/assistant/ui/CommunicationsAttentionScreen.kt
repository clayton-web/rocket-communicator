package com.aicommunication.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.messages.CommunicationsAttentionItemWire
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import com.aicommunication.assistant.ui.theme.AicaaTextStyles

@Composable
fun CommunicationsAttentionScreen(
    items: List<CommunicationsAttentionItemWire>,
    error: String?,
    onKeep: (String) -> Unit,
    onLater: (String) -> Unit,
    onDismiss: (String) -> Unit,
    onRefresh: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier =
        modifier
            .fillMaxSize()
            .background(AicaaColors.background)
            .padding(horizontal = 24.dp, vertical = 48.dp)
            .testTag("communications_attention_screen"),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(text = "Attention", style = AicaaTextStyles.pageHeading, color = AicaaColors.ink)
        Text(
            text = "Important emails and texts. Keep, Later, and Dismiss do not send a reply.",
            style = AicaaTextStyles.body,
            color = AicaaColors.muted
        )
        if (error != null) {
            Text(text = error, color = AicaaColors.destructive)
        }
        AicaaTextButton(
            onClick = onRefresh,
            modifier = Modifier.testTag("communications_attention_refresh")
        ) {
            Text(text = "Refresh")
        }
        LazyColumn(
            modifier =
            Modifier
                .weight(1f)
                .testTag("communications_attention_items"),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(items, key = { it.id }) { item ->
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text =
                        "${if (item.source == "google_messages") "Text" else "Email"} · " +
                            item.sender,
                        color = AicaaColors.ink
                    )
                    item.preview?.let { Text(text = it, color = AicaaColors.muted) }
                    AicaaFilledButton(
                        onClick = { onKeep(item.id) },
                        modifier =
                        Modifier
                            .fillMaxWidth()
                            .testTag("attention_keep_${item.id}")
                    ) { Text("Keep") }
                    AicaaTextButton(
                        onClick = { onLater(item.id) },
                        modifier =
                        Modifier
                            .fillMaxWidth()
                            .testTag("attention_later_${item.id}")
                    ) { Text("Later") }
                    AicaaTextButton(
                        onClick = { onDismiss(item.id) },
                        modifier =
                        Modifier
                            .fillMaxWidth()
                            .testTag("attention_dismiss_${item.id}")
                    ) { Text("Dismiss") }
                }
            }
        }
        AicaaTextButton(
            onClick = onBack,
            modifier = Modifier.testTag("communications_attention_back")
        ) {
            Text(text = "Back")
        }
    }
}
