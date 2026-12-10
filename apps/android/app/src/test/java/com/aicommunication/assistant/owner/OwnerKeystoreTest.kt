package com.aicommunication.assistant.owner

import android.app.Application
import android.app.KeyguardManager
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.test.core.app.ApplicationProvider
import java.security.Signature
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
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
        assertTrue(spec.isInvalidatedByBiometricEnrollment)
        assertTrue(KeyProperties.DIGEST_SHA256 in spec.digests)
        assertEquals(0, spec.encryptionPaddings.size)
    }

    @Test
    fun prompt_usesCryptoObjectAndDeviceCredentialWithoutANegativeButton() {
        val signature = Signature.getInstance("SHA256withECDSA")
        val crypto = OwnerKeystore.boundCryptoObject(signature)
        assertSame(signature, crypto.signature)
        val prompt = OwnerKeystore.promptConfig()
        assertEquals(OwnerKeystore.AUTHENTICATORS, prompt.authenticators)
        assertEquals(OwnerKeystore.PROMPT_TITLE, prompt.title)
        assertFalse(prompt.usesNegativeButton)
        val device = prompt.authenticators and KeyProperties.AUTH_DEVICE_CREDENTIAL
        val biometric = prompt.authenticators and KeyProperties.AUTH_BIOMETRIC_STRONG
        assertTrue(device != 0)
        assertTrue(biometric != 0)
    }

    @Test
    fun signingGate_failsClosedWithoutALockOrBelowAndroid12() {
        assertEquals(OwnerKeystore.OLD_DEVICE_MESSAGE, OwnerKeystore.signingGate(30, true))
        assertEquals(OwnerKeystore.NO_LOCK_MESSAGE, OwnerKeystore.signingGate(31, false))
        assertNull(OwnerKeystore.signingGate(31, true))
        assertEquals(31, OwnerKeystore.MIN_SDK)
        val context = ApplicationProvider.getApplicationContext<Application>()
        assertTrue(OwnerKeyReport.screenLockMissing(context))
        val manager = context.getSystemService(KeyguardManager::class.java)
        shadowOf(manager).setIsDeviceSecure(true)
        assertFalse(OwnerKeyReport.screenLockMissing(context))
    }

    @Test
    fun oldOrInvalidatedKey_requiresExplicitReenrollment() {
        val authenticators = OwnerKeystore.AUTHENTICATORS
        assertEquals(
            OwnerKeystore.PROVISION_USE,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = true,
                userAuthenticationType = authenticators,
                invalidatedByBiometricEnrollment = true,
                validityDurationSeconds = 0
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_USE,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = true,
                userAuthenticationType = authenticators,
                invalidatedByBiometricEnrollment = true,
                validityDurationSeconds = -1
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = true,
                userAuthenticationType = authenticators,
                invalidatedByBiometricEnrollment = false,
                validityDurationSeconds = 0
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = true,
                userAuthenticationType = KeyProperties.AUTH_BIOMETRIC_STRONG,
                invalidatedByBiometricEnrollment = true,
                validityDurationSeconds = 0
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = true,
                userAuthenticationType = authenticators,
                invalidatedByBiometricEnrollment = true,
                validityDurationSeconds = 30
            )
        )
        val invalidated = KeyPermanentlyInvalidatedException("fingerprint changed")
        assertTrue(OwnerKeystore.isPermanentInvalidation(RuntimeException(invalidated)))
        assertFalse(OwnerKeystore.isPermanentInvalidation(IllegalStateException("missing")))
        assertEquals(
            OwnerKeystore.REENROLL_MESSAGE,
            OwnerKeystore.userVisibleKeyError(invalidated)
        )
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
