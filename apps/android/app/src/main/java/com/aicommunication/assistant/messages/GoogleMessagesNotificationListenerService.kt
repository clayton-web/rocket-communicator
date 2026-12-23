package com.aicommunication.assistant.messages

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.aicommunication.assistant.AicaaApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * NotificationListenerService authorized by D181 and the D186 automatic-intake amendment.
 *
 * Receives eligible Google Messages notification events locally. Immediately ignores
 * packages outside [GoogleMessagesPackages]. Automatic upload happens only when the
 * Owner enabled Messages Intelligence intake. Does not request SMS or Telephony
 * permissions, does not dismiss notifications, and does not mark conversations read.
 * Rocket is not the default SMS handler.
 */
class GoogleMessagesNotificationListenerService : NotificationListenerService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        super.onListenerConnected()
        val deps = deps() ?: return
        deps.store.setListenerError(null)
        try {
            activeNotifications.orEmpty().forEach { sbn ->
                MessagesNotificationIntake.onPosted(
                    sbn,
                    deps.store,
                    deps.probe,
                    deps.automaticIntake,
                    deliverySource = MessagesNotificationIntake.DELIVERY_CONNECTED,
                    launchUpload = ::launchUpload
                )
            }
            if (deps.automaticIntake.isEnabled()) {
                launchUpload { deps.automaticIntake.flush() }
            }
        } catch (_: SecurityException) {
            deps.store.setListenerError(LISTENER_ERROR)
        } catch (_: RuntimeException) {
            deps.store.setListenerError(LISTENER_ERROR)
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val deps = deps() ?: return
        try {
            MessagesNotificationIntake.onPosted(
                sbn,
                deps.store,
                deps.probe,
                deps.automaticIntake,
                deliverySource = MessagesNotificationIntake.DELIVERY_POSTED,
                launchUpload = ::launchUpload
            )
        } catch (_: RuntimeException) {
            deps.store.setListenerError(LISTENER_ERROR)
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        val deps = deps() ?: return
        if (!AndroidMessagesNotificationAccess(application).isEnabled()) {
            deps.automaticIntake.onNotificationAccessRevoked()
        }
    }

    private fun launchUpload(block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (_: RuntimeException) {
                deps()?.store?.setListenerError(LISTENER_ERROR)
            }
        }
    }

    private fun deps(): ListenerDeps? {
        val app = application as? AicaaApplication ?: return null
        return ListenerDeps(
            app.messagesReviewStore,
            app.messagesShapeProbe,
            app.messagesAutomaticIntake
        )
    }

    private data class ListenerDeps(
        val store: MessagesLocalReviewStore,
        val probe: MessagesNotificationShapeProbe,
        val automaticIntake: MessagesAutomaticIntake
    )

    companion object {
        const val LISTENER_ERROR = "listener_read_failed"
    }
}
