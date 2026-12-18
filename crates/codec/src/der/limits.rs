// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DerError, DerErrorReason};

include!("../generated/der_limits.rs");

fn limit(value: Option<u64>, maximum: usize) -> Result<usize, DerError> {
    let value = match value {
        None => maximum,
        Some(value) => {
            usize::try_from(value).map_err(|_| DerError::new(DerErrorReason::InvalidLimits))?
        }
    };
    if value == 0 || value > maximum {
        return Err(DerError::new(DerErrorReason::InvalidLimits));
    }
    Ok(value)
}
