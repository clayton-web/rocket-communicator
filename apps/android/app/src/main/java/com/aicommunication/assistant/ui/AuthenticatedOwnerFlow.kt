package com.aicommunication.assistant.ui

import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.aicommunication.assistant.AicaaApplication
import com.aicommunication.assistant.capture.CaptureUiState
import com.aicommunication.assistant.capture.TaskCaptureViewModel
import com.aicommunication.assistant.capture.returnsToSourceSurface
import com.aicommunication.assistant.contracts.models.Session
import com.aicommunication.assistant.core.CoreChatScreen
import com.aicommunication.assistant.core.CoreOwnerRepository
import com.aicommunication.assistant.core.conversation.ConversationBanner
import com.aicommunication.assistant.core.conversation.ConversationUiState
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.messages.CommunicationsAttentionViewModel
import com.aicommunication.assistant.messages.MessagesIntakeViewModel
import com.aicommunication.assistant.network.ApiConfig
import com.aicommunication.assistant.owner.DeviceOwnerSigner
import com.aicommunication.assistant.owner.OwnerKeyReenrollmentRequired
import com.aicommunication.assistant.tasks.GmailIntakeViewModel
import com.aicommunication.assistant.tasks.TaskDetailViewModel
import com.aicommunication.assistant.tasks.TaskHandoffViewModel
import com.aicommunication.assistant.tasks.TaskListViewModel
import com.aicommunication.assistant.ui.conversation.ActivityScreen
import com.aicommunication.assistant.ui.conversation.ConversationActions
import com.aicommunication.assistant.ui.conversation.ConversationScreen
import com.aicommunication.assistant.ui.conversation.rememberVoiceSession

private enum class AuthenticatedDestination {
    Conversation,
    Activity,
    Shell,
    Capture,
    GmailIntake,
    MessagesIntake,
    CommunicationsAttention,
    TaskList,
    TaskDetail,
    Assign,
    CoreChat
}

@Composable
fun AuthenticatedOwnerFlow(
    session: Session,
    signingOut: Boolean,
    onSignOut: () -> Unit,
    apiConfig: ApiConfig,
    captureViewModel: TaskCaptureViewModel,
    messagesIntakeViewModel: MessagesIntakeViewModel,
    communicationsAttentionViewModel: CommunicationsAttentionViewModel? = null,
    gmailIntakeViewModel: GmailIntakeViewModel,
    taskListViewModel: TaskListViewModel,
    taskDetailViewModel: TaskDetailViewModel,
    taskHandoffViewModel: TaskHandoffViewModel,
    modifier: Modifier = Modifier,
    conversationViewModel: ConversationViewModel? = null,
    startWithConversation: Boolean = true
) {
    // rc4: the app opens straight into the conversation. The earlier menu is one tap away.
    var destination by rememberSaveable {
        mutableStateOf(
            if (startWithConversation) {
                AuthenticatedDestination.Conversation
            } else {
                AuthenticatedDestination.Shell
            }
        )
    }
    var activeTaskId by rememberSaveable { mutableStateOf<String?>(null) }
    var detailReturn by rememberSaveable { mutableStateOf(AuthenticatedDestination.TaskList.name) }
    var assignReturn by rememberSaveable {
        mutableStateOf(
            AuthenticatedDestination.TaskDetail.name
        )
    }
    var captureReturn by rememberSaveable {
        mutableStateOf(AuthenticatedDestination.Shell.name)
    }
    val context = LocalContext.current
    var ownerSpki by remember { mutableStateOf<String?>(null) }
    var ownerKeyNotice by remember { mutableStateOf<String?>(null) }
    var ownerNeedsReenroll by remember { mutableStateOf(false) }

    fun refreshOwnerKey() {
        val activity = context as? Activity ?: return
        try {
            val snapshot = DeviceOwnerSigner(activity).loadSnapshot()
            ownerSpki = snapshot.spkiPem
            ownerKeyNotice = snapshot.message
            ownerNeedsReenroll = snapshot.needsReenrollment
        } catch (error: OwnerKeyReenrollmentRequired) {
            ownerSpki = null
            ownerKeyNotice = error.message
            ownerNeedsReenroll = true
        }
    }

    LaunchedEffect(Unit) {
        refreshOwnerKey()
    }

    val captureState by captureViewModel.uiState.collectAsState()
    val openApprovedTaskId by captureViewModel.openApprovedTaskId.collectAsState()
    val messagesIntakeState by messagesIntakeViewModel.uiState.collectAsState()
    val gmailIntakeState by gmailIntakeViewModel.uiState.collectAsState()
    val openGmailReviewResult by gmailIntakeViewModel.openReviewResult.collectAsState()
    val openMessagesReviewResult by messagesIntakeViewModel.openReviewResult.collectAsState()
    val listState by taskListViewModel.uiState.collectAsState()
    val detailState by taskDetailViewModel.uiState.collectAsState()
    val handoffState by taskHandoffViewModel.uiState.collectAsState()

    LaunchedEffect(openApprovedTaskId) {
        val taskId = openApprovedTaskId ?: return@LaunchedEffect
        activeTaskId = taskId
        detailReturn = AuthenticatedDestination.Capture.name
        destination = AuthenticatedDestination.TaskDetail
        captureViewModel.consumeOpenApprovedTask()
    }

    LaunchedEffect(openGmailReviewResult) {
        val result = openGmailReviewResult ?: return@LaunchedEffect
        captureViewModel.presentGmailReview(result.sourceText, result.proposals)
        captureReturn = AuthenticatedDestination.GmailIntake.name
        destination = AuthenticatedDestination.Capture
        gmailIntakeViewModel.consumeReviewResult()
    }

    LaunchedEffect(openMessagesReviewResult) {
        val result = openMessagesReviewResult ?: return@LaunchedEffect
        captureViewModel.presentMessagesReview(result.sourceText, result.proposals)
        captureReturn = AuthenticatedDestination.MessagesIntake.name
        destination = AuthenticatedDestination.Capture
        messagesIntakeViewModel.consumeReviewResult()
    }

    LaunchedEffect(destination, conversationViewModel) {
        conversationViewModel?.setConversationVisible(
            destination == AuthenticatedDestination.Conversation
        )
    }

    LaunchedEffect(destination, activeTaskId) {
        when (destination) {
            // Surfaces an unresolved capture after process death; never resends it.
            AuthenticatedDestination.Capture -> captureViewModel.restorePending()
            AuthenticatedDestination.GmailIntake -> gmailIntakeViewModel.load()
            AuthenticatedDestination.MessagesIntake -> messagesIntakeViewModel.refreshAccess()
            AuthenticatedDestination.TaskList -> taskListViewModel.load()
            AuthenticatedDestination.TaskDetail ->
                activeTaskId?.let { taskDetailViewModel.load(it) }
            AuthenticatedDestination.Assign ->
                activeTaskId?.let { taskHandoffViewModel.load(it) }
            else -> Unit
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    var hostStopped by remember { mutableStateOf(false) }
    DisposableEffect(lifecycleOwner, conversationViewModel) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    hostStopped = true
                    conversationViewModel?.onActivityStopped()
                }
                Lifecycle.Event.ON_RESUME -> {
                    hostStopped = false
                    conversationViewModel?.onResume()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Network changes: when a validated network returns, reload or recheck (never resend).
    DisposableEffect(context, conversationViewModel) {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(
                network: Network,
                capabilities: NetworkCapabilities
            ) {
                if (capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    mainHandler.post { conversationViewModel?.onNetworkAvailable() }
                }
            }
        }
        val registered = manager != null && runCatching {
            manager.registerDefaultNetworkCallback(callback)
        }.isSuccess
        onDispose {
            if (registered) runCatching { manager?.unregisterNetworkCallback(callback) }
        }
    }

    BackHandler(
        enabled = destination == AuthenticatedDestination.Activity ||
            destination == AuthenticatedDestination.Shell ||
            destination == AuthenticatedDestination.CoreChat
    ) {
        destination = when (destination) {
            AuthenticatedDestination.Shell, AuthenticatedDestination.CoreChat ->
                AuthenticatedDestination.Activity
            else -> AuthenticatedDestination.Conversation
        }
    }

    when (destination) {
        AuthenticatedDestination.Conversation -> {
            val activity = context as? Activity
            if (conversationViewModel == null) {
                ConversationScreen(
                    state = ConversationUiState(banner = ConversationBanner.NotConfigured),
                    actions = ConversationActions(
                        onOpenActivity = { destination = AuthenticatedDestination.Activity }
                    ),
                    modifier = modifier
                )
            } else {
                LaunchedEffect(conversationViewModel) { conversationViewModel.start() }
                val conversationState by conversationViewModel.state.collectAsState()
                val attachmentUriHandler = LocalUriHandler.current
                LaunchedEffect(conversationViewModel) {
                    conversationViewModel.openAttachmentUrls.collect { url ->
                        runCatching { attachmentUriHandler.openUri(url) }
                    }
                }
                val voice = rememberVoiceSession(
                    conversation = conversationState,
                    viewModel = conversationViewModel,
                    conversationVisible = true,
                    hostStopped = hostStopped
                )
                ConversationScreen(
                    state = conversationState,
                    actions = conversationActions(conversationViewModel) {
                        destination = AuthenticatedDestination.Activity
                    },
                    modifier = modifier,
                    signer = activity?.let { DeviceOwnerSigner(it) },
                    voice = voice.state,
                    voiceActions = voice.actions
                )
            }
        }
        AuthenticatedDestination.Activity -> {
            val recent = conversationViewModel?.state?.collectAsState()?.value?.recent.orEmpty()
            ActivityScreen(
                recent = recent,
                onBack = { destination = AuthenticatedDestination.Conversation },
                onOpenRequest = { id ->
                    conversationViewModel?.openThread(id)
                    destination = AuthenticatedDestination.Conversation
                },
                onNewConversation = {
                    conversationViewModel?.newConversation()
                    destination = AuthenticatedDestination.Conversation
                },
                onOpenTools = { destination = AuthenticatedDestination.Shell },
                onOpenDiagnostics = { destination = AuthenticatedDestination.CoreChat },
                modifier = modifier
            )
        }
        AuthenticatedDestination.Shell ->
            AuthenticatedShellScreen(
                session = session,
                signingOut = signingOut,
                onCapture = {
                    captureReturn = AuthenticatedDestination.Shell.name
                    destination = AuthenticatedDestination.Capture
                },
                onGmail = { destination = AuthenticatedDestination.GmailIntake },
                onMessages = { destination = AuthenticatedDestination.MessagesIntake },
                onAttention = {
                    communicationsAttentionViewModel?.refresh()
                    destination = AuthenticatedDestination.CommunicationsAttention
                },
                onTasks = { destination = AuthenticatedDestination.TaskList },
                onCore = { destination = AuthenticatedDestination.Conversation },
                onSignOut = onSignOut,
                ownerSpki = ownerSpki,
                ownerKeyNotice = ownerKeyNotice,
                onReenrollOwnerKey = if (ownerNeedsReenroll) {
                    {
                        val activity = context as? Activity
                        if (activity != null) {
                            try {
                                DeviceOwnerSigner(activity).reenroll()
                            } catch (_: Exception) {
                                Unit
                            }
                        }
                        refreshOwnerKey()
                    }
                } else {
                    null
                },
                modifier = modifier
            )
        AuthenticatedDestination.CoreChat -> {
            val application = context.applicationContext as? AicaaApplication
            if (application == null) {
                androidx.compose.material3.Text(text = "Core is unavailable in this process.")
            } else {
                val activity = context as? Activity
                CoreChatScreen(
                    repository = CoreOwnerRepository(application.ownerApiExecutor),
                    onBack = { destination = AuthenticatedDestination.Activity },
                    modifier = modifier,
                    signer = activity?.let { DeviceOwnerSigner(it) }
                )
            }
        }
        // Manual capture proposes and creates no Task. Accept may later open Task detail.
        // Edit and Dismiss stay on this capture result.
        AuthenticatedDestination.Capture ->
            TaskCaptureScreen(
                state = captureState,
                onDraftChanged = captureViewModel::onDraftChanged,
                onSave = captureViewModel::save,
                onRetry = captureViewModel::retry,
                onDiscard = captureViewModel::discard,
                onRephrase = captureViewModel::rephrase,
                onCaptureAnother = {
                    val origin = (captureState as? CaptureUiState.Proposals)?.origin
                    if (origin?.returnsToSourceSurface == true) {
                        captureViewModel.onLeaveCapture()
                        destination =
                            runCatching { AuthenticatedDestination.valueOf(captureReturn) }
                                .getOrDefault(AuthenticatedDestination.Shell)
                    } else {
                        captureViewModel.captureAnother()
                    }
                },
                onDone = {
                    val origin = (captureState as? CaptureUiState.Proposals)?.origin
                    captureViewModel.onLeaveCapture()
                    destination =
                        if (origin?.returnsToSourceSurface == true) {
                            runCatching { AuthenticatedDestination.valueOf(captureReturn) }
                                .getOrDefault(AuthenticatedDestination.Shell)
                        } else {
                            AuthenticatedDestination.Shell
                        }
                },
                onOpenAccept = captureViewModel::openAccept,
                onCancelAccept = captureViewModel::cancelAccept,
                onSelectOwnerResponsibility = captureViewModel::selectOwnerResponsibility,
                onSelectRecipientResponsibility = captureViewModel::selectRecipientResponsibility,
                onConfirmAccept = captureViewModel::confirmAccept,
                onRetryAcceptRecipients = captureViewModel::retryAcceptRecipients,
                onRetryAcceptRecovery = captureViewModel::retryAcceptRecovery,
                onOpenEdit = captureViewModel::openEdit,
                onCancelEdit = captureViewModel::cancelEdit,
                onUpdateEditPoint = captureViewModel::updateEditPoint,
                onSaveEdit = captureViewModel::saveEdit,
                onOpenDismiss = captureViewModel::openDismiss,
                onCancelDismiss = captureViewModel::cancelDismiss,
                onConfirmDismiss = captureViewModel::confirmDismiss,
                modifier = modifier
            )
        AuthenticatedDestination.CommunicationsAttention -> {
            val attentionViewModel = communicationsAttentionViewModel
            if (attentionViewModel == null) {
                destination = AuthenticatedDestination.Shell
            } else {
                val items by attentionViewModel.items.collectAsState()
                val error by attentionViewModel.error.collectAsState()
                CommunicationsAttentionScreen(
                    items = items,
                    error = error,
                    onKeep = { attentionViewModel.decide(it, "keep") },
                    onLater = { attentionViewModel.decide(it, "later") },
                    onDismiss = { attentionViewModel.decide(it, "dismiss") },
                    onRefresh = attentionViewModel::refresh,
                    onBack = { destination = AuthenticatedDestination.Shell },
                    modifier = modifier
                )
            }
        }
        AuthenticatedDestination.MessagesIntake ->
            MessagesIntakeScreen(
                state = messagesIntakeState,
                onBack = { destination = AuthenticatedDestination.Shell },
                onOpenNotificationAccess = {
                    context.startActivity(messagesIntakeViewModel.accessSettingsIntent())
                },
                onRefreshAccess = messagesIntakeViewModel::refreshAccess,
                onSelect = messagesIntakeViewModel::select,
                onReview = messagesIntakeViewModel::reviewWithRocket,
                onAutomaticIntakeChanged = messagesIntakeViewModel::setAutomaticIntakeEnabled,
                modifier = modifier
            )
        AuthenticatedDestination.GmailIntake ->
            GmailIntakeScreen(
                state = gmailIntakeState,
                onBack = { destination = AuthenticatedDestination.Shell },
                onSelect = gmailIntakeViewModel::select,
                onReview = gmailIntakeViewModel::reviewWithRocket,
                onExclude = gmailIntakeViewModel::excludeSender,
                onUndoExclude = gmailIntakeViewModel::undoExcludeSender,
                onRetry = gmailIntakeViewModel::load,
                onRefresh = gmailIntakeViewModel::refresh,
                onLoadMore = gmailIntakeViewModel::loadMore,
                onKeep = gmailIntakeViewModel::keepSelected,
                onLater = gmailIntakeViewModel::laterSelected,
                onDismiss = gmailIntakeViewModel::dismissSelected,
                onCorrect = gmailIntakeViewModel::correctSelected,
                onOpenAttachment = gmailIntakeViewModel::openAttachment,
                onSuggestedReplyChange = gmailIntakeViewModel::updateSuggestedReply,
                onReplyRecipientChange = gmailIntakeViewModel::updateReplyRecipient,
                onInstructionChange = gmailIntakeViewModel::updateReplyInstruction,
                onSuggestReply = gmailIntakeViewModel::suggestReply,
                onRegenerateReply = gmailIntakeViewModel::regenerateSuggestedReply,
                onSendReply = gmailIntakeViewModel::sendSuggestedReply,
                onForwardRecipientChange = gmailIntakeViewModel::updateForwardRecipient,
                onForwardIntroChange = gmailIntakeViewModel::updateForwardIntro,
                onPrepareForward = { gmailIntakeViewModel.prepareForward(false) },
                onPrepareInvoiceForward = { gmailIntakeViewModel.prepareForward(true) },
                onSendForward = gmailIntakeViewModel::sendPreparedForward,
                modifier = modifier
            )
        AuthenticatedDestination.TaskList ->
            TaskListScreen(
                state = listState,
                onBack = { destination = AuthenticatedDestination.Shell },
                onOpenTask = { id ->
                    activeTaskId = id
                    detailReturn = AuthenticatedDestination.TaskList.name
                    destination = AuthenticatedDestination.TaskDetail
                },
                onCapture = {
                    captureReturn = AuthenticatedDestination.Shell.name
                    destination = AuthenticatedDestination.Capture
                },
                onRetry = taskListViewModel::load,
                onRefresh = taskListViewModel::refresh,
                onLoadMore = taskListViewModel::loadMore,
                modifier = modifier
            )
        AuthenticatedDestination.TaskDetail ->
            TaskDetailScreen(
                state = detailState,
                onBack = {
                    destination =
                        runCatching { AuthenticatedDestination.valueOf(detailReturn) }
                            .getOrDefault(AuthenticatedDestination.Shell)
                },
                onRetry = { activeTaskId?.let(taskDetailViewModel::load) },
                onStart = taskDetailViewModel::start,
                onWaiting = taskDetailViewModel::waiting,
                onResume = taskDetailViewModel::resume,
                onComplete = taskDetailViewModel::complete,
                onDismiss = taskDetailViewModel::dismiss,
                onAssign = {
                    assignReturn = AuthenticatedDestination.TaskDetail.name
                    destination = AuthenticatedDestination.Assign
                },
                onReturnToOwner = taskDetailViewModel::returnToOwner,
                onSetDueDate = taskDetailViewModel::setDueDate,
                onClearDueDate = taskDetailViewModel::clearDueDate,
                onSetAdvanceEnabled = taskDetailViewModel::setAdvanceEnabled,
                onNoteChanged = taskDetailViewModel::onNoteDraftChanged,
                onSaveNote = taskDetailViewModel::addNote,
                modifier = modifier
            )
        AuthenticatedDestination.Assign ->
            AssignScreen(
                state = handoffState,
                onBack = {
                    destination =
                        runCatching { AuthenticatedDestination.valueOf(assignReturn) }
                            .getOrDefault(AuthenticatedDestination.TaskDetail)
                },
                onRetryLoad = { activeTaskId?.let(taskHandoffViewModel::load) },
                onSelectRecipient = taskHandoffViewModel::selectRecipient,
                onOpenConfirm = taskHandoffViewModel::openConfirm,
                onCloseConfirm = taskHandoffViewModel::closeConfirm,
                onConfirm = taskHandoffViewModel::confirmHandoff,
                onRetryHandoff = taskHandoffViewModel::retryOrCheck,
                onOpenGmailSetup = {
                    taskHandoffViewModel.markReconsentPending()
                    val taskPath = activeTaskId?.let { "/tasks/$it" } ?: "/tasks"
                    val url = apiConfig.url(taskPath)
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                },
                onCreateNameChanged = taskHandoffViewModel::onCreateNameChanged,
                onCreateEmailChanged = taskHandoffViewModel::onCreateEmailChanged,
                onCreateRecipient = taskHandoffViewModel::createRecipient,
                modifier = modifier
            )
    }
}

private fun conversationActions(viewModel: ConversationViewModel, onOpenActivity: () -> Unit) =
    ConversationActions(
        onDraftChanged = viewModel::onDraftChanged,
        onSend = viewModel::send,
        onCancel = viewModel::cancel,
        onRetry = viewModel::retry,
        onDiscardUnsent = viewModel::discardUnsent,
        onCorrect = viewModel::startCorrection,
        onCancelCorrection = viewModel::cancelCorrection,
        onCheckAgain = viewModel::refresh,
        onLoadOlder = viewModel::loadOlder,
        onReload = viewModel::load,
        onNewConversation = viewModel::newConversation,
        onOpenConversations = viewModel::openConversations,
        onCloseConversations = viewModel::closeConversations,
        onOpenConversation = viewModel::openThread,
        onOpenActivity = onOpenActivity,
        onApprovalSigningStarted = viewModel::approvalSigningStarted,
        onApprovalSigned = viewModel::confirmApproval,
        onApprovalSigningFailed = viewModel::approvalSigningFailed,
        onReject = viewModel::rejectApproval,
        onAddAttachments = viewModel::addAttachments,
        onRemoveAttachment = viewModel::removeAttachment,
        onOpenAttachment = viewModel::openAttachment,
        onDismissBanner = viewModel::dismissBanner
    )

private val mainHandler = Handler(Looper.getMainLooper())
