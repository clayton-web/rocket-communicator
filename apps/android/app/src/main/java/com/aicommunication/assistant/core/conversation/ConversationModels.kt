package com.aicommunication.assistant.core.conversation

import com.aicommunication.assistant.core.CoreConversationItem
import com.aicommunication.assistant.core.CoreExecutionAvailability
import com.aicommunication.assistant.core.CorePendingApproval
import com.aicommunication.assistant.core.CoreTurnPayload

/** Where one turn of the conversation is, as the owner should read it. */
enum class TurnPhase {
    /** Posted locally, waiting for the server to record it. */
    Sending,

    /** The server never recorded it (offline, signed out, rejected). Retry reuses the key. */
    NotSent,
    Queued,
    Working,
    NeedsApproval,
    Answered,
    Failed,
    Cancelled,
    Uncertain;

    val active: Boolean
        get() = this == Sending || this == Queued || this == Working
}

enum class TurnKind { Ask, Objective, Cancel, Other }

/**
 * One owner message and the assistant's reply. Generic: nothing here knows what the
 * conversation is about.
 */
data class ConversationTurn(
    /** Stable list key: the request id once recorded, else a local key. */
    val key: String,
    val requestId: String?,
    val parentRequestId: String?,
    val kind: TurnKind,
    val message: String?,
    val answer: String?,
    val phase: TurnPhase,
    val createdAt: String? = null,
    val textRetained: Boolean = true,
    val errorClass: String? = null,
    val outcomeKind: String? = null,
    /** Short, owner-facing note under the turn (offline, already finished, and so on). */
    val notice: TurnNotice? = null,
    /** Held so a retry of an unsent turn maps to the same server request. */
    val idempotencyKey: String? = null,
    val pendingApproval: CorePendingApproval? = null,
    /** The original follow window ended before the turn settled. Tap to check again. */
    val stillChecking: Boolean = false,
    /** Worker unavailable or intentionally stopped; omitted when the worker is live. */
    val executionAvailability: CoreExecutionAvailability? = null,
    /** Attachments on this turn: the owner's files, or files the assistant produced. */
    val attachments: List<TurnAttachment> = emptyList(),
    /** Picked files of an unsent turn, kept so a retry uploads and sends them again. */
    val pendingAttachments: List<PendingAttachment> = emptyList(),
    val hasEmailDraft: Boolean = false
)

/** An attachment shown on a turn. */
data class TurnAttachment(
    val attachmentId: String,
    val fileName: String,
    val isImage: Boolean,
    /** True when the assistant produced it (for example an edited photo or a draft). */
    val fromAssistant: Boolean,
    val available: Boolean,
    val producer: String? = null
)

enum class TurnNotice {
    Offline,
    SignedOut,
    NotConfigured,
    Rejected,
    Unexpected,
    AlreadyFinished,
    CancelRequested,
    CancelFailed,
    ApprovalFailed
}

enum class ConversationBanner { Offline, SignedOut, NotConfigured, HistoryUnavailable }

/** A picked attachment held on the phone until the message is sent. */
data class PendingAttachment(
    val uri: String,
    val displayName: String,
    val mimeType: String?,
    val isImage: Boolean
)

data class ConversationUiState(
    /** Oldest first, as the thread is read. */
    val turns: List<ConversationTurn> = emptyList(),
    val loadingHistory: Boolean = false,
    val olderCursor: String? = null,
    val loadingOlder: Boolean = false,
    val banner: ConversationBanner? = null,
    /** The last history load failed, so the thread could not be shown. */
    val historyFailed: Boolean = false,
    val draft: String = "",
    /** Key of the owner turn being corrected, if any. */
    val correctingKey: String? = null,
    val busy: Boolean = false,
    val recent: List<RecentRequest> = emptyList(),
    val attachments: List<PendingAttachment> = emptyList(),
    val attachmentsEnabled: Boolean = false,
    /** Why the picked attachments could not be sent, shown under the composer. */
    val attachmentError: String? = null,
    val conversationsOpen: Boolean = false,
    val conversations: List<ConversationSummary> = emptyList(),
    val conversationsFailed: Boolean = false
) {
    val activeTurn: ConversationTurn?
        get() = turns.lastOrNull { it.phase.active }

    val draftTooLong: Boolean
        get() = draft.length > MESSAGE_MAX

    /**
     * One request at a time (Director ruling pt246u, still in force). A correction may
     * replace the active request: it cancels that request first.
     */
    val canSend: Boolean
        get() = draft.isNotBlank() &&
            !draftTooLong &&
            !busy &&
            (attachmentsEnabled || attachments.isEmpty()) &&
            (activeTurn == null || correctingKey != null)

    companion object {
        const val MESSAGE_MAX = 16_000
    }
}

/** One previous conversation the owner can reopen. */
data class ConversationSummary(
    val requestId: String,
    val updatedAt: String,
    val preview: String?,
    val textRetained: Boolean
)

/** One row of the Activity view. Organization history carries no message text. */
data class RecentRequest(
    val requestId: String,
    val status: String,
    val workflowId: String,
    val createdAt: String
)

fun phaseOf(status: String?): TurnPhase = when (status) {
    "pending" -> TurnPhase.Queued
    "running" -> TurnPhase.Working
    "awaiting_approval" -> TurnPhase.NeedsApproval
    "completed" -> TurnPhase.Answered
    "failed" -> TurnPhase.Failed
    "cancelled" -> TurnPhase.Cancelled
    "outcome_uncertain" -> TurnPhase.Uncertain
    else -> TurnPhase.Working
}

fun kindOf(kind: String?): TurnKind = when (kind) {
    "ask" -> TurnKind.Ask
    "objective" -> TurnKind.Objective
    "cancel" -> TurnKind.Cancel
    else -> TurnKind.Other
}

fun CoreConversationItem.toTurn(): ConversationTurn? {
    val id = requestId ?: return null
    val retained = textRetained ?: true
    return ConversationTurn(
        key = id,
        requestId = id,
        parentRequestId = parentRequestId,
        kind = kindOf(kind),
        message = if (retained) message else null,
        answer = if (retained) answer else null,
        hasEmailDraft = retained && hasEmailDraft == true,
        phase = phaseOf(status),
        createdAt = createdAt,
        textRetained = retained,
        errorClass = errorClass,
        outcomeKind = outcomeKind,
        attachments = attachments.orEmpty().mapNotNull { it.toTurnAttachment() }
    )
}

fun com.aicommunication.assistant.core.CoreAttachmentSummary.toTurnAttachment(): TurnAttachment? {
    val id = attachmentId ?: return null
    return TurnAttachment(
        attachmentId = id,
        fileName = fileName.orEmpty(),
        isImage = kind == "image",
        fromAssistant = origin == "assistant_result",
        available = available ?: true,
        producer = producer
    )
}

/** Applies a state read to a turn. Text the server no longer returns is kept as shown. */
fun ConversationTurn.updatedBy(payload: CoreTurnPayload): ConversationTurn {
    val phase = phaseOf(payload.status)
    return copy(
        requestId = payload.requestId ?: requestId,
        parentRequestId = payload.parentRequestId ?: parentRequestId,
        phase = phase,
        answer = payload.answer ?: answer,
        attachments = payload.resultAttachments?.let { results ->
            attachments.filterNot { it.fromAssistant } +
                results.filter { it.origin == "assistant_result" }
                    .mapNotNull { it.toTurnAttachment() }
        } ?: attachments,
        hasEmailDraft = payload.hasEmailDraft ?: hasEmailDraft,
        errorClass = payload.errorClass,
        outcomeKind = payload.outcomeKind,
        pendingApproval = if (phase == TurnPhase.NeedsApproval) payload.pendingApproval else null,
        stillChecking = if (phase.active) stillChecking else false,
        executionAvailability = if (phase.active) payload.executionAvailability else null
    )
}

fun CoreTurnPayload.recentRequests(): List<RecentRequest>? = history?.items?.mapNotNull { item ->
    val id = item.id ?: return@mapNotNull null
    RecentRequest(
        requestId = id,
        status = item.status.orEmpty(),
        workflowId = item.workflowId.orEmpty(),
        createdAt = item.createdAt.orEmpty()
    )
}
