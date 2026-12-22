package com.aicommunication.assistant.messages

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Automatic Messages intake must not change native Google Messages state.
 */
class MessagesNativeStateGuardTest {
    @Test
    fun messagesSources_doNotInvokeNotificationActionsOrDismissals() {
        val sourceRoot =
            File(
                androidAppRoot(),
                "src/main/java/com/aicommunication/assistant/messages"
            )
        assertTrue("Messages source directory was not found", sourceRoot.isDirectory)
        val forbidden =
            listOf(
                "cancelNotification",
                "cancelAllNotifications",
                "snoozeNotification",
                "contentIntent",
                "PendingIntent",
                "markAsRead",
                "setAutoCancel"
            )
        val hits = mutableListOf<String>()
        sourceRoot.walkTopDown().filter { it.extension == "kt" }.forEach { file ->
            val text = file.readText()
            forbidden.forEach { token ->
                if (text.contains(token)) {
                    hits += "${file.name}:$token"
                }
            }
            if (Regex("""\.actions\b""").containsMatchIn(text)) {
                hits += "${file.name}:notification.actions"
            }
        }
        assertTrue(hits.joinToString(), hits.isEmpty())
    }

    private fun androidAppRoot(): File {
        var dir = File(System.getProperty("user.dir")!!)
        repeat(6) {
            val candidate = File(dir, "src/main/java/com/aicommunication/assistant/messages")
            if (candidate.isDirectory) {
                return dir
            }
            val nested = File(dir, "app/src/main/java/com/aicommunication/assistant/messages")
            if (nested.isDirectory) {
                return File(dir, "app")
            }
            dir = dir.parentFile ?: return File(System.getProperty("user.dir")!!)
        }
        error("Could not locate apps/android/app from ${System.getProperty("user.dir")}")
    }
}
