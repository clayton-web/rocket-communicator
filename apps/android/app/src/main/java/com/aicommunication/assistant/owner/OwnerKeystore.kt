package com.aicommunication.assistant.owner

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import java.security.InvalidAlgorithmParameterException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * Hardware-backed owner key. StrongBox when the device has it, otherwise the
 * trusted execution environment. The private key is not exportable.
 * Every signature needs a fresh Android prompt: a strong biometric or the
 * screen lock. There is no custom PIN and no authentication time window.
 * A new fingerprint invalidates the key. The owner must create a new one.
 */
object OwnerKeystore {
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val ALIAS = "rocket-s2-owner-p256"
    const val MIN_SDK = 31

    /** Keystore key-spec bits. Do not pass these to BiometricPrompt. */
    const val KEY_AUTHENTICATORS =
        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL

    /** Prompt bits. These are not the KeyProperties values. */
    const val PROMPT_AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL

    const val PROMPT_TITLE = "Approve this action"
    const val PROMPT_DESCRIPTION =
        "Use your fingerprint or your screen lock. Each signature needs a fresh authentication."
    const val REENROLL_MESSAGE =
        "This owner key cannot be used. Create a new owner key and enroll that public key. " +
            "The app will not replace it on its own."
    const val FINGERPRINT_ADDED_MESSAGE =
        "A fingerprint was added, create a new owner key"
    const val NO_LOCK_MESSAGE =
        "This phone has no screen lock. Set a PIN, pattern, or password, then open the app again."
    const val OLD_DEVICE_MESSAGE =
        "Android 12 or newer is required. This device cannot create an owner signing key."

    fun keySpec(
        strongBox: Boolean,
        invalidateOnBiometricEnrollment: Boolean = true
    ): KeyGenParameterSpec = KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_SIGN
    )
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setUserAuthenticationRequired(true)
        .setUserAuthenticationParameters(0, KEY_AUTHENTICATORS)
        .setInvalidatedByBiometricEnrollment(invalidateOnBiometricEnrollment)
        .setUnlockedDeviceRequired(true)
        .setIsStrongBoxBacked(strongBox)
        .build()

    /**
     * Android refuses setInvalidatedByBiometricEnrollment(true) when no strong
     * biometric is enrolled. A passcode-only phone still gets per-use auth.
     */
    fun invalidateOnBiometricEnrollment(canAuthenticateStrong: Int): Boolean =
        canAuthenticateStrong == BiometricManager.BIOMETRIC_SUCCESS

    /** Android's prompt. Device credential is allowed, so there is no negative button. */
    fun promptConfig(): OwnerPromptConfig = OwnerPromptConfig(
        title = PROMPT_TITLE,
        description = PROMPT_DESCRIPTION,
        authenticators = PROMPT_AUTHENTICATORS,
        usesNegativeButton = false
    )

    fun newPrompt(context: Context): BiometricPrompt {
        val config = promptConfig()
        check(!config.usesNegativeButton) {
            "device credential prompt must not set a negative button"
        }
        return BiometricPrompt.Builder(context)
            .setTitle(config.title)
            .setDescription(config.description)
            .setAllowedAuthenticators(config.authenticators)
            .build()
    }

    fun boundCryptoObject(signature: Signature): BiometricPrompt.CryptoObject =
        BiometricPrompt.CryptoObject(signature)

    fun signingGate(sdkInt: Int, deviceSecure: Boolean): String? = when {
        sdkInt < MIN_SDK -> OLD_DEVICE_MESSAGE
        !deviceSecure -> NO_LOCK_MESSAGE
        else -> null
    }

    /**
     * Reuse only a hardware P-256 key that requires auth on every use and allows
     * both a strong biometric and the screen lock. KeyInfo reports
     * isInvalidatedByBiometricEnrollment only for biometric-only keys, so that
     * flag is not part of this decision. Duration 0 is what this build writes.
     * -1 is the same per-operation value on some devices. A positive duration is
     * a time window.
     */
    fun existingKeyDecision(
        userAuthenticationRequired: Boolean,
        userAuthenticationType: Int,
        validityDurationSeconds: Int,
        keySizeBits: Int,
        securityLevel: Int,
        insideSecureHardware: Boolean
    ): String {
        val perUse = validityDurationSeconds == 0 || validityDurationSeconds == -1
        val bothAuthenticators =
            (userAuthenticationType and KeyProperties.AUTH_BIOMETRIC_STRONG) != 0 &&
                (userAuthenticationType and KeyProperties.AUTH_DEVICE_CREDENTIAL) != 0
        val hardware = securityLevel != KeyProperties.SECURITY_LEVEL_SOFTWARE &&
            insideSecureHardware
        val current = userAuthenticationRequired &&
            perUse &&
            bothAuthenticators &&
            hardware &&
            keySizeBits == 256
        return if (current) PROVISION_USE else PROVISION_REENROLL
    }

    /** A failed explicit re-enroll must not become a silent create on the next open. */
    fun startupDecision(
        provisioned: Boolean,
        aliasPresent: Boolean,
        reenrollPending: Boolean
    ): String {
        if (reenrollPending && !aliasPresent) return PROVISION_REENROLL
        return provisionDecision(provisioned, aliasPresent)
    }

    fun fingerprintAddedSinceCreation(
        recorded: Boolean,
        enrolledAtCreation: Boolean,
        enrolledNow: Boolean
    ): Boolean = recorded && !enrolledAtCreation && enrolledNow

    fun isStrongBoxUnavailable(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is StrongBoxUnavailableException) return true
            current = current.cause
        }
        return false
    }

    /** A failed StrongBox request falls back to TEE. A TEE failure does not. */
    fun shouldFallBackFromStrongBox(requestedStrongBox: Boolean, error: Throwable): Boolean =
        requestedStrongBox && isStrongBoxUnavailable(error)

    fun isPermanentInvalidation(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is KeyPermanentlyInvalidatedException) return true
            current = current.cause
        }
        return false
    }

    fun describeError(error: Throwable): String {
        val parts = ArrayList<String>(4)
        var current: Throwable? = error
        while (current != null && parts.size < 4) {
            parts += "${current.javaClass.simpleName}: ${current.message}"
            current = current.cause
        }
        return parts.joinToString("\n")
    }

    fun shouldDropBiometricInvalidation(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is InvalidAlgorithmParameterException) return true
            current = current.cause
        }
        return false
    }

    fun userVisibleKeyError(error: Throwable): String = when {
        error is OwnerKeyReenrollmentRequired -> error.message ?: REENROLL_MESSAGE
        isPermanentInvalidation(error) -> "${REENROLL_MESSAGE}\n${describeError(error)}"
        else -> describeError(error)
    }

    fun strongBiometricEnrolled(context: Context): Boolean {
        val manager = context.getSystemService(BiometricManager::class.java) ?: return false
        val result = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        return invalidateOnBiometricEnrollment(result)
    }

    fun diagnostics(context: Context): OwnerKeyDiagnostics = OwnerKeyDiagnostics(
        apiLevel = Build.VERSION.SDK_INT,
        strongBoxPresent = context.packageManager.hasSystemFeature(
            PackageManager.FEATURE_STRONGBOX_KEYSTORE
        ),
        secureLock = !OwnerKeyReport.screenLockMissing(context),
        strongBiometricEnrolled = strongBiometricEnrolled(context)
    )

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
    const val PROVISION_REENROLL = "reenroll"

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

data class OwnerPromptConfig(
    val title: String,
    val description: String,
    val authenticators: Int,
    val usesNegativeButton: Boolean
)

class OwnerKeyReenrollmentRequired(message: String) : IllegalStateException(message)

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

    fun keyBacking(): String {
        ensureKey()
        return backingOf(privateKey())
    }

    internal fun loadSnapshot(): OwnerKeySnapshot {
        val diagnostics = OwnerKeystore.diagnostics(activity)
        val locked = !diagnostics.secureLock
        val gate = OwnerKeystore.signingGate(Build.VERSION.SDK_INT, deviceSecure = !locked)
        if (gate != null) {
            return OwnerKeySnapshot(
                screenLockMissing = locked,
                message = gate,
                diagnostics = diagnostics.line()
            )
        }
        return try {
            ensureKey()
            OwnerKeySnapshot(
                spkiPem = publicSpkiPem(),
                spkiSha256 = spkiSha256(),
                backing = keyBacking(),
                diagnostics = diagnostics.line()
            )
        } catch (error: OwnerKeyReenrollmentRequired) {
            OwnerKeySnapshot(
                needsReenrollment = true,
                offerCreate = true,
                message = error.message,
                diagnostics = diagnostics.line()
            )
        } catch (error: Exception) {
            val permanent = OwnerKeystore.isPermanentInvalidation(error)
            val noKey = !keyStore().containsAlias(OwnerKeystore.ALIAS)
            OwnerKeySnapshot(
                needsReenrollment = permanent,
                offerCreate = permanent || noKey,
                message = OwnerKeystore.userVisibleKeyError(error),
                diagnostics = diagnostics.line()
            )
        }
    }

    /** Deletes the current key and creates a new one. Only the owner button calls this. */
    fun reenroll() {
        val locked = OwnerKeyReport.screenLockMissing(activity)
        val gate = OwnerKeystore.signingGate(Build.VERSION.SDK_INT, deviceSecure = !locked)
        if (gate != null) throw IllegalStateException(gate)
        prefs().edit().putBoolean(PROVISIONED, false).putBoolean(REENROLL_PENDING, true).apply()
        val keyStore = keyStore()
        if (keyStore.containsAlias(OwnerKeystore.ALIAS)) {
            keyStore.deleteEntry(OwnerKeystore.ALIAS)
        }
        generateKey()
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
            OwnerKeystore.newPrompt(activity).authenticate(
                OwnerKeystore.boundCryptoObject(signature),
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
                            onError(OwnerKeystore.userVisibleKeyError(error))
                        }
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        onError(errString.toString())
                    }
                }
            )
        } catch (error: Exception) {
            onError(OwnerKeystore.userVisibleKeyError(error))
        }
    }

    private fun ensureKey() {
        val locked = OwnerKeyReport.screenLockMissing(activity)
        val gate = OwnerKeystore.signingGate(Build.VERSION.SDK_INT, deviceSecure = !locked)
        if (gate != null) throw IllegalStateException(gate)
        val prefs = prefs()
        val keyStore = keyStore()
        val present = keyStore.containsAlias(OwnerKeystore.ALIAS)
        when (
            OwnerKeystore.startupDecision(
                prefs.getBoolean(PROVISIONED, false),
                present,
                prefs.getBoolean(REENROLL_PENDING, false)
            )
        ) {
            OwnerKeystore.PROVISION_REMOVED ->
                throw IllegalStateException(
                    "owner signing key was removed and will not be recreated"
                )
            OwnerKeystore.PROVISION_REENROLL ->
                throw OwnerKeyReenrollmentRequired(OwnerKeystore.REENROLL_MESSAGE)
            OwnerKeystore.PROVISION_USE -> {
                if (fingerprintAdded(prefs)) {
                    throw OwnerKeyReenrollmentRequired(OwnerKeystore.FINGERPRINT_ADDED_MESSAGE)
                }
                if (inspectExisting() == OwnerKeystore.PROVISION_REENROLL) {
                    throw OwnerKeyReenrollmentRequired(OwnerKeystore.REENROLL_MESSAGE)
                }
                return
            }
            else -> Unit
        }
        generateKey()
    }

    private fun fingerprintAdded(prefs: SharedPreferences): Boolean =
        OwnerKeystore.fingerprintAddedSinceCreation(
            recorded = prefs.getBoolean(BIOMETRIC_RECORDED, false),
            enrolledAtCreation = prefs.getBoolean(BIOMETRIC_AT_CREATION, false),
            enrolledNow = OwnerKeystore.strongBiometricEnrolled(activity)
        )

    @Suppress("DEPRECATION")
    private fun inspectExisting(): String = try {
        val key = privateKey()
        val factory = KeyFactory.getInstance(key.algorithm, OwnerKeystore.ANDROID_KEYSTORE)
        val info = factory.getKeySpec(key, KeyInfo::class.java)
        OwnerKeystore.existingKeyDecision(
            info.isUserAuthenticationRequired,
            info.userAuthenticationType,
            info.userAuthenticationValidityDurationSeconds,
            info.keySize,
            info.securityLevel,
            info.isInsideSecureHardware
        )
    } catch (error: Exception) {
        if (OwnerKeystore.isPermanentInvalidation(error)) {
            OwnerKeystore.PROVISION_REENROLL
        } else {
            throw error
        }
    }

    private fun generateKey() {
        val wantStrongBox = activity.packageManager.hasSystemFeature(
            PackageManager.FEATURE_STRONGBOX_KEYSTORE
        )
        val invalidate = OwnerKeystore.strongBiometricEnrolled(activity)
        try {
            tryGenerate(wantStrongBox, invalidate)
        } catch (error: Exception) {
            if (!invalidate || !OwnerKeystore.shouldDropBiometricInvalidation(error)) throw error
            tryGenerate(wantStrongBox, false)
        }
        prefs().edit()
            .putBoolean(PROVISIONED, true)
            .putBoolean(REENROLL_PENDING, false)
            .putBoolean(BIOMETRIC_RECORDED, true)
            .putBoolean(BIOMETRIC_AT_CREATION, invalidate)
            .apply()
    }

    private fun tryGenerate(wantStrongBox: Boolean, invalidate: Boolean) {
        try {
            generateKeyPair(wantStrongBox, invalidate)
        } catch (error: Exception) {
            if (!OwnerKeystore.shouldFallBackFromStrongBox(wantStrongBox, error)) throw error
            generateKeyPair(false, invalidate)
        }
    }

    private fun generateKeyPair(strongBox: Boolean, invalidate: Boolean) {
        val generator = KeyPairGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_EC,
            OwnerKeystore.ANDROID_KEYSTORE
        )
        generator.initialize(OwnerKeystore.keySpec(strongBox, invalidate))
        generator.generateKeyPair()
    }

    @Suppress("DEPRECATION")
    private fun backingOf(key: PrivateKey): String {
        val factory = KeyFactory.getInstance(key.algorithm, OwnerKeystore.ANDROID_KEYSTORE)
        val info = factory.getKeySpec(key, KeyInfo::class.java)
        return OwnerKeyReport.backingLabel(info.securityLevel, info.isInsideSecureHardware)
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

    private fun prefs() = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private companion object {
        const val PREFS = "s2_owner_key"
        const val PROVISIONED = "provisioned"
        const val REENROLL_PENDING = "reenroll_pending"
        const val BIOMETRIC_RECORDED = "biometric_recorded"
        const val BIOMETRIC_AT_CREATION = "biometric_at_creation"
    }
}

internal data class OwnerKeySnapshot(
    val spkiPem: String? = null,
    val spkiSha256: String? = null,
    val backing: String? = null,
    val screenLockMissing: Boolean = false,
    val needsReenrollment: Boolean = false,
    val offerCreate: Boolean = false,
    val message: String? = null,
    val diagnostics: String? = null
)

data class OwnerKeyDiagnostics(
    val apiLevel: Int,
    val strongBoxPresent: Boolean,
    val secureLock: Boolean,
    val strongBiometricEnrolled: Boolean
) {
    fun line(): String {
        fun yes(value: Boolean) = if (value) "yes" else "no"
        return "API $apiLevel · StrongBox ${yes(strongBoxPresent)} · " +
            "Screen lock ${yes(secureLock)} · " +
            "Biometric enrolled ${yes(strongBiometricEnrolled)}"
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
