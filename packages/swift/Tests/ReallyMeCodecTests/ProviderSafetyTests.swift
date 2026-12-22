// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#if canImport(CryptoKit)
    import CryptoKit
#endif
import Foundation
@testable import ReallyMeCodec
import XCTest

extension ReallyMeCodecTests {
    func testPublicValueReflectionRedactsStoredBytes() {
        let marker = "sensitive-reflection-marker"
        let value = ReallyMeDeterministicCborValue.text(marker)
        let entry = ReallyMeDeterministicCborMapEntry(key: .text(marker), value: value)
        let parsed = ReallyMeParsedMultikey(
            codecName: marker,
            algorithmName: marker,
            publicKey: Array(marker.utf8),
            expectedPublicKeyLength: nil
        )
        let metadata = ReallyMeMulticodecMetadata(
            name: marker,
            algorithmName: marker,
            tag: .key,
            keyMaterialKind: .publicKey,
            prefix: Array(marker.utf8),
            expectedKeyLength: nil
        )
        for secretBearingValue: Any in [value, entry, parsed, metadata] {
            var output = ""
            dump(secretBearingValue, to: &output)
            XCTAssertFalse(output.contains(marker))
        }
    }

    #if canImport(CryptoKit) && os(macOS)
        func testDigestPinnedLoaderRefusesMismatchedLibraries() throws {
            let path = try Self.libraryPath()
            let contents = try XCTUnwrap(FileManager.default.contents(atPath: path))
            let digest = Array(SHA256.hash(data: contents))

            let library = try ReallyMeCodecRustCAbiLibrary(path: path, expectedSHA256: digest)
            _ = try ReallyMeCodec(rustCAbiLibrary: library)

            var tampered = digest
            tampered[0] ^= 0x01
            XCTAssertThrowsError(
                try ReallyMeCodecRustCAbiLibrary(path: path, expectedSHA256: tampered)
            ) { error in
                XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryLoadFailed)
            }
            XCTAssertThrowsError(
                try ReallyMeCodecRustCAbiLibrary(path: path, expectedSHA256: Array(digest.prefix(31)))
            ) { error in
                XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryNotFound)
            }
        }

        func testLoaderRefusesDyldLibraryPathSubstitution() throws {
            let path = try Self.libraryPath()
            let resolvedPath = URL(fileURLWithPath: path).resolvingSymlinksInPath()
            let contents = try XCTUnwrap(FileManager.default.contents(atPath: resolvedPath.path))
            let digest = Array(SHA256.hash(data: contents))

            let searchDirectory = FileManager.default.temporaryDirectory
                .appendingPathComponent("reallyme-codec-dyld-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: searchDirectory, withIntermediateDirectories: false)
            defer { try? FileManager.default.removeItem(at: searchDirectory) }
            let substitute = searchDirectory.appendingPathComponent(resolvedPath.lastPathComponent)
            XCTAssertTrue(FileManager.default.createFile(atPath: substitute.path, contents: Data([0x00])))

            let previous = ProcessInfo.processInfo.environment["DYLD_LIBRARY_PATH"]
            setenv("DYLD_LIBRARY_PATH", searchDirectory.path, 1)
            defer {
                if let previous {
                    setenv("DYLD_LIBRARY_PATH", previous, 1)
                } else {
                    unsetenv("DYLD_LIBRARY_PATH")
                }
            }

            XCTAssertThrowsError(
                try ReallyMeCodecRustCAbiLibrary(path: path, expectedSHA256: digest)
            ) { error in
                XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryLoadFailed)
            }
            XCTAssertThrowsError(try ReallyMeCodecRustCAbiLibrary(path: path)) { error in
                XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryLoadFailed)
            }

            try FileManager.default.removeItem(at: substitute)
            let library = try ReallyMeCodecRustCAbiLibrary(path: path, expectedSHA256: digest)
            _ = try ReallyMeCodec(rustCAbiLibrary: library)
        }

        func testLoaderRefusesDyldRootPathEmptySegmentAndMultiSuffix() throws {
            let path = try Self.libraryPath()
            let resolvedPath = URL(fileURLWithPath: path).resolvingSymlinksInPath()
            let contents = try XCTUnwrap(FileManager.default.contents(atPath: resolvedPath.path))
            let digest = Array(SHA256.hash(data: contents))

            let tempRoot = FileManager.default.temporaryDirectory
                .appendingPathComponent("reallyme-codec-dyld-edge-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: tempRoot) }

            let copiedLib = tempRoot.appendingPathComponent(resolvedPath.lastPathComponent)
            try FileManager.default.copyItem(at: resolvedPath, to: copiedLib)
            let copiedResolved = copiedLib.resolvingSymlinksInPath()

            // 1. DYLD_ROOT_PATH with a decoy file at <root><resolvedPath>.
            let rootDir = tempRoot.appendingPathComponent("root", isDirectory: true)
            let relativeResolved =
                copiedResolved.path.hasPrefix("/")
                ? String(copiedResolved.path.dropFirst())
                : copiedResolved.path
            let rootDecoy = rootDir.appendingPathComponent(relativeResolved)
            try FileManager.default.createDirectory(
                at: rootDecoy.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            XCTAssertTrue(FileManager.default.createFile(atPath: rootDecoy.path, contents: Data([0x00])))

            // 2. DYLD_LIBRARY_PATH with an empty leading segment (":<nonexistent>") resolves "." (CWD).
            let cwdDir = tempRoot.appendingPathComponent("cwd", isDirectory: true)
            try FileManager.default.createDirectory(at: cwdDir, withIntermediateDirectories: true)
            let cwdDecoy = cwdDir.appendingPathComponent(copiedResolved.lastPathComponent)
            XCTAssertTrue(FileManager.default.createFile(atPath: cwdDecoy.path, contents: Data([0x00])))

            // 3. Multi-value DYLD_IMAGE_SUFFIX ("_debug:_asan") with decoy matching second suffix.
            let stem = copiedResolved.deletingPathExtension().lastPathComponent
            let ext = copiedResolved.pathExtension
            let suffixDecoy = copiedResolved.deletingLastPathComponent()
                .appendingPathComponent("\(stem)_asan.\(ext)")
            XCTAssertTrue(FileManager.default.createFile(atPath: suffixDecoy.path, contents: Data([0x00])))

            let previousCwd = FileManager.default.currentDirectoryPath
            XCTAssertTrue(FileManager.default.changeCurrentDirectoryPath(cwdDir.path))
            defer { _ = FileManager.default.changeCurrentDirectoryPath(previousCwd) }

            for (envName, envValue) in [
                ("DYLD_ROOT_PATH", rootDir.path),
                ("DYLD_LIBRARY_PATH", ":/tmp/reallyme-codec-nonexistent-\(UUID().uuidString)"),
                ("DYLD_IMAGE_SUFFIX", "_debug:_asan"),
            ] {
                let previous = ProcessInfo.processInfo.environment[envName]
                setenv(envName, envValue, 1)
                defer {
                    if let previous {
                        setenv(envName, previous, 1)
                    } else {
                        unsetenv(envName)
                    }
                }
                XCTAssertThrowsError(
                    try ReallyMeCodecRustCAbiLibrary(path: copiedLib.path, expectedSHA256: digest)
                ) { error in
                    XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryLoadFailed)
                }
            }
        }
    #endif

    func testProviderLoadingFailsClosed() throws {
        Self.assertCodecError(
            .dynamicLibraryNotFound,
            try ReallyMeCodecRustCAbiLibrary(path: "/tmp/reallyme-codec-missing-library.dylib")
        )
    }

    func testOwnedMemoryWipesUseTheEntireMutableRegion() {
        var bytes: [UInt8] = [0xA5, 0x5A, 0xFF]
        ReallyMeCodecMemory.clearOwned(&bytes)
        XCTAssertEqual(bytes, [0, 0, 0])

        let source = Data([0x11, 0x22, 0x33, 0x44])
        var slice = source[1..<3]
        ReallyMeCodecMemory.clearOwned(&slice)
        XCTAssertEqual(Array(slice), [0, 0])
        XCTAssertEqual(Array(source), [0x11, 0x22, 0x33, 0x44])
    }

    func testGeneratedFieldCleanupDetachesStorageAndPreservesCallerData() {
        let caller = Data(repeating: 0xA5, count: 128)
        var request = ReallyMeProtoCodecPemEncodeRequest()
        request.der = caller
        ReallyMeCodecMemory.clearDataField(&request, \.der)
        XCTAssertTrue(request.der.isEmpty)
        XCTAssertEqual(caller, Data(repeating: 0xA5, count: 128))
        ReallyMeCodecMemory.clearDataField(&request, \.der)
        XCTAssertTrue(request.der.isEmpty)
    }

    func testAbiVersionMismatchFailsClosed() throws {
        try ReallyMeCodecRustCAbiProvider.requireCompatibleAbiVersion(7)
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireCompatibleAbiVersion(0)
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireCompatibleAbiVersion(6)
        )
    }

    func testPackageVersionMismatchFailsClosed() throws {
        try ReallyMeCodecRustCAbiProvider.requireCompatiblePackageVersion(
            major: 0,
            minor: 5,
            patch: 2
        )
        let rejectedVersions: [(UInt32, UInt32, UInt32)] = [
            (0, 3, 0), (0, 4, 0), (0, 4, 1), (0, 4, 2), (0, 4, 3), (0, 4, 4), (0, 4, 5), (1, 4, 4),
            (0, 3, 6), (0, 4, 6), (0, 4, 7), (0, 4, 8), (0, 4, 9), (0, 5, 0), (0, 5, 1), (0, 5, 3),
        ]
        for version in rejectedVersions {
            Self.assertCodecError(
                .providerFailure,
                try ReallyMeCodecRustCAbiProvider.requireCompatiblePackageVersion(
                    major: version.0,
                    minor: version.1,
                    patch: version.2
                )
            )
        }
    }

    func testProviderSuppliedOperationResponseLimitFailsClosed() throws {
        XCTAssertEqual(
            try ReallyMeCodecRustCAbiProvider.requireValidFfiLimit(67_108_864),
            67_108_864
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidFfiLimit(0)
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidFfiLimit(-1)
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidFfiLimit(UInt(Int.max) + 1)
        )
        XCTAssertEqual(
            try ReallyMeCodecRustCAbiProvider.requireValidOperationResponseLimit(
                16_781_312,
                maxFfiOutputLength: 67_108_864
            ),
            16_781_312
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidOperationResponseLimit(
                0,
                maxFfiOutputLength: 67_108_864
            )
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidOperationResponseLimit(
                -1,
                maxFfiOutputLength: 67_108_864
            )
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidOperationResponseLimit(
                67_108_865,
                maxFfiOutputLength: 67_108_864
            )
        )
        Self.assertCodecError(
            .providerFailure,
            try ReallyMeCodecRustCAbiProvider.requireValidOperationResponseLimit(
                UInt(Int.max) + 1,
                maxFfiOutputLength: 67_108_864
            )
        )
    }

    func testOversizedOperationRequestsReturnTheSameTypedEnvelope() throws {
        let codec = try Self.configuredCodec()
        let exactBinary = try ReallyMeProtoCodecApiOperationResponse(
            serializedBytes: codec.processOperation([UInt8](repeating: 0, count: 16_781_312))
        )
        XCTAssertEqual(exactBinary.error.boundary.reason, .boundaryMalformedProtobuf)
        let exactJson = try ReallyMeProtoCodecApiOperationResponse(
            serializedBytes: codec.processOperationJson([UInt8](repeating: 0, count: 22_373_720))
        )
        XCTAssertEqual(exactJson.error.boundary.reason, .boundaryMalformedJson)

        for excess in [1, 16] {
            let binary = try codec.processOperation([UInt8](repeating: 0, count: 16_781_312 + excess))
            let json = try codec.processOperationJson([UInt8](repeating: 0, count: 22_373_720 + excess))
            for responseBytes in [binary, json] {
                let response = try ReallyMeProtoCodecApiOperationResponse(serializedBytes: responseBytes)
                guard case .error(let error)? = response.outcome else {
                    XCTFail("expected boundary error envelope")
                    return
                }
                XCTAssertEqual(error.boundary.reason, .boundaryResourceLimitExceeded)
                XCTAssertEqual(error.origin, .caller)
            }
        }
    }

    func testProviderErrorOriginsAreAttributedDeterministically() {
        var boundary = ReallyMeProtoCodecBoundaryError()
        boundary.reason = .boundaryMalformedProtobuf
        var callerError = ReallyMeProtoCodecApiError()
        callerError.boundary = boundary
        callerError.origin = .caller
        XCTAssertEqual(
            ReallyMeCodecRustCAbiProvider.errorForCodecError(callerError).category,
            .invalidInput
        )

        var backend = ReallyMeProtoCodecBackendError()
        backend.reason = .backendInternal
        var providerError = ReallyMeProtoCodecApiError()
        providerError.backend = backend
        providerError.origin = .provider
        XCTAssertEqual(
            ReallyMeCodecRustCAbiProvider.errorForCodecError(providerError).category,
            .providerFailure
        )

        var mismatchedOrigin = callerError
        mismatchedOrigin.origin = .provider
        XCTAssertEqual(
            ReallyMeCodecRustCAbiProvider.errorForCodecError(mismatchedOrigin),
            .providerFailure
        )

        var unrecognizedReason = ReallyMeProtoCodecBoundaryError()
        unrecognizedReason.reason = .UNRECOGNIZED(699)
        var unknownError = ReallyMeProtoCodecApiError()
        unknownError.boundary = unrecognizedReason
        unknownError.origin = .caller
        XCTAssertEqual(
            ReallyMeCodecRustCAbiProvider.errorForCodecError(unknownError),
            .providerFailure
        )
    }

    func testSensitiveGeneratedMultikeyRequestFormattingIsRedacted() {
        var request = ReallyMeProtoCodecMultikeyParseRequest()
        request.multikey = "zSensitiveMultikey"
        var otherRequest = ReallyMeProtoCodecMultikeyParseRequest()
        otherRequest.multikey = "zDifferentSensitiveMultikey"

        XCTAssertEqual(
            request.debugDescription,
            "ReallyMeProtoCodecMultikeyParseRequest(<redacted>)"
        )
        XCTAssertEqual(
            request.textFormatString(),
            "ReallyMeProtoCodecMultikeyParseRequest(<redacted>)"
        )
        XCTAssertEqual(Mirror(reflecting: request).children.count, 0)
        var hasher = Hasher()
        request.hash(into: &hasher)
        let redactedHash = hasher.finalize()
        var otherHasher = Hasher()
        otherRequest.hash(into: &otherHasher)
        XCTAssertEqual(redactedHash, otherHasher.finalize())
    }

    func testPemExplicitZeroBoundsAreRejectedAsInvalidInput() {
        XCTAssertThrowsError(
            try pemDecodeOperationRequestBytes(
                pem: Array("-----BEGIN PUBLIC KEY-----\nAA==\n-----END PUBLIC KEY-----\n".utf8),
                options: ReallyMePemDecodeOptions(maxInputLen: 0),
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .invalidInput)
        }
        XCTAssertThrowsError(
            try pemDecodeOperationRequestBytes(
                pem: Array("-----BEGIN PUBLIC KEY-----\nAA==\n-----END PUBLIC KEY-----\n".utf8),
                options: ReallyMePemDecodeOptions(maxDerLen: 0),
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .invalidInput)
        }
        XCTAssertThrowsError(
            try pemEncodeOperationRequestBytes(
                label: .publicKey,
                der: [1, 2, 3],
                options: ReallyMePemEncodeOptions(maxDerLen: 0),
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .invalidInput)
        }
        XCTAssertThrowsError(
            try pemEncodeOperationRequestBytes(
                label: .publicKey,
                der: [1, 2, 3],
                options: ReallyMePemEncodeOptions(lineWidth: 0),
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .invalidInput)
        }
    }

    func testValidateProviderDagCborRejectsOutOfRangeUnsignedAndIntegerMapKeys() {
        var unsigned = ReallyMeProtoCodecDeterministicCborUnsignedInteger()
        unsigned.value = UInt64(Int64.max) + 1
        var integer = ReallyMeProtoCodecDeterministicCborInteger()
        integer.unsignedValue = unsigned
        var largeUnsignedValue = ReallyMeProtoCodecDeterministicCborValue()
        largeUnsignedValue.integerValue = integer
        XCTAssertNoThrow(try validateProviderDeterministicCborValue(largeUnsignedValue))
        XCTAssertThrowsError(try validateProviderDagCborValue(largeUnsignedValue)) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .providerFailure)
        }

        var smallUnsigned = ReallyMeProtoCodecDeterministicCborUnsignedInteger()
        smallUnsigned.value = 1
        var intKeyInteger = ReallyMeProtoCodecDeterministicCborInteger()
        intKeyInteger.unsignedValue = smallUnsigned
        var key = ReallyMeProtoCodecDeterministicCborMapKey()
        key.integerKey = intKeyInteger
        var nullValue = ReallyMeProtoCodecDeterministicCborValue()
        nullValue.nullValue = ReallyMeProtoCodecDeterministicCborNull()
        var entry = ReallyMeProtoCodecDeterministicCborMapEntry()
        entry.key = key
        entry.value = nullValue
        var map = ReallyMeProtoCodecDeterministicCborMap()
        map.entries = [entry]
        var intKeyMapValue = ReallyMeProtoCodecDeterministicCborValue()
        intKeyMapValue.mapValue = map
        XCTAssertNoThrow(try validateProviderDeterministicCborValue(intKeyMapValue))
        XCTAssertThrowsError(try validateProviderDagCborValue(intKeyMapValue)) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .providerFailure)
        }
    }

    #if canImport(Darwin)
        func testVerifiedLibraryLoadRejectsFifoWithoutBlocking() throws {
            let temporaryDirectory = FileManager.default.temporaryDirectory
                .appendingPathComponent("reallyme-codec-fifo-\(UUID().uuidString)")
            try FileManager.default.createDirectory(
                at: temporaryDirectory,
                withIntermediateDirectories: true
            )
            defer {
                try? FileManager.default.removeItem(at: temporaryDirectory)
            }
            let fifoPath = temporaryDirectory.appendingPathComponent("libfake.dylib").path
            XCTAssertEqual(mkfifo(fifoPath, 0o600), 0)
            XCTAssertThrowsError(
                try ReallyMeCodecRustCAbiLibrary(
                    path: fifoPath,
                    expectedSHA256: [UInt8](repeating: 0, count: 32)
                )
            ) { error in
                XCTAssertEqual(error as? ReallyMeCodecError, .dynamicLibraryNotFound)
            }
        }
    #endif

    func testCrossLaneEdgeCasesMatchTypedErrorsAndOutcomes() throws {
        let codec = try Self.configuredCodec()
        let dupMap = ReallyMeDeterministicCborValue.map([
            ReallyMeDeterministicCborMapEntry(key: .text("dup"), value: .null),
            ReallyMeDeterministicCborMapEntry(key: .text("dup"), value: .bool(true)),
        ])
        XCTAssertThrowsError(try codec.dagCborEncode(dupMap)) { error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }
        XCTAssertThrowsError(try codec.deterministicCborEncode(dupMap)) { error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }

        XCTAssertEqual(
            try codec.bindingTypeMatchesCodec(bindingType: "", codecName: "ed25519-pub"),
            false
        )
        XCTAssertEqual(
            try codec.bindingTypeMatchesCodec(bindingType: "Ed25519VerificationKey2020", codecName: ""),
            false
        )
        XCTAssertThrowsError(try codec.multicodecPrefixForName("")) { error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }
        XCTAssertThrowsError(try codec.requireSupportedMulticodec("")) { error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }
        XCTAssertThrowsError(try codec.multikeyEncode(codecName: "", publicKey: [UInt8](repeating: 0, count: 32))) {
            error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }
        XCTAssertThrowsError(
            try codec.validateKeyBinding(
                bindingType: "Ed25519VerificationKey2020",
                algorithm: nil,
                multikey: "z6Mkunknownprefix"
            )
        ) { error in
            XCTAssertNotNil(error as? ReallyMeCodecError)
        }

        let oversizedCid = "b" + String(repeating: "a", count: 1_048_576 + 16)
        XCTAssertThrowsError(try codec.tryParseCid(oversizedCid)) { error in
            XCTAssertEqual(error as? ReallyMeCodecError, .invalidInput)
        }

        let encodedPem = try codec.encodePem(
            label: .publicKey,
            der: [1, 2, 3],
            options: ReallyMePemEncodeOptions(maxDerLen: 2 * 1024 * 1024)
        )
        let decodedPem = try codec.decodePem(
            encodedPem,
            options: ReallyMePemDecodeOptions(
                maxInputLen: 2 * 1024 * 1024,
                maxDerLen: 2 * 1024 * 1024
            )
        )
        XCTAssertEqual(decodedPem.der, [1, 2, 3])
    }
}
