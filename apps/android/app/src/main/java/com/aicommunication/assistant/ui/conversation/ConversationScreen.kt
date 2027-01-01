package com.aicommunication.assistant.ui.conversation

import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.core.boundActionOf
import com.aicommunication.assistant.core.conversation.ConversationBanner
import com.aicommunication.assistant.core.conversation.ConversationTurn
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.InlineSpan
import com.aicommunication.assistant.core.conversation.PendingAttachment
import com.aicommunication.assistant.core.conversation.RichBlock
import com.aicommunication.assistant.core.conversation.RichText
import com.aicommunication.assistant.core.conversation.TurnAttachment
import com.aicommunication.assistant.core.conversation.TurnKind
import com.aicommunication.assistant.core.conversation.TurnNotice
import com.aicommunication.assistant.core.conversation.TurnPhase
import com.aicommunication.assistant.owner.BoundActionFields
import com.aicommunication.assistant.owner.OwnerApprovalScreen
import com.aicommunication.assistant.owner.OwnerPayloadSigner
import com.aicommunication.assistant.owner.S2OwnerMessage
import com.aicommunication.assistant.owner.actionPresentation
import com.aicommunication.assistant.ui.theme.AicaaTextButton

/** Everything the conversation screen can ask its owner (the view model) to do. */
data class ConversationActions(
    val onDraftChanged: (String) -> Unit = {},
    val onSend: () -> Unit = {},
    val onCancel: (String) -> Unit = {},
    val onRetry: (String) -> Unit = {},
    val onDiscardUnsent: (String) -> Unit = {},
    val onCorrect: (String) -> Unit = {},
    val onCancelCorrection: () -> Unit = {},
    val onCheckAgain: (String) -> Unit = {},
    val onLoadOlder: () -> Unit = {},
    val onReload: () -> Unit = {},
    val onNewConversation: () -> Unit = {},
    val onOpenConversations: () -> Unit = {},
    val onCloseConversations: () -> Unit = {},
    val onOpenConversation: (String) -> Unit = {},
    val onOpenActivity: () -> Unit = {},
    val onApprovalSigningStarted: () -> Unit = {},
    val onApprovalSigned: (
        String,
        BoundActionFields,
        String,
        ByteArray
    ) -> Unit = { _, _, _, _ -> },
    val onApprovalSigningFailed: (String) -> Unit = {},
    val onReject: (String) -> Unit = {},
    val onAddAttachments: (List<PendingAttachment>) -> Unit = {},
    val onRemoveAttachment: (String) -> Unit = {},
    val onOpenAttachment: (String) -> Unit = {},
    val loadScreenshot: suspend (String) -> Bitmap? = { null },
    val readEmailDraft: suspend (
        String
    ) -> com.aicommunication.assistant.core.CoreEmailDraftState? = { null },
    val decideEmailDraft: suspend (
        String,
        String,
        String,
        com.aicommunication.assistant.core.CoreEmailDraft
    ) -> com.aicommunication.assistant.network.OwnerApiResult<
        com.aicommunication.assistant.core.CoreEmailDraftState
        > =
        { _, _, _, _ ->
            com.aicommunication.assistant.network.OwnerApiResult.Unexpected(
                "email draft unavailable"
            )
        },
    val onDismissBanner: () -> Unit = {}
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationScreen(
    state: ConversationUiState,
    actions: ConversationActions,
    modifier: Modifier = Modifier,
    signer: OwnerPayloadSigner? = null
) {
    Scaffold(
        modifier = modifier.fillMaxSize().testTag("conversation_screen"),
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            text = stringResource(R.string.conversation_title),
                            style = MaterialTheme.typography.titleLarge,
                            maxLines = 2,
                            modifier = Modifier.semantics { heading() }
                        )
                        val subtitle = topBarSubtitle(state)
                        if (subtitle != null) {
                            Text(
                                text = subtitle,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                modifier = Modifier
                                    .testTag("conversation_subtitle")
                                    .semantics { liveRegion = LiveRegionMode.Polite }
                            )
                        }
                    }
                },
                actions = {
                    AicaaTextButton(
                        onClick = actions.onOpenConversations,
                        modifier = Modifier.testTag("conversation_list")
                    ) {
                        Text(stringResource(R.string.conversation_list))
                    }
                    IconButton(
                        onClick = actions.onNewConversation,
                        modifier = Modifier.testTag("conversation_new")
                    ) {
                        Icon(
                            Icons.Filled.Add,
                            contentDescription = stringResource(R.string.conversation_new)
                        )
                    }
                    IconButton(
                        onClick = actions.onOpenActivity,
                        modifier = Modifier.testTag("conversation_activity")
                    ) {
                        Icon(
                            Icons.AutoMirrored.Filled.List,
                            contentDescription = stringResource(R.string.conversation_activity)
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .consumeWindowInsets(padding)
                .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
        ) {
            state.banner?.let { BannerRow(it, actions) }
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                if (state.conversationsOpen) {
                    ConversationPicker(state, actions)
                } else if (state.turns.isEmpty() && !state.loadingHistory && state.historyFailed) {
                    HistoryFailed(actions)
                } else if (state.turns.isEmpty()) {
                    EmptyConversation(loading = state.loadingHistory)
                } else {
                    TurnList(state, actions, signer)
                }
            }
            Composer(state, actions)
        }
    }
}

@Composable
private fun ConversationPicker(state: ConversationUiState, actions: ConversationActions) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp)
            .testTag("conversation_picker")
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = stringResource(R.string.conversation_list),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f)
            )
            AicaaTextButton(onClick = actions.onCloseConversations) {
                Text(stringResource(R.string.conversation_list_close))
            }
        }
        when {
            state.conversationsFailed -> Text(
                text = stringResource(R.string.conversation_list_failed),
                modifier = Modifier.padding(top = 16.dp)
            )
            state.conversations.isEmpty() -> Text(
                text = stringResource(R.string.conversation_list_empty),
                modifier = Modifier.padding(top = 16.dp).testTag("conversation_picker_empty")
            )
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize().padding(top = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(state.conversations, key = { it.requestId }) { item ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { actions.onOpenConversation(item.requestId) }
                            .padding(vertical = 8.dp)
                            .testTag("conversation_picker_item")
                    ) {
                        Text(
                            text = item.preview
                                ?: stringResource(
                                    if (item.textRetained) {
                                        R.string.conversation_list_untitled
                                    } else {
                                        R.string.conversation_list_earlier
                                    }
                                ),
                            style = MaterialTheme.typography.bodyLarge,
                            maxLines = 2
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun topBarSubtitle(state: ConversationUiState): String? {
    val active = state.activeTurn
    return when {
        state.banner == ConversationBanner.Offline -> stringResource(
            R.string.conversation_offline_short
        )
        active?.phase == TurnPhase.Sending -> stringResource(R.string.conversation_sending)
        active?.executionAvailability?.title?.isNotBlank() == true ->
            active.executionAvailability?.title
        active != null -> stringResource(R.string.conversation_working)
        state.turns.any { it.phase == TurnPhase.NeedsApproval } ->
            stringResource(R.string.conversation_needs_approval)
        else -> null
    }
}

@Composable
private fun BannerRow(banner: ConversationBanner, actions: ConversationActions) {
    val text = when (banner) {
        ConversationBanner.Offline -> stringResource(R.string.conversation_banner_offline)
        ConversationBanner.SignedOut -> stringResource(R.string.conversation_banner_signed_out)
        ConversationBanner.NotConfigured -> stringResource(
            R.string.conversation_banner_not_configured
        )
        ConversationBanner.HistoryUnavailable -> stringResource(
            R.string.conversation_banner_history
        )
    }
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
        modifier = Modifier.fillMaxWidth().testTag("conversation_banner")
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }
            )
            if (banner == ConversationBanner.HistoryUnavailable) {
                AicaaTextButton(onClick = actions.onReload) {
                    Text(stringResource(R.string.conversation_try_again))
                }
            }
            IconButton(onClick = actions.onDismissBanner) {
                Icon(
                    Icons.Filled.Close,
                    contentDescription = stringResource(R.string.conversation_dismiss)
                )
            }
        }
    }
}

@Composable
private fun EmptyConversation(loading: Boolean) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(32.dp)
            .testTag("conversation_empty"),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (loading) {
            val loadingLabel = stringResource(R.string.conversation_loading)
            CircularProgressIndicator(
                modifier = Modifier.size(28.dp).semantics { contentDescription = loadingLabel },
                strokeWidth = 2.dp
            )
        } else {
            Text(
                text = stringResource(R.string.conversation_empty_title),
                style = MaterialTheme.typography.headlineSmall,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.size(8.dp))
            Text(
                text = stringResource(R.string.conversation_empty_body),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
private fun HistoryFailed(actions: ConversationActions) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(32.dp)
            .testTag("conversation_history_failed"),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            text = stringResource(R.string.conversation_history_failed_title),
            style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center
        )
        Spacer(Modifier.size(8.dp))
        Text(
            text = stringResource(R.string.conversation_history_failed_body),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        Spacer(Modifier.size(8.dp))
        AicaaTextButton(
            onClick = actions.onReload,
            modifier = Modifier.testTag("conversation_history_retry")
        ) {
            Text(stringResource(R.string.conversation_try_again))
        }
    }
}

@Composable
private fun TurnList(
    state: ConversationUiState,
    actions: ConversationActions,
    signer: OwnerPayloadSigner?
) {
    val listState = rememberLazyListState()
    val last = state.turns.lastOrNull()
    val lastOwnerKey = state.turns.lastOrNull { it.kind == TurnKind.Ask && it.message != null }?.key
    // Follow the newest turn, unless the change only prepended earlier messages: then keep
    // the reader where they were.
    var previousLastKey by remember { mutableStateOf<String?>(null) }
    var previousSize by remember { mutableStateOf(0) }
    LaunchedEffect(state.turns.size, last?.phase, last?.answer?.length) {
        val prependedOnly = last?.key == previousLastKey && state.turns.size > previousSize
        previousLastKey = last?.key
        previousSize = state.turns.size
        if (prependedOnly) return@LaunchedEffect
        val count = listState.layoutInfo.totalItemsCount
        if (count > 0) listState.scrollToItem(count - 1)
    }
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().testTag("conversation_list"),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        if (state.olderCursor != null) {
            item(key = "older") {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    AicaaTextButton(
                        onClick = actions.onLoadOlder,
                        enabled = !state.loadingOlder,
                        modifier = Modifier.testTag("conversation_load_older")
                    ) {
                        Text(stringResource(R.string.conversation_load_older))
                    }
                }
            }
        }
        items(state.turns, key = { it.key }) { turn ->
            TurnItem(
                turn = turn,
                isLatestOwnerTurn = turn.key == lastOwnerKey,
                busy = state.busy,
                actions = actions,
                signer = signer
            )
        }
    }
}

@Composable
private fun TurnItem(
    turn: ConversationTurn,
    isLatestOwnerTurn: Boolean,
    busy: Boolean,
    actions: ConversationActions,
    signer: OwnerPayloadSigner?
) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("turn_${turn.key}"),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (turn.kind == TurnKind.Cancel) {
            Text(
                text = stringResource(R.string.conversation_cancel_turn),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center
            )
            return@Column
        }
        if (!turn.textRetained) {
            Text(
                text = stringResource(R.string.conversation_not_retained),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("turn_not_retained")
            )
            return@Column
        }
        OwnerBubble(turn, isLatestOwnerTurn, busy, actions)
        TurnAttachments(turn.attachments.filterNot { it.fromAssistant }, owner = true, actions)
        AssistantPart(turn, busy, actions, signer)
        TurnAttachments(turn.attachments.filter { it.fromAssistant }, owner = false, actions)
    }
}

@Composable
private fun OwnerBubble(
    turn: ConversationTurn,
    isLatestOwnerTurn: Boolean,
    busy: Boolean,
    actions: ConversationActions
) {
    val text = turn.message ?: when (turn.kind) {
        TurnKind.Objective -> stringResource(R.string.conversation_objective_turn)
        else -> stringResource(R.string.conversation_other_turn)
    }
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Surface(
            color = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
            shape = MaterialTheme.shapes.large,
            modifier = Modifier
                .widthIn(max = 320.dp)
                .testTag("owner_bubble")
                .semantics(mergeDescendants = true) {}
        ) {
            val youSaid = stringResource(R.string.conversation_you_said, text)
            SelectionContainer {
                Text(
                    text = text,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier
                        .padding(horizontal = 14.dp, vertical = 10.dp)
                        .semantics { contentDescription = youSaid }
                )
            }
        }
        val canCorrect = isLatestOwnerTurn && turn.message != null && turn.kind == TurnKind.Ask &&
            turn.phase != TurnPhase.Sending && turn.phase != TurnPhase.NeedsApproval && !busy
        if (turn.phase == TurnPhase.NotSent) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = noticeText(turn.notice)
                        ?: stringResource(R.string.conversation_not_sent),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier
                        .testTag("turn_not_sent")
                        .semantics { liveRegion = LiveRegionMode.Polite }
                )
                AicaaTextButton(
                    onClick = { actions.onRetry(turn.key) },
                    enabled = !busy,
                    modifier = Modifier.testTag("turn_retry")
                ) { Text(stringResource(R.string.conversation_retry)) }
                AicaaTextButton(onClick = { actions.onDiscardUnsent(turn.key) }) {
                    Text(stringResource(R.string.conversation_edit))
                }
            }
        } else if (canCorrect) {
            AicaaTextButton(
                onClick = { actions.onCorrect(turn.key) },
                modifier = Modifier.testTag("turn_correct")
            ) { Text(stringResource(R.string.conversation_edit)) }
        }
    }
}

@Composable
private fun AssistantPart(
    turn: ConversationTurn,
    busy: Boolean,
    actions: ConversationActions,
    signer: OwnerPayloadSigner?
) {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("assistant_part"),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        when (turn.phase) {
            TurnPhase.Sending -> StatusLine(
                stringResource(R.string.conversation_sending),
                progress = true
            )
            TurnPhase.NotSent -> Unit
            TurnPhase.Queued, TurnPhase.Working -> {
                val availability = turn.executionAvailability
                val label = when {
                    !availability?.title.isNullOrBlank() -> availability?.title.orEmpty()
                    turn.phase == TurnPhase.Queued -> stringResource(R.string.conversation_ack)
                    else -> stringResource(R.string.conversation_working)
                }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        StatusLine(
                            label,
                            progress = !turn.stillChecking,
                            modifier = Modifier.weight(1f, fill = false)
                        )
                        if (turn.stillChecking) {
                            AicaaTextButton(
                                onClick = { turn.requestId?.let(actions.onCheckAgain) },
                                modifier = Modifier.testTag("turn_check_again")
                            ) { Text(stringResource(R.string.conversation_check_again)) }
                        }
                        AicaaTextButton(
                            onClick = { actions.onCancel(turn.key) },
                            enabled = !busy && turn.requestId != null,
                            modifier = Modifier.testTag("turn_cancel")
                        ) { Text(stringResource(R.string.core_chat_cancel)) }
                    }
                    val detail = availability?.detail
                    if (!detail.isNullOrBlank()) {
                        Text(
                            text = detail,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.testTag("turn_availability_detail")
                        )
                    }
                }
            }
            TurnPhase.NeedsApproval -> ApprovalCard(turn, busy, actions, signer)
            TurnPhase.Answered -> {
                val answer = turn.answer
                if (turn.hasEmailDraft && turn.requestId != null) {
                    EmailDraftCard(turn.requestId, answer.orEmpty(), actions)
                } else if (answer.isNullOrBlank()) {
                    StatusLine(stringResource(R.string.conversation_done), progress = false)
                } else {
                    RichAnswer(answer)
                }
            }
            TurnPhase.Failed -> {
                StatusLine(stringResource(R.string.conversation_failed), progress = false)
                if (turn.message != null) {
                    AicaaTextButton(
                        onClick = { actions.onCorrect(turn.key) },
                        enabled = !busy,
                        modifier = Modifier.testTag("turn_try_again")
                    ) { Text(stringResource(R.string.conversation_try_again)) }
                }
            }
            TurnPhase.Cancelled -> StatusLine(
                stringResource(R.string.conversation_cancelled),
                progress = false
            )
            TurnPhase.Uncertain -> StatusLine(
                stringResource(R.string.core_uncertain),
                progress = false
            )
        }
        if (turn.phase != TurnPhase.NotSent) {
            noticeText(turn.notice)?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.testTag("turn_notice")
                )
            }
        }
    }
}

@Composable
private fun StatusLine(text: String, progress: Boolean, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .testTag("turn_status")
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (progress) {
            CircularProgressIndicator(
                modifier = Modifier.size(progressSize()),
                strokeWidth = 2.dp,
                color = MaterialTheme.colorScheme.secondary
            )
        }
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun noticeText(notice: TurnNotice?): String? = when (notice) {
    null -> null
    TurnNotice.Offline -> stringResource(R.string.conversation_notice_offline)
    TurnNotice.SignedOut -> stringResource(R.string.conversation_notice_signed_out)
    TurnNotice.NotConfigured -> stringResource(R.string.conversation_banner_not_configured)
    TurnNotice.Rejected -> stringResource(R.string.conversation_notice_rejected)
    TurnNotice.Unexpected -> stringResource(R.string.conversation_notice_unexpected)
    TurnNotice.AlreadyFinished -> stringResource(R.string.conversation_notice_already_finished)
    TurnNotice.CancelRequested -> stringResource(R.string.conversation_notice_cancelling)
    TurnNotice.CancelFailed -> stringResource(R.string.conversation_notice_cancel_failed)
    TurnNotice.ApprovalFailed -> stringResource(R.string.conversation_notice_approval_failed)
}

/** Inline approval in the thread, reusing the existing signed approval flow and screen. */
@Composable
private fun ApprovalCard(
    turn: ConversationTurn,
    busy: Boolean,
    actions: ConversationActions,
    signer: OwnerPayloadSigner?
) {
    val approval = turn.pendingApproval
    val bound = boundActionOf(approval?.s2)
    val presentation = bound?.let { actionPresentation(it) }
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.large,
        modifier = Modifier.fillMaxWidth().testTag("approval_card")
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            approval?.summary?.let {
                Text(text = it, style = MaterialTheme.typography.bodyLarge)
            }
            when {
                approval == null -> StatusLine(
                    stringResource(R.string.conversation_needs_approval),
                    progress = true
                )
                bound != null && presentation != null ->
                    OwnerApprovalScreen(
                        presentation = presentation,
                        confirmEnabled = !busy && signer != null,
                        onConfirm = {
                            val payloadSigner = signer ?: return@OwnerApprovalScreen
                            val payload = S2OwnerMessage.canonical(
                                bound.actionId,
                                bound.digest,
                                bound.expiresAtEpochMs,
                                bound.cost,
                                bound.nonce
                            )
                            actions.onApprovalSigningStarted()
                            payloadSigner.sign(
                                payload.toByteArray(Charsets.UTF_8),
                                onSigned = { signature ->
                                    actions.onApprovalSigned(turn.key, bound, payload, signature)
                                },
                                onError = { actions.onApprovalSigningFailed(turn.key) }
                            )
                        },
                        onReject = { actions.onReject(turn.key) }
                    )
                approval.s2 != null ->
                    Text(
                        text = stringResource(R.string.owner_approval_hidden),
                        modifier = Modifier.testTag("owner_approval_hidden")
                    )
                else -> {
                    Text(
                        text = stringResource(R.string.core_confirm_unavailable),
                        modifier = Modifier.testTag("core_confirm_unavailable")
                    )
                    AicaaTextButton(
                        onClick = { actions.onReject(turn.key) },
                        enabled = !busy,
                        modifier = Modifier.testTag("core_reject_button")
                    ) { Text(stringResource(R.string.core_reject)) }
                }
            }
        }
    }
}

/**
 * Renders an answer as paragraphs, headings, lists, tables, code, images and documents.
 * A long answer first shows whole blocks up to about [LONG_ANSWER_CHARS] characters, with
 * Show more. Tables scroll sideways and their columns scale with the font size.
 */
@Composable
fun RichAnswer(text: String, modifier: Modifier = Modifier) {
    val blocks = remember(text) { RichText.parse(text) }
    var expanded by remember(text) { mutableStateOf(false) }
    val long = text.length > LONG_ANSWER_CHARS
    val shown = if (long && !expanded) leadingBlocks(blocks, LONG_ANSWER_CHARS) else blocks
    val uriHandler = LocalUriHandler.current
    SelectionContainer(modifier = modifier.testTag("rich_answer")) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            shown.forEach { block ->
                when (block) {
                    is RichBlock.Paragraph -> Text(
                        text = inlineText(block.text),
                        style = MaterialTheme.typography.bodyLarge
                    )
                    is RichBlock.Heading -> Text(
                        text = inlineText(block.text),
                        style = if (block.level == 1) {
                            MaterialTheme.typography.titleLarge
                        } else {
                            MaterialTheme.typography.titleMedium
                        },
                        modifier = Modifier.semantics { heading() }
                    )
                    is RichBlock.ListBlock -> Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        block.items.forEachIndexed { index, item ->
                            Row {
                                Text(
                                    text = if (block.ordered) "${index + 1}." else "•",
                                    style = MaterialTheme.typography.bodyLarge,
                                    modifier = Modifier.width(scaled(24.dp))
                                )
                                Text(
                                    text = inlineText(item),
                                    style = MaterialTheme.typography.bodyLarge
                                )
                            }
                        }
                    }
                    is RichBlock.Table -> TableBlock(block)
                    is RichBlock.Code -> Surface(
                        color = MaterialTheme.colorScheme.surfaceContainerHighest,
                        shape = MaterialTheme.shapes.small,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = block.text,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier
                                .horizontalScroll(rememberScrollState())
                                .padding(12.dp)
                        )
                    }
                    is RichBlock.Image -> AttachmentCard(
                        label = stringResource(R.string.conversation_image),
                        name = block.alt.ifBlank { block.url.substringAfterLast('/') },
                        tag = "rich_image",
                        onOpen = { runCatching { uriHandler.openUri(block.url) } }
                    )
                    is RichBlock.Document -> AttachmentCard(
                        label = stringResource(R.string.conversation_document),
                        name = block.name,
                        tag = "rich_document",
                        onOpen = { runCatching { uriHandler.openUri(block.url) } }
                    )
                }
            }
            if (long) {
                AicaaTextButton(
                    onClick = { expanded = !expanded },
                    modifier = Modifier.testTag("rich_answer_toggle")
                ) {
                    Text(
                        stringResource(
                            if (expanded) {
                                R.string.conversation_show_less
                            } else {
                                R.string.conversation_show_more
                            }
                        )
                    )
                }
            }
        }
    }
}

internal const val LONG_ANSWER_CHARS = 1_500

/** The first blocks whose text adds up to about [limit] characters, always at least one. */
internal fun leadingBlocks(blocks: List<RichBlock>, limit: Int): List<RichBlock> {
    val out = mutableListOf<RichBlock>()
    var used = 0
    for (block in blocks) {
        val size = blockLength(block)
        if (out.isNotEmpty() && used + size > limit) break
        out += block
        used += size
        if (used >= limit) break
    }
    return out
}

private fun blockLength(block: RichBlock): Int = when (block) {
    is RichBlock.Paragraph -> block.text.length
    is RichBlock.Heading -> block.text.length
    is RichBlock.ListBlock -> block.items.sumOf { it.length }
    is RichBlock.Table -> (block.header + block.rows.flatten()).sumOf { it.length }
    is RichBlock.Code -> block.text.length
    is RichBlock.Image -> block.alt.length
    is RichBlock.Document -> block.name.length
}

@Composable
private fun inlineText(text: String): AnnotatedString {
    val linkColor = MaterialTheme.colorScheme.secondary
    val spans = remember(text) { RichText.inline(text) }
    return buildAnnotatedString {
        spans.forEach { span ->
            when (span) {
                is InlineSpan.Text ->
                    if (span.bold) {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(span.text) }
                    } else {
                        append(span.text)
                    }
                is InlineSpan.Link ->
                    withLink(
                        LinkAnnotation.Url(
                            span.url,
                            TextLinkStyles(
                                style = SpanStyle(
                                    color = linkColor,
                                    textDecoration = TextDecoration.Underline
                                )
                            )
                        )
                    ) { append(span.label) }
            }
        }
    }
}

@Composable
private fun TableBlock(table: RichBlock.Table) {
    val divider = MaterialTheme.colorScheme.outlineVariant
    val columns = maxOf(table.header.size, 1)
    val scroll = rememberScrollState()
    val tableLabel = stringResource(
        R.string.conversation_table_description,
        columns,
        table.rows.size
    )
    Column(modifier = Modifier.fillMaxWidth().testTag("rich_table")) {
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shape = MaterialTheme.shapes.small,
            modifier = Modifier.fillMaxWidth()
        ) {
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                // Few columns share the width; many keep a readable width and scroll sideways.
                val fitted = maxWidth / columns
                val cellWidth = maxOf(fitted, scaled(MIN_CELL_WIDTH.dp))
                    .coerceAtMost(scaled((CELL_WIDTH * 2).dp))
                Column(
                    modifier = Modifier
                        .horizontalScroll(scroll)
                        .semantics { contentDescription = tableLabel }
                ) {
                    TableRow(table.header, cellWidth, header = true)
                    table.rows.forEach { row ->
                        HorizontalDivider(
                            color = divider,
                            modifier = Modifier.width(cellWidth * columns)
                        )
                        TableRow(row, cellWidth, header = false)
                    }
                }
            }
        }
        if (scroll.maxValue > 0 && scroll.maxValue != Int.MAX_VALUE) {
            Text(
                text = stringResource(R.string.conversation_table_scroll_hint),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 2.dp).testTag("rich_table_scroll_hint")
            )
        }
    }
}

private const val CELL_WIDTH = 132
private const val MIN_CELL_WIDTH = 96

/** Scales a fixed dp size with the system font scale, so large text is not clipped. */
@Composable
private fun scaled(size: Dp): Dp = size * LocalDensity.current.fontScale.coerceAtLeast(1f)

@Composable
private fun progressSize(): Dp = scaled(14.dp)

@Composable
private fun TableRow(cells: List<String>, cellWidth: Dp, header: Boolean) {
    Row(
        modifier = if (header) {
            Modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest)
        } else {
            Modifier
        }
    ) {
        cells.forEach { cell ->
            Text(
                text = inlineText(cell),
                style = if (header) {
                    MaterialTheme.typography.labelLarge
                } else {
                    MaterialTheme.typography.bodyMedium
                },
                modifier = Modifier.width(cellWidth).padding(horizontal = 10.dp, vertical = 8.dp)
            )
        }
    }
}

/** Attachments on one turn. Tapping Open fetches a short-lived signed link and opens it. */
@Composable
private fun TurnAttachments(
    items: List<TurnAttachment>,
    owner: Boolean,
    actions: ConversationActions
) {
    if (items.isEmpty()) return
    Column(
        modifier = Modifier.fillMaxWidth().testTag(
            if (owner) "turn_attachments" else "turn_result_attachments"
        ),
        horizontalAlignment = if (owner) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        items.forEach { item ->
            key(item.attachmentId) {
                val inline = item.fromAssistant && item.isImage && item.available &&
                    item.producer == "browser-screenshot"
                val bitmap by produceState<Bitmap?>(null, item.attachmentId, inline) {
                    value = if (inline) actions.loadScreenshot(item.attachmentId) else null
                }
                val image = bitmap
                if (inline && image != null) {
                    Image(
                        bitmap = image.asImageBitmap(),
                        contentDescription = "Browser screenshot",
                        modifier = Modifier.fillMaxWidth()
                            .aspectRatio(image.width.toFloat() / image.height)
                            .testTag("browser_screenshot_" + item.attachmentId)
                    )
                } else {
                    AttachmentCard(
                        label = stringResource(
                            when {
                                item.fromAssistant ->
                                    R.string.conversation_attachment_from_assistant
                                item.isImage -> R.string.conversation_image
                                else -> R.string.conversation_document
                            }
                        ),
                        name = if (item.available) {
                            item.fileName
                        } else {
                            item.fileName + " - " +
                                stringResource(R.string.conversation_attachment_gone)
                        },
                        tag = "turn_attachment_" + item.attachmentId,
                        onOpen = { if (item.available) actions.onOpenAttachment(item.attachmentId) }
                    )
                }
            }
        }
    }
}

@Composable
private fun AttachmentCard(label: String, name: String, tag: String, onOpen: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth().testTag(tag)
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(
                modifier = Modifier.weight(1f).semantics(mergeDescendants = true) {}
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(text = name, style = MaterialTheme.typography.bodyMedium, maxLines = 2)
            }
            val openLabel = stringResource(R.string.conversation_open_named, name)
            AicaaTextButton(
                onClick = onOpen,
                modifier = Modifier.semantics { contentDescription = openLabel }
            ) { Text(stringResource(R.string.conversation_open)) }
        }
    }
}

@Composable
private fun Composer(state: ConversationUiState, actions: ConversationActions) {
    val context = LocalContext.current
    var menuOpen by remember { mutableStateOf(false) }
    fun describe(uris: List<Uri>, image: Boolean): List<PendingAttachment> = uris.map { uri ->
        val name = runCatching {
            val columns = arrayOf(OpenableColumns.DISPLAY_NAME)
            context.contentResolver.query(uri, columns, null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull() ?: uri.lastPathSegment.orEmpty()
        PendingAttachment(
            uri = uri.toString(),
            displayName = name,
            mimeType = runCatching { context.contentResolver.getType(uri) }.getOrNull(),
            isImage = image
        )
    }
    val photoPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(MAX_ATTACHMENTS)
    ) { uris -> if (uris.isNotEmpty()) actions.onAddAttachments(describe(uris, image = true)) }
    val documentPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris -> if (uris.isNotEmpty()) actions.onAddAttachments(describe(uris, image = false)) }

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            if (state.correctingKey != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth().testTag("composer_correcting")
                ) {
                    Text(
                        text = if (state.activeTurn != null) {
                            stringResource(R.string.conversation_correcting_active)
                        } else {
                            stringResource(R.string.conversation_correcting)
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f)
                    )
                    AicaaTextButton(onClick = actions.onCancelCorrection) {
                        Text(stringResource(R.string.core_chat_cancel))
                    }
                }
            }
            if (state.attachments.isNotEmpty()) {
                Column(
                    modifier = Modifier.fillMaxWidth().testTag("composer_attachments"),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    state.attachments.forEach { attachment ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = (
                                    if (attachment.isImage) {
                                        stringResource(R.string.conversation_image)
                                    } else {
                                        stringResource(R.string.conversation_document)
                                    }
                                    ) + " · " + attachment.displayName,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                modifier = Modifier.weight(1f)
                            )
                            IconButton(onClick = { actions.onRemoveAttachment(attachment.uri) }) {
                                Icon(
                                    Icons.Filled.Close,
                                    contentDescription = stringResource(
                                        R.string.conversation_remove_attachment
                                    )
                                )
                            }
                        }
                    }
                    if (!state.attachmentsEnabled) {
                        Text(
                            text = stringResource(R.string.conversation_attachments_unavailable),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.testTag("composer_attachments_unavailable")
                        )
                    }
                    state.attachmentError?.let { name ->
                        Text(
                            text = stringResource(R.string.conversation_attachment_failed, name),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.testTag("composer_attachment_failed")
                        )
                    }
                }
            }
            if (state.activeTurn != null && state.correctingKey == null) {
                Text(
                    text = stringResource(R.string.conversation_one_at_a_time),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 4.dp).testTag("composer_one_at_a_time")
                )
            }
            Row(verticalAlignment = Alignment.Bottom) {
                if (state.attachmentsEnabled) {
                    Box {
                        IconButton(
                            onClick = { menuOpen = true },
                            modifier = Modifier.testTag("composer_attach")
                        ) {
                            Icon(
                                Icons.Filled.Add,
                                contentDescription = stringResource(R.string.conversation_attach)
                            )
                        }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(
                                text = { Text(stringResource(R.string.conversation_attach_photo)) },
                                onClick = {
                                    menuOpen = false
                                    photoPicker.launch(
                                        PickVisualMediaRequest(
                                            ActivityResultContracts.PickVisualMedia.ImageOnly
                                        )
                                    )
                                }
                            )
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        stringResource(R.string.conversation_attach_document)
                                    )
                                },
                                onClick = {
                                    menuOpen = false
                                    documentPicker.launch(arrayOf("*/*"))
                                }
                            )
                        }
                    }
                }
                val composerLabel = stringResource(R.string.conversation_placeholder)
                OutlinedTextField(
                    value = state.draft,
                    onValueChange = actions.onDraftChanged,
                    placeholder = { Text(composerLabel) },
                    shape = MaterialTheme.shapes.extraLarge,
                    maxLines = 6,
                    isError = state.draftTooLong,
                    supportingText = if (state.draft.length > COUNTER_FROM) {
                        {
                            Text(
                                text = stringResource(
                                    R.string.conversation_counter,
                                    state.draft.length,
                                    ConversationUiState.MESSAGE_MAX
                                ),
                                modifier = Modifier.testTag("composer_counter")
                            )
                        }
                    } else {
                        null
                    },
                    modifier = Modifier
                        .weight(1f)
                        .testTag("composer_input")
                        .semantics { contentDescription = composerLabel }
                )
                Spacer(Modifier.size(8.dp))
                val sendLabel = stringResource(R.string.conversation_send)
                FilledIconButton(
                    onClick = actions.onSend,
                    enabled = state.canSend,
                    modifier = Modifier
                        .padding(bottom = 4.dp)
                        .size(48.dp)
                        .testTag("composer_send")
                        .semantics { contentDescription = sendLabel }
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null)
                }
            }
        }
    }
}

private const val MAX_ATTACHMENTS = 10
private const val COUNTER_FROM = 1_500
