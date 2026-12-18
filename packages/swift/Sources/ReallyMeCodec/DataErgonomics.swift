// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import Foundation

func withReallyMeDataBytes<T>(
    _ data: Data,
    _ body: ([UInt8]) throws(ReallyMeCodecError) -> T
) throws(ReallyMeCodecError) -> T {
    var bytes = Array(data)
    defer {
        ReallyMeCodecMemory.clearOwned(&bytes)
    }
    return try body(bytes)
}

func dataResult(_ body: () throws(ReallyMeCodecError) -> [UInt8]) throws(ReallyMeCodecError) -> Data {
    var bytes = try body()
    defer {
        ReallyMeCodecMemory.clearOwned(&bytes)
    }
    return Data(bytes)
}
