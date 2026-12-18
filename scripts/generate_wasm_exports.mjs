// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { operationBindings, scalarSignature, structuredSignature } from "./generate_typescript_operations.mjs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FileDescriptorProtoSchema, DescriptorProtoSchema, FieldDescriptorProto_Type: Type,
  FieldDescriptorProto_Label: Label } = require("@bufbuild/protobuf/wkt");

function parameter(field) {
  if (field.label !== Label.OPTIONAL || (Object.hasOwn(field, "oneofIndex") && !field.proto3Optional)) {
    throw new TypeError("unsupported WASM parameter cardinality");
  }
  // Keep references until the adapter has validated storage and aggregate size.
  if (field.type === Type.STRING) return field.proto3Optional ? "Option<JsString>" : "&JsString";
  if (field.type === Type.BYTES && !field.proto3Optional) return "&Uint8Array";
  throw new TypeError("unsupported WASM parameter");
}

const resultTypes = new Map([
  [Type.STRING, "JsString"], [Type.BYTES, "Uint8Array"],
  [Type.BOOL, "bool"], [Type.UINT32, "u32"],
]);

function wasmResult(messages, branch) {
  const result = messages.get(branch?.typeName.replace(/^\.reallyme\.codec\.v1\./u, ""));
  if (!result || result.oneofDecl.length) throw new TypeError("missing or ambiguous WASM result");
  if (!result.field.length) return "()";
  const [field] = result.field;
  if (result.field.length !== 1 || field.number !== 1 || field.name !== "value" ||
      field.label !== Label.OPTIONAL || field.proto3Optional) {
    throw new TypeError("unsupported WASM result shape");
  }
  if (field.type === Type.MESSAGE && field.typeName === ".reallyme.codec.v1.CodecTextResult") {
    return "JsValue";
  }
  return resultTypes.get(field.type);
}

export function wasmExports(file, messages, language = "rust") {
  const signatures = [];
  const adapters = [];
  const requests = messages.get("CodecApiOperationRequest");
  const results = messages.get("CodecApiOperationResult");
  const names = new Set();
  const functions = new Set();
  const lines = [
    "use js_sys::{JsString, Uint8Array};",
    "use wasm_bindgen::{prelude::wasm_bindgen, JsValue};",
  ];
  function emit(module, fn, js, params, result) {
    if (names.has(js) || functions.has(fn) || !result) throw new TypeError("invalid WASM export");
    names.add(js);
    const host = { base_encoding: "baseEncoding", cbor: "processCbor", proto_output: "operationContract" };
    const parameters = params.map(([name, type]) => {
      const input = type === "&Uint8Array" ? "Uint8Array" : type === "&JsString" ? "string" : "string | undefined";
      return name + ": " + input;
    });
    adapters.push([host[module] ?? module, module === "jcs" ? "canonicalizeJsonText" : js,
      scalarSignature(parameters, result)]);
    signatures.push("  " + js + ": (" + parameters.join(", ") + ") => unknown;");
    functions.add(fn);
    const args = params.map(([name, type]) => name + ": " + type).join(", ");
    const pass = params.map(([name]) => name).join(", ");
    const output = result === "u32" ? result : "Result<" + result + ", JsValue>";
    lines.push("", "/// WebAssembly binding for `" + js + "`.",
      "#[wasm_bindgen(js_name = " + js + ")]",
      "pub fn " + fn + "(" + args + ") -> " + output + " {",
      "    " + module + "::" + fn + "(" + pass + ")", "}");
  }
  const prefix = [FileDescriptorProtoSchema.field.messageType.number,
    file.messageType.indexOf(requests), DescriptorProtoSchema.field.field.number];
  for (const { path, leadingComments } of file.sourceCodeInfo.location) {
    if (path.length !== 4 || !prefix.every((value, i) => path[i] === value)) continue;
    const comments = (leadingComments ?? "").split("\n").map((line) => line.trim())
      .filter((line) => line.startsWith("wasm:"));
    if (!comments.length) continue;
    const match = /^wasm: (base_encoding|cbor|multiformat|jcs) ([a-z][a-z0-9_]*) ([a-z][a-zA-Z0-9]*)$/u.exec(comments[0]);
    if (!match || comments.length !== 1) throw new TypeError("invalid WASM annotation");
    const branch = requests.field[path[3]];
    const result = results.field.find((item) => item.name === branch.name && item.number === branch.number);
    const payload = messages.get(branch.typeName.replace(/^\.reallyme\.codec\.v1\./u, ""));
    const argumentsByTag = [...payload.field].sort((a, b) => a.number - b.number);
    emit(match[1], match[2], match[3], argumentsByTag.map((field) => [field.name, parameter(field)]),
      wasmResult(messages, result));
  }
  if (!names.size || !messages.has("CodecApiOperationResponse")) throw new TypeError("missing WASM contract");
  emit("proto_output", "process_operation", "processOperation", [["request", "&Uint8Array"]], "Uint8Array");
  emit("proto_output", "process_operation_json", "processOperationJson", [["request_json", "&Uint8Array"]], "Uint8Array");
  if (language === "operations") {
    // Structured bindings dispatch through the operation envelope. Scalar
    // bindings above use their corresponding typed WASM exports directly.
    for (const [module, fields] of [
      ["multiformat", ["multicodec_prefix_for_name", "multicodec_lookup_prefix", "multicodec_table", "multikey_parse"]],
      ["processCbor", ["dag_cbor_verify_cid", "dag_cbor_encode", "dag_cbor_decode",
        "deterministic_cbor_encode", "deterministic_cbor_decode"]],
      ["pem", ["pem_encode", "pem_decode"]],
    ]) {
      for (const field of fields) {
        const request = requests.field.find((entry) => entry.name === field);
        if (!request || !results.field.some((entry) => entry.name === field && entry.number === request.number)) {
          throw new TypeError("missing TypeScript operation " + field);
        }
        const name = field.replace(/_([a-z])/gu, (_, initial) => initial.toUpperCase());
        const result = results.field.find((entry) => entry.name === field);
        const signature = structuredSignature(messages, request, result);
        if (field === "dag_cbor_verify_cid") {
          adapters.push([module, name + "Details", signature]);
          if (!messages.get("CodecDagCborVerifyCidResult").field.some((item) => item.name === "valid" && item.type === Type.BOOL)) {
            throw new TypeError("missing CID verification result");
          }
          adapters.push([module, name, signature.replace(/=> .+$/u, "=> boolean")]);
        } else {
          adapters.push([module, module === "pem" ? field.slice(4) + "Pem" : name, signature]);
        }
      }
    }
    if (!messages.has("CodecDeterministicCborValue") || messages.get("CodecDagCborEncodeRequest")?.field[0]?.typeName !== ".reallyme.codec.v1.CodecDeterministicCborValue") {
      throw new TypeError("missing CBOR construction contract");
    }
    return operationBindings(messages, adapters);
  }
  if (language === "typescript") {
    return `export const REALLYME_CODEC_WASM_EXPORTS = [
${[...names].map((name) => '  "' + name + '",').join("\n")}
] as const;

export type ReallyMeCodecWasmProvider = Readonly<{
${signatures.join("\n")}
}>;

// The host validates each callable and treats every result as untrusted.
export const bindWasmProvider = (
  bind: (name: typeof REALLYME_CODEC_WASM_EXPORTS[number]) =>
    (...args: ReadonlyArray<string | Uint8Array | undefined>) => unknown,
): ReallyMeCodecWasmProvider => ({
${[...names].map((name) => "  " + name + ': bind("' + name + '"),').join("\n")}
});
`;
  }
  return lines.join("\n") + "\n";
}
