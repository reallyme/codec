// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::compare::ordered;
use super::compare_encoded_keys::check_previous_keys;
use super::error::{error, CborError, ErrorReason};
use super::limits::Budget;
use super::profile::{LengthPolicy, MapOrdering, Profile, Serialization};
use super::read_header::{read_header_prefix, ArgumentWidth, Header, MajorType};
use super::receipt::Frame;
use super::unique::{check_unique, KeyStarts};

pub(super) fn add(left: usize, right: usize) -> Result<usize, CborError> {
    left.checked_add(right)
        .ok_or(error(ErrorReason::ArithmeticOverflow))
}

pub(super) fn tail(input: &[u8], offset: usize) -> Result<&[u8], CborError> {
    input.get(offset..).ok_or(error(ErrorReason::Truncated))
}

fn argument(header: &Header<'_>) -> Result<usize, CborError> {
    usize::try_from(header.argument().ok_or(error(ErrorReason::WrongType))?)
        .map_err(|_| error(ErrorReason::ArithmeticOverflow))
}

fn string_end(header: &Header<'_>, start: usize, encoded_keys: bool) -> Result<usize, CborError> {
    let length = header.argument().ok_or(error(ErrorReason::WrongType))?;
    let start = u64::try_from(start).map_err(|_| error(ErrorReason::ArithmeticOverflow))?;
    // Check the CBOR extent in its own integer domain. A representable
    // extent beyond the address space is truncated on every target.
    let end = start.checked_add(length).ok_or(error(if encoded_keys {
        ErrorReason::InputLimit
    } else {
        ErrorReason::Truncated
    }))?;
    usize::try_from(end).map_err(|_| error(ErrorReason::Truncated))
}

fn check_header(header: &Header<'_>, profile: Option<Profile>) -> Result<(), CborError> {
    if let Some(profile) = profile {
        if let Some(value) = header.float()? {
            value.check(profile.floats)?;
            if profile.requires_binary16_nan() {
                value.check_binary16_nan()?;
            }
            if profile.serialization == Serialization::Preferred
                && value.width() != value.shortest()
            {
                return Err(error(ErrorReason::NonPreferredFloat));
            }
        } else if profile.serialization == Serialization::Preferred
            && header.has_preferred_argument() == Some(false)
        {
            return Err(error(ErrorReason::NonPreferredArgument));
        }
    }
    Ok(())
}

/// All reparsing for key comparison goes through the same syntax walker, but
/// does not count the same semantic node or string contents twice. Work credits
/// are never reset: nested compound keys cannot hide quadratic comparisons.
pub(super) fn scan<'a>(
    input: &'a [u8],
    budget: &mut Budget,
    depth: usize,
    profile: Option<Profile>,
    account: bool,
    lengths: LengthPolicy,
) -> Result<Frame<'a>, CborError> {
    super::profile::ensure_lengths_supported(lengths)?;
    budget.encoded_key_scan_node(depth, account)?;
    budget.charge(1)?;
    let encoded_keys = budget.has_encoded_scalar_keys();
    if encoded_keys && account {
        budget.node()?;
    }
    let header = read_header_prefix(input).map_err(|failure| {
        if depth > 0 && failure.reason() == ErrorReason::EmptyInput {
            error(ErrorReason::Truncated)
        } else if encoded_keys && failure.reason() == ErrorReason::InvalidIndefiniteArgument {
            error(ErrorReason::IndefiniteNotAllowed)
        } else {
            failure
        }
    })?;
    budget.charge(header.received_bytes().len())?;
    if header.argument_width() == ArgumentWidth::Break {
        return Err(error(if encoded_keys {
            ErrorReason::IndefiniteNotAllowed
        } else {
            ErrorReason::UnexpectedBreak
        }));
    }
    if account && !encoded_keys {
        budget.node()?;
    }
    check_header(&header, profile)?;
    let indefinite = header.argument_width() == ArgumentWidth::Indefinite;
    if indefinite && lengths == LengthPolicy::DefiniteOnly {
        return Err(error(ErrorReason::IndefiniteNotAllowed));
    }
    let start = header.received_bytes().len();
    let mut end = start;
    let mut body_end = start;
    match header.major_type() {
        MajorType::Unsigned | MajorType::Negative | MajorType::Simple => {}
        MajorType::Bytes | MajorType::Text if !indefinite => {
            end = string_end(&header, start, encoded_keys)?;
            let bytes = input.get(start..end).ok_or(error(ErrorReason::Truncated))?;
            let length = bytes.len();
            if account {
                budget.contents(length, header.major_type() == MajorType::Text)?;
            }
            if profile.is_some() && header.major_type() == MajorType::Text {
                budget.charge(length)?;
                core::str::from_utf8(bytes).map_err(|_| error(ErrorReason::InvalidUtf8))?;
            }
            body_end = end;
        }
        MajorType::Bytes | MajorType::Text => {
            let next_depth = budget.enter(depth)?;
            let mut chunks = 0_usize;
            loop {
                let remaining = tail(input, end)?;
                if remaining.first() == Some(&0xff) {
                    body_end = end;
                    end = add(end, 1)?;
                    break;
                }
                if remaining.is_empty() {
                    return Err(error(ErrorReason::Truncated));
                }
                chunks = add(chunks, 1)?;
                if chunks > budget.limits.entries {
                    return Err(error(ErrorReason::EntryLimit));
                }
                // A chunk may not itself be indefinite, including an empty one.
                let chunk_header = read_header_prefix(remaining)?;
                budget.charge(chunk_header.received_bytes().len())?;
                if chunk_header.major_type() != header.major_type()
                    || chunk_header.argument_width() == ArgumentWidth::Indefinite
                {
                    return Err(error(ErrorReason::InvalidChunk));
                }
                let chunk = scan(
                    remaining,
                    budget,
                    next_depth,
                    profile,
                    account,
                    LengthPolicy::DefiniteOnly,
                )?;
                end = add(end, chunk.received_bytes().len())?;
            }
            budget.charge(1)?;
        }
        MajorType::Tag => {
            let next_depth = budget.enter(depth)?;
            let child = scan(
                tail(input, end)?,
                budget,
                next_depth,
                profile,
                account,
                lengths,
            )?;
            end = add(end, child.received_bytes().len())?;
            body_end = end;
        }
        MajorType::Array | MajorType::Map => {
            let next_depth = budget.enter(depth)?;
            let map = header.major_type() == MajorType::Map;
            let declared = if indefinite {
                None
            } else {
                let count = argument(&header).map_err(|failure| {
                    if encoded_keys {
                        error(ErrorReason::EntryLimit)
                    } else {
                        failure
                    }
                })?;
                Some(count)
            };
            if let Some(count) = declared {
                if count > budget.limits.entries {
                    return Err(error(ErrorReason::EntryLimit));
                }
                let children = if map {
                    count
                        .checked_mul(2)
                        .ok_or(error(ErrorReason::ArithmeticOverflow))?
                } else {
                    count
                };
                if account && !encoded_keys {
                    budget.declared_nodes(children)?;
                }
                if !encoded_keys && children > tail(input, start)?.len() {
                    return Err(error(ErrorReason::ContainerExceedsInput));
                }
            }
            let mut count = 0_usize;
            let mut previous: Option<Frame<'_>> = None;
            let mut out_of_order = false;
            let mut key_starts = KeyStarts::new();
            loop {
                if declared == Some(count) {
                    body_end = end;
                    break;
                }
                let remaining = tail(input, end)?;
                if indefinite && remaining.first() == Some(&0xff) {
                    body_end = end;
                    end = add(end, 1)?;
                    budget.charge(1)?;
                    break;
                }
                if remaining.is_empty() && (!encoded_keys || indefinite) {
                    return Err(error(ErrorReason::Truncated));
                }
                count = add(count, 1)?;
                if count > budget.limits.entries {
                    return Err(error(ErrorReason::EntryLimit));
                }
                let key_start = end;
                let child = scan(remaining, budget, next_depth, profile, account, lengths)?;
                end = add(end, child.received_bytes().len())?;
                if map {
                    if profile.is_some_and(Profile::has_encoded_scalar_keys) {
                        check_previous_keys(input, key_starts.as_slice()?, &child, budget)?;
                        key_starts.push(key_start)?;
                    }
                    if let Some(profile) = profile {
                        // Offsets only: the bound comes from the entry limit.
                        if !encoded_keys {
                            key_starts.push(key_start)?;
                        }
                        // Uniqueness and ordering are separate guarantees. A
                        // duplicate remains a duplicate under an ordered profile,
                        // so an order violation is reported only after the
                        // uniqueness check below passes.
                        if let Some(previous) = &previous {
                            if !out_of_order
                                && profile.ordering != MapOrdering::Received
                                && !ordered(previous, &child, profile.ordering, budget)?
                            {
                                out_of_order = true;
                            }
                        }
                    }
                    previous = Some(child);
                    let value = scan(
                        tail(input, end)?,
                        budget,
                        next_depth,
                        profile,
                        account,
                        lengths,
                    )?;
                    end = add(end, value.received_bytes().len())?;
                }
            }
            if !encoded_keys {
                check_unique(input, &key_starts, budget)?;
            }
            if out_of_order {
                return Err(error(ErrorReason::MapKeyOrder));
            }
        }
        _ => return Err(error(ErrorReason::UnsupportedPolicy)),
    }
    let encoded = input.get(..end).ok_or(error(ErrorReason::Truncated))?;
    let body = input
        .get(start..body_end)
        .ok_or(error(ErrorReason::Truncated))?;
    Ok(Frame {
        encoded,
        body,
        header,
        limits: budget.limits,
        lengths,
    })
}
