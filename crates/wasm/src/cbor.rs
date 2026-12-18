// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_adapter::scalar_ops::{
    compute_dag_cbor_cid, dag_cbor_codec_code as scalar_dag_cbor_codec_code, dag_cbor_content_hash,
    dag_cbor_multihash_value, parse_cid, valid_cid,
};
use js_sys::{JsString, Uint8Array};
use wasm_bindgen::JsValue;
use zeroize::Zeroizing;

use crate::boundary::{js_string_from_owned, zeroizing_bytes, zeroizing_string};
use crate::map_error::invalid_input;

/// Compute a CIDv1 dag-cbor/sha2-256 string for already-canonical DAG-CBOR bytes.
pub(crate) fn dag_cbor_compute_cid(bytes: &Uint8Array) -> Result<JsString, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    compute_dag_cbor_cid(input.as_slice())
        .map(js_string_from_owned)
        .map_err(|_| invalid_input())
}

/// Return the raw sha2-256 content hash for canonical DAG-CBOR bytes.
pub(crate) fn dag_cbor_sha256_content_hash(bytes: &Uint8Array) -> Result<Uint8Array, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    let digest = dag_cbor_content_hash(input.as_slice()).map_err(|_| invalid_input())?;
    Ok(Uint8Array::from(digest.as_slice()))
}

/// Return the sha2-256 multihash envelope for canonical DAG-CBOR bytes.
pub(crate) fn dag_cbor_multihash_wasm(bytes: &Uint8Array) -> Result<Uint8Array, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    let multihash = dag_cbor_multihash_value(input.as_slice()).map_err(|_| invalid_input())?;
    Ok(Uint8Array::from(multihash.to_bytes().as_slice()))
}

/// Return whether a string parses as a CID.
pub(crate) fn is_valid_cid_string_wasm(cid: &JsString) -> Result<bool, JsValue> {
    let cid = zeroizing_string(cid)?;
    Ok(valid_cid(&cid))
}

/// Return the canonical CID string, or `undefined` when parsing fails.
pub(crate) fn try_parse_cid_wasm(cid: &JsString) -> Result<JsValue, JsValue> {
    let cid = zeroizing_string(cid)?;
    Ok(match parse_cid(&cid) {
        Some(parsed) => {
            let parsed = Zeroizing::new(parsed);
            JsValue::from_str(&parsed)
        }
        None => JsValue::UNDEFINED,
    })
}

/// Return the DAG-CBOR multicodec code.
pub(crate) fn dag_cbor_codec_code() -> u32 {
    scalar_dag_cbor_codec_code()
}
