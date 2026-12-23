package com.aicommunication.assistant.messages

import android.app.Application
import android.app.Notification
import android.app.Person
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class MessagesNotificationExtractorTest {
    private val context = RuntimeEnvironment.getApplication()

    @Test
    fun extract_readsDocumentedNotificationFieldsOnly() {
        val person = Person.Builder().setName("Ada").build()
        val notification =
            Notification.Builder(context, "messages")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Ada")
                .setContentText("Can you call me")
                .setStyle(
                    Notification.MessagingStyle(person)
                        .setGroupConversation(false)
                        .addMessage("Can you call me", 1_700_000_000_000L, person)
                )
                .build()

        val observed =
            MessagesNotificationExtractor.extract(
                packageName = GoogleMessagesPackages.GOOGLE_MESSAGES,
                notificationKey = "key-1",
                notificationId = 7,
                postTimeMs = 1_700_000_000_000L,
                notification = notification
            )

        assertEquals(GoogleMessagesPackages.GOOGLE_MESSAGES, observed.packageName)
        assertEquals("key-1", observed.notificationKey)
        assertEquals(7, observed.notificationId)
        assertEquals("Ada", observed.title)
        assertEquals("Can you call me", observed.text)
        assertEquals(false, observed.isGroupConversation)
        assertEquals(false, observed.messagingStyleIsGroup)
        assertTrue(observed.messagingStylePresent)
        assertEquals(1, observed.messagingStyleSenderCount)
        assertEquals("Can you call me", observed.latestMessageText)
        assertFalse(observed.isGroupSummary)
        assertTrue(observed.extraKeys.contains(Notification.EXTRA_TITLE))
        assertTrue(observed.extraKeys.contains(Notification.EXTRA_TEXT))
        assertEquals(1, observed.messages.size)
        assertEquals("Can you call me", observed.messages.single().text)
        assertEquals(1_700_000_000_000L, observed.messages.single().timestampMs)
        assertEquals("Ada", observed.messages.single().senderName)
        assertEquals(1, observed.rawMessagesExtraCount)
        assertEquals(0, observed.historicMessagesExtraCount)
        assertEquals(1, observed.messageSenderNameCount)
        val shape = MessagesNotificationShape.from(observed)
        val line = shape.debugLine()
        assertTrue(line.indexOf("title=") < line.indexOf("keys="))
        assertTrue(line.contains("messagingStyleMessageCount=1"))
        assertTrue(line.contains("rawMessagesExtraCount=1"))
        assertFalse(line.contains("Ada"))
        assertFalse(line.contains("Can you call me"))
    }

    @Test
    fun extract_readsEachStackedMessagingStyleMessage() {
        val person = Person.Builder().setName("Pat Tenant").build()
        val notification =
            Notification.Builder(context, "messages")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Pat Tenant")
                .setContentText("Tenant in Unit 304 reports a water leak")
                .setStyle(
                    Notification.MessagingStyle(person)
                        .setGroupConversation(false)
                        .addMessage("Your verification code is 482910", 1_700_000_000_000L, person)
                        .addMessage(
                            "Fraud alert: $450.00 charged to card ending 1234",
                            1_700_000_001_000L,
                            person
                        )
                        .addMessage(
                            "Tenant in Unit 304 reports a water leak",
                            1_700_000_002_000L,
                            person
                        )
                )
                .build()

        val observed =
            MessagesNotificationExtractor.extract(
                packageName = GoogleMessagesPackages.GOOGLE_MESSAGES,
                notificationKey =
                "0|com.google.android.apps.messaging|2|" +
                    "com.google.android.apps.messaging:incoming_message:2017|10255",
                notificationId = 2,
                postTimeMs = 1_700_000_002_000L,
                notification = notification
            )

        assertEquals(3, observed.messages.size)
        assertEquals(3, observed.rawMessagesExtraCount)
        assertEquals(3, observed.messageSenderNameCount)
        assertEquals("Your verification code is 482910", observed.messages[0].text)
        assertEquals(1_700_000_000_000L, observed.messages[0].timestampMs)
        assertEquals(
            "Fraud alert: $450.00 charged to card ending 1234",
            observed.messages[1].text
        )
        assertEquals(
            "Tenant in Unit 304 reports a water leak",
            observed.messages[2].text
        )
        assertEquals(
            "Tenant in Unit 304 reports a water leak",
            observed.latestMessageText
        )
    }

    @Test
    fun extract_marksGroupSummaryAndAbsentGroupExtra() {
        val notification =
            Notification.Builder(context, "messages")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("3 messages")
                .setGroup("thread")
                .setGroupSummary(true)
                .build()

        val observed =
            MessagesNotificationExtractor.extract(
                packageName = GoogleMessagesPackages.GOOGLE_MESSAGES,
                notificationKey = "summary",
                notificationId = 1,
                postTimeMs = 1L,
                notification = notification
            )

        assertTrue(observed.isGroupSummary)
        assertNull(observed.isGroupConversation)
        assertFalse(observed.messagingStylePresent)
    }

    @Test
    fun extract_readsParticipantDestinationWithoutUsingItAsTitle() {
        val notification =
            Notification.Builder(context, "messages")
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentText("Urgent: tenant in unit 304 has a water leak")
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setStyle(
                    Notification.MessagingStyle(" ")
                        .setGroupConversation(false)
                        .addMessage(
                            "Urgent: tenant in unit 304 has a water leak",
                            1_700_000_000_000L,
                            null as Person?
                        )
                )
                .build()
        notification.extras.putString(
            MessagesNotificationExtractor.PARTICIPANT_DESTINATION_EXTRA,
            "  +16043732370  "
        )

        val observed =
            MessagesNotificationExtractor.extract(
                packageName = GoogleMessagesPackages.GOOGLE_MESSAGES,
                notificationKey = "s24-rcs",
                notificationId = 3,
                postTimeMs = 1_700_000_000_000L,
                notification = notification
            )

        assertNull(observed.title)
        assertNull(observed.singlePersonName)
        assertNull(observed.messages.single().senderName)
        assertEquals("+16043732370", observed.participantDestination)

        notification.extras.putString(
            MessagesNotificationExtractor.PARTICIPANT_DESTINATION_EXTRA,
            "+16043732370,+16045550100"
        )
        val ambiguous =
            MessagesNotificationExtractor.extract(
                packageName = GoogleMessagesPackages.GOOGLE_MESSAGES,
                notificationKey = "s24-rcs",
                notificationId = 3,
                postTimeMs = 1_700_000_000_000L,
                notification = notification
            )
        assertNull(ambiguous.participantDestination)
        assertTrue(
            observed.extraKeys.contains(
                MessagesNotificationExtractor.PARTICIPANT_DESTINATION_EXTRA
            )
        )
        val eligible =
            MessagesEligibility.classify(observed) as MessagesEligibilityDecision.Eligible
        assertEquals("+16043732370", eligible.senderLabel)
        val line = MessagesNotificationShape.from(observed).debugLine()
        assertFalse(line.contains("+16043732370"))
        assertFalse(line.contains("6043732370"))
    }
}
