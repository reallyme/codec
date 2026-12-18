// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! WASM facade over the Rust ReallyMe codec crates.

mod base_encoding;
mod boundary;
mod cbor;
mod jcs;
mod map_error;
mod multiformat;
mod proto_output;

include!("generated/exports.rs");
