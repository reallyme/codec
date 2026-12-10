// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

plugins {
    id("com.android.application")
}

dependencyLocking {
    lockMode = LockMode.STRICT
    // The runtime job verifies the candidate AAR by checksum. The same
    // third-party locks also apply when analysis builds against the project.
    ignoredDependencies.add("me.really:codec-android")
}

val releaseDependencyClasspaths =
    setOf("releaseCompileClasspath", "releaseLintChecksClasspath", "releaseRuntimeClasspath")
configurations.matching { it.name in releaseDependencyClasspaths }.configureEach {
    // Gradle's numeric ranges can otherwise select unreviewed prereleases.
    resolutionStrategy.activateDependencyLocking()
    resolutionStrategy.componentSelection.all {
        if (candidate.group == "com.google.protobuf" && '-' in candidate.version) {
            reject("The Android release consumer verifies stable Protobuf releases.")
        }
    }
}

android {
    namespace = "me.really.codec.consumer.r8"
    compileSdk = 37

    defaultConfig {
        applicationId = "me.really.codec.consumer.r8"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "0.4.9"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = false
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "consumer-proguard-rules.pro",
            )
        }
    }
}

dependencies {
    if (providers.gradleProperty("reallyme.codec.androidPublicationRepository").isPresent) {
        implementation("me.really:codec-android:${rootProject.version}")
    } else {
        implementation(project(":"))
    }
}
