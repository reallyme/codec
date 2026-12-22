// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared execution for schema-defined scalar and raw-byte operations.
//!
//! The generated dispatcher and WebAssembly bindings share these
//! implementations. Generated function pointer checks keep the borrowed
//! signatures aligned with their request and result fields.

use codec_base64::{base64_to_bytes, bytes_to_base64, Base64Error};
use codec_base64url::{base64url_to_bytes, bytes_to_base64url, Base64UrlError};
use codec_cbor::{
    compute_cid_dag_cbor, dag_cbor_multihash, is_valid_cid_string, sha2_256_content_hash,
    try_parse_cid, ContentHash, DagCborMultihash,
};
use codec_hex::{bytes_to_lower_hex, lower_hex_to_bytes};
use codec_jcs::canonicalize_json_text;
pub use codec_jcs::JcsError;
use codec_multibase::{
    base58btc_decode, base58btc_encode, bytes_to_multibase58btc, bytes_to_multibase_base32lower,
    bytes_to_multibase_base64url, multibase_to_bytes, Base58Error, MultibaseError,
    MAX_BASE58BTC_INPUT_LEN,
};
use codec_multikey::{
    binding_type_matches_codec, encode_multikey as encode_multikey_primitive, parse_multikey,
    validate_multikey_binding, KeyBindingInput, ParsedMultikey,
};

pub use codec_cbor::MAX_DAG_CBOR_INPUT_LEN;
pub use codec_hex::HexError;
pub use codec_multikey::MultikeyError;

include!("../generated/scalars.rs");

/// Encode bytes as padded standard Base64.
pub fn encode_base64(input: &[u8]) -> String {
    bytes_to_base64(input)
}

/// Decode canonical padded standard Base64.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, Base64Error> {
    base64_to_bytes(input)
}

/// Encode bytes as unpadded URL-safe Base64.
pub fn encode_base64url(input: &[u8]) -> String {
    bytes_to_base64url(input)
}

/// Decode canonical unpadded URL-safe Base64.
pub fn decode_base64url(input: &str) -> Result<Vec<u8>, Base64UrlError> {
    base64url_to_bytes(input)
}

/// Decode a borrowed ASCII Base64url request through the same primitive policy.
pub(super) fn decode_base64url_bytes(input: &[u8]) -> Result<Vec<u8>, Base64UrlError> {
    codec_base64url::base64url_bytes_to_bytes(input)
}

/// Encode bytes as lowercase hexadecimal.
pub fn encode_lower_hex(input: &[u8]) -> String {
    bytes_to_lower_hex(input)
}

/// Decode canonical lowercase hexadecimal.
pub fn decode_lower_hex(input: &str) -> Result<Vec<u8>, HexError> {
    lower_hex_to_bytes(input)
}

/// Encode bytes as base58btc within the primitive budget.
pub fn encode_base58btc(input: &[u8]) -> Result<String, Base58Error> {
    base58btc_encode(input)
}

/// Decode base58btc after enforcing the text budget.
pub fn decode_base58btc(input: &str) -> Result<Vec<u8>, Base58Error> {
    if input.len() > MAX_BASE58BTC_INPUT_LEN {
        return Err(Base58Error::InputTooLarge);
    }
    base58btc_decode(input)
}

/// Encode bytes with the base58btc multibase prefix.
pub fn encode_multibase_base58btc(input: &[u8]) -> Result<String, Base58Error> {
    bytes_to_multibase58btc(input)
}

/// Encode bytes with the Base64url multibase prefix.
pub fn encode_multibase_base64url(input: &[u8]) -> Result<String, MultibaseError> {
    bytes_to_multibase_base64url(input)
}

/// Encode five bits per symbol, keeping the result within the decoder budget.
pub fn encode_multibase_base32lower(input: &[u8]) -> Result<String, MultibaseError> {
    let bits = input
        .len()
        .checked_mul(8)
        .ok_or(MultibaseError::LengthOverflow)?;
    if bits.div_ceil(5) > codec_base64url::MAX_BASE64URL_INPUT_LEN {
        return Err(MultibaseError::InputTooLarge);
    }
    Ok(bytes_to_multibase_base32lower(input))
}

/// Decode a supported multibase string within the text budget.
pub fn decode_multibase(input: &str) -> Result<Vec<u8>, MultibaseError> {
    let max_base58btc_multibase_len = MAX_BASE58BTC_INPUT_LEN
        .checked_add(1)
        .ok_or(MultibaseError::LengthOverflow)?;
    if input.starts_with('z') && input.len() > max_base58btc_multibase_len {
        return Err(MultibaseError::Base58(Base58Error::InputTooLarge));
    }
    multibase_to_bytes(input)
}

/// Encode public key bytes as a named multikey.
pub fn encode_multikey(codec_name: &str, public_key: &[u8]) -> Result<String, MultikeyError> {
    encode_multikey_primitive(codec_name, public_key)
}

/// Parse and validate a multikey string.
pub fn parse_multikey_value(input: &str) -> Result<ParsedMultikey, MultikeyError> {
    parse_multikey(input)
}

/// Check whether a binding type names the selected codec.
pub fn binding_matches_codec(binding_type: &str, codec_name: &str) -> bool {
    binding_type_matches_codec(binding_type, codec_name)
}

/// Validate an encoded multikey against its declared binding.
pub fn validate_encoded_binding(
    binding_type: &str,
    algorithm: Option<&str>,
    encoded_multikey: &str,
) -> Result<(), MultikeyError> {
    validate_multikey_binding(
        KeyBindingInput {
            binding_type,
            algorithm,
        },
        encoded_multikey,
    )
}

/// Compute a CID over bounded, caller-supplied DAG-CBOR bytes.
pub fn compute_dag_cbor_cid(input: &[u8]) -> Result<String, ScalarOperationError> {
    if input.len() > MAX_DAG_CBOR_INPUT_LEN {
        return Err(ScalarOperationError::InputTooLarge);
    }
    Ok(compute_cid_dag_cbor(input))
}

/// Compute the SHA-256 digest over bounded DAG-CBOR bytes.
pub fn dag_cbor_content_hash(input: &[u8]) -> Result<ContentHash, ScalarOperationError> {
    if input.len() > MAX_DAG_CBOR_INPUT_LEN {
        return Err(ScalarOperationError::InputTooLarge);
    }
    Ok(sha2_256_content_hash(input))
}

/// Compute a SHA-256 multihash over bounded DAG-CBOR bytes.
pub fn dag_cbor_multihash_value(input: &[u8]) -> Result<DagCborMultihash, ScalarOperationError> {
    if input.len() > MAX_DAG_CBOR_INPUT_LEN {
        return Err(ScalarOperationError::InputTooLarge);
    }
    Ok(dag_cbor_multihash(input))
}

/// Parse bounded CID syntax and return canonical text. CIDv1 hash codes and
/// digest lengths remain opaque; content verification is a separate operation.
pub fn parse_cid(input: &str) -> Option<String> {
    try_parse_cid(input).map(|cid| cid.to_string())
}

/// Report bounded CID syntax admission, including opaque CIDv1 hash codes and
/// digest lengths. Successful admission makes no content-integrity claim.
pub fn valid_cid(input: &str) -> bool {
    is_valid_cid_string(input)
}

/// Canonicalize JSON text using the JCS rules.
pub fn canonicalize_json(input: &str) -> Result<String, JcsError> {
    canonicalize_json_text(input)
}
