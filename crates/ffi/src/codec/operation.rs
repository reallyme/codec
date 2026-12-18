// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::pointer::{read_slice, validate_input_scalar_output};
use crate::status::{CodecStatus, CODEC_INVALID_ARGUMENT, CODEC_OK};
use codec_runtime::operation_contract::resource_limit_operation_response;

use super::{initialize_output_length, write_output};

pub(super) fn process_operation_boundary(
    request_ptr: *const u8,
    request_len: usize,
    output_ptr: *mut u8,
    output_len: usize,
    len_out: *mut usize,
    max_request_len: usize,
    process_request: fn(&[u8]) -> zeroize::Zeroizing<Vec<u8>>,
) -> CodecStatus {
    if let Err(status) = validate_input_scalar_output(request_ptr, request_len, len_out) {
        return status;
    }
    let output_status = initialize_output_length(output_ptr, output_len, len_out);
    if output_status != CODEC_OK {
        return output_status;
    }
    // Initialize valid failure output before rejecting the pointer. A null
    // request must still fail before the resource-limit response path.
    if request_ptr.is_null() && request_len != 0 {
        return CODEC_INVALID_ARGUMENT;
    }
    if request_len > max_request_len {
        return write_output(
            output_ptr,
            output_len,
            len_out,
            resource_limit_operation_response(),
        );
    }
    // SAFETY: The request follows the caller-owned pointer/length operation
    // contract documented by the exported operation functions.
    let request = match unsafe { read_slice(request_ptr, request_len) } {
        Ok(value) => value,
        Err(status) => return status,
    };
    write_output(output_ptr, output_len, len_out, process_request(request))
}
