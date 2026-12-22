package com.aicommunication.assistant

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.aicommunication.assistant.auth.OwnerAuthViewModel
import com.aicommunication.assistant.capture.TaskCaptureViewModel
import com.aicommunication.assistant.core.CoreOwnerRepository
import com.aicommunication.assistant.core.attachments.AndroidAttachmentPreparer
import com.aicommunication.assistant.core.attachments.CoreAttachmentTransport
import com.aicommunication.assistant.core.conversation.ConversationViewModel
import com.aicommunication.assistant.core.conversation.CoreConversationBackend
import com.aicommunication.assistant.core.conversation.PreferencesConversationThreadStore
import com.aicommunication.assistant.messages.AndroidMessagesNotificationAccess
import com.aicommunication.assistant.messages.CommunicationsAttentionViewModel
import com.aicommunication.assistant.messages.MessagesIntakeViewModel
import com.aicommunication.assistant.tasks.GmailIntakeViewModel
import com.aicommunication.assistant.tasks.TaskDetailViewModel
import com.aicommunication.assistant.tasks.TaskHandoffViewModel
import com.aicommunication.assistant.tasks.TaskListViewModel
import com.aicommunication.assistant.ui.OwnerAppRoot
import com.aicommunication.assistant.ui.OwnerKeyCheckHost
import com.aicommunication.assistant.ui.theme.AicaaFoundationTheme

class MainActivity : ComponentActivity() {
    private val conversationViewModel: ConversationViewModel by viewModels {
        val app = application as AicaaApplication
        ConversationViewModel.Factory(
            backend = CoreConversationBackend(CoreOwnerRepository(app.ownerApiExecutor)),
            threadStore = PreferencesConversationThreadStore(
                app.getSharedPreferences(
                    PreferencesConversationThreadStore.PREFERENCES_NAME,
                    MODE_PRIVATE
                )
            ),
            onSessionInvalidated = authViewModel::notifySessionInvalidated,
            attachmentsEnabled = BuildConfig.CONVERSATION_ATTACHMENTS,
            // Upload and preview are wired only when the flag is on.
            attachmentTransport = if (BuildConfig.CONVERSATION_ATTACHMENTS) {
                CoreAttachmentTransport(app.ownerApiExecutor)
            } else {
                null
            },
            attachmentPreparer = if (BuildConfig.CONVERSATION_ATTACHMENTS) {
                AndroidAttachmentPreparer(app)
            } else {
                null
            }
        )
    }

    private val authViewModel: OwnerAuthViewModel by viewModels {
        val app = application as AicaaApplication
        OwnerAuthViewModel.Factory(app, app.authRepository)
    }

    private val captureViewModel: TaskCaptureViewModel by viewModels {
        val app = application as AicaaApplication
        TaskCaptureViewModel.Factory(
            application = app,
            manualCapture = app.manualCaptureUseCase,
            proposalRepository = app.proposalOwnerRepository,
            recipientRepository = app.recipientOwnerRepository,
            onSessionInvalidated = authViewModel::notifySessionInvalidated
        )
    }

    private val messagesIntakeViewModel: MessagesIntakeViewModel by viewModels {
        val app = application as AicaaApplication
        MessagesIntakeViewModel.Factory(
            application = app,
            store = app.messagesReviewStore,
            access = AndroidMessagesNotificationAccess(app),
            shapeProbe = app.messagesShapeProbe,
            repository = app.messagesOwnerRepository,
            onSessionInvalidated = authViewModel::notifySessionInvalidated,
            automaticIntake = app.messagesAutomaticIntake
        )
    }

    private val communicationsAttentionViewModel: CommunicationsAttentionViewModel by viewModels {
        val app = application as AicaaApplication
        CommunicationsAttentionViewModel.Factory(
            application = app,
            repository = app.messagesOwnerRepository
        )
    }

    private val gmailIntakeViewModel: GmailIntakeViewModel by viewModels {
        val app = application as AicaaApplication
        GmailIntakeViewModel.Factory(
            application = app,
            repository = app.gmailOwnerRepository,
            onSessionInvalidated = authViewModel::notifySessionInvalidated
        )
    }

    private val taskListViewModel: TaskListViewModel by viewModels {
        val app = application as AicaaApplication
        TaskListViewModel.Factory(
            application = app,
            repository = app.taskOwnerRepository,
            onSessionInvalidated = authViewModel::notifySessionInvalidated
        )
    }

    private val taskDetailViewModel: TaskDetailViewModel by viewModels {
        val app = application as AicaaApplication
        TaskDetailViewModel.Factory(
            application = app,
            repository = app.taskOwnerRepository,
            reminderRepository = app.reminderOwnerRepository,
            onSessionInvalidated = authViewModel::notifySessionInvalidated
        )
    }

    private val taskHandoffViewModel: TaskHandoffViewModel by viewModels {
        val app = application as AicaaApplication
        TaskHandoffViewModel.Factory(
            application = app,
            taskRepository = app.taskOwnerRepository,
            recipientRepository = app.recipientOwnerRepository,
            gmailRepository = app.gmailOwnerRepository,
            pendingStore = app.pendingHandoffStore,
            onSessionInvalidated = authViewModel::notifySessionInvalidated
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // rc4: bars follow the system light or dark setting, drawn edge to edge.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT)
        )
        if (BuildConfig.OWNER_TEST_MODE) {
            setContent {
                AicaaFoundationTheme {
                    OwnerKeyCheckHost()
                }
            }
            return
        }
        authViewModel.onOAuthIntent(intent)
        val app = application as AicaaApplication
        setContent {
            AicaaFoundationTheme {
                OwnerAppRoot(
                    authViewModel = authViewModel,
                    captureViewModel = captureViewModel,
                    messagesIntakeViewModel = messagesIntakeViewModel,
                    communicationsAttentionViewModel = communicationsAttentionViewModel,
                    gmailIntakeViewModel = gmailIntakeViewModel,
                    taskListViewModel = taskListViewModel,
                    taskDetailViewModel = taskDetailViewModel,
                    taskHandoffViewModel = taskHandoffViewModel,
                    apiConfig = app.apiConfig,
                    conversationViewModel = conversationViewModel
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (BuildConfig.OWNER_TEST_MODE) return
        setIntent(intent)
        authViewModel.onOAuthIntent(intent)
    }
}
