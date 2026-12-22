// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";
import { codecLimits } from "./read_codec_limits.mjs";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } = require("@bufbuild/protobuf/wkt");

// Keep the native failure type with its implementation. Request parameters
// and result ownership come from the paired request and result descriptors.
const scalars = new Map([
  ["base64_encode", ["encode_base64"]],
  ["base64_decode", ["decode_base64", "Base64Error"]],
  ["base64url_encode", ["encode_base64url"]],
  ["base64url_decode", ["decode_base64url", "Base64UrlError"]],
  ["lower_hex_encode", ["encode_lower_hex"]],
  ["lower_hex_decode", ["decode_lower_hex", "HexError"]],
  ["base58btc_encode", ["encode_base58btc", "Base58Error"]],
  ["base58btc_decode", ["decode_base58btc", "Base58Error"]],
  ["multibase_base58btc_encode", ["encode_multibase_base58btc", "Base58Error"]],
  ["multibase_base64url_encode", ["encode_multibase_base64url", "MultibaseError"]],
  ["multibase_base32lower_encode", ["encode_multibase_base32lower", "MultibaseError"]],
  ["multibase_decode", ["decode_multibase", "MultibaseError"]],
  ["multikey_encode", ["encode_multikey", "MultikeyError"]],
  ["multikey_parse", ["parse_multikey_value", "MultikeyError"]],
  ["binding_type_matches_codec", ["binding_matches_codec"]],
  ["validate_key_binding", ["validate_encoded_binding", "MultikeyError"]],
  ["dag_cbor_compute_cid", ["compute_dag_cbor_cid", "ScalarOperationError"]],
  ["dag_cbor_multihash", ["dag_cbor_multihash_value", "ScalarOperationError"]],
  ["dag_cbor_sha256_content_hash", ["dag_cbor_content_hash", "ScalarOperationError"]],
  ["try_parse_cid", ["parse_cid"]],
  ["is_valid_cid_string", ["valid_cid"]],
  ["dag_cbor_codec_code", ["dag_cbor_codec_code"]],
  ["canonicalize_json", ["canonicalize_json", "JcsError"]],
]);

function scalarBindings(file, messages) {
  const results = new Map([
    ["CodecTextResult", "String"], ["CodecBoolResult", "bool"], ["CodecEmptyResult", "()"],
    ["CodecOptionalTextResult", "Option<String>"], ["CodecMultikeyParseResult", "ParsedMultikey"],
    ["CodecUint32Result", "u32"], ["CodecBytesResult", "Vec<u8>"],
  ]);
  const code = codecLimits(file).dagCbor.codec;
  const requests = messages.get("CodecApiOperationRequest");
  const responses = messages.get("CodecApiOperationResult");
  const limit = file.enumType.find((item) => item.name === "CodecErrorReason")?.value
    .find((item) => item.name === "CODEC_ERROR_REASON_BASE_INPUT_TOO_LARGE");
  if (!limit || !code) throw new TypeError("missing scalar policy");
  const lines = [`/// Native rejection before constructing a scalar request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum ScalarOperationError {
    /// ${limit.name}.
    #[error("scalar operation input too large")]
    InputTooLarge,
}
`];
  for (const [name, [fn, error]] of scalars) {
    const request = requests.field.find((field) => field.name === name);
    const response = responses.field.find((field) => field.name === name && field.number === request?.number);
    const payload = messages.get(request?.typeName.split(".").at(-1));
    let result = results.get(response?.typeName.split(".").at(-1));
    if (!payload || !result) throw new TypeError("invalid scalar operation " + name);
    const args = [...payload.field].sort((a, b) => a.number - b.number).map((field) => {
      if (field.label !== Label.OPTIONAL || (Object.hasOwn(field, "oneofIndex") && !field.proto3Optional) ||
          ![Type.STRING, Type.BYTES].includes(field.type)) throw new TypeError("invalid borrowed scalar");
      const type = field.type === Type.STRING ? "&str" : "&[u8]";
      return [field.name, field.proto3Optional ? "Option<" + type + ">" : type];
    });
    if (result === "Vec<u8>") {
      if (name === "dag_cbor_multihash") result = "DagCborMultihash";
      if (name === "dag_cbor_sha256_content_hash") result = "ContentHash";
    }
    const params = args.map(([, type]) => type).join(", ");
    if (name === "dag_cbor_codec_code") {
      lines.push(`/// Registered DAG-CBOR code.\npub fn ${fn}() -> u32 {\n    ${code}\n}\n`);
      continue;
    }
    const output = error ? "Result<" + result + ", " + error + ">" : result;
    lines.push(`const _: fn(${params}) -> ${output} = self::${fn};`);
  }
  return lines.join("\n");
}

function dispatch(messages) {
  const response = messages.get("CodecApiOperationResponse");
  if (response.oneofDecl.length !== 1 || response.field.length !== 2 ||
      !["CodecApiOperationResult", "CodecApiError"].every((type, index) =>
        response.field.some((field) => field.number === index + 1 && field.oneofIndex === 0 &&
          field.typeName === ".reallyme.codec.v1." + type))) throw new TypeError("invalid operation outcome");
  return ["process_operation_response", "process_operation_response_json", "resource_limit_operation_response"]
    .map((fn, index) => `const _: fn(${index === 2 ? "" : "&[u8]"}) -> Zeroizing<Vec<u8>> = self::${fn};\n`).join("");
}

export function rustBindings(file, messages) {
  return [
    ["crates/codec/src/generated/scalars.rs", scalarBindings(file, messages)],
    ["crates/codec/src/generated/dispatch.rs", dispatch(messages)],
  ];
}
