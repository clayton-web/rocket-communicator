package com.aicommunication.assistant.owner

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class P256LowSTest {
    @Test
    fun highSVector_matchesTheTypescriptNormalizer() {
        val high = hex(
            "3045022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "022100ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc63254f"
        )
        val expected = hex(
            "3025022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "020102"
        )
        val normalized = P256LowS.normalize(high) ?: error("high-S vector did not normalize")
        assertTrue(expected.contentEquals(normalized))
        assertFalse(P256LowS.isLowS(high))
        assertTrue(P256LowS.isLowS(normalized))
    }

    @Test
    fun lowSInput_isLeftUnchanged() {
        val low = hex(
            "3025022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "020102"
        )
        assertTrue(P256LowS.normalize(low) === low)
    }

    @Test
    fun malformedDer_isRefused() {
        assertNull(P256LowS.normalize(byteArrayOf()))
        assertNull(P256LowS.normalize(byteArrayOf(0x30)))
        assertNull(P256LowS.normalize(byteArrayOf(0x30, 0x03, 0x02, 0x01, 0x01)))
        assertNull(P256LowS.normalize(byteArrayOf(0x04, 0x00)))
    }

    @Test
    fun boundaryScalars_followHalfN() {
        val half = hex(
            "3044022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "02207fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8"
        )
        val justOver = hex(
            "3044022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "02207fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a9"
        )
        val almostN = hex(
            "3045022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "022100ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632550"
        )
        val one = hex(
            "3025022008f3c1a0b7e6d5c4a39281706f5e4d3c2b1a09080706050403020100f0e0d0c0" +
                "020101"
        )
        val highBitR = hex(
            "30260221008000000000000000000000000000000000000000000000000000000000000000" +
                "020101"
        )
        assertTrue(P256LowS.isLowS(half))
        assertTrue(P256LowS.normalize(half) === half)
        assertFalse(P256LowS.isLowS(justOver))
        val normalizedOver = P256LowS.normalize(justOver) ?: error("s = (n+1)/2 did not normalize")
        assertTrue(half.contentEquals(normalizedOver))
        assertFalse(P256LowS.isLowS(almostN))
        val normalizedOne = P256LowS.normalize(almostN) ?: error("s = n-1 did not normalize")
        assertTrue(one.contentEquals(normalizedOne))
        assertTrue(P256LowS.isLowS(highBitR))
        assertTrue(P256LowS.normalize(highBitR) === highBitR)
    }

    @Test
    fun syntheticSignatures_areLowSAndVerify() {
        val signer = SyntheticP256Signer()
        val payload = "s2-owner-low-s".toByteArray()
        repeat(200) {
            val signature = signer.sign(payload)
            assertTrue(P256LowS.isLowS(signature))
            assertTrue(P256LowS.normalize(signature) === signature)
            assertTrue(signer.verify(payload, signature))
        }
    }

    private fun hex(value: String): ByteArray {
        val out = ByteArray(value.length / 2)
        var index = 0
        while (index < out.size) {
            out[index] = value.substring(index * 2, index * 2 + 2).toInt(16).toByte()
            index += 1
        }
        return out
    }
}
