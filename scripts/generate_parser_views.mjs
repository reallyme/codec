// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";
import { codecLimits } from "./read_codec_limits.mjs";
import { readerViews } from "./generate_reader_views.mjs";
import { generalViews } from "./generate_general_views.mjs";

const proto = "codec_proto::generated::proto::reallyme::codec::v1::";
const bytes = "&'a [u8]";

function typedError(messages, prefix, name, text) {
  const fields = new Map(viewFields(messages, prefix + "Error"));
  const detail = fields.get("detail");
  if (detail !== prefix + "ErrorReason" || fields.get("reason") !== "CodecErrorReason") {
    throw new TypeError("missing typed parser failure");
  }
  const reason = name === "Der" ? "DerErrorReason" : "ErrorReason";
  return `/// Schema-defined rejection reasons.
pub use ${proto}${detail} as ${reason};

/// Typed rejection without input, offsets or backend diagnostics.
#[derive(Clone, Copy, Debug, Eq, thiserror::Error, PartialEq)]
#[error("${text}: {reason}")]
pub struct ${name}Error {
    reason: ${reason},
}

impl ${name}Error {
    /// Construct a fixed failure.
    #[must_use]
    ${name === "Tlv" ? "pub(super)" : "pub"} const fn new(reason: ${reason}) -> Self {
        Self { reason }
    }

    /// Return the stable rejection reason.
    #[must_use]
    pub const fn reason(self) -> ${reason} {
        self.reason
    }
}
`;
}

function borrowed(name, fields, doc) {
  return `/// ${doc}
pub struct ${name}<'a> {
${fields.map(([key, type]) => `    pub(super) ${key}: ${type},`).join("\n")}
}

impl<'a> ${name}<'a> {
${fields.map(([key, type]) => `    /// Borrow the validated ${key.replaceAll("_", " ")}.
    #[must_use]
    pub const fn ${key === "bytes" ? "as_bytes" : key}(&self) -> ${type} {
        self.${key}
    }`).join("\n")}
}
`;
}

function derTypes(file, messages) {
  const fields = viewFields(messages, "CodecDerUnsignedIntegerPair");
  if (fields.flat().join() !== "first,bytes,second,bytes") throw new TypeError("invalid DER pair");
  const types = [borrowed("DerUnsignedIntegerPair", fields.map(([key]) => [key, bytes]),
    "Two canonical nonnegative magnitudes. No width, nonzero, subgroup or low-S condition is implied.")];
  const refs = new Map([
    ["INTEGER", ["DerIntegerRef", "Canonical two's-complement contents."]],
    ["BIT_STRING", ["DerBitStringRef", "Canonical contents with validated padding."]],
    ["OBJECT_IDENTIFIER", ["DerOidRef", "Canonical base-128 arcs without machine integer truncation."]],
  ]);
  for (const { identifier } of enumMembers(file, "CodecDerType")) {
    const token = identifier.replace(/^CODEC_DER_TYPE_/u, "");
    if (!refs.has(token)) continue;
    const [name, doc] = refs.get(token);
    const members = [["bytes", bytes]];
    if (token === "BIT_STRING") members.push(["unused_bits", "u8"]);
    types.push(borrowed(name, members, doc));
  }
  if (types.length !== refs.size + 1) throw new TypeError("missing borrowed DER type");
  return types.join("\n");
}

function derLimits(file, messages, lowerCamel) {
  const bounds = codecLimits(file).der;
  const fields = messages.get("CodecDerLimits").field.map((field) => {
    const maximum = bounds[lowerCamel(field.name)];
    if (!field.proto3Optional || field.type !== 4 || !maximum) throw new TypeError("invalid DER budget");
    return { key: field.name, constant: "MAX_DER_" + field.name.toUpperCase(), maximum };
  });
  return `${fields.map(({ key, constant, maximum }) => `/// Hard ceiling for ${key.replaceAll("_", " ")}.
pub const ${constant}: usize = ${maximum};`).join("\n")}

/// Validated nonzero DER budgets.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DerLimits {
${fields.map(({ key }) => `    pub(super) ${key}: usize,`).join("\n")}
}

impl DerLimits {
    /// Integer limits apply to unsigned magnitudes or signed two's-complement contents.
    /// An unsigned magnitude may need one additional sign octet in its DER encoding.
    pub fn new(
${fields.map(({ key }) => `        ${key}: usize,`).join("\n")}
    ) -> Result<Self, DerError> {
        let invalid = || DerError::new(DerErrorReason::InvalidLimits);
        Self::try_from(&${proto}CodecDerLimits {
${fields.map(({ key }) => `            ${key}: Some(u64::try_from(${key}).map_err(|_| invalid())?),`).join("\n")}
        })
    }
}

impl Default for DerLimits {
    fn default() -> Self {
        Self {
${fields.map(({ key, constant }) => `            ${key}: ${constant},`).join("\n")}
        }
    }
}

impl TryFrom<&${proto}CodecDerLimits> for DerLimits {
    type Error = DerError;
    fn try_from(value: &${proto}CodecDerLimits) -> Result<Self, Self::Error> {
        Ok(Self {
${fields.map(({ key, constant }) => `            ${key}: limit(value.${key}, ${constant})?,`).join("\n")}
        })
    }
}
`;
}

function tlvLimits(file, messages, lowerCamel) {
  const values = codecLimits(file).tlv;
  const constants = [];
  const fields = messages.get("CodecTlvLimits").field;
  for (const field of fields) {
    if (field.type !== 4 || !field.proto3Optional) throw new TypeError("invalid TLV budget");
    for (const prefix of ["MAX", "DEFAULT"]) {
      const key = prefix + "_" + field.name.toUpperCase();
      if (key === "MAX_INPUT_BYTES") {
        constants.push("/// Hard source ceiling including the suffix.\npub use codec_proto::MAX_CODEC_TLV_INPUT_BYTES as MAX_INPUT_BYTES;");
        continue;
      }
      const value = values[lowerCamel(key)];
      if (!value) throw new TypeError("missing TLV limit");
      constants.push(`/// ${prefix === "MAX" ? "Ceiling" : "Default"} for ${field.name.replaceAll("_", " ")}.\npub const ${key}: usize = ${value};`);
    }
  }
  return constants.join("\n") + `

pub(super) struct ValidatedOptions {
    pub(super) der: bool,
${fields.map(({ name }) => "    " + (name === "input_bytes" ? "" : "pub(super) ") + name + ": usize,").join("\n")}
}
`;
}

export function parserViews(file, messages, lowerCamel, upperCamel) {
  const root = "crates/codec/src/generated/";
  const cbor = "crates/cbor/src/generated/";
  function requirePair(name, request, response) {
    const input = messages.get("CodecApiOperationRequest").field.find((field) => field.name === name);
    const output = messages.get("CodecApiOperationResult").field.find((field) => field.name === name);
    const qualified = ".reallyme.codec.v1.Codec";
    if (!input || input.number !== output?.number || input.typeName !== qualified + request ||
        output.typeName !== qualified + response) throw new TypeError("invalid parser operation " + name);
  }
  requirePair("der_decode_unsigned_integer_pair", "DerPairRequest", "DerUnsignedIntegerPair");
  const checks = new Map();
  for (const [fn, result, module] of [
    ["read_header", "Header", "header"], ["read_identifier", "Identifier", "prefix"],
    ["read_length", "Length", "prefix"], ["frame_prefix", "Frame", "frame"], ["frame_exact", "Frame", "frame"],
  ]) {
    requirePair("tlv_" + fn, "TlvSourceRequest", "Tlv" + result);
    const type = fn === "frame_prefix" ? "FramePrefix<'a>" : "Result<" + result + "<'a>, TlvError>";
    const check = `const _: for<'a> fn(&'a [u8], &Options) -> ${type} = self::${fn};\n`;
    checks.set(module, (checks.get(module) ?? "") + check);
  }
  const aliases = ["Limits", "Options", "Profile"].map((name) => {
    const type = "CodecTlv" + name;
    if (!messages.has(type) && !file.enumType.some((item) => item.name === type)) throw new TypeError("missing TLV type");
    return `pub use ${proto}${type} as ${name};\n`;
  }).join("");
  return [
    [root + "der_error.rs", typedError(messages, "CodecDer", "Der", "DER decoding failed")],
    [root + "der_types.rs", derTypes(file, messages)],
    [root + "der_limits.rs", derLimits(file, messages, lowerCamel)],
    [root + "der_decode.rs", "const _: fn(&[u8], DerLimits) -> Result<DerUnsignedIntegerPair<'_>, DerError> = self::decode_unsigned_integer_pair;\n"],
    [root + "tlv_aliases.rs", aliases],
    [root + "tlv_limits.rs", tlvLimits(file, messages, lowerCamel)],
    [root + "tlv_error.rs", typedError(messages, "CodecTlv", "Tlv", "TLV framing failed")],
    ...[...checks].map(([name, source]) => [root + "tlv_" + name + ".rs", source]),
    [cbor + "general_error.rs", typedError(messages, "CodecGeneralCbor", "Cbor", "general CBOR")],
    ...readerViews(file, messages, requirePair),
    ...generalViews(file, messages, upperCamel, requirePair),
  ];
}
