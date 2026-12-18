// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! JSON Canonicalization Scheme helpers.
//!
//! Object member ordering and finite floating-point formatting follow RFC
//! 8785. The raw-text API rejects duplicate object member names and malformed
//! JSON. Integer tokens and integer-valued binary64 numbers are rejected
//! outside the interoperable range `[-(2^53)+1, (2^53)-1]`. Other binary64
//! numbers follow the ECMAScript rounding semantics required by RFC 8785.
//! The parser reads number tokens directly, independently of Serde features.
//! The raw-text parser decodes strings into wiping owners and parses numbers
//! without a heap scratch buffer. Returned canonical text belongs to the caller.

mod canonicalize;
mod parse_json;
mod read_json_string;
mod sensitive_json_value;

include!("generated/api.rs");
