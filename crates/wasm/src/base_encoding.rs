// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_adapter::scalar_ops::{
    decode_base64, decode_base64url, decode_lower_hex, encode_base64, encode_base64url,
    encode_lower_hex, HexError,
};
use js_sys::{JsString, Uint8Array};
use wasm_bindgen::JsValue;
use zeroize::Zeroizing;

use crate::boundary::{js_string_from_owned, zeroizing_bytes, zeroizing_string};
use crate::map_error::{invalid_input, non_canonical, provider_failure};

/// Encode bytes using canonical padded RFC 4648 base64.
pub(crate) fn base64_encode(bytes: &Uint8Array) -> Result<JsString, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    Ok(js_string_from_owned(encode_base64(input.as_slice())))
}

/// Decode canonical padded RFC 4648 base64.
pub(crate) fn base64_decode(encoded: &JsString) -> Result<Uint8Array, JsValue> {
    let encoded = zeroizing_string(encoded)?;
    let decoded = Zeroizing::new(decode_base64(&encoded).map_err(|_| invalid_input())?);
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Encode bytes using unpadded RFC 4648 URL-safe base64.
pub(crate) fn base64url_encode(bytes: &Uint8Array) -> Result<JsString, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    Ok(js_string_from_owned(encode_base64url(input.as_slice())))
}

/// Decode strict unpadded RFC 4648 URL-safe base64.
pub(crate) fn base64url_decode(encoded: &JsString) -> Result<Uint8Array, JsValue> {
    let encoded = zeroizing_string(encoded)?;
    let decoded = Zeroizing::new(decode_base64url(&encoded).map_err(|_| invalid_input())?);
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Decode strict unpadded RFC 4648 URL-safe base64 supplied as ASCII bytes.
///
/// Encoded text such as a JWK private-key member is as sensitive as the key.
/// Reading it from a byte view keeps every copy in wipeable storage instead of
/// an immutable JavaScript string.
pub(crate) fn base64url_decode_bytes(encoded: &Uint8Array) -> Result<Uint8Array, JsValue> {
    let encoded = zeroizing_bytes(encoded)?;
    let text = core::str::from_utf8(encoded.as_slice()).map_err(|_| invalid_input())?;
    let decoded = Zeroizing::new(decode_base64url(text).map_err(|_| invalid_input())?);
    Ok(Uint8Array::from(decoded.as_slice()))
}

/// Encode bytes as canonical lowercase hexadecimal.
pub(crate) fn bytes_to_lower_hex_wasm(bytes: &Uint8Array) -> Result<JsString, JsValue> {
    let input = zeroizing_bytes(bytes)?;
    Ok(js_string_from_owned(encode_lower_hex(input.as_slice())))
}

/// Decode canonical lowercase hexadecimal.
pub(crate) fn lower_hex_to_bytes_wasm(encoded: &JsString) -> Result<Uint8Array, JsValue> {
    let encoded = zeroizing_string(encoded)?;
    let decoded = Zeroizing::new(decode_lower_hex(&encoded).map_err(|error| match error {
        HexError::Uppercase => non_canonical(),
        HexError::OddLength | HexError::InvalidCharacter => invalid_input(),
        _ => provider_failure(),
    })?);
    Ok(Uint8Array::from(decoded.as_slice()))
}
