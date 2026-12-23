import java.io.File
import java.net.URI
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ktlint)
}

val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}

fun ownerTestMode(): Boolean {
    val raw =
        localProperties.getProperty("aicaa.ownerTestMode")
            ?: providers.gradleProperty("aicaa.ownerTestMode").orNull
            ?: System.getenv("OWNER_TEST_MODE")
            ?: "false"
    return raw.trim().equals("true", ignoreCase = true)
}

fun configProperty(name: String, default: String, envName: String? = null): String {
    val envKeys = listOfNotNull(envName, name.replace('.', '_').uppercase())
    val fromEnv =
        envKeys.firstNotNullOfOrNull { key ->
            System.getenv(key)?.takeIf { it.isNotEmpty() }
        }
    val raw =
        localProperties.getProperty(name)
            ?: providers.gradleProperty(name).orNull
            ?: fromEnv
            ?: default
    return raw.replace("\\", "\\\\").replace("\"", "\\\"")
}

// Trailing CR/LF only. GitHub's secret paste often adds a newline; internal spaces stay.
fun signingEnv(name: String): String = System.getenv(name).orEmpty().trimEnd('\r', '\n')

// Opt-in. Absent vars leave release unsigned so the owner test workflow can apply its
// ephemeral key. Passwords are env-only so they cannot be committed via gradle.properties.
val releaseKeystorePath = signingEnv("ROCKET_ANDROID_KEYSTORE_PATH")
val releaseStorePassword = signingEnv("ROCKET_ANDROID_KEYSTORE_PASSWORD")
val releaseKeyAlias = signingEnv("ROCKET_ANDROID_KEY_ALIAS")
val releaseKeyPassword = signingEnv("ROCKET_ANDROID_KEY_PASSWORD")
val releaseSigningRequested =
    listOf(releaseKeystorePath, releaseStorePassword, releaseKeyAlias, releaseKeyPassword)
        .any { it.isNotEmpty() }
val releaseKeystoreFile = releaseKeystorePath.takeIf { it.isNotEmpty() }?.let { file(it) }
val releaseSigningConfigured =
    releaseKeystoreFile != null &&
        releaseKeystoreFile.isFile &&
        releaseStorePassword.isNotEmpty() &&
        releaseKeyAlias.isNotEmpty() &&
        releaseKeyPassword.isNotEmpty()

if (releaseSigningRequested && !releaseSigningConfigured) {
    throw GradleException(
        "Release signing is incomplete. Set ROCKET_ANDROID_KEYSTORE_PATH to an existing " +
            "keystore file and set ROCKET_ANDROID_KEYSTORE_PASSWORD, ROCKET_ANDROID_KEY_ALIAS, " +
            "and ROCKET_ANDROID_KEY_PASSWORD. Values are not printed."
    )
}

val apiBaseUrl = configProperty("aicaa.apiBaseUrl", "http://10.0.2.2:3000", "AICAA_API_BASE_URL")

fun apiBaseUrlHost(escapedUrl: String): String? {
    val raw = escapedUrl.replace("\\\"", "\"").replace("\\\\", "\\").trim()
    return try {
        URI(raw).host?.lowercase()?.takeIf { it.isNotBlank() }
    } catch (_: Exception) {
        null
    }
}

fun isProductionApiHost(host: String?): Boolean {
    if (host.isNullOrBlank()) return false
    if (host == "rocket-communicator-web.vercel.app") return true
    return host == "rocketlogic.ca" ||
        host == "www.rocketlogic.ca" ||
        host.endsWith(".rocketlogic.ca")
}

// Production APKs keep 0.9.7. Any non-production API host, including the isolated
// rocket-communicator-dev deployment, is labeled 0.9.7-dev on the device.
val resolvedVersionName =
    if (isProductionApiHost(apiBaseUrlHost(apiBaseUrl))) "0.9.7" else "0.9.7-dev"

val supabaseUrl = configProperty("aicaa.supabaseUrl", "", "AICAA_SUPABASE_URL")
val supabasePublishableKey =
    configProperty("aicaa.supabasePublishableKey", "", "AICAA_SUPABASE_PUBLISHABLE_KEY")
val ownerWorkspaceDomain =
    configProperty("aicaa.ownerWorkspaceDomain", "", "AICAA_OWNER_WORKSPACE_DOMAIN")

// Robolectric 4.14.1 DefaultSdkProvider, preinstrumented i7.
// @Config(sdk = [31]) is 12-robolectric-7732740-i7.
// compileSdk/targetSdk 35 is 15-robolectric-12650502-i7. Screen tests open
// that second jar even when the class @Config says 31.
val robolectricAndroidAllJars =
    listOf(
        "android-all-instrumented-12-robolectric-7732740-i7.jar",
        "android-all-instrumented-15-robolectric-12650502-i7.jar"
    )
val robolectricDependencyDir: String =
    File(
        System.getenv("ROBOLECTRIC_DEPENDENCY_DIR")?.takeIf { it.isNotEmpty() }
            ?: File(System.getProperty("user.home"), ".cache/robolectric").path
    ).absolutePath

android {
    namespace = "com.aicommunication.assistant"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.aicommunication.assistant"
        minSdk = 31
        targetSdk = 35
        versionCode = 12
        versionName = resolvedVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Sideload / local defaults. Override via apps/android/local.properties (see README).
        buildConfigField("String", "API_BASE_URL", "\"$apiBaseUrl\"")
        buildConfigField("String", "SUPABASE_URL", "\"$supabaseUrl\"")
        // Current Supabase publishable key (sb_publishable_...). Not the legacy anon JWT.
        // Empty unless the owner supplies it. No key is committed.
        buildConfigField("String", "SUPABASE_PUBLISHABLE_KEY", "\"$supabasePublishableKey\"")
        buildConfigField("String", "OWNER_WORKSPACE_DOMAIN", "\"$ownerWorkspaceDomain\"")
        // True only for the manual test-APK workflow. Every other build stays false.
        buildConfigField("boolean", "OWNER_TEST_MODE", ownerTestMode().toString())
        // Conversation attachments. Off unless the signed release workflow sets the env flag.
        buildConfigField(
            "boolean",
            "CONVERSATION_ATTACHMENTS",
            configProperty(
                "aicaa.conversationAttachments",
                "false",
                "AICAA_CONVERSATION_ATTACHMENTS"
            )
                .trim()
                .equals("true", ignoreCase = true)
                .toString()
        )
        // Rocket Voice. Default off. Owner test builds may set the env flag; production
        // release signing does not enable it.
        buildConfigField(
            "boolean",
            "VOICE_ENABLED",
            configProperty(
                "aicaa.voiceEnabled",
                "false",
                "AICAA_VOICE_ENABLED"
            )
                .trim()
                .equals("true", ignoreCase = true)
                .toString()
        )
    }

    signingConfigs {
        if (releaseSigningConfigured) {
            create("release") {
                storeFile = file(releaseKeystorePath)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            if (releaseSigningConfigured) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all { test ->
                test.systemProperty("robolectric.offline", "true")
                test.systemProperty("robolectric.dependency.dir", robolectricDependencyDir)
                test.testLogging.exceptionFormat =
                    org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
                test.doFirst {
                    val missing =
                        robolectricAndroidAllJars.map { name ->
                            File(robolectricDependencyDir, name)
                        }.filterNot { it.isFile }
                    if (missing.isNotEmpty()) {
                        throw org.gradle.api.GradleException(
                            "Robolectric android-all is not a file at " +
                                missing.joinToString { it.absolutePath }
                        )
                    }
                }
            }
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

androidComponents {
    onVariants { variant ->
        if (ownerTestMode()) {
            variant.sources.manifests.addStaticManifestFile("src/ownerTest/AndroidManifest.xml")
        }
    }
}

dependencies {
    implementation(project(":api-contract"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)

    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth.kt)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.okhttp)
    implementation(libs.moshi.kotlin)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.androidx.security.crypto)
    implementation(libs.multiplatform.settings)

    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.compose.ui.test.junit4)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation("org.robolectric:robolectric:4.14.1")

    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
}

ktlint {
    android.set(true)
    ignoreFailures.set(false)
}
