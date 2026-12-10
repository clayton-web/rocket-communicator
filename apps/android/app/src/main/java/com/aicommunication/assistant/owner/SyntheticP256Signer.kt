package com.aicommunication.assistant.owner

import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * JVM stand-in for the Keystore key. Tests use this. It is not the device key.
 * SHA256withECDSA produces the DER signature Node's verify(null, ...) accepts.
 */
class SyntheticP256Signer : OwnerPayloadSigner {
    private val keyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    val publicKeyPem: String = spkiPem(keyPair.public.encoded)

    override fun sign(
        payload: ByteArray,
        onSigned: (ByteArray) -> Unit,
        onError: (String) -> Unit
    ) {
        onSigned(sign(payload))
    }

    fun sign(payload: ByteArray): ByteArray {
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(keyPair.private)
        signature.update(payload)
        return P256LowS.normalize(signature.sign())
            ?: throw IllegalArgumentException("owner signature was not valid DER")
    }

    fun verify(payload: ByteArray, signatureBytes: ByteArray): Boolean {
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initVerify(keyPair.public)
        signature.update(payload)
        return signature.verify(signatureBytes)
    }
}

internal fun spkiPem(encoded: ByteArray): String {
    val body = Base64.getMimeEncoder(64, byteArrayOf('\n'.code.toByte())).encodeToString(encoded)
    return "-----BEGIN PUBLIC KEY-----\n$body\n-----END PUBLIC KEY-----\n"
}
