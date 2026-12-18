// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

enum ReallyMeCodecRustCAbiStatus {
    static let ok: Int32 = Int32(ReallyMeProtoCodecAbiStatus.unspecified.rawValue)
    static let invalidArgument: Int32 = Int32(ReallyMeProtoCodecAbiStatus.invalidArgument.rawValue)
    static let bufferTooSmall: Int32 = Int32(ReallyMeProtoCodecAbiStatus.bufferTooSmall.rawValue)
    static let internalError: Int32 = Int32(ReallyMeProtoCodecAbiStatus.internalError.rawValue)

    static func throwIfError(_ status: Int32) throws(ReallyMeCodecError) {
        switch status {
        case ok:
            return
        case invalidArgument:
            throw ReallyMeCodecError.invalidInput
        case bufferTooSmall, internalError:
            throw ReallyMeCodecError.providerFailure
        default:
            throw ReallyMeCodecError.providerFailure
        }
    }
}
