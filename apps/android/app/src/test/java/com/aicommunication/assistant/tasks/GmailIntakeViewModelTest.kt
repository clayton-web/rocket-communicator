package com.aicommunication.assistant.tasks

import android.app.Application
import androidx.lifecycle.viewModelScope
import com.aicommunication.assistant.network.AccessTokenProvider
import com.aicommunication.assistant.network.ApiConfig
import com.aicommunication.assistant.network.FixedConnectivityMonitor
import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerHttpClientFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.job
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class GmailIntakeViewModelTest {
    private val dispatcher = UnconfinedTestDispatcher()

    private lateinit var application: Application
    private lateinit var server: MockWebServer
    private var sessionInvalidated = 0

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
        application = RuntimeEnvironment.getApplication()
        sessionInvalidated = 0
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
        server.shutdown()
    }

    @Test
    fun select_loadsHistoryAndAttachmentsWithoutRequestingASuggestedReply() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[${itemJson("evt_ei", "Invoice")}],"nextCursor":null}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"threadId":"thread_1","messages":[]}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[]}""")
        )
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()
        vm.select("evt_ei")
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertTrue(ready.emailIntelligenceEnabled)
        assertEquals("", ready.suggestedReply)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals("/api/v1/gmail/intelligence/review/evt_ei/history", server.takeRequest().path)
        assertEquals(
            "/api/v1/gmail/intelligence/review/evt_ei/attachments",
            server.takeRequest().path
        )
        assertEquals(3, server.requestCount)
    }

    @Test
    fun suggestReply_requestsADraftOnlyAfterTheOwnerAsks() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[${itemJson("evt_ei", "Invoice")}],"nextCursor":null}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"threadId":"thread_1","messages":[]}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[]}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "communicationEventId":"evt_ei",
                      "toAddress":"pat@example.com",
                      "subject":"Re: Invoice",
                      "suggestedBody":"[Basic draft — contextual suggestion unavailable]",
                      "suggestedHash":"abc",
                      "suggestionSource":"fallback",
                      "invoiceLikely":true
                    }
                    """.trimIndent()
                )
        )
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()
        vm.select("evt_ei")
        vm.awaitSettled()
        vm.suggestReply()
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals("fallback", ready.suggestionSource)
        assertEquals("pat@example.com", ready.replyRecipient)
        assertEquals("pat@example.com", ready.preparedReplyRecipient)
        assertTrue(ready.suggestedReply.startsWith("[Basic draft"))
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        assertEquals(
            "/api/v1/gmail/intelligence/review/evt_ei/suggested-reply",
            server.takeRequest().path
        )
    }

    @Test
    fun sendReply_doesNotReportFailedOrPendingAsSent() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[${itemJson("evt_ei", "Invoice")}],"nextCursor":null}""")
        )
        server.enqueue(
            MockResponse().setResponseCode(200).setBody("""{"threadId":"thread_1","messages":[]}""")
        )
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"items":[]}"""))
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "communicationEventId":"evt_ei",
                      "toAddress":"pat@example.com",
                      "subject":"Re: Invoice",
                      "suggestedBody":"Thanks",
                      "suggestedHash":"abc",
                      "suggestionSource":"fallback",
                      "invoiceLikely":false
                    }
                    """.trimIndent()
                )
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(400)
                .setBody(
                    """
                    {"error":{"code":"VALIDATION_ERROR","message":"not sent","requestId":"r"}}
                    """.trimIndent()
                )
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(409)
                .setBody(
                    """
                    {"error":{"code":"DOMAIN_CONFLICT","message":"pending","requestId":"r"}}
                    """.trimIndent()
                )
        )
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()
        vm.select("evt_ei")
        vm.awaitSettled()
        vm.suggestReply()
        vm.awaitSettled()
        vm.sendSuggestedReply()
        vm.awaitSettled()
        var ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(null, ready.sendMessage)
        assertEquals("The reply was not sent.", ready.errorMessage)

        vm.sendSuggestedReply()
        vm.awaitSettled()
        ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(null, ready.sendMessage)
        assertEquals(
            "Send status is unknown. Check Gmail Sent before trying again.",
            ready.errorMessage
        )

        server.enqueue(
            MockResponse()
                .setResponseCode(409)
                .setBody(
                    """
                    {"error":{"code":"DOMAIN_CONFLICT","message":"The reply recipient changed. Review the recipient again before sending.","requestId":"r"}}
                    """.trimIndent()
                )
        )
        vm.sendSuggestedReply()
        vm.awaitSettled()
        ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(null, ready.sendMessage)
        assertEquals(
            "The reply recipient changed. Review the recipient again before sending.",
            ready.errorMessage
        )
    }

    @Test
    fun load_mapsIntakeItemsIntoReadyState() = runTest {
        enqueueIntake(itemJson("evt_1", "Please review"))
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(1, ready.items.size)
        assertEquals("evt_1", ready.items.single().id)
        assertEquals("Please review", ready.items.single().subject)
        assertNull(ready.selectedId)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun reviewWithRocket_postsSelectedCommunicationEventIdAndIdempotencyKey() = runTest {
        enqueueIntake(itemJson("evt_review_ok", "Quote revision"))
        enqueueConversation()
        enqueueReview(proposalReviewBody("sug-1", "Send the revised quote"))
        val vm = loadedAndSelected("evt_review_ok")

        vm.reviewWithRocket()
        vm.awaitSettled()

        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(
            "/api/v1/gmail/intelligence/review/evt_review_ok/history",
            server.takeRequest().path
        )
        assertEquals(
            "/api/v1/gmail/intelligence/review/evt_review_ok/attachments",
            server.takeRequest().path
        )
        val review = server.takeRequest()
        assertEquals("POST", review.method)
        assertEquals("/api/v1/gmail/reviews", review.path)
        assertNotNull(review.getHeader("Idempotency-Key"))
        assertTrue(review.getHeader("Idempotency-Key")!!.startsWith("gmail-review-"))
        assertTrue(review.body.readUtf8().contains("\"communicationEventId\":\"evt_review_ok\""))
        assertNotEquals("/api/v1/tasks", review.path)

        val result = requireNotNull(vm.openReviewResult.value)
        assertEquals("Quote revision", result.sourceText)
        assertEquals(1, result.proposals.size)
        assertEquals("sug-1", result.proposals.single().id)
    }

    @Test
    fun reviewWithRocket_zeroSuggestionsIsTruthfulSuccess() = runTest {
        enqueueIntake(itemJson("evt_empty", "Thinking out loud"))
        enqueueConversation()
        enqueueReview(emptyReviewBody)
        val vm = loadedAndSelected("evt_empty")

        vm.reviewWithRocket()
        vm.awaitSettled()

        val result = requireNotNull(vm.openReviewResult.value)
        assertTrue(result.proposals.isEmpty())
        assertEquals("Thinking out loud", result.sourceText)
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        assertEquals("/api/v1/gmail/reviews", server.takeRequest().path)
        assertEquals(4, server.requestCount)
    }

    @Test
    fun reviewRetry_reusesTheSameIdempotencyKeyAfterDependencyUnavailable() = runTest {
        enqueueIntake(itemJson("evt_review_ok", "Quote revision"))
        enqueueConversation()
        enqueueError(503, "DEPENDENCY_UNAVAILABLE")
        enqueueReview(emptyReviewBody)
        val vm = loadedAndSelected("evt_review_ok")

        vm.reviewWithRocket()
        vm.awaitSettled()
        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertTrue(ready.canRetryReview)
        assertNull(vm.openReviewResult.value)

        vm.reviewWithRocket()
        vm.awaitSettled()

        assertEquals(5, server.requestCount)
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val firstKey = server.takeRequest().getHeader("Idempotency-Key")
        val retry = server.takeRequest()
        assertEquals(firstKey, retry.getHeader("Idempotency-Key"))
        assertEquals("/api/v1/gmail/reviews", retry.path)
        assertNotNull(vm.openReviewResult.value)
    }

    @Test
    fun reviewRetry_reusesTheSameIdempotencyKeyAfterLostUnexpectedResponse() = runTest {
        enqueueIntake(itemJson("evt_review_ok", "Quote revision"))
        enqueueConversation()
        server.enqueue(MockResponse().setResponseCode(200).setBody("{"))
        enqueueReview(emptyReviewBody)
        val vm = loadedAndSelected("evt_review_ok")

        vm.reviewWithRocket()
        vm.awaitSettled()
        assertTrue((vm.uiState.value as GmailIntakeUiState.Ready).canRetryReview)

        vm.reviewWithRocket()
        vm.awaitSettled()

        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val firstKey = server.takeRequest().getHeader("Idempotency-Key")
        assertEquals(firstKey, server.takeRequest().getHeader("Idempotency-Key"))
    }

    @Test
    fun aNewExplicitReviewAfterSuccessMintsAFreshKey() = runTest {
        enqueueIntake(itemJson("evt_review_ok", "Quote revision"))
        enqueueConversation()
        enqueueReview(emptyReviewBody)
        enqueueReview(emptyReviewBody)
        val vm = loadedAndSelected("evt_review_ok")

        vm.reviewWithRocket()
        vm.awaitSettled()
        vm.consumeReviewResult()

        vm.reviewWithRocket()
        vm.awaitSettled()

        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val firstKey = server.takeRequest().getHeader("Idempotency-Key")
        val secondKey = server.takeRequest().getHeader("Idempotency-Key")
        assertNotEquals(firstKey, secondKey)
    }

    @Test
    fun terminalNotFoundClearsTheAttemptSoTheNextReviewIsANewKey() = runTest {
        enqueueIntake(itemJson("evt_missing", "Gone"))
        enqueueConversation()
        enqueueError(404, "NOT_FOUND")
        enqueueReview(emptyReviewBody)
        val vm = loadedAndSelected("evt_missing")

        vm.reviewWithRocket()
        vm.awaitSettled()
        val failed = vm.uiState.value as GmailIntakeUiState.Ready
        assertFalse(failed.canRetryReview)
        assertNotNull(failed.reviewError)
        assertNull(vm.openReviewResult.value)

        vm.reviewWithRocket()
        vm.awaitSettled()

        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val firstKey = server.takeRequest().getHeader("Idempotency-Key")
        val secondKey = server.takeRequest().getHeader("Idempotency-Key")
        assertNotEquals(firstKey, secondKey)
    }

    @Test
    fun dependencyUnavailable_doesNotCreateATaskOrOpenProposals() = runTest {
        enqueueIntake(itemJson("evt_review_ok", "Quote revision"))
        enqueueConversation()
        enqueueError(503, "DEPENDENCY_UNAVAILABLE")
        val vm = loadedAndSelected("evt_review_ok")

        vm.reviewWithRocket()
        vm.awaitSettled()

        assertNull(vm.openReviewResult.value)
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        assertEquals("/api/v1/gmail/reviews", server.takeRequest().path)
        assertEquals(4, server.requestCount)
    }

    @Test
    fun reviewWithoutASelectionSendsNothing() = runTest {
        enqueueIntake(itemJson("evt_1", "Please review"))
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()

        vm.reviewWithRocket()
        vm.awaitSettled()

        assertEquals(1, server.requestCount)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
    }

    @Test
    fun load_unauthorizedInvalidatesSession() = runTest {
        enqueueError(401, "UNAUTHORIZED")
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        assertTrue(vm.uiState.value is GmailIntakeUiState.Error)
        assertEquals(1, sessionInvalidated)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun load_timeoutOrConnectivitySurfacesWithoutLegacyIntakeFallback() = runTest {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        val error = vm.uiState.value as GmailIntakeUiState.Error
        assertEquals(
            "Cannot reach Rocket right now. Check your connection and try again.",
            error.message
        )
        assertTrue(error.connectivityIssue)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun load_serverErrorSurfacesWithoutLegacyIntakeFallback() = runTest {
        enqueueError(500, "INTERNAL_ERROR")
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        val error = vm.uiState.value as GmailIntakeUiState.Error
        assertEquals("nope", error.message)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun load_clientErrorSurfacesWithoutLegacyIntakeFallback() = runTest {
        enqueueError(404, "NOT_FOUND")
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        val error = vm.uiState.value as GmailIntakeUiState.Error
        assertEquals("nope", error.message)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun load_parseFailureSurfacesWithoutLegacyIntakeFallback() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("{"))
        val vm = viewModel()

        vm.load()
        vm.awaitSettled()

        val error = vm.uiState.value as GmailIntakeUiState.Error
        assertTrue(error.message.isNotBlank())
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun excludeSender_removesThatSenderAfterServerSuccess() = runTest {
        enqueueIntake(
            itemJson("evt_blocked", "Blocked", "blocked@example.com"),
            itemJson("evt_keep", "Keep", "keep@example.com")
        )
        enqueueConversation()
        enqueueExclusion("gsex_1")
        enqueueIntake(itemJson("evt_keep", "Keep", "keep@example.com"))
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()
        vm.select("evt_blocked")
        vm.awaitSettled()

        vm.excludeSender()
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(listOf("evt_keep"), ready.items.map { it.id })
        assertEquals("gsex_1", ready.undoExclusionId)
        assertNotNull(ready.excludeSuccessMessage)
        assertNull(ready.excludeError)
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val exclude = server.takeRequest()
        assertEquals("POST", exclude.method)
        assertEquals("/api/v1/gmail/sender-exclusions", exclude.path)
        assertTrue(exclude.body.readUtf8().contains("\"communicationEventId\":\"evt_blocked\""))
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(5, server.requestCount)
    }

    @Test
    fun excludeSender_failureLeavesItemsUnchanged() = runTest {
        enqueueIntake(itemJson("evt_blocked", "Blocked", "blocked@example.com"))
        enqueueConversation()
        enqueueError(400, "VALIDATION_ERROR")
        val vm = loadedAndSelected("evt_blocked")

        vm.excludeSender()
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertEquals(listOf("evt_blocked"), ready.items.map { it.id })
        assertNull(ready.undoExclusionId)
        assertNotNull(ready.excludeError)
        assertEquals(4, server.requestCount)
    }

    @Test
    fun undoExclude_clearsUndoStateAfterServerSuccess() = runTest {
        enqueueIntake(itemJson("evt_blocked", "Blocked", "blocked@example.com"))
        enqueueConversation()
        enqueueExclusion("gsex_1")
        enqueueIntake()
        enqueueExclusion("gsex_1")
        enqueueIntake(itemJson("evt_blocked", "Blocked", "blocked@example.com"))
        val vm = loadedAndSelected("evt_blocked")

        vm.excludeSender()
        vm.awaitSettled()
        assertEquals("gsex_1", (vm.uiState.value as GmailIntakeUiState.Ready).undoExclusionId)

        vm.undoExcludeSender()
        vm.awaitSettled()

        val ready = vm.uiState.value as GmailIntakeUiState.Ready
        assertNull(ready.undoExclusionId)
        assertEquals(listOf("evt_blocked"), ready.items.map { it.id })
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        server.takeRequest()
        val undo = server.takeRequest()
        assertEquals("DELETE", undo.method)
        assertEquals("/api/v1/gmail/sender-exclusions/gsex_1", undo.path)
        assertEquals("/api/v1/gmail/intelligence/review?limit=25", server.takeRequest().path)
        assertEquals(7, server.requestCount)
    }

    private suspend fun loadedAndSelected(id: String): GmailIntakeViewModel {
        val vm = viewModel()
        vm.load()
        vm.awaitSettled()
        vm.select(id)
        vm.awaitSettled()
        return vm
    }

    private suspend fun GmailIntakeViewModel.awaitSettled() {
        viewModelScope.coroutineContext.job.children.toList().forEach { child -> child.join() }
    }

    private fun viewModel(): GmailIntakeViewModel = GmailIntakeViewModel(
        application = application,
        repository = GmailOwnerRepository(executor()),
        onSessionInvalidated = { sessionInvalidated += 1 }
    )

    private fun executor() = OwnerApiExecutor(
        apiConfig = ApiConfig(server.url("/").toString().trimEnd('/')),
        httpClient = OwnerHttpClientFactory.create(enableSafeLogging = false),
        tokenProvider =
        object : AccessTokenProvider {
            override suspend fun currentAccessToken(): String? = "access-token"
            override suspend fun refreshAccessToken(): String? = null
        },
        connectivity = FixedConnectivityMonitor(validated = true)
    )

    private fun enqueueIntake(vararg items: String) {
        val joined = items.joinToString(",")
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[$joined],"nextCursor":null,"sendingEnabled":true}""")
        )
    }

    private fun enqueueConversation() {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"threadId":"thread_1","messages":[]}""")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"items":[]}""")
        )
    }

    private fun enqueueExclusion(id: String) {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"id":"$id","createdAt":"2026-08-13T21:00:00.000Z"}""")
        )
    }

    private fun enqueueReview(body: String) {
        server.enqueue(MockResponse().setResponseCode(200).setBody(body))
    }

    private fun enqueueError(status: Int, code: String) {
        server.enqueue(
            MockResponse()
                .setResponseCode(status)
                .setBody("""{"error":{"code":"$code","message":"nope","requestId":"req-1"}}""")
        )
    }

    private fun itemJson(
        id: String,
        subject: String,
        fromAddress: String = "sender@example.com"
    ): String = """
        {
          "id": "$id",
          "fromAddress": "$fromAddress",
          "subject": "$subject",
          "snippet": "Can you look at this",
          "receivedAt": "2026-08-13T18:00:00.000Z"
        }
    """.trimIndent()

    private val emptyReviewBody =
        """
        {
          "idempotentReplay": false,
          "interpretedAt": "2026-08-13T18:00:00.000Z",
          "taskSuggestions": []
        }
        """.trimIndent()

    private fun proposalReviewBody(id: String, value: String): String = """
        {
          "idempotentReplay": false,
          "interpretedAt": "2026-08-13T18:00:00.000Z",
          "taskSuggestions": [
            {
              "id": "$id",
              "status": "pending",
              "version": 1,
              "etag": "etag-$id",
              "createdAt": "2026-08-13T18:00:00.000Z",
              "summaryPoints": [
                {
                  "id": "sp-$id",
                  "kind": "request",
                  "label": "Request",
                  "order": 0,
                  "value": "$value"
                }
              ]
            }
          ]
        }
    """.trimIndent()
}
