package com.aicommunication.assistant.owner

import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class S2OwnerMessageTest {
    private val fields = BoundActionFields(
        actionId = "abcdef0123456789",
        method = "POST",
        url = "https://10.88.1.1:8443/submit?x=1",
        bodySummary = S2OwnerMessage.summarizeBody("application/x-www-form-urlencoded", 24),
        cost = "0",
        digest = "ab".repeat(32),
        expiresAtEpochMs = 1_700_000_000_000L
    )

    @Test
    fun canonicalMessage_matchesTheS2OwnerPayload() {
        val message = S2OwnerMessage.canonical(
            fields.actionId,
            fields.digest,
            fields.expiresAtEpochMs,
            fields.cost,
            "n".repeat(64)
        )
        val nonce = "n".repeat(64)
        assertEquals(
            "S2-OWNER-V2\n${fields.actionId}\n${fields.digest}\n1700000000000\n0\n$nonce\n",
            message
        )
    }

    @Test
    fun presentation_isDerivedFromTheBoundUrl() {
        val shown = actionPresentation(fields)
        assertEquals("POST", shown?.method)
        assertEquals("https://10.88.1.1:8443", shown?.origin)
        assertEquals("/submit?x=1", shown?.path)
        assertEquals("form, 24 bytes", shown?.bodySummary)
        assertEquals("0", shown?.cost)
        assertEquals("2023-11-14T22:13:20Z", shown?.expiresAt)
        assertFalse(shown?.bodySummary?.contains("s2-secret-body-value") ?: true)
    }

    @Test
    fun presentation_refusesAUrlThatIsNotHttp() {
        assertNull(actionPresentation(fields.copy(url = "javascript:alert(1)")))
        assertNull(actionPresentation(fields.copy(url = "not a url")))
    }

    @Test
    fun syntheticKey_signsTheCanonicalMessageAndDoesNotUseTheKeystore() {
        val signer = SyntheticP256Signer()
        val payload = S2OwnerMessage.canonical(
            fields.actionId,
            fields.digest,
            fields.expiresAtEpochMs,
            fields.cost,
            S2OwnerMessage.newApprovalNonce()
        ).toByteArray()
        val signature = signer.sign(payload)
        assertTrue(signer.verify(payload, signature))
        assertFalse(signer.verify(payload + byteArrayOf(1), signature))
        assertTrue(signer.publicKeyPem.contains("BEGIN PUBLIC KEY"))
        val other = SyntheticP256Signer()
        assertFalse(other.verify(payload, signature))
        assertNotEquals(S2OwnerMessage.newApprovalNonce(), S2OwnerMessage.newApprovalNonce())
        val software = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }.generateKeyPair().private
        val rejected = runCatching { OwnerKeystore.assertNonExportableKeystoreKey(software) }
        assertTrue(rejected.isFailure)
    }
}
