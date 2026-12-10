package com.aicommunication.assistant.owner

import android.app.Application
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import androidx.test.core.app.ApplicationProvider
import java.security.InvalidAlgorithmParameterException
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
        assertEquals(OwnerKeystore.KEY_AUTHENTICATORS, spec.userAuthenticationType)
        assertEquals(
            KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            spec.userAuthenticationType
        )
        assertTrue(spec.userAuthenticationType != OwnerKeystore.PROMPT_AUTHENTICATORS)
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
        val expected = BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL
        assertEquals(expected, OwnerKeystore.PROMPT_AUTHENTICATORS)
        assertEquals(OwnerKeystore.PROMPT_AUTHENTICATORS, prompt.authenticators)
        assertTrue(prompt.authenticators != OwnerKeystore.KEY_AUTHENTICATORS)
        assertEquals(OwnerKeystore.PROMPT_TITLE, prompt.title)
        assertFalse(prompt.usesNegativeButton)
        val context = ApplicationProvider.getApplicationContext<Application>()
        val built = OwnerKeystore.newPrompt(context)
        assertEquals(OwnerKeystore.PROMPT_AUTHENTICATORS, built.allowedAuthenticators)
        assertTrue(built.negativeButtonText.isNullOrBlank())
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
        val authenticators = OwnerKeystore.KEY_AUTHENTICATORS
        assertEquals(OwnerKeystore.PROVISION_USE, currentKey(authenticators, timeout = 0))
        assertEquals(OwnerKeystore.PROVISION_USE, currentKey(authenticators, timeout = -1))
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(KeyProperties.AUTH_DEVICE_CREDENTIAL, timeout = 0)
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(KeyProperties.AUTH_BIOMETRIC_STRONG, timeout = 0)
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(authenticators, timeout = 30)
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            OwnerKeystore.existingKeyDecision(
                userAuthenticationRequired = false,
                userAuthenticationType = authenticators,
                validityDurationSeconds = 0,
                keySizeBits = 256,
                securityLevel = KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT,
                insideSecureHardware = true
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(authenticators, timeout = 0, keySizeBits = 384)
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(
                authenticators,
                timeout = 0,
                securityLevel = KeyProperties.SECURITY_LEVEL_SOFTWARE,
                insideSecureHardware = false
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            currentKey(authenticators, timeout = 0, insideSecureHardware = false)
        )
        assertEquals(
            OwnerKeystore.PROVISION_CREATE,
            OwnerKeystore.startupDecision(
                provisioned = false,
                aliasPresent = false,
                reenrollPending = false
            )
        )
        assertEquals(
            OwnerKeystore.PROVISION_REENROLL,
            OwnerKeystore.startupDecision(
                provisioned = false,
                aliasPresent = false,
                reenrollPending = true
            )
        )
        assertTrue(
            OwnerKeystore.fingerprintAddedSinceCreation(
                recorded = true,
                enrolledAtCreation = false,
                enrolledNow = true
            )
        )
        assertFalse(
            OwnerKeystore.fingerprintAddedSinceCreation(
                recorded = true,
                enrolledAtCreation = true,
                enrolledNow = true
            )
        )
        assertFalse(
            OwnerKeystore.invalidateOnBiometricEnrollment(
                BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
            )
        )
        assertTrue(
            OwnerKeystore.invalidateOnBiometricEnrollment(BiometricManager.BIOMETRIC_SUCCESS)
        )
        val rejected = InvalidAlgorithmParameterException("no biometric enrolled")
        assertTrue(OwnerKeystore.shouldDropBiometricInvalidation(rejected))
        assertTrue(
            OwnerKeystore.describeError(rejected).startsWith("InvalidAlgorithmParameterException:")
        )
        val passcode = OwnerKeystore.keySpec(
            strongBox = false,
            invalidateOnBiometricEnrollment = false
        )
        assertFalse(passcode.isInvalidatedByBiometricEnrollment)
        assertEquals(0, passcode.userAuthenticationValidityDurationSeconds)
        assertEquals(OwnerKeystore.KEY_AUTHENTICATORS, passcode.userAuthenticationType)
        val invalidated = KeyPermanentlyInvalidatedException("fingerprint changed")
        assertTrue(OwnerKeystore.isPermanentInvalidation(RuntimeException(invalidated)))
        assertFalse(OwnerKeystore.isPermanentInvalidation(IllegalStateException("missing")))
        val visible = OwnerKeystore.userVisibleKeyError(invalidated)
        assertTrue(visible.contains(OwnerKeystore.REENROLL_MESSAGE))
        assertTrue(visible.contains("KeyPermanentlyInvalidatedException"))
    }

    @Test
    fun keySpec_canFallBackWhenStrongBoxIsUnavailable() {
        assertFalse(OwnerKeystore.keySpec(strongBox = false).isStrongBoxBacked)
        val direct = StrongBoxUnavailableException("strongbox missing")
        val wrapped = java.security.ProviderException("Failed to generate key pair", direct)
        assertTrue(OwnerKeystore.shouldFallBackFromStrongBox(true, direct))
        assertTrue(OwnerKeystore.shouldFallBackFromStrongBox(true, wrapped))
        assertFalse(OwnerKeystore.shouldFallBackFromStrongBox(false, direct))
        assertFalse(OwnerKeystore.shouldFallBackFromStrongBox(true, IllegalStateException("other")))
        assertEquals(
            "hardware-backed; inside secure hardware",
            OwnerKeyReport.backingLabel(
                KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT,
                insideSecureHardware = true
            )
        )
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

    private fun currentKey(
        authenticators: Int,
        timeout: Int,
        keySizeBits: Int = 256,
        securityLevel: Int = KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT,
        insideSecureHardware: Boolean = true
    ): String = OwnerKeystore.existingKeyDecision(
        userAuthenticationRequired = true,
        userAuthenticationType = authenticators,
        validityDurationSeconds = timeout,
        keySizeBits = keySizeBits,
        securityLevel = securityLevel,
        insideSecureHardware = insideSecureHardware
    )
}
