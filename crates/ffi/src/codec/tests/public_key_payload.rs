// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#![allow(clippy::unwrap_used)]
use super::super::rm_codec_process_operation;
use super::assert_generated_error;
use crate::status::{CODEC_BUFFER_TOO_SMALL, CODEC_OK};
use codec_proto::generated::proto::reallyme::codec::v1 as proto;
use codec_proto::{decode_protobuf, encode_protobuf, CodecWireErrorBranch};

fn assert_strip_status(prefix: &[u8], payload: &[u8], accepted: bool) {
    let request = proto::CodecApiOperationRequest {
        operation: Some(
            proto::codec_api_operation_request::Operation::MulticodecStripPrefix(Box::new(
                proto::CodecBytesRequest {
                    value: [prefix, payload].concat().into(),
                },
            )),
        ),
    };
    let input = encode_protobuf(&request).unwrap();
    let mut produced = 0;
    let mut short = [0xa5];
    // SAFETY: All buffers are live, disjoint, and owned by this frame. A short
    // output must not expose a partial result, even for typed failures.
    let status = unsafe {
        rm_codec_process_operation(
            input.as_ptr(),
            input.len(),
            short.as_mut_ptr(),
            short.len(),
            &mut produced,
        )
    };
    assert_eq!(status, CODEC_BUFFER_TOO_SMALL);
    assert_eq!(short, [0xa5]);
    assert!((2..=codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES).contains(&produced));
    let mut output = vec![0; produced];
    let mut copied = 0;
    // SAFETY: Separate output and aligned length storage remain writable for the full call.
    let status = unsafe {
        rm_codec_process_operation(
            input.as_ptr(),
            input.len(),
            output.as_mut_ptr(),
            output.len(),
            &mut copied,
        )
    };
    assert_eq!(status, CODEC_OK);
    assert_eq!(copied, produced);
    if accepted {
        let response = decode_protobuf::<proto::CodecApiOperationResponse>(&output).unwrap();
        assert!(matches!(response.outcome.as_ref(),
            Some(proto::codec_api_operation_response::Outcome::Result(result))
            if matches!(result.result.as_ref(),
                Some(proto::codec_api_operation_result::Result::MulticodecStripPrefix(value))
                if value.value.as_slice() == payload)));
    } else {
        assert_generated_error(
            &output,
            CodecWireErrorBranch::Multiformat,
            proto::CodecErrorReason::CODEC_ERROR_REASON_MULTIFORMAT_INVALID_MULTICODEC_PREFIX,
            proto::CodecErrorOrigin::CODEC_ERROR_ORIGIN_CALLER,
        );
    }
}

#[test]
fn operation_ffi_strip_rejects_bad_ec_tags_without_partial_output() {
    for (prefix, length) in [
        ([0x80, 0x24], 33),
        ([0x81, 0x24], 49),
        ([0x82, 0x24], 67),
        ([0xe7, 0x01], 33),
    ] {
        for tag in [0x02, 0x03, 0x04] {
            let mut payload = vec![0; length];
            payload[0] = tag;
            assert_strip_status(&prefix, &payload, tag != 0x04);
        }
    }
}

#[test]
fn operation_ffi_strip_enforces_rsa_payload_cap_without_partial_output() {
    for length in [0, 1, 4_096, 4_097, 600_000] {
        assert_strip_status(
            &[0x85, 0x24],
            &vec![0x30; length],
            (1..=4_096).contains(&length),
        );
    }
}
