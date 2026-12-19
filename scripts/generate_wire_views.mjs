// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";

import { codecLimits } from "./read_codec_limits.mjs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } = require("@bufbuild/protobuf/wkt");

// The streaming budget runs before we can allocate a message. Require one
// unambiguous spelling for all CBOR entry lists, including proto field names.
function admissionPolicy(messages) {
  const names = new Set();
  for (const [name, message] of messages) {
    if (message.nestedType.length || message.field.some(({ type }) =>
      type === Type.FLOAT || type === Type.DOUBLE)) {
      throw new TypeError("wire preflight requires a flat integer-only schema");
    }
    if (!name.endsWith("CborMap")) continue;
    const [list] = message.field;
    const entry = messages.get(name + "Entry");
    if (message.field.length !== 1 || list.label !== Label.REPEATED ||
        list.typeName !== ".reallyme.codec.v1." + name + "Entry" ||
        !/^[a-z][a-z0-9]*$/u.test(list.name) || list.name !== list.jsonName ||
        entry?.field.length !== 2 || !["key", "value"].every((part) =>
          entry.field.some((f) => f.name === part && f.type === Type.MESSAGE && f.label === Label.OPTIONAL))) {
      throw new TypeError("unsupported CBOR map entry shape");
    }
    names.add(list.name);
  }
  if (names.size !== 1) throw new TypeError("ambiguous CBOR map field");
  const [field] = names;
  return `const MAP_LIST_FIELD: &[u8] = b"${field}";

// No field admits a floating-point value. Reject lossy numeric conversions
// before the ProtoJSON runtime can round a fractional or exponential token.
fn invalid_numeric_suffix(byte: u8) -> bool {
    matches!(byte, b'.' | b'e' | b'E')
}`;
}

// Every generated message uses Buffa's own ProtoJSON implementation. Sealing
// this set prevents callers from supplying custom Serde visitors at the wire
// boundary, even when they implement buffa::Message independently.
export function wireViews(file, messages) {
  const implementations = [];
  for (const name of messages.keys()) {
    if (!/^Codec[A-Za-z0-9]+$/u.test(name)) throw new TypeError("invalid codec message");
    implementations.push("    impl Sealed for schema::" + name + " {}");
  }
  if (!implementations.length) throw new TypeError("empty wire contract");
  const api = `${admissionPolicy(messages)}

mod contract {
    use crate::generated::proto::reallyme::codec::v1 as schema;
    pub trait Sealed {}
${implementations.join("\n")}
}

/// A generated codec message with the schema's ProtoJSON representation.
pub trait CodecJsonMessage: contract::Sealed + Message + serde::de::DeserializeOwned {}
impl<M: contract::Sealed + Message + serde::de::DeserializeOwned> CodecJsonMessage for M {}

/// Encode into a wiping buffer with checked allocation and length accounting.
pub fn encode_protobuf<M: Message>(message: &M) -> CodecWireResult<Zeroizing<Vec<u8>>> {
    encode_bounded(message)
}

/// Decode a binary message with the codec allocation and recursion limits.
pub fn decode_protobuf<M: Message>(bytes: &[u8]) -> CodecWireResult<M> {
    decode_protobuf_with_limit(bytes, MAX_CODEC_PROTO_MESSAGE_BYTES)
}

/// Decode generated ProtoJSON after structural preflight and enforce the
/// binary limit as well, since compact input can expand during encoding.
pub fn decode_json<M: CodecJsonMessage>(bytes: &[u8]) -> CodecWireResult<M> {
    validate_json_input(bytes)?;
    let mut deserializer = serde_json::Deserializer::from_slice(bytes);
    deserializer.disable_recursion_limit();
    // Buffa counts repeated containers as well as messages. Use the same
    // structural bound as preflight so full-depth CBOR maps remain valid.
    let depth = u32::try_from(MAX_CODEC_PROTO_JSON_NESTING_DEPTH)
        .map_err(|_| resource_limit_error())?;
    let options = buffa::json::JsonParseOptions::new()
        .recursion_limit(depth)
        .element_memory_limit(MAX_CODEC_PROTO_ELEMENT_MEMORY_BYTES);
    let message = buffa::json::with_json_parse_options(&options, || {
        <M as serde::Deserialize>::deserialize(&mut deserializer)
    }).map_err(|_| malformed_json_error())?;
    deserializer.end().map_err(|_| malformed_json_error())?;
    validate_binary_size(&message)?;
    Ok(message)
}
`;
  const tag = (message, name) => {
    const number = messages.get(message)?.field.find((field) => field.name === name)?.number;
    if (!Number.isSafeInteger(number) || number < 1) throw new TypeError("invalid wire policy field");
    return number;
  };
  const operations = messages.get("CodecApiOperationRequest").field.map(({ name }) =>
    tag("CodecApiOperationRequest", name)).sort((a, b) => a - b);
  const labels = file.enumType.find(({ name }) => name === "CodecPemLabel")?.value
    .filter(({ number }) => number > 0);
  if (!labels?.length || !operations.length) throw new TypeError("empty preflight policy");
  const policy = `/// All operation tags guarded before generated request allocation.
pub const OPERATION_FIELD_NUMBERS: &[u64] = &[${operations.join(", ")}];
/// PEM decode operation tag.
pub const PEM_DECODE_OPERATION_FIELD: u64 = ${tag("CodecApiOperationRequest", "pem_decode")};
/// PEM decode options tag.
pub const PEM_DECODE_OPTIONS_FIELD: u64 = ${tag("CodecPemDecodeRequest", "options")};
/// PEM accepted-label list tag.
pub const PEM_ALLOWED_LABELS_FIELD: u64 = ${tag("CodecPemDecodeOptions", "allowed_labels")};
/// Number of nonzero PEM label values in the schema.
pub const MAX_PEM_ALLOWED_LABELS: usize = ${labels.length};
`;
  const { provider, protobuf, tlv } = codecLimits(file);
  if (!messages.has("CodecApiError") || !messages.has("CodecTlvLimits")) throw new TypeError("missing transport types");
  const transport = `/// Maximum source size across TLV operations.
pub const MAX_CODEC_TLV_INPUT_BYTES: usize = ${tlv.maximumInputBytes};
const _: () = assert!(MAX_CODEC_TLV_INPUT_BYTES == TLV_INPUT_BYTES);
/// Transport budget for structured operations before the TLV source allowance.
pub const MAX_CODEC_PROTO_STRUCTURED_MESSAGE_BYTES: usize =
    max_codec_proto_cbor_message_bytes_const();
/// Binary budget includes both the largest TLV source and the CBOR envelope.
pub const MAX_CODEC_PROTO_MESSAGE_BYTES: usize = larger_transport_limit(
    MAX_CODEC_PROTO_STRUCTURED_MESSAGE_BYTES,
    MAX_CODEC_TLV_INPUT_BYTES.checked_add(CODEC_PROTO_MAX_FIXED_OPERATION_BYTES),
);
/// Maximum encoded error envelope size.
pub const MAX_CODEC_PROTO_ERROR_ENVELOPE_BYTES: usize = ${protobuf.fixedOperationBytes};
/// Repeated-element footprint budget enforced by the protobuf wire decoder.
pub const MAX_CODEC_PROTO_ELEMENT_MEMORY_BYTES: usize = codec_proto_element_memory_bytes();
/// Account for escaped text, base64 expansion and recursive framing.
pub const MAX_CODEC_PROTO_JSON_BYTES: usize = larger_transport_limit(
    max_codec_proto_cbor_json_bytes_const(),
    max_codec_proto_tlv_json_bytes_const(),
);
`;
  return [
    ["crates/proto/src/generated/transport_limits.rs", transport],
    ["crates/proto/src/generated/package.rs", `/// Canonical protobuf package for ReallyMe codec identifiers.
pub const CODEC_PROTO_PACKAGE: &str = "${file.package}";
`],
    ["crates/proto/src/generated/provider_limits.rs", `/// Native ABI version required by SDKs.
pub const CODEC_PROVIDER_ABI_VERSION: u32 = ${provider.abiVersion};
/// Maximum aggregate scalar input size.
pub const MAX_CODEC_PROVIDER_INPUT_BYTES: usize = ${provider.inputBytes};
/// Maximum provider output allocation.
pub const MAX_CODEC_PROVIDER_OUTPUT_BYTES: usize = ${provider.outputBytes};
`],
    ["crates/proto/src/generated/wire_api.rs", api],
    ["crates/proto/src/generated/wire_policy.rs", execFileSync("rustfmt", ["--edition", "2021", "--emit", "stdout"], { input: policy, encoding: "utf8" })],
  ];
}
