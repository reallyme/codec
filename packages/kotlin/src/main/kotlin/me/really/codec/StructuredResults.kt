// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

import me.really.codec.v1.CodecDagCborVerifyCidResult
import me.really.codec.v1.CodecMulticodecLookupResult
import me.really.codec.v1.CodecMulticodecSpec
import me.really.codec.v1.CodecMulticodecTableResult
import me.really.codec.v1.CodecMultikeyParseResult
import me.really.codec.v1.CodecPemDecodeResult

public class ReallyMePemDocument internal constructor(result: CodecPemDecodeResult) : AutoCloseable {
    public val label: ReallyMePemLabel
    private val derBytes: ByteArray
    private var closed: Boolean = false

    init {
        if (result.reallyMeHasUnknownFieldsForValidation()) {
            throw ReallyMeCodecException.ProviderFailure()
        }
        label = sdkPemLabel(result.label)
        // The generated result is cleared by the caller after projection.
        derBytes = result.der.toByteArray()
    }

    @Synchronized
    public fun der(): ByteArray {
        if (closed) {
            throw ReallyMeCodecException.InvalidInput()
        }
        return derBytes.copyOf()
    }

    @Synchronized
    override fun close() {
        derBytes.fill(0)
        closed = true
    }

    override fun toString(): String = "ReallyMePemDocument(<redacted>)"
}

internal fun sdkMulticodecLookupResult(result: CodecMulticodecLookupResult): ReallyMeMulticodecLookupResult {
    if (result.reallyMeHasUnknownFieldsForValidation() || !result.hasMetadata()) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    return ReallyMeMulticodecLookupResult(
        result.name,
        Integer.toUnsignedLong(result.prefixLength),
        sdkMulticodecMetadata(result.metadata),
    )
}

internal fun sdkMulticodecTable(result: CodecMulticodecTableResult): ReallyMeMulticodecTable {
    if (result.reallyMeHasUnknownFieldsForValidation()) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    return ReallyMeMulticodecTable(result.entriesList.map { sdkMulticodecMetadata(it) })
}

internal fun sdkParsedMultikey(result: CodecMultikeyParseResult): ReallyMeParsedMultikey {
    if (result.reallyMeHasUnknownFieldsForValidation()) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    // A parsed key has a nonzero fixed length or a variable rule. Check the
    // legacy pair before copying bytes so no contradictory state is hidden.
    if (result.variablePublicKeyLength != (result.expectedPublicKeyLength == 0) ||
        (
            !result.variablePublicKeyLength &&
                Integer.toUnsignedLong(result.expectedPublicKeyLength) != result.publicKey.size().toLong()
        )
    ) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    val publicKey = result.publicKey.toByteArray()
    return try {
        ReallyMeParsedMultikey(
            result.codecName,
            result.algorithmName,
            publicKey,
            if (result.variablePublicKeyLength || result.expectedPublicKeyLength == 0) {
                null
            } else {
                Integer.toUnsignedLong(result.expectedPublicKeyLength)
            },
        )
    } finally {
        publicKey.fill(0)
    }
}

internal fun sdkDagCborCidVerification(result: CodecDagCborVerifyCidResult): ReallyMeDagCborCidVerification {
    if (result.reallyMeHasUnknownFieldsForValidation()) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    return ReallyMeDagCborCidVerification(result.valid, result.expectedCid, result.actualCid)
}

internal fun sdkMulticodecMetadata(result: CodecMulticodecSpec): ReallyMeMulticodecMetadata {
    if (result.reallyMeHasUnknownFieldsForValidation()) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    // The legacy message also represents not-applicable as zero/false, but a
    // variable rule must never carry a nonzero fixed length.
    if (result.variableLength && result.fixedLength != 0) {
        throw ReallyMeCodecException.ProviderFailure()
    }
    return ReallyMeMulticodecMetadata(
        result.name,
        result.algorithmName,
        sdkMulticodecTag(result.tag),
        sdkKeyMaterialKind(result.keyMaterialKind),
        result.prefix.toByteArray(),
        if (result.variableLength || result.fixedLength == 0) {
            null
        } else {
            Integer.toUnsignedLong(result.fixedLength)
        },
    )
}
