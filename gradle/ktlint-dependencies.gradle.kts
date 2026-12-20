// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

configurations.matching { it.name == "ktlint" || it.name == "ktlintRuleset" }.configureEach {
    // Isolate lint dependencies from compiler and published runtime classpaths.
    resolutionStrategy.force(
        "at.yawk.lz4:lz4-java:1.16.0",
        "com.fasterxml:aalto-xml:1.4.0",
        "com.github.ajalt.colormath:colormath:3.7.1",
        "com.github.ajalt.colormath:colormath-jvm:3.7.1",
        "io.opentelemetry:opentelemetry-api:1.69.1",
        "io.opentelemetry:opentelemetry-common:1.69.1",
        "io.opentelemetry:opentelemetry-context:1.69.1",
        "io.vavr:vavr:0.10.7",
        "io.vavr:vavr-match:0.10.7",
        "one.util:streamex:0.7.3",
        "org.codehaus.woodstox:stax2-api:4.3.2",
        "org.fusesource.jansi:jansi:2.4.3",
        "org.jetbrains.kotlinx:kotlinx-collections-immutable-jvm:0.5.2",
        "org.jetbrains.kotlinx:kotlinx-serialization-bom:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-core:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-core-jvm:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-json-io:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-json-io-jvm:1.13.0",
        "org.jetbrains.kotlinx:kotlinx-serialization-json-jvm:1.13.0",
    )
    resolutionStrategy.dependencySubstitution {
        // The Kotlin analysis API requests the archived LZ4 artifact.
        substitute(module("org.lz4:lz4-java"))
            .using(module("at.yawk.lz4:lz4-java:1.16.0"))
            .because("Use the maintained LZ4 implementation in the isolated ktlint tool")
    }
}
