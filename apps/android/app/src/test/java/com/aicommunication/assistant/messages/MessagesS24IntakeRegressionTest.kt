package com.aicommunication.assistant.messages

import android.app.Application
import android.content.Context
import com.aicommunication.assistant.network.AccessTokenProvider
import com.aicommunication.assistant.network.ApiConfig
import com.aicommunication.assistant.network.ConnectivityMonitor
import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerHttpClientFactory
import com.aicommunication.assistant.tasks.RecipientOwnerRepository
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class MessagesS24IntakeRegressionTest {
    private lateinit var server: MockWebServer
    private lateinit var intake: MessagesAutomaticIntake
    private lateinit var settings: MessagesAutomaticIntakeSettings
    private lateinit var pending: MessagesPendingIntakeStore
    private lateinit var processed: MessagesProcessedOccurrenceStore

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val context = RuntimeEnvironment.getApplication()
        settings =
            MessagesAutomaticIntakeSettings(
                context.getSharedPreferences("mi-s24-auto", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        pending =
            MessagesPendingIntakeStore.forTests(
                context.getSharedPreferences("mi-s24-pending", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        processed =
            MessagesProcessedOccurrenceStore.forTests(
                context.getSharedPreferences("mi-s24-processed", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        val executor =
            OwnerApiExecutor(
                apiConfig = ApiConfig(server.url("/").toString().trimEnd('/')),
                httpClient = OwnerHttpClientFactory.create(enableSafeLogging = false),
                tokenProvider =
                object : AccessTokenProvider {
                    override suspend fun currentAccessToken(): String? = "access-token"
                    override suspend fun refreshAccessToken(): String? = null
                },
                connectivity =
                object : ConnectivityMonitor {
                    override fun isNetworkValidated(): Boolean = true
                }
            )
        intake =
            MessagesAutomaticIntake(
                settings = settings,
                pendingStore = pending,
                repository = MessagesOwnerRepository(executor),
                recipients = RecipientOwnerRepository(executor),
                access = FakeMessagesNotificationAccess(enabled = true),
                processedStore = processed
            )
        settings.setEnabled(true)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun sameConversationKey_distinctMessagesIncludingIdenticalText_uploadIndependently() =
        runBlocking {
            val first = conversationMessage("Confirmed", 1_700_000_000_000L)
            val second = conversationMessage("Can we meet?", 1_700_000_001_000L)
            val third = conversationMessage("Confirmed", 1_700_000_002_000L)
            val firstId = MessagesOccurrenceIdentity.from(first, "Confirmed")
            val secondId = MessagesOccurrenceIdentity.from(second, "Can we meet?")
            val thirdId = MessagesOccurrenceIdentity.from(third, "Confirmed")
            assertNotEquals(firstId, secondId)
            assertNotEquals(firstId, thirdId)
            assertEquals(S24_CONVERSATION_KEY, first.notificationKey)
            assertEquals(first.notificationKey, third.notificationKey)

            enqueueRecipientPage()
            enqueueIntakeSuccess("cmsg_1")
            post(first)
            enqueueRecipientPage()
            enqueueIntakeSuccess("cmsg_2")
            post(second)
            enqueueRecipientPage()
            enqueueIntakeSuccess("cmsg_3")
            post(third)

            val bodies = takeIntakeBodies()
            assertEquals(listOf(firstId, secondId, thirdId), bodies.map { it.sourceOccurrenceId })
            assertEquals(listOf("Confirmed", "Can we meet?", "Confirmed"), bodies.map { it.text })
            assertTrue(pending.readAll().isEmpty())
        }

    @Test
    fun repeatedNotificationRepost_doesNotUploadTheSameMessageTwice() = runBlocking {
        val message =
            conversationMessage(
                "Tenant in Unit 304 reports a water leak",
                1_700_000_000_000L
            )
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_repost")
        post(message)
        assertEquals(2, server.requestCount)

        post(message)
        post(message)
        assertEquals(2, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun syncRetryAndRestart_reuseTheSameOccurrenceIdentity() = runBlocking {
        val message = conversationMessage("Please send the lease renewal", 1_700_000_010_000L)
        val occurrenceId = MessagesOccurrenceIdentity.from(message, message.text!!)
        pending.enqueue(
            PendingMessagesIntake(
                idempotencyKey = "messages-intake-s24-retry",
                sourceOccurrenceId = occurrenceId,
                selectedText = message.text!!,
                observedAt = "2026-12-22T12:00:00Z",
                senderLabel = "Pat Tenant",
                senderPhone = "555-555-0100",
                createdAt = java.time.Instant.now().toString()
            )
        )
        enqueueRecipientPage()
        server.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"unavailable"}"""))
        intake.flush()
        assertEquals(1, pending.readAll().size)
        assertEquals("messages-intake-s24-retry", pending.readAll().single().idempotencyKey)

        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_retry")
        intake.flush()
        assertTrue(pending.readAll().isEmpty())
        assertTrue(processed.contains(occurrenceId))

        val restarted =
            MessagesAutomaticIntake(
                settings = settings,
                pendingStore = pending,
                repository = MessagesOwnerRepository(executor()),
                recipients = RecipientOwnerRepository(executor()),
                access = FakeMessagesNotificationAccess(enabled = true),
                processedStore = processed
            )
        restarted.onEligible(
            message,
            MessagesEligibilityDecision.Eligible(message.text!!, "Pat Tenant")
        )
        val intakeBodies = takeIntakeBodies()
        assertEquals(2, intakeBodies.size)
        assertTrue(intakeBodies.all { it.sourceOccurrenceId == occurrenceId })
        assertEquals(1, intakeBodies.map { it.idempotencyKey }.distinct().size)
    }

    @Test
    fun stackedOtpThenEligibleWorkMessage_uploadsOnlyTheEligibleText() = runBlocking {
        val stacked =
            stackedObservation(
                MessagesStyleMessage(
                    text = "Your verification code is 482910",
                    timestampMs = 1_700_000_000_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                ),
                MessagesStyleMessage(
                    text = "Fraud alert: $450.00 charged to card ending 1234",
                    timestampMs = 1_700_000_001_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                ),
                MessagesStyleMessage(
                    text = "Tenant in Unit 304 reports a water leak",
                    timestampMs = 1_700_000_002_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                )
            )
        val whole = MessagesEligibility.classify(stacked)
        assertTrue(whole is MessagesEligibilityDecision.NotReviewable)

        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_work")
        handleStacked(stacked)

        val bodies = takeIntakeBodies()
        assertEquals(1, bodies.size)
        assertEquals("Tenant in Unit 304 reports a water leak", bodies.single().text)
        assertFalse(bodies.single().raw.contains("verification code"))
        assertFalse(bodies.single().raw.contains("Fraud alert"))
        assertTrue(pending.readAll().isEmpty())
        pending.readAll().forEach { item ->
            assertFalse(item.selectedText.contains("verification code"))
            assertFalse(item.selectedText.contains("Fraud alert"))
        }
    }

    @Test
    fun stackedEligibleMessagesInQuickSuccession_areAllCaptured() = runBlocking {
        val stacked =
            stackedObservation(
                MessagesStyleMessage(
                    text = "Please send the lease renewal",
                    timestampMs = 1_700_000_000_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                ),
                MessagesStyleMessage(
                    text = "The tenant is waiting in the lobby",
                    timestampMs = 1_700_000_001_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                ),
                MessagesStyleMessage(
                    text = "Unit 304 still has the leak",
                    timestampMs = 1_700_000_002_000L,
                    senderName = "Pat Tenant",
                    dataMimeType = null
                )
            )
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_a")
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_b")
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_c")
        handleStacked(stacked)

        val bodies = takeIntakeBodies()
        assertEquals(
            listOf(
                "Please send the lease renewal",
                "The tenant is waiting in the lobby",
                "Unit 304 still has the leak"
            ),
            bodies.map { it.text }
        )
        assertEquals(3, bodies.map { it.sourceOccurrenceId }.distinct().size)
        assertTrue(pending.readAll().isEmpty())
    }

    private fun post(observation: MessagesNotificationObservation) = runBlocking {
        val decision = MessagesEligibility.classify(observation)
        intake.onEligible(observation, decision as MessagesEligibilityDecision.Eligible)
    }

    private fun handleStacked(observation: MessagesNotificationObservation) {
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        val probe = MessagesNotificationShapeProbe(enabled = true)
        MessagesNotificationIntake.handle(
            observation,
            store,
            probe,
            intake
        ) { block -> runBlocking { block() } }
    }

    private fun conversationMessage(
        text: String,
        timestampMs: Long
    ): MessagesNotificationObservation = observation(
        notificationKey = S24_CONVERSATION_KEY,
        title = "Pat Tenant",
        text = text,
        latestMessageText = text,
        singlePersonName = "Pat Tenant",
        postTimeMs = timestampMs,
        messages =
        listOf(
            MessagesStyleMessage(
                text = text,
                timestampMs = timestampMs,
                senderName = "Pat Tenant",
                dataMimeType = null
            )
        )
    )

    private fun stackedObservation(
        vararg messages: MessagesStyleMessage
    ): MessagesNotificationObservation {
        val latest = messages.last()
        val stackedText = messages.mapNotNull { it.text }.joinToString("\n")
        return observation(
            notificationKey = S24_CONVERSATION_KEY,
            title = "Pat Tenant",
            text = stackedText,
            bigText = stackedText,
            latestMessageText = latest.text,
            singlePersonName = "Pat Tenant",
            postTimeMs = latest.timestampMs,
            messages = messages.toList()
        )
    }

    private fun executor(): OwnerApiExecutor = OwnerApiExecutor(
        apiConfig = ApiConfig(server.url("/").toString().trimEnd('/')),
        httpClient = OwnerHttpClientFactory.create(enableSafeLogging = false),
        tokenProvider =
        object : AccessTokenProvider {
            override suspend fun currentAccessToken(): String? = "access-token"
            override suspend fun refreshAccessToken(): String? = null
        },
        connectivity =
        object : ConnectivityMonitor {
            override fun isNetworkValidated(): Boolean = true
        }
    )

    private fun enqueueRecipientPage() {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{"items":[{"id":"rcp_tenant","displayName":"Pat Tenant",""" +
                        """"email":"pat@example.com","active":true,"phone":"555-555-0100",""" +
                        """"relationshipLabel":"tenant"}],"nextCursor":null}"""
                )
        )
    }

    private fun enqueueIntakeSuccess(eventId: String) {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{"accepted":true,"duplicate":false,""" +
                        """"communicationEventId":"$eventId","exclusionReason":null}"""
                )
        )
    }

    private fun takeIntakeBodies(): List<CapturedIntake> {
        val captured = mutableListOf<CapturedIntake>()
        repeat(server.requestCount) {
            val request = server.takeRequest()
            if (request.path?.contains("/api/v1/messages/intake") == true) {
                val raw = request.body.readUtf8()
                captured +=
                    CapturedIntake(
                        sourceOccurrenceId = jsonString(raw, "sourceOccurrenceId"),
                        text = jsonString(raw, "selectedText"),
                        idempotencyKey = request.getHeader("Idempotency-Key").orEmpty(),
                        raw = raw
                    )
            }
        }
        return captured
    }

    private fun jsonString(raw: String, field: String): String {
        val match = Regex(""""$field"\s*:\s*"([^"]*)"""").find(raw)
        return requireNotNull(match).groupValues[1]
    }

    private data class CapturedIntake(
        val sourceOccurrenceId: String,
        val text: String,
        val idempotencyKey: String,
        val raw: String
    )

    companion object {
        const val S24_CONVERSATION_KEY =
            "0|com.google.android.apps.messaging|2|" +
                "com.google.android.apps.messaging:incoming_message:2017|10255"
    }
}
