// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! URL-safe base64 without padding (RFC 4648 §5), rejecting non-canonical trailing bits.

mod decode;
mod encode;

include!("generated/api.rs");
