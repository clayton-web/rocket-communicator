package com.aicommunication.assistant.messages

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MessagesIntakeDiagnosticsTest {
    @Test
    fun disabledProbe_recordsNothing() {
        val probe = MessagesNotificationShapeProbe(enabled = false)
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        MessagesNotificationIntake.handle(
            observation(
                title = "SECRET-SENDER",
                text = "SECRET-BODY",
                notificationKey = "secret-key"
            ),
            store,
            probe,
            deliverySource = MessagesNotificationIntake.DELIVERY_POSTED,
            clock = { 1_700_000_000_000L }
        )
        assertTrue(probe.recent().isEmpty())
        assertTrue(probe.recentEvents().isEmpty())
        assertTrue(probe.recentLines().isEmpty())
    }

    @Test
    fun postedStackedNotification_recordsCountsAndReasonsWithoutPrivateContent() {
        val probe = MessagesNotificationShapeProbe(enabled = true)
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        val stacked =
            observation(
                notificationKey = "secret-conversation-key",
                title = "SECRET-SENDER",
                text = "Your verification code is 482910\nTenant leak",
                bigText = "Your verification code is 482910\nTenant leak",
                latestMessageText = "Tenant leak",
                singlePersonName = "SECRET-SENDER",
                messages =
                listOf(
                    MessagesStyleMessage(
                        text = "Your verification code is 482910",
                        timestampMs = 1_700_000_000_000L,
                        senderName = "SECRET-SENDER",
                        dataMimeType = null
                    ),
                    MessagesStyleMessage(
                        text = "Tenant leak",
                        timestampMs = 1_700_000_001_000L,
                        senderName = "SECRET-SENDER",
                        dataMimeType = null
                    )
                )
            )
        MessagesNotificationIntake.handle(
            stacked,
            store,
            probe,
            deliverySource = MessagesNotificationIntake.DELIVERY_POSTED,
            clock = { 1_700_000_002_000L }
        )

        val event = probe.recentEvents().single()
        assertEquals(MessagesNotificationIntake.DELIVERY_POSTED, event.deliverySource)
        assertEquals(1_700_000_002_000L, event.recordedAtMs)
        assertEquals(2, event.shape.messagingStyleMessageCount)
        assertEquals(2, MessagesStackedMessages.candidates(stacked).size)
        assertEquals(0, event.candidateCount)
        assertEquals("OTP_OR_FINANCIAL", event.topLevelOutcome)
        assertEquals(listOf("TOGGLE_OFF"), event.outcomes)
        val line = event.debugLine()
        assertTrue(line.contains("src=posted"))
        assertTrue(line.contains("messages=2"))
        assertFalse(line.contains("SECRET-SENDER"))
        assertFalse(line.contains("verification code"))
        assertFalse(line.contains("Tenant leak"))
        assertFalse(line.contains("secret-conversation-key"))
        assertFalse(line.contains("+1604"))
    }

    @Test
    fun groupOrMissingSender_recordsTopLevelRejectionAndZeroCandidates() {
        val probe = MessagesNotificationShapeProbe(enabled = true)
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        MessagesNotificationIntake.handle(
            observation(
                notificationKey = "group-key",
                isGroupConversation = true,
                peopleCount = 3,
                messagingStyleIsGroup = true
            ),
            store,
            probe,
            clock = { 10L }
        )
        MessagesNotificationIntake.handle(
            observation(
                notificationKey = "missing-sender-key",
                title = null,
                singlePersonName = null
            ),
            store,
            probe,
            deliverySource = MessagesNotificationIntake.DELIVERY_CONNECTED,
            clock = { 11L }
        )

        val events = probe.recentEvents()
        assertEquals(2, events.size)
        assertEquals("MISSING_SENDER", events[0].topLevelOutcome)
        assertEquals(MessagesNotificationIntake.DELIVERY_CONNECTED, events[0].deliverySource)
        assertEquals(listOf("TOGGLE_OFF"), events[0].outcomes)
        assertEquals("GROUP_OR_AMBIGUOUS", events[1].topLevelOutcome)
        assertEquals(0, events[1].candidateCount)
        events.forEach { event ->
            val line = event.debugLine()
            assertFalse(line.contains("group-key"))
            assertFalse(line.contains("missing-sender-key"))
        }
    }
}
