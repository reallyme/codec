// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { viewFields } from "./read_codec_descriptors.mjs";
import { sdkModels } from "./generate_sdk_views.mjs";
import { swiftScalars } from "./generate_swift_scalars.mjs";

const bytes = "[UInt8]";
const types = new Map([
  ["string", "String"], ["bytes", bytes],
  ["CodecMulticodecSpec", "ReallyMeMulticodecMetadata"],
  ["CodecMulticodecLookupResult", "ReallyMeMulticodecLookupResult"],
  ["CodecMulticodecTableResult", "ReallyMeMulticodecTable"],
  ["CodecMultikeyParseResult", "ReallyMeParsedMultikey"],
  ["CodecDagCborVerifyCidResult", "ReallyMeDagCborCidVerification"],
  ["CodecDeterministicCborValue", "ReallyMeDeterministicCborValue"],
  ["CodecPemDecodeOptions", "ReallyMePemDecodeOptions"],
  ["CodecPemEncodeOptions", "ReallyMePemEncodeOptions"],
  ["CodecPemDecodeResult", "ReallyMePemDocument"],
  ["CodecPemLabel", "ReallyMePemLabel"],
]);

function swiftType(type) {
  if (!types.has(type)) throw new TypeError("unsupported Swift projection " + type);
  return types.get(type);
}

function structured(messages, lowerCamel, operation) {
  const { name, number } = operation;
  const request = operation.typeName.split(".").at(-1);
  const target = messages.get("CodecApiOperationResult").field.find((entry) => entry.number === number && entry.name === name);
  if (!target) throw new TypeError("missing paired Swift result");
  const result = target.typeName.split(".").at(-1);
  const input = messages.get(request);
  const fields = input.field.length ? viewFields(messages, request) : [];
  const args = fields.map(([key, kind]) => {
    const type = swiftType(kind);
    const variable = key === "payload" || key === "encoded" || (key === "value" && kind === "bytes") ? "bytes" : lowerCamel(key);
    const label = fields.length === 1 || key === "pem" ? "_ " : "";
    return label + variable + ": " + type + (kind.endsWith("Options") ? " = " + type + "()" : "");
  });
  const method = name.startsWith("pem_") ? name.slice(4) + "Pem" : lowerCamel(name);
  if (types.has(result)) return { method, args, type: swiftType(result) };
  const payload = viewFields(messages, result);
  if (payload.length !== 1) throw new TypeError("ambiguous Swift result " + result);
  return { method, args, type: swiftType(payload[0][1]) };
}

function parameter(argument) {
  const [name, type] = argument.split(": ");
  const variable = name.replace(/^_ /u, "");
  const label = name === variable ? variable + ": " : "";
  return { variable, label, type };
}

function operationMethod({ method, args, type }) {
  const implementation = "perform" + method[0].toUpperCase() + method.slice(1);
  const call = args.map(parameter).map(({ label, variable }) => label + variable);
  return `    public func ${method}(${args.join(", ")}) throws(ReallyMeCodecError) -> ${type} {
        try ${implementation}(${call.join(", ")})
    }`;
}

// Data overloads have the same ownership boundaries as their byte-array
// counterparts. The two scoped helpers wipe temporary arrays on all exits.
function dataMethod({ method, args, type }) {
  const input = args.map(parameter).find((arg) => arg.type === bytes);
  if (!input && type !== bytes) return [];
  if (method === "base64urlDecodeBytes") return [];
  const parameters = args.map((arg) => {
    if (arg === "bytes: [UInt8]") return "data: Data";
    if (arg === "_ bytes: [UInt8]") return "_ data: Data";
    return arg.replace(bytes, "Data");
  });
  const pass = args.map(parameter).map(({ variable, label, type }) => label + (type === bytes ? "bytes" : variable));
  const suffix = !input || method.startsWith("dagCbor") || method === "encodePem";
  const name = method === "lowerHexToBytes" ? "lowerHexToData" : method + (suffix && type === bytes ? "Data" : "");
  const body = [];
  const closers = [];
  let indent = "        ";
  function scope(call) {
    body.push(indent + call);
    closers.unshift(indent + "}");
    indent += "    ";
  }
  if (input) {
    const variable = input.variable === "bytes" ? "data" : input.variable;
    scope("try withReallyMeDataBytes(" + variable + ") { (bytes) throws(ReallyMeCodecError) in");
  }
  if (type === bytes) scope("try dataResult { () throws(ReallyMeCodecError) in");
  body.push(indent + "try " + method + "(" + pass.join(", ") + ")");
  return [`    public func ${name}(${parameters.join(", ")}) throws(ReallyMeCodecError) -> ${type === bytes ? "Data" : type} {
${[...body, ...closers].join("\n")}
    }`];
}

export function swiftFacade(messages, lowerCamel) {
  const root = "packages/swift/Sources/ReallyMeCodec/Generated/";
  const scalars = [];
  const source = swiftScalars(messages, lowerCamel, (method, args, type) => scalars.push({ method, args, type }));
  const methods = [];
  for (const field of messages.get("CodecApiOperationRequest").field) {
    if (/^(?:multicodec_(?:prefix_for_name|lookup_prefix|table)|multikey_parse|dag_cbor_verify_cid|(?:dag_cbor|deterministic_cbor|pem)_(?:encode|decode))$/u.test(field.name)) {
      methods.push(structured(messages, lowerCamel, field));
    }
  }
  if (!messages.has("CodecApiOperationResponse") || !messages.has("CodecProviderInfo")) {
    throw new TypeError("missing Swift transport contract");
  }
  for (const [method, input] of [["processOperation", "request"], ["processOperationJson", "requestJson"]]) {
    methods.push({ method, args: ["_ " + input + ": " + bytes], type: bytes });
  }
  const accessors = sdkModels(messages, lowerCamel).flatMap(({ name, fields }) =>
    fields.filter(({ swift }) => swift === bytes).map(({ field }) =>
      `extension ${name} {
    public var ${field}Data: Data { Data(${field}) }
}`));
  return [
    [root + "ScalarOperations.swift", source],
    [root + "CodecFacade.swift", `/// Swift facade for codec operations backed by the Rust codec crates.
public struct ReallyMeCodec: Sendable {
    let provider: ReallyMeCodecRustCAbiProvider

    /// Use the provider linked through the SwiftPM binary target.
    public init() throws(ReallyMeCodecError) {
        #if REALLYME_CODEC_LINKED_FFI
            provider = try ReallyMeCodecRustCAbiProvider()
        #else
            throw ReallyMeCodecError.providerUnavailable
        #endif
    }

    public init(rustCAbiLibrary: ReallyMeCodecRustCAbiLibrary) throws(ReallyMeCodecError) {
        provider = try ReallyMeCodecRustCAbiProvider(library: rustCAbiLibrary)
    }

${methods.map(operationMethod).join("\n\n")}
}
`],
    [root + "DataOperations.swift", `import Foundation

${accessors.join("\n\n")}

extension ReallyMeCodec {
${[...scalars, ...methods].flatMap(dataMethod).join("\n\n")}
}
`],
  ];
}
