// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

export { ReallyMeCodec, installReallyMeCodecWasmProvider } from "./proto/generated/api.js";
export { REALLYME_CODEC_WASM_EXPORTS, type ReallyMeCodecWasmProvider } from "./proto/generated/wasm.js";
export { CodecErrorReason, CodecErrorOrigin } from "./proto/generated/reallyme/codec/v1/codec_pb.js";
export { ReallyMeCodecError, type ReallyMeCodecErrorCode } from "./proto/generated/sdkContract.js";
export {
  ReallyMeDagCbor,
  ReallyMeDeterministicCbor,
  base58btcDecode,
  base58btcEncode,
  base64Decode,
  base64Encode,
  base64urlDecode,
  base64urlDecodeBytes,
  base64urlEncode,
  bindingTypeMatchesCodec,
  bytesToLowerHex,
  canonicalizeJsonText,
  dagCborCodecCode,
  dagCborComputeCid,
  dagCborDecode,
  dagCborEncode,
  dagCborMultihash,
  dagCborSha256ContentHash,
  dagCborVerifyCid,
  dagCborVerifyCidDetails,
  decodePem,
  deterministicCborDecode,
  deterministicCborEncode,
  encodePem,
  isValidCidString,
  lowerHexToBytes,
  multibaseBase58btcEncode,
  multibaseBase32lowerEncode,
  multibaseBase64urlEncode,
  multibaseDecode,
  multicodecLookupPrefix,
  multicodecPrefixForName,
  multicodecStripPrefix,
  multicodecTable,
  multikeyEncode,
  multikeyParse,
  processOperation,
  processOperationJson,
  requireSupportedMulticodec,
  tryParseCid,
  validateKeyBinding,
} from "./proto/generated/operations.js";
export type { ReallyMeKeyMaterialKind, ReallyMeMulticodecTag } from "./proto/generated/sdkContract.js";
export type { ReallyMeMulticodecMetadata, ReallyMeMulticodecLookupResult, ReallyMeMulticodecTable, ReallyMeParsedMultikey } from "./proto/generated/sdkViews.js";
export type { ReallyMePemLabel, ReallyMePemLineEnding } from "./proto/generated/sdkContract.js";
export type { ReallyMePemDecodePolicy, ReallyMePemEncodeOptions, ReallyMePemDocument } from "./proto/generated/sdkViews.js";
export type {
  ReallyMeCborMapEntry,
  ReallyMeCborValue,
  ReallyMeDeterministicCborInteger,
  ReallyMeDeterministicCborMapEntry,
  ReallyMeDeterministicCborMapKey,
  ReallyMeDeterministicCborValue,
} from "./proto/generated/cborViews.js";
export type { ReallyMeDagCborCidVerification } from "./proto/generated/sdkViews.js";
