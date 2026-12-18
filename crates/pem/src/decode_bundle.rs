// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Bounded PEM admission into generated guarded block owners.

use crate::{
    frame_bundle,
    policy::{DEFAULT_MAX_DER_LEN, DEFAULT_MAX_PEM_INPUT_LEN},
    CodecPemBundleBlock, CodecPemBundleDecodeOptions, CodecPemBundleDecodeResult,
    CodecPemDecodeScope, CodecPemSyntaxProfile, PemError,
};
use base64::{decoded_len_estimate, engine::general_purpose::STANDARD, Engine as _};
use zeroize::Zeroizing;
const DEFAULT_MAX_BLOCKS: usize = 64;
const HARD_MAX_PEM_INPUT_LEN: usize = 16 * 1024 * 1024;
const HARD_MAX_DER_LEN: usize = 16 * 1024 * 1024;
const HARD_MAX_BLOCKS: usize = 4_096;

const BASE64_CHUNK_INPUT_BYTES: usize = 256;
const BASE64_CHUNK_OUTPUT_BYTES: usize = (BASE64_CHUNK_INPUT_BYTES / 4) * 3;

fn is_unicode_ascii_whitespace(byte: u8) -> bool {
    // Matches `char::is_whitespace()` on ASCII (0x00..=0x7f), including U+000B.
    matches!(byte, b' ' | b'\t' | b'\n' | b'\x0b' | b'\x0c' | b'\r')
}

fn count_body_bytes(body: &str) -> Result<usize, PemError> {
    if body.is_ascii() {
        let mut count = 0_usize;
        for &byte in body.as_bytes() {
            count += usize::from(!is_unicode_ascii_whitespace(byte));
        }
        Ok(count)
    } else {
        body.chars()
            .filter(|character| !character.is_whitespace())
            .try_fold(0_usize, |count, _| {
                count.checked_add(1).ok_or(PemError::ResourceLimitExceeded)
            })
    }
}

fn decode_body_streaming(
    body: &str,
    total_non_whitespace: usize,
    der: &mut [u8],
) -> Result<usize, PemError> {
    let mut chunk = Zeroizing::new([0_u8; BASE64_CHUNK_INPUT_BYTES]);
    let mut buffered = 0_usize;
    let mut remaining = total_non_whitespace;
    let mut out_pos = 0_usize;

    let flush_full = |chunk: &[u8; BASE64_CHUNK_INPUT_BYTES],
                      remaining: &mut usize,
                      out_pos: &mut usize,
                      der: &mut [u8]|
     -> Result<(), PemError> {
        *remaining = remaining
            .checked_sub(BASE64_CHUNK_INPUT_BYTES)
            .ok_or(PemError::InvalidBase64)?;
        let dst = der.get_mut(*out_pos..).ok_or(PemError::InvalidBase64)?;
        let written = STANDARD
            .decode_slice(chunk, dst)
            .map_err(|_| PemError::InvalidBase64)?;
        // Standard PEM base64 permits '=' padding only in the final quantum.
        if *remaining > 0 && written != BASE64_CHUNK_OUTPUT_BYTES {
            return Err(PemError::InvalidBase64);
        }
        *out_pos = out_pos
            .checked_add(written)
            .ok_or(PemError::ResourceLimitExceeded)?;
        Ok(())
    };

    if body.is_ascii() {
        let bytes = body.as_bytes();
        let mut run_start = 0_usize;
        for (index, &byte) in bytes.iter().enumerate() {
            if !is_unicode_ascii_whitespace(byte) {
                continue;
            }
            if run_start < index {
                let mut run = bytes.get(run_start..index).ok_or(PemError::InvalidBase64)?;
                while !run.is_empty() {
                    let space = BASE64_CHUNK_INPUT_BYTES.saturating_sub(buffered);
                    let take = run.len().min(space);
                    let dst = chunk
                        .get_mut(buffered..buffered + take)
                        .ok_or(PemError::InvalidBase64)?;
                    let src = run.get(..take).ok_or(PemError::InvalidBase64)?;
                    dst.copy_from_slice(src);
                    buffered += take;
                    run = run.get(take..).ok_or(PemError::InvalidBase64)?;
                    if buffered == BASE64_CHUNK_INPUT_BYTES {
                        flush_full(&chunk, &mut remaining, &mut out_pos, der)?;
                        buffered = 0;
                    }
                }
            }
            run_start = index.saturating_add(1);
        }
        if run_start < bytes.len() {
            let mut run = bytes.get(run_start..).ok_or(PemError::InvalidBase64)?;
            while !run.is_empty() {
                let space = BASE64_CHUNK_INPUT_BYTES.saturating_sub(buffered);
                let take = run.len().min(space);
                let dst = chunk
                    .get_mut(buffered..buffered + take)
                    .ok_or(PemError::InvalidBase64)?;
                let src = run.get(..take).ok_or(PemError::InvalidBase64)?;
                dst.copy_from_slice(src);
                buffered += take;
                run = run.get(take..).ok_or(PemError::InvalidBase64)?;
                if buffered == BASE64_CHUNK_INPUT_BYTES {
                    flush_full(&chunk, &mut remaining, &mut out_pos, der)?;
                    buffered = 0;
                }
            }
        }
    } else {
        for character in body.chars().filter(|character| !character.is_whitespace()) {
            if !character.is_ascii() {
                return Err(PemError::InvalidBase64);
            }
            let byte = u8::try_from(u32::from(character)).map_err(|_| PemError::InvalidBase64)?;
            let slot = chunk.get_mut(buffered).ok_or(PemError::InvalidBase64)?;
            *slot = byte;
            buffered += 1;
            if buffered == BASE64_CHUNK_INPUT_BYTES {
                flush_full(&chunk, &mut remaining, &mut out_pos, der)?;
                buffered = 0;
            }
        }
    }

    if buffered > 0 {
        let src = chunk.get(..buffered).ok_or(PemError::InvalidBase64)?;
        let dst = der.get_mut(out_pos..).ok_or(PemError::InvalidBase64)?;
        let written = STANDARD
            .decode_slice(src, dst)
            .map_err(|_| PemError::InvalidBase64)?;
        out_pos = out_pos
            .checked_add(written)
            .ok_or(PemError::ResourceLimitExceeded)?;
    }

    Ok(out_pos)
}

fn limit(configured: u32, default: usize, hard_max: usize) -> Result<usize, PemError> {
    if configured == 0 {
        Ok(default)
    } else {
        let value = usize::try_from(configured).map_err(|_| PemError::InvalidOptions)?;
        if value > hard_max {
            return Err(PemError::InvalidOptions);
        }
        Ok(value)
    }
}

fn encoded_der_limit(max_der: usize) -> Result<usize, PemError> {
    let max_der_u64 = u64::try_from(max_der).map_err(|_| PemError::InvalidOptions)?;
    let encoded = max_der_u64
        .checked_add(2)
        .and_then(|value| value.checked_div(3))
        .and_then(|value| value.checked_mul(4))
        .ok_or(PemError::InvalidOptions)?;
    usize::try_from(encoded).map_err(|_| PemError::InvalidOptions)
}

/// Decode bounded PEM blocks into schema-generated owners that clear labels
/// and DER on success/drop and on every partially completed failure path.
///
/// The default STRICT/ALL profile requires standalone, newline-delimited
/// armor. COMPATIBLE retains prose, inline boundaries, Unicode body whitespace,
/// colon-delimited legacy headers, empty bodies and ignored incomplete tails.
/// FIRST stops after the first complete block. No DER interpretation or label
/// allowlist is applied; certificate selection and trust stay with the caller.
pub fn decode_pem_bundle(
    input: &[u8],
    options: &CodecPemBundleDecodeOptions,
) -> Result<CodecPemBundleDecodeResult, PemError> {
    let max_input = limit(
        options.max_input_len,
        DEFAULT_MAX_PEM_INPUT_LEN,
        HARD_MAX_PEM_INPUT_LEN,
    )?;
    let max_der = limit(options.max_der_len, DEFAULT_MAX_DER_LEN, HARD_MAX_DER_LEN)?;
    let max_blocks = limit(options.max_blocks, DEFAULT_MAX_BLOCKS, HARD_MAX_BLOCKS)?;
    let encoded_limit = encoded_der_limit(max_der)?;
    if input.len() > max_input {
        return Err(PemError::InputTooLarge);
    }
    let compatible = match options.syntax_profile.as_known() {
        Some(
            CodecPemSyntaxProfile::CODEC_PEM_SYNTAX_PROFILE_UNSPECIFIED
            | CodecPemSyntaxProfile::CODEC_PEM_SYNTAX_PROFILE_STRICT,
        ) => false,
        Some(CodecPemSyntaxProfile::CODEC_PEM_SYNTAX_PROFILE_COMPATIBLE) => true,
        _ => return Err(PemError::InvalidOptions),
    };
    let first = match options.scope.as_known() {
        Some(
            CodecPemDecodeScope::CODEC_PEM_DECODE_SCOPE_UNSPECIFIED
            | CodecPemDecodeScope::CODEC_PEM_DECODE_SCOPE_ALL,
        ) => false,
        Some(CodecPemDecodeScope::CODEC_PEM_DECODE_SCOPE_FIRST) => true,
        _ => return Err(PemError::InvalidOptions),
    };
    let mut result = CodecPemBundleDecodeResult::default();
    let mut remaining = input;
    while let Some(frame) = frame_bundle::next(remaining, compatible)? {
        if result.blocks.len() >= max_blocks {
            return Err(PemError::ResourceLimitExceeded);
        }
        // Count before allocating. Never grow a buffer that contains armor or
        // decoded identifying bytes, including during malformed-base64 failure.
        let count = count_body_bytes(frame.body)?;
        if count > encoded_limit {
            return Err(PemError::DerTooLarge);
        }
        if !count.is_multiple_of(4) {
            return Err(PemError::InvalidBase64);
        }
        let capacity = decoded_len_estimate(count);
        let mut der = Zeroizing::new(Vec::new());
        der.try_reserve_exact(capacity)
            .map_err(|_| PemError::ResourceLimitExceeded)?;
        der.resize(capacity, 0);
        let length = decode_body_streaming(frame.body, count, der.as_mut_slice())?;
        if length > max_der {
            return Err(PemError::DerTooLarge);
        }
        if length == 0 && !compatible {
            return Err(PemError::InvalidBody);
        }
        der.truncate(length);
        let block = CodecPemBundleBlock::default()
            .with_der(core::mem::take(&mut *der))
            .with_label(frame.label.to_owned());
        result.blocks.push(block);
        remaining = frame.remaining;
        if first {
            break;
        }
    }
    if result.blocks.is_empty() && !compatible {
        return Err(PemError::MissingBegin);
    }
    Ok(result)
}
