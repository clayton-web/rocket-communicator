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
 */
class MessagesAutomaticIntake(
    private val settings: MessagesAutomaticIntakeSettings,
    private val pendingStore: MessagesPendingIntakeStore,
    private val repository: MessagesOwnerRepository,
    private val recipients: RecipientOwnerRepository,
    private val clock: () -> Long = { System.currentTimeMillis() }
) {
    private val mutex = Mutex()

    fun isEnabled(): Boolean = settings.isEnabled()

    fun setEnabled(enabled: Boolean) {
        settings.setEnabled(enabled)
        if (!enabled) {
            pendingStore.clear()
        }
    }

    suspend fun onEligible(
        observation: MessagesNotificationObservation,
        eligible: MessagesEligibilityDecision.Eligible
    ) {
        if (!settings.isEnabled()) return
        if (MessagesSensitiveContent.isOtpOrFinancial(eligible.displayText, eligible.senderLabel)) {
            return
        }
        val senderPhone =
            MessagesPhone.normalize(eligible.senderLabel)
                ?: MessagesPhone.normalize(observation.title)
        val recipientList = loadRecipients() ?: return
        if (!MessagesProfessionalGate.isAuthorizedForUpload(
                eligible.senderLabel,
                senderPhone,
                eligible.displayText,
                recipientList
            )
        ) {
            return
        }
        val pending =
            PendingMessagesIntake(
                idempotencyKey = MessagesOwnerRepository.newIntakeIdempotencyKey(),
                sourceOccurrenceId = observation.notificationKey,
                selectedText = eligible.displayText,
                observedAt = Instant.ofEpochMilli(observation.postTimeMs).toString(),
                senderLabel = eligible.senderLabel,
                senderPhone = senderPhone,
                createdAt = Instant.ofEpochMilli(clock()).toString()
            )
        pendingStore.enqueue(pending, clock())
        flush()
    }

    suspend fun flush() {
        if (!settings.isEnabled()) return
        mutex.withLock {
            pendingStore.readAll(clock()).forEach { item ->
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
                    is OwnerApiResult.Success -> pendingStore.remove(
                        item.sourceOccurrenceId,
                        clock()
                    )
                    is OwnerApiResult.HttpError ->
                        if (result.httpStatus == 404 || result.httpStatus == 400) {
                            pendingStore.remove(item.sourceOccurrenceId, clock())
                        }
                    else -> Unit
                }
            }
        }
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
}
