package com.aicommunication.assistant.ui

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.aicommunication.assistant.capture.ManualCaptureRepository
import com.aicommunication.assistant.capture.ManualCaptureUseCase
import com.aicommunication.assistant.capture.PendingCaptureStore
import com.aicommunication.assistant.capture.ProposalOwnerRepository
import com.aicommunication.assistant.capture.TaskCaptureViewModel
import com.aicommunication.assistant.capture.TaskOwnerRepository
import com.aicommunication.assistant.contracts.models.AuthenticatedRole
import com.aicommunication.assistant.contracts.models.Session
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.core.conversation.FakeConversationBackend
import com.aicommunication.assistant.core.conversation.InMemoryConversationThreadStore
import com.aicommunication.assistant.messages.FakeMessagesNotificationAccess
import com.aicommunication.assistant.messages.MessagesIntakeViewModel
import com.aicommunication.assistant.messages.MessagesLocalReviewStore
import com.aicommunication.assistant.messages.MessagesNotificationShapeProbe
import com.aicommunication.assistant.messages.MessagesOwnerRepository
import com.aicommunication.assistant.network.AccessTokenProvider
import com.aicommunication.assistant.network.ApiConfig
import com.aicommunication.assistant.network.FixedConnectivityMonitor
import com.aicommunication.assistant.network.OwnerApiExecutor
import com.aicommunication.assistant.network.OwnerHttpClientFactory
import com.aicommunication.assistant.tasks.GmailIntakeViewModel
import com.aicommunication.assistant.tasks.GmailOwnerRepository
import com.aicommunication.assistant.tasks.PendingHandoffStore
import com.aicommunication.assistant.tasks.RecipientOwnerRepository
import com.aicommunication.assistant.tasks.ReminderOwnerRepository
import com.aicommunication.assistant.tasks.TaskDetailViewModel
import com.aicommunication.assistant.tasks.TaskHandoffViewModel
import com.aicommunication.assistant.tasks.TaskListViewModel
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** rc4: signed in, the app opens into the conversation; the earlier menu is under Activity. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class, qualifiers = "w411dp-h891dp")
class ConversationFirstFlowTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun opensIntoConversationAndReachesToolsThroughActivity() {
        val application = RuntimeEnvironment.getApplication()
        val executor = OwnerApiExecutor(
            apiConfig = ApiConfig("http://127.0.0.1:9"),
            httpClient = OwnerHttpClientFactory.create(enableSafeLogging = false),
            tokenProvider = object : AccessTokenProvider {
                override suspend fun currentAccessToken(): String? = "t"
                override suspend fun refreshAccessToken(): String? = null
            },
            connectivity = FixedConnectivityMonitor(validated = false)
        )
        val taskRepository = TaskOwnerRepository(executor)
        val conversation =
            ConversationViewModel(FakeConversationBackend(), InMemoryConversationThreadStore())
        composeRule.setContent {
            AicaaFoundationTheme {
                AuthenticatedOwnerFlow(
                    session = Session(
                        ownerId = "owner-1",
                        organizationId = "org-1",
                        role = AuthenticatedRole.owner,
                        displayName = "Synthetic Owner"
                    ),
                    signingOut = false,
                    onSignOut = {},
                    apiConfig = ApiConfig("http://127.0.0.1:9"),
                    captureViewModel = TaskCaptureViewModel(
                        application = application,
                        manualCapture = ManualCaptureUseCase(
                            repository = ManualCaptureRepository(executor),
                            pendingStore = PendingCaptureStore.forTests(
                                application.getSharedPreferences("conv-flow-capture", 0)
                            )
                        ),
                        proposalRepository = ProposalOwnerRepository(executor),
                        recipientRepository = RecipientOwnerRepository(executor),
                        onSessionInvalidated = {}
                    ),
                    messagesIntakeViewModel = MessagesIntakeViewModel(
                        application = application,
                        store = MessagesLocalReviewStore(),
                        access = FakeMessagesNotificationAccess(enabled = false),
                        shapeProbe = MessagesNotificationShapeProbe(enabled = false),
                        repository = MessagesOwnerRepository(executor),
                        onSessionInvalidated = {}
                    ),
                    gmailIntakeViewModel = GmailIntakeViewModel(
                        application,
                        GmailOwnerRepository(
                            executor
                        ),
                        onSessionInvalidated = {
                        }
                    ),
                    taskListViewModel = TaskListViewModel(
                        application,
                        taskRepository,
                        onSessionInvalidated = {}
                    ),
                    taskDetailViewModel = TaskDetailViewModel(
                        application,
                        taskRepository,
                        ReminderOwnerRepository(executor),
                        onSessionInvalidated = {}
                    ),
                    taskHandoffViewModel = TaskHandoffViewModel(
                        application,
                        taskRepository,
                        RecipientOwnerRepository(executor),
                        GmailOwnerRepository(executor),
                        PendingHandoffStore(application),
                        onSessionInvalidated = {}
                    ),
                    conversationViewModel = conversation
                )
            }
        }
        composeRule.onNodeWithTag("conversation_screen").assertIsDisplayed()
        composeRule.onNodeWithTag("conversation_activity").performClick()
        composeRule.onNodeWithTag("activity_screen").assertIsDisplayed()
        composeRule.onNodeWithTag("activity_tools").performClick()
        composeRule.onNodeWithTag("authenticated_shell").assertIsDisplayed()
    }
}
