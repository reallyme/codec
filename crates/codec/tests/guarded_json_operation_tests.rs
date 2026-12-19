// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Guarded document decoding through the generated operation contract.

#![cfg(feature = "operation-contract")]
#![allow(clippy::unwrap_used)]

use buffa::{Message, MessageField};
use codec_proto::generated::proto::reallyme::codec::v1 as p;
use reallyme_codec::{json, operation_contract};

#[test]
#[allow(
    clippy::panic,
    reason = "test assertions on generated operation variants"
)]
fn generated_operation_and_native_adapter_share_bytes_and_reasons() {
    let input = br#"{"name":"hello\u0021","nested":[null,true,18446744073709551615]}"#;
    let expected = json::decode(input, None).unwrap();
    let mut request = p::CodecApiOperationRequest::default();
    request.operation = Some(p::codec_api_operation_request::Operation::JsonDecode(
        Box::new(p::CodecJsonDecodeRequest {
            encoded: input.to_vec().into(),
            limits: MessageField::default(),
        }),
    ));
    let encoded = zeroize::Zeroizing::new(request.encode_to_vec());
    let result = operation_contract::process_operation_response(&encoded);
    let response = p::CodecApiOperationResponse::decode_from_slice(&result).unwrap();
    let Some(p::codec_api_operation_response::Outcome::Result(result)) = response.outcome.as_ref()
    else {
        panic!("expected operation success")
    };
    let Some(p::codec_api_operation_result::Result::JsonDecode(decoded)) = result.result.as_ref()
    else {
        panic!("expected guarded JSON result")
    };
    assert_eq!(decoded.as_ref(), &expected);
}

#[test]
#[allow(
    clippy::panic,
    reason = "test assertions on generated operation variants"
)]
fn generated_json_failure_has_the_canonical_caller_reason() {
    let mut request = p::CodecApiOperationRequest::default();
    request.operation = Some(p::codec_api_operation_request::Operation::JsonDecode(
        Box::new(p::CodecJsonDecodeRequest {
            encoded: br#"{"x":1,"\u0078":2}"#.to_vec().into(),
            limits: MessageField::default(),
        }),
    ));
    let encoded = zeroize::Zeroizing::new(request.encode_to_vec());
    let result = operation_contract::process_operation_response(&encoded);
    let response = p::CodecApiOperationResponse::decode_from_slice(&result).unwrap();
    let Some(p::codec_api_operation_response::Outcome::Error(error)) = response.outcome.as_ref()
    else {
        panic!("expected operation failure")
    };
    assert_eq!(
        error.origin.as_known(),
        Some(p::CodecErrorOrigin::CODEC_ERROR_ORIGIN_CALLER)
    );
    let Some(p::codec_api_error::Error::Canonicalization(error)) = error.error.as_ref() else {
        panic!("expected canonical JSON reason")
    };
    assert_eq!(
        error.reason.as_known(),
        Some(p::CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_DUPLICATE_PROPERTY)
    );
}

#[test]
fn maximum_json_depth_fits_the_existing_codec_wire_reader() {
    // JSON maps expand to the same three wire layers per level as CBOR maps.
    // Keep the new maximum inside the existing transport's depth allowance.
    for depth in [32, 64] {
        let mut input = "null".to_owned();
        for _ in 0..depth {
            input = format!(r#"{{"a":{input}}}"#);
        }
        let limits = p::CodecJsonLimits {
            nesting_depth: Some(64),
            ..Default::default()
        };
        let mut request = p::CodecApiOperationRequest::default();
        request.operation = Some(p::codec_api_operation_request::Operation::JsonDecode(
            Box::new(p::CodecJsonDecodeRequest {
                encoded: input.into_bytes().into(),
                limits: MessageField::some(limits),
            }),
        ));
        let encoded = zeroize::Zeroizing::new(request.encode_to_vec());
        let result = operation_contract::process_operation_response(&encoded);
        let response =
            codec_proto::decode_protobuf::<p::CodecApiOperationResponse>(&result).unwrap();
        assert!(matches!(
            response.outcome.as_ref(),
            Some(p::codec_api_operation_response::Outcome::Result(_))
        ));
    }
}

#[test]
fn generated_json_provider_failures_keep_their_origin() {
    for reason in [
        p::CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_ALLOCATION_FAILURE,
        p::CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_ARITHMETIC_OVERFLOW,
    ] {
        let error = codec_proto::CodecWireError::try_new(
            codec_proto::CodecWireErrorBranch::Canonicalization,
            reason,
        )
        .unwrap();
        assert_eq!(error.origin(), codec_proto::CodecWireErrorOrigin::Provider);
    }
}

#[test]
#[allow(
    clippy::panic,
    reason = "test assertions on generated operation error envelope"
)]
fn wire_json_decode_never_emits_an_undecodable_oversized_response() {
    let mut json = String::with_capacity(2_200_000);
    json.push('[');
    for arr in 0..10 {
        if arr > 0 {
            json.push(',');
        }
        json.push('[');
        for item in 0..60_000 {
            if item > 0 {
                json.push(',');
            }
            json.push('0');
        }
        json.push(']');
    }
    json.push(']');
    let limits = p::CodecJsonLimits {
        input_bytes: Some(16 * 1024 * 1024),
        container_entries: Some(65_536),
        nodes: Some(1_048_576),
        work_bytes: Some(1024 * 1024 * 1024),
        ..Default::default()
    };
    let request = p::CodecApiOperationRequest {
        operation: Some(p::codec_api_operation_request::Operation::JsonDecode(
            Box::new(p::CodecJsonDecodeRequest {
                encoded: json.into_bytes().into(),
                limits: MessageField::some(limits),
            }),
        )),
    };
    let encoded = codec_proto::encode_protobuf(&request).unwrap();
    let result = operation_contract::process_operation_response(&encoded);
    assert!(result.len() <= codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES);
    let response = codec_proto::decode_protobuf::<p::CodecApiOperationResponse>(&result).unwrap();
    let Some(p::codec_api_operation_response::Outcome::Error(error)) = response.outcome.as_ref()
    else {
        panic!("expected boundary resource limit error envelope")
    };
    let Some(p::codec_api_error::Error::Boundary(boundary)) = error.error.as_ref() else {
        panic!("expected boundary error branch")
    };
    assert_eq!(
        boundary.reason.as_known(),
        Some(p::CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED)
    );
}

#[test]
#[allow(
    clippy::panic,
    reason = "test assertions on generated operation variants"
)]
fn large_legal_json_and_pem_bundle_roundtrip_through_operation_contract() {
    // 512 KiB legal JSON string payload round-trips cleanly within the response cap.
    let large_payload = "x".repeat(512 * 1024);
    let json_input = format!(r#"{{"payload":"{large_payload}","count":42}}"#);
    let json_request = p::CodecApiOperationRequest {
        operation: Some(p::codec_api_operation_request::Operation::JsonDecode(
            Box::new(p::CodecJsonDecodeRequest {
                encoded: json_input.into_bytes().into(),
                limits: MessageField::some(p::CodecJsonLimits {
                    string_bytes: Some(1024 * 1024),
                    total_string_bytes: Some(1024 * 1024),
                    ..Default::default()
                }),
            }),
        )),
    };
    let json_wire = codec_proto::encode_protobuf(&json_request).unwrap();
    let json_resp_wire = operation_contract::process_operation_response(&json_wire);
    assert!(json_resp_wire.len() <= codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES);
    let json_resp =
        codec_proto::decode_protobuf::<p::CodecApiOperationResponse>(&json_resp_wire).unwrap();
    let Some(p::codec_api_operation_response::Outcome::Result(res)) = json_resp.outcome.as_ref()
    else {
        panic!("expected legal JSON decode result")
    };
    let Some(p::codec_api_operation_result::Result::JsonDecode(doc)) = res.result.as_ref() else {
        panic!("expected JsonDecode result branch")
    };
    let Some(p::codec_json_value::Kind::ObjectValue(obj)) =
        doc.value.as_option().and_then(|v| v.kind.as_ref())
    else {
        panic!("expected JSON object root")
    };
    assert_eq!(obj.members.len(), 2);

    // Maximum-default 1 MiB DER PEM bundle round-trips cleanly within the response cap.
    let der = vec![0x30_u8; 1024 * 1024];
    let pem_text = reallyme_codec::pem::encode_pem(
        reallyme_codec::pem::PemLabel::PublicKey,
        &der,
        reallyme_codec::pem::PemEncodeOptions::default(),
    )
    .unwrap();
    let pem_request = p::CodecApiOperationRequest {
        operation: Some(p::codec_api_operation_request::Operation::PemBundleDecode(
            Box::new(p::CodecPemBundleDecodeRequest {
                pem: pem_text.as_bytes().to_vec().into(),
                options: MessageField::some(p::CodecPemBundleDecodeOptions {
                    max_input_len: 2 * 1024 * 1024,
                    max_der_len: 1024 * 1024,
                    ..Default::default()
                }),
            }),
        )),
    };
    let pem_wire = codec_proto::encode_protobuf(&pem_request).unwrap();
    let pem_resp_wire = operation_contract::process_operation_response(&pem_wire);
    assert!(pem_resp_wire.len() <= codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES);
    let pem_resp =
        codec_proto::decode_protobuf::<p::CodecApiOperationResponse>(&pem_resp_wire).unwrap();
    let Some(p::codec_api_operation_response::Outcome::Result(res)) = pem_resp.outcome.as_ref()
    else {
        panic!("expected legal PEM bundle decode result")
    };
    let Some(p::codec_api_operation_result::Result::PemBundleDecode(bundle)) = res.result.as_ref()
    else {
        panic!("expected PemBundleDecode result branch")
    };
    assert_eq!(bundle.blocks.len(), 1);
    assert_eq!(bundle.blocks[0].der.as_slice(), der.as_slice());
}
