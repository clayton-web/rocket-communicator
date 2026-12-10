package com.aicommunication.assistant.owner

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaTextButton

@Composable
fun OwnerApprovalScreen(
    presentation: ActionPresentation,
    confirmEnabled: Boolean,
    onConfirm: () -> Unit,
    onReject: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier.fillMaxWidth().testTag("owner_approval"),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(
            text = stringResource(R.string.owner_approval_title),
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_approval_title")
        )
        Text(
            text = stringResource(R.string.owner_approval_credential),
            color = AicaaColors.muted,
            modifier = Modifier.testTag("owner_approval_credential")
        )
        ApprovalLine(
            "owner_approval_method",
            stringResource(R.string.owner_approval_method),
            presentation.method
        )
        ApprovalLine(
            "owner_approval_origin",
            stringResource(R.string.owner_approval_origin),
            presentation.origin
        )
        ApprovalLine(
            "owner_approval_path",
            stringResource(R.string.owner_approval_path),
            presentation.path
        )
        ApprovalLine(
            "owner_approval_body",
            stringResource(R.string.owner_approval_body),
            presentation.bodySummary
        )
        ApprovalLine(
            "owner_approval_cost",
            stringResource(R.string.owner_approval_cost),
            presentation.cost
        )
        ApprovalLine(
            "owner_approval_expiry",
            stringResource(R.string.owner_approval_expiry),
            presentation.expiresAt
        )
        AicaaFilledButton(
            onClick = onConfirm,
            enabled = confirmEnabled,
            modifier = Modifier.fillMaxWidth().testTag("owner_approval_confirm")
        ) {
            Text(stringResource(R.string.core_confirm))
        }
        AicaaTextButton(
            onClick = onReject,
            enabled = confirmEnabled,
            modifier = Modifier.fillMaxWidth().testTag("owner_approval_reject")
        ) {
            Text(stringResource(R.string.core_reject))
        }
    }
}

@Composable
private fun ApprovalLine(tag: String, label: String, value: String) {
    Text(
        text = "$label $value",
        color = AicaaColors.ink,
        modifier = Modifier.testTag(tag)
    )
}
