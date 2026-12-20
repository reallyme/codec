// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::{
    DeterministicCborError, DeterministicCborInteger, DeterministicCborMapEntry,
    DeterministicCborMapKey,
};
use core::cmp::Ordering;

const MT_UINT: u8 = 0;
const MT_NEGINT: u8 = 1;
const MT_STRING: u8 = 3;

/// Returns `true` when `entries` are already in strict RFC 8949 length-first
/// canonical order with no duplicate keys.
pub(crate) fn is_strictly_sorted_keys(
    entries: &[DeterministicCborMapEntry],
) -> Result<bool, DeterministicCborError> {
    for pair in entries.windows(2) {
        if compare_map_keys(pair[0].key(), pair[1].key())? != Ordering::Less {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Compares two deterministic map keys by their canonical encoded bytes without
/// allocating temporary key buffers.
pub(crate) fn compare_map_keys(
    left: &DeterministicCborMapKey,
    right: &DeterministicCborMapKey,
) -> Result<Ordering, DeterministicCborError> {
    let (left_len, left_major) = key_encoded_shape(left)?;
    let (right_len, right_major) = key_encoded_shape(right)?;
    match left_len
        .cmp(&right_len)
        .then_with(|| left_major.cmp(&right_major))
    {
        Ordering::Equal => match (left, right) {
            (
                DeterministicCborMapKey::Integer(DeterministicCborInteger::Unsigned(a)),
                DeterministicCborMapKey::Integer(DeterministicCborInteger::Unsigned(b)),
            ) => Ok(a.cmp(b)),
            (
                DeterministicCborMapKey::Integer(DeterministicCborInteger::Negative(a)),
                DeterministicCborMapKey::Integer(DeterministicCborInteger::Negative(b)),
            ) => Ok(negative_argument(a.value())?.cmp(&negative_argument(b.value())?)),
            (DeterministicCborMapKey::Text(a), DeterministicCborMapKey::Text(b)) => {
                Ok(a.as_bytes().cmp(b.as_bytes()))
            }
            _ => Err(DeterministicCborError::PreflightLengthMismatch),
        },
        ordering => Ok(ordering),
    }
}

fn key_encoded_shape(key: &DeterministicCborMapKey) -> Result<(usize, u8), DeterministicCborError> {
    match key {
        DeterministicCborMapKey::Integer(DeterministicCborInteger::Unsigned(value)) => {
            Ok((header_len(*value), MT_UINT))
        }
        DeterministicCborMapKey::Integer(DeterministicCborInteger::Negative(value)) => {
            Ok((header_len(negative_argument(value.value())?), MT_NEGINT))
        }
        DeterministicCborMapKey::Text(text) => {
            let text_len_u64 =
                u64::try_from(text.len()).map_err(|_| DeterministicCborError::LengthTooLarge)?;
            let encoded_len = header_len(text_len_u64)
                .checked_add(text.len())
                .ok_or(DeterministicCborError::OffsetOverflow)?;
            Ok((encoded_len, MT_STRING))
        }
    }
}

fn negative_argument(value: i64) -> Result<u64, DeterministicCborError> {
    let argument = (-1_i128)
        .checked_sub(i128::from(value))
        .ok_or(DeterministicCborError::OffsetOverflow)?;
    u64::try_from(argument).map_err(|_| DeterministicCborError::NegativeIntegerOutOfRange)
}

fn header_len(value: u64) -> usize {
    if value < 24 {
        1
    } else if value < 0x100 {
        2
    } else if value < 0x1_0000 {
        3
    } else if value < 0x1_0000_0000 {
        5
    } else {
        9
    }
}
