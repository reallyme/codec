// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } = require("@bufbuild/protobuf/wkt");

const wasmTypes = new Map([
  ["JsString", "string"], ["Uint8Array", "Uint8Array"], ["bool", "boolean"],
  ["u32", "number"], ["()", "void"], ["JsValue", "string | undefined"],
]);

export function scalarSignature(parameters, result) {
  if (!wasmTypes.has(result)) throw new TypeError("unmapped scalar result");
  return "(" + parameters.join(", ") + ") => " + wasmTypes.get(result);
}

const records = new Map([
  ["CodecMulticodecSpec", "ReallyMeMulticodecMetadata"],
  ["CodecMulticodecLookupResult", "ReallyMeMulticodecLookupResult"],
  ["CodecMulticodecTableResult", "ReallyMeMulticodecTable"],
  ["CodecMultikeyParseResult", "ReallyMeParsedMultikey"],
  ["CodecDagCborVerifyCidResult", "ReallyMeDagCborCidVerification"],
  ["CodecPemDecodeResult", "ReallyMePemDocument"],
  ["CodecPemEncodeOptions", "ReallyMePemEncodeOptions"],
  ["CodecPemDecodeOptions", "ReallyMePemDecodePolicy"],
]);

const shortName = (field) => field.typeName.replace(/^\.reallyme\.codec\.v1\./u, "");

function projection(field, operation, input) {
  if (field.label !== Label.OPTIONAL || field.proto3Optional || Object.hasOwn(field, "oneofIndex")) {
    throw new TypeError("unsupported SDK field cardinality");
  }
  if (field.type === Type.BYTES) return "Uint8Array";
  if (field.type === Type.STRING) return "string";
  const type = shortName(field);
  if (type === "CodecPemLabel") return "ReallyMePemLabel";
  if (type === "CodecDeterministicCborValue") {
    // The deterministic encoder validates an unknown value before inspecting
    // its recursive shape. Decoding returns the validated recursive union.
    if (operation.startsWith("dag_cbor_")) return "ReallyMeCborValue";
    return input ? "unknown" : "ReallyMeDeterministicCborValue";
  }
  if (records.has(type)) return records.get(type);
  throw new TypeError("unsupported SDK field " + field.name);
}

export function structuredSignature(messages, request, result) {
  const input = messages.get(shortName(request));
  const output = messages.get(shortName(result));
  const args = [...input.field].sort((a, b) => a.number - b.number).map((field) => {
    const optional = shortName(field).endsWith("Options");
    return field.name + (optional ? "?" : "") + ": " + projection(field, request.name, true);
  });
  const type = records.get(output.name) ??
    (output.field.length === 1 && projection(output.field[0], request.name, false));
  if (!type) throw new TypeError("unsupported SDK result " + output.name);
  return "(" + args.join(", ") + ") => " + type;
}

function constructors(messages, dag) {
  const value = dag ? "ReallyMeCborValue" : "ReallyMeDeterministicCborValue";
  const integer = dag ? "number | bigint" : "bigint";
  const methods = [];
  function add(name, params, result = value) {
    methods.push("    readonly " + name + ": (" + params + ") => " + result + ";");
  }
  for (const field of messages.get("CodecDeterministicCborValue").field) {
    switch (field.name) {
      case "null_value": add("null", ""); break;
      case "bool_value": add("bool", "value: boolean"); break;
      case "integer_value":
        if (dag) add("int", "value: " + integer);
        for (const name of ["unsigned", "negative"]) add(name, "value: " + integer);
        break;
      case "bytes_value": add("bytes", "value: Uint8Array"); break;
      case "text_value": add("text", "value: string"); break;
      case "array_value": add("array", "value: ReadonlyArray<" + value + ">"); break;
      case "map_value":
        add("mapText", "entries: ReadonlyArray<readonly [string, " + value + "]>");
        if (!dag) {
          add("mapInt", "entries: ReadonlyArray<readonly [bigint, " + value + "]>");
          add("intKey", "value: bigint", "ReallyMeDeterministicCborMapKey");
          add("textKey", "value: string", "ReallyMeDeterministicCborMapKey");
          add("entry", "key: ReallyMeDeterministicCborMapKey, value: " + value, "ReallyMeDeterministicCborMapEntry");
        }
        break;
      default: throw new TypeError("unknown CBOR construction case");
    }
  }
  return "{\n" + methods.join("\n") + "\n  }";
}

export function operationBindings(messages, adapters) {
  const root = "packages/ts/src/proto/generated/";
  const initialize = messages.get("CodecProviderOperationRequest").field.find((field) => field.name === "initialize_wasm");
  if (!initialize || shortName(initialize) !== "CodecWasmInitializeRequest" ||
      !messages.get("CodecProviderOperationResult").field.some((field) =>
        field.number === initialize.number && shortName(field) === "CodecProviderInfo")) {
    throw new TypeError("missing WASM lifecycle operation");
  }
  adapters.push(["wasmProvider", "installReallyMeCodecWasmProvider", "(module: unknown) => void"]);
  for (const dag of [true, false]) {
    adapters.push(["constructCbor", dag ? "ReallyMeDagCbor" : "ReallyMeDeterministicCbor", constructors(messages, dag)]);
  }
  const modules = new Map();
  for (const [module, name, signature] of adapters) {
    if (!modules.has(module)) modules.set(module, []);
    modules.get(module).push([name, signature]);
  }
  modules.get("operationContract").push(["processGeneratedOperationRequest",
    "(request: CodecApiOperationRequest) => CodecApiOperationResult"]);
  modules.get("wasmProvider").push(["requireReallyMeCodecWasmProvider", "() => ReallyMeCodecWasmProvider"]);
  const types = [
    'import type { CodecApiOperationRequest, CodecApiOperationResult } from "./reallyme/codec/v1/codec_pb.js";',
    'import type { ReallyMeCodecWasmProvider } from "./wasm.js";',
    'import { ReallyMeCodecError, type ReallyMePemLabel } from "./sdkContract.js";',
    'import type { ' + [...records.values()].join(", ") + ' } from "./sdkViews.js";',
    'import type { ReallyMeCborValue, ReallyMeDeterministicCborMapEntry, ReallyMeDeterministicCborMapKey, ReallyMeDeterministicCborValue } from "./cborViews.js";',
  ];
  const operations = ['import { bindings } from "./bindings.js";'];
  const ports = [];
  for (const [module, entries] of modules) {
    const name = module[0].toUpperCase() + module.slice(1);
    types.push("", "type " + name + " = Readonly<{",
      ...entries.map(([key, type]) => "  " + key + ": " + type + ";"), "}>;");
    ports.push("  " + module + ": bindOnce<" + name + ">(),");
    operations.push('import "../../' + module + '.js";');
  }
  for (const [module, entries] of modules) {
    if (module === "wasmProvider") continue;
    operations.push("", "export const {", ...entries.filter(([key]) => key !== "processGeneratedOperationRequest").map(([key]) => "  " + key + ","),
      "} = bindings." + module + ".read();");
  }
  return [
    [root + "bindings.ts", types.join("\n") + `

// Each private module supplies its implementations once, during ESM evaluation.
// The public entry point captures only the generated names as immutable exports.
function bindOnce<T extends object>() {
  let implementation: Readonly<T> | undefined;
  return Object.freeze({
    bind(value: T): void {
      if (implementation !== undefined) throw new ReallyMeCodecError("provider-failure");
      implementation = Object.freeze(value);
    },
    read(): Readonly<T> {
      if (implementation === undefined) throw new ReallyMeCodecError("provider-failure");
      return implementation;
    },
  });
}

export const bindings = Object.freeze({
${ports.join("\n")}
});

export const processGeneratedOperationRequest = (request: CodecApiOperationRequest): CodecApiOperationResult =>
  bindings.operationContract.read().processGeneratedOperationRequest(request);
export const requireReallyMeCodecWasmProvider = (): ReallyMeCodecWasmProvider =>
  bindings.wasmProvider.read().requireReallyMeCodecWasmProvider();
`],
    [root + "operations.ts", operations.join("\n") + "\n"],
    [root + "api.ts", `import { bindings } from "./bindings.js";
import "../../wasmProvider.js";
export * as ReallyMeCodec from "./operations.js";
export const { installReallyMeCodecWasmProvider } = bindings.wasmProvider.read();
`],
  ];
}
