// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use data_encoding::Encoding;
use data_encoding_macro::new_encoding;
use zeroize::Zeroizing;

use crate::MultibaseError;

// The alphabet is case-sensitive. The backend also rejects non-zero unused
// bits, so every admissible byte string has exactly one spelling.
const LOWER: Encoding = new_encoding! {
    symbols: "abcdefghijklmnopqrstuvwxyz234567",
};

/// Render a multibase string with the lowercase, unpadded RFC 4648 alphabet.
///
/// This primitive formats caller-owned bytes. The operation boundary limits
/// untrusted input so its result fits the multibase decoder's text budget.
pub fn bytes_to_multibase_base32lower(bytes: &[u8]) -> String {
    format!("b{}", LOWER.encode_display(bytes))
}

pub(super) fn decode(data: &str) -> Result<Vec<u8>, MultibaseError> {
    let len = LOWER
        .decode_len(data.len())
        .map_err(|_| MultibaseError::Base32Lower)?;
    let mut bytes = Zeroizing::new(Vec::new());
    bytes
        .try_reserve_exact(len)
        .map_err(|_| MultibaseError::LengthOverflow)?;
    bytes.extend(core::iter::repeat_n(0_u8, len));
    let written = LOWER
        .decode_mut(data.as_bytes(), bytes.as_mut_slice())
        .map_err(|_| MultibaseError::Base32Lower)?;
    if written != len {
        return Err(MultibaseError::Base32Lower);
    }
    Ok(core::mem::take(&mut *bytes))
}
