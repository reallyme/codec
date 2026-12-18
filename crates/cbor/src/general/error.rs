// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

include!("../generated/general_error.rs");

pub(super) const fn error(reason: ErrorReason) -> CborError {
    CborError::new(reason)
}
