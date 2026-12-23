package com.aicommunication.assistant.messages

import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.tasks.RecipientOwnerRepository
import com.aicommunication.assistant.tasks.RecipientWire
import java.time.Instant
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Opt-in automatic Messages Intelligence upload.
 *
 * Runs only when the Owner enabled automatic intake. Filters OTP/financial content
 * through existing eligibility, excludes known personal Recipients, and uploads with
 * Owner authentication. Does not send messages or mark conversations read.
 *
 * Temporary interruptions keep the minimum pending tuple and retry with the same
 * idempotency key. Device toggle off and notification-access revocation clear that
 * queue. A server-disabled 404 pauses further POSTs in the current flush and keeps
 * the item until a later recovery trigger or the 24-hour pending TTL.
 */
class MessagesAutomaticIntake(
    private val settings: MessagesAutomaticIntakeSettings,
    private val pendingStore: MessagesPendingIntakeStore,
    private val repository: MessagesOwnerRepository,
    private val recipients: RecipientOwnerRepository,
    private val access: MessagesNotificationAccess? = null,
    private val processedStore: MessagesProcessedOccurrenceStore =
        MessagesProcessedOccurrenceStore.inMemory(),
    private val diagnostics: MessagesNotificationShapeProbe? = null,
    private val clock: () -> Long = { System.currentTimeMillis() }
) {
    private val mutex = Mutex()

    fun isEnabled(): Boolean = settings.isEnabled()

    fun setEnabled(enabled: Boolean) {
        settings.setEnabled(enabled)
        if (!enabled) {
            pendingStore.clear()
            processedStore.clear()
        }
    }

    fun onNotificationAccessRevoked() {
        pendingStore.clear()
        processedStore.clear()
    }

    suspend fun onEligible(
        observation: MessagesNotificationObservation,
        eligible: MessagesEligibilityDecision.Eligible
    ) {
        if (!canCollect()) {
            diagnostics?.appendOutcome(collectBlockReason())
            return
        }
        if (MessagesSensitiveContent.isOtpOrFinancial(eligible.displayText, eligible.senderLabel)) {
            diagnostics?.appendOutcome("OTP_OR_FINANCIAL")
            return
        }
        val sourceOccurrenceId = MessagesOccurrenceIdentity.from(observation, eligible.displayText)
        if (processedStore.contains(sourceOccurrenceId, clock())) {
            diagnostics?.appendOutcome("ALREADY_PROCESSED")
            return
        }
        val senderPhone =
            MessagesPhone.normalize(eligible.senderLabel)
                ?: MessagesPhone.normalize(observation.title)
                ?: MessagesPhone.normalize(observation.participantDestination)
        val recipientList = loadRecipients()
        if (recipientList == null) {
            diagnostics?.appendOutcome("RECIPIENTS_LOAD_FAILED")
        }
        if (recipientList != null &&
            !MessagesProfessionalGate.isAuthorizedForUpload(
                eligible.senderLabel,
                senderPhone,
                eligible.displayText,
                recipientList
            )
        ) {
            diagnostics?.appendOutcome("NOT_PROFESSIONAL")
            return
        }
        pendingStore.enqueue(
            PendingMessagesIntake(
                idempotencyKey = MessagesOwnerRepository.newIntakeIdempotencyKey(),
                sourceOccurrenceId = sourceOccurrenceId,
                selectedText = eligible.displayText,
                observedAt = Instant.ofEpochMilli(observedAtMs(observation)).toString(),
                senderLabel = eligible.senderLabel,
                senderPhone = senderPhone,
                createdAt = Instant.ofEpochMilli(clock()).toString()
            ),
            clock()
        )
        diagnostics?.appendOutcome("ENQUEUED")
        flush(recipientList)
    }

    suspend fun flush(knownRecipients: List<RecipientWire>? = null) {
        if (!canCollect()) return
        mutex.withLock {
            if (pendingStore.readAll(clock()).isEmpty()) return
            val recipientList = knownRecipients ?: loadRecipients()
            if (recipientList == null) {
                diagnostics?.appendOutcome("RECIPIENTS_LOAD_FAILED")
                return
            }
            pendingStore.readAll(clock()).forEach { item ->
                if (!canCollect()) {
                    diagnostics?.appendOutcome(collectBlockReason())
                    return
                }
                val otp = MessagesSensitiveContent.isOtpOrFinancial(
                    item.selectedText,
                    item.senderLabel
                )
                val authorized = MessagesProfessionalGate.isAuthorizedForUpload(
                    item.senderLabel,
                    item.senderPhone,
                    item.selectedText,
                    recipientList
                )
                if (otp || !authorized) {
                    pendingStore.remove(item.sourceOccurrenceId, clock())
                    processedStore.remember(item.sourceOccurrenceId, clock())
                    diagnostics?.appendOutcome(
                        if (otp) "OTP_OR_FINANCIAL" else "NOT_PROFESSIONAL"
                    )
                    return@forEach
                }
                when (
                    val result =
                        repository.createIntake(
                            idempotencyKey = item.idempotencyKey,
                            sourceOccurrenceId = item.sourceOccurrenceId,
                            selectedText = item.selectedText,
                            observedAt = item.observedAt,
                            senderLabel = item.senderLabel,
                            senderPhone = item.senderPhone
                        )
                ) {
                    is OwnerApiResult.Success -> {
                        pendingStore.remove(item.sourceOccurrenceId, clock())
                        processedStore.remember(item.sourceOccurrenceId, clock())
                        diagnostics?.appendOutcome("UPLOADED")
                    }
                    is OwnerApiResult.HttpError -> {
                        diagnostics?.appendOutcome("HTTP_ERROR_${result.httpStatus}")
                        when {
                            result.httpStatus == 400 -> {
                                pendingStore.remove(item.sourceOccurrenceId, clock())
                                processedStore.remember(item.sourceOccurrenceId, clock())
                            }
                            result.httpStatus == 404 -> return
                            isTemporaryHttpStatus(result.httpStatus) -> Unit
                            else -> Unit
                        }
                    }
                    OwnerApiResult.Unauthorized ->
                        diagnostics?.appendOutcome("HTTP_ERROR_401")
                    OwnerApiResult.Connectivity,
                    OwnerApiResult.NotConfigured,
                    is OwnerApiResult.Unexpected ->
                        diagnostics?.appendOutcome("NETWORK_ERROR")
                }
            }
        }
    }

    private fun canCollect(): Boolean {
        if (!settings.isEnabled()) return false
        if (access != null && !access.isEnabled()) {
            pendingStore.clear()
            processedStore.clear()
            return false
        }
        return true
    }

    private fun collectBlockReason(): String = if (!settings.isEnabled()) {
        "TOGGLE_OFF"
    } else {
        "ACCESS_REVOKED"
    }

    private fun observedAtMs(observation: MessagesNotificationObservation): Long {
        val messageTimestamp = observation.messages.singleOrNull()?.timestampMs ?: 0L
        return if (messageTimestamp > 0L) messageTimestamp else observation.postTimeMs
    }

    private suspend fun loadRecipients(): List<RecipientWire>? {
        val collected = mutableListOf<RecipientWire>()
        var cursor: String? = null
        repeat(5) {
            when (val page = recipients.listActiveRecipients(cursor)) {
                is OwnerApiResult.Success -> {
                    collected += page.value.items
                    cursor = page.value.nextCursor
                    if (cursor.isNullOrBlank()) return collected
                }
                else -> return null
            }
        }
        return collected
    }

    companion object {
        fun isTemporaryHttpStatus(status: Int): Boolean =
            status == 408 || status == 429 || status in 500..599
    }
}
