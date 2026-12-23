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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class MessagesS24SenderFallbackTest {
    private lateinit var server: MockWebServer
    private lateinit var intake: MessagesAutomaticIntake
    private lateinit var pending: MessagesPendingIntakeStore

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val context = RuntimeEnvironment.getApplication()
        val settings =
            MessagesAutomaticIntakeSettings(
                context.getSharedPreferences("mi-s24-sender-auto", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        pending =
            MessagesPendingIntakeStore.forTests(
                context.getSharedPreferences("mi-s24-sender-pending", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        val processed =
            MessagesProcessedOccurrenceStore.forTests(
                context.getSharedPreferences("mi-s24-sender-processed", Context.MODE_PRIVATE)
                    .also { it.edit().clear().commit() }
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
    fun sequentialS24RcsShape_rejectsOtpAndUploadsEligibleWorkTexts() = runBlocking {
        val otp = s24RcsObservation("Your verification code is 482910", 1_700_000_000_000L)
        val leak =
            s24RcsObservation(
                "Urgent: tenant in unit 304 has a water leak",
                1_700_000_001_000L
            )
        val offer =
            s24RcsObservation(
                "Seller wants to review the offer at 4pm",
                1_700_000_002_000L
            )

        assertEquals(
            MessagesIneligibilityReason.OTP_OR_FINANCIAL,
            (MessagesEligibility.classify(otp) as MessagesEligibilityDecision.NotReviewable)
                .reason
        )
        val leakEligible =
            MessagesEligibility.classify(leak) as MessagesEligibilityDecision.Eligible
        val offerEligible =
            MessagesEligibility.classify(offer) as MessagesEligibilityDecision.Eligible
        assertEquals(S24_DESTINATION, leakEligible.senderLabel)
        assertEquals(S24_DESTINATION, offerEligible.senderLabel)

        handle(otp)
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_leak")
        handle(leak)
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_offer")
        handle(offer)

        val bodies = takeIntakeBodies()
        assertEquals(
            listOf(
                "Urgent: tenant in unit 304 has a water leak",
                "Seller wants to review the offer at 4pm"
            ),
            bodies.map { it.text }
        )
        assertEquals(2, bodies.map { it.sourceOccurrenceId }.distinct().size)
        assertTrue(bodies.none { it.raw.contains("verification code") })
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun stackedS24RcsShape_splitsMessagesAndKeepsOtpLocal() = runBlocking {
        val stacked =
            s24RcsObservation(
                text = "Seller wants to review the offer at 4pm",
                timestampMs = 1_700_000_002_000L,
                messages =
                listOf(
                    MessagesStyleMessage(
                        text = "Your verification code is 482910",
                        timestampMs = 1_700_000_000_000L,
                        senderName = null,
                        dataMimeType = null
                    ),
                    MessagesStyleMessage(
                        text = "Urgent: tenant in unit 304 has a water leak",
                        timestampMs = 1_700_000_001_000L,
                        senderName = null,
                        dataMimeType = null
                    ),
                    MessagesStyleMessage(
                        text = "Seller wants to review the offer at 4pm",
                        timestampMs = 1_700_000_002_000L,
                        senderName = null,
                        dataMimeType = null
                    )
                )
            )
        val candidates = MessagesStackedMessages.candidates(stacked)
        assertEquals(3, candidates.size)
        assertTrue(candidates.all { it.participantDestination == S24_DESTINATION })
        assertEquals(
            MessagesIneligibilityReason.OTP_OR_FINANCIAL,
            (
                MessagesEligibility.classify(candidates[0])
                    as MessagesEligibilityDecision.NotReviewable
                ).reason
        )

        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_stack_leak")
        enqueueRecipientPage()
        enqueueIntakeSuccess("cmsg_stack_offer")
        handle(stacked)

        val bodies = takeIntakeBodies()
        assertEquals(
            listOf(
                "Urgent: tenant in unit 304 has a water leak",
                "Seller wants to review the offer at 4pm"
            ),
            bodies.map { it.text }
        )
        assertTrue(bodies.none { it.raw.contains("verification code") })
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun serviceBigTextWithoutOneToOneMetadata_staysGroupOrAmbiguous() {
        val decision =
            MessagesEligibility.classify(
                observation(
                    title = null,
                    text = "Messages is running",
                    bigText = "Messages is running",
                    category = "service",
                    template = "android.app.Notification\$BigTextStyle",
                    isGroupConversation = null,
                    peopleCount = null,
                    singlePersonName = null,
                    messagingStylePresent = false,
                    messagingStyleIsGroup = null,
                    messagingStyleSenderCount = null,
                    participantDestination = S24_DESTINATION
                )
            )
        assertEquals(
            MessagesIneligibilityReason.GROUP_OR_AMBIGUOUS,
            (decision as MessagesEligibilityDecision.NotReviewable).reason
        )
    }

    @Test
    fun missingBlankOrMalformedDestination_staysMissingSender() {
        listOf(
            null,
            "   ",
            "+16043732370,+16045550100",
            "+16043732370;+16045550100",
            "not-a-phone"
        ).forEach { destination ->
            val decision =
                MessagesEligibility.classify(
                    s24RcsObservation(
                        text = "Urgent: tenant in unit 304 has a water leak",
                        timestampMs = 1_700_000_000_000L,
                        destination = destination
                    )
                )
            assertEquals(
                MessagesIneligibilityReason.MISSING_SENDER,
                (decision as MessagesEligibilityDecision.NotReviewable).reason
            )
        }
    }

    @Test
    fun groupConversation_ignoresParticipantDestination() {
        val decision =
            MessagesEligibility.classify(
                s24RcsObservation(
                    text = "Urgent: tenant in unit 304 has a water leak",
                    timestampMs = 1_700_000_000_000L
                ).copy(
                    isGroupConversation = true,
                    messagingStyleIsGroup = true,
                    peopleCount = 3
                )
            )
        assertEquals(
            MessagesIneligibilityReason.GROUP_OR_AMBIGUOUS,
            (decision as MessagesEligibilityDecision.NotReviewable).reason
        )
        assertTrue(
            MessagesStackedMessages.candidates(
                s24RcsObservation(
                    text = "Urgent: tenant in unit 304 has a water leak",
                    timestampMs = 1_700_000_000_000L
                ).copy(
                    isGroupConversation = true,
                    messagingStyleIsGroup = true
                )
            ).isEmpty()
        )
    }

    private fun handle(observation: MessagesNotificationObservation) {
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        val probe = MessagesNotificationShapeProbe(enabled = true)
        MessagesNotificationIntake.handle(
            observation,
            store,
            probe,
            intake
        ) { block -> runBlocking { block() } }
    }

    private fun s24RcsObservation(
        text: String,
        timestampMs: Long,
        destination: String? = S24_DESTINATION,
        messages: List<MessagesStyleMessage> =
            listOf(
                MessagesStyleMessage(
                    text = text,
                    timestampMs = timestampMs,
                    senderName = null,
                    dataMimeType = null
                )
            )
    ): MessagesNotificationObservation = observation(
        notificationKey = S24_CONVERSATION_KEY,
        title = null,
        text = text,
        bigText = null,
        conversationTitle = null,
        category = "msg",
        isGroupConversation = false,
        peopleCount = null,
        singlePersonName = null,
        messagingStylePresent = true,
        messagingStyleIsGroup = false,
        messagingStyleSenderCount = 0,
        latestMessageText = text,
        postTimeMs = timestampMs,
        extraKeys =
        setOf(
            "android.title",
            "android.text",
            "android.messages",
            MessagesNotificationExtractor.PARTICIPANT_DESTINATION_EXTRA
        ),
        messages = messages,
        rawMessagesExtraCount = messages.size,
        messageSenderNameCount = 0,
        messageSenderUriOrKeyCount = 0,
        participantDestination = destination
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
                        text = jsonString(raw, "selectedText"),
                        sourceOccurrenceId = jsonString(raw, "sourceOccurrenceId"),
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
        val text: String,
        val sourceOccurrenceId: String,
        val raw: String
    )

    companion object {
        const val S24_DESTINATION = "+16043732370"
        const val S24_CONVERSATION_KEY =
            "0|com.google.android.apps.messaging|2|" +
                "com.google.android.apps.messaging:incoming_message:2017|10255"
    }
}
