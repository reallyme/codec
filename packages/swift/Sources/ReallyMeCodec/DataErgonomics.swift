// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import Foundation

extension ReallyMeMulticodecMetadata {
    public var prefixData: Data {
        Data(prefix)
    }
}

extension ReallyMeParsedMultikey {
    public var publicKeyData: Data {
        Data(publicKey)
    }
}

extension ReallyMePemDocument {
    public var derData: Data {
        Data(der)
    }
}

extension ReallyMeCodec {
    public func base64Encode(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try base64Encode(bytes)
        }
    }

    public func base64DecodeData(_ text: String) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try base64Decode(text)
        }
    }

    public func base64urlEncode(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try base64urlEncode(bytes)
        }
    }

    public func base64urlDecodeData(_ text: String) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try base64urlDecode(text)
        }
    }

    public func bytesToLowerHex(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try bytesToLowerHex(bytes)
        }
    }

    public func lowerHexToData(_ text: String) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try lowerHexToBytes(text)
        }
    }

    public func base58btcEncode(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try base58btcEncode(bytes)
        }
    }

    public func base58btcDecodeData(_ text: String) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try base58btcDecode(text)
        }
    }

    public func multibaseBase58btcEncode(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try multibaseBase58btcEncode(bytes)
        }
    }

    public func multibaseBase64urlEncode(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try multibaseBase64urlEncode(bytes)
        }
    }

    public func multibaseDecodeData(_ text: String) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try multibaseDecode(text)
        }
    }

    public func multicodecLookupPrefix(_ data: Data) throws(ReallyMeCodecError) -> ReallyMeMulticodecLookupResult {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try multicodecLookupPrefix(bytes)
        }
    }

    public func multicodecStripPrefix(_ data: Data) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try multicodecStripPrefix(bytes)
            }
        }
    }

    public func multikeyEncode(codecName: String, publicKey: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(publicKey) { (bytes) throws(ReallyMeCodecError) in
            try multikeyEncode(codecName: codecName, publicKey: bytes)
        }
    }

    public func dagCborEncodeData(_ value: ReallyMeDeterministicCborValue) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try dagCborEncode(value)
        }
    }

    public func dagCborDecode(_ data: Data) throws(ReallyMeCodecError) -> ReallyMeDeterministicCborValue {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dagCborDecode(bytes)
        }
    }

    public func dagCborComputeCid(_ data: Data) throws(ReallyMeCodecError) -> String {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dagCborComputeCid(bytes)
        }
    }

    public func dagCborVerifyCid(
        cid: String,
        data: Data
    ) throws(ReallyMeCodecError) -> ReallyMeDagCborCidVerification {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dagCborVerifyCid(cid: cid, bytes: bytes)
        }
    }

    public func dagCborSha256ContentHashData(_ data: Data) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try dagCborSha256ContentHash(bytes)
            }
        }
    }

    public func dagCborMultihashData(_ data: Data) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try dagCborMultihash(bytes)
            }
        }
    }

    public func deterministicCborEncodeData(
        _ value: ReallyMeDeterministicCborValue
    ) throws(ReallyMeCodecError) -> Data {
        try dataResult { () throws(ReallyMeCodecError) in
            try deterministicCborEncode(value)
        }
    }

    public func deterministicCborDecode(_ data: Data) throws(ReallyMeCodecError) -> ReallyMeDeterministicCborValue {
        try withReallyMeDataBytes(data) { (bytes) throws(ReallyMeCodecError) in
            try deterministicCborDecode(bytes)
        }
    }

    public func processOperation(_ request: Data) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(request) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try processOperation(bytes)
            }
        }
    }

    public func processOperationJson(_ requestJson: Data) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(requestJson) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try processOperationJson(bytes)
            }
        }
    }

    public func decodePem(
        _ pem: Data,
        options: ReallyMePemDecodeOptions = ReallyMePemDecodeOptions()
    ) throws(ReallyMeCodecError) -> ReallyMePemDocument {
        try withReallyMeDataBytes(pem) { (bytes) throws(ReallyMeCodecError) in
            try decodePem(bytes, options: options)
        }
    }

    public func encodePemData(
        label: ReallyMePemLabel,
        der: Data,
        options: ReallyMePemEncodeOptions = ReallyMePemEncodeOptions()
    ) throws(ReallyMeCodecError) -> Data {
        try withReallyMeDataBytes(der) { (bytes) throws(ReallyMeCodecError) in
            try dataResult { () throws(ReallyMeCodecError) in
                try encodePem(label: label, der: bytes, options: options)
            }
        }
    }
}

private func withReallyMeDataBytes<T>(
    _ data: Data,
    _ body: ([UInt8]) throws(ReallyMeCodecError) -> T
) throws(ReallyMeCodecError) -> T {
    var bytes = Array(data)
    defer {
        ReallyMeCodecMemory.clearOwned(&bytes)
    }
    return try body(bytes)
}

private func dataResult(_ body: () throws(ReallyMeCodecError) -> [UInt8]) throws(ReallyMeCodecError) -> Data {
    var bytes = try body()
    defer {
        ReallyMeCodecMemory.clearOwned(&bytes)
    }
    return Data(bytes)
}
