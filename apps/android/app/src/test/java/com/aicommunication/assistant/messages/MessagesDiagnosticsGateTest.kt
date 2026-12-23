package com.aicommunication.assistant.messages

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MessagesDiagnosticsGateTest {
    @Test
    fun debugBuilds_areEnabledRegardlessOfHost() {
        assertTrue(
            MessagesDiagnosticsGate.enabled(
                debugBuild = true,
                apiBaseUrl = "https://rocket-communicator-web.vercel.app"
            )
        )
    }

    @Test
    fun isolatedDevHost_isEnabledOnReleaseBuilds() {
        assertTrue(
            MessagesDiagnosticsGate.enabled(
                debugBuild = false,
                apiBaseUrl = "https://rocket-communicator-dev.vercel.app"
            )
        )
    }

    @Test
    fun productionHost_isDisabledOnReleaseBuilds() {
        assertFalse(
            MessagesDiagnosticsGate.enabled(
                debugBuild = false,
                apiBaseUrl = "https://rocket-communicator-web.vercel.app"
            )
        )
        assertFalse(
            MessagesDiagnosticsGate.enabled(
                debugBuild = false,
                apiBaseUrl = "https://example.invalid"
            )
        )
    }
}
