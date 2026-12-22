// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { failures } from "./generate_native_failures.mjs";
import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";
import { codecLimits } from "./read_codec_limits.mjs";

function varint(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("invalid multicodec");
  const bytes = [];
  while (value > 0) {
    const low = value % 128;
    value = Math.floor(value / 128);
    bytes.push("0x" + (value ? low + 128 : low).toString(16).padStart(2, "0"));
  }
  return bytes.join(", ");
}

export function registryEntries(file, upperCamel) {
  const names = (kind, prefix) => new Set(enumMembers(file, kind).filter(({ number }) => number)
    .map(({ identifier }) => upperCamel(identifier.slice(prefix.length))));
  const tags = names("CodecTag", "CODEC_TAG_");
  const materials = names("CodecKeyMaterialKind", "CODEC_KEY_MATERIAL_KIND_");
  const seen = new Set();
  return enumMembers(file, "CodecMulticodecName").filter(({ number }) => number).map(({ identifier, number, metadata }) => {
    const match = /^registry: (\w+) (\w+) ([a-zA-Z0-9-]+) (Variable|NotApplicable|[1-9]\d*)$/u.exec(metadata.trim().split("\n")[0]);
    if (!match || !tags.has(match[1]) || !materials.has(match[2]) || seen.has(number) ||
        Number(match[4]) > 0xffff_ffff || !identifier.startsWith("CODEC_MULTICODEC_NAME_")) {
      throw new TypeError("invalid multicodec registry entry");
    }
    seen.add(number);
    const [, tag, material, algorithm, size] = match;
    const name = identifier.slice("CODEC_MULTICODEC_NAME_".length).toLowerCase().replaceAll("_", "-");
    const length = /^\d/u.test(size) ? "Fixed(" + size + ")" : size;
    const key = /^\s*key: ([A-Z][a-zA-Z0-9]*)$/mu.exec(metadata)?.[1];
    if (Boolean(key) !== (material === "PublicKey")) throw new TypeError("invalid public key classification");
    return { name, tag, material, algorithm, key, code: varint(number), length };
  });
}

function lengths(messages, name, exhaustive) {
  const fields = new Map(viewFields(messages, "CodecMulticodecSpec"));
  if (fields.get("fixed_length") !== "uint32" || fields.get("variable_length") !== "bool") {
    throw new TypeError("unexpected payload bounds");
  }
  return `/// Validated payload size policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
${exhaustive ? "" : "#[non_exhaustive]\n"}pub enum ${name} {
    /// Exact number of bytes.
    Fixed(usize),
    /// Variable-length nonempty payload.
    Variable,
    /// No key length policy.
    NotApplicable,
}
`;
}

function registry(file, messages, upperCamel) {
  const rows = registryEntries(file, upperCamel);
  return `${lengths(messages, "KeyLength", true)}
/// Supported names, canonical unsigned varints and payload policies.
pub static MULTICODEC_TABLE: &[(&str, CodecSpec)] = &[
${rows.map(({ name, tag, material, algorithm, code, length }) => `    (
        "${name}",
        CodecSpec {
            tag: CodecTag::${tag},
            key_material: KeyMaterialKind::${material},
            alg: "${algorithm}",
            codec: &[${code}],
            key_length: KeyLength::${length},
        },
    ),`).join("\n")}
];
`;
}

function record(messages, name, schema, table = false) {
  const members = [];
  for (const [field, type] of viewFields(messages, schema)) {
    if (field === "variable_length") continue;
    const key = ({ fixed_length: "length", key_material_kind: "key_material" })[field] ?? field;
    const storage = ({
      string: "&'a str", bytes: "&'a [u8]", CodecTag: "CodecTag", CodecKeyMaterialKind: "KeyMaterialKind",
      uint32: field === "fixed_length" ? "MulticodecLength" : "usize",
      CodecMulticodecSpec: "MulticodecSpec<'a>", "repeated CodecMulticodecSpec": "Vec<MulticodecSpec<'a>>",
    })[type];
    if (!storage) throw new TypeError("unsupported registry field");
    members.push([key, storage]);
  }
  return `/// Borrowed metadata from ${schema}.
#[derive(Debug, ${table ? "" : "Clone, Copy, "}PartialEq, Eq)]
pub struct ${name}<'a> {
${members.map(([key, type]) => `    ${key}: ${type},`).join("\n")}
}

impl<'a> ${name}<'a> {
${members.map(([key, type]) => {
    const borrow = ["entries", "metadata"].includes(key);
    const result = table ? "&[MulticodecSpec<'a>]" : (borrow ? "&" : "") + type;
    return `    /// Read the validated ${key}.
    pub ${table ? "" : "const "}fn ${key}(&self) -> ${result} {
        ${borrow ? "&" : ""}self.${key}
    }`;
  }).join("\n")}
}
`;
}

function operations(messages, entries) {
  return entries.map(([branch, name, input, output, module = ""]) => {
    const source = messages.get("CodecApiOperationRequest").field.find((field) => field.name === branch);
    const result = messages.get("CodecApiOperationResult").field.find((field) => field.name === branch);
    if (!source || source.number !== result?.number) throw new TypeError("unpaired multiformat operation");
    const request = messages.get(source.typeName.split(".").at(-1));
    const params = input ? input.split(", ") : [];
    if (request.field.length !== params.length || !request.field.every((field, index) =>
      field.number === index + 1 && ({ 9: "&str", 12: "&[u8]" })[field.type] === params[index])) {
      throw new TypeError("invalid multiformat input " + branch);
    }
    const target = (module || "self") + "::" + name;
    return (module ? "pub use " + target + ";\n" : "") + `const _: fn(${input}) -> ${output} = ${target};\n`;
  }).join("\n");
}

export function multiformat(file, messages, upperCamel) {
  const { base58btc, multicodec } = codecLimits(file);
  if (!base58btc.inputBytes || !base58btc.decodedBytes || !multicodec.rsaDerBytes) throw new TypeError("missing multiformat limits");
  const base = `/// Bound quadratic conversion work before decoding.
pub const MAX_BASE58BTC_INPUT_LEN: usize = ${base58btc.inputBytes};
/// Largest binary payload admitted by the base58 profile.
pub const MAX_BASE58BTC_DECODED_LEN: usize = ${base58btc.decodedBytes};

${failures(file, "Base58Error", { copy: false })}
${failures(file, "MultibaseError", { copy: false, extra: [
    "    /// Preserve the base58 failure classification.\n    #[error(transparent)]\n    Base58(#[from] Base58Error),",
  ] })}
${operations(messages, [
    ["base58btc_encode", "base58btc_encode", "&[u8]", "Result<String, Base58Error>", "base58btc"],
    ["base58btc_decode", "base58btc_decode", "&str", "Result<Vec<u8>, Base58Error>", "base58btc"],
    ["multibase_base58btc_encode", "bytes_to_multibase58btc", "&[u8]", "Result<String, Base58Error>", "encode"],
    ["multibase_base64url_encode", "bytes_to_multibase_base64url", "&[u8]", "Result<String, MultibaseError>", "encode"],
    ["multibase_base32lower_encode", "bytes_to_multibase_base32lower", "&[u8]", "String", "base32lower"],
    ["multibase_decode", "multibase_to_bytes", "&str", "Result<Vec<u8>, MultibaseError>", "decode"],
  ])}`;
  const prefix = failures(file, "CodecPrefixError", { exhaustive: true, fields: new Map([
    ["KeyTooLarge", " {\n        /// Maximum payload bytes.\n        max: usize,\n        /// Received bytes.\n        actual: usize,\n    }"],
  ]) }) + "\n" + operations(messages, [
    ["multicodec_lookup_prefix", "lookup_codec_prefix", "&[u8]", "Option<CodecLookupResult>"],
    ["multicodec_strip_prefix", "strip_codec_prefix", "&[u8]", "Result<&[u8], CodecPrefixError>"],
  ]);
  const validation = `/// Size ceiling for opaque RSA payloads. Admission does not imply DER or key validity.
pub const MAX_RSA_PUBLIC_KEY_DER_LEN: usize = ${multicodec.rsaDerBytes};

${operations(messages, [["multikey_encode", "validate_public_key_payload", "&str, &[u8]", "Result<(), CodecPrefixError>"]])}`;
  const semantic = [
    failures(file, "MulticodecOperationError"), lengths(messages, "MulticodecLength", false),
    record(messages, "MulticodecSpec", "CodecMulticodecSpec"),
    record(messages, "MulticodecLookup", "CodecMulticodecLookupResult"),
    record(messages, "MulticodecTable", "CodecMulticodecTableResult", true),
    operations(messages, [
      ["multicodec_prefix_for_name", "prefix_for_name", "&str", "Result<MulticodecSpec<'static>, MulticodecOperationError>"],
      ["multicodec_lookup_prefix", "lookup_prefix", "&[u8]", "Result<MulticodecLookup<'static>, MulticodecOperationError>"],
      ["multicodec_strip_prefix", "strip_prefix", "&[u8]", "Result<&[u8], MulticodecOperationError>"],
      ["multicodec_table", "supported_table", "", "Result<MulticodecTable<'static>, MulticodecOperationError>"],
    ]),
  ].join("\n");
  return [
    ["crates/multibase/src/generated/api.rs", base],
    ["crates/multicodec/src/generated/registry.rs", registry(file, messages, upperCamel)],
    ["crates/multicodec/src/generated/prefix.rs", prefix],
    ["crates/multicodec/src/generated/validation.rs", validation],
    ["crates/codec/src/generated/multicodec.rs", semantic],
  ];
}
