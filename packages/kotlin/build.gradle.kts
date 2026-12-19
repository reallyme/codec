// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import groovy.json.JsonSlurper
import org.gradle.api.publish.maven.tasks.PublishToMavenLocal
import org.gradle.api.publish.maven.tasks.PublishToMavenRepository
import org.gradle.external.javadoc.StandardJavadocDocletOptions
import org.gradle.jvm.tasks.Jar
import org.jetbrains.kotlin.buildtools.api.ExperimentalBuildToolsApi
import org.jetbrains.kotlin.gradle.ExperimentalKotlinGradlePluginApi
import org.jetbrains.kotlin.gradle.dsl.KotlinVersion
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.zip.ZipFile

plugins {
    kotlin("jvm") version "2.5.0"
    id("org.jlleitschuh.gradle.ktlint") version "15.0.1"
    `java-library`
    `maven-publish`
    signing
}

apply(from = file("../../gradle/ktlint-dependencies.gradle.kts"))

ktlint {
    version.set("2.0.0")
    // The schema generation gate checks these bindings against the generator output.
    val generatedRoots =
        listOf(
            file("../../gen/kotlin").normalize(),
            file("src/main/kotlin/me/really/codec/generated").normalize(),
        )
    filter {
        exclude { entry ->
            val source = entry.file.normalize().toPath()
            generatedRoots.any { source.startsWith(it.toPath()) }
        }
    }
}

group = "me.really"
version = "0.5.1"

// The JVM jar and Android AAR expose the same me.really.codec classes.
// The shared capability makes Gradle reject a graph containing both.
configurations.matching { it.name in setOf("apiElements", "runtimeElements") }.configureEach {
    outgoing.capability("me.really:codec:${project.version}")
    outgoing.capability("me.really:codec-classes:${project.version}")
}

dependencyLocking {
    lockAllConfigurations()
}

val remoteMavenRepositoryUrl =
    providers
        .gradleProperty("reallyme.maven.repositoryUrl")
        .orElse(providers.environmentVariable("REALLYME_MAVEN_REPOSITORY_URL"))
val remoteMavenUsername =
    providers
        .gradleProperty("reallyme.maven.username")
        .orElse(providers.environmentVariable("REALLYME_MAVEN_USERNAME"))
val remoteMavenPassword =
    providers
        .gradleProperty("reallyme.maven.password")
        .orElse(providers.environmentVariable("REALLYME_MAVEN_PASSWORD"))
val signingKey =
    providers
        .gradleProperty("signingInMemoryKey")
        .orElse(providers.environmentVariable("MAVEN_SIGNING_KEY"))
val signingPassword =
    providers
        .gradleProperty("signingInMemoryKeyPassword")
        .orElse(providers.environmentVariable("MAVEN_SIGNING_PASSWORD"))
val localReleaseRepositoryDir =
    providers
        .gradleProperty("reallyme.maven.localReleaseRepositoryDir")
        .map { file(it) }

fun nonBlank(value: String?): String? = value?.trim()?.takeIf { it.isNotEmpty() }

val remoteMavenRepositoryUrlValue = nonBlank(remoteMavenRepositoryUrl.orNull)
val remoteMavenUsernameValue = nonBlank(remoteMavenUsername.orNull)
val remoteMavenPasswordValue = nonBlank(remoteMavenPassword.orNull)
val signingKeyValue = nonBlank(signingKey.orNull)
val signingPasswordValue = nonBlank(signingPassword.orNull)
val remoteMavenRepositoryUri =
    remoteMavenRepositoryUrlValue?.let { value ->
        val parsed =
            try {
                URI(value)
            } catch (_: IllegalArgumentException) {
                throw GradleException("remote Maven repository URL is invalid")
            }
        if (
            parsed.scheme != "https" ||
            parsed.host.isNullOrBlank() ||
            parsed.userInfo != null ||
            parsed.query != null ||
            parsed.fragment != null
        ) {
            throw GradleException(
                "remote Maven repository URL must be an absolute HTTPS URL without embedded credentials, a query, or a fragment",
            )
        }
        parsed
    }
val configuredNativeResourcesDir = providers.gradleProperty("reallyme.codec.nativeResourcesDir")
val nativeResourcesDir =
    configuredNativeResourcesDir
        .map { file(it) }
        .orElse(layout.buildDirectory.dir("generated/native-resources").map { it.asFile })
val requireFullNativeResources =
    providers
        .gradleProperty("reallyme.codec.requireFullNativeResources")
        .map { it == "true" }
        .orElse(false)
val requiredNativeResources =
    listOf(
        "me/really/codec/native/linux-x86_64/libreallyme_codec_ffi.so",
        "me/really/codec/native/linux-x86_64/libreallyme_codec_ffi.so.sha256",
        "me/really/codec/native/linux-aarch64/libreallyme_codec_ffi.so",
        "me/really/codec/native/linux-aarch64/libreallyme_codec_ffi.so.sha256",
        "me/really/codec/native/macos-x86_64/libreallyme_codec_ffi.dylib",
        "me/really/codec/native/macos-x86_64/libreallyme_codec_ffi.dylib.sha256",
        "me/really/codec/native/macos-aarch64/libreallyme_codec_ffi.dylib",
        "me/really/codec/native/macos-aarch64/libreallyme_codec_ffi.dylib.sha256",
        "me/really/codec/native/windows-x86_64/reallyme_codec_ffi.dll",
        "me/really/codec/native/windows-x86_64/reallyme_codec_ffi.dll.sha256",
        "me/really/codec/native/native-manifest.json",
    )
val hostNativePlatform =
    when {
        System.getProperty("os.name").contains("Mac", ignoreCase = true) -> "macos"
        System.getProperty("os.name").contains("Linux", ignoreCase = true) -> "linux"
        System.getProperty("os.name").contains("Windows", ignoreCase = true) -> "windows"
        else -> throw GradleException("unsupported host operating system for ReallyMe codec JNI resources")
    }
val hostNativeArch =
    when (System.getProperty("os.arch").lowercase()) {
        "aarch64", "arm64" -> "aarch64"
        "amd64", "x86_64" -> "x86_64"
        else -> throw GradleException("unsupported host architecture for ReallyMe codec JNI resources")
    }
val hostNativeLibraryName =
    when (hostNativePlatform) {
        "macos" -> "libreallyme_codec_ffi.dylib"
        "windows" -> "reallyme_codec_ffi.dll"
        else -> "libreallyme_codec_ffi.so"
    }
val requiredHostNativeResource =
    "me/really/codec/native/$hostNativePlatform-$hostNativeArch/$hostNativeLibraryName"
val requiredHostNativeDigest = "$requiredHostNativeResource.sha256"
val ffiRustFlags =
    listOfNotNull(
        nonBlank(providers.environmentVariable("RUSTFLAGS").orNull),
        "-C panic=unwind",
    ).joinToString(" ")

fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        try {
            while (true) {
                val read = input.read(buffer)
                if (read < 0) {
                    break
                }
                if (read > 0) {
                    digest.update(buffer, 0, read)
                }
            }
        } finally {
            buffer.fill(0)
        }
    }
    return digest.digest().joinToString(separator = "") { byte ->
        "%02x".format(byte)
    }
}

fun sha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString(separator = "") { byte ->
        "%02x".format(byte)
    }
}

fun expectedNativeDigestMetadata(file: File): String = "${sha256Hex(file)} ${file.length()}\n"

fun expectedNativeDigestMetadata(bytes: ByteArray): String = "${sha256Hex(bytes)} ${bytes.size}\n"

kotlin {
    jvmToolchain(21)
    explicitApi()
    // Keep the production compiler within the version supported by CodeQL.
    @OptIn(ExperimentalBuildToolsApi::class, ExperimentalKotlinGradlePluginApi::class)
    val reviewedCompiler = compilerVersion
    reviewedCompiler.set("2.4.21")
    compilerOptions {
        allWarningsAsErrors.set(true)
        languageVersion.set(KotlinVersion.KOTLIN_2_4)
        apiVersion.set(KotlinVersion.KOTLIN_2_4)
    }
    sourceSets {
        main {
            kotlin.srcDir("../../gen/kotlin")
        }
    }
}

java {
    withSourcesJar()
    withJavadocJar()
}

sourceSets {
    named("main") {
        java.srcDir("../../gen/java")
        resources.srcDir(nativeResourcesDir)
    }
}

val buildHostNativeLibrary =
    tasks.register<Exec>("buildHostNativeLibrary") {
        group = "build"
        description = "Builds the host Rust JNI library for local JVM tests."
        onlyIf { !configuredNativeResourcesDir.isPresent }
        workingDir = layout.projectDirectory.dir("../..").asFile
        environment("RUSTFLAGS", ffiRustFlags)
        commandLine("cargo", "build", "--locked", "-p", "reallyme-codec-ffi", "--release")
    }

val cargoWorkspaceRoot = file("../..")
val cargoTargetDirectory =
    providers
        .environmentVariable("CARGO_TARGET_DIR")
        .orNull
        ?.takeIf { it.isNotBlank() }
        ?.let { configuredPath ->
            val configured = File(configuredPath)
            if (configured.isAbsolute) configured else cargoWorkspaceRoot.resolve(configured)
        }
        ?: cargoWorkspaceRoot.resolve("target")

val stageHostNativeResource =
    tasks.register<Copy>("stageHostNativeResource") {
        group = "build"
        description = "Stages the host Rust JNI library as a JVM package resource for local tests."
        onlyIf { !configuredNativeResourcesDir.isPresent }
        dependsOn(buildHostNativeLibrary)
        from(cargoTargetDirectory.resolve("release/$hostNativeLibraryName"))
        into(
            nativeResourcesDir.map {
                it.resolve("me/really/codec/native/$hostNativePlatform-$hostNativeArch")
            },
        )
    }

val writeHostNativeDigest =
    tasks.register("writeHostNativeDigest") {
        group = "build"
        description = "Writes bounded integrity metadata for the local host JNI library."
        onlyIf { !configuredNativeResourcesDir.isPresent }
        dependsOn(stageHostNativeResource)
        val library = nativeResourcesDir.map { it.resolve(requiredHostNativeResource) }
        val sidecar = nativeResourcesDir.map { it.resolve(requiredHostNativeDigest) }
        inputs.file(library)
        outputs.file(sidecar)
        doLast {
            val libraryFile = library.get()
            val sidecarFile = sidecar.get()
            sidecarFile.parentFile.mkdirs()
            sidecarFile.writeText(expectedNativeDigestMetadata(libraryFile))
        }
    }

dependencies {
    api("com.google.protobuf:protobuf-javalite") {
        version { strictly("[4.37.0,5.0.0)") }
    }
    api("com.google.protobuf:protobuf-kotlin-lite") {
        version { strictly("[4.37.0,5.0.0)") }
    }
    api("org.jetbrains.kotlin:kotlin-stdlib") {
        version {
            strictly("[2.4.21,3.0.0)")
            prefer("2.4.21")
        }
    }
    constraints {
        api("org.jetbrains:annotations") {
            version { strictly("[26.1.0,27.0.0)") }
        }
    }
    testImplementation("com.google.code.gson:gson:2.15.0")
    testImplementation("org.junit.jupiter:junit-jupiter-api:6.1.3")
    testImplementation(kotlin("test", "2.4.21"))
    testRuntimeOnly("org.junit.jupiter:junit-jupiter-engine:6.1.3")
}

tasks.test {
    useJUnitPlatform()
    providers.environmentVariable("REALLYME_CODEC_FFI_LIBRARY_PATH").orNull?.let { libraryPath ->
        systemProperty("reallyme.codec.testLibraryPath", libraryPath)
        systemProperty("reallyme.codec.allowUnverifiedNative", "true")
    }
}

tasks.named("processResources") {
    dependsOn(writeHostNativeDigest)
}

tasks.named("sourcesJar") {
    dependsOn(writeHostNativeDigest)
}

tasks.withType<Javadoc>().configureEach {
    val standardOptions = options as StandardJavadocDocletOptions
    standardOptions.addStringOption("Xdoclint:none", "-quiet")
}

fun verifyNativeManifestJson(manifestText: String, expectedEntries: Map<String, Pair<String, Long>>, context: String) {
    val parsed =
        try {
            JsonSlurper().parseText(manifestText) as? Map<*, *>
        } catch (error: Exception) {
            throw GradleException("$context native-manifest.json is not valid JSON", error)
        } ?: throw GradleException("$context native-manifest.json must be a JSON object")
    if (
        (parsed["schemaVersion"] as? Number)?.toInt() != 1 ||
        parsed["package"] != "reallyme-codec-native"
    ) {
        throw GradleException("$context native-manifest.json is missing required metadata")
    }
    val commitSha = parsed["commitSha"] as? String ?: ""
    if (!Regex("^[0-9a-f]{40}$").matches(commitSha)) {
        throw GradleException("$context native-manifest.json has invalid commitSha")
    }
    val entries =
        parsed["entries"] as? List<*>
            ?: throw GradleException("$context native-manifest.json is missing entries array")
    val byPath = linkedMapOf<String, Pair<String, Long>>()
    for (item in entries) {
        val obj =
            item as? Map<*, *>
                ?: throw GradleException("$context native-manifest.json has invalid entry")
        val path =
            obj["path"] as? String
                ?: throw GradleException("$context native-manifest.json entry missing path")
        val sha256 =
            obj["sha256"] as? String
                ?: throw GradleException("$context native-manifest.json entry missing sha256")
        val size =
            (obj["size"] as? Number)?.toLong()
                ?: throw GradleException("$context native-manifest.json entry missing size")
        if (byPath.put(path, sha256 to size) != null) {
            throw GradleException("$context native-manifest.json has duplicate path $path")
        }
    }
    if (byPath.size != expectedEntries.size) {
        throw GradleException("$context native-manifest.json entry count does not match bundled libraries")
    }
    for ((relativePath, expectedPair) in expectedEntries) {
        if (byPath[relativePath] != expectedPair) {
            throw GradleException("$context native-manifest.json does not match $relativePath")
        }
    }
}

val verifyBundledNativeResources =
    tasks.register("verifyBundledNativeResources") {
        group = "verification"
        description = "Verifies that release JVM artifacts include every supported native FFI library."
        inputs.dir(nativeResourcesDir)
        doLast {
            val root = nativeResourcesDir.get()
            val missing =
                requiredNativeResources.filter { relativePath ->
                    !root.resolve(relativePath).isFile
                }
            if (missing.isNotEmpty()) {
                throw GradleException(
                    "missing ReallyMe codec native resources: ${missing.joinToString(", ")}",
                )
            }
            val manifestText = root.resolve("me/really/codec/native/native-manifest.json").readText()
            val expectedManifestEntries = linkedMapOf<String, Pair<String, Long>>()
            for (relativePath in requiredNativeResources.filter {
                it.endsWith(".so") || it.endsWith(".dylib") || it.endsWith(".dll")
            }) {
                val library = root.resolve(relativePath)
                val sidecar = root.resolve("$relativePath.sha256")
                val expected = expectedNativeDigestMetadata(library)
                if (sidecar.readText() != expected) {
                    throw GradleException(
                        "ReallyMe codec native digest does not match $relativePath",
                    )
                }
                val expectedSha = expected.substringBefore(" ")
                expectedManifestEntries[relativePath] = expectedSha to library.length()
            }
            verifyNativeManifestJson(manifestText, expectedManifestEntries, "ReallyMe codec")
        }
    }

val verifyHostBundledNativeResource =
    tasks.register("verifyHostBundledNativeResource") {
        group = "verification"
        description = "Verifies that local JVM artifacts include the host Rust JNI library."
        dependsOn(writeHostNativeDigest)
        inputs.dir(nativeResourcesDir)
        doLast {
            val root = nativeResourcesDir.get()
            if (!root.resolve(requiredHostNativeResource).isFile) {
                throw GradleException(
                    "missing ReallyMe codec host native resource: $requiredHostNativeResource",
                )
            }
            if (!root.resolve(requiredHostNativeDigest).isFile) {
                throw GradleException(
                    "missing ReallyMe codec host native digest: $requiredHostNativeDigest",
                )
            }
            if (
                root.resolve(requiredHostNativeDigest).readText() !=
                expectedNativeDigestMetadata(root.resolve(requiredHostNativeResource))
            ) {
                throw GradleException(
                    "ReallyMe codec host native digest does not match $requiredHostNativeResource",
                )
            }
        }
    }

val verifyJarContainsNativeResources =
    tasks.register("verifyJarContainsNativeResources") {
        group = "verification"
        description = "Verifies that the packaged JVM JAR contains native resources with matching digests."
        val jarTask = tasks.named<Jar>("jar")
        dependsOn(jarTask)
        if (requireFullNativeResources.get()) {
            dependsOn(verifyBundledNativeResources)
        } else {
            dependsOn(verifyHostBundledNativeResource)
        }
        inputs.file(jarTask.flatMap { it.archiveFile })
        doLast {
            val requiredResources =
                if (requireFullNativeResources.get()) {
                    requiredNativeResources
                } else {
                    listOf(requiredHostNativeResource, requiredHostNativeDigest)
                }
            ZipFile(
                jarTask
                    .get()
                    .archiveFile
                    .get()
                    .asFile,
            ).use { archive ->
                for (relativePath in requiredResources) {
                    archive.getEntry(relativePath)
                        ?: throw GradleException("JVM JAR is missing native resource: $relativePath")
                }
                val nativeLibraries =
                    requiredResources.filter {
                        it.endsWith(".so") || it.endsWith(".dylib") || it.endsWith(".dll")
                    }
                val manifestText =
                    if (requireFullNativeResources.get()) {
                        val manifestEntry =
                            archive.getEntry("me/really/codec/native/native-manifest.json")
                                ?: throw GradleException("JVM JAR is missing native-manifest.json")
                        archive.getInputStream(manifestEntry).bufferedReader(Charsets.UTF_8).use { it.readText() }
                    } else {
                        null
                    }
                val expectedManifestEntries = linkedMapOf<String, Pair<String, Long>>()
                for (relativePath in nativeLibraries) {
                    val libraryEntry =
                        archive.getEntry(relativePath)
                            ?: throw GradleException("JVM JAR is missing native library: $relativePath")
                    val sidecarEntry =
                        archive.getEntry("$relativePath.sha256")
                            ?: throw GradleException("JVM JAR is missing native digest: $relativePath.sha256")
                    val bytes = archive.getInputStream(libraryEntry).use { it.readBytes() }
                    try {
                        val sidecarText =
                            archive
                                .getInputStream(sidecarEntry)
                                .bufferedReader(Charsets.US_ASCII)
                                .use { it.readText() }
                        val expected = expectedNativeDigestMetadata(bytes)
                        if (sidecarText != expected) {
                            throw GradleException("JVM JAR native digest does not match $relativePath")
                        }
                        if (manifestText != null) {
                            val expectedSha = expected.substringBefore(" ")
                            expectedManifestEntries[relativePath] = expectedSha to bytes.size.toLong()
                        }
                    } finally {
                        bytes.fill(0)
                    }
                }
                if (manifestText != null) {
                    verifyNativeManifestJson(manifestText, expectedManifestEntries, "JVM JAR")
                }
            }
        }
    }

tasks.withType<PublishToMavenLocal>().configureEach {
    dependsOn(verifyJarContainsNativeResources)
    if (requireFullNativeResources.get()) {
        dependsOn(verifyBundledNativeResources)
    }
}

tasks.withType<PublishToMavenRepository>().configureEach {
    dependsOn(verifyBundledNativeResources, verifyJarContainsNativeResources)
}

val verifyRemoteMavenPublishingConfigured =
    tasks.register("verifyRemoteMavenPublishingConfigured") {
        group = "verification"
        description = "Verifies that remote Maven publishing credentials are configured."
        doLast {
            val missing =
                buildList {
                    if (remoteMavenRepositoryUrlValue == null) {
                        add("REALLYME_MAVEN_REPOSITORY_URL or -Preallyme.maven.repositoryUrl")
                    }
                    if (remoteMavenUsernameValue == null) {
                        add("REALLYME_MAVEN_USERNAME or -Preallyme.maven.username")
                    }
                    if (remoteMavenPasswordValue == null) {
                        add("REALLYME_MAVEN_PASSWORD or -Preallyme.maven.password")
                    }
                    if (signingKeyValue == null) {
                        add("MAVEN_SIGNING_KEY or -PsigningInMemoryKey")
                    }
                    if (signingPasswordValue == null) {
                        add("MAVEN_SIGNING_PASSWORD or -PsigningInMemoryKeyPassword")
                    }
                }
            if (missing.isNotEmpty()) {
                throw GradleException(
                    "remote Maven publishing is not configured; missing non-empty ${missing.joinToString(", ")}",
                )
            }
        }
    }

tasks.named("publish") {
    dependsOn(verifyRemoteMavenPublishingConfigured)
}

tasks.withType<PublishToMavenRepository>().configureEach {
    if (name.endsWith("ToRemoteReleaseRepository")) {
        dependsOn(verifyRemoteMavenPublishingConfigured)
    }
}

publishing {
    publications {
        create<MavenPublication>("maven") {
            artifactId = "codec"
            from(components["java"])
            pom {
                name.set("ReallyMe Codec")
                description.set("ReallyMe codec compatibility facade for Java, Kotlin, JVM, and Android.")
                url.set("https://github.com/reallyme/codec")
                licenses {
                    license {
                        name.set("MIT License")
                        url.set("https://opensource.org/license/mit")
                        distribution.set("repo")
                    }
                    license {
                        name.set("Apache License, Version 2.0")
                        url.set("https://www.apache.org/licenses/LICENSE-2.0.txt")
                        distribution.set("repo")
                    }
                }
                developers {
                    developer {
                        id.set("reallyme")
                        name.set("ReallyMe Technologies Limited")
                        organization.set("ReallyMe Technologies Limited")
                        organizationUrl.set("https://github.com/reallyme")
                    }
                }
                scm {
                    connection.set("scm:git:https://github.com/reallyme/codec.git")
                    developerConnection.set("scm:git:ssh://git@github.com/reallyme/codec.git")
                    url.set("https://github.com/reallyme/codec")
                }
            }
        }
    }
    repositories {
        localReleaseRepositoryDir.orNull?.let { repositoryDir ->
            maven {
                name = "localRelease"
                url = repositoryDir.toURI()
            }
        }
        if (remoteMavenRepositoryUri != null) {
            maven {
                name = "remoteRelease"
                url = remoteMavenRepositoryUri
                credentials {
                    username = remoteMavenUsernameValue
                    password = remoteMavenPasswordValue
                }
            }
        }
    }
}

signing {
    if (signingKeyValue != null) {
        useInMemoryPgpKeys(signingKeyValue, signingPasswordValue)
        sign(publishing.publications["maven"])
    }
}
