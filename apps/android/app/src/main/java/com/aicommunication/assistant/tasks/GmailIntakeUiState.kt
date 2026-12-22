package com.aicommunication.assistant.tasks

import com.aicommunication.assistant.capture.TaskSuggestionWire

sealed class GmailIntakeUiState {
    data object Loading : GmailIntakeUiState()

    data class Ready(
        val items: List<GmailIntakeItemWire>,
        val nextCursor: String?,
        val selectedId: String? = null,
        val reviewing: Boolean = false,
        val reviewError: String? = null,
        val reviewConnectivityIssue: Boolean = false,
        val canRetryReview: Boolean = false,
        val loadingMore: Boolean = false,
        val refreshing: Boolean = false,
        val excluding: Boolean = false,
        val excludeError: String? = null,
        val undoExclusionId: String? = null,
        val excludeSuccessMessage: String? = null,
        val errorMessage: String? = null,
        val connectivityIssue: Boolean = false,
        val emailIntelligenceEnabled: Boolean = false,
        val sendingEnabled: Boolean = true,
        val history: List<EmailIntelligenceHistoryMessageWire> = emptyList(),
        val attachments: List<EmailIntelligenceAttachmentItemWire> = emptyList(),
        val attachmentPreview: String? = null,
        val deciding: Boolean = false,
        val suggestedReply: String = "",
        val suggestedReplyOriginal: String = "",
        val replyRecipient: String = "",
        val preparedReplyRecipient: String = "",
        val suggestionSource: String = "",
        val replyInstruction: String = "",
        val invoiceLikely: Boolean = false,
        val accountingRecipient: String? = null,
        val forwardRecipient: String = "",
        val forwardIntro: String = "",
        val forwardIntroOriginal: String = "",
        val forwardPreview: String? = null,
        val forwardKind: String = "forward",
        val sending: Boolean = false,
        val drafting: Boolean = false,
        val sendMessage: String? = null
    ) : GmailIntakeUiState() {
        val canReview: Boolean
            get() =
                selectedId != null &&
                    !reviewing &&
                    !excluding &&
                    !deciding &&
                    items.any { it.id == selectedId && it.inboxEligible != false }

        val canExclude: Boolean
            get() =
                selectedId != null &&
                    !reviewing &&
                    !excluding &&
                    !deciding &&
                    items.any { it.id == selectedId }

        val canUndoExclude: Boolean
            get() = undoExclusionId != null && !reviewing && !excluding && !deciding

        val canDecide: Boolean
            get() =
                emailIntelligenceEnabled &&
                    selectedId != null &&
                    !reviewing &&
                    !excluding &&
                    !deciding &&
                    !sending &&
                    items.any { it.id == selectedId }

        val canSendReply: Boolean
            get() =
                emailIntelligenceEnabled &&
                    sendingEnabled &&
                    selectedId != null &&
                    suggestedReply.isNotBlank() &&
                    replyRecipient.isNotBlank() &&
                    !reviewing &&
                    !excluding &&
                    !deciding &&
                    !sending

        val canPrepareForward: Boolean
            get() =
                emailIntelligenceEnabled &&
                    selectedId != null &&
                    !reviewing &&
                    !excluding &&
                    !deciding &&
                    !sending

        val canSendForward: Boolean
            get() =
                canPrepareForward &&
                    sendingEnabled &&
                    forwardPreview != null &&
                    forwardRecipient.isNotBlank()
    }

    data class Error(
        val message: String,
        val connectivityIssue: Boolean = false
    ) : GmailIntakeUiState()
}

/** Successful 0..N Gmail Review result handed to the existing S5 proposal-review surface. */
data class GmailReviewReady(
    val sourceText: String,
    val proposals: List<TaskSuggestionWire>
)
