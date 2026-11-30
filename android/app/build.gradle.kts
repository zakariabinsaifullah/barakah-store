plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

import java.util.Properties

// The signing key is never in the repository. On this computer it is described by
// android/keystore.properties (ignored by git); on GitHub by the HELPER_KEYSTORE_* variables.
// Without either, a release build is left unsigned and cannot be installed.
val keystore = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val storeFilePath: String? = System.getenv("HELPER_KEYSTORE_FILE") ?: keystore.getProperty("storeFile")
val storePass: String? = System.getenv("HELPER_KEYSTORE_PASSWORD") ?: keystore.getProperty("storePassword")
val keyAliasName: String = System.getenv("HELPER_KEY_ALIAS") ?: keystore.getProperty("keyAlias") ?: "helper"

android {
    namespace = "store.barakah.helper"
    compileSdk = 35

    defaultConfig {
        applicationId = "store.barakah.helper"
        // Android 8 and newer: covers nearly every phone still in use.
        minSdk = 26
        targetSdk = 35
        versionCode = 5
        versionName = "0.5.0"
        // The file handed to the shop: barakah-helper-0.1.0-release.apk
        setProperty("archivesBaseName", "barakah-helper-$versionName")
    }

    signingConfigs {
        if (storeFilePath != null && storePass != null) {
            create("release") {
                storeFile = file(storeFilePath)
                storePassword = storePass
                keyAlias = keyAliasName
                keyPassword = storePass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures {
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    // Material Design components (cards, bottom navigation, dialogs). A library inside the
    // app; it does not need Google Play services.
    implementation("com.google.android.material:material:1.12.0")
    // Retries sending when the network comes back, on every brand of phone.
    implementation("androidx.work:work-runtime:2.9.1")
    // QR scanner that works without Google Play services.
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
    // The real JSON library for unit tests (on a phone Android supplies its own).
    testImplementation("org.json:json:20240303")
}
