// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Standard base64 (RFC 4648) encode/decode with canonical padding required on decode.

mod decode;
mod encode;

type DecodedBytes = zeroize::Zeroizing<Vec<u8>>;

include!("generated/api.rs");
