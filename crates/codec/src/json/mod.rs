// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Guarded RFC 8259 decoding through the protobuf-defined JSON contract.
//!
//! Framing uses Serde's borrowed raw-value reader; decoded strings never enter
//! its private string scratch. Every decoded node and pending key has a wiping
//! owner. Callers retain ownership of input bytes and any exported copies.

mod decode;
mod error;
mod limits;
mod string;

include!("../generated/json_api.rs");
pub use error::{CodecErrorReason, JsonError};

use self::{
    CodecErrorReason as ErrorReason, CodecJsonDecodeResult as DecodeResult,
    CodecJsonLimits as Limits, CodecJsonValue as Value,
};
