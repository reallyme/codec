// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";
import { codecLimits } from "./read_codec_limits.mjs";

const prefix = "CodecGeneralCbor";
const qualified = ".reallyme.codec.v1.";
const use = "pub use codec_proto::generated::proto::reallyme::codec::v1::";
const path = "crates/cbor/src/generated/general_";

function policyFields(messages, message) {
  return messages.get(prefix + message).field.filter((field) =>
    field.typeName.startsWith(qualified + prefix) && field.type === 14).map((field) => {
    const type = field.typeName.slice(qualified.length + prefix.length);
    return { name: field.name, type, optional: field.proto3Optional };
  });
}

function aliases(fields) {
  return fields.map(({ type }) => `${use}${prefix}${type} as ${type};\n`).join("");
}

function profile(messages) {
  const fields = policyFields(messages, "Options");
  const required = fields.filter(({ optional }) => !optional);
  const nullable = fields.filter(({ optional }) => optional);
  const getter = (name) => name === "ordering" ? "map_ordering" : name;
  const storage = ({ type, optional }) => optional ? "Option<" + type + ">" : type;
  const presets = { received: ["Received", "AllowIndefinite"], preferred: ["Preferred", "DefiniteOnly"] };
  return `${aliases(fields)}
/// Validated serialization and map policies, with native optional presence.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Profile {
${fields.map((field) => `    ${field.optional ? "" : "pub(super) "}${field.name}: ${storage(field)},`).join("\n")}
}

impl Profile {
    /// Preferred serialization requires definite lengths.
    pub fn new(${required.map(({ name, type }) => name + ": " + type).join(", ")}) -> Result<Self, CborError> {
        let profile = Self {
${fields.map(({ name, optional }) => `            ${name}${optional ? ": None" : ""},`).join("\n")}
        };
        profile.ensure_supported()?;
        Ok(profile)
    }
${Object.entries(presets).map(([name, [serialization, lengths]]) => `
    /// Select ${name} serialization with unsorted unique maps.
    #[must_use]
    pub const fn ${name}() -> Self {
        Self {
            serialization: Serialization::${serialization},
            lengths: LengthPolicy::${lengths},
            floats: FloatPolicy::All,
            ordering: MapOrdering::Received,
${nullable.map(({ name }) => `            ${name}: None,`).join("\n")}
        }
    }
`).join("")}
${fields.map((field) => `    /// Inspect the ${field.name.replaceAll("_", " ")} policy.
    #[must_use]
    pub const fn ${getter(field.name)}(self) -> ${storage(field)} {
        self.${field.name}
    }
`).join("\n")}
${required.filter(({ name }) => ["floats", "ordering"].includes(name)).map(({ name, type }) => `    /// Set the ${name} policy.
    #[must_use]
    pub const fn with_${getter(name)}(mut self, value: ${type}) -> Self {
        self.${name} = value;
        self
    }
`).join("\n")}
${nullable.map(({ name, type }) => {
    const supported = { map_key_equality: "EncodedScalars", nan_policy: "Binary16Only" }[name];
    if (!supported) throw new TypeError("missing optional CBOR policy");
    return `    /// Reject unsupported ${name.replaceAll("_", " ")} rules.
    pub fn with_${name}(mut self, value: ${type}) -> Result<Self, CborError> {
        if value != ${type}::${supported} {
            return Err(error(ErrorReason::UnsupportedPolicy));
        }
        self.${name} = Some(value);
        Ok(self)
    }
`;
  }).join("\n")}}
`;
}

function budgets(file, messages) {
  const bounds = codecLimits(file).generalCbor;
  const constants = Object.entries(bounds).map(([key, value]) => {
    const name = key.replace(/[A-Z]/gu, "_$&").toUpperCase();
    return `/// General CBOR ${name.toLowerCase().replaceAll("_", " ")}.
${name === "DEFAULT_WORK" ? "" : "pub "}const ${name}: usize = ${value};`;
  });
  const fields = messages.get(prefix + "Options").field.filter(({ type }) => type !== 14).map((field) => {
    if (field.type !== 4 || !field.proto3Optional) throw new TypeError("invalid CBOR budget");
    const name = field.name;
    const storage = ({ input_bytes: "input", output_bytes: "output", byte_string_bytes: "bytes", text_bytes: "text" })[name] ?? name;
    const suffix = ["input", "output", "bytes"].includes(storage) ? "BYTES" : name.toUpperCase();
    return { name, storage, maximum: "MAX_" + suffix,
      initial: (["BYTES", "ENTRIES", "WORK"].includes(suffix) ? "DEFAULT_" : "MAX_") + suffix };
  });
  const limits = `${constants.join("\n")}

/// Validated budgets. Explicit zero and absent values have different meanings.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Limits {
${fields.map(({ storage }) => `    pub(super) ${storage}: usize,`).join("\n")}
}

impl Limits {
${fields.map(({ name, storage, maximum }) => `    /// Set the ${name.replaceAll("_", " ")} budget within its hard ceiling.
    pub fn with_${name}(mut self, value: usize) -> Result<Self, CborError> {
        if value > ${maximum} {
            return Err(error(ErrorReason::InvalidLimit));
        }
        self.${storage} = value;
        Ok(self)
    }

    /// Inspect the ${name.replaceAll("_", " ")} budget.
    #[must_use]
    pub const fn ${name}(self) -> usize {
        self.${storage}
    }
`).join("\n")}}

impl Default for Limits {
    fn default() -> Self {
        Self {
${fields.map(({ storage, initial }) => `            ${storage}: ${initial},`).join("\n")}
        }
    }
}
`;
  const conversion = `impl TryFrom<&proto::CodecGeneralCborOptions> for Limits {
    type Error = CborError;
    fn try_from(value: &proto::CodecGeneralCborOptions) -> Result<Self, Self::Error> {
        let mut limits = Self::default();
${fields.map(({ name }) => `        if let Some(count) = value.${name} {
            limits = limits.with_${name}(usize::try_from(count).map_err(|_| error(ErrorReason::InvalidLimit))?)?;
        }`).join("\n")}
        Ok(limits)
    }
}
`;
  return { limits, conversion };
}

function borrowedValues(messages, upperCamel) {
  const types = new Map([
    ["Unsigned", "u64"], ["Negative", "u64"], ["Bytes", "&'a [u8]"], ["Text", "&'a str"],
    ["Array", "&'a [ValueRef<'a>]"], ["Map", "&'a [MapEntry<'a>]"], ["Tag", "u64, &'a ValueRef<'a>"],
    ["Float", "&'a Float"], ["Bool", "bool"], ["Null", ""], ["Undefined", ""],
    ["Simple", "u8"], ["Received", "&'a Frame<'a>"],
  ]);
  const entry = viewFields(messages, prefix + "MapEntry");
  if (entry.flat().join() !== "key,CodecGeneralCborValue,value,CodecGeneralCborValue") throw new TypeError("invalid CBOR map entry");
  const values = messages.get(prefix + "Value").field.map((field) => {
    const name = upperCamel(field.name.replace(/_value$/u, ""));
    const type = types.get(name);
    const expected = ({ Bytes: "CodecBytesResult", Text: "CodecTextResult", Bool: "CodecBoolResult",
      Null: "CodecEmptyResult", Undefined: "CodecEmptyResult", Received: "CodecBytesResult" })[name] ?? prefix + name;
    if (type === undefined || field.oneofIndex !== 0 || field.typeName !== qualified + expected) {
      throw new TypeError("invalid general CBOR arm");
    }
    return `    /// ${name} value.\n    ${name}${type ? "(" + type + ")" : ""},`;
  });
  return `/// Borrowed input preserves caller order. Scalar copies wipe on drop.
/// Callers retain responsibility for the backing storage.
pub enum ValueRef<'a> {
${values.join("\n")}
}

/// Ordered pair of borrowed inputs. The encoder checks key uniqueness.
pub struct MapEntry<'a> {
    key: ValueRef<'a>,
    value: ValueRef<'a>,
}

impl<'a> MapEntry<'a> {
    /// Create one ordered entry.
    #[must_use]
    pub const fn new(key: ValueRef<'a>, value: ValueRef<'a>) -> Self {
        Self { key, value }
    }
}

const _: fn(&ValueRef<'_>, Profile, Limits) -> Result<EncodedCbor, CborError> = self::encode;
`;
}

export function generalViews(file, messages, upperCamel, requirePair) {
  const { limits, conversion } = budgets(file, messages);
  requirePair("general_cbor_encode", "GeneralCborEncodeRequest", "BytesResult");
  requirePair("general_cbor_float_equivalent", "GeneralCborFloatCompareRequest", "BoolResult");
  requirePair("general_cbor_float_properties", "GeneralCborFloatPropertiesRequest", "GeneralCborFloatProperties");
  requirePair("general_cbor_read_header", "GeneralCborSourceRequest", "GeneralCborHeader");
  if (viewFields(messages, prefix + "Integer").flat().join() !== "negative,bool,argument,uint64") {
    throw new TypeError("invalid CBOR integer");
  }
  const frames = ["frame_prefix", "frame_exact", "validate_prefix", "validate_exact"].map((name) => {
    requirePair("general_cbor_" + name, "GeneralCborSourceRequest", "GeneralCborFrame");
    const frame = name.startsWith("frame");
    const type = frame ? "Frame<'_>" : "Item<'_>";
    const result = name.endsWith("prefix") ? (frame ? "FramePrefix<'_>" : "ItemPrefix<'_>") : "Result<" + type + ", CborError>";
    return `const _: fn(&[u8], ${frame ? "Limits, LengthPolicy" : "Profile, Limits"}) -> ${result} = self::${name};`;
  });
  return [
    [path + "profile.rs", profile(messages)],
    [path + "limits.rs", limits],
    [path + "encode.rs", borrowedValues(messages, upperCamel)],
    [path + "float.rs", aliases(policyFields(messages, "Float"))],
    [path + "header.rs", aliases(policyFields(messages, "Header")) +
      "const _: fn(&[u8]) -> Result<Header<'_>, CborError> = self::read_header_prefix;\n"],
    [path + "contract.rs", conversion + `
const _: fn(&proto::CodecGeneralCborValue, Profile, Limits) -> Result<EncodedCbor, CborError> = self::encode_value;
const _: fn(&proto::CodecGeneralCborFloat) -> Result<proto::CodecGeneralCborFloatProperties, CborError> = self::float_properties;
const _: fn(&proto::CodecGeneralCborFloat, &proto::CodecGeneralCborFloat) -> Result<bool, CborError> = self::float_equivalent;
`],
    [path + "receipt.rs", `/// Complete CBOR signed domain, including values below i64::MIN.
pub struct Integer {
    negative: bool,
    argument: u64,
}

impl Integer {
    /// Whether the integer belongs to major type one.
    #[must_use]
    pub const fn is_negative(&self) -> bool {
        self.negative
    }

    /// The caller owns this scalar copy.
    #[must_use]
    pub const fn argument(&self) -> u64 {
        self.argument
    }

    /// Convert exactly, using the CBOR negative representation.
    #[must_use]
    pub fn to_i128(&self) -> i128 {
        if self.negative {
            -1 - i128::from(self.argument)
        } else {
            i128::from(self.argument)
        }
    }
}

${frames.join("\n")}
`],
  ];
}
