// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";

// Only presentation differences belong here. The descriptor owns field names,
// scalar types and cardinality. A missing projection must stop generation.
const names = new Map([
  ["CodecMulticodecSpec", "ReallyMeMulticodecMetadata"],
  ["CodecMulticodecLookupResult", "ReallyMeMulticodecLookupResult"],
  ["CodecMulticodecTableResult", "ReallyMeMulticodecTable"],
  ["CodecMultikeyParseResult", "ReallyMeParsedMultikey"],
  ["CodecDagCborVerifyCidResult", "ReallyMeDagCborCidVerification"],
  ["CodecPemDecodeOptions", "ReallyMePemDecodeOptions"],
  ["CodecPemEncodeOptions", "ReallyMePemEncodeOptions"],
  ["CodecPemDecodeResult", "ReallyMePemDocument"],
]);
const types = new Map([
  ["string", ["String", "String", "string"]],
  ["bool", ["Bool", "Boolean", "boolean"]],
  ["uint32", ["UInt32", "Long", "number"]],
  ["bytes", ["[UInt8]", "ByteArray", "Uint8Array"]],
]);
const enums = new Map([
  ["CodecTag", "ReallyMeMulticodecTag"],
  ["CodecKeyMaterialKind", "ReallyMeKeyMaterialKind"],
  ["CodecPemLabel", "ReallyMePemLabel"],
  ["CodecPemLineEnding", "ReallyMePemLineEnding"],
]);

function model(messages, contract, name, lowerCamel) {
  const options = contract.endsWith("Options");
  const fields = [];
  for (const [key, declaration] of viewFields(messages, contract)) {
    // The checked adapters collapse the two length fields into an optional
    // length and validate the registry's redundant prefix before projection.
    if (contract === "CodecMulticodecSpec" && ["code", "variable_length"].includes(key)) continue;
    if (contract === "CodecMultikeyParseResult" && key === "variable_public_key_length") {
      if (declaration !== "bool") throw new TypeError("invalid key length discriminator");
      continue;
    }
    const repeated = declaration.startsWith("repeated ");
    const type = declaration.replace(/^repeated /u, "");
    const reference = enums.get(type) ?? names.get(type);
    const scalar = types.get(type);
    if (!reference && !scalar) throw new TypeError("unknown SDK field type");
    let [swift, kotlin, ts] = scalar ?? [reference, reference, reference];
    const length = key === "fixed_length" || key === "expected_public_key_length";
    if (length && type !== "uint32") throw new TypeError("invalid length type");
    const field = key === "fixed_length" ? "expectedKeyLength" : lowerCamel(key);
    let tsField = field;
    if (contract === "CodecMulticodecSpec" && key === "algorithm_name") tsField = "alg";
    if (key === "key_material_kind") tsField = "keyMaterial";
    if (contract === "CodecPemDecodeResult" && key === "label") {
      if (type !== "string") throw new TypeError("invalid PEM label");
      ts = enums.get("CodecPemLabel");
    }
    if (options && type === "uint32") kotlin = "Int";
    if (repeated) {
      swift = "[" + swift + "]";
      kotlin = "List<" + kotlin + ">";
      ts = "ReadonlyArray<" + ts + ">";
    }
    fields.push({ field, tsField, swift, kotlin, ts, repeated, length, type });
  }
  // Keep the public memberwise constructor order independent of wire order.
  if (contract === "CodecMulticodecSpec") {
    const order = ["name", "algorithmName", "tag", "keyMaterialKind", "prefix", "expectedKeyLength"];
    fields.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));
  }
  return { name, options, fields };
}

function swiftRecord({ name, options, fields }) {
  const lines = [options ? "public struct " + name + ": Sendable {" :
    "public struct " + name + ":\n    Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable\n{"];
  const members = fields.map(({ field, swift, repeated, length }) =>
    field + ": " + swift + (length || (options && !repeated) ? "?" : ""));
  for (const member of members) lines.push("    public let " + member);
  if (options) {
    lines.push("", "    public init(", members.map((member, index) =>
      "        " + member + (fields[index].repeated ? " = []" : " = nil")).join(",\n"), "    ) {");
    for (const { field } of fields) lines.push("        self." + field + " = " + field);
    lines.push("    }");
  } else {
    lines.push("", '    public var description: String { "' + name + '(<redacted>)" }',
      "    public var debugDescription: String { description }",
      "    public var customMirror: Mirror { Mirror(self, children: []) }");
  }
  return [...lines, "}", ""].join("\n");
}

function kotlinRecord({ name, fields, options }) {
  const indent = options ? "        " : "    ";
  const lines = ["public class " + name + (options ?
    "\n    @JvmOverloads\n    public constructor(" : " internal constructor(")];
  const body = [];
  const limits = [];
  for (const { field, kotlin, type, repeated, length } of fields) {
    const copy = repeated || type === "bytes";
    let suffix = length ? "?" : "";
    if (options) {
      suffix = repeated ? " = emptyList()" : kotlin === "Int" ? " = 0" : "? = null";
      if (kotlin === "Int") limits.push(field + " < 0");
      if (field === "lineWidth") limits.push("lineWidth > 76");
    }
    lines.push(indent + (copy ? "" : "public val ") + field + ": " + kotlin + suffix + ",");
    if (repeated) body.push(indent + "public val " + field + ": " + kotlin + " = " + field + ".toList()", "");
    else if (copy) body.push(indent + "private val " + field + "Bytes: ByteArray = " + field + ".copyOf()", "",
      indent + "public fun " + field + "(): ByteArray = " + field + "Bytes.copyOf()", "");
  }
  lines.push((options ? "    " : "") + ") {", ...body);
  if (options) {
    lines.push("        init {", "            if (" + limits.join(" || ") + ") {",
      "                throw ReallyMeCodecException.InvalidInput()", "            }", "        }", "    }");
  } else {
    lines.push('    override fun toString(): String = "' + name + '(<redacted>)"', "}");
  }
  return [...lines, ""].join("\n");
}

function typescriptRecord({ name, options, fields }) {
  const lines = ["export type " + name.replace("PemDecodeOptions", "PemDecodePolicy") + " = Readonly<{"];
  for (const { tsField, ts, length } of fields) {
    lines.push("  " + tsField + (options || length ? "?" : "") + ": " + ts + ";");
  }
  lines.push("}>;");
  if (options) {
    const keys = fields.map(({ tsField }) => JSON.stringify(tsField));
    const keySet = name.endsWith("DecodeOptions") ? "pemDecodePolicyFields" : "pemEncodeOptionFields";
    lines.push("export const " + keySet + ": ReadonlySet<string> = new Set([" + keys.join(", ") + "]);");
  }
  return [...lines, ""].join("\n");
}

export function sdkModels(messages, lowerCamel) {
  return Array.from(names, ([contract, name]) => model(messages, contract, name, lowerCamel));
}

export function sdkViews(messages, lowerCamel) {
  const models = sdkModels(messages, lowerCamel);
  // Native PEM documents are lifecycle guards with explicit cleanup, not records.
  const records = models.filter(({ name }) => name !== "ReallyMePemDocument");
  return new Map([
    ["packages/swift/Sources/ReallyMeCodec/Generated/CodecSdkViews.swift", records.map(swiftRecord).join("\n")],
    ["packages/kotlin/src/main/kotlin/me/really/codec/generated/CodecSdkViews.kt",
      "package me.really.codec\n\n" + records.map(kotlinRecord).join("\n")],
    ["packages/ts/src/proto/generated/sdkViews.ts",
      "import type { " + [...enums.values()].sort().join(", ") + ' } from "./sdkContract.js";\n\n' +
      models.map(typescriptRecord).join("\n")],
  ]);
}
