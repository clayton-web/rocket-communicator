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
    @Test
    fun actionDigest_matchesTheSharedTypescriptVector() {
        val digest = S2ActionDigest.fromHashes(
            "POST",
            "https://10.88.1.1:8443/submit",
            "10.88.1.1:8443",
            "8575c7bfc1f181354887fe1ae7d3e3675bf73b249ff8fc92cf9c0317cf4703ad",
            "application/x-www-form-urlencoded",
            "c9dd64414b1f0e1286190eedab1e976de363b2b6d6d435f84ea20c510248bdb7"
        )
        assertEquals(
            "9371100dbe14d2e23e9cdbe45df505a5a424697a16bef823b82f782d56bbe4a4",
            digest
        )
    }

    private val fields = BoundActionFields(
        actionId = "abcdef0123456789",
        method = "POST",
        url = "https://10.88.1.1:8443/submit?x=1",
        host = "10.88.1.1:8443",
        contentType = "application/x-www-form-urlencoded",
        cost = "0",
        digest = "ab".repeat(32),
        expiresAtEpochMs = 1_700_000_000_000L,
        nonce = "n".repeat(64)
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
        assertEquals("form", shown?.bodySummary)
        assertEquals("0", shown?.cost)
        assertEquals("2023-11-14T22:13:20Z", shown?.expiresAt)
        assertFalse(shown?.bodySummary?.contains("bytes") ?: true)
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
