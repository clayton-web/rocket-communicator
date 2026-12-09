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
}
