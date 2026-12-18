// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{
    rm_codec_abi_version, rm_codec_max_ffi_input_bytes, rm_codec_max_ffi_output_bytes,
    rm_codec_max_operation_response_bytes, rm_codec_package_version_major,
    rm_codec_package_version_minor, rm_codec_package_version_patch, write_output,
    CODEC_ABI_VERSION, MAX_CODEC_FFI_INPUT_BYTES, MAX_CODEC_FFI_OUTPUT_BYTES,
};
use crate::status::{CODEC_BUFFER_TOO_SMALL, CODEC_INTERNAL_ERROR};
use codec_proto::generated::proto::reallyme::codec::v1::CodecErrorReason;
use codec_proto::generated::proto::reallyme::codec::v1::{
    __buffa::oneof::codec_api_error, codec_api_operation_response, CodecApiOperationResponse,
    CodecErrorOrigin,
};
use codec_proto::{decode_protobuf, CodecWireErrorBranch};
use zeroize::Zeroizing;

mod operation;
mod public_key_payload;

fn generated_error(
    response_bytes: &[u8],
) -> Option<(CodecWireErrorBranch, CodecErrorReason, CodecErrorOrigin)> {
    let response = decode_protobuf::<CodecApiOperationResponse>(response_bytes).ok()?;
    let Some(codec_api_operation_response::Outcome::Error(error)) = response.outcome.as_ref()
    else {
        return None;
    };
    let (branch, reason) = match error.error.as_ref()? {
        codec_api_error::Error::BaseEncoding(value) => {
            (CodecWireErrorBranch::BaseEncoding, value.reason.as_known())
        }
        codec_api_error::Error::Pem(value) => (CodecWireErrorBranch::Pem, value.reason.as_known()),
        codec_api_error::Error::Multiformat(value) => {
            (CodecWireErrorBranch::Multiformat, value.reason.as_known())
        }
        codec_api_error::Error::Canonicalization(value) => (
            CodecWireErrorBranch::Canonicalization,
            value.reason.as_known(),
        ),
        codec_api_error::Error::Backend(value) => {
            (CodecWireErrorBranch::Backend, value.reason.as_known())
        }
        codec_api_error::Error::Boundary(value) => {
            (CodecWireErrorBranch::Boundary, value.reason.as_known())
        }
        _ => return None,
    };
    Some((branch, reason?, error.origin.as_known()?))
}

fn assert_generated_error(
    response_bytes: &[u8],
    expected_branch: CodecWireErrorBranch,
    expected_reason: CodecErrorReason,
    expected_origin: CodecErrorOrigin,
) {
    assert_eq!(
        generated_error(response_bytes),
        Some((expected_branch, expected_reason, expected_origin))
    );
}

#[test]
fn abi_version_export_matches_the_sdk_contract() {
    assert_eq!(rm_codec_abi_version(), CODEC_ABI_VERSION);
    assert_eq!(
        rm_codec_package_version_major().to_string(),
        env!("CARGO_PKG_VERSION_MAJOR")
    );
    assert_eq!(
        rm_codec_package_version_minor().to_string(),
        env!("CARGO_PKG_VERSION_MINOR")
    );
    assert_eq!(
        rm_codec_package_version_patch().to_string(),
        env!("CARGO_PKG_VERSION_PATCH")
    );
    assert_eq!(
        rm_codec_max_operation_response_bytes(),
        codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES
    );
    assert_eq!(rm_codec_max_ffi_input_bytes(), MAX_CODEC_FFI_INPUT_BYTES);
    assert_eq!(rm_codec_max_ffi_output_bytes(), MAX_CODEC_FFI_OUTPUT_BYTES);
}

#[test]
#[allow(clippy::unwrap_used)]
fn ffi_output_cap_accepts_exact_limit_and_rejects_one_more() {
    let mut output_placeholder = 0_u8;
    let mut produced_len = 0_usize;
    let exact = Zeroizing::new(vec![0_u8; MAX_CODEC_FFI_OUTPUT_BYTES]);
    assert_eq!(
        write_output(&mut output_placeholder, 0, &mut produced_len, exact),
        CODEC_BUFFER_TOO_SMALL
    );
    assert_eq!(produced_len, MAX_CODEC_FFI_OUTPUT_BYTES);

    let over_limit = MAX_CODEC_FFI_OUTPUT_BYTES.checked_add(1).unwrap();
    produced_len = 0;
    let oversized = Zeroizing::new(vec![0_u8; over_limit]);
    assert_eq!(
        write_output(&mut output_placeholder, 0, &mut produced_len, oversized),
        CODEC_INTERNAL_ERROR
    );
    assert_eq!(produced_len, 0);
}
