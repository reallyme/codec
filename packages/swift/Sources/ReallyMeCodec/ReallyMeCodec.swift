// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import Foundation
import SwiftProtobuf

// The operation envelope has its own transport bound. Scalar codec inputs use
// the smaller ffiInputLimit, but a valid PEM request can exceed that limit.
let maxOperationRequestBytes = 10_485_760

extension ReallyMeCodec {
    func performMulticodecPrefixForName(_ name: String) throws(ReallyMeCodecError) -> ReallyMeMulticodecMetadata {
        var operationResult = try withOwnedBytes(
            multicodecPrefixForNameOperationRequestBytes(name, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecPrefixForName(let result)? = operationResult.result else {
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecMetadata(from: result)
    }

    func performMulticodecLookupPrefix(_ bytes: [UInt8]) throws(ReallyMeCodecError) -> ReallyMeMulticodecLookupResult {
        var operationResult = try withOwnedBytes(
            multicodecLookupPrefixOperationRequestBytes(bytes, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecLookupPrefix(let result)? = operationResult.result else {
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecLookupResult(from: result)
    }

    func performMulticodecTable() throws(ReallyMeCodecError) -> ReallyMeMulticodecTable {
        var operationResult = try withOwnedBytes(
            multicodecTableOperationRequestBytes(maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multicodecTable(let result)? = operationResult.result else {
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        return try sdkMulticodecTable(from: result)
    }

    func performMultikeyParse(_ multikey: String) throws(ReallyMeCodecError) -> ReallyMeParsedMultikey {
        var operationResult = try withOwnedBytes(
            multikeyParseOperationRequestBytes(multikey, maxFfiInputLength: maxOperationRequestBytes)
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .multikeyParse(var result)? = operationResult.result else {
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearDataField(&result, \.publicKey)
        }
        return try sdkParsedMultikey(from: result)
    }

    func performDagCborVerifyCid(
        cid: String,
        bytes payload: [UInt8]
    ) throws(ReallyMeCodecError) -> ReallyMeDagCborCidVerification {
        var operationResult = try withOwnedBytes(
            dagCborVerifyCidOperationRequestBytes(
                cid: cid,
                payload: payload,
                maxFfiInputLength: maxOperationRequestBytes
            )
        ) { (request) throws(ReallyMeCodecError) in
            try processGeneratedOperation(request: request)
        }
        guard case .dagCborVerifyCid(let result)? = operationResult.result else {
            clearUnexpectedOperationResult(&operationResult)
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
        var response: ReallyMeProtoCodecApiOperationResponse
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
            if case .result(var leaked)? = response.outcome {
                response.outcome = nil
                clearUnexpectedOperationResult(&leaked)
            }
            throw ReallyMeCodecError.providerFailure
        }
        switch response.outcome {
        case .result(var result):
            response.outcome = nil
            guard result.unknownFields.data.isEmpty, result.result != nil else {
                clearUnexpectedOperationResult(&result)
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
    func performProcessOperation(_ request: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try provider.processOperation(request: request)
    }

    /// Executes the generated ProtoJSON view of `CodecApiOperationRequest`.
    ///
    /// JSON is request-only; the returned bytes are the same binary result
    /// response returned by `processOperation(_:)`.
    func performProcessOperationJson(_ requestJson: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try provider.processOperationJson(request: requestJson)
    }

    /// Decodes wipeable UTF-8 PEM armor bytes into a typed SDK owner.
    func performDecodePem(
        _ pem: [UInt8],
        options: ReallyMePemDecodeOptions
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
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearDataField(&result, \.der)
        }
        return try ReallyMePemDocument(from: result)
    }

    /// Encodes DER into wipeable UTF-8 PEM armor bytes.
    func performEncodePem(
        label: ReallyMePemLabel,
        der: [UInt8],
        options: ReallyMePemEncodeOptions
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
            clearUnexpectedOperationResult(&operationResult)
            throw ReallyMeCodecError.providerFailure
        }
        operationResult.result = nil
        defer {
            ReallyMeCodecMemory.clearDataField(&result, \.pem)
        }
        try requireNoStructuredProviderUnknownFields(result.unknownFields)
        return Array(result.pem)
    }
}

/// Clears sensitive byte storage from an unexpected or rejected operation
/// result variant before throwing a provider failure.
func clearUnexpectedOperationResult(_ operationResult: inout ReallyMeProtoCodecApiOperationResult) {
    var detached: ReallyMeProtoCodecApiOperationResult.OneOf_Result? = nil
    swap(&operationResult.result, &detached)
    switch detached {
    case .pemDecode(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.der)
    case .pemEncode(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.pem)
    case .multikeyParse(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.publicKey)
    case .deterministicCborEncode(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.encoded)
    case .deterministicCborDecode(var result):
        detached = nil
        if result.hasValue {
            var value = result.value
            result.clearValue()
            clearProtoValue(&value)
        }
    case .dagCborEncode(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.encoded)
    case .dagCborDecode(var result):
        detached = nil
        if result.hasValue {
            var value = result.value
            result.clearValue()
            clearProtoValue(&value)
        }
    case .pemBundleDecode(var result):
        detached = nil
        while var block = result.blocks.popLast() {
            ReallyMeCodecMemory.clearDataField(&block, \.der)
        }
    case .multicodecStripPrefix(var result),
        .dagCborMultihash(var result),
        .dagCborSha256ContentHash(var result),
        .generalCborEncode(var result),
        .base64Decode(var result),
        .base64DecodeWithLimits(var result),
        .base64URLDecode(var result),
        .base64URLDecodeBytes(var result),
        .lowerHexDecode(var result),
        .base58BtcDecode(var result),
        .multibaseDecode(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.value)
    case .derDecodeUnsignedIntegerPair(var result):
        detached = nil
        ReallyMeCodecMemory.clearDataField(&result, \.first)
        ReallyMeCodecMemory.clearDataField(&result, \.second)
    case .derDecode(var result):
        detached = nil
        clearProtoDerValue(&result)
    case .derRead(var result):
        detached = nil
        if result.hasValue {
            var value = result.value
            result.clearValue()
            clearProtoDerValue(&value)
        }
    case .generalCborInspect(var result):
        detached = nil
        if case .bytesValue(var bytesResult)? = result.value {
            result.value = nil
            ReallyMeCodecMemory.clearDataField(&bytesResult, \.value)
        }
    default:
        break
    }
}

private func clearProtoDerValue(_ value: inout ReallyMeProtoCodecDerValue) {
    ReallyMeCodecMemory.clearDataField(&value, \.bytesValue)
    while var child = value.children.popLast() {
        clearProtoDerValue(&child)
    }
}
