package com.aicommunication.assistant.ui.conversation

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
import androidx.compose.ui.unit.dp
import com.aicommunication.assistant.core.CoreEmailDraftState
import com.aicommunication.assistant.network.OwnerApiResult
import com.aicommunication.assistant.ui.theme.AicaaTextButton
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

    fun hydrate(value: CoreEmailDraftState) {
        state = value
        to = value.draft.to.joinToString(", ")
        cc = value.draft.cc.joinToString(", ")
        bcc = value.draft.bcc.joinToString(", ")
        subject = value.draft.subject
        body = value.draft.body
        locked = value.status != "draft"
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
        fun addresses(value: String) = value.split(",").map { it.trim() }.filter { it.isNotEmpty() }
        val edited = current.draft.copy(
            to = addresses(to),
            cc = addresses(cc),
            bcc = addresses(bcc),
            subject = subject,
            body = body
        )
        scope.launch {
            val result = actions.decideEmailDraft(requestId, action, current.from, edited)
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
                Text("Subject")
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
