// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

include!("../generated/dispatch.rs");

/// Executes a binary `CodecApiOperationRequest` and returns a binary
/// `CodecApiOperationResponse` with either a result or a typed error.
#[must_use]
pub fn process_operation_response(request_bytes: &[u8]) -> Zeroizing<Vec<u8>> {
    let request = preflight_binary_request(request_bytes)
        .and_then(|()| decode_protobuf::<CodecApiOperationRequest>(request_bytes));
    execute_and_encode(request)
}

/// Executes a generated ProtoJSON request and returns the same fully
/// discriminated binary response contract as [`process_operation_response`].
#[must_use]
pub fn process_operation_response_json(request_json: &[u8]) -> Zeroizing<Vec<u8>> {
    execute_and_encode(decode_json::<CodecApiOperationRequest>(request_json))
}

fn execute_and_encode(
    request: Result<CodecApiOperationRequest, CodecWireError>,
) -> Zeroizing<Vec<u8>> {
    let response: CodecApiOperationResponse =
        api_response_from_result(request.and_then(execute_api_request));
    encode_api_operation_response(&response)
}

/// Return the stable caller-attributed resource-limit envelope when a boundary
/// has rejected an oversized request before copying its bytes.
#[must_use]
pub fn resource_limit_operation_response() -> Zeroizing<Vec<u8>> {
    encode_api_operation_response(&api_response_from_result(Err(wire_error(
        CodecWireErrorBranch::Boundary,
        CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
    ))))
}

// The fixed response remains available if encoding a generated response ever
// exceeds Buffa's size limit. It carries BACKEND_INTERNAL with PROVIDER origin.
// Keeping this envelope independent of Buffa avoids a second encoding failure
// while preserving the discriminated operation response contract.
const INTERNAL_ERROR_OPERATION_RESPONSE: [u8; 10] =
    [0x12, 0x08, 0x2a, 0x03, 0x08, 0xf4, 0x03, 0xa0, 0x06, 0x02];
