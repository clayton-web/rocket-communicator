package com.aicommunication.assistant.owner

import android.app.Application
import android.security.keystore.KeyProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31], application = Application::class)
class OwnerKeystoreTest {
    @Test
    fun keySpec_requiresPerUseAuthAndIsSignOnly() {
        val spec = OwnerKeystore.keySpec(strongBox = true)
        assertEquals(OwnerKeystore.ALIAS, spec.keystoreAlias)
        assertEquals(KeyProperties.PURPOSE_SIGN, spec.purposes)
        assertTrue(spec.isUserAuthenticationRequired)
        assertEquals(0, spec.userAuthenticationValidityDurationSeconds)
        assertEquals(
            KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            spec.userAuthenticationType
        )
        assertTrue(spec.isStrongBoxBacked)
        assertTrue(spec.isUnlockedDeviceRequired)
        assertFalse(spec.isInvalidatedByBiometricEnrollment)
        assertTrue(KeyProperties.DIGEST_SHA256 in spec.digests)
        assertEquals(0, spec.encryptionPaddings.size)
    }

    @Test
    fun keySpec_canFallBackWhenStrongBoxIsUnavailable() {
        assertFalse(OwnerKeystore.keySpec(strongBox = false).isStrongBoxBacked)
    }

    @Test
    fun boundSignature_initializesBeforeThePromptAndDoesNotReinitialize() {
        val events = mutableListOf<String>()
        val prepared = beginBoundSignature("local-signature") { events += "initSign" }
        assertEquals("local-signature", prepared)
        val signed = completeBoundSignature(
            "prompt-signature",
            byteArrayOf(1),
            { signature, _ -> events += "update:$signature" },
            { signature ->
                events += "sign:$signature"
                byteArrayOf(0x30)
            }
        )
        assertEquals(1, signed.size)
        assertEquals(
            listOf("initSign", "update:prompt-signature", "sign:prompt-signature"),
            events
        )
        val missing = runCatching {
            completeBoundSignature(
                null,
                byteArrayOf(1),
                { _, _ -> },
                { byteArrayOf() }
            )
        }
        assertTrue(missing.isFailure)
    }

    @Test
    fun deletedKey_isNotRecreated() {
        assertEquals(OwnerKeystore.PROVISION_CREATE, OwnerKeystore.provisionDecision(false, false))
        assertEquals(OwnerKeystore.PROVISION_USE, OwnerKeystore.provisionDecision(false, true))
        assertEquals(OwnerKeystore.PROVISION_USE, OwnerKeystore.provisionDecision(true, true))
        assertEquals(
            OwnerKeystore.PROVISION_REMOVED,
            OwnerKeystore.provisionDecision(true, false)
        )
    }
}
