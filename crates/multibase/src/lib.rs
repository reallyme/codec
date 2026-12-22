// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Multibase encode/decode. Decoding is panic-free on arbitrary input, including strings whose first character is multi-byte.

mod base32lower;
mod base58btc;
mod decode;
mod encode;

include!("generated/api.rs");
