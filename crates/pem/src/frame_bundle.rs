// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Borrowed armor boundaries; no identifying bytes are copied while framing.

use crate::PemError;
const BEGIN: &[u8] = b"-----BEGIN ";
const END: &[u8] = b"-----END ";
const SUFFIX: &[u8] = b"-----";

pub(super) struct Frame<'a> {
    pub(super) label: &'a str,
    pub(super) body: &'a str,
    pub(super) remaining: &'a [u8],
}

fn find_marker(input: &[u8], marker: &[u8]) -> Option<usize> {
    let (&first, rest) = marker.split_first()?;
    let limit = input.len().checked_sub(marker.len())?;
    let mut offset = 0_usize;
    while offset <= limit {
        let relative = input
            .get(offset..=limit)?
            .iter()
            .position(|&b| b == first)?;
        let candidate = offset.checked_add(relative)?;
        let tail_start = candidate.checked_add(1)?;
        let tail_end = candidate.checked_add(marker.len())?;
        if input.get(tail_start..tail_end) == Some(rest) {
            return Some(candidate);
        }
        offset = tail_start;
    }
    None
}

fn split_marker<'a>(input: &'a [u8], marker: &[u8]) -> Option<(&'a [u8], &'a [u8])> {
    // A partial prefix can overlap a complete delimiter. Strict mode still
    // validates all bytes before the delimiter independently.
    let offset = find_marker(input, marker)?;
    let end = offset.checked_add(marker.len())?;
    Some((input.get(..offset)?, input.get(end..)?))
}

fn split_earliest_header_separator(input: &[u8]) -> Option<(&[u8], &[u8])> {
    let lf = find_marker(input, b"\n\n");
    let crlf = find_marker(input, b"\r\n\r\n");
    let (offset, width) = match (lf, crlf) {
        (Some(lf_pos), Some(crlf_pos)) => {
            if crlf_pos < lf_pos {
                (crlf_pos, 4)
            } else {
                (lf_pos, 2)
            }
        }
        (Some(lf_pos), None) => (lf_pos, 2),
        (None, Some(crlf_pos)) => (crlf_pos, 4),
        (None, None) => return None,
    };
    let end = offset.checked_add(width)?;
    Some((input.get(..offset)?, input.get(end..)?))
}

pub(super) fn next(input: &[u8], compatible: bool) -> Result<Option<Frame<'_>>, PemError> {
    let all_whitespace = if compatible {
        input.iter().all(u8::is_ascii_whitespace)
    } else {
        input
            .iter()
            .all(|byte| matches!(byte, b' ' | b'\t' | b'\r' | b'\n'))
    };
    if all_whitespace {
        return Ok(None);
    }
    let Some((prefix, tail)) = split_marker(input, BEGIN) else {
        return if compatible {
            Ok(None)
        } else {
            Err(PemError::MissingBegin)
        };
    };
    if !compatible
        && (!prefix
            .iter()
            .all(|byte| matches!(byte, b' ' | b'\t' | b'\r' | b'\n'))
            || prefix
                .last()
                .is_some_and(|byte| !matches!(byte, b'\r' | b'\n')))
    {
        return Err(PemError::InvalidBoundary);
    }
    let Some((label, tail)) = split_marker(tail, SUFFIX) else {
        return if compatible {
            Ok(None)
        } else {
            Err(PemError::InvalidBoundary)
        };
    };
    let Some((body, tail)) = split_marker(tail, END) else {
        return if compatible {
            Ok(None)
        } else {
            Err(PemError::MissingEnd)
        };
    };
    let Some((end_label, remaining)) = split_marker(tail, SUFFIX) else {
        return if compatible {
            Ok(None)
        } else {
            Err(PemError::InvalidBoundary)
        };
    };
    let label = core::str::from_utf8(label).map_err(|_| PemError::InvalidBoundary)?;
    if label.is_empty()
        || end_label.is_empty()
        || label.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
    {
        return Err(PemError::InvalidBoundary);
    }
    if label.as_bytes() != end_label {
        return Err(PemError::LabelMismatch);
    }
    let mut body = core::str::from_utf8(body).map_err(|_| PemError::InvalidBody)?;
    if compatible {
        // Compatibility accepts prose, inline armor and the historical header
        // block. Headers are syntax-checked while still borrowed, before DER
        // decoding, so malformed headers never abandon a decoded allocation.
        body = body.trim_start_matches([' ', '\t', '\r', '\n']);
        if let Some((headers, payload)) = split_earliest_header_separator(body.as_bytes()) {
            let headers = core::str::from_utf8(headers).map_err(|_| PemError::InvalidBody)?;
            if headers.lines().any(|line| !line.contains(':')) {
                return Err(PemError::InvalidBody);
            }
            body = core::str::from_utf8(payload).map_err(|_| PemError::InvalidBody)?;
        }
    } else {
        if !valid_strict_label(label) {
            return Err(PemError::InvalidBoundary);
        }
        if !(body.starts_with('\n') || body.starts_with('\r'))
            || !(body.ends_with('\n') || body.ends_with('\r'))
            || remaining
                .first()
                .is_some_and(|byte| !matches!(byte, b'\r' | b'\n'))
        {
            return Err(PemError::InvalidBoundary);
        }
        if body.bytes().any(|byte| {
            !byte.is_ascii_alphanumeric() && !matches!(byte, b'+' | b'/' | b'=' | b'\r' | b'\n')
        }) {
            return Err(PemError::InvalidBody);
        }
    }
    Ok(Some(Frame {
        label,
        body,
        remaining,
    }))
}

// RFC 7468 section 2 forbids leading, trailing and consecutive separators.
// The uppercase profile keeps exact label spelling; it never repairs case.
fn valid_strict_label(label: &str) -> bool {
    let mut separator = true;
    for byte in label.bytes() {
        if matches!(byte, b' ' | b'-') {
            if separator {
                return false;
            }
            separator = true;
        } else {
            if !(b'!'..=b'~').contains(&byte) || byte.is_ascii_lowercase() {
                return false;
            }
            separator = false;
        }
    }
    !separator
}
