package com.aicommunication.assistant.ui.conversation

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.AicaaApplication
import com.aicommunication.assistant.core.CoreEmailDraft
import com.aicommunication.assistant.core.CoreEmailDraftAttachment
import com.aicommunication.assistant.core.CoreEmailDraftManifestItem
import com.aicommunication.assistant.core.CoreEmailDraftState
import com.aicommunication.assistant.core.CoreOwnerRepository
import com.aicommunication.assistant.network.OwnerApiRequest
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import java.io.File
import kotlinx.coroutines.launch

@Composable
internal fun EmailDraftCard(requestId: String, fallback: String, actions: ConversationActions) {
    var state by remember(requestId) { mutableStateOf<CoreEmailDraftState?>(null) }
    var to by remember(requestId) { mutableStateOf("") }
    var cc by remember(requestId) { mutableStateOf("") }
    var bcc by remember(requestId) { mutableStateOf("") }
    var subject by remember(requestId) { mutableStateOf("") }
    var body by remember(requestId) { mutableStateOf("") }
    var locked by remember(requestId) { mutableStateOf(false) }
    var error by remember(requestId) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val repository = remember {
        val app = context.applicationContext as AicaaApplication
        CoreOwnerRepository(app.ownerApiExecutor)
    }

    fun hydrate(value: CoreEmailDraftState) {
        state = value
        to = value.draft.to.joinToString(", ")
        cc = value.draft.cc.joinToString(", ")
        bcc = value.draft.bcc.joinToString(", ")
        subject = value.draft.subject
        body = value.draft.body
        locked = value.status != "draft"
    }

    fun edited(current: CoreEmailDraftState): CoreEmailDraft {
        fun addresses(value: String) = value.split(",").map { it.trim() }.filter { it.isNotEmpty() }
        return current.draft.copy(
            to = addresses(to),
            cc = addresses(cc),
            bcc = addresses(bcc),
            subject = subject,
            body = body
        )
    }

    LaunchedEffect(requestId) {
        val value = actions.readEmailDraft(requestId)
        if (value != null) hydrate(value) else error = "Draft card unavailable."
    }
    val current = state
    if (current == null) {
        Text(fallback)
        if (error.isNotEmpty()) Text(error)
        return
    }

    fun decide(action: String) {
        if (locked || current.status != "draft") return
        locked = true
        error = ""
        scope.launch {
            val result = actions.decideEmailDraft(requestId, action, current.from, edited(current))
            when {
                result is OwnerApiResult.Success -> hydrate(result.value)
                result is OwnerApiResult.HttpError && result.httpStatus == 400 -> {
                    locked = false
                    error = "Check the email addresses, subject and body before sending."
                }
                else ->
                    error =
                        "Action unconfirmed. Reopen the conversation " +
                        "to check status; do not resend."
            }
        }
    }

    fun saveToGmail() {
        if (locked || current.status != "draft") return
        locked = true
        error = ""
        scope.launch {
            val result = repository.saveEmailDraftToGmail(
                requestId,
                current.from,
                edited(current),
                current.gmailSaveStatus == "missing"
            )
            when {
                result is OwnerApiResult.Success -> hydrate(result.value)
                result is OwnerApiResult.HttpError && result.httpStatus == 400 -> {
                    locked = false
                    error = "Check the email addresses, subject and body before saving."
                }
                else -> {
                    locked = false
                    error = "Save unconfirmed. Reopen the conversation to check the Gmail draft."
                }
            }
        }
    }

    fun changeAttachment(
        action: String,
        key: String,
        replacement: CoreEmailDraftAttachment? = null
    ) {
        if (locked || current.status != "draft") return
        locked = true
        error = ""
        scope.launch {
            val result = repository.changeEmailDraftAttachment(
                requestId,
                current.from,
                action,
                key,
                edited(current),
                replacement
            )
            if (result is OwnerApiResult.Success) {
                hydrate(result.value)
            } else {
                locked = false
                error = "Attachment change unconfirmed. Reopen the conversation to check the draft."
            }
        }
    }

    fun openAttachment(item: CoreEmailDraftManifestItem) {
        scope.launch {
            val app = context.applicationContext as AicaaApplication
            val result = app.ownerApiExecutor.executeBytes(
                OwnerApiRequest(
                    method = OwnerApiRequest.Method.GET,
                    path = "/api/v1/core/email-draft/attachments/" +
                        java.net.URLEncoder.encode(item.key, "UTF-8") +
                        "?requestId=" + java.net.URLEncoder.encode(requestId, "UTF-8")
                )
            )
            if (result is OwnerApiResult.Success) {
                val file = File(context.cacheDir, item.filename.ifBlank { "attachment" })
                file.writeBytes(result.value)
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(Uri.fromFile(file), "application/octet-stream")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                try {
                    context.startActivity(intent)
                } catch (_: Exception) {
                    error = "Attachment downloaded to the app cache."
                }
            } else {
                error = "Attachment could not be opened."
            }
        }
    }

    val status = when (current.status) {
        "accepted" -> "Sent"
        "discarded" -> "Discarded"
        "pending", "ambiguous" -> "Delivery unconfirmed — do not resend"
        "failed" -> "Failed — create a new draft if needed"
        else -> "Email draft"
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(status + (current.updatedAt?.let { " · $it" } ?: ""))
        Text("From: " + current.from)
        OutlinedTextField(to, {
            to = it
        }, label = { Text("To") }, enabled = !locked, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(cc, {
            cc = it
        }, label = { Text("Cc") }, enabled = !locked, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(bcc, {
            bcc = it
        }, label = { Text("Bcc") }, enabled = !locked, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            subject,
            {
                subject = it
            },
            label = {
                Text(
                    "Subject"
                )
            },
            readOnly = current.draft.replyToMessageId != null,
            enabled = !locked,
            modifier = Modifier.fillMaxWidth()
        )
        if (current.draft.replyToMessageId != null) {
            Text(
                "Reply subject is preserved for Gmail threading."
            )
        }
        OutlinedTextField(body, {
            body = it
        }, label = {
            Text(
                "Body"
            )
        }, enabled = !locked, minLines = 4, modifier = Modifier.fillMaxWidth())
        val attached = current.attached.filter { it.status == "attached" }
        if (attached.isNotEmpty()) {
            Text("Attached")
            attached.forEach { item ->
                val size = item.sizeBytes?.let { " · $it bytes" } ?: ""
                Text(item.filename + size)
                Row {
                    AicaaTextButton(onClick = { openAttachment(item) }) { Text("Open") }
                    if (current.status == "draft") {
                        AicaaTextButton(
                            onClick = { changeAttachment("remove", item.key) },
                            enabled = !locked
                        ) { Text("Remove") }
                    }
                }
            }
        }
        val requested = current.notAttached.filter { it.status == "requested" }
        if (requested.isNotEmpty()) {
            Text("Requested attachments — save to confirm")
            requested.forEach { Text(it.filename) }
        }
        val notAttached = current.notAttached.filter { it.status != "requested" }
        if (notAttached.isNotEmpty()) {
            Text("Not attached")
            notAttached.forEach { item ->
                Text(item.filename + (item.reason?.let { " — $it" } ?: ""))
            }
        }
        val changed = current.status == "draft" && edited(current) != current.draft
        if (changed && current.gmailDraftUrl != null) {
            Text("Changes not yet saved to Gmail.")
        } else {
            current.gmailSaveMessage?.let { Text(it) }
        }
        current.gmailDraftUrl?.let { link ->
            AicaaTextButton(onClick = {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)))
            }) {
                Text(
                    if (changed || current.gmailSaveStatus == "idle") {
                        "Open last saved Gmail draft"
                    } else {
                        "Open Gmail draft"
                    }
                )
            }
        }
        if (current.status == "draft" && !current.composeEnabled) {
            Text("Gmail draft permission needed")
        }
        if (current.status == "draft" && !current.sendEnabled) {
            Text(
                if (current.signatureAvailable) {
                    "Gmail sending is unavailable."
                } else {
                    "Gmail signature or reply source unavailable."
                }
            )
        }
        if (current.status == "draft") {
            Row {
                AicaaTextButton(
                    onClick = { saveToGmail() },
                    enabled = !locked && to.isNotBlank() &&
                        subject.isNotBlank() && body.isNotBlank()
                ) {
                    Text(
                        if (current.gmailSaveStatus == "missing") {
                            "Save new Gmail draft"
                        } else {
                            "Save to Gmail Drafts"
                        }
                    )
                }
                AicaaTextButton(
                    onClick = { decide("send") },
                    enabled = !locked && current.sendEnabled && to.isNotBlank() &&
                        subject.isNotBlank() && body.isNotBlank()
                ) { Text("Send") }
                AicaaTextButton(onClick = {
                    decide("discard")
                }, enabled = !locked && current.from.isNotBlank()) { Text("Discard") }
            }
        }
        current.learningProposal?.let {
            Text("Possible preference: " + it.body + " To save it, reply confirm proposal " + it.id)
        }
        if (error.isNotEmpty()) Text(error)
    }
}
