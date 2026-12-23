package com.aicommunication.assistant.messages

/**
 * Privacy-safe presence/shape record for Galaxy S24+ notification verification (D181).
 *
 * Records which extras and flags were present, plus derived StatusBarNotification.key
 * structure, never message bodies, phone numbers, raw keys, or tags.
 * Enabled only by [MessagesDiagnosticsGate]. Not uploaded, not logged, not an analytics event.
 */
data class MessagesNotificationShape(
    val extraKeys: List<String>,
    val hasTitle: Boolean,
    val hasText: Boolean,
    val hasBigText: Boolean,
    val hasConversationTitle: Boolean,
    val hasPeople: Boolean,
    val peopleCount: Int?,
    val isGroupConversation: Boolean?,
    val isGroupSummary: Boolean,
    val messagingStylePresent: Boolean,
    val messagingStyleIsGroup: Boolean?,
    val messagingStyleSenderCount: Int?,
    val messagingStyleMessageCount: Int,
    val hasPicture: Boolean,
    val hasMediaSession: Boolean,
    val hasNonTextMessageMime: Boolean,
    val template: String?,
    val category: String?,
    val packageAllowed: Boolean,
    val keySegmentCount: Int,
    val keyPackageSegmentMatchesObservedPackage: Boolean,
    val keyTagPresence: MessagesNotificationKeyTagPresence,
    val keyTagClass: MessagesNotificationKeyTagClass,
    val keyTagLengthBucket: MessagesNotificationKeyTagLengthBucket,
    val keyTagEqualsSenderDisplayValue: Boolean,
    val keyTagEqualsTitleOrConversationTitle: Boolean,
    val keyTagEqualsPlainTextBody: Boolean,
    val rawMessagesExtraCount: Int,
    val historicMessagesExtraCount: Int,
    val peopleWithNameCount: Int,
    val peopleWithUriOrKeyCount: Int,
    val messageSenderNameCount: Int,
    val messageSenderUriOrKeyCount: Int
) {
    fun debugLine(): String {
        val group =
            when (isGroupConversation) {
                true -> "true"
                false -> "false"
                null -> "absent"
            }
        val styleGroup =
            when (messagingStyleIsGroup) {
                true -> "true"
                false -> "false"
                null -> "absent"
            }
        return "hasConversationTitle=$hasConversationTitle " +
            "title=$hasTitle text=$hasText bigText=$hasBigText " +
            "peopleCount=$peopleCount " +
            "isGroupConversation=$group isGroupSummary=$isGroupSummary " +
            "messagingStylePresent=$messagingStylePresent " +
            "messagingStyleIsGroup=$styleGroup " +
            "messagingStyleMessageCount=$messagingStyleMessageCount " +
            "rawMessagesExtraCount=$rawMessagesExtraCount " +
            "historicMessagesExtraCount=$historicMessagesExtraCount " +
            "peopleWithNameCount=$peopleWithNameCount " +
            "peopleWithUriOrKeyCount=$peopleWithUriOrKeyCount " +
            "messageSenderNameCount=$messageSenderNameCount " +
            "messageSenderUriOrKeyCount=$messageSenderUriOrKeyCount " +
            "people=$hasPeople/$peopleCount " +
            "groupExtra=$group groupSummary=$isGroupSummary " +
            "messaging=$messagingStylePresent messagingGroup=$styleGroup " +
            "senders=$messagingStyleSenderCount " +
            "messages=$messagingStyleMessageCount " +
            "picture=$hasPicture media=$hasMediaSession " +
            "nonTextMime=$hasNonTextMessageMime " +
            "template=${template ?: "absent"} category=${category ?: "absent"} " +
            "keySegments=$keySegmentCount " +
            "keyPackageSegmentMatchesObservedPackage=" +
            "$keyPackageSegmentMatchesObservedPackage " +
            "keyTagPresence=${keyTagPresence.debugLabel} " +
            "keyTagClass=${keyTagClass.debugLabel} " +
            "keyTagLengthBucket=${keyTagLengthBucket.debugLabel} " +
            "keyTagEqualsSenderDisplayValue=$keyTagEqualsSenderDisplayValue " +
            "keyTagEqualsTitleOrConversationTitle=$keyTagEqualsTitleOrConversationTitle " +
            "keyTagEqualsPlainTextBody=$keyTagEqualsPlainTextBody " +
            "keys=${extraKeys.joinToString(",")}"
    }

    companion object {
        fun from(observation: MessagesNotificationObservation): MessagesNotificationShape {
            val key = MessagesNotificationKeyStructure.from(observation)
            return MessagesNotificationShape(
                extraKeys = observation.extraKeys.sorted(),
                hasTitle = observation.title != null,
                hasText = observation.text != null,
                hasBigText = observation.bigText != null,
                hasConversationTitle = observation.conversationTitle != null,
                hasPeople = observation.peopleCount != null,
                peopleCount = observation.peopleCount,
                isGroupConversation = observation.isGroupConversation,
                isGroupSummary = observation.isGroupSummary,
                messagingStylePresent = observation.messagingStylePresent,
                messagingStyleIsGroup = observation.messagingStyleIsGroup,
                messagingStyleSenderCount = observation.messagingStyleSenderCount,
                messagingStyleMessageCount = observation.messages.size,
                hasPicture = observation.hasPicture,
                hasMediaSession = observation.hasMediaSession,
                hasNonTextMessageMime = observation.hasNonTextMessageMime,
                template = observation.template,
                category = observation.category,
                packageAllowed = GoogleMessagesPackages.isAllowed(observation.packageName),
                keySegmentCount = key.keySegmentCount,
                keyPackageSegmentMatchesObservedPackage =
                key.keyPackageSegmentMatchesObservedPackage,
                keyTagPresence = key.keyTagPresence,
                keyTagClass = key.keyTagClass,
                keyTagLengthBucket = key.keyTagLengthBucket,
                keyTagEqualsSenderDisplayValue = key.keyTagEqualsSenderDisplayValue,
                keyTagEqualsTitleOrConversationTitle =
                key.keyTagEqualsTitleOrConversationTitle,
                keyTagEqualsPlainTextBody = key.keyTagEqualsPlainTextBody,
                rawMessagesExtraCount = observation.rawMessagesExtraCount,
                historicMessagesExtraCount = observation.historicMessagesExtraCount,
                peopleWithNameCount = observation.peopleWithNameCount,
                peopleWithUriOrKeyCount = observation.peopleWithUriOrKeyCount,
                messageSenderNameCount = observation.messageSenderNameCount,
                messageSenderUriOrKeyCount = observation.messageSenderUriOrKeyCount
            )
        }
    }
}

class MessagesNotificationShapeProbe(
    private val enabled: Boolean,
    private val maxShapes: Int = 10
) {
    private val lock = Any()
    private val shapes = ArrayDeque<MessagesNotificationShape>()
    private val events = ArrayDeque<MessagesIntakeDiagnosticEvent>()

    fun isEnabled(): Boolean = enabled

    fun record(observation: MessagesNotificationObservation) {
        if (!enabled) return
        record(MessagesNotificationShape.from(observation))
    }

    fun record(shape: MessagesNotificationShape) {
        if (!enabled) return
        synchronized(lock) {
            shapes.addFirst(shape)
            while (shapes.size > maxShapes) {
                shapes.removeLast()
            }
        }
    }

    fun recordDelivery(
        observation: MessagesNotificationObservation,
        deliverySource: String,
        recordedAtMs: Long,
        candidateCount: Int,
        topLevelOutcome: String,
        automaticIntakeEnabled: Boolean,
        outcomes: List<String>
    ) {
        if (!enabled) return
        val shape = MessagesNotificationShape.from(observation)
        val event =
            MessagesIntakeDiagnosticEvent(
                recordedAtMs = recordedAtMs,
                deliverySource = deliverySource,
                shape = shape,
                candidateCount = candidateCount,
                topLevelOutcome = topLevelOutcome,
                automaticIntakeEnabled = automaticIntakeEnabled,
                outcomes = outcomes
            )
        synchronized(lock) {
            shapes.addFirst(shape)
            events.addFirst(event)
            while (shapes.size > maxShapes) {
                shapes.removeLast()
            }
            while (events.size > maxShapes) {
                events.removeLast()
            }
        }
    }

    fun appendOutcome(code: String) {
        if (!enabled || code.isBlank()) return
        synchronized(lock) {
            val latest = events.firstOrNull() ?: return
            events.removeFirst()
            events.addFirst(latest.copy(outcomes = latest.outcomes + code))
        }
    }

    fun recent(): List<MessagesNotificationShape> = synchronized(lock) { shapes.toList() }

    fun recentEvents(): List<MessagesIntakeDiagnosticEvent> = synchronized(lock) { events.toList() }

    fun recentLines(): List<String> = recentEvents().map { it.debugLine() }

    fun clear() {
        synchronized(lock) {
            shapes.clear()
            events.clear()
        }
    }
}
