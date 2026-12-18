// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_multibase::multibase_to_bytes;
use codec_multicodec::{
    lookup_codec_prefix, validate_public_key_payload, KeyLength, KeyMaterialKind,
};

use crate::error::MultikeyError;
use crate::map_public_key_error::map_public_key_error;
use zeroize::Zeroizing;

include!("generated/parse.rs");

/// Parses a multibase-encoded multikey string into its codec and key bytes.
///
/// Fails closed on non-canonical multibase, unknown prefixes, incorrect lengths,
/// invalid compressed EC tags, or RSA payloads beyond the shared size ceiling.
pub fn parse_multikey(multibase_key: &str) -> Result<ParsedMultikey, MultikeyError> {
    if multibase_key.len() < 2 {
        return Err(MultikeyError::InvalidMultibase);
    }
    // Multikey has a single canonical string form: base58btc (`z`).
    // Rejecting alternate multibase alphabets prevents duplicate encodings of
    // the same key from bypassing string-based blocklists or deduplication.
    if !multibase_key.starts_with('z') {
        return Err(MultikeyError::InvalidMultibase);
    }

    // 1) multibase decode
    let raw = Zeroizing::new(
        multibase_to_bytes(multibase_key).map_err(|_| MultikeyError::InvalidMultibase)?,
    );

    if raw.len() < 2 {
        return Err(MultikeyError::DecodedTooShort(raw.len()));
    }

    // 2) multicodec prefix lookup
    let found = lookup_codec_prefix(&raw).ok_or(MultikeyError::UnknownCodecPrefix)?;

    if found.key_material != KeyMaterialKind::PublicKey {
        return Err(MultikeyError::NonPublicKeyMaterial);
    }

    let public_key = raw
        .get(found.codec.len()..)
        .ok_or(MultikeyError::UnknownCodecPrefix)?;

    validate_public_key_payload(found.name, public_key).map_err(|error| {
        map_public_key_error(found.name, found.key_length, public_key.len(), error)
    })?;

    Ok(ParsedMultikey {
        codec_name: found.name,
        alg: found.alg,
        public_key: Zeroizing::new(public_key.to_vec()),
        key_length: found.key_length,
    })
}
