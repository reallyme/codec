// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Scalar operations shared with the WebAssembly boundary.

pub use codec_runtime::operation_contract::scalar_ops::{
    binding_matches_codec, canonicalize_json, compute_dag_cbor_cid, dag_cbor_codec_code,
    dag_cbor_content_hash, dag_cbor_multihash_value, decode_base58btc, decode_base64,
    decode_base64url, decode_lower_hex, decode_multibase, encode_base58btc, encode_base64,
    encode_base64url, encode_lower_hex, encode_multibase_base32lower, encode_multibase_base58btc,
    encode_multibase_base64url, encode_multikey, parse_cid, parse_multikey_value, valid_cid,
    validate_encoded_binding, HexError, JcsError, MultikeyError, ScalarOperationError,
    MAX_DAG_CBOR_INPUT_LEN,
};
