// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use base64::{encoded_len, engine::general_purpose::STANDARD, Engine as _};
use zeroize::Zeroizing;

use crate::{ArmoredPem, PemEncodeOptions, PemError, PemLabel};

/// Encode DER bytes as PEM text armor.
pub fn encode_pem(
    label: PemLabel,
    der: &[u8],
    options: PemEncodeOptions,
) -> Result<ArmoredPem, PemError> {
    let output_length = preflight_pem_encoded_length(label, der.len(), options)?;
    let newline = options.line_ending.as_str();
    // Allocate the final secret-bearing buffer once. Growing a String after
    // private-key armor has been written would free prior allocations without
    // wiping them; an exact capacity prevents that remanence path.
    let mut output = Zeroizing::new(String::with_capacity(output_length));
    output.push_str("-----BEGIN ");
    output.push_str(label.as_str());
    output.push_str("-----");
    output.push_str(newline);

    if options.line_width.is_multiple_of(4) {
        // When line_width is a multiple of 4 (including RFC 7468's 64 and 76),
        // every line aligns with a whole 3-byte DER quantum, avoiding a full
        // intermediate base64 heap allocation and zeroization pass.
        let der_chunk_len = (options.line_width / 4)
            .checked_mul(3)
            .ok_or(PemError::InvalidOptions)?;
        let mut line_buffer = Zeroizing::new([0_u8; 76]);
        let line_slot = line_buffer
            .get_mut(..options.line_width)
            .ok_or(PemError::InvalidOptions)?;
        for chunk in der.chunks(der_chunk_len) {
            let written = STANDARD
                .encode_slice(chunk, line_slot)
                .map_err(|_| PemError::InvalidOptions)?;
            let encoded_line = line_slot.get(..written).ok_or(PemError::InvalidOptions)?;
            let line = core::str::from_utf8(encoded_line).map_err(|_| PemError::InvalidBase64)?;
            output.push_str(line);
            output.push_str(newline);
        }
    } else {
        let encoded_length = encoded_len(der.len(), true).ok_or(PemError::InvalidOptions)?;
        let mut encoded = Zeroizing::new(Vec::new());
        encoded
            .try_reserve_exact(encoded_length)
            .map_err(|_| PemError::ResourceLimitExceeded)?;
        encoded.resize(encoded_length, 0);
        let written = STANDARD
            .encode_slice(der, encoded.as_mut_slice())
            .map_err(|_| PemError::InvalidOptions)?;
        if written != encoded_length {
            return Err(PemError::InvalidOptions);
        }
        for chunk in encoded.as_slice().chunks(options.line_width) {
            let line = core::str::from_utf8(chunk).map_err(|_| PemError::InvalidBase64)?;
            output.push_str(line);
            output.push_str(newline);
        }
    }

    output.push_str("-----END ");
    output.push_str(label.as_str());
    output.push_str("-----");
    output.push_str(newline);

    if output.len() != output_length {
        return Err(PemError::InvalidOptions);
    }

    Ok(output)
}

/// Compute the exact PEM output length before allocating or copying DER.
///
/// # Errors
///
/// Returns a typed error for empty/oversized DER, invalid line width, or
/// arithmetic overflow.
pub fn preflight_pem_encoded_length(
    label: PemLabel,
    der_length: usize,
    options: PemEncodeOptions,
) -> Result<usize, PemError> {
    if der_length == 0 {
        return Err(PemError::EmptyDer);
    }
    if der_length > options.max_der_len {
        return Err(PemError::DerTooLarge);
    }
    if options.line_width == 0 || options.line_width > 76 {
        return Err(PemError::InvalidOptions);
    }
    let encoded_length = encoded_len(der_length, true).ok_or(PemError::InvalidOptions)?;
    encoded_pem_length(
        label.as_str().len(),
        encoded_length,
        options.line_width,
        options.line_ending.as_str().len(),
    )
}

fn encoded_pem_length(
    label_length: usize,
    encoded_length: usize,
    line_width: usize,
    newline_length: usize,
) -> Result<usize, PemError> {
    let boundary_length = "-----BEGIN "
        .len()
        .checked_add(label_length)
        .and_then(|length| length.checked_add("-----".len()))
        .and_then(|length| length.checked_add(newline_length))
        .ok_or(PemError::InvalidOptions)?;
    let footer_length = "-----END "
        .len()
        .checked_add(label_length)
        .and_then(|length| length.checked_add("-----".len()))
        .and_then(|length| length.checked_add(newline_length))
        .ok_or(PemError::InvalidOptions)?;
    let line_count = encoded_length
        .checked_add(line_width.checked_sub(1).ok_or(PemError::InvalidOptions)?)
        .ok_or(PemError::InvalidOptions)?
        / line_width;
    let body_newlines = line_count
        .checked_mul(newline_length)
        .ok_or(PemError::InvalidOptions)?;

    boundary_length
        .checked_add(encoded_length)
        .and_then(|length| length.checked_add(body_newlines))
        .and_then(|length| length.checked_add(footer_length))
        .ok_or(PemError::InvalidOptions)
}

#[cfg(kani)]
#[path = "length_proof_tests.rs"]
mod proofs;
