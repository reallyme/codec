// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } =
  require("@bufbuild/protobuf/wkt");

// Java's protoc capitalizes the letter after a digit, unlike ProtoJSON.
const javaName = (name) => name.replace(/(?:^|_|(?<=\d))([a-z])/gu, (_, ch) => ch.toUpperCase());
const results = new Map([
  ["CodecTextResult", ["String", "payload.value"]],
  ["CodecBytesResult", ["ByteArray", "payload.value.toByteArray()"]],
  ["CodecBoolResult", ["Boolean", "payload.value"]],
  ["CodecUint32Result", ["Int", "payload.value"]],
  ["CodecEmptyResult", ["Unit", "Unit"]],
  ["CodecOptionalTextResult", ["String?", "if (payload.hasValue()) payload.value.value else null"]],
]);

// Structured arguments are validated by the SDK's ownership adapters.
const structured = new Map([
  ["multicodec_prefix_for_name", ["name: String", "ReallyMeMulticodecMetadata"]],
  ["multicodec_lookup_prefix", ["bytes: ByteArray", "ReallyMeMulticodecLookupResult"]],
  ["multicodec_table", ["", "ReallyMeMulticodecTable"]],
  ["multikey_parse", ["multikey: String", "ReallyMeParsedMultikey"]],
  ["dag_cbor_verify_cid", ["cid: String, bytes: ByteArray", "ReallyMeDagCborCidVerification"]],
  ["pem_decode", ["pem: ByteArray, options: ReallyMePemDecodeOptions = ReallyMePemDecodeOptions()", "ReallyMePemDocument", "decodePem"]],
  ["pem_encode", ["label: ReallyMePemLabel, der: ByteArray, options: ReallyMePemEncodeOptions = ReallyMePemEncodeOptions()", "ByteArray", "encodePem"]],
]);
for (const kind of ["dag_cbor", "deterministic_cbor"]) {
  structured.set(kind + "_encode", ["value: ReallyMeDeterministicCborValue", "ByteArray"]);
  structured.set(kind + "_decode", ["bytes: ByteArray", "ReallyMeDeterministicCborValue"]);
}

function argument(field, operation, lowerCamel) {
  const text = field.type === Type.STRING;
  if ((!text && field.type !== Type.BYTES) || field.label !== Label.OPTIONAL ||
      (Object.hasOwn(field, "oneofIndex") && !field.proto3Optional)) throw new TypeError("unsupported SDK input");
  let name = lowerCamel(field.name);
  if (field.name === "value") {
    name = text ? "text" : "bytes";
    if (operation === "canonicalize_json") name = "json";
    if (operation === "require_supported_multicodec") name = "name";
    if (operation.includes("cid") && text) name = "cid";
  }
  const optional = field.proto3Optional;
  if (optional && name !== "algorithm") throw new TypeError("unsupported optional scalar");
  return {
    declaration: name + ": " + (text ? "String" : "ByteArray") + (optional ? "?" : ""),
    length: text ? (optional ? name + "?.let(::utf8Length) ?: 0" : "utf8Length(" + name + ")") : name + ".size",
    setter: (optional ? "if (" + name + " != null) " : "") +
      "builder.set" + javaName(field.name) + "(" + (text ? name : "borrowedByteString(" + name + ")") + ")",
  };
}

export function kotlinApi(messages, lowerCamel) {
  const imports = new Set(["CodecApiOperationRequest", "CodecApiOperationResult"]);
  const lines = ["public object ReallyMeCodec {"];
  const response = messages.get("CodecApiOperationResult");
  const pending = new Set(structured.keys());
  for (const operation of messages.get("CodecApiOperationRequest").field) {
    const { name, number } = operation;
    const target = response.field.find((field) => field.name === name && field.number === number);
    if (!target) throw new TypeError("missing operation result");
    const adapter = structured.get(name);
    if (adapter) {
      pending.delete(name);
      const [params, type, method = lowerCamel(name)] = adapter;
      const args = params ? params.split(", ").map((param) => param.split(":")[0]).join(", ") : "";
      lines.push("    @JvmStatic");
      if (params.includes(" = ")) lines.push("    @JvmOverloads");
      lines.push("    public fun " + method + "(" + params + "): " + type + " =",
        "        StructuredOperations." + method + "(" + args + ")", "");
      continue;
    }
    const input = operation.typeName.split(".").at(-1);
    const output = target.typeName.split(".").at(-1);
    if (!["CodecEmptyRequest", "CodecTextRequest", "CodecBytesRequest", "CodecMultikeyEncodeRequest",
      "CodecBindingTypeMatchesCodecRequest", "CodecValidateKeyBindingRequest"].includes(input)) continue;
    if (!results.has(output)) throw new TypeError("unsupported scalar result");
    const [type, result] = results.get(output);
    const args = messages.get(input).field.map((field) => argument(field, name, lowerCamel));
    const proto = javaName(name);
    const method = name === "lower_hex_encode" ? "bytesToLowerHex" :
      name === "lower_hex_decode" ? "lowerHexToBytes" : lowerCamel(name);
    imports.add(input);
    lines.push("    @JvmStatic", "    public fun " + method + "(" +
      args.map((arg) => arg.declaration).join(", ") + "): " + type + " {");
    if (name === "validate_key_binding") {
      lines.push('        if (algorithm != null && algorithm.isEmpty()) throw ReallyMeCodecException.InvalidInput()');
    }
    if (args.length) lines.push("        requireBoundaryAggregate(" + args.map((arg) => arg.length).join(", ") + ")");
    lines.push("        val builder = " + input + ".newBuilder()",
      ...args.map((arg) => "        " + arg.setter),
      "        val request = CodecApiOperationRequest.newBuilder().set" + proto + "(builder).build()",
      "        return processOperation(request) { result ->",
      "            if (result.resultCase != CodecApiOperationResult.ResultCase." + name.toUpperCase() + ") {",
      "                throw ReallyMeCodecException.ProviderFailure()", "            }",
      "            val payload = result.get" + proto + "()",
      "            if (payload.reallyMeHasUnknownFieldsForValidation()) throw ReallyMeCodecException.ProviderFailure()");
    if (type === "String?") lines.push("            if (payload.hasValue() && payload.value.reallyMeHasUnknownFieldsForValidation()) {",
      "                throw ReallyMeCodecException.ProviderFailure()", "            }");
    if (type === "Int") lines.push("            if (payload.value < 0) throw ReallyMeCodecException.ProviderFailure()");
    if (type !== "Unit") lines.push("            " + result);
    lines.push("        }", "    }", "");
  }
  if (pending.size || !messages.has("CodecApiOperationResponse")) throw new TypeError("missing SDK operation");
  for (const [suffix, param] of [["", "request"], ["Json", "requestJson"]]) {
    lines.push("    /** Executes a generated " + (suffix ? "ProtoJSON" : "binary") + " request and returns a binary CodecApiOperationResponse. */",
      "    @JvmStatic", "    public fun processOperation" + suffix + "(" + param + ": ByteArray): ByteArray {",
      "        ReallyMeCodecRustNativeProvider.requireLoaded()", "        return try {",
      "            ReallyMeCodecNative.processOperation" + suffix + "Native(" + param + ")",
      "        } catch (_: UnsatisfiedLinkError) {", "            throw ReallyMeCodecException.ProviderFailure()",
      "        }", "    }", "");
  }
  lines.pop();
  lines.push("}", "");
  return ["package me.really.codec", "", ...[...imports].sort().map((name) =>
    "import me.really.codec.v1." + name), "", ...lines].join("\n");
}
