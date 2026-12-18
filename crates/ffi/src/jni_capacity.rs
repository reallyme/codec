// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::status::{CodecStatus, CODEC_BUFFER_TOO_SMALL, CODEC_OK};
use codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES;

#[derive(Debug, Eq, PartialEq)]
pub(crate) enum CopyFailure {
    Status(CodecStatus),
    LengthMismatch,
}

pub(crate) fn probed_output_capacity(status: CodecStatus, produced_len: usize) -> Option<usize> {
    (status == CODEC_BUFFER_TOO_SMALL
        && (1..=MAX_CODEC_PROTO_MESSAGE_BYTES).contains(&produced_len))
    .then_some(produced_len)
}

pub(crate) fn validate_output_copy(
    status: CodecStatus,
    copied_len: usize,
    capacity: usize,
) -> Result<(), CopyFailure> {
    if status != CODEC_OK {
        return Err(CopyFailure::Status(status));
    }
    if copied_len != capacity {
        return Err(CopyFailure::LengthMismatch);
    }
    Ok(())
}

#[cfg(kani)]
#[path = "jni_capacity_proof_tests.rs"]
mod proofs;
