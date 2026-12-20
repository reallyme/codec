// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::error::{overflow, size};
use super::read_header::{identifier_length, measure_length, span};
use super::validate_options::ValidatedOptions;
use super::{ErrorReason, Options, TlvError};
use codec_proto::generated::proto::reallyme::codec::v1::{CodecTlvIdentifier, CodecTlvLength};

/// Read a complete wire identifier without reading a subsequent length.
pub fn read_identifier<'a>(input: &'a [u8], options: &Options) -> Result<Identifier<'a>, TlvError> {
    let options = ValidatedOptions::for_input(input, options)?;
    let end = identifier_length(input, &options)?;
    Ok(Identifier {
        bytes: input.get(..end).ok_or_else(overflow)?,
        remainder: input.get(end..).ok_or_else(overflow)?,
        receipt: CodecTlvIdentifier {
            identifier: Some(span(0, end)?).into(),
            consumed_bytes: size(end)?,
        },
    })
}

/// Read a complete definite length without requiring any value bytes.
pub fn read_length<'a>(input: &'a [u8], options: &Options) -> Result<Length<'a>, TlvError> {
    let options = ValidatedOptions::for_input(input, options)?;
    if input.is_empty() {
        return Err(TlvError::new(ErrorReason::EmptyInput));
    }
    let (end, declared) = measure_length(input, &options)?;
    Ok(Length {
        bytes: input.get(..end).ok_or_else(overflow)?,
        remainder: input.get(end..).ok_or_else(overflow)?,
        receipt: CodecTlvLength {
            length_octets: Some(span(0, end)?).into(),
            declared_value_length: *declared,
            consumed_bytes: size(end)?,
        },
    })
}

include!("../generated/tlv_borrowed.rs");
include!("../generated/tlv_prefix.rs");
