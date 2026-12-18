// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

@testable import ReallyMeCodec
import XCTest

extension ReallyMeCodecTests {
    func testSdkConvenienceFailureExposesWireContextWithoutRawResponseDecoding() throws {
        let codec = try Self.configuredCodec()
        XCTAssertThrowsError(try codec.deterministicCborDecode([0x18, 0x00])) { error in
            guard let failure = error as? ReallyMeCodecError else {
                XCTFail("expected typed SDK error")
                return
            }
            XCTAssertEqual(failure.category, .nonCanonical)
            XCTAssertEqual(failure.reason, .canonicalNonMinimalCborInteger)
            XCTAssertEqual(failure.origin, .caller)
        }
    }

    func testSdkErrorMapperRetainsEveryWireErrorFamily() {
        var base = ReallyMeProtoCodecApiError()
        base.baseEncoding.reason = .baseInvalidBase64
        var pem = ReallyMeProtoCodecApiError()
        pem.pem.reason = .pemResourceLimitExceeded
        var multiformat = ReallyMeProtoCodecApiError()
        multiformat.multiformat.reason = .multiformatUnknownMulticodec
        var canonical = ReallyMeProtoCodecApiError()
        canonical.canonicalization.reason = .canonicalNonCanonicalJson
        var internalCanonical = ReallyMeProtoCodecApiError()
        internalCanonical.canonicalization.reason = .canonicalInternal
        var allocation = ReallyMeProtoCodecApiError()
        allocation.canonicalization.reason = .canonicalJsonAllocationFailure
        var overflow = ReallyMeProtoCodecApiError()
        overflow.canonicalization.reason = .canonicalJsonArithmeticOverflow
        var backend = ReallyMeProtoCodecApiError()
        backend.backend.reason = .backendInternal
        var boundary = ReallyMeProtoCodecApiError()
        boundary.boundary.reason = .boundaryMalformedJson
        let cases:
            [(
                ReallyMeProtoCodecApiError, ReallyMeProtoCodecErrorReason, ReallyMeProtoCodecSdkErrorCategory,
                ReallyMeProtoCodecErrorOrigin
            )] = [
                (base, .baseInvalidBase64, .invalidInput, .caller),
                (pem, .pemResourceLimitExceeded, .invalidInput, .caller),
                (multiformat, .multiformatUnknownMulticodec, .unsupportedCodec, .caller),
                (canonical, .canonicalNonCanonicalJson, .nonCanonical, .caller),
                (internalCanonical, .canonicalInternal, .providerFailure, .provider),
                (allocation, .canonicalJsonAllocationFailure, .providerFailure, .provider),
                (overflow, .canonicalJsonArithmeticOverflow, .providerFailure, .provider),
                (backend, .backendInternal, .providerFailure, .provider),
                (boundary, .boundaryMalformedJson, .invalidInput, .caller),
            ]
        for (var error, reason, category, origin) in cases {
            error.origin = origin
            let mapped = ReallyMeCodecRustCAbiProvider.errorForCodecError(error)
            XCTAssertEqual(mapped.category, category)
            XCTAssertEqual(mapped.reason, reason)
            XCTAssertEqual(mapped.origin, origin)
        }
    }

    func testSdkErrorMapperRejectsUntrustedContext() {
        var error = ReallyMeProtoCodecApiError()
        error.boundary.reason = .boundaryMalformedJson
        error.origin = .provider
        var unknown = ReallyMeProtoCodecApiError()
        unknown.boundary.reason = .UNRECOGNIZED(699)
        unknown.origin = .caller
        var allocation = ReallyMeProtoCodecApiError()
        allocation.canonicalization.reason = .canonicalJsonAllocationFailure
        allocation.origin = .caller
        var overflow = ReallyMeProtoCodecApiError()
        overflow.canonicalization.reason = .canonicalJsonArithmeticOverflow
        overflow.origin = .caller
        for invalid in [error, unknown, allocation, overflow, ReallyMeProtoCodecApiError()] {
            let mapped = ReallyMeCodecRustCAbiProvider.errorForCodecError(invalid)
            XCTAssertEqual(mapped, .providerFailure)
            XCTAssertNil(mapped.reason)
            XCTAssertNil(mapped.origin)
        }
    }
    func testBase64ProviderFailuresPreserveContextAndRejectForgedCallerOrigin() {
        for reason: ReallyMeProtoCodecErrorReason in [.baseAllocationFailure, .baseLengthOverflow] {
            var error = ReallyMeProtoCodecApiError()
            error.baseEncoding.reason = reason
            error.origin = .provider
            let mapped = ReallyMeCodecRustCAbiProvider.errorForCodecError(error)
            XCTAssertEqual(mapped.category, .providerFailure)
            XCTAssertEqual(mapped.reason, reason)
            XCTAssertEqual(mapped.origin, .provider)
            error.origin = .caller
            XCTAssertNil(ReallyMeCodecRustCAbiProvider.errorForCodecError(error).reason)
        }
    }

}
