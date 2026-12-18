// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import Foundation

#if REALLYME_CODEC_LINKED_FFI
    // Import the artifact's declarations so Clang supplies the C calling
    // convention and checks every linked function against the shipped header.
    import ReallyMeCodecFFI
#endif

private let expectedCodecAbiVersion: UInt32 = 7
private let expectedCodecPackageMajor: UInt32 = 0
private let expectedCodecPackageMinor: UInt32 = 5
private let expectedCodecPackagePatch: UInt32 = 0
// Shared transport cap includes JSON expansion and operation framing. Its value
// is derived and checked by scripts/generate_codec_limits.mjs.
private let maxProtoJsonRequestLength = 22_373_720

private typealias CodecAbiVersionFunction = @convention(c) () -> UInt32
private typealias CodecSizeLimitFunction = @convention(c) () -> UInt

private typealias CodecProcessProtoFunction =
    @convention(c) (
        UnsafePointer<UInt8>?,
        Int,
        UnsafeMutablePointer<UInt8>?,
        Int,
        UnsafeMutablePointer<Int>?
    ) -> Int32

struct ReallyMeCodecRustCAbiProvider: Sendable {
    // Keep the dlopen handle alive for as long as the dlsym function pointers
    // can be called; dropping it would let deinit dlclose the loaded image.
    private let library: ReallyMeCodecRustCAbiLibrary?
    private let processOperationFunction: CodecProcessProtoFunction
    private let processOperationJsonFunction: CodecProcessProtoFunction
    private let maxFfiInputLength: Int
    private let maxFfiOutputLength: Int
    private let maxOperationResponseLength: Int

    #if REALLYME_CODEC_LINKED_FFI
        init() throws(ReallyMeCodecError) {
            try Self.requireCompatibleAbiVersion(rm_codec_abi_version())
            try Self.requireCompatiblePackageVersion(
                major: rm_codec_package_version_major(),
                minor: rm_codec_package_version_minor(),
                patch: rm_codec_package_version_patch()
            )
            maxFfiInputLength = try Self.requireValidFfiLimit(rm_codec_max_ffi_input_bytes())
            maxFfiOutputLength = try Self.requireValidFfiLimit(rm_codec_max_ffi_output_bytes())
            maxOperationResponseLength = try Self.requireValidOperationResponseLimit(
                rm_codec_max_operation_response_bytes(),
                maxFfiOutputLength: maxFfiOutputLength
            )
            library = nil
            processOperationFunction = rm_codec_process_operation
            processOperationJsonFunction = rm_codec_process_operation_json
        }
    #endif

    init(library: ReallyMeCodecRustCAbiLibrary) throws(ReallyMeCodecError) {
        self.library = library
        let abiVersionFunction = try library.loadFunction(
            "rm_codec_abi_version",
            as: CodecAbiVersionFunction.self
        )
        let abiVersion = withExtendedLifetime(library) { abiVersionFunction() }
        try Self.requireCompatibleAbiVersion(abiVersion)
        let packageMajorFunction = try library.loadFunction(
            "rm_codec_package_version_major",
            as: CodecAbiVersionFunction.self
        )
        let packageMinorFunction = try library.loadFunction(
            "rm_codec_package_version_minor",
            as: CodecAbiVersionFunction.self
        )
        let packagePatchFunction = try library.loadFunction(
            "rm_codec_package_version_patch",
            as: CodecAbiVersionFunction.self
        )
        let (major, minor, patch) = withExtendedLifetime(library) {
            (packageMajorFunction(), packageMinorFunction(), packagePatchFunction())
        }
        try Self.requireCompatiblePackageVersion(
            major: major,
            minor: minor,
            patch: patch
        )
        let inputLimitFunction = try library.loadFunction(
            "rm_codec_max_ffi_input_bytes",
            as: CodecSizeLimitFunction.self
        )
        let outputLimitFunction = try library.loadFunction(
            "rm_codec_max_ffi_output_bytes",
            as: CodecSizeLimitFunction.self
        )
        let (rawInputLimit, rawOutputLimit) = withExtendedLifetime(library) {
            (inputLimitFunction(), outputLimitFunction())
        }
        maxFfiInputLength = try Self.requireValidFfiLimit(rawInputLimit)
        maxFfiOutputLength = try Self.requireValidFfiLimit(rawOutputLimit)
        let operationResponseLimitFunction = try library.loadFunction(
            "rm_codec_max_operation_response_bytes",
            as: CodecSizeLimitFunction.self
        )
        let rawOperationResponseLimit = withExtendedLifetime(library) {
            operationResponseLimitFunction()
        }
        maxOperationResponseLength = try Self.requireValidOperationResponseLimit(
            rawOperationResponseLimit,
            maxFfiOutputLength: maxFfiOutputLength
        )
        processOperationFunction = try library.loadFunction(
            "rm_codec_process_operation",
            as: CodecProcessProtoFunction.self
        )
        processOperationJsonFunction = try library.loadFunction(
            "rm_codec_process_operation_json",
            as: CodecProcessProtoFunction.self
        )
    }

    static func requireCompatibleAbiVersion(_ actualVersion: UInt32) throws(ReallyMeCodecError) {
        guard actualVersion == expectedCodecAbiVersion else {
            throw ReallyMeCodecError.providerFailure
        }
    }

    static func requireCompatiblePackageVersion(major: UInt32, minor: UInt32, patch: UInt32) throws(ReallyMeCodecError)
    {
        guard major == expectedCodecPackageMajor,
            minor == expectedCodecPackageMinor,
            patch == expectedCodecPackagePatch
        else {
            throw ReallyMeCodecError.providerFailure
        }
    }

    // Clang imports size_t as Int; the dynamically loaded C function exposes
    // its unsigned machine word. Validate both before any allocation.
    static func requireValidFfiLimit<Limit: BinaryInteger>(_ limit: Limit) throws(ReallyMeCodecError) -> Int {
        guard let converted = Int(exactly: limit), converted > 0 else {
            throw ReallyMeCodecError.providerFailure
        }
        return converted
    }

    static func requireValidOperationResponseLimit<Limit: BinaryInteger>(
        _ limit: Limit,
        maxFfiOutputLength: Int
    ) throws(ReallyMeCodecError) -> Int {
        guard let converted = Int(exactly: limit),
            converted > 0,
            converted <= maxFfiOutputLength
        else {
            throw ReallyMeCodecError.providerFailure
        }
        return converted
    }

    var ffiInputLimit: Int {
        maxFfiInputLength
    }

    func processOperation(request: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try processOperationResponse(
            request: request,
            maxRequestLength: maxOperationResponseLength,
            function: processOperationFunction
        )
    }

    func processOperationJson(request: [UInt8]) throws(ReallyMeCodecError) -> [UInt8] {
        try processOperationResponse(
            request: request,
            maxRequestLength: maxProtoJsonRequestLength,
            function: processOperationJsonFunction
        )
    }

    private func processOperationResponse(
        request: [UInt8],
        maxRequestLength: Int,
        function: CodecProcessProtoFunction
    ) throws(ReallyMeCodecError) -> [UInt8] {
        if request.count > maxRequestLength {
            var boundary = ReallyMeProtoCodecBoundaryError()
            boundary.reason = .boundaryResourceLimitExceeded
            var error = ReallyMeProtoCodecApiError()
            error.boundary = boundary
            error.origin = .caller
            var response = ReallyMeProtoCodecApiOperationResponse()
            response.error = error
            do {
                return Array(try response.serializedData())
            } catch {
                throw .providerFailure
            }
        }
        let (doubledRequest, overflow) = request.count.multipliedReportingOverflow(by: 2)
        let initialTarget = overflow ? maxOperationResponseLength : max(4_096, doubledRequest)
        let initialCapacity = min(initialTarget, maxOperationResponseLength)
        var initialOutput = [UInt8](repeating: 0, count: initialCapacity)
        var producedLength = 0
        let firstStatus = withExtendedLifetime(library) {
            request.withUnsafeBufferPointer { requestBuffer in
                initialOutput.withUnsafeMutableBufferPointer { outputBuffer in
                    function(
                        requestBuffer.baseAddress,
                        request.count,
                        outputBuffer.baseAddress,
                        initialCapacity,
                        &producedLength
                    )
                }
            }
        }
        if firstStatus == ReallyMeCodecRustCAbiStatus.ok {
            guard producedLength > 0, producedLength <= initialCapacity else {
                ReallyMeCodecMemory.clearOwned(&initialOutput)
                throw ReallyMeCodecError.providerFailure
            }
            if producedLength == initialOutput.count {
                return initialOutput
            }
            let exactOutput = Array(initialOutput[..<producedLength])
            ReallyMeCodecMemory.clearOwned(&initialOutput)
            return exactOutput
        }
        ReallyMeCodecMemory.clearOwned(&initialOutput)
        guard firstStatus == ReallyMeCodecRustCAbiStatus.bufferTooSmall else {
            try ReallyMeCodecRustCAbiStatus.throwIfError(firstStatus)
            throw ReallyMeCodecError.providerFailure
        }
        guard producedLength > 0, producedLength <= maxOperationResponseLength else {
            throw ReallyMeCodecError.providerFailure
        }

        var output = [UInt8](repeating: 0, count: producedLength)
        let outputCapacity = output.count
        producedLength = 0
        let status = withExtendedLifetime(library) {
            request.withUnsafeBufferPointer { requestBuffer in
                output.withUnsafeMutableBufferPointer { outputBuffer in
                    function(
                        requestBuffer.baseAddress,
                        request.count,
                        outputBuffer.baseAddress,
                        outputCapacity,
                        &producedLength
                    )
                }
            }
        }
        do {
            try ReallyMeCodecRustCAbiStatus.throwIfError(status)
        } catch {
            ReallyMeCodecMemory.clearOwned(&output)
            throw error
        }
        guard producedLength == output.count else {
            ReallyMeCodecMemory.clearOwned(&output)
            throw ReallyMeCodecError.providerFailure
        }
        return output
    }
}
