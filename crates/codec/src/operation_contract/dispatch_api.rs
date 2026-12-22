// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{execute_der, execute_general_cbor, execute_json, execute_scalars, execute_tlv};
use codec_proto::generated::proto::reallyme::codec::v1 as proto;
use codec_proto::{codec_api_error, CodecWireError};
use proto::codec_api_operation_request::Operation;
use proto::codec_api_operation_result::Result as ApiResult;
use proto::CodecApiOperationRequest as ApiRequest;
use proto::CodecApiOperationResponse as ApiResponse;
use proto::CodecApiOperationResult;

fn require_operation(request: &mut ApiRequest) -> Result<Operation, CodecWireError> {
    request.operation.take().ok_or_else(|| {
        super::wire_error(
            codec_proto::CodecWireErrorBranch::Boundary,
            proto::CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MISSING_OPERATION,
        )
    })
}

pub(super) fn execute_api_request(
    mut request: ApiRequest,
) -> Result<CodecApiOperationResult, CodecWireError> {
    let mut operation = require_operation(&mut request)?;
    let result = match &mut operation {
        Operation::MulticodecPrefixForName(request) => ApiResult::MulticodecPrefixForName(
            Box::new(super::process_multicodec_prefix_for_name(&request.name)?),
        ),
        Operation::MulticodecLookupPrefix(request) => ApiResult::MulticodecLookupPrefix(Box::new(
            super::process_multicodec_lookup_prefix(&request.value)?,
        )),
        Operation::MulticodecTable(_) => {
            ApiResult::MulticodecTable(Box::new(super::process_multicodec_table()?))
        }
        Operation::MultikeyParse(request) => {
            ApiResult::MultikeyParse(Box::new(super::process_multikey_parse(&request.multikey)?))
        }
        Operation::DagCborVerifyCid(request) => ApiResult::DagCborVerifyCid(Box::new(
            super::process_dag_cbor_verify_cid(&request.cid, &request.payload)?,
        )),
        Operation::DagCborEncode(request) => ApiResult::DagCborEncode(Box::new(
            super::process_dag_cbor_encode(&mut request.value)?,
        )),
        Operation::DagCborDecode(request) => {
            ApiResult::DagCborDecode(Box::new(super::process_dag_cbor_decode(&request.encoded)?))
        }
        Operation::PemBundleDecode(request) => {
            let defaults = proto::CodecPemBundleDecodeOptions::default();
            let options = request.options.as_option().unwrap_or(&defaults);
            let decoded =
                codec_pem::decode_pem_bundle(request.pem.as_ref(), options).map_err(|error| {
                    super::pem_boundary_error(super::PemOperationError::from(error))
                })?;
            ApiResult::PemBundleDecode(Box::new(decoded))
        }
        Operation::PemDecode(request) => ApiResult::PemDecode(Box::new(super::process_pem_decode(
            &request.pem,
            request.options.as_option(),
        )?)),
        Operation::PemEncode(request) => ApiResult::PemEncode(Box::new(super::process_pem_encode(
            request.label,
            &request.der,
            request.options.as_option(),
        )?)),
        Operation::DeterministicCborEncode(request) => {
            ApiResult::DeterministicCborEncode(Box::new(super::process_deterministic_cbor_encode(
                &mut request.value,
            )?))
        }
        Operation::DeterministicCborDecode(request) => ApiResult::DeterministicCborDecode(
            Box::new(super::process_deterministic_cbor_decode(&request.encoded)?),
        ),
        Operation::GeneralCborReadHeader(_)
        | Operation::GeneralCborFrameExact(_)
        | Operation::GeneralCborFramePrefix(_)
        | Operation::GeneralCborValidateExact(_)
        | Operation::GeneralCborValidatePrefix(_)
        | Operation::GeneralCborEncode(_)
        | Operation::GeneralCborInspect(_)
        | Operation::GeneralCborCursor(_)
        | Operation::GeneralCborValidateEmbedded(_)
        | Operation::GeneralCborFloatProperties(_)
        | Operation::GeneralCborFloatEquivalent(_) => {
            execute_general_cbor::execute(&mut operation)?
        }
        Operation::DerDecode(_)
        | Operation::DerRead(_)
        | Operation::DerDecodeUnsignedIntegerPair(_) => execute_der::execute(&mut operation)?,
        Operation::JsonDecode(_) => execute_json::execute(&mut operation)?,
        Operation::TlvReadHeader(_)
        | Operation::TlvFramePrefix(_)
        | Operation::TlvFrameExact(_)
        | Operation::TlvReadIdentifier(_)
        | Operation::TlvReadLength(_) => execute_tlv::execute(&mut operation)?,
        Operation::Base64Encode(_)
        | Operation::Base64Decode(_)
        | Operation::Base64DecodeWithLimits(_)
        | Operation::Base64urlEncode(_)
        | Operation::Base64urlDecode(_)
        | Operation::Base64urlDecodeBytes(_)
        | Operation::LowerHexEncode(_)
        | Operation::LowerHexDecode(_)
        | Operation::Base58btcEncode(_)
        | Operation::Base58btcDecode(_)
        | Operation::MultibaseBase58btcEncode(_)
        | Operation::MultibaseBase64urlEncode(_)
        | Operation::MultibaseBase32lowerEncode(_)
        | Operation::MultibaseDecode(_)
        | Operation::CanonicalizeJson(_)
        | Operation::DagCborComputeCid(_)
        | Operation::DagCborMultihash(_)
        | Operation::DagCborSha256ContentHash(_)
        | Operation::MulticodecStripPrefix(_)
        | Operation::IsValidCidString(_)
        | Operation::TryParseCid(_)
        | Operation::DagCborCodecCode(_)
        | Operation::MultikeyEncode(_)
        | Operation::BindingTypeMatchesCodec(_)
        | Operation::ValidateKeyBinding(_)
        | Operation::RequireSupportedMulticodec(_)
        | Operation::ProviderInfo(_) => execute_scalars::execute(&mut operation)?,
    };
    Ok(CodecApiOperationResult {
        result: Some(result),
    })
}

pub(super) fn api_response_from_result(
    result: Result<CodecApiOperationResult, CodecWireError>,
) -> ApiResponse {
    let outcome = match result {
        Ok(result) => result.into(),
        Err(error) => codec_api_error(error).into(),
    };
    ApiResponse {
        outcome: Some(outcome),
    }
}

pub(super) fn encode_api_operation_response(response: &ApiResponse) -> zeroize::Zeroizing<Vec<u8>> {
    let is_error = matches!(
        response.outcome.as_ref(),
        Some(proto::codec_api_operation_response::Outcome::Error(_))
    );
    let Ok(wire_length) = buffa::Message::try_encoded_len(response) else {
        return zeroize::Zeroizing::new(super::INTERNAL_ERROR_OPERATION_RESPONSE.to_vec());
    };
    let Ok(length) = usize::try_from(wire_length) else {
        return zeroize::Zeroizing::new(super::INTERNAL_ERROR_OPERATION_RESPONSE.to_vec());
    };
    if is_error && length > codec_proto::MAX_CODEC_PROTO_ERROR_ENVELOPE_BYTES {
        return zeroize::Zeroizing::new(super::INTERNAL_ERROR_OPERATION_RESPONSE.to_vec());
    }
    if !is_error && length > codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES {
        return super::resource_limit_operation_response();
    }
    match codec_proto::encode_protobuf(response) {
        Ok(bytes) => {
            if is_error && bytes.len() > codec_proto::MAX_CODEC_PROTO_ERROR_ENVELOPE_BYTES {
                return zeroize::Zeroizing::new(super::INTERNAL_ERROR_OPERATION_RESPONSE.to_vec());
            }
            if !is_error && bytes.len() > codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES {
                return super::resource_limit_operation_response();
            }
            bytes
        }
        Err(_) => zeroize::Zeroizing::new(super::INTERNAL_ERROR_OPERATION_RESPONSE.to_vec()),
    }
}

#[cfg(kani)]
#[path = "dispatch_proof_tests.rs"]
mod proofs;
