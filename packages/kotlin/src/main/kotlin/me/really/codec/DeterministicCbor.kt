// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

internal fun checkedUnsigned(value: Long): ULong {
    if (value < 0) throw ReallyMeCodecException.InvalidInput()
    return value.toULong()
}

// Java callers can provide the full unsigned range without signed truncation.
internal fun checkedUnsigned(value: String): ULong {
    if (value.isEmpty() || value.length > 20 || value.any { it !in '0'..'9' }) {
        throw ReallyMeCodecException.InvalidInput()
    }
    val parsed = value.toULongOrNull() ?: throw ReallyMeCodecException.InvalidInput()
    if (parsed.toString() != value) throw ReallyMeCodecException.InvalidInput()
    return parsed
}
