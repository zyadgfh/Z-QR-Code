import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    id("dev.flutter.flutter-gradle-plugin")
}

val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}

val envKeystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")
val envKeystorePassword: String? = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val envKeyAlias: String? = System.getenv("ANDROID_KEY_ALIAS")
val envKeyPassword: String? = System.getenv("ANDROID_KEY_PASSWORD")

val hasReleaseSigning =
    (keystorePropertiesFile.exists() && keystoreProperties.getProperty("storeFile")?.isNotBlank() == true) ||
    (!envKeystorePath.isNullOrBlank() && !envKeystorePassword.isNullOrBlank() && !envKeyAlias.isNullOrBlank() && !envKeyPassword.isNullOrBlank())

val appLinksHost: String =
    (project.findProperty("applinksHost") as String?)
        ?: System.getenv("APPLINKS_HOST")
        ?: "z-qr-menu.vercel.app"

android {
    namespace = "com.zqrmenu.app"
    compileSdk = 35
    ndkVersion = "27.0.12077973"

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        applicationId = "com.zqrmenu.app"
        minSdk = 24
        targetSdk = 35
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        manifestPlaceholders["applinksHost"] = appLinksHost
    }

    flavorDimensions += "edition"
    productFlavors {
        create("subscriber") {
            dimension = "edition"
            applicationId = "com.zqrmenu.app"
        }
        create("superadmin") {
            dimension = "edition"
            applicationId = "com.zqrmenu.admin"
        }
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                val resolvedPath = keystoreProperties.getProperty("storeFile") ?: envKeystorePath!!
                storeFile = file(resolvedPath)
                storePassword = keystoreProperties.getProperty("storePassword") ?: envKeystorePassword
                keyAlias = keystoreProperties.getProperty("keyAlias") ?: envKeyAlias
                keyPassword = keystoreProperties.getProperty("keyPassword") ?: envKeyPassword
                enableV1Signing = false
                enableV2Signing = true
                enableV3Signing = true
                enableV4Signing = true
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".dev"
            versionNameSuffix = "-dev"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )

            // حماية صارمة ضد تحذير Play Protect ("تطبيق ضار / مطور غير معروف"):
            // توزيع نسخة Release موقّعة بمفتاح Debug الافتراضي هو السبب رقم #1 لتحذير Play Protect!
            val allowCiSmoke =
                (project.findProperty("allowUnsignedDebugFallback") as String?) == "true" ||
                System.getenv("ALLOW_UNSIGNED_DEBUG_FALLBACK") == "true"
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            } else if (allowCiSmoke) {
                signingConfig = signingConfigs.getByName("debug")
            } else {
                val isReleaseTask = gradle.startParameter.taskNames.any {
                    it.contains("Release", ignoreCase = true)
                }
                if (isReleaseTask) {
                    throw GradleException(
                        "رفض بناء نسخة إنتاج بدون توقيع موثّق (لمنع تحذير Google Play Protect). " +
                        "أنشئ مفتاح التوقيع عبر `bash mobile/scripts/generate-signing-key.sh` واضبط mobile/android/key.properties " +
                        "أو متغيرات البيئة ANDROID_KEYSTORE_*."
                    )
                }
            }
        }
    }

    packaging {
        jniLibs {
            // توافق Android 15+ مع صفحات الذاكرة 16KB
            useLegacyPackaging = false
        }
    }
}

flutter {
    source = "../.."
}
