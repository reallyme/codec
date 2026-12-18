// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#![allow(unsafe_code)]

use crate::pointer::{validate_output_len_pair, write_len, write_slice};
use crate::status::{
    CodecStatus, CODEC_BUFFER_TOO_SMALL, CODEC_INTERNAL_ERROR, CODEC_INVALID_ARGUMENT, CODEC_OK,
};
use zeroize::{Zeroize, Zeroizing};

mod limits;
use limits::{MAX_CODEC_FFI_INPUT_BYTES, MAX_CODEC_FFI_OUTPUT_BYTES};
mod operation;
include!("generated/api.rs");

type CodecOutput = Zeroizing<Vec<u8>>;

fn write_output(
    output_ptr: *mut u8,
    output_len: usize,
    len_out: *mut usize,
    mut bytes: CodecOutput,
) -> CodecStatus {
    if bytes.len() > MAX_CODEC_FFI_OUTPUT_BYTES {
        bytes.zeroize();
        return CODEC_INTERNAL_ERROR;
    }
    let status = validate_output_len_pair(output_ptr, output_len, len_out);
    if status != CODEC_OK {
        return status;
    }
    let produced_len = bytes.len();
    // SAFETY: `validate_output_len_pair` rejected null, misaligned, and
    // overlapping produced-length storage before this write.
    let len_status = unsafe { write_len(len_out, produced_len) };
    if len_status != CODEC_OK {
        return len_status;
    }
    if output_len < produced_len {
        bytes.zeroize();
        return CODEC_BUFFER_TOO_SMALL;
    }
    // SAFETY: `validate_output_len_pair` checked the output byte range and its
    // disjointness from `len_out`; `bytes` is an immutable Rust slice and the
    // subsequent copy writes only `bytes.len()` initialized bytes.
    let Ok(output) = (unsafe { write_slice(output_ptr, output_len) }) else {
        return CODEC_INVALID_ARGUMENT;
    };
    output[..produced_len].copy_from_slice(&bytes);
    bytes.zeroize();
    CODEC_OK
}

fn initialize_output_length(
    output_ptr: *mut u8,
    output_len: usize,
    len_out: *mut usize,
) -> CodecStatus {
    let status = validate_output_len_pair(output_ptr, output_len, len_out);
    if status != CODEC_OK {
        return status;
    }
    // SAFETY: The shared pair validator rejected a null, misaligned, or
    // overlapping produced-length pointer before this initialization.
    unsafe { write_len(len_out, 0) }
}

#[cfg(test)]
mod tests;
