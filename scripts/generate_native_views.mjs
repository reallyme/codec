// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";

// The primitive crates cannot depend on dispatch. Project borrowed views in
// their own modules so callers never need to copy labels or static metadata.
export function nativeViews(messages, projections, upperCamel) {
  const fields = (name) => viewFields(messages, name);

  function enumeration(contract, name) {
    const projection = projections.find(({ proto }) => proto === contract);
    if (!projection) throw new TypeError("missing native enum contract");
    const lines = [
      "/// Supported values of `" + contract + "`.",
      "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
      "#[non_exhaustive]",
      "pub enum " + name + " {",
    ];
    for (const { token, identifier } of projection.values) {
      lines.push("    /// `" + identifier + "`.", "    " + upperCamel(token) + ",");
    }
    return [...lines, "}", ""].join("\n");
  }

  function record(name, contract, members, copy) {
    const output = ["/// Native projection of `" + contract + "`.",
      copy ? "#[derive(Debug, Clone, Copy)]" : "#[derive(Debug, Clone)]", "pub struct " + name + " {"];
    for (const [key, type, description] of members) {
      output.push("    /// " + description, "    pub " + key + ": " + type + ",");
    }
    return [...output, "}", ""].join("\n");
  }
  const limits = new Map([
    ["line_width", "Base64 body line width."],
    ["max_input_len", "Maximum PEM input bytes."],
    ["max_der_len", "Maximum DER body bytes."],
  ]);
  function pem(contract, name) {
    const members = fields(contract).map(([key, type]) => {
      if (key === "allowed_labels" && type === "repeated CodecPemLabel") return [key, "&'a [PemLabel]", "Exact labels accepted by the caller."];
      if (key === "line_ending" && type === "CodecPemLineEnding") return [key, "PemLineEnding", "Line separator to emit."];
      const limit = limits.get(key);
      if (!limit || type !== "uint32") throw new TypeError("unsupported PEM option");
      return [key, "usize", limit];
    });
    return record(name, contract, members, true);
  }
  const metadata = [];
  const spec = new Map(fields("CodecMulticodecSpec"));
  const lookup = new Map(fields("CodecMulticodecLookupResult"));
  // The registry key provides the name, and prefix length is a property of
  // its static slice. Include neither as independently mutable table data.
  if (spec.size !== 8 || spec.get("code") !== "bytes" || spec.get("name") !== "string" ||
      spec.get("variable_length") !== "bool" || lookup.size !== 3 || lookup.get("name") !== "string" ||
      lookup.get("prefix_length") !== "uint32" || lookup.get("metadata") !== "CodecMulticodecSpec") {
    throw new TypeError("invalid multicodec view contract");
  }
  for (const [key, expected, member, kind, doc] of [
    ["tag", "CodecTag", "tag", "CodecTag", "Multicodec registry tag."],
    ["key_material_kind", "CodecKeyMaterialKind", "key_material", "KeyMaterialKind", "Class of key material."],
    ["algorithm_name", "string", "alg", "&'static str", "Registered algorithm name."],
    ["prefix", "bytes", "codec", "&'static [u8]", "Exact multicodec prefix bytes."],
    ["fixed_length", "uint32", "key_length", "KeyLength", "Validated fixed, variable or inapplicable payload length."],
  ]) {
    if (spec.get(key) !== expected) throw new TypeError("unexpected multicodec field");
    metadata.push([member, kind, doc]);
  }
  const classifications = enumeration("CodecTag", "CodecTag") + "\n" +
    enumeration("CodecKeyMaterialKind", "KeyMaterialKind");
  return new Map([
    ["crates/codec/src/generated/classifications.rs", classifications],
    ["crates/multicodec/src/generated/classifications.rs", classifications],
    ["crates/pem/src/generated/label.rs", enumeration("CodecPemLabel", "PemLabel")],
    ["crates/pem/src/generated/line_ending.rs", enumeration("CodecPemLineEnding", "PemLineEnding")],
    ["crates/pem/src/generated/policy.rs", pem("CodecPemDecodeOptions", "PemDecodePolicy<'a>") + "\n" + pem("CodecPemEncodeOptions", "PemEncodeOptions")],
    ["crates/multicodec/src/generated/spec.rs", record("CodecSpec", "CodecMulticodecSpec", metadata, false)],
    ["crates/multicodec/src/generated/lookup.rs", record("CodecLookupResult", "CodecMulticodecLookupResult",
      [["name", "&'static str", "Canonical multicodec name."], ...metadata], false)],
  ]);
}
