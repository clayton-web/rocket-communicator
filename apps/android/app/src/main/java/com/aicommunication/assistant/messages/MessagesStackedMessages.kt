package com.aicommunication.assistant.messages

/**
 * Splits a stacked Google Messages notification into per-message observations.
 *
 * When MessagingStyle messages are present, each entry is classified on its own text
 * and MIME type so an earlier OTP or bank alert cannot hide a later eligible message.
 * When they are absent, the original observation is the fail-closed single-message
 * fallback.
 */
object MessagesStackedMessages {
    fun candidates(
        observation: MessagesNotificationObservation
    ): List<MessagesNotificationObservation> {
        if (!GoogleMessagesPackages.isAllowed(observation.packageName)) {
            return emptyList()
        }
        if (observation.notificationKey.isBlank() || observation.isGroupSummary) {
            return emptyList()
        }
        if (isPositiveGroup(observation) || !isPositiveOneToOne(observation)) {
            return emptyList()
        }
        if (observation.messages.isEmpty()) {
            return listOf(observation)
        }
        val ordinals = mutableMapOf<String, Int>()
        return observation.messages.map { message ->
            val stampKey =
                "${message.timestampMs}|${message.text.orEmpty()}|${message.senderName.orEmpty()}"
            val ordinal = ordinals.getOrDefault(stampKey, 0)
            ordinals[stampKey] = ordinal + 1
            val mime = message.dataMimeType
            observation.copy(
                text = message.text,
                bigText = null,
                latestMessageText = message.text,
                postTimeMs =
                if (message.timestampMs > 0L) {
                    message.timestampMs
                } else {
                    observation.postTimeMs
                },
                singlePersonName = message.senderName ?: observation.singlePersonName,
                hasPicture = false,
                hasMediaSession = false,
                hasNonTextMessageMime =
                !mime.isNullOrBlank() && !mime.startsWith("text/"),
                messages = listOf(message.copy(ordinal = ordinal))
            )
        }
    }

    private fun isPositiveGroup(observation: MessagesNotificationObservation): Boolean =
        observation.isGroupConversation == true ||
            observation.messagingStyleIsGroup == true ||
            (observation.peopleCount != null && observation.peopleCount > 1) ||
            (
                observation.messagingStyleSenderCount != null &&
                    observation.messagingStyleSenderCount > 1
                )

    private fun isPositiveOneToOne(observation: MessagesNotificationObservation): Boolean =
        observation.isGroupConversation == false ||
            observation.messagingStyleIsGroup == false ||
            observation.peopleCount == 1
}
