// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { bindings } from "./proto/generated/bindings.js";
import { create } from "@bufbuild/protobuf";
import type { Message } from "@bufbuild/protobuf";

import { ReallyMeCodecError } from "./errors.js";
import {
  CodecMulticodecLookupPrefixRequestSchema,
  CodecMulticodecPrefixForNameRequestSchema,
  CodecMulticodecTableRequestSchema,
  CodecMultikeyParseRequestSchema,
  CodecApiOperationRequestSchema,
  CodecKeyMaterialKind,
  CodecTag,
} from "./proto/generated/reallyme/codec/v1/codec_pb.js";
import type { CodecApiOperationRequest } from "./proto/generated/reallyme/codec/v1/codec_pb.js";
import {
  clearGeneratedOperationResult,
  processGeneratedOperationRequest,
} from "./operationContract.js";
import {
  ensureBytesInput,
  ensureStringInput,
  ensureStringValue,
  readBooleanOutput,
  readBytesOutput,
  readStringOutput,
  snapshotBoundedBytesInput,
  snapshotProviderBytes,
  withSnapshotBytesInput,
} from "./readOutput.js";
import { requireReallyMeCodecWasmProvider } from "./wasmProvider.js";

import { projectKeyMaterialKind, projectMulticodecTag } from "./proto/generated/sdkContract.js";
export type { ReallyMeKeyMaterialKind, ReallyMeMulticodecTag } from "./proto/generated/sdkContract.js";

import type { ReallyMeMulticodecMetadata, ReallyMeMulticodecLookupResult, ReallyMeMulticodecTable, ReallyMeParsedMultikey } from "./proto/generated/sdkViews.js";
export type { ReallyMeMulticodecMetadata, ReallyMeMulticodecLookupResult, ReallyMeMulticodecTable, ReallyMeParsedMultikey } from "./proto/generated/sdkViews.js";

const MAX_MULTICODEC_TABLE_ENTRIES = 1_024;

const requireNoProviderUnknownFields = (message: Message): void => {
  if (message.$unknown !== undefined && message.$unknown.length !== 0) {
    throw new ReallyMeCodecError("provider-failure");
  }
};

const requireProjectedMetadata = <T>(value: T | undefined): T => {
  if (value === undefined) throw new ReallyMeCodecError("provider-failure");
  return value;
};

const readMulticodecMetadata = (
  value: Message & {
    name: string;
    algorithmName: string;
    tag: CodecTag;
    keyMaterialKind: CodecKeyMaterialKind;
    prefix: Uint8Array;
    fixedLength: number;
    variableLength: boolean;
  },
): ReallyMeMulticodecMetadata => {
  validateMulticodecMetadata(value);
  const metadata = {
    name: value.name,
    alg: value.algorithmName,
    tag: requireProjectedMetadata(projectMulticodecTag(value.tag)),
    keyMaterial: requireProjectedMetadata(projectKeyMaterialKind(value.keyMaterialKind)),
    prefix: snapshotProviderBytes(value.prefix),
  };
  if (value.variableLength || value.fixedLength === 0) {
    return metadata;
  }
  return { ...metadata, expectedKeyLength: value.fixedLength };
};

const validateMulticodecMetadata = (
  value: Message & {
    tag: CodecTag;
    keyMaterialKind: CodecKeyMaterialKind;
    fixedLength: number;
    variableLength: boolean;
  },
): void => {
  requireNoProviderUnknownFields(value);
  // The legacy wire shape has three length states. A variable rule cannot
  // also specify a fixed length; accepting both would discard provider data.
  if (value.variableLength && value.fixedLength !== 0) {
    throw new ReallyMeCodecError("provider-failure");
  }
  requireProjectedMetadata(projectMulticodecTag(value.tag));
  requireProjectedMetadata(projectKeyMaterialKind(value.keyMaterialKind));
};

const base58btcEncode = (bytes: Uint8Array): string => {
  return withSnapshotBytesInput(bytes, (snapshot) =>
    readStringOutput(requireReallyMeCodecWasmProvider().base58btcEncode(snapshot)),
  );
};

const base58btcDecode = (encoded: string): Uint8Array => {
  ensureStringValue(encoded);
  return readBytesOutput(requireReallyMeCodecWasmProvider().base58btcDecode(encoded));
};

const multibaseBase32lowerEncode = (bytes: Uint8Array): string => {
  return withSnapshotBytesInput(bytes, (snapshot) =>
    readStringOutput(requireReallyMeCodecWasmProvider().multibaseBase32lowerEncode(snapshot)),
  );
};

const multibaseBase64urlEncode = (bytes: Uint8Array): string => {
  return withSnapshotBytesInput(bytes, (snapshot) =>
    readStringOutput(requireReallyMeCodecWasmProvider().multibaseBase64urlEncode(snapshot)),
  );
};

const multibaseBase58btcEncode = (bytes: Uint8Array): string => {
  return withSnapshotBytesInput(bytes, (snapshot) =>
    readStringOutput(requireReallyMeCodecWasmProvider().multibaseBase58btcEncode(snapshot)),
  );
};

const multibaseDecode = (encoded: string): Uint8Array => {
  ensureStringInput(encoded);
  return readBytesOutput(requireReallyMeCodecWasmProvider().multibaseDecode(encoded));
};

const multicodecPrefixForName = (
  codecName: string,
): ReallyMeMulticodecMetadata => {
  ensureStringInput(codecName);
  const result = processGeneratedOperationRequest(
    multicodecPrefixForNameRequest(codecName),
  );
  if (result.result.case !== "multicodecPrefixForName") {
    clearGeneratedOperationResult(result);
    throw new ReallyMeCodecError("provider-failure");
  }
  try {
    return readMulticodecMetadata(result.result.value);
  } finally {
    result.result.value.prefix.fill(0);
  }
};

const multicodecPrefixForNameRequest = (
  codecName: string,
) => create(CodecApiOperationRequestSchema, {
    operation: {
      case: "multicodecPrefixForName",
      value: create(CodecMulticodecPrefixForNameRequestSchema, {
        name: codecName,
      }),
    },
  });

const multicodecLookupPrefix = (
  bytes: Uint8Array,
): ReallyMeMulticodecLookupResult => {
  ensureBytesInput(bytes);
  const bytesSnapshot = snapshotBoundedBytesInput(bytes);
  try {
    const operationResult = processGeneratedOperationRequest(
      multicodecLookupPrefixRequest(bytesSnapshot),
    );
    if (operationResult.result.case !== "multicodecLookupPrefix") {
      clearGeneratedOperationResult(operationResult);
      throw new ReallyMeCodecError("provider-failure");
    }
    const result = operationResult.result.value;
    try {
      requireNoProviderUnknownFields(result);
      if (result.metadata === undefined) {
        throw new ReallyMeCodecError("provider-failure");
      }
      return {
        name: result.name,
        prefixLength: result.prefixLength,
        metadata: readMulticodecMetadata(result.metadata),
      };
    } finally {
      result.metadata?.prefix.fill(0);
    }
  } finally {
    bytesSnapshot.fill(0);
  }
};

const multicodecLookupPrefixRequest = (
  bytes: Uint8Array,
): CodecApiOperationRequest => create(CodecApiOperationRequestSchema, {
  operation: {
    case: "multicodecLookupPrefix",
    value: create(CodecMulticodecLookupPrefixRequestSchema, {
      value: bytes,
    }),
  },
});

const multicodecStripPrefix = (bytes: Uint8Array): Uint8Array => {
  return withSnapshotBytesInput(bytes, (snapshot) =>
    readBytesOutput(requireReallyMeCodecWasmProvider().multicodecStripPrefix(snapshot)),
  );
};

const multicodecTable = (): ReallyMeMulticodecTable => {
  const operationResult = processGeneratedOperationRequest(multicodecTableRequest());
  if (operationResult.result.case !== "multicodecTable") {
    clearGeneratedOperationResult(operationResult);
    throw new ReallyMeCodecError("provider-failure");
  }
  const result = operationResult.result.value;
  try {
    requireNoProviderUnknownFields(result);
    if (result.entries.length > MAX_MULTICODEC_TABLE_ENTRIES) {
      throw new ReallyMeCodecError("provider-failure");
    }
    // Validate every entry before making caller-owned byte copies. If one
    // entry is malformed, no earlier prefix copy can become unreachable
    // without an explicit wipe while the generated response is rejected.
    for (const entry of result.entries) {
      validateMulticodecMetadata(entry);
    }
    return { entries: result.entries.map((entry) => readMulticodecMetadata(entry)) };
  } finally {
    for (const entry of result.entries) {
      entry.prefix.fill(0);
    }
  }
};

const multicodecTableRequest = () => create(CodecApiOperationRequestSchema, {
    operation: {
      case: "multicodecTable",
      value: create(CodecMulticodecTableRequestSchema),
    },
  });

const multikeyEncode = (codecName: string, publicKey: Uint8Array): string => {
  ensureStringInput(codecName);
  return withSnapshotBytesInput(publicKey, (snapshot) =>
    readStringOutput(requireReallyMeCodecWasmProvider().multikeyEncode(codecName, snapshot)),
  );
};

const multikeyParse = (multikey: string): ReallyMeParsedMultikey => {
  ensureStringInput(multikey);
  const operationResult = processGeneratedOperationRequest(multikeyParseRequest(multikey));
  if (operationResult.result.case !== "multikeyParse") {
    clearGeneratedOperationResult(operationResult);
    throw new ReallyMeCodecError("provider-failure");
  }
  const result = operationResult.result.value;
  try {
    requireNoProviderUnknownFields(result);
    if (
      result.variablePublicKeyLength !== (result.expectedPublicKeyLength === 0) ||
      (!result.variablePublicKeyLength && result.expectedPublicKeyLength !== result.publicKey.length)
    ) {
      throw new ReallyMeCodecError("provider-failure");
    }
    const parsed = {
      codecName: result.codecName,
      algorithmName: result.algorithmName,
      publicKey: snapshotProviderBytes(result.publicKey),
    };
    if (result.variablePublicKeyLength || result.expectedPublicKeyLength === 0) {
      return parsed;
    }
    return { ...parsed, expectedPublicKeyLength: result.expectedPublicKeyLength };
  } finally {
    result.publicKey.fill(0);
  }
};

const multikeyParseRequest = (
  multikey: string,
) => create(CodecApiOperationRequestSchema, {
    operation: {
      case: "multikeyParse",
      value: create(CodecMultikeyParseRequestSchema, { multikey }),
    },
  });

const bindingTypeMatchesCodec = (
  bindingType: string,
  codecName: string,
): boolean => {
  ensureStringInput(bindingType);
  ensureStringInput(codecName);
  return readBooleanOutput(
    requireReallyMeCodecWasmProvider().bindingTypeMatchesCodec(bindingType, codecName),
  );
};

const validateKeyBinding = (
  bindingType: string,
  algorithm: string | undefined,
  multikey: string,
): void => {
  ensureStringInput(bindingType);
  if (algorithm !== undefined) {
    ensureStringInput(algorithm);
  }
  ensureStringInput(multikey);
  requireVoidProviderOutput(
    requireReallyMeCodecWasmProvider().validateKeyBinding(bindingType, algorithm, multikey),
  );
};

const requireSupportedMulticodec = (codecName: string): string => {
  ensureStringInput(codecName);
  const canonical = requireReallyMeCodecWasmProvider().requireSupportedMulticodec(codecName);
  if (canonical !== codecName) {
    throw new ReallyMeCodecError("provider-failure");
  }
  return codecName;
};

const requireVoidProviderOutput = (value: unknown): void => {
  if (value !== undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
};

bindings.multiformat.bind({
  base58btcEncode,
  base58btcDecode,
  multibaseBase32lowerEncode,
  multibaseBase64urlEncode,
  multibaseBase58btcEncode,
  multibaseDecode,
  multicodecPrefixForName,
  multicodecLookupPrefix,
  multicodecStripPrefix,
  multicodecTable,
  multikeyEncode,
  multikeyParse,
  bindingTypeMatchesCodec,
  validateKeyBinding,
  requireSupportedMulticodec,
});
