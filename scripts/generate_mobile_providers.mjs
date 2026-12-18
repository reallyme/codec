// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";

export function mobileProviders(messages) {
  const requests = messages.get("CodecProviderOperationRequest").field;
  const results = messages.get("CodecProviderOperationResult").field;
  function requireLoader(operation, input, output, fields) {
    const branch = requests.find((entry) => entry.name === operation);
    const result = results.find((entry) => entry.number === branch?.number);
    if (branch?.typeName !== ".reallyme.codec.v1." + input || result?.typeName !== ".reallyme.codec.v1." + output ||
        viewFields(messages, input).flat().join() !== fields ||
        viewFields(messages, output).flat().join() !== "provider,CodecProviderInfo") {
      throw new TypeError("invalid provider lifecycle operation " + operation);
    }
  }
  requireLoader("load_library", "CodecLibraryLoadRequest", "CodecLoadedLibraryResult", "absolute_path,string");
  requireLoader("verify_library", "CodecVerifiedLibraryRequest", "CodecVerifiedLibraryResult",
    "absolute_path,string,expected_sha256,bytes");
  // The label is validated before projection. The byte field stays behind a
  // single wipe owner even when consumers retain multiple document references.
  if (viewFields(messages, "CodecPemDecodeResult").flat().join() !== "label,string,der,bytes") {
    throw new TypeError("invalid PEM storage projection");
  }
  return [
    ["packages/swift/Sources/ReallyMeCodec/Generated/ProviderViews.swift", swift],
    ["packages/kotlin/src/main/kotlin/me/really/codec/generated/ProviderViews.kt", kotlin],
  ];
}

const swift = `import Foundation

/// Runtime handle for the ReallyMe codec symbols in the Rust C ABI library.
public final class ReallyMeCodecRustCAbiLibrary: Sendable {
    private let library: LoadedCodecLibrary

    /// Largest library file the digest-pinned initializer will hash.
    public static let maximumVerifiedLibraryBytes = 134_217_728

    /// Load a library only if its bytes match a pinned SHA-256 digest.
    ///
    /// The file is hashed before \`dlopen\`, so a replaced or tampered library
    /// at \`path\` is refused. Loading also fails when a \`DYLD_LIBRARY_PATH\`
    /// or \`DYLD_IMAGE_SUFFIX\` candidate would make the dynamic loader map a
    /// different file, and when the loaded image is not the hashed file.
    /// Store the library where only its owner can write it; this check does
    /// not close the window between hashing and loading if another process
    /// can rewrite the file.
    public init(path: String, expectedSHA256: [UInt8]) throws(ReallyMeCodecError) {
        var request = ReallyMeProtoCodecVerifiedLibraryRequest()
        request.absolutePath = path
        request.expectedSha256 = Data(expectedSHA256)
        library = try LoadedCodecLibrary(verificationRequest: request)
    }

    /// Load a library from an absolute path without verifying its bytes.
    ///
    /// Use this only for libraries built in the same trusted environment,
    /// such as local tests. Prefer \`\`init(path:expectedSHA256:)\`\` whenever
    /// the file could be replaced by another process.
    ///
    /// Loading fails when the dynamic loader maps a file other than the one
    /// at \`path\`.
    public init(path: String) throws(ReallyMeCodecError) {
        var request = ReallyMeProtoCodecLibraryLoadRequest()
        request.absolutePath = path
        library = try LoadedCodecLibrary(loadRequest: request)
    }

    func loadFunction<Function>(_ symbol: StaticString, as type: Function.Type) throws(ReallyMeCodecError) -> Function {
        try library.loadFunction(symbol, as: type)
    }
}

public final class ReallyMePemDocument: Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    private let storage: PemStorage

    init(from result: ReallyMeProtoCodecPemDecodeResult) throws(ReallyMeCodecError) {
        storage = try PemStorage(from: result)
    }

    public var label: ReallyMePemLabel { storage.label }
    public var der: [UInt8] { storage.der }
    public var description: String { storage.description }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: []) }
}
`;

const kotlin = `package me.really.codec

import me.really.codec.v1.CodecLibraryLoadRequest
import me.really.codec.v1.CodecPemDecodeResult

/**
 * Explicit loader for the ReallyMe Rust codec provider.
 *
 * Kotlin does not implement codec primitives locally. The Maven artifact ships
 * platform native libraries as resources and loads the matching one on first
 * use; \`loadLibrary(path)\` remains available for local development and tests
 * against a freshly built Rust cdylib.
 */
public object ReallyMeCodecRustNativeProvider {
    @JvmStatic
    public fun loadLibrary(path: String) {
        NativeLibraryRuntime.loadLibraryRequest(CodecLibraryLoadRequest.newBuilder().setAbsolutePath(path).build())
    }
}

public class ReallyMePemDocument internal constructor(result: CodecPemDecodeResult) : AutoCloseable {
    private val storage = PemStorage(result)
    public val label: ReallyMePemLabel get() = storage.label
    public fun der(): ByteArray = storage.der()
    override fun close(): Unit = storage.close()
    override fun toString(): String = storage.toString()
}
`;
