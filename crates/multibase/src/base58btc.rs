// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::{Base58Error, MAX_BASE58BTC_DECODED_LEN, MAX_BASE58BTC_INPUT_LEN};
use bs58::decode::Error as Bs58DecodeError;
use zeroize::Zeroizing;

impl From<Bs58DecodeError> for Base58Error {
    fn from(value: Bs58DecodeError) -> Self {
        match value {
            Bs58DecodeError::BufferTooSmall => Self::BufferTooSmall,
            Bs58DecodeError::InvalidCharacter { .. } => Self::InvalidCharacter,
            Bs58DecodeError::NonAsciiCharacter { .. } => Self::NonAsciiCharacter,
            _ => Self::DecodeFailed,
        }
    }
}

/// Encodes bytes as a base58btc string.
pub fn base58btc_encode(bytes: &[u8]) -> Result<String, Base58Error> {
    if bytes.len() > MAX_BASE58BTC_DECODED_LEN {
        return Err(Base58Error::InputTooLarge);
    }
    let mut output = Zeroizing::new(Vec::new());
    bs58::encode(bytes)
        .onto(&mut *output)
        .map_err(|_| Base58Error::BufferTooSmall)?;
    match String::from_utf8(core::mem::take(&mut *output)) {
        Ok(encoded) => Ok(encoded),
        Err(error) => {
            let _bytes = Zeroizing::new(error.into_bytes());
            Err(Base58Error::DecodeFailed)
        }
    }
}

/// Decodes a base58btc string into bytes.
///
/// Fails closed: returns an error on any invalid or non-ASCII character.
pub fn base58btc_decode(s: &str) -> Result<Vec<u8>, Base58Error> {
    if s.len() > MAX_BASE58BTC_INPUT_LEN {
        return Err(Base58Error::InputTooLarge);
    }
    // The decoded byte count cannot exceed the ASCII input length. Supplying
    // our own wiping buffer also covers a late invalid-character failure.
    let mut output = Zeroizing::new(vec![0_u8; s.len()]);
    let length = bs58::decode(s)
        .onto(output.as_mut_slice())
        .map_err(Base58Error::from)?;
    output.truncate(length);
    if length > MAX_BASE58BTC_DECODED_LEN {
        return Err(Base58Error::InputTooLarge);
    }
    Ok(core::mem::take(&mut *output))
}
