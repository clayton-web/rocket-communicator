package com.aicommunication.assistant.owner

import java.math.BigInteger

/**
 * Minimal DER low-S form for P-256. Matches `normalizeLowS` in
 * packages/s2-action/src/owner-signature.ts. A malformed signature is refused.
 */
internal object P256LowS {
    private val N = BigInteger(
        "FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551",
        16
    )
    private val HALF_N = N.shiftRight(1)

    fun normalize(signature: ByteArray): ByteArray? {
        val parsed = parse(signature) ?: return null
        if (parsed.s <= HALF_N) return signature
        return encode(parsed.r, N.subtract(parsed.s))
    }

    fun isLowS(signature: ByteArray): Boolean {
        val parsed = parse(signature) ?: return false
        return parsed.s <= HALF_N
    }

    private data class Rs(val r: BigInteger, val s: BigInteger)

    private fun parse(signature: ByteArray): Rs? {
        if (signature.size < 8 || signature[0] != 0x30.toByte()) return null
        val sequence = readLength(signature, 1) ?: return null
        if (sequence.offset + sequence.length != signature.size) return null
        val r = readInteger(signature, sequence.offset) ?: return null
        val s = readInteger(signature, r.offset) ?: return null
        if (s.offset != signature.size) return null
        if (r.value.signum() <= 0 || s.value.signum() <= 0) return null
        if (r.value >= N || s.value >= N) return null
        return Rs(r.value, s.value)
    }

    private data class Length(val length: Int, val offset: Int)

    private fun readLength(signature: ByteArray, offset: Int): Length? {
        if (offset >= signature.size) return null
        val first = signature[offset].toInt() and 0xff
        if (first and 0x80 == 0) return Length(first, offset + 1)
        val count = first and 0x7f
        if (count == 0 || count > 2 || offset + 1 + count > signature.size) return null
        var length = 0
        var cursor = offset + 1
        repeat(count) {
            length = (length shl 8) or (signature[cursor].toInt() and 0xff)
            cursor += 1
        }
        return Length(length, cursor)
    }

    private data class IntegerValue(val value: BigInteger, val offset: Int)

    private fun readInteger(signature: ByteArray, offset: Int): IntegerValue? {
        if (offset >= signature.size || signature[offset] != 0x02.toByte()) return null
        val length = readLength(signature, offset + 1) ?: return null
        if (length.length == 0 || length.offset + length.length > signature.size) return null
        if (signature[length.offset].toInt() and 0x80 != 0) return null
        val body = signature.copyOfRange(length.offset, length.offset + length.length)
        return IntegerValue(BigInteger(1, body), length.offset + length.length)
    }

    private fun encode(r: BigInteger, s: BigInteger): ByteArray? {
        val rBytes = encodeInteger(r) ?: return null
        val sBytes = encodeInteger(s) ?: return null
        val body = rBytes + sBytes
        if (body.size > 127) return null
        return byteArrayOf(0x30, body.size.toByte()) + body
    }

    private fun encodeInteger(value: BigInteger): ByteArray? {
        if (value.signum() < 0) return null
        val body = value.toByteArray()
        if (body.isEmpty() || body.size > 127) return null
        return byteArrayOf(0x02, body.size.toByte()) + body
    }
}
