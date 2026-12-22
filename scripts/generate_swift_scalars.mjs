// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } =
  require("@bufbuild/protobuf/wkt");
const returns = new Map([
  ["CodecTextResult", ["String", "payload.value"]],
  ["CodecBytesResult", ["[UInt8]", "Array(payload.value)"]],
  ["CodecBoolResult", ["Bool", "payload.value"]],
  ["CodecUint32Result", ["UInt32", "payload.value"]],
  ["CodecEmptyResult", ["Void", undefined]],
  ["CodecOptionalTextResult", ["String?", "payload.hasValue ? payload.value.value : nil"]],
]);

function argument(field, lowerCamel) {
  const text = field.type === Type.STRING;
  if (field.label !== Label.OPTIONAL || (!text && field.type !== Type.BYTES) ||
      (Object.hasOwn(field, "oneofIndex") && !field.proto3Optional)) throw new TypeError("unsupported Swift input");
  const property = lowerCamel(field.name);
  const value = property === "value" ? (text ? "text" : "bytes") : property;
  if (field.proto3Optional && property !== "algorithm") throw new TypeError("unsupported Swift presence");
  const assignment = "request." + property + " = ";
  return {
    parameter: (property === "value" ? "_ " : "") + value + ": " +
      (text ? "String" : "[UInt8]") + (field.proto3Optional ? "?" : ""),
    length: field.proto3Optional ? value + "?.utf8.count ?? 0" : value + (text ? ".utf8.count" : ".count"),
    statements: field.proto3Optional ? [
      'if algorithm == "" { throw ReallyMeCodecError.invalidInput }',
      "if let algorithm { request.algorithm = algorithm }",
    ] : text ? [assignment + value] : [assignment + "Data(" + value + ")",
      "defer { ReallyMeCodecMemory.clearDataField(&request, \\." + property + ") }"],
  };
}

export function swiftScalars(messages, lowerCamel, visit) {
  const lines = ["import Foundation", "", "extension ReallyMeCodec {"];
  const results = messages.get("CodecApiOperationResult").field;
  for (const operation of messages.get("CodecApiOperationRequest").field) {
    const { name, number } = operation;
    const input = operation.typeName.split(".").at(-1);
    if (!["CodecEmptyRequest", "CodecTextRequest", "CodecBytesRequest", "CodecMultikeyEncodeRequest",
      "CodecBindingTypeMatchesCodecRequest", "CodecValidateKeyBindingRequest"].includes(input)) continue;
    const target = results.find((field) => field.name === name && field.number === number);
    const output = returns.get(target?.typeName.split(".").at(-1));
    if (!output) throw new TypeError("unsupported Swift result");
    const [type, expression] = output;
    const args = messages.get(input).field.map((field) => argument(field, lowerCamel));
    const method = name === "lower_hex_encode" ? "bytesToLowerHex" :
      name === "lower_hex_decode" ? "lowerHexToBytes" : lowerCamel(name);
    visit?.(method, args.map((arg) => arg.parameter), type);
    const branch = lowerCamel(name).replace("64url", "64URL").replace(/[0-9][a-z]/gu, pair => pair.toUpperCase());
    if (name === "require_supported_multicodec") lines.push("    @discardableResult");
    lines.push("    public func " + method + "(" + args.map((arg) => arg.parameter).join(", ") +
      ") throws(ReallyMeCodecError)" + (expression ? " -> " + type : "") + " {");
    if (args.length) lines.push("        try requireBoundaryAggregate([" + args.map((arg) => arg.length).join(", ") +
      "], maxFfiInputLength: provider.ffiInputLimit)");
    lines.push("        " + (args.length ? "var" : "let") + " request = ReallyMeProto" + input + "()",
      ...args.flatMap((arg) => arg.statements.map((line) => "        " + line)),
      "        var response = try withOwnedBytes(",
      "            operationRequest(." + branch + "(request), maxFfiInputLength: maxOperationRequestBytes)",
      "        ) { (bytes) throws(ReallyMeCodecError) in",
      "            try processGeneratedOperation(request: bytes)", "        }",
      "        guard case ." + branch + "(" + (type === "[UInt8]" ? "var" : "let") + " payload)? = response.result else {",
      "            clearUnexpectedOperationResult(&response)",
      "            throw ReallyMeCodecError.providerFailure", "        }");
    if (type === "[UInt8]") lines.push("        response.result = nil",
      "        defer { ReallyMeCodecMemory.clearDataField(&payload, \\.value) }");
    lines.push("        guard payload.unknownFields.data.isEmpty else { throw ReallyMeCodecError.providerFailure }");
    if (type === "String?") lines.push("        if payload.hasValue && !payload.value.unknownFields.data.isEmpty {",
      "            throw ReallyMeCodecError.providerFailure", "        }");
    if (expression) lines.push("        return " + expression);
    lines.push("    }", "");
  }
  if (lines.length === 3) throw new TypeError("missing Swift scalar operations");
  lines.pop();
  lines.push("}", "");
  return lines.join("\n");
}
