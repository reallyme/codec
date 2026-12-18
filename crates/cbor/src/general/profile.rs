// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::error::{error, CborError, ErrorReason};

include!("../generated/general_profile.rs");

impl Profile {
    pub(super) fn ensure_supported(self) -> Result<(), CborError> {
        let Self {
            serialization,
            lengths,
            floats,
            ordering,
            ..
        } = self;
        ensure_lengths_supported(lengths)?;
        if !matches!(
            serialization,
            Serialization::Received | Serialization::Preferred
        ) || !matches!(
            floats,
            FloatPolicy::All | FloatPolicy::FiniteOnly | FloatPolicy::Reject
        ) || !matches!(
            ordering,
            MapOrdering::Received | MapOrdering::LengthFirst | MapOrdering::Bytewise
        ) {
            return Err(error(ErrorReason::UnsupportedPolicy));
        }
        if serialization == Serialization::Preferred && lengths != LengthPolicy::DefiniteOnly {
            return Err(error(ErrorReason::UnsupportedPolicy));
        }
        Ok(())
    }

    pub(super) const fn has_encoded_scalar_keys(self) -> bool {
        self.map_key_equality.is_some()
    }

    pub(super) const fn requires_binary16_nan(self) -> bool {
        self.nan_policy.is_some()
    }
}

pub(super) fn ensure_lengths_supported(value: LengthPolicy) -> Result<(), CborError> {
    match value {
        LengthPolicy::DefiniteOnly | LengthPolicy::AllowIndefinite => Ok(()),
        _ => Err(error(ErrorReason::UnsupportedPolicy)),
    }
}
