package com.aicommunication.assistant.messages

import android.app.Application
import android.content.Context
import com.aicommunication.assistant.network.AccessTokenProvider
import com.aicommunication.assistant.network.ApiConfig
import com.aicommunication.assistant.network.FixedConnectivityMonitor
import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerHttpClientFactory
import com.aicommunication.assistant.tasks.RecipientOwnerRepository
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class MessagesAutomaticIntakeTest {
    private lateinit var server: MockWebServer
    private lateinit var intake: MessagesAutomaticIntake
    private lateinit var settings: MessagesAutomaticIntakeSettings
    private lateinit var pending: MessagesPendingIntakeStore

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val context = RuntimeEnvironment.getApplication()
        settings =
            MessagesAutomaticIntakeSettings(
                context.getSharedPreferences("mi-auto-test", Context.MODE_PRIVATE).also {
                    it.edit().clear().commit()
                }
            )
        pending =
            MessagesPendingIntakeStore.forTests(
                context.getSharedPreferences("mi-pending-test", Context.MODE_PRIVATE).also {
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
                connectivity = FixedConnectivityMonitor(validated = true)
            )
        intake =
            MessagesAutomaticIntake(
                settings = settings,
                pendingStore = pending,
                repository = MessagesOwnerRepository(executor),
                recipients = RecipientOwnerRepository(executor)
            )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun automaticIntake_isDisabledByDefaultAndDoesNotUpload() = runBlocking {
        assertFalse(settings.isEnabled())
        val store = MessagesLocalReviewStore(clock = { 1_700_000_100_000L })
        val probe = MessagesNotificationShapeProbe(enabled = true)
        MessagesNotificationIntake.handle(
            observation(
                title = "Pat Tenant",
                text = "Tenant in Unit 304 reports a water leak",
                singlePersonName = "Pat Tenant"
            ),
            store,
            probe,
            intake
        ) { block -> runBlocking { block() } }
        assertEquals(0, server.requestCount)
        assertTrue(store.snapshot.value.eligible.isNotEmpty())
    }

    @Test
    fun enabledEligibleMessage_uploadsOnce() = runBlocking {
        settings.setEnabled(true)
        enqueueRecipientPage()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{"accepted":true,"duplicate":false,""" +
                        """"communicationEventId":"cmsg_1","exclusionReason":null}"""
                )
        )
        val eligible =
            MessagesEligibilityDecision.Eligible(
                displayText = "Tenant in Unit 304 reports a water leak",
                senderLabel = "Pat Tenant"
            )
        intake.onEligible(
            observation(
                title = "Pat Tenant",
                text = eligible.displayText,
                singlePersonName = "Pat Tenant"
            ),
            eligible
        )
        assertEquals(2, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun knownProfessionalRecipient_uploadsWithoutKeywords() = runBlocking {
        settings.setEnabled(true)
        enqueueRecipientPage()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{"accepted":true,"duplicate":false,""" +
                        """"communicationEventId":"cmsg_2","exclusionReason":null}"""
                )
        )
        intake.onEligible(
            observation(
                title = "Pat Tenant",
                text = "Can you call me tomorrow",
                singlePersonName = "Pat Tenant"
            ),
            MessagesEligibilityDecision.Eligible("Can you call me tomorrow", "Pat Tenant")
        )
        assertEquals(2, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun otpAndKnownPersonal_areNotUploaded() = runBlocking {
        settings.setEnabled(true)
        val otp =
            MessagesEligibility.classify(
                observation(text = "Your verification code is 482910")
            )
        assertTrue(otp is MessagesEligibilityDecision.NotReviewable)
        val financial =
            MessagesEligibility.classify(
                observation(text = "Fraud alert: $450.00 charged to card ending 1234")
            )
        assertTrue(financial is MessagesEligibilityDecision.NotReviewable)

        enqueueRecipientPage(
            """{"items":[{"id":"rcp_family","displayName":"Alex Family",""" +
                """"email":"alex@example.com","active":true,"phone":"555-555-0199",""" +
                """"relationshipLabel":"family"}],"nextCursor":null}"""
        )
        intake.onEligible(
            observation(
                title = "Alex Family",
                text = "Dinner at 6?",
                singlePersonName = "Alex Family"
            ),
            MessagesEligibilityDecision.Eligible("Dinner at 6?", "Alex Family")
        )
        assertEquals(1, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun ambiguousUnknownSender_isNotUploaded() = runBlocking {
        settings.setEnabled(true)
        enqueueRecipientPage()
        intake.onEligible(
            observation(
                title = "Unknown",
                text = "Dinner at 6?",
                singlePersonName = "Unknown"
            ),
            MessagesEligibilityDecision.Eligible("Dinner at 6?", "Unknown")
        )
        assertEquals(1, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun financialAlert_isNotUploadedWhenEligibilityIsBypassed() = runBlocking {
        settings.setEnabled(true)
        intake.onEligible(
            observation(text = "Fraud alert: $450.00 charged to card ending 1234"),
            MessagesEligibilityDecision.Eligible(
                "Fraud alert: $450.00 charged to card ending 1234",
                "Bank"
            )
        )
        assertEquals(0, server.requestCount)
        assertTrue(pending.readAll().isEmpty())
    }

    @Test
    fun turningAutomaticIntakeOff_clearsPendingAndStopsUpload() = runBlocking {
        settings.setEnabled(true)
        pending.enqueue(
            PendingMessagesIntake(
                idempotencyKey = "messages-intake-pending-1",
                sourceOccurrenceId = "occ-1",
                selectedText = "Tenant leak",
                observedAt = "2026-12-22T12:00:00Z",
                senderLabel = "Pat Tenant",
                createdAt = "2026-12-22T12:00:00Z"
            )
        )
        intake.setEnabled(false)
        assertFalse(settings.isEnabled())
        assertTrue(pending.readAll().isEmpty())
        intake.flush()
        assertEquals(0, server.requestCount)
    }

    private fun enqueueRecipientPage(
        body: String =
            """{"items":[{"id":"rcp_tenant","displayName":"Pat Tenant",""" +
                """"email":"pat@example.com","active":true,"phone":"555-555-0100",""" +
                """"relationshipLabel":"tenant"}],"nextCursor":null}"""
    ) {
        server.enqueue(MockResponse().setResponseCode(200).setBody(body))
    }
}
