// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

include!("../generated/json_error.rs");

pub(super) const fn invalid_json() -> JsonError {
    JsonError::new(CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_INVALID_JSON)
}

pub(super) const fn overflow() -> JsonError {
    JsonError::new(CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_ARITHMETIC_OVERFLOW)
}
