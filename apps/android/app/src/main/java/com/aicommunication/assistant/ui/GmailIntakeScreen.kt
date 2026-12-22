package com.aicommunication.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.tasks.GmailIntakeItemWire
import com.aicommunication.assistant.tasks.GmailIntakeUiState
import com.aicommunication.assistant.ui.theme.AicaaCircularProgressIndicator
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaOutlinedTextField
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import com.aicommunication.assistant.ui.theme.AicaaTextStyles

@Composable
fun GmailIntakeScreen(
    state: GmailIntakeUiState,
    onBack: () -> Unit,
    onSelect: (String) -> Unit,
    onReview: () -> Unit,
    onExclude: () -> Unit,
    onUndoExclude: () -> Unit,
    onRetry: () -> Unit,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
    onKeep: () -> Unit = {},
    onLater: () -> Unit = {},
    onDismiss: () -> Unit = {},
    onCorrect: (String, String) -> Unit = { _, _ -> },
    onOpenAttachment: (String) -> Unit = {},
    onSuggestedReplyChange: (String) -> Unit = {},
    onReplyRecipientChange: (String) -> Unit = {},
    onInstructionChange: (String) -> Unit = {},
    onSuggestReply: () -> Unit = {},
    onRegenerateReply: () -> Unit = {},
    onSendReply: () -> Unit = {},
    onForwardRecipientChange: (String) -> Unit = {},
    onForwardIntroChange: (String) -> Unit = {},
    onPrepareForward: () -> Unit = {},
    onPrepareInvoiceForward: () -> Unit = {},
    onSendForward: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    Column(
        modifier =
        modifier
            .fillMaxSize()
            .background(AicaaColors.background)
            .padding(horizontal = 24.dp, vertical = 48.dp)
            .testTag("gmail_intake_screen"),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            text = stringResource(R.string.gmail_intake_title),
            style = AicaaTextStyles.pageHeading,
            color = AicaaColors.ink,
            modifier = Modifier.semantics { heading() }
        )
        Text(
            text = stringResource(R.string.gmail_intake_subtitle),
            style = AicaaTextStyles.body,
            color = AicaaColors.muted
        )

        when (state) {
            GmailIntakeUiState.Loading -> {
                Spacer(modifier = Modifier.weight(1f))
                AicaaCircularProgressIndicator(
                    modifier = Modifier.align(Alignment.CenterHorizontally)
                )
                Text(
                    text = stringResource(R.string.gmail_intake_loading),
                    color = AicaaColors.muted,
                    modifier = Modifier.align(Alignment.CenterHorizontally)
                )
                Spacer(modifier = Modifier.weight(1f))
            }
            is GmailIntakeUiState.Error -> {
                Text(
                    text = state.message,
                    color = AicaaColors.destructive,
                    modifier = Modifier.testTag("gmail_intake_error")
                )
                AicaaFilledButton(
                    onClick = onRetry,
                    modifier =
                    Modifier
                        .fillMaxWidth()
                        .testTag("gmail_intake_retry")
                ) {
                    Text(text = stringResource(R.string.retry))
                }
            }
            is GmailIntakeUiState.Ready ->
                ReadyIntakeContent(
                    state = state,
                    onSelect = onSelect,
                    onReview = onReview,
                    onExclude = onExclude,
                    onUndoExclude = onUndoExclude,
                    onRefresh = onRefresh,
                    onLoadMore = onLoadMore,
                    onKeep = onKeep,
                    onLater = onLater,
                    onDismiss = onDismiss,
                    onCorrect = onCorrect,
                    onOpenAttachment = onOpenAttachment,
                    onSuggestedReplyChange = onSuggestedReplyChange,
                    onReplyRecipientChange = onReplyRecipientChange,
                    onInstructionChange = onInstructionChange,
                    onSuggestReply = onSuggestReply,
                    onRegenerateReply = onRegenerateReply,
                    onSendReply = onSendReply,
                    onForwardRecipientChange = onForwardRecipientChange,
                    onForwardIntroChange = onForwardIntroChange,
                    onPrepareForward = onPrepareForward,
                    onPrepareInvoiceForward = onPrepareInvoiceForward,
                    onSendForward = onSendForward
                )
        }

        AicaaTextButton(onClick = onBack, modifier = Modifier.testTag("gmail_intake_back")) {
            Text(text = stringResource(R.string.gmail_intake_back))
        }
    }
}

@Composable
private fun ColumnScope.ReadyIntakeContent(
    state: GmailIntakeUiState.Ready,
    onSelect: (String) -> Unit,
    onReview: () -> Unit,
    onExclude: () -> Unit,
    onUndoExclude: () -> Unit,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
    onKeep: () -> Unit,
    onLater: () -> Unit,
    onDismiss: () -> Unit,
    onCorrect: (String, String) -> Unit,
    onOpenAttachment: (String) -> Unit,
    onSuggestedReplyChange: (String) -> Unit,
    onReplyRecipientChange: (String) -> Unit,
    onInstructionChange: (String) -> Unit,
    onSuggestReply: () -> Unit,
    onRegenerateReply: () -> Unit,
    onSendReply: () -> Unit,
    onForwardRecipientChange: (String) -> Unit,
    onForwardIntroChange: (String) -> Unit,
    onPrepareForward: () -> Unit,
    onPrepareInvoiceForward: () -> Unit,
    onSendForward: () -> Unit
) {
    if (state.errorMessage != null) {
        Text(
            text = state.errorMessage,
            color = AicaaColors.destructive,
            modifier = Modifier.testTag("gmail_intake_inline_error")
        )
    }
    if (state.emailIntelligenceEnabled && state.selectedId != null) {
        Column(
            modifier =
            Modifier
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState())
                .testTag("gmail_ei_actions"),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            AicaaFilledButton(
                onClick = onKeep,
                enabled = state.canDecide,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_keep")
            ) {
                Text(text = stringResource(R.string.gmail_ei_keep))
            }
            AicaaTextButton(
                onClick = onLater,
                enabled = state.canDecide,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_later")
            ) {
                Text(text = stringResource(R.string.gmail_ei_later))
            }
            AicaaTextButton(
                onClick = onDismiss,
                enabled = state.canDecide,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_dismiss")
            ) {
                Text(text = stringResource(R.string.gmail_ei_dismiss))
            }
            val selected = state.items.firstOrNull { it.id == state.selectedId }
            AicaaTextButton(
                onClick = {
                    val next =
                        when (selected?.category) {
                            "clients" -> "tenants"
                            "tenants" -> "vendors"
                            "vendors" -> "office_industry"
                            else -> "clients"
                        }
                    onCorrect(next, selected?.attentionLevel ?: "relevant")
                },
                enabled = state.canDecide,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_correct_category")
            ) {
                Text(text = stringResource(R.string.gmail_ei_correct_category))
            }
            AicaaTextButton(
                onClick = {
                    val next =
                        when (selected?.attentionLevel) {
                            "urgent" -> "relevant"
                            "relevant" -> "other"
                            else -> "urgent"
                        }
                    onCorrect(selected?.category ?: "office_industry", next)
                },
                enabled = state.canDecide,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_correct_level")
            ) {
                Text(text = stringResource(R.string.gmail_ei_correct_level))
            }
            Text(
                text = stringResource(R.string.gmail_ei_suggested_reply),
                color = AicaaColors.ink,
                modifier = Modifier.testTag("gmail_ei_suggested_reply_label")
            )
            AicaaTextButton(
                onClick = onSuggestReply,
                enabled = !state.drafting,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_suggest_reply")
            ) {
                Text(text = stringResource(R.string.gmail_ei_suggest_reply))
            }
            if (state.suggestionSource == "fallback") {
                Text(
                    text = stringResource(R.string.gmail_ei_fallback_draft),
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_fallback_draft")
                )
            } else if (state.suggestionSource == "ai") {
                Text(
                    text = stringResource(R.string.gmail_ei_suggestion_source_ai),
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_suggestion_source")
                )
            }
            if (state.preparedReplyRecipient.isNotBlank()) {
                AicaaOutlinedTextField(
                    value = state.replyRecipient,
                    onValueChange = onReplyRecipientChange,
                    modifier = Modifier.fillMaxWidth().testTag("gmail_ei_reply_recipient"),
                    placeholder = { Text(text = stringResource(R.string.gmail_ei_reply_recipient)) }
                )
            }
            AicaaOutlinedTextField(
                value = state.suggestedReply,
                onValueChange = onSuggestedReplyChange,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_suggested_reply")
            )
            AicaaOutlinedTextField(
                value = state.replyInstruction,
                onValueChange = onInstructionChange,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_instruction"),
                placeholder = { Text(text = stringResource(R.string.gmail_ei_instruction)) }
            )
            AicaaTextButton(
                onClick = onRegenerateReply,
                enabled = !state.drafting,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_regenerate_reply")
            ) {
                Text(text = stringResource(R.string.gmail_ei_regenerate_reply))
            }
            if (!state.sendingEnabled) {
                Text(
                    text = stringResource(R.string.gmail_ei_sending_off),
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_sending_off")
                )
            }
            AicaaFilledButton(
                onClick = onSendReply,
                enabled = state.canSendReply,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_send_reply")
            ) {
                Text(text = stringResource(R.string.gmail_ei_send_reply))
            }
            AicaaOutlinedTextField(
                value = state.forwardRecipient,
                onValueChange = onForwardRecipientChange,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_forward_recipient"),
                placeholder = { Text(text = stringResource(R.string.gmail_ei_forward_recipient)) }
            )
            if (!state.accountingRecipient.isNullOrBlank()) {
                Text(
                    text = stringResource(R.string.gmail_ei_accounting_recipient),
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_accounting_recipient")
                )
            }
            AicaaOutlinedTextField(
                value = state.forwardIntro,
                onValueChange = onForwardIntroChange,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_forward_intro"),
                placeholder = { Text(text = stringResource(R.string.gmail_ei_forward_intro)) }
            )
            AicaaTextButton(
                onClick = onPrepareForward,
                enabled = state.canPrepareForward,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_prepare_forward")
            ) {
                Text(text = stringResource(R.string.gmail_ei_prepare_forward))
            }
            AicaaTextButton(
                onClick = onPrepareInvoiceForward,
                enabled = state.canPrepareForward,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_prepare_invoice_forward")
            ) {
                Text(text = stringResource(R.string.gmail_ei_prepare_invoice_forward))
            }
            state.forwardPreview?.let { preview ->
                Text(
                    text = preview,
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_forward_preview")
                )
            }
            AicaaFilledButton(
                onClick = onSendForward,
                enabled = state.canSendForward,
                modifier = Modifier.fillMaxWidth().testTag("gmail_ei_send_forward")
            ) {
                Text(text = stringResource(R.string.gmail_ei_send_forward))
            }
            state.sendMessage?.let { message ->
                Text(
                    text = message,
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_send_message")
                )
            }
        }
    }
    if (state.items.isEmpty()) {
        Text(
            text = stringResource(R.string.gmail_intake_empty),
            color = AicaaColors.muted,
            modifier = Modifier.testTag("gmail_intake_empty")
        )
        if (state.nextCursor != null) {
            AicaaTextButton(
                onClick = onLoadMore,
                enabled = !state.loadingMore && !state.reviewing && !state.excluding,
                modifier = Modifier.testTag("gmail_intake_load_more")
            ) {
                Text(text = stringResource(R.string.gmail_intake_load_more))
            }
        }
    } else {
        LazyColumn(
            modifier =
            Modifier
                .weight(1f)
                .testTag("gmail_intake_items"),
            verticalArrangement = Arrangement.spacedBy(0.dp)
        ) {
            items(state.items, key = { it.id }) { item ->
                GmailIntakeRow(
                    item = item,
                    selected = item.id == state.selectedId,
                    enabled = !state.reviewing && !state.excluding && !state.deciding,
                    onClick = { onSelect(item.id) }
                )
                HorizontalDivider()
            }
            if (state.nextCursor != null) {
                item {
                    AicaaTextButton(
                        onClick = onLoadMore,
                        enabled = !state.loadingMore && !state.reviewing && !state.excluding,
                        modifier = Modifier.testTag("gmail_intake_load_more")
                    ) {
                        Text(text = stringResource(R.string.gmail_intake_load_more))
                    }
                }
            }
        }
    }
    if (state.emailIntelligenceEnabled && state.selectedId != null) {
        if (state.history.isNotEmpty()) {
            Text(
                text = stringResource(R.string.gmail_ei_history),
                color = AicaaColors.ink,
                modifier = Modifier.testTag("gmail_ei_history")
            )
            state.history.forEach { message ->
                Text(
                    text = message.subject?.takeIf { it.isNotBlank() } ?: message.fromAddress,
                    color = AicaaColors.muted,
                    modifier = Modifier.testTag("gmail_ei_history_${message.id}")
                )
                val excerpt = message.excerpt?.takeIf { it.isNotBlank() }
                Text(
                    text =
                    excerpt
                        ?: if (!message.excerptAvailable) {
                            stringResource(R.string.gmail_ei_excerpt_purged)
                        } else {
                            message.snippet.orEmpty()
                        },
                    color = AicaaColors.muted
                )
            }
        }
        if (state.attachments.isNotEmpty()) {
            Text(
                text = stringResource(R.string.gmail_ei_attachments),
                color = AicaaColors.ink,
                modifier = Modifier.testTag("gmail_ei_attachments")
            )
            state.attachments.forEach { attachment ->
                AicaaTextButton(
                    onClick = { onOpenAttachment(attachment.attachmentId) },
                    modifier = Modifier.testTag("gmail_ei_attachment_${attachment.attachmentId}")
                ) {
                    Text(text = attachment.filename)
                }
            }
        }
        state.attachmentPreview?.let { preview ->
            Text(
                text = preview,
                color = AicaaColors.muted,
                modifier = Modifier.testTag("gmail_ei_attachment_preview")
            )
        }
    }
    if (state.reviewError != null) {
        Text(
            text = state.reviewError,
            color = AicaaColors.destructive,
            modifier = Modifier.testTag("gmail_review_error")
        )
    }
    AicaaFilledButton(
        onClick = onReview,
        enabled = state.canReview || state.canRetryReview,
        modifier =
        Modifier
            .fillMaxWidth()
            .testTag("gmail_review_button")
    ) {
        Text(
            text =
            if (state.reviewing) {
                stringResource(R.string.gmail_reviewing)
            } else if (state.canRetryReview) {
                stringResource(R.string.retry)
            } else {
                stringResource(R.string.gmail_review_action)
            }
        )
    }
    if (state.excludeError != null) {
        Text(
            text = state.excludeError,
            color = AicaaColors.destructive,
            modifier = Modifier.testTag("gmail_exclude_error")
        )
    }
    if (state.excludeSuccessMessage != null) {
        Text(
            text = state.excludeSuccessMessage,
            color = AicaaColors.muted,
            modifier = Modifier.testTag("gmail_exclude_success")
        )
    }
    AicaaTextButton(
        onClick = onExclude,
        enabled = state.canExclude,
        modifier =
        Modifier
            .fillMaxWidth()
            .testTag("gmail_exclude_button")
    ) {
        Text(
            text =
            if (state.excluding && state.undoExclusionId == null) {
                stringResource(R.string.gmail_excluding_sender)
            } else {
                stringResource(R.string.gmail_exclude_sender)
            }
        )
    }
    if (state.undoExclusionId != null) {
        AicaaTextButton(
            onClick = onUndoExclude,
            enabled = state.canUndoExclude,
            modifier =
            Modifier
                .fillMaxWidth()
                .testTag("gmail_exclude_undo")
        ) {
            Text(text = stringResource(R.string.gmail_exclude_undo))
        }
    }
    AicaaTextButton(
        onClick = onRefresh,
        enabled = !state.refreshing && !state.reviewing && !state.excluding
    ) {
        Text(text = stringResource(R.string.gmail_intake_refresh))
    }
}

@Composable
private fun GmailIntakeRow(
    item: GmailIntakeItemWire,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit
) {
    val title =
        item.subject?.takeIf { it.isNotBlank() }
            ?: stringResource(R.string.gmail_intake_no_subject)
    Column(
        modifier =
        Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, onClick = onClick)
            .padding(vertical = 12.dp)
            .testTag("gmail_intake_item_${item.id}"),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(
            text = title,
            fontSize = 18.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) AicaaColors.info else AicaaColors.ink,
            modifier = Modifier.testTag("gmail_intake_item_title")
        )
        Text(
            text = item.fromAddress,
            fontSize = 15.sp,
            color = AicaaColors.muted,
            modifier = Modifier.testTag("gmail_intake_item_from")
        )
        val snippet = item.snippet?.takeIf { it.isNotBlank() }
        if (snippet != null) {
            Text(
                text = snippet,
                fontSize = 15.sp,
                color = AicaaColors.muted,
                modifier = Modifier.testTag("gmail_intake_item_snippet")
            )
        }
        Text(
            text = item.receivedAt.take(10),
            fontSize = 14.sp,
            color = AicaaColors.muted,
            modifier = Modifier.testTag("gmail_intake_item_received")
        )
        val level = item.attentionLevel
        if (!level.isNullOrBlank()) {
            Text(
                text =
                when (level) {
                    "urgent" -> stringResource(R.string.gmail_ei_level_urgent)
                    "relevant" -> stringResource(R.string.gmail_ei_level_relevant)
                    else -> stringResource(R.string.gmail_ei_level_other)
                },
                fontSize = 14.sp,
                color = AicaaColors.muted,
                modifier = Modifier.testTag("gmail_ei_item_level")
            )
        }
        val category = item.category
        if (!category.isNullOrBlank()) {
            Text(
                text = category,
                fontSize = 14.sp,
                color = AicaaColors.muted,
                modifier = Modifier.testTag("gmail_ei_item_category")
            )
        }
    }
}
