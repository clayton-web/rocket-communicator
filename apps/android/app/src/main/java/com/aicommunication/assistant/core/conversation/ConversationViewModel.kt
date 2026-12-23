package com.aicommunication.assistant.core.conversation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.aicommunication.assistant.contracts.models.ErrorCode
import com.aicommunication.assistant.core.CoreTurnPayload
import com.aicommunication.assistant.core.CoreTurnPolling
import com.aicommunication.assistant.core.attachments.AttachmentPreparer
import com.aicommunication.assistant.core.attachments.AttachmentTransport
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.owner.BoundActionFields
import java.util.UUID
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Conversation-first Core screen state (rc4). Reuses the existing Core routes: ask turns,
 * actor-scoped conversation history, state polling, cancel, and signed approvals.
 *
 * One request is in flight at a time (pt246u). Follow-ups carry the newest request id of
 * the thread as parentRequestId; the server passes over cancelled turns itself.
 */
class ConversationViewModel(
    private val backend: ConversationBackend,
    private val threadStore: ConversationThreadStore,
    private val onSessionInvalidated: () -> Unit = {},
    attachmentsEnabled: Boolean = false,
    private val attachmentTransport: AttachmentTransport? = null,
    private val attachmentPreparer: AttachmentPreparer? = null,
    private val newKey: () -> String = { "android-ask-${UUID.randomUUID()}" }
) : ViewModel() {
    private val _state =
        MutableStateFlow(ConversationUiState(attachmentsEnabled = attachmentsEnabled))

    /** Short-lived signed links to open, one per Open tap. */
    private val _openAttachmentUrls = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val openAttachmentUrls: SharedFlow<String> = _openAttachmentUrls.asSharedFlow()

    /** Fetches a fresh signed link for one attachment and asks the screen to open it. */
    fun openAttachment(attachmentId: String) {
        val transport = attachmentTransport ?: return
        viewModelScope.launch {
            val detail = transport.detail(attachmentId)
            val url = (detail as? OwnerApiResult.Success)?.value
                ?.takeIf { it.available != false }
                ?.downloadUrl
            if (url != null && url.startsWith("https://")) {
                _openAttachmentUrls.emit(url)
            } else if (detail !is OwnerApiResult.Success) {
                _state.update { it.copy(banner = bannerFor(detail) ?: it.banner) }
            }
        }
    }
    val state: StateFlow<ConversationUiState> = _state.asStateFlow()

    /** The request the loaded history pages are anchored to. */
    private var pagingHeadId: String? = null
    private val follows = mutableMapOf<String, Job>()
    private var localCounter = 0
    private var started = false
    private var loading = false
    private val voiceOriginKeys = mutableSetOf<String>()

    /** Changes when the Owner opens a different thread or starts a new one. */
    var conversationEpoch: Int = 0
        private set

    /** Client status checks only. Backgrounding never cancels the server request. */
    private var activityForeground = true
    private var conversationVisible = true

    /** True when the last history load failed for a reason other than a missing thread. */
    private var historyLoadFailed = false

    /** Loads the remembered thread once, after sign-in. Later calls do nothing. */
    fun start() {
        if (started) return
        started = true
        threadStore.draft()?.let { saved ->
            _state.update { if (it.draft.isEmpty()) it.copy(draft = saved) else it }
        }
        load()
    }

    fun load() {
        if (loading) return
        val head = threadStore.latestRequestId()
        if (head == null) {
            _state.update {
                it.copy(
                    turns = emptyList(),
                    olderCursor = null,
                    loadingHistory = false,
                    historyFailed = false
                )
            }
            return
        }
        loading = true
        historyLoadFailed = false
        _state.update { it.copy(loadingHistory = true, banner = null) }
        viewModelScope.launch {
            try {
                loadThread(head)
            } finally {
                loading = false
            }
        }
    }

    private suspend fun loadThread(head: String) {
        when (val page = backend.conversation(head, null)) {
            is OwnerApiResult.Success -> {
                pagingHeadId = head
                val turns = page.value.items.orEmpty().mapNotNull { it.toTurn() }.reversed()
                _state.update {
                    it.copy(
                        turns = turns,
                        olderCursor = page.value.nextCursor,
                        loadingHistory = false,
                        historyFailed = false
                    )
                }
                // A send interrupted by process death: if the server recorded it, the kept
                // text is not offered again as a draft.
                val kept = threadStore.draft()
                val newest = turns.lastOrNull { it.kind == TurnKind.Ask && it.message != null }
                if (kept != null && newest?.message?.trim() == kept.trim() &&
                    _state.value.draft == kept
                ) {
                    threadStore.setDraft(null)
                    _state.update { it.copy(draft = "") }
                }
                if (pollingAllowed()) {
                    turns.filter { it.phase.active || it.phase == TurnPhase.NeedsApproval }
                        .mapNotNull { it.requestId }
                        .forEach { refresh(it) }
                }
                if (turns.none { it.phase.active || it.phase == TurnPhase.NeedsApproval }) {
                    refreshRecent(head)
                }
            }
            is OwnerApiResult.HttpError -> {
                historyLoadFailed = page.httpStatus != 404
                if (page.httpStatus == 404) {
                    // The thread is gone (retention or another account). Start fresh.
                    threadStore.setLatestRequestId(null)
                    _state.update {
                        it.copy(turns = emptyList(), loadingHistory = false, historyFailed = false)
                    }
                } else {
                    _state.update {
                        it.copy(
                            loadingHistory = false,
                            banner = ConversationBanner.HistoryUnavailable,
                            historyFailed = true
                        )
                    }
                }
            }
            else -> {
                historyLoadFailed = true
                _state.update {
                    it.copy(loadingHistory = false, banner = bannerFor(page), historyFailed = true)
                }
            }
        }
    }

    fun loadOlder() {
        val head = pagingHeadId ?: return
        val cursor = _state.value.olderCursor ?: return
        if (_state.value.loadingOlder) return
        _state.update { it.copy(loadingOlder = true) }
        viewModelScope.launch {
            val page = backend.conversation(head, cursor)
            if (page is OwnerApiResult.Success) {
                val older = page.value.items.orEmpty().mapNotNull { it.toTurn() }.reversed()
                _state.update { current ->
                    val known = current.turns.mapNotNull { it.requestId }.toSet()
                    current.copy(
                        turns = older.filter { it.requestId !in known } + current.turns,
                        olderCursor = page.value.nextCursor,
                        loadingOlder = false
                    )
                }
            } else {
                _state.update { it.copy(loadingOlder = false, banner = bannerFor(page)) }
            }
        }
    }

    fun onDraftChanged(text: String) {
        _state.update { it.copy(draft = text) }
        threadStore.setDraft(text)
    }

    /** Puts an earlier owner message back in the composer as a correction. */
    fun startCorrection(turnKey: String) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        val text = turn.message ?: return
        _state.update { it.copy(draft = text, correctingKey = turnKey) }
        threadStore.setDraft(text)
    }

    fun cancelCorrection() {
        _state.update { it.copy(correctingKey = null, draft = "") }
        threadStore.setDraft(null)
    }

    fun newConversation() {
        follows.values.forEach { it.cancel() }
        follows.clear()
        pagingHeadId = null
        voiceOriginKeys.clear()
        conversationEpoch += 1
        threadStore.setLatestRequestId(null)
        _state.update {
            it.copy(
                turns = emptyList(),
                olderCursor = null,
                correctingKey = null,
                draft = "",
                banner = null,
                historyFailed = false,
                busy = false,
                conversationsOpen = false
            )
        }
        threadStore.setDraft(null)
    }

    fun openConversations() {
        _state.update { it.copy(conversationsOpen = true, conversationsFailed = false) }
        viewModelScope.launch {
            when (val list = backend.listConversations()) {
                is OwnerApiResult.Success -> {
                    val items = list.value.items.orEmpty().mapNotNull { row ->
                        val id = row.requestId ?: return@mapNotNull null
                        ConversationSummary(
                            requestId = id,
                            updatedAt = row.updatedAt.orEmpty(),
                            preview = row.preview,
                            textRetained = row.textRetained ?: true
                        )
                    }
                    _state.update {
                        it.copy(conversations = items, conversationsFailed = false)
                    }
                }
                else -> {
                    _state.update {
                        it.copy(
                            conversationsFailed = true,
                            banner = bannerFor(list) ?: it.banner
                        )
                    }
                    if (list == OwnerApiResult.Unauthorized) onSessionInvalidated()
                }
            }
        }
    }

    fun closeConversations() {
        _state.update { it.copy(conversationsOpen = false) }
    }

    /** Opens the thread that ends at [requestId] (from the Activity view). */
    fun openThread(requestId: String) {
        follows.values.forEach { it.cancel() }
        follows.clear()
        voiceOriginKeys.clear()
        conversationEpoch += 1
        threadStore.setLatestRequestId(requestId)
        _state.update {
            it.copy(
                turns = emptyList(),
                olderCursor = null,
                correctingKey = null,
                conversationsOpen = false
            )
        }
        load()
    }

    /**
     * Submits a committed spoken transcript through the same ask path as typed text.
     * Partial or cancelled speech never reaches this method.
     */
    fun sendCommittedSpeech(text: String): Boolean {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return false
        val current = _state.value
        // Keep typed composer text. The spoken transcript is offered for review instead.
        if (current.draft.isNotBlank()) {
            return false
        }
        onDraftChanged(trimmed)
        if (!_state.value.canSend) {
            // One request at a time, or attachments not sendable: keep the transcript
            // in the composer so the Owner can review or send it. Never send twice.
            return false
        }
        send()
        val key = _state.value.turns.lastOrNull()?.key ?: return false
        voiceOriginKeys += key
        return true
    }

    fun isVoiceOrigin(turn: ConversationTurn): Boolean =
        turn.key in voiceOriginKeys || (turn.requestId != null && turn.requestId in voiceOriginKeys)

    fun send() {
        val current = _state.value
        if (!current.canSend) return
        val text = current.draft.trim()
        val correcting = current.correctingKey
        val replaced = current.activeTurn?.takeIf { correcting != null }
        val key = newKey()
        val localKey = "local-${++localCounter}"
        val parent = current.turns.lastOrNull { it.requestId != null }?.requestId
        val picked = if (current.attachmentsEnabled) current.attachments else emptyList()
        val turn = ConversationTurn(
            key = localKey,
            requestId = null,
            parentRequestId = parent,
            kind = TurnKind.Ask,
            message = text,
            answer = null,
            phase = TurnPhase.Sending,
            idempotencyKey = key,
            pendingAttachments = picked
        )
        _state.update {
            it.copy(
                turns = it.turns + turn,
                draft = "",
                correctingKey = null,
                busy = true,
                attachments = if (picked.isEmpty()) it.attachments else emptyList(),
                attachmentError = null
            )
        }
        // Kept until the server records it, so process death mid-send does not lose it.
        threadStore.setDraft(text)
        viewModelScope.launch {
            val replacedId = replaced?.requestId
            if (replacedId != null) {
                follows.remove(replacedId)?.cancel()
                backend.cancel("android-cancel-$replacedId", replacedId)
                refreshOnce(replacedId)
            }
            submit(localKey, key, text, parent, picked)
        }
    }

    /** Re-sends an unsent turn with its original idempotency key. */
    fun retry(turnKey: String) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        if (turn.phase != TurnPhase.NotSent || _state.value.busy) return
        val text = turn.message ?: return
        val key = turn.idempotencyKey ?: newKey()
        threadStore.setDraft(text)
        replaceTurn(turnKey) { it.copy(phase = TurnPhase.Sending, notice = null) }
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            submit(turnKey, key, text, turn.parentRequestId, turn.pendingAttachments)
        }
    }

    /** Removes an unsent turn and puts its text back in the composer. */
    fun discardUnsent(turnKey: String) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        if (turn.phase != TurnPhase.NotSent) return
        _state.update { s ->
            s.copy(
                turns = s.turns.filterNot { it.key == turnKey },
                draft = turn.message.orEmpty(),
                attachments = if (turn.pendingAttachments.isEmpty()) {
                    s.attachments
                } else {
                    turn.pendingAttachments
                }
            )
        }
        threadStore.setDraft(turn.message)
    }

    /** Uploaded ids per picked uri, so a retry does not upload the same file twice. */
    private val uploadedIds = mutableMapOf<String, String>()

    /**
     * Uploads picked files, then sends the ask with their ids. Returns the failed result, or
     * null with the ids. Nothing is sent if any upload fails.
     */
    private suspend fun uploadPicked(
        picked: List<PendingAttachment>
    ): Pair<List<String>, OwnerApiResult<*>?> {
        if (picked.isEmpty()) return emptyList<String>() to null
        val transport = attachmentTransport
        val preparer = attachmentPreparer
        if (transport == null || preparer == null) {
            return emptyList<String>() to OwnerApiResult.NotConfigured
        }
        val ids = mutableListOf<String>()
        for (item in picked) {
            val already = uploadedIds[item.uri]
            if (already != null) {
                ids += already
            } else {
                when (val step = uploadOne(transport, preparer, item)) {
                    is UploadStep.Done -> ids += step.id
                    is UploadStep.Failed -> return ids to step.result
                }
            }
        }
        return ids to null
    }

    private sealed class UploadStep {
        data class Done(val id: String) : UploadStep()
        data class Failed(val result: OwnerApiResult<*>) : UploadStep()
    }

    private suspend fun uploadOne(
        transport: AttachmentTransport,
        preparer: AttachmentPreparer,
        item: PendingAttachment
    ): UploadStep {
        val prepared = preparer.prepare(item)
            ?: run {
                _state.update { it.copy(attachmentError = item.displayName.ifBlank { "file" }) }
                return UploadStep.Failed(OwnerApiResult.Unexpected("attachment not prepared"))
            }
        return when (val up = transport.upload(prepared)) {
            is OwnerApiResult.Success -> {
                val id = up.value.attachmentId
                    ?: return UploadStep.Failed(OwnerApiResult.Unexpected("upload returned no id"))
                uploadedIds[item.uri] = id
                UploadStep.Done(id)
            }
            else -> UploadStep.Failed(up)
        }
    }

    private suspend fun submit(
        localKey: String,
        key: String,
        text: String,
        parent: String?,
        picked: List<PendingAttachment> = emptyList()
    ) {
        val (attachmentIds, uploadFailure) = uploadPicked(picked)
        if (uploadFailure != null) {
            replaceTurn(localKey) {
                it.copy(phase = TurnPhase.NotSent, notice = noticeFor(uploadFailure))
            }
            threadStore.setDraft(text)
            _state.update {
                it.copy(
                    busy = false,
                    banner = bannerFor(uploadFailure),
                    draft = if (it.draft.isEmpty()) text else it.draft,
                    attachments = if (picked.isEmpty()) it.attachments else picked
                )
            }
            _state.update { it.copy(turns = it.turns.filterNot { t -> t.key == localKey }) }
            if (uploadFailure == OwnerApiResult.Unauthorized) onSessionInvalidated()
            return
        }
        val sentResult = if (attachmentIds.isEmpty()) {
            backend.ask(key, text, parent)
        } else {
            backend.askWithAttachments(key, text, parent, attachmentIds)
        }
        when (val sent = sentResult) {
            is OwnerApiResult.Success -> {
                val payload = sent.value
                val id = payload.requestId
                if (localKey in voiceOriginKeys && id != null) {
                    voiceOriginKeys += id
                }
                replaceTurn(localKey) { t ->
                    t.updatedBy(payload).copy(
                        key = id ?: t.key,
                        idempotencyKey = null,
                        pendingAttachments = emptyList(),
                        attachments = if (attachmentIds.isEmpty()) {
                            t.attachments
                        } else {
                            picked.mapIndexed { index, item ->
                                TurnAttachment(
                                    attachmentId = attachmentIds.getOrNull(index) ?: item.uri,
                                    fileName = item.displayName,
                                    isImage = item.isImage,
                                    fromAssistant = false,
                                    available = true
                                )
                            }
                        }
                    )
                }
                picked.forEach { uploadedIds.remove(it.uri) }
                if (id != null) threadStore.setLatestRequestId(id)
                if (pagingHeadId == null) pagingHeadId = id
                applyRecent(payload)
                _state.update { it.copy(busy = false, banner = null) }
                threadStore.setDraft(_state.value.draft)
                if (id != null && !CoreTurnPolling.shouldStop(payload.status)) follow(id)
            }
            else -> {
                // A request error that may still have been recorded is retried with the same
                // key, so it cannot create a duplicate. Keep the text for that retry.
                replaceTurn(localKey) {
                    it.copy(phase = TurnPhase.NotSent, notice = noticeFor(sent))
                }
                threadStore.setDraft(text)
                _state.update { it.copy(busy = false, banner = bannerFor(sent)) }
                if (sent == OwnerApiResult.Unauthorized) onSessionInvalidated()
            }
        }
    }

    fun cancel(turnKey: String) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        val id = turn.requestId ?: return
        if (_state.value.busy) return
        _state.update { it.copy(busy = true) }
        replaceTurn(turnKey) { it.copy(notice = TurnNotice.CancelRequested) }
        viewModelScope.launch {
            val result = backend.cancel("android-cancel-$id", id)
            val notice = when {
                result is OwnerApiResult.Success -> null
                result is OwnerApiResult.HttpError &&
                    (result.code == ErrorCode.ALREADY_TERMINAL || result.httpStatus == 409) ->
                    TurnNotice.AlreadyFinished
                else -> TurnNotice.CancelFailed
            }
            follows.remove(id)?.cancel()
            refreshOnce(id)
            replaceTurnById(id) { it.copy(notice = notice) }
            _state.update { it.copy(busy = false) }
            val after = _state.value.turns.firstOrNull { it.requestId == id }
            if (after != null && after.phase.active) follow(id)
        }
    }

    /** Checks one turn again, then follows it if it is still running. */
    fun refresh(requestId: String) {
        if (!pollingAllowed()) return
        viewModelScope.launch {
            refreshOnce(requestId)
            val turn = _state.value.turns.firstOrNull { it.requestId == requestId }
            if (turn != null && turn.phase.active) follow(requestId)
        }
    }

    /** Activity stopped or the app was backgrounded. Stops status checks only. */
    fun onActivityStopped() {
        activityForeground = false
        stopClientFollows()
    }

    /** Conversation left the active view, for example opening Activity. */
    fun setConversationVisible(visible: Boolean) {
        if (conversationVisible == visible) return
        conversationVisible = visible
        if (!visible) {
            stopClientFollows()
        } else {
            resumeClientFollows()
        }
    }

    /** Called when the app comes back to the foreground. */
    fun onResume() {
        activityForeground = true
        resumeClientFollows()
    }

    private fun pollingAllowed(): Boolean = activityForeground && conversationVisible

    private fun stopClientFollows() {
        follows.values.forEach { it.cancel() }
        follows.clear()
    }

    private fun resumeClientFollows() {
        if (!started || !pollingAllowed()) return
        val s = _state.value
        if (historyLoadFailed && !loading) {
            load()
            return
        }
        if (s.turns.isEmpty() && !s.loadingHistory && threadStore.latestRequestId() != null) {
            load()
            return
        }
        s.turns.filter { it.phase.active || it.phase == TurnPhase.NeedsApproval }
            .mapNotNull { it.requestId }
            .filter { follows[it]?.isActive != true }
            .forEach { refresh(it) }
    }

    fun confirmApproval(
        turnKey: String,
        action: BoundActionFields,
        ownerPayload: String,
        ownerSignature: ByteArray
    ) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        val approval = turn.pendingApproval ?: return
        val approvalId = approval.approvalId ?: return
        val actionHash = approval.actionHash ?: return
        _state.update { it.copy(busy = true) }
        viewModelScope.launch {
            settleDecision(
                turnKey,
                backend.confirm(approvalId, actionHash, action, ownerPayload, ownerSignature)
            )
        }
    }

    fun rejectApproval(turnKey: String) {
        val turn = _state.value.turns.firstOrNull { it.key == turnKey } ?: return
        val approval = turn.pendingApproval ?: return
        val approvalId = approval.approvalId ?: return
        val actionHash = approval.actionHash ?: return
        _state.update { it.copy(busy = true) }
        viewModelScope.launch { settleDecision(turnKey, backend.reject(approvalId, actionHash)) }
    }

    /** The phone could not sign (cancelled prompt, key problem). Nothing was sent. */
    fun approvalSigningFailed(turnKey: String) {
        replaceTurn(turnKey) { it.copy(notice = TurnNotice.ApprovalFailed) }
        _state.update { it.copy(busy = false) }
    }

    fun approvalSigningStarted() {
        _state.update { it.copy(busy = true) }
    }

    private suspend fun settleDecision(turnKey: String, result: OwnerApiResult<CoreTurnPayload>) {
        if (result is OwnerApiResult.Success) {
            replaceTurn(turnKey) { it.updatedBy(result.value).copy(notice = null) }
            _state.update { it.copy(busy = false) }
            val id = result.value.requestId
            if (id != null && !CoreTurnPolling.shouldStop(result.value.status)) follow(id)
        } else {
            replaceTurn(turnKey) { it.copy(notice = TurnNotice.ApprovalFailed) }
            _state.update { it.copy(busy = false, banner = bannerFor(result)) }
            turnFor(turnKey)?.requestId?.let { refreshOnce(it) }
        }
    }

    fun addAttachments(items: List<PendingAttachment>) {
        if (!_state.value.attachmentsEnabled) return
        _state.update { it.copy(attachments = (it.attachments + items).distinctBy { a -> a.uri }) }
    }

    fun removeAttachment(uri: String) {
        _state.update { s -> s.copy(attachments = s.attachments.filterNot { it.uri == uri }) }
    }

    /**
     * The phone regained a validated network. Clears the offline banner, reloads history
     * that failed, and checks running turns again. Unsent messages are never resent on
     * their own: Retry stays the owner's choice, with the same idempotency key.
     */
    fun onNetworkAvailable() {
        if (!started) return
        _state.update {
            if (it.banner == ConversationBanner.Offline) it.copy(banner = null) else it
        }
        if (!pollingAllowed()) return
        if (historyLoadFailed) {
            load()
            return
        }
        _state.value.turns
            .filter { it.stillChecking || it.phase.active || it.phase == TurnPhase.NeedsApproval }
            .mapNotNull { it.requestId }
            .filter { follows[it]?.isActive != true }
            .forEach { refresh(it) }
    }

    fun dismissBanner() {
        _state.update { it.copy(banner = null) }
    }

    private fun follow(requestId: String) {
        if (!pollingAllowed()) return
        follows[requestId]?.cancel()
        follows[requestId] = viewModelScope.launch {
            CoreTurnPolling.follow(
                read = { backend.state(requestId) },
                onUpdate = { update ->
                    if (update is OwnerApiResult.Success) {
                        replaceTurnById(requestId) { it.updatedBy(update.value) }
                        applyRecent(update.value)
                        clearOfflineBanner()
                    } else {
                        _state.update { it.copy(banner = bannerFor(update)) }
                        if (update == OwnerApiResult.Unauthorized) onSessionInvalidated()
                    }
                },
                onSlow = { replaceTurnById(requestId) { it.copy(stillChecking = true) } }
            )
            follows.remove(requestId)
        }
    }

    private suspend fun refreshOnce(requestId: String) {
        val result = backend.state(requestId)
        if (result is OwnerApiResult.Success) {
            replaceTurnById(requestId) { it.updatedBy(result.value) }
            applyRecent(result.value)
        } else {
            _state.update { it.copy(banner = bannerFor(result)) }
        }
    }

    private suspend fun refreshRecent(requestId: String) {
        val result = backend.state(requestId)
        if (result is OwnerApiResult.Success) applyRecent(result.value)
    }

    private fun clearOfflineBanner() {
        _state.update { s ->
            if (s.banner == ConversationBanner.Offline) s.copy(banner = null) else s
        }
    }

    private fun applyRecent(payload: CoreTurnPayload) {
        val recent = payload.recentRequests() ?: return
        _state.update { it.copy(recent = recent) }
    }

    private fun turnFor(key: String) = _state.value.turns.firstOrNull { it.key == key }

    private fun replaceTurn(key: String, change: (ConversationTurn) -> ConversationTurn) {
        _state.update { s -> s.copy(turns = s.turns.map { if (it.key == key) change(it) else it }) }
    }

    private fun replaceTurnById(requestId: String, change: (ConversationTurn) -> ConversationTurn) {
        _state.update { s ->
            s.copy(turns = s.turns.map { if (it.requestId == requestId) change(it) else it })
        }
    }

    override fun onCleared() {
        follows.values.forEach { it.cancel() }
        follows.clear()
    }

    class Factory(
        private val backend: ConversationBackend,
        private val threadStore: ConversationThreadStore,
        private val onSessionInvalidated: () -> Unit,
        private val attachmentsEnabled: Boolean,
        private val attachmentTransport: AttachmentTransport? = null,
        private val attachmentPreparer: AttachmentPreparer? = null
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = ConversationViewModel(
            backend,
            threadStore,
            onSessionInvalidated,
            attachmentsEnabled,
            attachmentTransport,
            attachmentPreparer
        ) as T
    }

    companion object {
        fun noticeFor(result: OwnerApiResult<*>): TurnNotice = when (result) {
            OwnerApiResult.Connectivity -> TurnNotice.Offline
            OwnerApiResult.Unauthorized -> TurnNotice.SignedOut
            OwnerApiResult.NotConfigured -> TurnNotice.NotConfigured
            is OwnerApiResult.HttpError -> TurnNotice.Rejected
            else -> TurnNotice.Unexpected
        }

        fun bannerFor(result: OwnerApiResult<*>): ConversationBanner? = when (result) {
            OwnerApiResult.Connectivity -> ConversationBanner.Offline
            OwnerApiResult.Unauthorized -> ConversationBanner.SignedOut
            OwnerApiResult.NotConfigured -> ConversationBanner.NotConfigured
            else -> null
        }
    }
}
