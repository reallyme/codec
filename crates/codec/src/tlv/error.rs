// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

include!("../generated/tlv_error.rs");

pub(super) fn overflow() -> TlvError {
    TlvError::new(ErrorReason::ArithmeticOverflow)
}

pub(super) fn size(value: usize) -> Result<u64, TlvError> {
    u64::try_from(value).map_err(|_| overflow())
}
