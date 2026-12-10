package com.aicommunication.assistant.ui

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aicommunication.assistant.R
import com.aicommunication.assistant.owner.DeviceOwnerSigner
import com.aicommunication.assistant.owner.OwnerKeyReport
import com.aicommunication.assistant.owner.OwnerKeySnapshot
import com.aicommunication.assistant.owner.OwnerKeystore
import com.aicommunication.assistant.ui.theme.AicaaColors
import com.aicommunication.assistant.ui.theme.AicaaFilledButton
import com.aicommunication.assistant.ui.theme.AicaaTextButton
import com.aicommunication.assistant.ui.theme.AicaaTextStyles

internal data class OwnerKeyCheckState(
    val spkiPem: String? = null,
    val spkiSha256: String? = null,
    val backing: String? = null,
    val screenLockMissing: Boolean = false,
    val error: String? = null,
    val signResult: String? = null,
    val needsReenrollment: Boolean = false,
    val offerCreate: Boolean = false,
    val diagnostics: String? = null,
    val busy: Boolean = false
)

internal fun ownerKeyCheckAfterSignError(
    ready: OwnerKeyCheckState,
    message: String
): OwnerKeyCheckState = ready.copy(
    busy = false,
    error = message,
    signResult = "FAIL",
    needsReenrollment = message == OwnerKeystore.REENROLL_MESSAGE ||
        message.contains("KeyPermanentlyInvalidatedException")
)

internal fun ownerKeyCheckState(snapshot: OwnerKeySnapshot): OwnerKeyCheckState =
    OwnerKeyCheckState(
        spkiPem = snapshot.spkiPem,
        spkiSha256 = snapshot.spkiSha256,
        backing = snapshot.backing,
        screenLockMissing = snapshot.screenLockMissing,
        error = snapshot.message,
        needsReenrollment = snapshot.needsReenrollment,
        offerCreate = snapshot.offerCreate,
        diagnostics = snapshot.diagnostics
    )

internal fun loadOwnerKeyCheck(context: Context): OwnerKeyCheckState {
    val activity = context as? Activity
        ?: return OwnerKeyCheckState(error = "Owner key check needs the app activity.")
    return ownerKeyCheckState(DeviceOwnerSigner(activity).loadSnapshot())
}

@Composable
fun OwnerKeyCheckHost() {
    val context = LocalContext.current
    var state by remember { mutableStateOf(OwnerKeyCheckState(busy = true)) }
    LaunchedEffect(Unit) {
        state = loadOwnerKeyCheck(context)
    }
    OwnerKeyCheckScreen(
        state = state,
        onCopy = { copySpki(context, state.spkiPem) },
        onReenroll = {
            val activity = context as? Activity ?: return@OwnerKeyCheckScreen
            val shown = state.diagnostics
            state = state.copy(busy = true, error = null)
            state = try {
                DeviceOwnerSigner(activity).reenroll()
                ownerKeyCheckState(DeviceOwnerSigner(activity).loadSnapshot())
            } catch (error: Exception) {
                OwnerKeyCheckState(
                    needsReenrollment = true,
                    offerCreate = true,
                    error = OwnerKeystore.describeError(error),
                    diagnostics = shown
                )
            }
        },
        onTestSign = {
            val activity = context as? Activity ?: return@OwnerKeyCheckScreen
            val ready = state
            state = ready.copy(busy = true, signResult = null, error = null)
            DeviceOwnerSigner(activity).sign(
                OwnerKeyReport.testPayload,
                onSigned = { signature ->
                    val pass = runCatching {
                        DeviceOwnerSigner(activity).verifyLocal(
                            OwnerKeyReport.testPayload,
                            signature
                        )
                    }.getOrDefault(false)
                    state = ready.copy(busy = false, signResult = if (pass) "PASS" else "FAIL")
                },
                onError = { message ->
                    state = ownerKeyCheckAfterSignError(ready, message)
                }
            )
        }
    )
}

@Composable
internal fun OwnerKeyCheckScreen(
    state: OwnerKeyCheckState,
    onCopy: () -> Unit,
    onTestSign: () -> Unit,
    onReenroll: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val showCreate = !state.screenLockMissing &&
        (state.offerCreate || state.needsReenrollment)
    Column(modifier = modifier.fillMaxSize().background(AicaaColors.background)) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 48.dp)
                .testTag("owner_key_check"),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            KeyCheckDetails(state)
        }
        Column(
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (showCreate) {
                AicaaFilledButton(
                    onClick = onReenroll,
                    enabled = !state.busy,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("owner_key_reenroll")
                ) {
                    Text(text = stringResource(R.string.owner_key_reenroll))
                }
            }
            AicaaTextButton(
                onClick = onCopy,
                enabled = state.spkiPem != null && !state.busy,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("owner_spki_copy")
            ) {
                Text(text = stringResource(R.string.owner_spki_copy))
            }
            AicaaFilledButton(
                onClick = onTestSign,
                enabled = state.spkiPem != null && !state.screenLockMissing && !state.busy,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("owner_key_test_sign")
            ) {
                Text(text = stringResource(R.string.owner_key_test_sign))
            }
        }
    }
}

@Composable
private fun KeyCheckDetails(state: OwnerKeyCheckState) {
    Text(
        text = stringResource(R.string.owner_key_check_title),
        style = AicaaTextStyles.pageHeading,
        color = AicaaColors.ink,
        modifier = Modifier.semantics { heading() }
    )
    Text(
        text = stringResource(R.string.owner_key_check_body),
        style = AicaaTextStyles.body,
        color = AicaaColors.muted
    )
    state.diagnostics?.let { diagnostics ->
        Text(
            text = diagnostics,
            color = AicaaColors.muted,
            fontSize = 12.sp,
            modifier = Modifier.testTag("owner_key_diagnostics")
        )
    }
    if (state.screenLockMissing) {
        Text(
            text = stringResource(R.string.owner_key_no_screen_lock),
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_key_no_screen_lock")
        )
    }
    state.error?.let { message ->
        Text(
            text = message,
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_key_error")
        )
    }
    state.backing?.let { backing ->
        Text(
            text = stringResource(R.string.owner_key_backing, backing),
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_key_backing")
        )
    }
    Text(
        text = stringResource(R.string.owner_spki_label),
        style = AicaaTextStyles.body,
        color = AicaaColors.ink
    )
    SelectionContainer {
        Text(
            text = state.spkiPem ?: stringResource(R.string.owner_spki_missing),
            fontSize = 12.sp,
            color = AicaaColors.muted,
            modifier = Modifier.testTag("owner_spki")
        )
    }
    state.spkiSha256?.let { fingerprint ->
        Text(
            text = stringResource(R.string.owner_spki_sha256, fingerprint),
            fontSize = 12.sp,
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_spki_sha256")
        )
    }
    state.signResult?.let { result ->
        Text(
            text = result,
            color = AicaaColors.ink,
            modifier = Modifier.testTag("owner_key_sign_result")
        )
    }
}

private fun copySpki(context: Context, pem: String?) {
    if (pem.isNullOrBlank()) return
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText("owner-spki", pem))
}
