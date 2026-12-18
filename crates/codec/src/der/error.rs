// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

include!("../generated/der_error.rs");

pub(super) fn map_backend(error: der_core::Error) -> DerError {
    use der_core::{ErrorKind, Tag};
    let reason = match error.kind() {
        ErrorKind::Incomplete { .. } => DerErrorReason::TruncatedInput,
        ErrorKind::IndefiniteLength => DerErrorReason::IndefiniteLength,
        ErrorKind::Noncanonical { .. } => DerErrorReason::NonCanonicalEncoding,
        ErrorKind::Value { tag: Tag::Integer } => DerErrorReason::InvalidInteger,
        ErrorKind::TagUnexpected { .. } => DerErrorReason::UnexpectedTag,
        ErrorKind::TagNumberInvalid | ErrorKind::TagUnknown { .. } => DerErrorReason::InvalidTag,
        ErrorKind::Length { .. } => DerErrorReason::InvalidLength,
        ErrorKind::TrailingData { .. } => DerErrorReason::TrailingData,
        ErrorKind::SetOrdering => DerErrorReason::SetOrdering,
        ErrorKind::Overflow | ErrorKind::Overlength => DerErrorReason::ArithmeticOverflow,
        _ => DerErrorReason::InvalidValue,
    };
    DerError::new(reason)
}
