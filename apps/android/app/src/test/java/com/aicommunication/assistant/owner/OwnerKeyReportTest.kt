package com.aicommunication.assistant.owner

import android.security.keystore.KeyProperties
import com.aicommunication.assistant.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class OwnerKeyReportTest {
    @Test
    fun ownerTestMode_defaultsToFalse() {
        assertFalse(BuildConfig.OWNER_TEST_MODE)
    }

    @Test
    fun backingLabel_namesStrongBoxAndSoftware() {
        assertEquals(
            "StrongBox; inside secure hardware",
            OwnerKeyReport.backingLabel(
                KeyProperties.SECURITY_LEVEL_STRONGBOX,
                insideSecureHardware = true
            )
        )
        assertEquals(
            "hardware-backed; inside secure hardware",
            OwnerKeyReport.backingLabel(
                KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT,
                insideSecureHardware = true
            )
        )
        assertEquals(
            "software; not inside secure hardware",
            OwnerKeyReport.backingLabel(
                KeyProperties.SECURITY_LEVEL_SOFTWARE,
                insideSecureHardware = false
            )
        )
    }

    @Test
    fun sha256Hex_isLowercase() {
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            sha256Hex(ByteArray(0))
        )
    }
}
