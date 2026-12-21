package com.aicommunication.assistant.tasks

import android.app.Application
import androidx.annotation.StringRes
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.aicommunication.assistant.R
import com.aicommunication.assistant.contracts.models.ErrorCode
import com.aicommunication.assistant.network.OwnerApiResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Owner Gmail intake and explicit Review with Rocket (S7, D161 / D179).
 *
 * Intake lists currently reviewable Gmail occurrences. Review POSTs the selected
 * `communicationEventId` with a frozen Idempotency-Key held in this ViewModel for the current
 * attempt. Successful 0..N proposals are handed to the existing S5 capture proposal surface.
 * Review itself creates no Task.
 */
class GmailIntakeViewModel(
    application: Application,
    private val repository: GmailOwnerRepository,
    private val onSessionInvalidated: () -> Unit
) : AndroidViewModel(application) {
    private val _uiState = MutableStateFlow<GmailIntakeUiState>(GmailIntakeUiState.Loading)
    val uiState: StateFlow<GmailIntakeUiState> = _uiState.asStateFlow()

    private val _openReviewResult = MutableStateFlow<GmailReviewReady?>(null)
    val openReviewResult: StateFlow<GmailReviewReady?> = _openReviewResult.asStateFlow()

    /**
     * In-memory retry identity for the current explicit Review with Rocket attempt. Survives
     * configuration change with this ViewModel; a new Owner review action mints a new key.
     */
    private var pendingAttempt: GmailReviewAttempt? = null
    private var reviewGuard = false
    private val sendKeys =
        application.getSharedPreferences("gmail_ei_send_keys", android.content.Context.MODE_PRIVATE)

    fun load() {
        if ((_uiState.value as? GmailIntakeUiState.Ready)?.reviewing == true) return
        if ((_uiState.value as? GmailIntakeUiState.Ready)?.excluding == true) return
        viewModelScope.launch {
            _uiState.value = GmailIntakeUiState.Loading
            applyListResult(loadReviewPage())
        }
    }

    fun refresh() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return load()
        if (current.reviewing || current.excluding) return
        viewModelScope.launch {
            _uiState.value =
                current.copy(
                    refreshing = true,
                    errorMessage = null,
                    connectivityIssue = false
                )
            when (val result = loadReviewPage()) {
                is ReviewPage.Ready ->
                    _uiState.value =
                        current.copy(
                            items = result.items,
                            nextCursor = result.nextCursor,
                            selectedId =
                            current.selectedId?.takeIf { id ->
                                result.items.any { it.id == id }
                            },
                            refreshing = false,
                            errorMessage = null,
                            connectivityIssue = false,
                            emailIntelligenceEnabled = result.emailIntelligenceEnabled,
                            sendingEnabled = result.sendingEnabled,
                            history = emptyList(),
                            attachments = emptyList(),
                            attachmentPreview = null
                        )
                ReviewPage.Unauthorized -> onSessionInvalidated()
                ReviewPage.Connectivity ->
                    _uiState.value =
                        current.copy(
                            refreshing = false,
                            errorMessage = string(R.string.error_connectivity),
                            connectivityIssue = true
                        )
                is ReviewPage.Failed ->
                    _uiState.value =
                        current.copy(
                            refreshing = false,
                            errorMessage = result.message
                        )
            }
        }
    }

    fun loadMore() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val cursor = current.nextCursor ?: return
        if (current.loadingMore || current.reviewing || current.excluding) return
        viewModelScope.launch {
            _uiState.value = current.copy(loadingMore = true, errorMessage = null)
            when (
                val result =
                    loadReviewPage(
                        cursor = cursor,
                        emailIntelligence = current.emailIntelligenceEnabled
                    )
            ) {
                is ReviewPage.Ready ->
                    _uiState.value =
                        current.copy(
                            items = current.items + result.items,
                            nextCursor = result.nextCursor,
                            loadingMore = false,
                            errorMessage = null
                        )
                ReviewPage.Unauthorized -> onSessionInvalidated()
                ReviewPage.Connectivity ->
                    _uiState.value =
                        current.copy(
                            loadingMore = false,
                            errorMessage = string(R.string.error_connectivity),
                            connectivityIssue = true
                        )
                is ReviewPage.Failed ->
                    _uiState.value =
                        current.copy(
                            loadingMore = false,
                            errorMessage = result.message
                        )
            }
        }
    }

    fun select(id: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        if (current.reviewing || current.excluding) return
        if (current.items.none { it.id == id }) return
        if (pendingAttempt?.communicationEventId != id) {
            pendingAttempt = null
        }
        _uiState.value =
            current.copy(
                selectedId = id,
                reviewError = null,
                reviewConnectivityIssue = false,
                canRetryReview = false,
                history = emptyList(),
                attachments = emptyList(),
                attachmentPreview = null,
                suggestedReply = "",
                suggestedReplyOriginal = "",
                replyRecipient = "",
                preparedReplyRecipient = "",
                suggestionSource = "",
                replyInstruction = "",
                invoiceLikely = false,
                accountingRecipient = null,
                forwardRecipient = "",
                forwardIntro = "",
                forwardIntroOriginal = "",
                forwardPreview = null,
                forwardKind = "forward",
                sendMessage = null,
                drafting = false
            )
        if (current.emailIntelligenceEnabled) {
            loadSelectedConversation(id)
        }
    }

    fun updateSuggestedReply(value: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value = current.copy(suggestedReply = value)
    }

    fun updateReplyRecipient(value: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value = current.copy(replyRecipient = value)
    }

    fun updateReplyInstruction(value: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value = current.copy(replyInstruction = value)
    }

    fun updateForwardRecipient(value: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value = current.copy(forwardRecipient = value, forwardPreview = null)
    }

    fun updateForwardIntro(value: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value = current.copy(forwardIntro = value, forwardPreview = null)
    }

    fun suggestReply() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.emailIntelligenceEnabled || current.drafting) return
        _uiState.value = current.copy(drafting = true, errorMessage = null)
        viewModelScope.launch {
            when (val result = repository.getEmailIntelligenceSuggestedReply(selectedId)) {
                is OwnerApiResult.Success -> applySuggestedReply(selectedId, result.value)
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(drafting = false)
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            drafting = false,
                            errorMessage = string(R.string.gmail_ei_reply_error)
                        )
                }
            }
        }
    }

    fun regenerateSuggestedReply() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.emailIntelligenceEnabled || current.drafting) return
        _uiState.value = current.copy(drafting = true, errorMessage = null)
        viewModelScope.launch {
            when (
                val result =
                    repository.regenerateEmailIntelligenceSuggestedReply(
                        selectedId,
                        current.replyInstruction
                    )
            ) {
                is OwnerApiResult.Success -> applySuggestedReply(selectedId, result.value)
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(drafting = false)
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            drafting = false,
                            errorMessage = string(R.string.gmail_ei_reply_error)
                        )
                }
            }
        }
    }

    fun sendSuggestedReply() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canSendReply) return
        _uiState.value = current.copy(sending = true, sendMessage = null, errorMessage = null)
        viewModelScope.launch {
            when (
                val result =
                    repository.sendEmailIntelligenceReply(
                        communicationEventId = selectedId,
                        body = current.suggestedReply,
                        suggestedBody = current.suggestedReplyOriginal,
                        toAddress = current.replyRecipient,
                        preparedToAddress = current.preparedReplyRecipient,
                        idempotencyKey =
                        sendAttemptKey(
                            selectedId,
                            "reply",
                            "${current.replyRecipient}\n${current.suggestedReply}"
                        )
                    )
            ) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    if (result.value.status == "accepted") {
                        clearSendAttemptKey(
                            selectedId,
                            "reply",
                            "${current.replyRecipient}\n${current.suggestedReply}"
                        )
                        _uiState.value =
                            ready.copy(
                                sending = false,
                                sendMessage = string(R.string.gmail_ei_reply_sent)
                            )
                    } else {
                        applySendOutcome(
                            ready = ready,
                            eventId = selectedId,
                            kind = "reply",
                            fingerprint = "${current.replyRecipient}\n${current.suggestedReply}",
                            definiteFailure = result.value.status == "failed",
                            failedMessage = string(R.string.gmail_ei_reply_failed)
                        )
                    }
                }
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(sending = false)
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    val fingerprint = "${current.replyRecipient}\n${current.suggestedReply}"
                    if (isRecipientReviewFailure(result)) {
                        clearSendAttemptKey(selectedId, "reply", fingerprint)
                        _uiState.value =
                            ready.copy(
                                sending = false,
                                errorMessage = (result as OwnerApiResult.HttpError).message
                            )
                    } else {
                        applySendOutcome(
                            ready = ready,
                            eventId = selectedId,
                            kind = "reply",
                            fingerprint = fingerprint,
                            definiteFailure = isDefiniteSendFailure(result),
                            failedMessage = string(R.string.gmail_ei_reply_failed)
                        )
                    }
                }
            }
        }
    }

    fun prepareForward(invoice: Boolean) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canPrepareForward) return
        val kind = if (invoice) "invoice_forward" else "forward"
        viewModelScope.launch {
            when (
                val result =
                    repository.prepareEmailIntelligenceForward(
                        communicationEventId = selectedId,
                        kind = kind,
                        recipientEmail = current.forwardRecipient.ifBlank { null },
                        ownerIntro = current.forwardIntro.ifBlank { null }
                    )
            ) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    if (ready.selectedId != selectedId) return@launch
                    _uiState.value =
                        ready.copy(
                            forwardKind = result.value.kind,
                            forwardRecipient =
                            result.value.recipientEmail
                                ?: ready.forwardRecipient.ifBlank {
                                    result.value.accountingRecipient.orEmpty()
                                },
                            forwardIntro = result.value.ownerIntro,
                            forwardIntroOriginal = result.value.ownerIntro,
                            forwardPreview = result.value.previewText,
                            invoiceLikely = result.value.invoiceLikely,
                            accountingRecipient = result.value.accountingRecipient
                        )
                }
                OwnerApiResult.Unauthorized -> onSessionInvalidated()
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(errorMessage = string(R.string.gmail_ei_forward_error))
                }
            }
        }
    }

    fun sendPreparedForward() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canSendForward) return
        _uiState.value = current.copy(sending = true, sendMessage = null, errorMessage = null)
        viewModelScope.launch {
            when (
                val result =
                    repository.sendEmailIntelligenceForward(
                        communicationEventId = selectedId,
                        kind = current.forwardKind,
                        recipientEmail = current.forwardRecipient,
                        ownerIntro = current.forwardIntro,
                        suggestedIntro = current.forwardIntroOriginal,
                        idempotencyKey =
                        sendAttemptKey(
                            selectedId,
                            current.forwardKind,
                            "${current.forwardRecipient}\n${current.forwardIntro}"
                        )
                    )
            ) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    if (result.value.status == "accepted") {
                        clearSendAttemptKey(
                            selectedId,
                            current.forwardKind,
                            "${current.forwardRecipient}\n${current.forwardIntro}"
                        )
                        _uiState.value =
                            ready.copy(
                                sending = false,
                                sendMessage = string(R.string.gmail_ei_forward_sent)
                            )
                    } else {
                        applySendOutcome(
                            ready = ready,
                            eventId = selectedId,
                            kind = current.forwardKind,
                            fingerprint = "${current.forwardRecipient}\n${current.forwardIntro}",
                            definiteFailure = result.value.status == "failed",
                            failedMessage = string(R.string.gmail_ei_forward_failed)
                        )
                    }
                }
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(sending = false)
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    applySendOutcome(
                        ready = ready,
                        eventId = selectedId,
                        kind = current.forwardKind,
                        fingerprint = "${current.forwardRecipient}\n${current.forwardIntro}",
                        definiteFailure = isDefiniteSendFailure(result),
                        failedMessage = string(R.string.gmail_ei_forward_failed)
                    )
                }
            }
        }
    }

    fun keepSelected() = decideSelected("keep", laterUntil = null)

    fun laterSelected() {
        val laterUntil =
            java.time.Instant.now().plusSeconds(24 * 60 * 60).toString()
        decideSelected("later", laterUntil)
    }

    fun dismissSelected() = decideSelected("dismiss", laterUntil = null)

    fun openAttachment(attachmentId: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.emailIntelligenceEnabled) return
        viewModelScope.launch {
            when (
                val result =
                    repository.downloadEmailIntelligenceAttachment(selectedId, attachmentId)
            ) {
                is OwnerApiResult.Success -> {
                    val preview =
                        result.value.toString(Charsets.UTF_8).take(4000).ifBlank {
                            string(R.string.gmail_ei_attachment_binary)
                        }
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(attachmentPreview = preview)
                }
                OwnerApiResult.Unauthorized -> onSessionInvalidated()
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(errorMessage = string(R.string.gmail_ei_attachment_error))
                }
            }
        }
    }

    /**
     * Starts or retries Review with Rocket for the selected message. The Idempotency-Key is
     * minted once per logical attempt and reused while that attempt's outcome is still ambiguous.
     */
    fun reviewWithRocket() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canReview && !current.canRetryReview) return
        if (current.reviewing || current.excluding || reviewGuard) return
        val selected = current.items.firstOrNull { it.id == selectedId } ?: return
        val attempt =
            pendingAttempt?.takeIf { it.communicationEventId == selectedId }
                ?: GmailReviewAttempt(
                    communicationEventId = selectedId,
                    idempotencyKey = GmailOwnerRepository.newIdempotencyKey()
                ).also { pendingAttempt = it }
        reviewGuard = true
        _uiState.value =
            current.copy(
                reviewing = true,
                reviewError = null,
                reviewConnectivityIssue = false,
                canRetryReview = false
            )
        viewModelScope.launch {
            val result =
                repository.createReview(
                    idempotencyKey = attempt.idempotencyKey,
                    communicationEventId = attempt.communicationEventId
                )
            handleReviewResult(selected, result)
            reviewGuard = false
        }
    }

    fun consumeReviewResult() {
        _openReviewResult.value = null
    }

    /**
     * Exclude the selected Gmail sender. The server is authoritative: items are removed only after
     * a successful exclusion response. Failure leaves the current intake list unchanged.
     */
    fun excludeSender() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canExclude) return
        val selected = current.items.firstOrNull { it.id == selectedId } ?: return
        _uiState.value =
            current.copy(
                excluding = true,
                excludeError = null,
                excludeSuccessMessage = null,
                errorMessage = null
            )
        viewModelScope.launch {
            when (val result = repository.excludeSender(selected.id)) {
                is OwnerApiResult.Success -> {
                    val remaining = current.items.filter { it.fromAddress != selected.fromAddress }
                    _uiState.value =
                        current.copy(
                            items = remaining,
                            selectedId = remaining.firstOrNull { it.id == selectedId }?.id,
                            excluding = false,
                            excludeError = null,
                            undoExclusionId = result.value.id,
                            excludeSuccessMessage = string(R.string.gmail_exclude_sender_done)
                        )
                    refreshAfterExclusion(result.value.id, selected.fromAddress)
                }
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            excluding = false,
                            excludeError = string(R.string.gmail_exclude_error_session)
                        )
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            excluding = false,
                            excludeError = excludeErrorMessage(result),
                            undoExclusionId = null,
                            excludeSuccessMessage = null
                        )
                }
            }
        }
    }

    fun undoExcludeSender() {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val exclusionId = current.undoExclusionId ?: return
        if (!current.canUndoExclude) return
        _uiState.value =
            current.copy(
                excluding = true,
                excludeError = null,
                errorMessage = null
            )
        viewModelScope.launch {
            when (val result = repository.removeSenderExclusion(exclusionId)) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            excluding = false,
                            undoExclusionId = null,
                            excludeSuccessMessage = null,
                            excludeError = null
                        )
                    refreshIntakeAfterUndo()
                }
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            excluding = false,
                            excludeError = string(R.string.gmail_exclude_error_session)
                        )
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            excluding = false,
                            excludeError = excludeErrorMessage(result)
                        )
                }
            }
        }
    }

    private suspend fun refreshAfterExclusion(exclusionId: String, fromAddress: String) {
        when (val result = loadReviewPage()) {
            is ReviewPage.Ready -> {
                val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
                _uiState.value =
                    current.copy(
                        items = result.items,
                        nextCursor = result.nextCursor,
                        selectedId =
                        current.selectedId?.takeIf { id ->
                            result.items.any { it.id == id }
                        },
                        undoExclusionId = exclusionId,
                        excludeSuccessMessage = current.excludeSuccessMessage,
                        refreshing = false,
                        errorMessage = null,
                        emailIntelligenceEnabled = result.emailIntelligenceEnabled,
                        sendingEnabled = result.sendingEnabled
                    )
            }
            ReviewPage.Unauthorized -> onSessionInvalidated()
            else -> {
                val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
                _uiState.value =
                    current.copy(
                        items = current.items.filter { it.fromAddress != fromAddress },
                        undoExclusionId = exclusionId
                    )
            }
        }
    }

    private suspend fun refreshIntakeAfterUndo() {
        when (val result = loadReviewPage()) {
            is ReviewPage.Ready -> {
                val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
                _uiState.value =
                    current.copy(
                        items = result.items,
                        nextCursor = result.nextCursor,
                        selectedId =
                        current.selectedId?.takeIf { id ->
                            result.items.any { it.id == id }
                        },
                        excluding = false,
                        refreshing = false,
                        errorMessage = null,
                        emailIntelligenceEnabled = result.emailIntelligenceEnabled,
                        sendingEnabled = result.sendingEnabled
                    )
            }
            ReviewPage.Unauthorized -> onSessionInvalidated()
            else -> {
                val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
                _uiState.value =
                    current.copy(
                        excluding = false,
                        errorMessage = string(R.string.gmail_intake_error_generic)
                    )
            }
        }
    }

    private fun excludeErrorMessage(result: OwnerApiResult<*>): String = when (result) {
        OwnerApiResult.Connectivity -> string(R.string.error_connectivity)
        OwnerApiResult.NotConfigured -> string(R.string.error_auth_config)
        OwnerApiResult.Unauthorized -> string(R.string.gmail_exclude_error_session)
        is OwnerApiResult.HttpError ->
            when (result.code) {
                ErrorCode.NOT_FOUND -> string(R.string.gmail_exclude_error_not_found)
                ErrorCode.VALIDATION_ERROR -> string(R.string.gmail_exclude_error_validation)
                else ->
                    result.message.ifBlank { string(R.string.gmail_exclude_error_generic) }
            }
        is OwnerApiResult.Unexpected ->
            result.message.ifBlank { string(R.string.gmail_exclude_error_generic) }
        else -> string(R.string.gmail_exclude_error_generic)
    }

    private fun handleReviewResult(
        selected: GmailIntakeItemWire,
        result: OwnerApiResult<GmailReviewResponseWire>
    ) {
        val outcome = GmailReviewOutcome.classify(result)
        if (result is OwnerApiResult.Success) {
            // Presentation first, then drop the retry identity (D161 / D171 analogue).
            _openReviewResult.value =
                GmailReviewReady(
                    sourceText = selected.reviewSourceText(),
                    proposals = result.value.taskSuggestions
                )
            pendingAttempt = null
            val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
            _uiState.value =
                current.copy(reviewing = false, reviewError = null, canRetryReview = false)
            return
        }
        if (!outcome.preservesAttempt) {
            pendingAttempt = null
        }
        if (outcome == GmailReviewOutcome.UNAUTHORIZED) {
            onSessionInvalidated()
        }
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        _uiState.value =
            current.copy(
                reviewing = false,
                reviewError = reviewErrorMessage(result),
                reviewConnectivityIssue = outcome == GmailReviewOutcome.CONNECTIVITY,
                canRetryReview = outcome.preservesAttempt
            )
    }

    private fun reviewErrorMessage(result: OwnerApiResult<*>): String = when (result) {
        OwnerApiResult.Connectivity -> string(R.string.error_connectivity)
        OwnerApiResult.NotConfigured -> string(R.string.error_auth_config)
        OwnerApiResult.Unauthorized -> string(R.string.gmail_review_error_session)
        is OwnerApiResult.HttpError ->
            when (result.code) {
                ErrorCode.DEPENDENCY_UNAVAILABLE ->
                    string(R.string.gmail_review_error_dependency)
                ErrorCode.NOT_FOUND -> string(R.string.gmail_review_error_not_found)
                ErrorCode.DOMAIN_CONFLICT ->
                    result.message.ifBlank { string(R.string.gmail_review_error_ineligible) }
                ErrorCode.IDEMPOTENCY_KEY_CONFLICT ->
                    string(R.string.gmail_review_error_conflict)
                ErrorCode.VALIDATION_ERROR -> string(R.string.gmail_review_error_validation)
                else ->
                    result.message.ifBlank { string(R.string.gmail_review_error_generic) }
            }
        is OwnerApiResult.Unexpected ->
            result.message.ifBlank { string(R.string.gmail_review_error_generic) }
        else -> string(R.string.gmail_review_error_generic)
    }

    private suspend fun loadReviewPage(
        cursor: String? = null,
        emailIntelligence: Boolean? = null
    ): ReviewPage {
        if (emailIntelligence != false) {
            when (val ei = repository.listEmailIntelligenceReview(cursor = cursor)) {
                is OwnerApiResult.Success ->
                    return ReviewPage.Ready(
                        items = ei.value.items,
                        nextCursor = ei.value.nextCursor,
                        emailIntelligenceEnabled = true,
                        sendingEnabled = ei.value.sendingEnabled != false
                    )
                OwnerApiResult.Unauthorized -> return ReviewPage.Unauthorized
                OwnerApiResult.Connectivity -> {
                    if (emailIntelligence == true) return ReviewPage.Connectivity
                }
                else -> {
                    if (emailIntelligence == true) {
                        return ReviewPage.Failed(string(R.string.gmail_intake_error_generic))
                    }
                }
            }
        }
        return when (val result = repository.listIntake(cursor = cursor)) {
            is OwnerApiResult.Success ->
                ReviewPage.Ready(
                    items = result.value.items,
                    nextCursor = result.value.nextCursor,
                    emailIntelligenceEnabled = false
                )
            OwnerApiResult.Unauthorized -> ReviewPage.Unauthorized
            OwnerApiResult.Connectivity -> ReviewPage.Connectivity
            OwnerApiResult.NotConfigured ->
                ReviewPage.Failed(string(R.string.error_auth_config))
            is OwnerApiResult.HttpError ->
                ReviewPage.Failed(
                    result.message.ifBlank { string(R.string.gmail_intake_error_generic) }
                )
            is OwnerApiResult.Unexpected ->
                ReviewPage.Failed(
                    result.message.ifBlank { string(R.string.gmail_intake_error_generic) }
                )
        }
    }

    private fun applyListResult(result: ReviewPage) {
        when (result) {
            is ReviewPage.Ready ->
                _uiState.value =
                    GmailIntakeUiState.Ready(
                        items = result.items,
                        nextCursor = result.nextCursor,
                        emailIntelligenceEnabled = result.emailIntelligenceEnabled,
                        sendingEnabled = result.sendingEnabled
                    )
            ReviewPage.Unauthorized -> {
                _uiState.value =
                    GmailIntakeUiState.Error(string(R.string.error_session_unavailable))
                onSessionInvalidated()
            }
            ReviewPage.Connectivity ->
                _uiState.value =
                    GmailIntakeUiState.Error(
                        message = string(R.string.error_connectivity),
                        connectivityIssue = true
                    )
            is ReviewPage.Failed ->
                _uiState.value = GmailIntakeUiState.Error(result.message)
        }
    }

    private fun loadSelectedConversation(id: String) {
        viewModelScope.launch {
            val history = repository.listEmailIntelligenceHistory(id)
            val attachments = repository.listEmailIntelligenceAttachments(id)
            val current = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
            if (current.selectedId != id) return@launch
            _uiState.value =
                current.copy(
                    history =
                    (history as? OwnerApiResult.Success)?.value?.messages ?: emptyList(),
                    attachments =
                    (attachments as? OwnerApiResult.Success)?.value?.items ?: emptyList()
                )
        }
    }

    private fun applySuggestedReply(
        selectedId: String,
        value: EmailIntelligenceSuggestedReplyWire
    ) {
        val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return
        if (ready.selectedId != selectedId) return
        _uiState.value =
            ready.copy(
                suggestedReply = value.suggestedBody,
                suggestedReplyOriginal = value.suggestedBody,
                replyRecipient = value.toAddress,
                preparedReplyRecipient = value.toAddress,
                suggestionSource = value.suggestionSource,
                drafting = false,
                invoiceLikely = value.invoiceLikely,
                accountingRecipient = value.accountingRecipient,
                forwardRecipient =
                ready.forwardRecipient.ifBlank { value.accountingRecipient.orEmpty() }
            )
    }

    private fun decideSelected(decision: String, laterUntil: String?) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.canDecide) return
        _uiState.value = current.copy(deciding = true, errorMessage = null)
        viewModelScope.launch {
            when (
                val result =
                    repository.recordEmailIntelligenceDecision(selectedId, decision, laterUntil)
            ) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(deciding = false)
                    refresh()
                }
                OwnerApiResult.Unauthorized -> {
                    onSessionInvalidated()
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value = ready.copy(deciding = false)
                }
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            deciding = false,
                            errorMessage = string(R.string.gmail_ei_decision_error)
                        )
                }
            }
        }
    }

    fun correctSelected(category: String, attentionLevel: String) {
        val current = _uiState.value as? GmailIntakeUiState.Ready ?: return
        val selectedId = current.selectedId ?: return
        if (!current.emailIntelligenceEnabled) return
        viewModelScope.launch {
            when (
                val result =
                    repository.correctEmailIntelligenceClassification(
                        selectedId,
                        category,
                        attentionLevel
                    )
            ) {
                is OwnerApiResult.Success -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(
                            items =
                            ready.items.map { item ->
                                if (item.id == selectedId) {
                                    item.copy(
                                        category = result.value.category,
                                        attentionLevel = result.value.attentionLevel
                                    )
                                } else {
                                    item
                                }
                            }
                        )
                }
                OwnerApiResult.Unauthorized -> onSessionInvalidated()
                else -> {
                    val ready = _uiState.value as? GmailIntakeUiState.Ready ?: return@launch
                    _uiState.value =
                        ready.copy(errorMessage = string(R.string.gmail_ei_correction_error))
                }
            }
        }
    }

    private fun isDefiniteSendFailure(result: OwnerApiResult<*>): Boolean =
        result is OwnerApiResult.HttpError &&
            result.httpStatus in 400..499 &&
            result.httpStatus != 409

    private fun isRecipientReviewFailure(result: OwnerApiResult<*>): Boolean =
        result is OwnerApiResult.HttpError &&
            result.httpStatus == 409 &&
            result.message.contains("recipient changed", ignoreCase = true)

    private fun applySendOutcome(
        ready: GmailIntakeUiState.Ready,
        eventId: String,
        kind: String,
        fingerprint: String,
        definiteFailure: Boolean,
        failedMessage: String
    ) {
        if (definiteFailure) {
            clearSendAttemptKey(eventId, kind, fingerprint)
            _uiState.value = ready.copy(sending = false, errorMessage = failedMessage)
        } else {
            _uiState.value =
                ready.copy(
                    sending = false,
                    errorMessage = string(R.string.gmail_ei_send_pending)
                )
        }
    }

    private fun sendAttemptKey(eventId: String, kind: String, fingerprint: String): String {
        val slot = "$eventId|$kind|$fingerprint"
        val existing = sendKeys.getString(slot, null)
        if (!existing.isNullOrBlank()) return existing
        val created = GmailOwnerRepository.newSendIdempotencyKey()
        sendKeys.edit().putString(slot, created).apply()
        return created
    }

    private fun clearSendAttemptKey(eventId: String, kind: String, fingerprint: String) {
        sendKeys.edit().remove("$eventId|$kind|$fingerprint").apply()
    }

    private fun string(@StringRes id: Int): String = getApplication<Application>().getString(id)

    class Factory(
        private val application: Application,
        private val repository: GmailOwnerRepository,
        private val onSessionInvalidated: () -> Unit
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            if (modelClass.isAssignableFrom(GmailIntakeViewModel::class.java)) {
                return GmailIntakeViewModel(
                    application,
                    repository,
                    onSessionInvalidated
                ) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
    }
}

internal data class GmailReviewAttempt(
    val communicationEventId: String,
    val idempotencyKey: String
)

private sealed class ReviewPage {
    data class Ready(
        val items: List<GmailIntakeItemWire>,
        val nextCursor: String?,
        val emailIntelligenceEnabled: Boolean,
        val sendingEnabled: Boolean = true
    ) : ReviewPage()

    data object Unauthorized : ReviewPage()

    data object Connectivity : ReviewPage()

    data class Failed(val message: String) : ReviewPage()
}
