// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::cmp::Ordering;

use zeroize::Zeroizing;

use crate::parse_json::{parse_json_text, SensitiveJsonValue, SensitiveNumber};
use crate::JcsError;

const MAX_INTEROPERABLE_INTEGER: u64 = 9_007_199_254_740_991;
const MAX_INTEROPERABLE_INTEGER_F64: f64 = 9_007_199_254_740_991.0;
const MIN_INTEROPERABLE_INTEGER_F64: f64 = -9_007_199_254_740_991.0;

/// Canonicalize RFC 8785 text, rejecting duplicate property names, trailing
/// data, and integers outside the interoperable binary64 integer range.
pub fn canonicalize_json_text(input: &str) -> Result<String, JcsError> {
    let value = parse_json_text(input)?;
    canonicalize_sensitive_json_value(&value)
}

/// Enters one nesting level, rejecting input deeper than
/// [`MAX_NESTING_DEPTH`](crate::MAX_NESTING_DEPTH).
fn descend(depth: usize) -> Result<usize, JcsError> {
    let next = depth.checked_add(1).ok_or(JcsError::DepthExceeded)?;
    if next > crate::MAX_NESTING_DEPTH {
        return Err(JcsError::DepthExceeded);
    }
    Ok(next)
}

/// Compares two strings by their UTF-16 code units, as RFC 8785 requires
/// for object member ordering.
fn utf16_cmp(left: &str, right: &str) -> Ordering {
    if left.is_ascii() && right.is_ascii() {
        return left.as_bytes().cmp(right.as_bytes());
    }
    left.encode_utf16().cmp(right.encode_utf16())
}

fn write_sensitive_number(value: &SensitiveNumber, output: &mut String) -> Result<(), JcsError> {
    match value {
        SensitiveNumber::Unsigned(unsigned) => {
            validate_unsigned_integer(*unsigned)?;
            let mut buffer = itoa::Buffer::new();
            output.push_str(buffer.format(*unsigned));
        }
        SensitiveNumber::Signed(signed) => {
            validate_signed_integer(*signed)?;
            let mut buffer = itoa::Buffer::new();
            output.push_str(buffer.format(*signed));
        }
        SensitiveNumber::Float(float) => {
            validate_float(*float)?;
            let mut buffer = ryu_js::Buffer::new();
            output.push_str(buffer.format_finite(*float));
        }
    }
    Ok(())
}

fn canonicalize_sensitive_json_value(value: &SensitiveJsonValue) -> Result<String, JcsError> {
    let output_length = canonicalized_sensitive_len(value, 0)?;
    let mut output = Zeroizing::new(String::with_capacity(output_length));
    write_sensitive_canonical(value, 0, &mut output)?;
    if output.len() != output_length {
        return Err(JcsError::SerializationError);
    }
    Ok(core::mem::take(&mut *output))
}

fn write_sensitive_canonical(
    value: &SensitiveJsonValue,
    depth: usize,
    output: &mut String,
) -> Result<(), JcsError> {
    match value {
        SensitiveJsonValue::Null => output.push_str("null"),
        SensitiveJsonValue::Bool(false) => output.push_str("false"),
        SensitiveJsonValue::Bool(true) => output.push_str("true"),
        SensitiveJsonValue::Number(value) => write_sensitive_number(value, output)?,
        SensitiveJsonValue::String(value) => write_escaped_string(value, output),
        SensitiveJsonValue::Array(values) => {
            let child_depth = descend(depth)?;
            output.push('[');
            for (index, item) in values.iter().enumerate() {
                if index > 0 {
                    output.push(',');
                }
                write_sensitive_canonical(item, child_depth, output)?;
            }
            output.push(']');
        }
        SensitiveJsonValue::Object(values) => {
            let child_depth = descend(depth)?;
            output.push('{');
            if values.keys().all(|key| key.is_ascii()) {
                // BTreeMap iterates in UTF-8 byte order, which equals UTF-16
                // code-unit order when every key in the object is ASCII.
                for (index, (key, value)) in values.iter().enumerate() {
                    if index > 0 {
                        output.push(',');
                    }
                    write_escaped_string(key, output);
                    output.push(':');
                    write_sensitive_canonical(value, child_depth, output)?;
                }
            } else {
                let mut entries: Vec<(&String, &SensitiveJsonValue)> = values
                    .iter()
                    .map(|(key, value)| (key, value.as_ref()))
                    .collect();
                entries.sort_by(|left, right| utf16_cmp(left.0, right.0));
                for (index, (key, value)) in entries.iter().enumerate() {
                    if index > 0 {
                        output.push(',');
                    }
                    write_escaped_string(key, output);
                    output.push(':');
                    write_sensitive_canonical(value, child_depth, output)?;
                }
            }
            output.push('}');
        }
    }
    Ok(())
}

fn canonicalized_sensitive_len(
    value: &SensitiveJsonValue,
    depth: usize,
) -> Result<usize, JcsError> {
    match value {
        SensitiveJsonValue::Null => Ok("null".len()),
        SensitiveJsonValue::Bool(false) => Ok("false".len()),
        SensitiveJsonValue::Bool(true) => Ok("true".len()),
        SensitiveJsonValue::Number(value) => canonical_sensitive_number_len(value),
        SensitiveJsonValue::String(value) => escaped_string_len(value),
        SensitiveJsonValue::Array(values) => canonical_sensitive_array_len(values, depth),
        SensitiveJsonValue::Object(values) => canonical_sensitive_object_len(values, depth),
    }
}

fn canonical_sensitive_array_len(
    values: &[Box<SensitiveJsonValue>],
    depth: usize,
) -> Result<usize, JcsError> {
    let child_depth = descend(depth)?;
    let mut length = "["
        .len()
        .checked_add("]".len())
        .ok_or(JcsError::SerializationError)?;
    for (index, item) in values.iter().enumerate() {
        if index > 0 {
            length = length
                .checked_add(",".len())
                .ok_or(JcsError::SerializationError)?;
        }
        length = length
            .checked_add(canonicalized_sensitive_len(item, child_depth)?)
            .ok_or(JcsError::SerializationError)?;
    }
    Ok(length)
}

fn canonical_sensitive_object_len(
    values: &std::collections::BTreeMap<String, Box<SensitiveJsonValue>>,
    depth: usize,
) -> Result<usize, JcsError> {
    let child_depth = descend(depth)?;
    let mut length = "{"
        .len()
        .checked_add("}".len())
        .ok_or(JcsError::SerializationError)?;
    for (index, (key, value)) in values.iter().enumerate() {
        if index > 0 {
            length = length
                .checked_add(",".len())
                .ok_or(JcsError::SerializationError)?;
        }
        let value_length = canonicalized_sensitive_len(value, child_depth)?;
        length = length
            .checked_add(escaped_string_len(key)?)
            .and_then(|value| value.checked_add(":".len()))
            .and_then(|value| value.checked_add(value_length))
            .ok_or(JcsError::SerializationError)?;
    }
    Ok(length)
}

fn canonical_sensitive_number_len(value: &SensitiveNumber) -> Result<usize, JcsError> {
    match value {
        SensitiveNumber::Unsigned(unsigned) => {
            validate_unsigned_integer(*unsigned)?;
            let mut buffer = itoa::Buffer::new();
            Ok(buffer.format(*unsigned).len())
        }
        SensitiveNumber::Signed(signed) => {
            validate_signed_integer(*signed)?;
            let mut buffer = itoa::Buffer::new();
            Ok(buffer.format(*signed).len())
        }
        SensitiveNumber::Float(float) => {
            validate_float(*float)?;
            let mut buffer = ryu_js::Buffer::new();
            Ok(buffer.format_finite(*float).len())
        }
    }
}

fn validate_unsigned_integer(value: u64) -> Result<(), JcsError> {
    if value > MAX_INTEROPERABLE_INTEGER {
        return Err(JcsError::IntegerOutsideInteroperableRange);
    }
    Ok(())
}

fn validate_signed_integer(value: i64) -> Result<(), JcsError> {
    // An unsigned magnitude also represents i64::MIN without overflow.
    validate_unsigned_integer(value.unsigned_abs())
}

fn validate_float(value: f64) -> Result<(), JcsError> {
    if !value.is_finite() {
        return Err(JcsError::NonFiniteNumber);
    }
    validate_interoperable_float_integer(value)
}

fn validate_interoperable_float_integer(value: f64) -> Result<(), JcsError> {
    if value.fract() == 0.0
        && !(MIN_INTEROPERABLE_INTEGER_F64..=MAX_INTEROPERABLE_INTEGER_F64).contains(&value)
    {
        return Err(JcsError::IntegerOutsideInteroperableRange);
    }
    Ok(())
}

fn escaped_string_len(value: &str) -> Result<usize, JcsError> {
    let mut length = "\""
        .len()
        .checked_add("\"".len())
        .ok_or(JcsError::SerializationError)?;
    if value.is_ascii() {
        // ASCII bytes cannot encode Unicode noncharacters (0xFDD0..=0xFDEF,
        // 0xFFFE, 0xFFFF), so byte scanning computes the exact escaped length.
        let mut extra = 0_usize;
        for &byte in value.as_bytes() {
            extra = match byte {
                b'"' | b'\\' | 0x08 | b'\t' | b'\n' | 0x0c | b'\r' => {
                    extra.checked_add(1).ok_or(JcsError::SerializationError)?
                }
                0x00..=0x1f => extra.checked_add(5).ok_or(JcsError::SerializationError)?,
                _ => extra,
            };
        }
        return length
            .checked_add(value.len())
            .and_then(|total| total.checked_add(extra))
            .ok_or(JcsError::SerializationError);
    }
    for character in value.chars() {
        let scalar = u32::from(character);
        if (0xfdd0..=0xfdef).contains(&scalar) || scalar & 0xfffe == 0xfffe {
            return Err(JcsError::Noncharacter);
        }
        length = length
            .checked_add(escaped_character_len(character))
            .ok_or(JcsError::SerializationError)?;
    }
    Ok(length)
}

fn escaped_character_len(character: char) -> usize {
    match character {
        '"' | '\\' | '\u{08}' | '\t' | '\n' | '\u{0c}' | '\r' => 2,
        '\u{00}'..='\u{1f}' => 6,
        _ => character.len_utf8(),
    }
}

fn write_escaped_string(value: &str, output: &mut String) {
    const HEX: &[u8; 16] = b"0123456789abcdef";

    output.push('"');
    // Every character requiring JSON escaping is a single-byte ASCII byte
    // (< 0x80), which never occurs inside a multi-byte UTF-8 sequence.
    let mut run_start = 0_usize;
    for (index, &byte) in value.as_bytes().iter().enumerate() {
        if byte > 0x1f && byte != b'"' && byte != b'\\' {
            continue;
        }
        if let Some(unescaped) = value.get(run_start..index) {
            output.push_str(unescaped);
        }
        match byte {
            b'"' => output.push_str("\\\""),
            b'\\' => output.push_str("\\\\"),
            0x08 => output.push_str("\\b"),
            b'\t' => output.push_str("\\t"),
            b'\n' => output.push_str("\\n"),
            0x0c => output.push_str("\\f"),
            b'\r' => output.push_str("\\r"),
            _ => {
                output.push_str("\\u00");
                output.push(char::from(HEX[usize::from(byte >> 4)]));
                output.push(char::from(HEX[usize::from(byte & 0x0f)]));
            }
        }
        run_start = index.saturating_add(1);
    }
    if let Some(tail) = value.get(run_start..) {
        output.push_str(tail);
    }
    output.push('"');
}

#[cfg(kani)]
#[path = "canonicalize_proof_tests.rs"]
mod proofs;
