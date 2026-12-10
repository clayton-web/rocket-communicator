package com.aicommunication.assistant.owner

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * Hardware-backed owner key. StrongBox when the device has it, otherwise the
 * default hardware-backed Keystore. The private key is not exportable.
 * Authentication is required on every use: biometric or device credential.
 */
object OwnerKeystore {
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val ALIAS = "rocket-s2-owner-p256"
    private const val AUTHENTICATORS =
        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL

    fun keySpec(strongBox: Boolean): KeyGenParameterSpec =
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .setUserAuthenticationParameters(0, AUTHENTICATORS)
            .setInvalidatedByBiometricEnrollment(false)
            .setUnlockedDeviceRequired(true)
            .setIsStrongBoxBacked(strongBox)
            .build()

    fun assertNonExportableKeystoreKey(key: PrivateKey) {
        val keystoreKey = key.javaClass.name.contains("AndroidKeyStore")
        if (!keystoreKey || key.encoded != null) {
            throw IllegalArgumentException(
                "owner signing key must be a non-exportable Android Keystore key"
            )
        }
    }

    const val PROVISION_USE = "use"
    const val PROVISION_CREATE = "create"
    const val PROVISION_REMOVED = "removed"

    /** A deleted key is not recreated. First creation is the only generate path. */
    fun provisionDecision(provisioned: Boolean, aliasPresent: Boolean): String = when {
        provisioned && !aliasPresent -> PROVISION_REMOVED
        aliasPresent -> PROVISION_USE
        else -> PROVISION_CREATE
    }
}

/**
 * initSign happens before the prompt and its errors propagate. After auth, only
 * the CryptoObject signature is updated and signed. A per-use key normally fails
 * at sign(), not initSign. The phone check is recorded for the owner install.
 */
internal fun <S> beginBoundSignature(signature: S, initSign: (S) -> Unit): S {
    initSign(signature)
    return signature
}

internal fun <S> completeBoundSignature(
    authorized: S?,
    payload: ByteArray,
    update: (S, ByteArray) -> Unit,
    sign: (S) -> ByteArray
): ByteArray {
    val bound = authorized ?: throw IllegalStateException("missing bound signature")
    update(bound, payload)
    return sign(bound)
}

class DeviceOwnerSigner(private val activity: Activity) : OwnerPayloadSigner {
    /** SPKI of the owner certificate. Creating or reading it does not require biometric auth. */
    fun publicSpkiPem(): String = spkiPem(spkiDer())

    fun spkiSha256(): String = sha256Hex(spkiDer())

    @Suppress("DEPRECATION")
    fun keyBacking(): String {
        ensureKey()
        val key = privateKey()
        val factory = KeyFactory.getInstance(key.algorithm, OwnerKeystore.ANDROID_KEYSTORE)
        val info = factory.getKeySpec(key, KeyInfo::class.java)
        return OwnerKeyReport.backingLabel(info.securityLevel, info.isInsideSecureHardware)
    }

    fun verifyLocal(payload: ByteArray, signature: ByteArray): Boolean {
        if (!P256LowS.isLowS(signature)) return false
        val certificate = keyStore().getCertificate(OwnerKeystore.ALIAS) ?: return false
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(certificate.publicKey)
        verifier.update(payload)
        return verifier.verify(signature)
    }

    private fun spkiDer(): ByteArray {
        ensureKey()
        val certificate = keyStore().getCertificate(OwnerKeystore.ALIAS)
            ?: throw IllegalStateException("owner signing certificate is missing")
        return certificate.publicKey.encoded
    }

    override fun sign(
        payload: ByteArray,
        onSigned: (ByteArray) -> Unit,
        onError: (String) -> Unit
    ) {
        try {
            ensureKey()
            val privateKey = privateKey()
            OwnerKeystore.assertNonExportableKeystoreKey(privateKey)
            val signature = Signature.getInstance("SHA256withECDSA")
            beginBoundSignature(signature) { operation ->
                operation.initSign(privateKey)
            }
            val prompt = BiometricPrompt.Builder(activity)
                .setTitle("Approve this action")
                .setDescription("Sign only the action shown on this screen.")
                .setAllowedAuthenticators(
                    KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
                )
                .build()
            prompt.authenticate(
                BiometricPrompt.CryptoObject(signature),
                CancellationSignal(),
                activity.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(
                        result: BiometricPrompt.AuthenticationResult
                    ) {
                        try {
                            val raw = completeBoundSignature(
                                result.cryptoObject?.signature,
                                payload,
                                { operation, bytes -> operation.update(bytes) },
                                { operation -> operation.sign() }
                            )
                            val normalized = P256LowS.normalize(raw)
                                ?: throw IllegalArgumentException(
                                    "owner signature was not valid DER"
                                )
                            onSigned(normalized)
                        } catch (error: Exception) {
                            onError(error.message ?: "Owner signature failed.")
                        }
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        onError(errString.toString())
                    }
                }
            )
        } catch (error: Exception) {
            onError(error.message ?: "Owner key is not available.")
        }
    }

    private fun ensureKey() {
        val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val keyStore = keyStore()
        val present = keyStore.containsAlias(OwnerKeystore.ALIAS)
        when (OwnerKeystore.provisionDecision(prefs.getBoolean(PROVISIONED, false), present)) {
            OwnerKeystore.PROVISION_REMOVED ->
                throw IllegalStateException(
                    "owner signing key was removed and will not be recreated"
                )
            OwnerKeystore.PROVISION_USE -> return
            else -> Unit
        }
        val generator = KeyPairGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_EC,
            OwnerKeystore.ANDROID_KEYSTORE
        )
        val strongBox = activity.packageManager.hasSystemFeature(
            PackageManager.FEATURE_STRONGBOX_KEYSTORE
        )
        try {
            generator.initialize(OwnerKeystore.keySpec(strongBox))
            generator.generateKeyPair()
        } catch (_: StrongBoxUnavailableException) {
            generator.initialize(OwnerKeystore.keySpec(false))
            generator.generateKeyPair()
        }
        prefs.edit().putBoolean(PROVISIONED, true).apply()
    }

    private fun privateKey(): PrivateKey {
        val key = keyStore().getKey(OwnerKeystore.ALIAS, null)
        if (key !is PrivateKey) {
            throw IllegalStateException("owner signing key is missing")
        }
        return key
    }

    private fun keyStore(): KeyStore =
        KeyStore.getInstance(OwnerKeystore.ANDROID_KEYSTORE).apply { load(null) }

    private companion object {
        const val PREFS = "s2_owner_key"
        const val PROVISIONED = "provisioned"
    }
}

internal object OwnerKeyReport {
    val testPayload: ByteArray = "S2-OWNER-TEST\n".encodeToByteArray()

    fun screenLockMissing(context: Context): Boolean {
        val manager = context.getSystemService(KeyguardManager::class.java) ?: return true
        return !manager.isDeviceSecure
    }

    fun backingLabel(securityLevel: Int, insideSecureHardware: Boolean): String {
        val level = when (securityLevel) {
            KeyProperties.SECURITY_LEVEL_STRONGBOX -> "StrongBox"
            KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "hardware-backed"
            KeyProperties.SECURITY_LEVEL_SOFTWARE -> "software"
            else -> "unknown"
        }
        val hardware = if (insideSecureHardware) {
            "inside secure hardware"
        } else {
            "not inside secure hardware"
        }
        return "$level; $hardware"
    }
}

internal fun sha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString("") { byte -> "%02x".format(byte) }
}
