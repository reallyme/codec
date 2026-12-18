// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DeterministicCborError, DeterministicCborProfileError};

impl From<DeterministicCborProfileError> for DeterministicCborError {
    fn from(error: DeterministicCborProfileError) -> Self {
        match error {
            DeterministicCborProfileError::NegativeIntegerMustBeNegative => {
                Self::NegativeIntegerMustBeNegative
            }
        }
    }
}
