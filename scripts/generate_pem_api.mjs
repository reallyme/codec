// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { failures } from "./generate_native_failures.mjs";
import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";
import { codecLimits } from "./read_codec_limits.mjs";

export function pemApi(file, messages, upperCamel) {
  const path = "crates/pem/src/generated/";
  const labels = enumMembers(file, "CodecPemLabel").filter(({ number }) => number !== 0)
    .map(({ identifier }) => identifier.replace(/^CODEC_PEM_LABEL_/u, ""));
  const limits = codecLimits(file).pem;
  if (!labels.includes("PUBLIC_KEY") || !limits.inputBytes || !limits.derBytes || !limits.lineWidth) {
    throw new TypeError("missing PEM defaults");
  }
  for (const [name, fields] of [
    ["DecodeRequest", "pem,bytes,options,CodecPemDecodeOptions"],
    ["DecodeResult", "label,string,der,bytes"],
    ["EncodeRequest", "label,CodecPemLabel,der,bytes,options,CodecPemEncodeOptions"],
    ["EncodeResult", "pem,bytes"],
    ["BundleDecodeRequest", "pem,bytes,options,CodecPemBundleDecodeOptions"],
  ]) {
    if (viewFields(messages, "CodecPem" + name).flat().join() !== fields) throw new TypeError("invalid PEM " + name);
  }
  return [
    [path + "defaults.rs", `/// Bound armor before parsing or decoding.
pub const DEFAULT_MAX_PEM_INPUT_LEN: usize = ${limits.inputBytes};
/// Maximum decoded DER size.
pub const DEFAULT_MAX_DER_LEN: usize = ${limits.derBytes};
/// Default base64 column count.
pub const DEFAULT_PEM_LINE_WIDTH: usize = ${limits.lineWidth};
/// Private keys require an explicit allowlist.
pub const DEFAULT_ALLOWED_LABELS: &[PemLabel] = &[PemLabel::PublicKey];
`],
    [path + "label_text.rs", `impl PemLabel {
    /// Exact RFC 7468 text between the boundary delimiters.
    pub const fn as_str(self) -> &'static str {
        match self {
${labels.map((token) => `            Self::${upperCamel(token)} => "${token.replaceAll("_", " ")}",`).join("\n")}
        }
    }

    pub(crate) fn parse(input: &str) -> Result<Self, PemError> {
        match input {
${labels.map((token) => `            "${token.replaceAll("_", " ")}" => Ok(Self::${upperCamel(token)}),`).join("\n")}
            _ => Err(PemError::UnsupportedLabel),
        }
    }
}
`],
    [path + "document.rs", `/// Validated owner for CodecPemDecodeResult.
pub struct PemDocument {
    /// Exact boundary label.
    pub label: PemLabel,
    /// DER bytes, wiped on drop.
    pub der: Zeroizing<Vec<u8>>,
}
`],
    [path + "api.rs", `${failures(file, "PemError")}
pub use decode::decode_pem;
pub use decode_bundle::decode_pem_bundle;
pub use encode::{encode_pem, preflight_pem_encoded_length};

const _: fn(&str, PemDecodePolicy<'_>) -> Result<PemDocument, PemError> = decode::decode_pem;
const _: fn(&[u8], &CodecPemBundleDecodeOptions) -> Result<CodecPemBundleDecodeResult, PemError> = decode_bundle::decode_pem_bundle;
type ArmoredPem = zeroize::Zeroizing<String>;
const _: fn(PemLabel, &[u8], PemEncodeOptions) -> Result<ArmoredPem, PemError> = encode::encode_pem;
const _: fn(PemLabel, usize, PemEncodeOptions) -> Result<usize, PemError> = encode::preflight_pem_encoded_length;
`],
  ];
}
