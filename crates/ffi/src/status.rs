// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_proto::generated::proto::reallyme::codec::v1::CodecAbiStatus;

/// Signed 32-bit status code returned by the operation entry points
/// (`rm_codec_status_t` at the boundary); `0` is success and negatives are
/// deterministic, non-PII error classes.
pub(crate) type CodecStatus = i32;

/// Operation succeeded (`0`).
pub(crate) const CODEC_OK: CodecStatus = CodecAbiStatus::CODEC_ABI_STATUS_UNSPECIFIED as i32;
/// A pointer/length argument was invalid, null where required, or malformed (`-1`).
pub(crate) const CODEC_INVALID_ARGUMENT: CodecStatus =
    CodecAbiStatus::CODEC_ABI_STATUS_INVALID_ARGUMENT as i32;
/// The caller-provided output buffer was too small for the result (`-5`).
pub(crate) const CODEC_BUFFER_TOO_SMALL: CodecStatus =
    CodecAbiStatus::CODEC_ABI_STATUS_BUFFER_TOO_SMALL as i32;
/// An unexpected internal failure, including a caught panic (`-128`).
pub(crate) const CODEC_INTERNAL_ERROR: CodecStatus =
    CodecAbiStatus::CODEC_ABI_STATUS_INTERNAL_ERROR as i32;
