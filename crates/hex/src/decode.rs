// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::HexError;
use zeroize::Zeroizing;

/// Decode canonical lowercase hexadecimal bytes.
pub fn lower_hex_to_bytes(input: &str) -> Result<Vec<u8>, HexError> {
    let (pairs, remainder) = input.as_bytes().as_chunks::<2>();
    if !remainder.is_empty() {
        return Err(HexError::OddLength);
    }

    let mut output = Zeroizing::new(Vec::with_capacity(pairs.len()));
    for [high_byte, low_byte] in pairs {
        let high = lower_hex_value(*high_byte)?;
        let low = lower_hex_value(*low_byte)?;
        output.push((high << 4) | low);
    }

    Ok(core::mem::take(&mut *output))
}

const HEX_UPPERCASE: u8 = 0xfe;
const HEX_INVALID: u8 = 0xff;

const LOWER_HEX_DECODE: [u8; 256] = {
    let mut table = [HEX_INVALID; 256];
    let mut b = b'0';
    while b <= b'9' {
        table[b as usize] = b - b'0';
        b += 1;
    }
    let mut b = b'a';
    while b <= b'f' {
        table[b as usize] = b - b'a' + 10;
        b += 1;
    }
    let mut b = b'A';
    while b <= b'F' {
        table[b as usize] = HEX_UPPERCASE;
        b += 1;
    }
    table
};

fn lower_hex_value(byte: u8) -> Result<u8, HexError> {
    match LOWER_HEX_DECODE[usize::from(byte)] {
        HEX_UPPERCASE => Err(HexError::Uppercase),
        HEX_INVALID => Err(HexError::InvalidCharacter),
        nibble => Ok(nibble),
    }
}

#[cfg(kani)]
#[path = "decode_proof_tests.rs"]
mod proofs;
