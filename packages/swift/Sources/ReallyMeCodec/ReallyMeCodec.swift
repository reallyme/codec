// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import Foundation
import SwiftProtobuf

// The operation envelope has its own transport bound. Scalar codec inputs use
// the smaller ffiInputLimit, but a valid PEM request can exceed that limit.
let maxOperationRequestBytes = 10_485_760

/// Swift facade for ReallyMe codec operations backed by the Rust codec crates.
public struct ReallyMeCodec: Sendable {
    let provider: ReallyMeCodecRustCAbiProvider

    /// Creates a codec backed by the Rust FFI library linked through the
    /// SwiftPM binary target shipped with the public package.
    public init() throws(ReallyMeCodecError) {
        #if REALLYME_CODEC_LINKED_FFI
            provider = try ReallyMeCodecRustCAbiProvider()
        #else
            throw ReallyMeCodecError.providerUnavailable
        #endif
    }

    public init(rustCAbiLibrary: ReallyMeCodecRustCAbiLibrary) throws(ReallyMeCodecError) {
        provider = try ReallyMeCodecRustCAbiProvider(library: rustCAbiLibrary)
    }

    public func multicodecPrefixForName(_ name: String) throws(ReallyMeCodecError) -> ReallyMeMulticodecMetadata {
        let operationResult = try withOwnedBytes(
            multicodecPrefixForNameOperationRequestBytes(name, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecPrefixForName(let result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecMetadata(from: result)
    }

    public func multicodecLookupPrefix(_ bytes: [UInt8]) throws(ReallyMeCodecError) -> ReallyMeMulticodecLookupResult {
        let operationResult = try withOwnedBytes(
            multicodecLookupPrefixOperationRequestBytes(bytes, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecLookupPrefix(let result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecLookupResult(from: result)
    }

    public func multicodecTable() throws(ReallyMeCodecError) -> ReallyMeMulticodecTable {
        let operationResult = try withOwnedBytes(
            multicodecTableOperationRequestBytes(maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecTable(let result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecTable(from: result)
    }

    public func multikeyParse(_ multikey: String) throws(ReallyMeCodecError) -> ReallyMeParsedMultikey {
        var operationResult = try withOwnedBytes(
            multikeyParseOperationRequestBytes(multikey, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multikeyParse(var result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearOwned(&result.publicKey)
        }
        return try sdkParsedMultikey(from: result)
    }

    public func dagCborVerifyCid(
        cid: String,
        bytes payload: [UInt8]
    ) throws(ReallyMeCodecError) -> ReallyMeDagCborCidVerification {
        let operationResult = try withOwnedBytes(
            dagCborVerifyCidOperationRequestBytes(
                cid: cid,
                payload: payload,
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .dagCborVerifyCid(let result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkDagCborCidVerification(from: result)
    }

    /// Executes a generated request through the fully discriminated response
    /// contract used by structured SDK convenience methods.
    ///
    /// The serialized response is an SDK-owned transient and is wiped on every
    /// path. Exact operation-result selection remains the caller's
    /// responsibility so a provider cannot substitute a different valid
    /// generated variant.
    func processGeneratedOperation(request: [UInt8]) throws(ReallyMeCodecError) -> ReallyMeProtoCodecApiOperationResult
    {
        var responseBytes = try provider.processOperation(request: request)
        defer {
            ReallyMeCodecMemory.clearOwned(&responseBytes)
        }
        let response: ReallyMeProtoCodecApiOperationResponse
        do {
            var options = SwiftProtobuf.BinaryDecodingOptions()
            // Recursive CBOR values expand through generated Value, Map, and
            // MapEntry wrappers. The transport parser must admit the documented
            // semantic maximum; provider-tree validation below still enforces
            // the tighter operation-specific depth and node budgets.
            options.messageDepthLimit = maxDeterministicCborProtoMessageDepth
            response = try ReallyMeProtoCodecApiOperationResponse(
                serializedBytes: responseBytes,
                options: options
            )
        } catch {
            throw ReallyMeCodecError.providerFailure
        }
        guard response.unknownFields.data.isEmpty else {
            throw ReallyMeCodecError.providerFailure
        }
        switch response.outcome {
        case .result(let result):
            guard result.unknownFields.data.isEmpty, result.result != nil else {
                throw ReallyMeCodecError.providerFailure
            }
            return result
        case .error(let error):
            throw ReallyMeCodecRustCAbiProvider.errorForCodecError(error)
        case nil:
            throw ReallyMeCodecError.providerFailure
        }
    }

    /// Executes one binary generated `CodecApiOperationRequest` and returns a
    /// binary, fully discriminated `CodecApiOperationResponse`.
    public func processOperation(_ request: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try provider.processOperation(request: request)
    }

    /// Executes the generated ProtoJSON view of `CodecApiOperationRequest`.
    ///
    /// JSON is request-only; the returned bytes are the same binary result
    /// response returned by `processOperation(_:)`.
    public func processOperationJson(_ requestJson: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try provider.processOperationJson(request: requestJson)
    }

    /// Decodes wipeable UTF-8 PEM armor bytes into a typed SDK owner.
    public func decodePem(
        _ pem: [UInt8],
        options: ReallyMePemDecodeOptions = ReallyMePemDecodeOptions()
    ) throws(ReallyMeCodecError) -> ReallyMePemDocument {
        var operationResult = try withOwnedBytes(
            pemDecodeOperationRequestBytes(
                pem: pem,
                options: options,
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .pemDecode(var result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearOwned(&result.der)
        }
        return try ReallyMePemDocument(from: result)
    }

    /// Encodes DER into wipeable UTF-8 PEM armor bytes.
    public func encodePem(
        label: ReallyMePemLabel,
        der: [UInt8],
        options: ReallyMePemEncodeOptions = ReallyMePemEncodeOptions()
    ) throws(ReallyMeCodecError) -> [UInt8] {
        var operationResult = try withOwnedBytes(
            pemEncodeOperationRequestBytes(
                label: label,
                der: der,
                options: options,
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .pemEncode(var result)? = operationResult.result else {
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearOwned(&result.pem)
        }
        try requireNoStructuredProviderUnknownFields(result.unknownFields)
        return Array(result.pem)
    }
}
