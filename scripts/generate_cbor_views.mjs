// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";

const prefix = "CodecDeterministicCbor";
const sdk = "ReallyMeDeterministicCbor";
const scalarTypes = new Map([
  ["uint64", ["UInt64", "ULong", "bigint"]],
  ["sint64", [sdk + "NegativeInteger", "Long", "bigint"]],
  ["bool", ["Bool", "Boolean", "boolean"]],
  ["string", ["String", "String", "string"]],
  ["bytes", ["[UInt8]", "ByteArray", "Uint8Array"]],
]);

function payload(messages, wrapper) {
  const message = messages.get(wrapper);
  if (!message) throw new TypeError("missing CBOR payload");
  if (wrapper === prefix + "Null" && !message.field.length) return {};
  if (wrapper === prefix + "Integer") {
    return { swift: sdk + "Integer", kotlin: sdk + "Integer", ts: sdk + "Integer" };
  }
  const fields = viewFields(messages, wrapper);
  if (fields.length !== 1) throw new TypeError("ambiguous CBOR payload");
  const [[field, type]] = fields;
  if (field === "value" && scalarTypes.has(type)) {
    const [swift, kotlin, ts] = scalarTypes.get(type);
    return { swift, kotlin, ts };
  }
  if ((field === "values" && type === "repeated " + prefix + "Value") ||
      (field === "entries" && type === "repeated " + prefix + "MapEntry")) {
    const element = type.replace("repeated " + prefix, sdk);
    return { field, swift: "[" + element + "]", kotlin: "List<" + element + ">", ts: "ReadonlyArray<" + element + ">" };
  }
  throw new TypeError("unsupported CBOR payload");
}

export function variants(messages, kind) {
  const message = messages.get(prefix + kind);
  const group = kind === "MapKey" ? "key" : "value";
  if (message?.oneofDecl.length !== 1 || message.oneofDecl[0].name !== group || !message.field.length) {
    throw new TypeError("missing CBOR oneof");
  }
  return message.field.map((field) => {
    if (field.oneofIndex !== 0 || !field.name.endsWith("_" + group) || field.proto3Optional) {
      throw new TypeError("unsupported CBOR oneof member");
    }
    const tag = field.name.slice(0, -(group.length + 1));
    const name = tag[0].toUpperCase() + tag.slice(1);
    const wrapper = prefix + name + (kind === "Integer" ? "Integer" : "");
    if (field.typeName !== ".reallyme.codec.v1." + wrapper) throw new TypeError("unexpected CBOR wrapper");
    return { name, tag, ...payload(messages, wrapper) };
  });
}

function swiftType(kind, members) {
  const name = sdk + kind;
  const cases = members.map(({ tag, swift }) => "    case " + tag + (swift ? "(" + swift + ")" : ""));
  return [
    "public " + (kind === "Value" ? "indirect " : "") + "enum " + name + ":",
    "    Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable",
    "{", ...cases, "",
    '    public var description: String { "' + name + '(<redacted>)" }',
    "    public var debugDescription: String { description }",
    "    public var customMirror: Mirror { Mirror(self, children: []) }",
    "}", "",
  ].join("\n");
}

function tsType(kind, members, dag = false) {
  const name = dag ? "ReallyMeCborValue" : sdk + kind;
  const cases = members.map(({ tag, ts }) => {
    // DAG-CBOR accepts text keys only and exposes safe JS integers alongside bigint.
    if (dag && tag === "integer") {
      tag = "int";
      ts = "number | bigint";
    }
    if (dag && tag === "text") tag = "string";
    if (dag && ts) ts = ts.replace(sdk, "ReallyMeCbor");
    return '  | Readonly<{ type: "' + tag + '"' + (ts ? "; value: " + ts : "") + " }>";
  });
  return "export type " + name + " =\n" + cases.join("\n") + ";\n";
}

// Enforce the signed domain at construction and distinguish malformed provider
// output from invalid input. Byte arrays need an explicit ownership transfer.
function kotlinCase(parent, { name, kotlin, field }) {
  let declaration = "class " + name + " public constructor(public val value: " + kotlin + ")";
  const body = [];
  if (!kotlin) {
    declaration = "data object " + name;
  } else if (field) {
    declaration = "class " + name + " public constructor(" + field + ": " + kotlin + ")";
    body.push("public val " + field + ": " + kotlin + " = " + field + ".toList()");
  } else if (kotlin === "ByteArray") {
    declaration = "class " + name + " private constructor(bytes: ByteArray, takeOwnership: Boolean)";
    body.push(
      "private val bytes: ByteArray = if (takeOwnership) bytes else bytes.copyOf()",
      "public constructor(bytes: ByteArray) : this(bytes, false)",
      "internal companion object {",
      "    internal fun fromOwnedProviderBytes(bytes: ByteArray): Bytes = Bytes(bytes, true)",
      "}",
      "public fun bytes(): ByteArray = bytes.copyOf()",
      "internal fun borrowedBytes(): ByteArray = bytes",
    );
  } else if (kotlin === "Long") {
    declaration = "class " + name + " private constructor(public val value: Long)";
    body.push("public companion object {");
    for (const [method, failure] of [["public fun of", "InvalidInput"], ["internal fun fromProvider", "ProviderFailure"]]) {
      body.push("    " + method + "(value: Long): Negative {",
        "        if (value >= 0) throw ReallyMeCodecException." + failure + "()",
        "        return Negative(value)", "    }");
    }
    body.push("}");
  } else if (kotlin === "ULong") {
    body.push("public fun toUnsignedDecimalString(): String = value.toString()");
  }
  body.push('override fun toString(): String = "' + parent + '(<redacted>)"');
  return ["    public " + declaration + " : " + parent + "() {",
    ...body.map((line) => "        " + line), "    }"].join("\n");
}

function kotlinType(kind, members) {
  const name = sdk + kind;
  return "public sealed class " + name + " {\n" +
    members.map((member) => kotlinCase(name, member)).join("\n\n") + "\n}\n";
}

export function cborViews(messages) {
  const entry = new Map(viewFields(messages, prefix + "MapEntry"));
  if (entry.size !== 2 || entry.get("key") !== prefix + "MapKey" || entry.get("value") !== prefix + "Value") {
    throw new TypeError("invalid CBOR map entry");
  }
  const groups = ["Integer", "MapKey", "Value"].map((kind) => [kind, variants(messages, kind)]);
  const ts = groups.map(([kind, members]) => tsType(kind, members));
  ts.push(tsType("Value", groups[2][1], true));
  for (const dag of [false, true]) {
    const model = dag ? "ReallyMeCbor" : sdk;
    ts.push("export type " + model + "MapEntry = Readonly<{\n  key: " +
      (dag ? "string" : sdk + "MapKey") + ";\n  value: " + model + "Value;\n}>;\n");
  }
  const entryName = sdk + "MapEntry";
  const properties = Array.from(entry, ([key, type]) => key + ": " + type.replace(prefix, sdk));
  const kotlinEntry = [
    "public class " + entryName + " public constructor(",
    ...properties.map((member) => "    public val " + member + ","),
    ") {", '    override fun toString(): String = "' + entryName + '(<redacted>)"', "}", "",
  ].join("\n");
  const swiftEntry = [
    "public struct " + entryName + ":",
    "    Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable", "{",
    ...properties.map((member) => "    public let " + member),
    "    public init(" + properties.join(", ") + ") {",
    ...Array.from(entry.keys(), (key) => "        self." + key + " = " + key), "    }",
    '    public var description: String { "' + entryName + '(<redacted>)" }',
    "    public var debugDescription: String { description }",
    "    public var customMirror: Mirror { Mirror(self, children: []) }", "}", "",
  ].join("\n");
  return new Map([
    ["packages/kotlin/src/main/kotlin/me/really/codec/generated/CodecCborViews.kt",
      "package me.really.codec\n\n" + groups.map(([kind, members]) => kotlinType(kind, members)).join("\n") + "\n" + kotlinEntry],
    ["packages/swift/Sources/ReallyMeCodec/Generated/CodecCborViews.swift",
      groups.map(([kind, members]) => swiftType(kind, members)).join("\n") + "\n" + swiftEntry],
    ["packages/ts/src/proto/generated/cborViews.ts", ts.join("\n")],
  ]);
}
