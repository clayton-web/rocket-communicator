package com.aicommunication.assistant.messages

import android.service.notification.StatusBarNotification

/**
 * Device-local Google Messages notification intake (D181 first slice).
 *
 * Allowlisted packages only. Manual Review still records the notification as one local
 * item. Automatic intake inspects MessagingStyle messages independently when present.
 * No interpretation, no TaskSuggestion, no Task, no Exclude Number.
 */
object MessagesNotificationIntake {
    fun onPosted(
        sbn: StatusBarNotification,
        store: MessagesLocalReviewStore,
        probe: MessagesNotificationShapeProbe,
        automaticIntake: MessagesAutomaticIntake? = null,
        deliverySource: String = DELIVERY_POSTED,
        clock: () -> Long = { System.currentTimeMillis() },
        launchUpload: ((suspend () -> Unit) -> Unit)? = null
    ) {
        if (!GoogleMessagesPackages.isAllowed(sbn.packageName.orEmpty())) {
            return
        }
        handle(
            observation = MessagesNotificationExtractor.extract(sbn),
            store = store,
            probe = probe,
            automaticIntake = automaticIntake,
            deliverySource = deliverySource,
            clock = clock,
            launchUpload = launchUpload
        )
    }

    fun handle(
        observation: MessagesNotificationObservation,
        store: MessagesLocalReviewStore,
        probe: MessagesNotificationShapeProbe,
        automaticIntake: MessagesAutomaticIntake? = null,
        deliverySource: String = DELIVERY_POSTED,
        clock: () -> Long = { System.currentTimeMillis() },
        launchUpload: ((suspend () -> Unit) -> Unit)? = null
    ) {
        if (!GoogleMessagesPackages.isAllowed(observation.packageName)) {
            return
        }
        val decision = MessagesEligibility.classify(observation)
        val automaticEnabled = automaticIntake?.isEnabled() == true
        val candidates =
            if (automaticEnabled) {
                MessagesStackedMessages.candidates(observation)
            } else {
                emptyList()
            }
        val initialOutcomes = mutableListOf<String>()
        if (!automaticEnabled) {
            initialOutcomes += "TOGGLE_OFF"
        } else if (candidates.isEmpty()) {
            initialOutcomes += skipReason(observation, decision)
        }
        probe.recordDelivery(
            observation = observation,
            deliverySource = deliverySource,
            recordedAtMs = clock(),
            candidateCount = candidates.size,
            topLevelOutcome = outcomeCode(decision),
            automaticIntakeEnabled = automaticEnabled,
            outcomes = initialOutcomes
        )
        store.record(observation, decision)
        if (automaticEnabled) {
            launchUpload?.invoke {
                candidates.forEach { candidate ->
                    val candidateDecision = MessagesEligibility.classify(candidate)
                    if (candidateDecision is MessagesEligibilityDecision.Eligible) {
                        probe.appendOutcome("ELIGIBLE")
                        automaticIntake.onEligible(candidate, candidateDecision)
                    } else {
                        probe.appendOutcome(outcomeCode(candidateDecision))
                    }
                }
            }
        }
    }

    private fun skipReason(
        observation: MessagesNotificationObservation,
        decision: MessagesEligibilityDecision
    ): String {
        if (observation.isGroupSummary) return "SUMMARY_OR_GROUPED"
        if (decision is MessagesEligibilityDecision.NotReviewable) {
            return decision.reason.name
        }
        return "CANDIDATES_EMPTY"
    }

    private fun outcomeCode(decision: MessagesEligibilityDecision): String = when (decision) {
        is MessagesEligibilityDecision.Eligible -> "ELIGIBLE"
        is MessagesEligibilityDecision.NotReviewable -> decision.reason.name
    }

    const val DELIVERY_POSTED = "posted"
    const val DELIVERY_CONNECTED = "connected"
}
