// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

// Read only metadata attached to CodecProviderInfo in the Buf descriptor.
// Duplicates and invalid numeric literals must fail before generating any SDK.
export function codecLimits(file) {
  const index = file.messageType.findIndex((message) => message.name === "CodecProviderInfo");
  const location = file.sourceCodeInfo.location.find(({ path }) =>
    path?.length === 2 && path[0] === 4 && path[1] === index);
  const groups = Object.create(null);
  for (const line of (location?.leadingComments ?? "").split("\n")) {
    if (!line.trim().startsWith("limit:")) continue;
    const match = /^limit: ([a-z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*) ([1-9]\d*)$/u.exec(line.trim());
    if (!match) throw new TypeError("invalid provider limit annotation");
    const [, group, key, digits] = match;
    const values = groups[group] ??= Object.create(null);
    const value = Number(digits);
    if (Object.hasOwn(values, key) || !Number.isSafeInteger(value) || value > 0xffff_ffff) {
      throw new TypeError("invalid provider limit");
    }
    values[key] = value;
  }
  if (!groups.provider?.abiVersion || !groups.provider.inputBytes || !groups.provider.outputBytes ||
      groups.provider.inputBytes > groups.provider.outputBytes || !groups.tlv?.maximumInputBytes ||
      !groups.protobuf?.fixedOperationBytes) throw new TypeError("missing provider limits");
  return groups;
}

export function typescriptLimits(file) {
  const { provider, pem, deterministicCbor: c, dagCbor, protobuf: b, tlv } = codecLimits(file);
  const encoded = (bytes) => Math.ceil(bytes / 3) * 4;
  const payload = c.aggregateTextBytes + c.aggregateByteStringBytes;
  const text = c.aggregateTextBytes * b.jsonTextEscapeExpansion;
  const depth = c.nestingDepth * b.messageLayersPerMapDepth + b.messageOuterLayers + b.typescriptExtraRecursionLayers;
  const decimal = (value) => {
    if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError("invalid TypeScript budget");
    return value.toString().replace(/\B(?=(\d{3})+(?!\d))/gu, "_");
  };
  return `export const MAX_CODEC_FFI_INPUT_BYTES = ${decimal(provider.inputBytes)};
export const MAX_CODEC_FFI_OUTPUT_BYTES = ${decimal(provider.outputBytes)};
// Match Rust's default PEM text limit: a one-MiB DER body expands under
// base64 and line wrapping, so armor needs a larger bound than scalar bytes.
export const MAX_CODEC_PEM_INPUT_BYTES = ${decimal(pem.inputBytes)};
const MAX_CODEC_PROTO_SENSITIVE_PAYLOAD_BYTES = ${decimal(payload)};
const MAX_CODEC_PROTO_SEMANTIC_NODES = ${decimal(c.nodes)};
const MAX_CODEC_PROTO_STRUCTURAL_BYTES_PER_NODE = ${decimal(b.structuralBytesPerNode)};
const MAX_CODEC_PROTO_FIXED_OPERATION_BYTES = ${decimal(b.fixedOperationBytes)};
const MAX_CODEC_PROTO_JSON_TEXT_BYTES = ${decimal(text)};
const MAX_CODEC_PROTO_JSON_BYTE_STRING_BYTES = ${decimal(encoded(c.aggregateByteStringBytes))};
const MAX_CODEC_TLV_INPUT_BYTES = ${decimal(tlv.maximumInputBytes)};
const MAX_CODEC_TLV_JSON_PAYLOAD_BYTES = ${decimal(encoded(tlv.maximumInputBytes))};
export const MAX_CODEC_PROTO_MESSAGE_BYTES =
  Math.max(
    MAX_CODEC_PROTO_SENSITIVE_PAYLOAD_BYTES +
      MAX_CODEC_PROTO_SEMANTIC_NODES * MAX_CODEC_PROTO_STRUCTURAL_BYTES_PER_NODE,
    MAX_CODEC_TLV_INPUT_BYTES,
  ) + MAX_CODEC_PROTO_FIXED_OPERATION_BYTES;
export const MAX_CODEC_PROTO_JSON_BYTES =
  Math.max(
    MAX_CODEC_PROTO_JSON_TEXT_BYTES + MAX_CODEC_PROTO_JSON_BYTE_STRING_BYTES +
      MAX_CODEC_PROTO_SEMANTIC_NODES * MAX_CODEC_PROTO_STRUCTURAL_BYTES_PER_NODE,
    MAX_CODEC_TLV_JSON_PAYLOAD_BYTES,
  ) + MAX_CODEC_PROTO_FIXED_OPERATION_BYTES;
export const MAX_CODEC_BOUNDARY_NODES = MAX_CODEC_FFI_INPUT_BYTES;
export const MAX_DETERMINISTIC_CBOR_INPUT_LEN = ${decimal(c.inputBytes)};
export const MAX_DETERMINISTIC_CBOR_OUTPUT_LEN = ${decimal(c.outputBytes)};
export const MAX_DETERMINISTIC_CBOR_NESTING_DEPTH = ${decimal(c.nestingDepth)};
export const MAX_DETERMINISTIC_CBOR_NODES = ${decimal(c.nodes)};
export const MAX_DETERMINISTIC_CBOR_CONTAINER_ENTRIES = ${decimal(c.containerEntries)};
export const MAX_DETERMINISTIC_CBOR_AGGREGATE_TEXT_BYTES = ${decimal(c.aggregateTextBytes)};
export const MAX_DETERMINISTIC_CBOR_AGGREGATE_BYTE_STRING_BYTES = ${decimal(c.aggregateByteStringBytes)};
// A nested map expands to Value -> Map -> MapEntry on the protobuf wire. The
// protobuf-es counts the root message in addition to the wire's five outer
// layers. Depth 64 maps therefore require one more level than Buffa.
export const MAX_DETERMINISTIC_CBOR_PROTO_RECURSION_DEPTH = ${decimal(depth)};
export const DETERMINISTIC_CBOR_U64_MAX = (1n << 64n) - 1n;
export const DETERMINISTIC_CBOR_I64_MIN = -(1n << 63n);
export const DETERMINISTIC_CBOR_NEGATIVE_MAX = -1n;
export const i64Min = DETERMINISTIC_CBOR_I64_MIN;
export const i64Max = (1n << 63n) - 1n;
export const maxDagCborInputLength = ${decimal(dagCbor.inputBytes)};
`;
}
