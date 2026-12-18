// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

import me.really.codec.v1.CodecApiOperationResult

internal object StructuredOperations {
    fun multicodecPrefixForName(name: String): ReallyMeMulticodecMetadata =
        processOperation(multicodecPrefixForNameRequest(name)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.MULTICODEC_PREFIX_FOR_NAME) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            sdkMulticodecMetadata(result.multicodecPrefixForName)
        }

    fun multicodecLookupPrefix(bytes: ByteArray): ReallyMeMulticodecLookupResult =
        processOperation(multicodecLookupPrefixRequest(bytes)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.MULTICODEC_LOOKUP_PREFIX) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            sdkMulticodecLookupResult(result.multicodecLookupPrefix)
        }

    fun multicodecTable(): ReallyMeMulticodecTable =
        processOperation(multicodecTableRequest()) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.MULTICODEC_TABLE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            sdkMulticodecTable(result.multicodecTable)
        }

    fun multikeyParse(multikey: String): ReallyMeParsedMultikey =
        processOperation(multikeyParseRequest(multikey)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.MULTIKEY_PARSE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            sdkParsedMultikey(result.multikeyParse)
        }

    fun dagCborEncode(value: ReallyMeDeterministicCborValue): ByteArray {
        validateDeterministicCborValue(value)
        return processOperation(dagCborEncodeRequest(value)) { operationResult ->
            if (operationResult.resultCase != CodecApiOperationResult.ResultCase.DAG_CBOR_ENCODE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            val result = operationResult.dagCborEncode
            if (result.reallyMeHasUnknownFieldsForValidation()) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            result.encoded.toByteArray()
        }
    }

    fun dagCborDecode(bytes: ByteArray): ReallyMeDeterministicCborValue {
        requireBoundaryAggregate(bytes.size)
        val ownedBytes = bytes.copyOf()
        return try {
            processOperation(dagCborDecodeRequest(ownedBytes)) { operationResult ->
                if (operationResult.resultCase != CodecApiOperationResult.ResultCase.DAG_CBOR_DECODE) {
                    throw ReallyMeCodecException.ProviderFailure()
                }
                val result = operationResult.dagCborDecode
                if (result.reallyMeHasUnknownFieldsForValidation() || !result.hasValue()) {
                    throw ReallyMeCodecException.ProviderFailure()
                }
                validateProviderCborTree(result.value)
                sdkValue(result.value)
            }
        } finally {
            ownedBytes.fill(0)
        }
    }

    fun dagCborVerifyCid(cid: String, bytes: ByteArray): ReallyMeDagCborCidVerification =
        processOperation(dagCborVerifyCidRequest(cid, bytes)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.DAG_CBOR_VERIFY_CID) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            sdkDagCborCidVerification(result.dagCborVerifyCid)
        }

    fun deterministicCborEncode(value: ReallyMeDeterministicCborValue): ByteArray {
        validateDeterministicCborValue(value)
        return processOperation(deterministicCborEncodeRequest(value)) { operationResult ->
            if (operationResult.resultCase != CodecApiOperationResult.ResultCase.DETERMINISTIC_CBOR_ENCODE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            val result = operationResult.deterministicCborEncode
            if (result.reallyMeHasUnknownFieldsForValidation()) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            result.encoded.toByteArray()
        }
    }

    fun deterministicCborDecode(bytes: ByteArray): ReallyMeDeterministicCborValue {
        requireBoundaryAggregate(bytes.size)
        // ByteArray is mutable and may be shared with another thread. Validate
        // and serialize one SDK-owned snapshot, then wipe that same owner.
        val ownedBytes = bytes.copyOf()
        return try {
            processOperation(deterministicCborDecodeRequest(ownedBytes)) { operationResult ->
                if (
                    operationResult.resultCase !=
                    CodecApiOperationResult.ResultCase.DETERMINISTIC_CBOR_DECODE
                ) {
                    throw ReallyMeCodecException.ProviderFailure()
                }
                val result = operationResult.deterministicCborDecode
                if (result.reallyMeHasUnknownFieldsForValidation() || !result.hasValue()) {
                    throw ReallyMeCodecException.ProviderFailure()
                }
                validateProviderCborTree(result.value)
                sdkValue(result.value)
            }
        } finally {
            ownedBytes.fill(0)
        }
    }

    fun decodePem(
        pem: ByteArray,
        options: ReallyMePemDecodeOptions = ReallyMePemDecodeOptions(),
    ): ReallyMePemDocument =
        processOperation(pemDecodeRequest(pem, options)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.PEM_DECODE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            ReallyMePemDocument(result.pemDecode)
        }

    fun encodePem(
        label: ReallyMePemLabel,
        der: ByteArray,
        options: ReallyMePemEncodeOptions = ReallyMePemEncodeOptions(),
    ): ByteArray =
        processOperation(pemEncodeRequest(label, der, options)) { result ->
            if (result.resultCase != CodecApiOperationResult.ResultCase.PEM_ENCODE) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            val pem = result.pemEncode
            if (pem.reallyMeHasUnknownFieldsForValidation()) {
                throw ReallyMeCodecException.ProviderFailure()
            }
            pem.pem.toByteArray()
        }
}
