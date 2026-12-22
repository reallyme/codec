// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  array,
  assert as assertProperty,
  bigInt,
  boolean,
  constant,
  constantFrom,
  dictionary,
  double,
  letrec,
  oneof,
  option,
  property,
  record,
  string,
  uint8Array,
} from "fast-check";
import * as wasm from "../dist/wasm/reallyme_codec_wasm.js";
import {
  REALLYME_CODEC_WASM_EXPORTS,
  ReallyMeCodec,
  ReallyMeCodecError,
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
  deterministicCborDecode,
  deterministicCborEncode,
  decodePem,
  encodePem,
  installReallyMeCodecWasmProvider,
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
} from "../dist/index.js";
import {
  CodecDagCborDecodeRequestSchema,
  CodecDagCborDecodeResultSchema,
  CodecDagCborEncodeRequestSchema,
  CodecDagCborEncodeResultSchema,
  CodecDeterministicCborEncodeRequestSchema,
  CodecDeterministicCborValueSchema,
  CodecErrorReason,
  CodecMulticodecPrefixForNameRequestSchema,
  CodecApiOperationRequestSchema,
  CodecApiOperationResponseSchema,
} from "../dist/proto.js";
import {
  MAX_CODEC_FFI_INPUT_BYTES,
  MAX_CODEC_PEM_INPUT_BYTES,
  utf8ByteLength,
  writeUtf8,
  MAX_CODEC_PROTO_JSON_BYTES,
  MAX_CODEC_PROTO_MESSAGE_BYTES,
} from "../dist/boundary.js";
import {
  readIndependentBoundedBytesOutput,
  readStringProperty,
} from "../dist/readOutput.js";
import {
  clearGeneratedOperationResult,
  processGeneratedOperationRequest,
} from "../dist/operationContract.js";
import { serializeExactBinary } from "../dist/serializeExactBinary.js";
import {
  CodecDagCborVerifyCidRequestSchema,
  CodecDeterministicCborArraySchema,
  CodecDeterministicCborBoolSchema,
  CodecDeterministicCborBytesSchema,
  CodecDeterministicCborIntegerSchema,
  CodecDeterministicCborMapEntrySchema,
  CodecDeterministicCborMapKeySchema,
  CodecDeterministicCborMapSchema,
  CodecDeterministicCborNegativeIntegerSchema,
  CodecDeterministicCborNullSchema,
  CodecDeterministicCborTextSchema,
  CodecDeterministicCborUnsignedIntegerSchema,
  CodecDeterministicCborDecodeRequestSchema,
  CodecMulticodecLookupPrefixRequestSchema,
  CodecMulticodecTableRequestSchema,
  CodecMultikeyParseRequestSchema,
  CodecPemDecodeOptionsSchema,
  CodecPemDecodeRequestSchema,
  CodecPemEncodeOptionsSchema,
  CodecPemEncodeRequestSchema,
  CodecPemLabel,
  CodecPemLineEnding,
} from "../dist/proto/generated/reallyme/codec/v1/codec_pb.js";

const wasmBytes = readFileSync(
  new URL("../dist/wasm/reallyme_codec_wasm_bg.wasm", import.meta.url),
);
const codecVectorManifest = JSON.parse(
  readFileSync(
    new URL("../../../vectors/codec-vectors.json", import.meta.url),
    "utf8",
  ),
);
assert.equal(codecVectorManifest.schemaVersion, 2);
const codecVectors = codecVectorManifest.vectors;
const deterministicCborVectors = codecVectorManifest.deterministicCbor;

wasm.initSync({ module: wasmBytes });
assert.throws(
  () => installReallyMeCodecWasmProvider({ ...wasm }),
  (error) => error instanceof ReallyMeCodecError && error.code === "provider-failure",
);
installReallyMeCodecWasmProvider(wasm);

test("provider internals are absent from the public package exports", async () => {
  const publicApi = await import("../dist/index.js");
  assert.equal(Object.hasOwn(publicApi, "requireReallyMeCodecWasmProvider"), false);
});

test("CBOR byte input never invokes a caller-owned slice method", () => {
  const value = Uint8Array.of(0x01, 0x02);
  let sliceCalled = false;
  Object.defineProperty(value, "slice", {
    value: () => {
      sliceCalled = true;
      return Uint8Array.of(0xff);
    },
  });
  const encoded = dagCborEncode({ type: "bytes", value });
  assert.deepEqual(encoded, Uint8Array.of(0x42, 0x01, 0x02));
  assert.equal(sliceCalled, false);
  encoded.fill(0);
});

const hasOnlyUnicodeScalars = (value) => {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      if (index + 1 >= value.length) {
        return false;
      }
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        return false;
      }
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return false;
    }
  }
  return true;
};

const jsonStringArbitrary = string({ maxLength: 16 })
  .filter(hasOnlyUnicodeScalars);

const jsonValueArbitrary = letrec((tie) => ({
  value: oneof(
    constant(null),
    boolean(),
    double({
      min: -1_000_000,
      max: 1_000_000,
      noDefaultInfinity: true,
      noNaN: true,
    }),
    jsonStringArbitrary,
    array(tie("value"), { maxLength: 4 }),
    dictionary(jsonStringArbitrary, tie("value"), { maxKeys: 4 }),
  ),
})).value;

const bytes = (...values) => Uint8Array.from(values);
const hex = (value) => Buffer.from(value).toString("hex");
const bytesFromHex = (value) => {
  if (typeof value !== "string" || !/^(?:[0-9a-fA-F]{2})*$/.test(value)) {
    throw new TypeError("invalid hex fixture");
  }
  return Uint8Array.from(Buffer.from(value, "hex"));
};
const utf8 = (value) => new TextEncoder().encode(value);
const dagCborVectorValue = () => ({
  type: "map",
  value: [
    { key: "b", value: { type: "int", value: 2 } },
    { key: "a", value: { type: "string", value: "one" } },
    { key: "bytes", value: { type: "bytes", value: bytes(0, 1, 2) } },
  ],
});

const assertCodecError = (operation, code) => {
  assert.throws(
    operation,
    (error) => error instanceof ReallyMeCodecError && error.code === code,
  );
};

const assertWasmError = (operation, code) => {
  assert.throws(operation, (error) => error === code);
};

const deterministicFixtureInteger = (value) => {
  if (Object.hasOwn(value, "unsigned")) {
    return { type: "unsigned", value: BigInt(value.unsigned) };
  }
  if (Object.hasOwn(value, "negative")) {
    return { type: "negative", value: BigInt(value.negative) };
  }
  throw new TypeError("invalid deterministic-CBOR integer fixture");
};

const deterministicFixtureMapKey = (value) => {
  if (Object.hasOwn(value, "integer")) {
    return { type: "integer", value: deterministicFixtureInteger(value.integer) };
  }
  if (Object.hasOwn(value, "text")) {
    return { type: "text", value: value.text };
  }
  throw new TypeError("invalid deterministic-CBOR map-key fixture");
};

const deterministicFixtureValue = (value) => {
  if (Object.hasOwn(value, "unsigned") || Object.hasOwn(value, "negative")) {
    return { type: "integer", value: deterministicFixtureInteger(value) };
  }
  if (Object.hasOwn(value, "text")) {
    return { type: "text", value: value.text };
  }
  if (Object.hasOwn(value, "bytes")) {
    return {
      type: "bytes",
      value: Uint8Array.from(Buffer.from(value.bytes, "base64")),
    };
  }
  if (Object.hasOwn(value, "bool")) {
    return { type: "bool", value: value.bool };
  }
  if (Object.hasOwn(value, "null")) {
    return { type: "null" };
  }
  if (Object.hasOwn(value, "array")) {
    return { type: "array", value: value.array.map(deterministicFixtureValue) };
  }
  if (Object.hasOwn(value, "map")) {
    return {
      type: "map",
      value: value.map.map((entry) => ({
        key: deterministicFixtureMapKey(entry.key),
        value: deterministicFixtureValue(entry.value),
      })),
    };
  }
  throw new TypeError("invalid deterministic-CBOR value fixture");
};

test("WASM initialization refuses bytes other than the packaged module", async () => {
  // A query string gives a fresh, uninitialized instance of the same glue.
  const freshGlue = async (tag) =>
    import(new URL(`../dist/wasm/reallyme_codec_wasm.js?${tag}`, import.meta.url).href);

  const tampered = Uint8Array.from(wasmBytes);
  tampered[tampered.length - 1] ^= 0x01;
  const syncGlue = await freshGlue("sync-tampered");
  assert.throws(() => syncGlue.initSync({ module: tampered }), /do not match/u);
  assert.throws(
    () => syncGlue.initSync({ module: new WebAssembly.Module(wasmBytes) }),
    /supplied as bytes/u,
  );

  const asyncGlue = await freshGlue("async-tampered");
  await assert.rejects(asyncGlue.default({ module_or_path: tampered }), /do not match/u);

  const pinnedGlue = await freshGlue("pinned");
  pinnedGlue.initSync({ module: Uint8Array.from(wasmBytes) });
  assert.equal(pinnedGlue.dagCborCodecCode(), 0x71);
});

test("WASM exports match the TypeScript provider contract", () => {
  for (const name of REALLYME_CODEC_WASM_EXPORTS) {
    assert.equal(typeof wasm[name], "function", name);
  }
});

test("superseded direct WASM structured result exports are absent", () => {
  for (const name of [
    "multicodecPrefixForName",
    "multicodecLookupPrefix",
    "multicodecTable",
    "multikeyParse",
    "dagCborVerifyCid",
    "pemDecode",
  ]) {
    assert.equal(Object.hasOwn(wasm, name), false, name);
  }
});

test("WASM provider installation fails closed after the first install", () => {
  assertCodecError(() => installReallyMeCodecWasmProvider(wasm), "provider-failure");
});

test("protobuf envelope validation rejects shared and invalid provider storage", () => {
  const shared = new Uint8Array(8).fill(0x5a);
  assertCodecError(
    () => readIndependentBoundedBytesOutput(shared.subarray(4), shared.subarray(0, 4), 8),
    "provider-failure",
  );
  assert.deepEqual(shared, new Uint8Array(8).fill(0x5a));

  const oversized = new Uint8Array(9).fill(0xa5);
  assertCodecError(
    () => readIndependentBoundedBytesOutput(oversized, new Uint8Array([1]), 8),
    "provider-failure",
  );
  assert.deepEqual(oversized, new Uint8Array(9));
  assertCodecError(
    () => readIndependentBoundedBytesOutput(new Uint8Array(), new Uint8Array([1]), 8),
    "provider-failure",
  );
});

test("provider output validation rejects accessors without invoking them", () => {
  let getterInvoked = false;
  const output = Object.defineProperty({}, "value", {
    enumerable: true,
    get() {
      getterInvoked = true;
      return "provider-controlled";
    },
  });
  assertCodecError(() => readStringProperty(output, "value"), "provider-failure");
  assert.equal(getterInvoked, false);
});

test("byte boundaries reject proxy-wrapped typed arrays before length reads", () => {
  const proxied = new Proxy(Uint8Array.of(0xff), {});
  assertCodecError(() => base64Encode(proxied), "invalid-input");
  assertCodecError(() => processOperation(proxied), "invalid-input");
  assertCodecError(() => decodePem(proxied), "invalid-input");
  assertCodecError(() => deterministicCborDecode(proxied), "invalid-input");

  const forged = new DataView(new ArrayBuffer(1));
  Object.defineProperty(forged, Symbol.toStringTag, {
    configurable: true,
    value: "Uint8Array",
  });
  assertCodecError(() => base58btcEncode(forged), "invalid-input");
  assertCodecError(() => multicodecStripPrefix(forged), "invalid-input");

  // A DataView with a swapped prototype passes instanceof and the prototype
  // check; its brand does not, so every byte API must fail with a typed error.
  const disguised = Object.setPrototypeOf(new DataView(new ArrayBuffer(1)), Uint8Array.prototype);
  const looksLike = Object.create(Uint8Array.prototype);
  for (const input of [disguised, looksLike]) {
    for (const call of [
      () => base64Encode(input),
      () => processOperation(input),
      () => decodePem(input),
      () => dagCborDecode(input),
      () => deterministicCborDecode(input),
      () => dagCborComputeCid(input),
    ]) {
      assertCodecError(call, "invalid-input");
    }
  }
});

test("byte boundaries reject shadowed metadata and species without executing getters", () => {
  for (const property of ["constructor", "length", "byteLength", "byteOffset", "buffer", "subarray"]) {
    let getterInvoked = false;
    const input = Uint8Array.of(0xa5);
    Object.defineProperty(input, property, {
      get() {
        getterInvoked = true;
        throw new Error("untrusted getter must not run");
      },
    });
    assertCodecError(() => base64Encode(input), "invalid-input");
    assertCodecError(() => processOperation(input), "invalid-input");
    assert.equal(getterInvoked, false);
    assert.equal(input[0], 0xa5);
  }
  const hiddenLength = new Uint8Array(MAX_CODEC_PROTO_MESSAGE_BYTES + 1);
  Object.defineProperty(hiddenLength, "length", { value: 0 });
  assertCodecError(() => processOperation(hiddenLength), "invalid-input");
});

test("byte boundaries reject substituted subarray contents and preserve ordinary views", () => {
  const forged = Uint8Array.of(0xa5);
  Object.defineProperty(forged, "subarray", {
    value() { return Uint8Array.of(0x00); },
  });
  assertCodecError(() => base64Encode(forged), "invalid-input");
  assert.equal(forged[0], 0xa5);

  const backing = Uint8Array.of(0x00, 0xa5, 0xff);
  const view = backing.subarray(1, 2);
  Object.defineProperty(view, "applicationMetadata", { value: "harmless" });
  Object.defineProperty(view, "constructor", { value: Uint8Array });
  assert.equal(base64Encode(view), "pQ==");
  assert.equal(base64Encode(new Uint8Array(backing.buffer, 1, 0)), "");
  assert.deepEqual(backing, Uint8Array.of(0x00, 0xa5, 0xff));
});

test("detached scalar inputs never poison later WASM calls", () => {
  const detached = Uint8Array.of(0x12, 0x34);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  const operations = [
    () => base64Encode(detached),
    () => base64urlEncode(detached),
    () => bytesToLowerHex(detached),
    () => base58btcEncode(detached),
    () => multibaseBase64urlEncode(detached),
    () => multibaseBase58btcEncode(detached),
    () => multicodecStripPrefix(detached),
    () => multikeyEncode("ed25519-pub", detached),
  ];
  for (let attempt = 0; attempt < 1_100; attempt += 1) {
    assertCodecError(operations[attempt % operations.length], "invalid-input");
  }
  assert.equal(base64Encode(Uint8Array.of(0x12)), "Eg==");
});

test("raw WASM byte calls catch detached views without poisoning the instance", () => {
  const detached = Uint8Array.of(0x12);
  structuredClone(detached.buffer, { transfer: [detached.buffer] });
  for (let attempt = 0; attempt < 1_100; attempt += 1) {
    assertWasmError(() => wasm.base64Encode(detached), "invalid-input");
  }
  assert.equal(wasm.base64Encode(Uint8Array.of(0x12)), "Eg==");
});

test("raw WASM nullish byte calls fail without exhausting the instance", () => {
  for (let attempt = 0; attempt < 1_100; attempt += 1) {
    assertWasmError(() => wasm.base64Encode(null), "invalid-input");
    assertWasmError(() => wasm.base64Encode(undefined), "invalid-input");
  }
  // Exercise each invalid brand independently of the nullish-input loop.
  // Repeating more than the initial externref capacity catches leaked handles.
  const forgedViews = [
    Object.setPrototypeOf(new DataView(new ArrayBuffer(1)), Uint8Array.prototype),
    Object.create(Uint8Array.prototype),
    new Proxy(Uint8Array.of(0x12), {}),
    Object.setPrototypeOf(new Uint16Array([0x0102]), Uint8Array.prototype),
    Object.setPrototypeOf(new Int8Array([-1]), Uint8Array.prototype),
  ];
  for (let attempt = 0; attempt < 1_200; attempt += 1) {
    const forged = forgedViews[attempt % forgedViews.length];
    assertWasmError(() => wasm.base64Encode(forged), "invalid-input");
  }
  for (const property of ["constructor", "length", "byteLength", "byteOffset", "buffer", "subarray"]) {
    let invoked = false;
    const shadowed = Uint8Array.of(0x12);
    Object.defineProperty(shadowed, property, {
      get() { invoked = true; throw new Error("shadowed metadata must not be read"); },
    });
    assertWasmError(() => wasm.base64Encode(shadowed), "invalid-input");
    assert.equal(invoked, false);
  }
  assert.equal(wasm.base64Encode(Uint8Array.of(0x12)), "Eg==");
});

test("depth-64 map responses are accepted by both CBOR profiles", () => {
  const deterministic = new Uint8Array(129);
  const dag = new Uint8Array(129);
  for (let depth = 0; depth < 64; depth += 1) {
    deterministic[depth * 2] = 0xa1;
    deterministic[depth * 2 + 1] = 0x00;
    dag[depth * 2] = 0xa1;
    dag[depth * 2 + 1] = 0x60;
  }
  deterministic[128] = 0x00;
  dag[128] = 0x00;
  assert.deepEqual(deterministicCborEncode(deterministicCborDecode(deterministic)), deterministic);
  assert.deepEqual(dagCborEncode(dagCborDecode(dag)), dag);
});

test("ReallyMeCodec object exposes every codec family", () => {
  assert.deepEqual(
    Object.keys(ReallyMeCodec).sort(),
    [
      "base58btcDecode",
      "base58btcEncode",
      "base64Decode",
      "base64Encode",
      "base64urlDecode",
      "base64urlDecodeBytes",
      "base64urlEncode",
      "bindingTypeMatchesCodec",
      "bytesToLowerHex",
      "canonicalizeJsonText",
      "ReallyMeDagCbor",
      "ReallyMeDeterministicCbor",
      "dagCborCodecCode",
      "dagCborComputeCid",
      "dagCborDecode",
      "dagCborEncode",
      "dagCborMultihash",
      "dagCborSha256ContentHash",
      "dagCborVerifyCid",
      "dagCborVerifyCidDetails",
      "deterministicCborDecode",
      "deterministicCborEncode",
      "decodePem",
      "encodePem",
      "isValidCidString",
      "lowerHexToBytes",
      "multibaseBase58btcEncode",
      "multibaseBase32lowerEncode",
      "multibaseBase64urlEncode",
      "multibaseDecode",
      "multicodecLookupPrefix",
      "multicodecPrefixForName",
      "multicodecStripPrefix",
      "multicodecTable",
      "multikeyEncode",
      "multikeyParse",
      "processOperation",
      "processOperationJson",
      "requireSupportedMulticodec",
      "tryParseCid",
      "validateKeyBinding",
    ].sort(),
  );
});

test("shared codec vector suite covers TypeScript public methods", () => {
  const baseInput = bytesFromHex(codecVectors.baseInputHex);
  assert.equal(base64Encode(baseInput), codecVectors.base64Padded);
  assert.deepEqual(base64Decode(codecVectors.base64Padded), baseInput);
  assert.equal(base64urlEncode(baseInput), codecVectors.base64urlUnpadded);
  assert.deepEqual(base64urlDecode(codecVectors.base64urlUnpadded), baseInput);
  assert.deepEqual(base64urlDecodeBytes(utf8(codecVectors.base64urlUnpadded)), baseInput);
  assert.equal(bytesToLowerHex(baseInput), codecVectors.lowerHex);
  assert.deepEqual(lowerHexToBytes(codecVectors.lowerHex), baseInput);
  assert.equal(base58btcEncode(baseInput), codecVectors.base58btcEncoded);
  assert.deepEqual(base58btcDecode(codecVectors.base58btcEncoded), baseInput);

  const publicKey = bytesFromHex(codecVectors.publicKeyHex);
  const prefixed = bytesFromHex(codecVectors.ed25519PrefixedPublicKeyHex);
  assert.equal(base58btcEncode(publicKey), codecVectors.publicKeyBase58btc);
  assert.equal(multibaseBase58btcEncode(publicKey), codecVectors.publicKeyMultibaseBase58btc);
  assert.equal(multibaseBase64urlEncode(publicKey), codecVectors.publicKeyMultibaseBase64url);
  assert.deepEqual(multibaseDecode(codecVectors.publicKeyMultibaseBase58btc), publicKey);
  assert.deepEqual(multibaseDecode(codecVectors.publicKeyMultibaseBase64url), publicKey);

  const metadata = multicodecPrefixForName(codecVectors.ed25519CodecName);
  assert.equal(metadata.name, codecVectors.ed25519CodecName);
  assert.equal(metadata.alg, codecVectors.ed25519AlgorithmName);
  assert.equal(metadata.tag, codecVectors.ed25519Tag);
  assert.equal(metadata.keyMaterial, codecVectors.ed25519KeyMaterial);
  assert.equal(metadata.expectedKeyLength, codecVectors.ed25519ExpectedKeyLength);
  assert.equal(hex(metadata.prefix), codecVectors.ed25519PrefixHex);

  const lookup = multicodecLookupPrefix(prefixed);
  assert.equal(lookup.name, codecVectors.ed25519CodecName);
  assert.deepEqual(multicodecStripPrefix(prefixed), publicKey);
  assertCodecError(() => multicodecStripPrefix(Uint8Array.of(0x99, 0x01, 0x01)), "unsupported-codec");
  assertCodecError(
    () => multicodecStripPrefix(Uint8Array.of(0x80, 0x26, ...publicKey)),
    "unsupported-codec",
  );
  assertCodecError(() => multicodecStripPrefix(prefixed.subarray(0, prefixed.length - 1)), "unsupported-codec");
  assert.ok(multicodecTable().entries.some((entry) => entry.name === codecVectors.multicodecTableRequiredName));

  assert.equal(
    multikeyEncode(codecVectors.ed25519CodecName, publicKey),
    codecVectors.ed25519Multikey,
  );
  const parsed = multikeyParse(codecVectors.ed25519Multikey);
  assertCodecError(() => multikeyParse(codecVectors.ed25519PrivateMultikey), "invalid-input");
  assert.equal(parsed.codecName, codecVectors.ed25519CodecName);
  assert.equal(parsed.algorithmName, codecVectors.ed25519AlgorithmName);
  assert.deepEqual(parsed.publicKey, publicKey);
  assert.equal(
    bindingTypeMatchesCodec(
      codecVectors.multikeyBindingType,
      codecVectors.ed25519CodecName,
    ),
    true,
  );
  validateKeyBinding(
    codecVectors.multikeyBindingType,
    undefined,
    codecVectors.ed25519Multikey,
  );
  assertCodecError(
    () => validateKeyBinding("P256Key2024", undefined, codecVectors.p256Multikey),
    "invalid-input",
  );
  requireSupportedMulticodec(codecVectors.ed25519CodecName);
  assertCodecError(
    () => validateKeyBinding(
      codecVectors.mismatchedBindingType,
      codecVectors.mismatchedBindingAlgorithm,
      codecVectors.ed25519Multikey,
    ),
    "invalid-input",
  );
  assertCodecError(
    () => validateKeyBinding(
      codecVectors.multikeyBindingType,
      codecVectors.mismatchedBindingAlgorithm,
      codecVectors.ed25519Multikey,
    ),
    "invalid-input",
  );
  assertCodecError(
    () => validateKeyBinding("P256Key2024", codecVectors.emptyBindingAlgorithm, codecVectors.p256Multikey),
    "invalid-input",
  );
  assertCodecError(
    () => validateKeyBinding("Multikey", "", codecVectors.ed25519Multikey),
    "invalid-input",
  );

  const encoded = dagCborEncode(dagCborVectorValue());
  assert.equal(hex(encoded), codecVectors.dagCborEncodedHex);
  assert.equal(hex(dagCborEncode(dagCborDecode(encoded))), codecVectors.dagCborEncodedHex);
  assert.equal(dagCborComputeCid(encoded), codecVectors.dagCborCid);
  assert.equal(hex(dagCborSha256ContentHash(encoded)), codecVectors.dagCborSha256Hex);
  assert.equal(hex(dagCborMultihash(encoded)), codecVectors.dagCborMultihashHex);
  assert.equal(dagCborCodecCode(), codecVectors.dagCborCodecCode);
  assert.equal(isValidCidString(codecVectors.dagCborCid), true);
  assert.equal(tryParseCid(codecVectors.dagCborCid), codecVectors.dagCborCid);
  assert.equal(isValidCidString(codecVectors.invalidCid), false);
  assert.equal(tryParseCid(codecVectors.invalidCid), undefined);
  assert.equal(dagCborVerifyCid(codecVectors.dagCborCid, encoded), true);

  const deterministic = {
    type: "map",
    value: [
      {
        key: { type: "text", value: "z" },
        value: { type: "bytes", value: bytes(1, 2, 3) },
      },
      {
        key: { type: "integer", value: { type: "negative", value: -1n } },
        value: { type: "integer", value: { type: "unsigned", value: 18446744073709551615n } },
      },
      {
        key: { type: "integer", value: { type: "unsigned", value: 9007199254740992n } },
        value: { type: "text", value: "wide" },
      },
    ],
  };
  const deterministicEncoded = deterministicCborEncode(deterministic);
  assert.equal(hex(deterministicEncoded), "a3201bffffffffffffffff617a430102031b00200000000000006477696465");
  assert.deepEqual(
    deterministicCborDecode(deterministicEncoded),
    {
      type: "map",
      value: [
        {
          key: { type: "integer", value: { type: "negative", value: -1n } },
          value: { type: "integer", value: { type: "unsigned", value: 18446744073709551615n } },
        },
        {
          key: { type: "text", value: "z" },
          value: { type: "bytes", value: bytes(1, 2, 3) },
        },
        {
          key: { type: "integer", value: { type: "unsigned", value: 9007199254740992n } },
          value: { type: "text", value: "wide" },
        },
      ],
    },
  );

  assert.equal(
    canonicalizeJsonText(codecVectors.jcsObjectInputJson),
    codecVectors.jcsObjectCanonicalJson,
  );
  assert.equal(
    canonicalizeJsonText(codecVectors.jcsNumberInputJson),
    codecVectors.jcsNumberCanonicalJson,
  );

  const privateDer = bytesFromHex(codecVectors.pemPrivateDerHex);
  assert.deepEqual(
    encodePem(codecVectors.pemPrivateLabel, privateDer),
    utf8(codecVectors.pemPrivatePem),
  );
  const decodedPem = decodePem(utf8(codecVectors.pemPrivatePem), {
    allowedLabels: ["PRIVATE KEY"],
  });
  assertCodecError(() => decodePem(utf8(codecVectors.pemPrivatePem)), "invalid-input");
  assert.equal(decodedPem.label, codecVectors.pemPrivateLabel);
  assert.deepEqual(decodedPem.der, privateDer);
  assert.deepEqual(
    encodePem(
      codecVectors.pemPublicLabel,
      utf8(codecVectors.pemWrappedDerText),
      { lineWidth: 4 },
    ),
    utf8(codecVectors.pemWrappedPem),
  );
  const response = fromBinary(
    CodecApiOperationResponseSchema,
    processOperation(bytesFromHex(codecVectors.protoMulticodecTableRequestHex)),
  );
  assert.equal(response.outcome.case, "result");
  assert.equal(response.outcome.value.result.case, "multicodecTable");
  assert.ok(
    response.outcome.value.result.value.entries.some(
      (entry) => entry.name === codecVectors.multicodecTableRequiredName,
    ),
  );
  const jsonResponse = fromBinary(
    CodecApiOperationResponseSchema,
    processOperationJson(utf8(codecVectors.protoMulticodecTableRequestJson)),
  );
  assert.deepEqual(jsonResponse, response);
});

test("shared codec vector suite rejects non-canonical inputs in TypeScript", () => {
  assertCodecError(() => base64Decode(codecVectors.base64MissingPadding), "invalid-input");
  assertCodecError(() => base64Decode(codecVectors.base64NonCanonicalTrailingBits), "invalid-input");
  assertCodecError(() => base64Decode(codecVectors.base64Whitespace), "invalid-input");
  assertCodecError(() => base64urlDecode(codecVectors.base64urlPadded), "invalid-input");
  assertCodecError(() => base64urlDecode(codecVectors.base64urlNonCanonicalTrailingBits), "invalid-input");
  assertCodecError(() => base64urlDecode(codecVectors.base64urlInvalidLength), "invalid-input");
  assertCodecError(() => base64urlDecode(codecVectors.base64urlWhitespace), "invalid-input");
  assertCodecError(() => multibaseDecode(codecVectors.unsupportedMultibase), "invalid-input");
  assertCodecError(() => multibaseDecode(codecVectors.multibaseMultibytePrefix), "invalid-input");
  assertCodecError(() => multikeyParse(codecVectors.nonCanonicalBase64urlMultikey), "invalid-input");
  assertCodecError(() =>
    dagCborDecode(bytesFromHex(codecVectors.dagCborNonCanonicalIntegerHex)), "non-canonical"
  );
  assertCodecError(() =>
    dagCborDecode(bytesFromHex(codecVectors.dagCborDuplicateKeyHex)), "non-canonical"
  );
  assertCodecError(() =>
    dagCborDecode(bytesFromHex(codecVectors.dagCborOutOfOrderKeyHex)), "non-canonical"
  );
  assertCodecError(() => deterministicCborDecode(bytes(0x18, 0x00)), "non-canonical");
  assertCodecError(() => canonicalizeJsonText(codecVectors.jcsDuplicateMemberJson), "non-canonical");
  assertCodecError(() => canonicalizeJsonText(codecVectors.jcsNonInteroperableIntegerJson), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(codecVectors.jcsLoneSurrogateJson), "invalid-input");
  assert.equal(
    canonicalizeJsonText(codecVectors.jcsUtf16KeyOrderInputJson),
    codecVectors.jcsUtf16KeyOrderCanonicalJson,
  );
});

test("shared deterministic-CBOR literals and idkit fixture match byte for byte", () => {
  assert.equal(
    deterministicCborVectors.profile,
    "rfc8949-length-first-deterministic-reallyme-0.2.0",
  );
  assert.equal(deterministicCborVectors.fixtureClasses.positive, "golden");
  assert.equal(deterministicCborVectors.fixtureClasses.negative, "rejection-fixture");
  assert.equal(
    deterministicCborVectors.fixtureClasses.resourceRejections,
    "construction-recipe",
  );
  assert.equal(deterministicCborVectors.fixtureClasses.interoperability, "interop-fixture");
  for (const vector of deterministicCborVectors.positive) {
    const canonical = bytesFromHex(vector.hex);
    assert.equal(
      hex(deterministicCborEncode(deterministicFixtureValue(vector.value))),
      vector.hex,
    );
    assert.equal(hex(deterministicCborEncode(deterministicCborDecode(canonical))), vector.hex);
  }
  for (const vector of deterministicCborVectors.negative) {
    assertCodecError(
      () => deterministicCborDecode(bytesFromHex(vector.hex)),
      vector.errorClass,
    );
  }
  for (const vector of deterministicCborVectors.equivalentInputOrders) {
    for (const entries of vector.inputs) {
      const value = {
        type: "map",
        value: entries.map((entry) => ({
          key: deterministicFixtureMapKey(entry.key),
          value: deterministicFixtureValue(entry.value),
        })),
      };
      assert.equal(hex(deterministicCborEncode(value)), vector.hex);
    }
  }

  const interoperabilityNames = new Set(
    deterministicCborVectors.interoperability.map((vector) => vector.name),
  );
  assert.equal(interoperabilityNames.has("idkit-ios-synthetic-passport-claims-v1"), true);
  assert.equal(
    interoperabilityNames.has("idkit-ios-synthetic-passport-claims-null-place-of-birth-v1"),
    true,
  );
  assert.equal(interoperabilityNames.has("idkit-ios-synthetic-fingerprint-map-v1"), true);
  assert.equal(interoperabilityNames.has("idkit-ios-synthetic-mixed-integer-claim-tags-v1"), true);
  for (const vector of deterministicCborVectors.interoperability) {
    assert.equal(vector.fixtureKind, "synthetic");
    assert.equal(vector.sourceRepo, "reallyme/idkit-ios");
    assert.equal(vector.sourceCommit, "content-hash-pinned");
    assert.equal(typeof vector.source, "string");
    assert.equal(vector.source.length > 0, true);
    assert.equal(typeof vector.explanation, "string");
    assert.equal(vector.explanation.length > 0, true);
    assert.equal(Array.isArray(vector.sourceFiles), true);
    assert.equal(vector.sourceFiles.length > 0, true);
    for (const sourceFile of vector.sourceFiles) {
      assert.equal(typeof sourceFile.path, "string");
      assert.equal(sourceFile.path.length > 0, true);
      assert.match(sourceFile.sha256, /^[0-9a-f]{64}$/u);
    }
    const vectorBytes = bytesFromHex(vector.hex);
    assert.equal(vectorBytes.length, vector.byteLength);
    assert.equal(createHash("sha256").update(vectorBytes).digest("hex"), vector.sha256);
    const value = deterministicCborDecode(vectorBytes);
    assert.equal(value.type, "map");
    assert.equal(value.value.length, vector.entryCount);
    assert.equal(hex(deterministicCborEncode(value)), vector.hex);
  }
});

test("CBOR helper builders preserve canonical bytes", () => {
  const deterministic = ReallyMeDeterministicCbor.mapText([
    ["b", ReallyMeDeterministicCbor.unsigned(2n)],
    ["a", ReallyMeDeterministicCbor.unsigned(1n)],
  ]);
  assert.equal(hex(deterministicCborEncode(deterministic)), "a2616101616202");

  const deterministicIntegerMap = ReallyMeDeterministicCbor.mapInt([
    [2n, ReallyMeDeterministicCbor.text("b")],
    [1n, ReallyMeDeterministicCbor.text("a")],
  ]);
  assert.equal(
    hex(deterministicCborEncode(deterministicIntegerMap)),
    "a2016161026162",
  );

  const dag = ReallyMeDagCbor.mapText([
    ["b", ReallyMeDagCbor.unsigned(2)],
    ["a", ReallyMeDagCbor.text("one")],
    ["bytes", ReallyMeDagCbor.bytes(new Uint8Array([0, 1, 2]))],
  ]);
  const encoded = dagCborEncode(dag);
  assert.equal(hex(encoded), codecVectors.dagCborEncodedHex);
  assert.equal(dagCborComputeCid(encoded), codecVectors.dagCborCid);
  assert.equal(dagCborVerifyCid(codecVectors.dagCborCid, encoded), true);

  const dagConvenience = ReallyMeDagCbor.mapText([
    ["b", ReallyMeDagCbor.unsigned(2)],
    ["a", ReallyMeDagCbor.bytes(new Uint8Array([0, 1, 2]))],
  ]);
  assert.equal(
    hex(dagCborEncode(dagConvenience)),
    "a2616143000102616202",
  );
  assert.equal(hex(dagCborEncode(ReallyMeDagCbor.negative(-1))), "20");

  assertCodecError(
    () => ReallyMeDeterministicCbor.mapText([
      ["a", ReallyMeDeterministicCbor.null()],
      ["a", ReallyMeDeterministicCbor.bool(true)],
    ]),
    "invalid-input",
  );
});

test("shared deterministic-CBOR resource recipes fail at the TypeScript boundary", () => {
  const recipe = (name) => {
    const value = deterministicCborVectors.resourceRejections.find(
      (candidate) => candidate.name === name,
    );
    assert.notEqual(value, undefined);
    return value.construction;
  };

  const inputBytes = recipe("input-byte-limit-plus-one");
  assertCodecError(
    () =>
      deterministicCborDecode(
        new Uint8Array(inputBytes.count).fill(
          Number.parseInt(inputBytes.fillByteHex, 16),
        ),
      ),
    "invalid-input",
  );

  const byteString = recipe("output-byte-limit-plus-header");
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "bytes",
        value: new Uint8Array(byteString.count),
      }),
    "invalid-input",
  );

  const container = recipe("container-entry-limit-plus-one");
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "array",
        value: Array.from({ length: container.count }, () => ({ type: "null" })),
      }),
    "invalid-input",
  );

  const nesting = recipe("nesting-depth-limit-plus-one");
  let nested = { type: "null" };
  for (let depth = 0; depth < nesting.depth; depth += 1) {
    nested = { type: "array", value: [nested] };
  }
  assertCodecError(() => deterministicCborEncode(nested), "invalid-input");

  const balanced = recipe("node-limit-exceeded-balanced-tree");
  const balancedTree = (levels) => {
    if (levels === 0) {
      return { type: "null" };
    }
    return {
      type: "array",
      value: Array.from(
        { length: balanced.branching },
        () => balancedTree(levels - 1),
      ),
    };
  };
  assertCodecError(
    () => deterministicCborEncode(balancedTree(balanced.levels)),
    "invalid-input",
  );

  const duplicateTextKey = {
    type: "text",
    value: "duplicate",
  };
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "map",
        value: [
          { key: duplicateTextKey, value: { type: "null" } },
          { key: duplicateTextKey, value: { type: "bool", value: true } },
        ],
      }),
    "invalid-input",
  );

  const duplicateIntegerKey = {
    type: "integer",
    value: { type: "unsigned", value: 7n },
  };
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "map",
        value: [
          { key: duplicateIntegerKey, value: { type: "null" } },
          { key: duplicateIntegerKey, value: { type: "bool", value: false } },
        ],
      }),
    "invalid-input",
  );
});

test("deterministic CBOR accepts the exact node and container limits", () => {
  const nullValue = ReallyMeDeterministicCbor.null();
  const children = [16_384, 16_383, 16_383, 16_381].map((count) => ({
    type: "array",
    value: Array.from({ length: count }, () => nullValue),
  }));
  const encoded = deterministicCborEncode({ type: "array", value: children });
  const decoded = deterministicCborDecode(encoded);
  assert.equal(decoded.type, "array");
  assert.deepEqual(decoded.value.map((child) => child.value.length), [
    16_384, 16_383, 16_383, 16_381,
  ]);
});

test("deterministic CBOR reaches the exact semantic byte boundary through WASM", () => {
  // A byte string with a five-byte CBOR length header reaches the one-megabyte
  // encoded limit exactly. This guards against transport framing silently
  // making a semantically valid maximum-sized value unreachable.
  const payload = new Uint8Array(1_048_576 - 5);
  payload[0] = 0xa5;
  payload[payload.length - 1] = 0x5a;
  const encoded = deterministicCborEncode({ type: "bytes", value: payload });
  try {
    assert.equal(encoded.length, 1_048_576);
    const decoded = deterministicCborDecode(encoded);
    assert.equal(decoded.type, "bytes");
    try {
      assert.equal(decoded.value.length, payload.length);
      assert.equal(decoded.value[0], 0xa5);
      assert.equal(decoded.value[decoded.value.length - 1], 0x5a);
    } finally {
      decoded.value.fill(0);
    }
  } finally {
    encoded.fill(0);
    payload.fill(0);
  }
});

test("deterministic CBOR typed API snapshots, bounds, and uses generated protobuf", () => {
  const byteString = bytes(0xaa, 0xbb);
  const value = {
    type: "array",
    value: [
      { type: "integer", value: { type: "unsigned", value: 0n } },
      { type: "integer", value: { type: "unsigned", value: 9007199254740991n } },
      { type: "integer", value: { type: "unsigned", value: 9007199254740992n } },
      { type: "integer", value: { type: "negative", value: -9223372036854775808n } },
      { type: "bytes", value: byteString },
    ],
  };

  const encoded = deterministicCborEncode(value);
  byteString.fill(0);
  assert.equal(hex(encoded), "85001b001fffffffffffff1b00200000000000003b7fffffffffffffff42aabb");

  const decoded = deterministicCborDecode(encoded);
  assert.deepEqual(decoded, {
    type: "array",
    value: [
      { type: "integer", value: { type: "unsigned", value: 0n } },
      { type: "integer", value: { type: "unsigned", value: 9007199254740991n } },
      { type: "integer", value: { type: "unsigned", value: 9007199254740992n } },
      { type: "integer", value: { type: "negative", value: -9223372036854775808n } },
      { type: "bytes", value: bytes(0xaa, 0xbb) },
    ],
  });

  const protoResponse = fromBinary(CodecApiOperationResponseSchema, processOperation(toBinary(
    CodecApiOperationRequestSchema,
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "deterministicCborEncode",
        value: create(CodecDeterministicCborEncodeRequestSchema, {
          value: create(CodecDeterministicCborValueSchema, {
            value: {
              case: "bytesValue",
              value: { value: bytes(0x01, 0x02) },
            },
          }),
        }),
      },
    }),
  )));
  assert.equal(protoResponse.outcome.case, "result");
  assert.equal(protoResponse.outcome.value.result.case, "deterministicCborEncode");
  assert.equal(
    hex(protoResponse.outcome.value.result.value.encoded),
    "420102",
  );
  const protoDecodeResponse = fromBinary(CodecApiOperationResponseSchema, processOperation(
    toBinary(CodecApiOperationRequestSchema, create(CodecApiOperationRequestSchema, {
      operation: {
        case: "deterministicCborDecode",
        value: { encoded: bytes(0x42, 0x01, 0x02) },
      },
    })),
  ));
  assert.equal(protoDecodeResponse.outcome.case, "result");
  assert.equal(protoDecodeResponse.outcome.value.result.case, "deterministicCborDecode");
  assert.equal(
    hex(protoDecodeResponse.outcome.value.result.value.value.value.value.value),
    "0102",
  );
  assert.equal(
    hex(fromBinary(CodecDeterministicCborEncodeRequestSchema, toBinary(
      CodecDeterministicCborEncodeRequestSchema,
      create(CodecDeterministicCborEncodeRequestSchema, {
        value: create(CodecDeterministicCborValueSchema, {
          value: {
            case: "bytesValue",
            value: { value: bytes(0x03) },
          },
        }),
      }),
    )).value.value.value.value),
    "03",
  );

  assertCodecError(
    () => deterministicCborEncode({ type: "integer", value: { type: "unsigned", value: -1n } }),
    "invalid-input",
  );
  assertCodecError(
    () => deterministicCborEncode({ type: "integer", value: { type: "negative", value: 0n } }),
    "invalid-input",
  );
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "integer",
        value: { type: "unsigned", value: 18446744073709551616n },
      }),
    "invalid-input",
  );
});

test("deterministic CBOR rejects hostile JavaScript shapes", () => {
  let getterInvoked = false;
  const hostile = {
    type: "bytes",
  };
  Object.defineProperty(hostile, "value", {
    enumerable: true,
    get() {
      getterInvoked = true;
      return bytes(1);
    },
  });
  assertCodecError(() => deterministicCborEncode(hostile), "invalid-input");
  assert.equal(getterInvoked, false);

  const withSymbol = {
    type: "text",
    value: "x",
    [Symbol("leak")]: "ignored",
  };
  assertCodecError(() => deterministicCborEncode(withSymbol), "invalid-input");

  const cyclic = { type: "array", value: [] };
  cyclic.value.push(cyclic);
  assertCodecError(() => deterministicCborEncode(cyclic), "invalid-input");

  const sparse = [];
  sparse.length = 1;
  assertCodecError(
    () => deterministicCborEncode({ type: "array", value: sparse }),
    "invalid-input",
  );

  const detachedDecodeBytes = bytes(0x40);
  structuredClone(detachedDecodeBytes.buffer, { transfer: [detachedDecodeBytes.buffer] });
  assertCodecError(() => deterministicCborDecode(detachedDecodeBytes), "invalid-input");

  const detachedEncodeBytes = bytes(0x01);
  structuredClone(detachedEncodeBytes.buffer, { transfer: [detachedEncodeBytes.buffer] });
  assertCodecError(
    () => deterministicCborEncode({ type: "bytes", value: detachedEncodeBytes }),
    "invalid-input",
  );

  assertCodecError(
    () => deterministicCborEncode({ type: "text", value: "\ud800" }),
    "invalid-input",
  );

  const withUnexpectedArrayProperty = [{ type: "null" }];
  Object.defineProperty(withUnexpectedArrayProperty, "metadata", {
    configurable: true,
    enumerable: false,
    value: "not part of the value model",
  });
  assertCodecError(
    () =>
      deterministicCborEncode({
        type: "array",
        value: withUnexpectedArrayProperty,
      }),
    "invalid-input",
  );

  let valueDescriptorReads = 0;
  const changingProxy = new Proxy(
    { type: "text", value: "safe" },
    {
      getOwnPropertyDescriptor(target, property) {
        if (property === "value") {
          valueDescriptorReads += 1;
          return {
            configurable: true,
            enumerable: true,
            value: valueDescriptorReads === 1 ? "safe" : "changed",
            writable: true,
          };
        }
        return Reflect.getOwnPropertyDescriptor(target, property);
      },
    },
  );
  assert.equal(hex(deterministicCborEncode(changingProxy)), "6473616665");
  assert.equal(valueDescriptorReads, 1);
});

test("base64 and base64url match the Rust codec policy", () => {
  const input = bytes(0, 1, 2, 251, 255);
  assert.equal(base64Encode(input), "AAEC+/8=");
  assert.deepEqual(base64Decode("AAEC+/8="), input);
  assert.deepEqual(base64Decode(""), bytes());
  assert.equal(base64urlEncode(input), "AAEC-_8");
  assert.deepEqual(base64urlDecode("AAEC-_8"), input);
  assert.deepEqual(base64urlDecode(""), bytes());
  assert.deepEqual(base64urlDecodeBytes(bytes(65, 65, 69, 67, 45, 95, 56)), input);
  assertCodecError(() => base64Decode("Zh=="), "invalid-input");
  assertCodecError(() => base64urlDecode("AAEC-_8="), "invalid-input");
});

test("base58btc handles empty decode and rejects oversized encode inputs", () => {
  assert.deepEqual(base58btcDecode(""), bytes());
  const oversized = new Uint8Array(8 * 1024 + 1);
  assertCodecError(() => base58btcEncode(oversized), "invalid-input");
  assertCodecError(() => multibaseBase58btcEncode(oversized), "invalid-input");
});

test("lowercase hex is canonical and rejects uppercase input", () => {
  const input = bytes(0, 10, 255);
  assert.equal(bytesToLowerHex(input), "000aff");
  assert.deepEqual(lowerHexToBytes("000aff"), input);
  assert.deepEqual(lowerHexToBytes(""), bytes());
  assertCodecError(() => lowerHexToBytes("000AFF"), "non-canonical");
  assertCodecError(() => lowerHexToBytes("zz"), "invalid-input");
  assertCodecError(() => lowerHexToBytes("abc"), "invalid-input");
});

test("canonical lowercase Base32 rejects alternate wire spellings", () => {
  assert.equal(multibaseBase32lowerEncode(bytes()), "b");
  assert.equal(multibaseBase32lowerEncode(bytes(102, 111, 111)), "bmzxw6");
  assert.deepEqual(multibaseDecode("bmzxw6"), bytes(102, 111, 111));
  for (const invalid of ["bmzxw7", "bMZXW6", "bmzxw6===", "bmy ", "ba"]) {
    assertCodecError(() => multibaseDecode(invalid), "invalid-input");
  }
});

test("multibase, multicodec, and multikey round-trip through Rust WASM", () => {
  const publicKey = new Uint8Array(32);
  publicKey[31] = 7;

  const base58 = multibaseBase58btcEncode(publicKey);
  const base64url = multibaseBase64urlEncode(publicKey);
  assert.equal(base58[0], "z");
  assert.equal(base64url[0], "u");
  assert.deepEqual(multibaseDecode(base58), publicKey);
  assert.deepEqual(multibaseDecode(base64url), publicKey);
  assert.equal(multibaseBase64urlEncode(bytes()), "u");
  assert.deepEqual(multibaseDecode("u"), bytes());

  const metadata = multicodecPrefixForName("ed25519-pub");
  assert.equal(metadata.name, "ed25519-pub");
  assert.equal(metadata.alg, "Ed25519");
  assert.equal(metadata.tag, "key");
  assert.equal(metadata.keyMaterial, "public-key");
  assert.equal(metadata.expectedKeyLength, 32);

  const prefixed = new Uint8Array(metadata.prefix.length + publicKey.length);
  prefixed.set(metadata.prefix);
  prefixed.set(publicKey, metadata.prefix.length);
  const lookup = multicodecLookupPrefix(prefixed);
  assert.equal(lookup.name, "ed25519-pub");
  assert.equal(lookup.prefixLength, metadata.prefix.length);
  assert.deepEqual(multicodecStripPrefix(prefixed), publicKey);
  assert.ok(multicodecTable().entries.some((entry) => entry.name === "mlkem-1024-pub"));

  const multikey = multikeyEncode("ed25519-pub", publicKey);
  const parsed = multikeyParse(multikey);
  assert.equal(parsed.codecName, "ed25519-pub");
  assert.equal(parsed.algorithmName, "Ed25519");
  assert.deepEqual(parsed.publicKey, publicKey);
  assert.equal(parsed.expectedPublicKeyLength, 32);

  const nonCanonicalMultikey = `u${base64urlEncode(prefixed)}`;
  assertCodecError(() => multikeyParse(nonCanonicalMultikey), "invalid-input");

  assert.equal(bindingTypeMatchesCodec("Multikey", parsed.codecName), true);
  validateKeyBinding("Multikey", undefined, multikey);
  assertCodecError(() => validateKeyBinding("P256Key2024", "P-256", multikey), "invalid-input");
  assertCodecError(() => requireSupportedMulticodec("not-a-codec"), "unsupported-codec");
  assertCodecError(() => multikeyEncode("not-a-codec", publicKey), "unsupported-codec");

  assertCodecError(() => multikeyParse("not-a-key"), "invalid-input");
  const unknownPrefixMultikey = multibaseBase58btcEncode(bytes(0, 0, 7));
  assertCodecError(() => multikeyParse(unknownPrefixMultikey), "unsupported-codec");
  assertCodecError(() => multicodecPrefixForName("not-a-codec"), "unsupported-codec");
});

test("DAG-CBOR encode/decode and CID helpers use the Rust codec", () => {
  const value = {
    type: "map",
    value: [
      { key: "b", value: { type: "int", value: 2 } },
      { key: "a", value: { type: "string", value: "one" } },
      { key: "bytes", value: { type: "bytes", value: bytes(0, 1, 2) } },
    ],
  };
  const encoded = dagCborEncode(value);
  const decoded = dagCborDecode(encoded);
  assert.deepEqual(decoded, {
    type: "map",
    value: [
      { key: "a", value: { type: "string", value: "one" } },
      { key: "b", value: { type: "int", value: 2n } },
      { key: "bytes", value: { type: "bytes", value: bytes(0, 1, 2) } },
    ],
  });
  const decodedBytes = decoded.value.find((entry) => entry.key === "bytes")?.value;
  assert.equal(decodedBytes?.type, "bytes");
  assert.equal(decodedBytes.value instanceof Uint8Array, true);

  const cid = dagCborComputeCid(encoded);
  assert.equal(isValidCidString(cid), true);
  assert.equal(tryParseCid(cid), cid);
  assert.equal(isValidCidString(""), false);
  assert.equal(tryParseCid(""), undefined);
  assert.equal(tryParseCid(cid.padEnd(1_025, "a")), undefined);
  assert.equal(dagCborCodecCode(), 0x71);
  assert.equal(dagCborVerifyCid(cid, encoded), true);
  const alternateCid = multibaseBase58btcEncode(
    Uint8Array.of(0x01, 0x71, ...dagCborMultihash(encoded)),
  );
  assert.equal(dagCborVerifyCid(alternateCid, encoded), false);
  const alternateVerification = dagCborVerifyCidDetails(alternateCid, encoded);
  assert.equal(alternateVerification.valid, false);
  assert.equal(alternateVerification.actualCid, cid);
  const invalidUpperPayloadCid = `${cid[0]}${cid.slice(1).toUpperCase()}`;
  assert.equal(dagCborVerifyCid(invalidUpperPayloadCid, encoded), false);
  const invalidVerification = dagCborVerifyCidDetails(invalidUpperPayloadCid, encoded);
  assert.equal(invalidVerification.valid, false);
  assert.equal(invalidVerification.expectedCid, cid);
  assert.equal(invalidVerification.actualCid, cid);
  const emptyCidVerification = dagCborVerifyCidDetails("", encoded);
  assert.equal(emptyCidVerification.valid, false);
  assert.equal(emptyCidVerification.expectedCid, cid);
  assert.equal(emptyCidVerification.actualCid, "");
  for (const [invalidBlock, errorClass] of [
    [bytes(0xff), "invalid-input"],
    [bytes(0x18, 0x01), "non-canonical"],
    [bytes(0xf6, 0xf6), "non-canonical"],
    [bytes(0xfb, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0), "invalid-input"],
    [bytes(0xd8, 0x2a, 0x41, 0), "invalid-input"],
  ]) {
    assertCodecError(
      () => dagCborVerifyCid(dagCborComputeCid(invalidBlock), invalidBlock),
      errorClass,
    );
  }

  const largeInteger = { type: "int", value: 9_007_199_254_740_993n };
  assert.deepEqual(dagCborDecode(dagCborEncode(largeInteger)), largeInteger);
  assert.equal(hex(dagCborSha256ContentHash(encoded)).length, 64);
  assert.ok(dagCborMultihash(encoded).length > 32);
  assertCodecError(() => dagCborDecode(bytes(0xa2, 0x61, 0x62, 0x01, 0x61, 0x61, 0x02)), "non-canonical");

  const oversizedCbor = new Uint8Array(1024 * 1024 + 1);
  assertCodecError(() => dagCborDecode(oversizedCbor), "invalid-input");
  assertCodecError(() => dagCborComputeCid(oversizedCbor), "invalid-input");
  assertCodecError(() => dagCborVerifyCid(cid, oversizedCbor), "invalid-input");
  assertCodecError(() => dagCborSha256ContentHash(oversizedCbor), "invalid-input");
  assertCodecError(() => dagCborMultihash(oversizedCbor), "invalid-input");
});

test("DAG-CBOR encode rejects hostile object graphs with typed errors", () => {
  assertCodecError(
    () =>
      dagCborEncode({
        type: "map",
        value: [
          { key: "a", value: { type: "int", value: 1 } },
          { key: "a", value: { type: "int", value: 2 } },
        ],
      }),
    "invalid-input",
  );

  const cycle = { type: "array" };
  cycle.value = [cycle];
  assertCodecError(() => dagCborEncode(cycle), "invalid-input");

  let tooDeep = { type: "null" };
  for (let index = 0; index < 129; index += 1) {
    tooDeep = { type: "array", value: [tooDeep] };
  }
  assertCodecError(() => dagCborEncode(tooDeep), "invalid-input");

  const tooWide = {
    type: "array",
    value: Array.from({ length: 65_537 }, () => ({ type: "null" })),
  };
  assertCodecError(() => dagCborEncode(tooWide), "invalid-input");

  let getterInvoked = false;
  const accessor = Object.defineProperty({}, "type", {
    enumerable: true,
    get() {
      getterInvoked = true;
      return "null";
    },
  });
  assertCodecError(() => dagCborEncode(accessor), "invalid-input");
  assert.equal(getterInvoked, false);
});

test("JCS canonicalization is stable for supported JSON values", () => {
  assert.equal(canonicalizeJsonText("{\"b\":2,\"a\":1}"), "{\"a\":1,\"b\":2}");
  assertCodecError(() => canonicalizeJsonText("{"), "invalid-input");
  assertCodecError(() => canonicalizeJsonText("{\"a\":1,\"a\":2}"), "non-canonical");
  assertCodecError(() => canonicalizeJsonText("18446744073709551615"), "invalid-input");
  assertCodecError(() => canonicalizeJsonText("1e19"), "invalid-input");
});

test("JCS rejects literal unpaired UTF-16 surrogates before WASM conversion", () => {
  for (const invalid of ["\ud800", "\udfff", "\ud800x", "\ud800\ud800"]) {
    const input = `{"value":"${invalid}"}`;
    assertCodecError(() => canonicalizeJsonText(input), "invalid-input");
    assert.throws(() => wasm.canonicalizeJson(input), (error) => error === "invalid-input");
  }
  const paired = '{"value":"\ud83d\udd10"}';
  assert.equal(canonicalizeJsonText(paired), paired);
  assert.equal(wasm.canonicalizeJson(paired), paired);
});

test("CID validation rejects paths and extra decoded bytes across WASM and protobuf", () => {
  const payload = Uint8Array.of(0xa0);
  const canonical = dagCborComputeCid(payload);
  const raw = Uint8Array.from(Buffer.from("01711220", "hex"));
  const digest = createHash("sha256").update(payload).digest();
  const withSuffix = `f${Buffer.concat([raw, digest, Buffer.from([0])]).toString("hex")}`;
  for (const invalid of [withSuffix, `/ipfs/${canonical}`, `https://example.invalid/ipfs/${canonical}`, `z${"1".repeat(1024)}`]) {
    assert.equal(isValidCidString(invalid), false);
    assert.equal(wasm.isValidCidString(invalid), false);
    const result = dagCborVerifyCidDetails(invalid, payload);
    assert.equal(result.valid, false);
    assert.equal(result.actualCid, "");
    assert.equal(result.expectedCid, canonical);
  }
});

test("JCS canonical text is idempotent for bounded JSON values", () => {
  assertProperty(
    property(jsonValueArbitrary, (value) => {
      const encoded = JSON.stringify(value);
      assert.equal(typeof encoded, "string");
      const canonical = canonicalizeJsonText(encoded);
      assert.equal(canonicalizeJsonText(canonical), canonical);
    }),
    { numRuns: 64, seed: 0x526d_0200 },
  );
});

test("JCS traversal guards do not reject byte-bounded documents accepted by Rust", () => {
  const values = Array.from({ length: 70_000 }, () => 0);
  const canonical = canonicalizeJsonText(JSON.stringify(values));
  assert.equal(canonical.length, 140_001);
});

test("JCS rejects objects without inspecting their properties", () => {
  const proxied = new Proxy([0, 1, 2], {
    get() { assert.fail("the text boundary inspected a proxy"); },
    getOwnPropertyDescriptor() { assert.fail("the text boundary inspected a descriptor"); },
  });
  assertCodecError(() => canonicalizeJsonText(proxied), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(1n), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(Number.NaN), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(Number.POSITIVE_INFINITY), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(() => "hidden"), "invalid-input");
  assertCodecError(() => canonicalizeJsonText({ omitted: undefined }), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(new Date("2026-01-01T00:00:00Z")), "invalid-input");

  const cycle = { value: null };
  cycle.value = cycle;
  assertCodecError(() => canonicalizeJsonText(cycle), "invalid-input");

  let getterInvoked = false;
  const accessor = Object.defineProperty({}, "secret", {
    enumerable: true,
    get() {
      getterInvoked = true;
      return "secret";
    },
  });
  assertCodecError(() => canonicalizeJsonText(accessor), "invalid-input");
  assert.equal(getterInvoked, false);

  let arrayGetterInvoked = false;
  const accessorArray = Object.defineProperty([], "0", {
    enumerable: true,
    get() {
      arrayGetterInvoked = true;
      return "secret";
    },
  });
  Object.defineProperty(accessorArray, "length", { value: 1 });
  assertCodecError(() => canonicalizeJsonText(accessorArray), "invalid-input");
  assert.equal(arrayGetterInvoked, false);

  const exactJsonText = `"${"a".repeat(1_048_574)}"`;
  assert.equal(canonicalizeJsonText(exactJsonText), exactJsonText);
  const oversizedText = `"${"a".repeat(1_048_575)}"`;
  assertCodecError(() => canonicalizeJsonText({ value: oversizedText }), "invalid-input");
  assertCodecError(() => canonicalizeJsonText(oversizedText), "invalid-input");
  assertCodecError(
    () => base64urlDecodeBytes(new Uint8Array(1_048_578).fill(0x41)),
    "invalid-input",
  );
});

test("exact request serialization matches protobuf-es for every request shape", () => {
  const unsigned = (value) => create(CodecDeterministicCborIntegerSchema, {
    value: {
      case: "unsignedValue",
      value: create(CodecDeterministicCborUnsignedIntegerSchema, { value }),
    },
  });
  const negative = (value) => create(CodecDeterministicCborIntegerSchema, {
    value: {
      case: "negativeValue",
      value: create(CodecDeterministicCborNegativeIntegerSchema, { value }),
    },
  });
  const integerArbitrary = oneof(
    constantFrom(0n, 1n, 127n, 128n, 16_383n, 16_384n, 0xffff_ffff_ffff_ffffn).map(unsigned),
    bigInt({ min: 0n, max: 0xffff_ffff_ffff_ffffn }).map(unsigned),
    constantFrom(-1n, -64n, -65n, -0x8000_0000_0000_0000n).map(negative),
    bigInt({ min: -0x8000_0000_0000_0000n, max: -1n }).map(negative),
  );
  const textArbitrary = oneof(
    constant(""),
    string({ unit: "binary", maxLength: 40 }),
    string({ maxLength: 200 }),
  ).map((value) => create(CodecDeterministicCborTextSchema, { value }));
  const { value: valueArbitrary } = letrec((tie) => ({
    value: oneof(
      { depthSize: "small", withCrossShrink: true },
      constant({ case: "nullValue", value: create(CodecDeterministicCborNullSchema) }),
      boolean().map((value) => ({
        case: "boolValue",
        value: create(CodecDeterministicCborBoolSchema, { value }),
      })),
      integerArbitrary.map((value) => ({ case: "integerValue", value })),
      textArbitrary.map((value) => ({ case: "textValue", value })),
      uint8Array({ maxLength: 300 }).map((value) => ({
        case: "bytesValue",
        value: create(CodecDeterministicCborBytesSchema, { value }),
      })),
      array(tie("node"), { maxLength: 4 }).map((values) => ({
        case: "arrayValue",
        value: create(CodecDeterministicCborArraySchema, { values }),
      })),
      array(
        record({
          key: option(
            oneof(
              integerArbitrary.map((value) => ({ case: "integerKey", value })),
              textArbitrary.map((value) => ({ case: "textKey", value })),
            ).map((key) => create(CodecDeterministicCborMapKeySchema, { key })),
            { nil: undefined },
          ),
          value: option(tie("node"), { nil: undefined }),
        }).map((entry) => create(CodecDeterministicCborMapEntrySchema, entry)),
        { maxLength: 4 },
      ).map((entries) => ({
        case: "mapValue",
        value: create(CodecDeterministicCborMapSchema, { entries }),
      })),
    ).map((value) => create(CodecDeterministicCborValueSchema, { value })),
    node: tie("value"),
  }));
  const request = (operation, value) =>
    create(CodecApiOperationRequestSchema, { operation: { case: operation, value } });
  const assertParity = (message) => {
    assert.deepEqual(
      serializeExactBinary(CodecApiOperationRequestSchema, message),
      toBinary(CodecApiOperationRequestSchema, message),
    );
  };
  const encodeLanes = [
    ["dagCborEncode", CodecDagCborEncodeRequestSchema],
    ["deterministicCborEncode", CodecDeterministicCborEncodeRequestSchema],
  ];
  for (const [operation, schema] of encodeLanes) {
    assertParity(request(operation, create(schema)));
    assertParity(request(operation, create(schema, { value: create(CodecDeterministicCborValueSchema) })));
  }
  assertProperty(
    property(valueArbitrary, (value) => {
      for (const [operation, schema] of encodeLanes) {
        assertParity(request(operation, create(schema, { value })));
      }
    }),
    { numRuns: 500 },
  );
  assertParity(request("dagCborEncode", create(CodecDagCborEncodeRequestSchema, {
    value: create(CodecDeterministicCborValueSchema, {
      value: {
        case: "bytesValue",
        value: create(CodecDeterministicCborBytesSchema, { value: new Uint8Array(70_000).fill(7) }),
      },
    }),
  })));

  const document = Uint8Array.from({ length: 300 }, (_, index) => index % 251);
  const fixed = [
    create(CodecApiOperationRequestSchema),
    request("dagCborDecode", create(CodecDagCborDecodeRequestSchema, { encoded: document })),
    request("dagCborDecode", create(CodecDagCborDecodeRequestSchema)),
    request("deterministicCborDecode", create(CodecDeterministicCborDecodeRequestSchema, { encoded: document })),
    request("multicodecLookupPrefix", create(CodecMulticodecLookupPrefixRequestSchema, { value: document })),
    request("multicodecPrefixForName", create(CodecMulticodecPrefixForNameRequestSchema, { name: "ed25519-pub" })),
    request("multicodecTable", create(CodecMulticodecTableRequestSchema)),
    request("multikeyParse", create(CodecMultikeyParseRequestSchema, { multikey: "z6Mk\ud800" })),
    request("dagCborVerifyCid", create(CodecDagCborVerifyCidRequestSchema, { cid: "bafy\udc00\u00e9", payload: document })),
    request("dagCborVerifyCid", create(CodecDagCborVerifyCidRequestSchema)),
    request("pemDecode", create(CodecPemDecodeRequestSchema, {
      pem: document,
      options: create(CodecPemDecodeOptionsSchema, {
        allowedLabels: [CodecPemLabel.PRIVATE_KEY, CodecPemLabel.PUBLIC_KEY, -1, 0],
        maxInputLen: 4_294_967_295,
        maxDerLen: 128,
      }),
    })),
    request("pemDecode", create(CodecPemDecodeRequestSchema, { options: create(CodecPemDecodeOptionsSchema) })),
    request("pemDecode", create(CodecPemDecodeRequestSchema, { pem: document })),
    request("pemEncode", create(CodecPemEncodeRequestSchema, {
      label: CodecPemLabel.EC_PRIVATE_KEY,
      der: document,
      options: create(CodecPemEncodeOptionsSchema, {
        maxDerLen: 1 << 20,
        lineWidth: 64,
        lineEnding: CodecPemLineEnding.CRLF,
      }),
    })),
    request("pemEncode", create(CodecPemEncodeRequestSchema, { label: -7 })),
  ];
  for (const message of fixed) {
    assertParity(message);
  }

  const withUnknown = request("multikeyParse", create(CodecMultikeyParseRequestSchema, { multikey: "z" }));
  withUnknown.$unknown = [{ no: 99, wireType: 0, data: Uint8Array.of(7) }];
  withUnknown.operation.value.$unknown = [{ no: 12, wireType: 2, data: Uint8Array.of(2, 0xaa, 0xbb) }];
  assertParity(withUnknown);

  assertCodecError(
    () => serializeExactBinary(
      CodecApiOperationRequestSchema,
      request("dagCborDecode", create(CodecDagCborDecodeRequestSchema, {
        encoded: new Uint8Array(MAX_CODEC_PROTO_MESSAGE_BYTES),
      })),
    ),
    "invalid-input",
  );
});

// Observe allocations as well as slices: an exact writer never calls slice,
// so watching only slice owners cannot detect an unwiped partial output.
const observeByteAllocations = (operation) => {
  const constructor = globalThis.Uint8Array;
  const allocations = [];
  globalThis.Uint8Array = new Proxy(constructor, {
    construct(target, argumentsList) {
      const bytes = Reflect.construct(target, argumentsList);
      allocations.push(bytes);
      return bytes;
    },
  });
  try {
    return { result: operation(), allocations };
  } finally {
    globalThis.Uint8Array = constructor;
  }
};

const generatedArrayEncodeRequest = (values) => create(CodecApiOperationRequestSchema, {
  operation: {
    case: "dagCborEncode",
    value: create(CodecDagCborEncodeRequestSchema, {
      value: create(CodecDeterministicCborValueSchema, {
        value: {
          case: "arrayValue",
          value: create(CodecDeterministicCborArraySchema, { values }),
        },
      }),
    }),
  },
});

test("exact request serialization retains only the returned sensitive buffer", () => {
  const payload = new Uint8Array(70_000).fill(0xa5);
  const leaf = create(CodecDeterministicCborValueSchema, {
    value: {
      case: "bytesValue",
      value: create(CodecDeterministicCborBytesSchema, { value: payload }),
    },
  });
  const request = generatedArrayEncodeRequest([leaf, leaf, leaf]);
  const { result, allocations } = observeByteAllocations(
    () => serializeExactBinary(CodecApiOperationRequestSchema, request),
  );
  try {
    assert.equal(allocations.includes(result), true);
    for (const allocation of allocations) {
      if (allocation !== result) {
        assert.equal(allocation.every((byte) => byte === 0), true);
      }
    }
    assert.equal(result.includes(0xa5), true);
    assert.equal(payload.every((byte) => byte === 0xa5), true);
    result.fill(0);
    for (const allocation of allocations) {
      assert.equal(allocation.every((byte) => byte === 0), true);
    }
  } finally {
    result.fill(0);
    payload.fill(0);
  }
});

test("exact request serialization wipes partial output on failure", () => {
  const payload = new Uint8Array(300).fill(0xa5);
  const malformedBool = create(CodecDeterministicCborBoolSchema, { value: true });
  malformedBool.value = "invalid";
  // The malformed field follows bytes, so failure must clear an output that
  // already contains a serialized payload while preserving caller storage.
  const request = generatedArrayEncodeRequest([
    create(CodecDeterministicCborValueSchema, {
      value: {
        case: "bytesValue",
        value: create(CodecDeterministicCborBytesSchema, { value: payload }),
      },
    }),
    create(CodecDeterministicCborValueSchema, {
      value: { case: "boolValue", value: malformedBool },
    }),
  ]);
  try {
    const { allocations } = observeByteAllocations(() => assertCodecError(
      () => serializeExactBinary(CodecApiOperationRequestSchema, request),
      "provider-failure",
    ));
    assert.ok(allocations.length > 0);
    for (const allocation of allocations) {
      assert.equal(allocation.every((byte) => byte === 0), true);
    }
    assert.equal(payload.every((byte) => byte === 0xa5), true);
  } finally {
    payload.fill(0);
  }
});

test("UTF-8 request serialization matches the WHATWG encoder, including lone surrogates", () => {
  const encoder = new TextEncoder();
  const samples = [
    "",
    "ascii",
    "\u00e9\u07ff\u0800\uffff",
    "\ud83d\ude00",
    "\ud800",
    "\udc00",
    "a\ud800b",
    "\udc00\ud800",
    "\ud800\ud800\udc00",
  ];
  const encode = (sample) => {
    const output = new Uint8Array(utf8ByteLength(sample));
    assert.equal(writeUtf8(output, 0, sample), output.length);
    return output;
  };
  for (const sample of samples) {
    assert.deepEqual(encode(sample), encoder.encode(sample));
  }
  assertProperty(
    property(string({ unit: "binary", maxLength: 64 }), (sample) => {
      assert.deepEqual(encode(sample), encoder.encode(sample));
    }),
  );
});

test("DAG-CBOR string lengths beyond the input are invalid CBOR on the WASM lane", () => {
  // Native 64-bit lanes report these as invalid CBOR; the 32-bit WASM lane
  // must not reclassify them as a resource limit.
  for (const hex of [
    "5b0000000100000000",
    "7b0000000100000000",
    "5bffffffffffffffff",
    "5affffffff",
  ]) {
    const request = toBinary(
      CodecApiOperationRequestSchema,
      create(CodecApiOperationRequestSchema, {
        operation: {
          case: "dagCborDecode",
          value: create(CodecDagCborDecodeRequestSchema, {
            encoded: Uint8Array.from(Buffer.from(hex, "hex")),
          }),
        },
      }),
    );
    const response = fromBinary(CodecApiOperationResponseSchema, processOperation(request));
    assert.equal(response.outcome.case, "error");
    assert.equal(response.outcome.value.error.case, "canonicalization");
    assert.equal(response.outcome.value.error.value.reason, 400);
  }
});

test("sensitive CBOR, multicodec, and PEM lanes leave no serializer copy of caller bytes", () => {
  const sentinel = [0xde, 0xad, 0xbe, 0xef, 0x13, 0x37, 0xc0, 0xde];
  const holdsSentinel = (bytes) => {
    for (let start = 0; start + sentinel.length <= bytes.length; start += 1) {
      if (sentinel.every((value, offset) => bytes[start + offset] === value)) {
        return true;
      }
    }
    return false;
  };
  const sliced = [];
  const originalSlice = Uint8Array.prototype.slice;
  const observe = (call) => {
    sliced.length = 0;
    Uint8Array.prototype.slice = function observedSlice(...args) {
      sliced.push(this);
      return originalSlice.apply(this, args);
    };
    let result;
    try {
      result = call();
    } finally {
      Uint8Array.prototype.slice = originalSlice;
    }
    return { result, retained: sliced.filter(holdsSentinel).length };
  };

  const privateKey = Uint8Array.from([0x80, 0x26, ...sentinel, ...new Array(24).fill(9)]);
  assert.equal(observe(() => multicodecLookupPrefix(privateKey)).retained, 0);

  const encodedBytes = Uint8Array.from([0x48, ...sentinel]);
  const dagDecoded = observe(() => dagCborDecode(encodedBytes));
  assert.equal(dagDecoded.retained, 0);
  dagDecoded.result.value.fill(0);

  const deterministicDecoded = observe(() => deterministicCborDecode(encodedBytes));
  assert.equal(deterministicDecoded.retained, 0);

  const cid = dagCborComputeCid(encodedBytes);
  const verified = observe(() => dagCborVerifyCidDetails(cid, encodedBytes));
  assert.equal(verified.retained, 0);
  assert.equal(verified.result.valid, true);

  const dagEncoded = observe(() => dagCborEncode({
    type: "map",
    value: [{ key: "k", value: { type: "bytes", value: Uint8Array.from(sentinel) } }],
  }));
  assert.equal(dagEncoded.retained, 0);
  assert.equal(holdsSentinel(dagEncoded.result), true);
  dagEncoded.result.fill(0);

  const deterministicEncoded = observe(() => deterministicCborEncode({
    type: "array",
    value: [{ type: "bytes", value: Uint8Array.from(sentinel) }],
  }));
  assert.equal(deterministicEncoded.retained, 0);
  assert.equal(holdsSentinel(deterministicEncoded.result), true);
  deterministicEncoded.result.fill(0);

  const pemEncoded = observe(() => encodePem("PRIVATE KEY", Uint8Array.from(sentinel)));
  assert.equal(pemEncoded.retained, 0);
  const pemDecoded = observe(() => decodePem(pemEncoded.result, { allowedLabels: ["PRIVATE KEY"] }));
  assert.equal(pemDecoded.retained, 0);
  assert.deepEqual(pemDecoded.result.der, Uint8Array.from(sentinel));
  pemDecoded.result.der.fill(0);
  pemEncoded.result.fill(0);
});

test("PEM armor uses Rust policy for labels, wrapping, and decoding", () => {
  const der = Uint8Array.from(Buffer.from("not real der"));
  const pem = encodePem("PUBLIC KEY", der, { lineWidth: 4 });
  assert.deepEqual(
    pem,
    utf8("-----BEGIN PUBLIC KEY-----\nbm90\nIHJl\nYWwg\nZGVy\n-----END PUBLIC KEY-----\n"),
  );
  const decoded = decodePem(pem, { allowedLabels: ["PUBLIC KEY"] });
  assert.equal(decoded.label, "PUBLIC KEY");
  assert.deepEqual(decoded.der, der);
  assertCodecError(() => decodePem(pem, { allowedLabels: ["PRIVATE KEY"] }), "invalid-input");
  assertCodecError(() => encodePem("PUBLIC KEY", bytes()), "invalid-input");
  assertCodecError(() => encodePem("PUBLIC KEY", der, { maxDerLen: 4 }), "invalid-input");
  assertCodecError(() => encodePem("PUBLIC KEY", der, { lineWidth: 77 }), "invalid-input");

  let policyGetterInvoked = false;
  const accessorPolicy = Object.defineProperty({}, "allowedLabels", {
    enumerable: true,
    get() {
      policyGetterInvoked = true;
      return ["PUBLIC KEY"];
    },
  });
  assertCodecError(() => decodePem(pem, accessorPolicy), "invalid-input");
  assert.equal(policyGetterInvoked, false);

  let optionsGetterInvoked = false;
  const accessorOptions = Object.defineProperty({}, "lineWidth", {
    enumerable: true,
    get() {
      optionsGetterInvoked = true;
      return 64;
    },
  });
  assertCodecError(() => encodePem("PUBLIC KEY", der, accessorOptions), "invalid-input");
  assert.equal(optionsGetterInvoked, false);
  assertCodecError(
    () => decodePem(pem, { allowedLabels: ["PUBLIC KEY"], unexpected: true }),
    "invalid-input",
  );
  assertCodecError(
    () => encodePem("PUBLIC KEY", der, { [Symbol("unexpected")]: 64 }),
    "invalid-input",
  );
  assertCodecError(
    () => decodePem(pem, { allowedLabels: ["PRIVATE KEY"] }),
    "invalid-input",
  );
});

test("decodePem rejects oversized proto policy before provider work", () => {
  const privateKeyPem = utf8(codecVectors.pemPrivatePem);
  assertCodecError(
    () => decodePem(privateKeyPem, { maxInputLen: 2 ** 40 }),
    "invalid-input",
  );
});

test("PEM maximum DER round trips preserve bytes for every label and line ending", () => {
  const der = new Uint8Array(MAX_CODEC_FFI_INPUT_BYTES).fill(0xa5);
  try {
    for (const label of ["PUBLIC KEY", "PRIVATE KEY", "EC PRIVATE KEY"]) {
      for (const lineEnding of ["lf", "crlf"]) {
        const pem = encodePem(label, der, { lineEnding });
        try {
          assert.ok(pem.length > MAX_CODEC_FFI_INPUT_BYTES);
          assert.ok(pem.length <= MAX_CODEC_PEM_INPUT_BYTES);
          const policy = label === "PUBLIC KEY" ? undefined : { allowedLabels: [label] };
          const decoded = decodePem(pem, policy);
          try {
            assert.equal(decoded.label, label);
            assert.deepEqual(decoded.der, der);
          } finally {
            decoded.der.fill(0);
          }
        } finally {
          pem.fill(0);
        }
      }
    }
  } finally {
    der.fill(0);
  }
});

test("PEM decode accepts its exact armor limit and honors lower policy limits", () => {
  const der = bytes(0x30, 0x01, 0xa5);
  const pem = encodePem("PUBLIC KEY", der);
  // Empty trailing lines are permitted armor. Padding a public fixture tests
  // the exact text ceiling independently of base64 expansion and line width.
  const padded = new Uint8Array(MAX_CODEC_PEM_INPUT_BYTES).fill(0x0a);
  padded.set(pem);
  try {
    const decoded = decodePem(padded, { allowedLabels: ["PUBLIC KEY"] });
    try {
      assert.deepEqual(decoded.der, der);
    } finally {
      decoded.der.fill(0);
    }

    const request = create(CodecApiOperationRequestSchema, {
      operation: {
        case: "pemDecode",
        value: create(CodecPemDecodeRequestSchema, {
          pem: padded,
          options: create(CodecPemDecodeOptionsSchema, {
            allowedLabels: [CodecPemLabel.PUBLIC_KEY],
          }),
        }),
      },
    });
    const result = processGeneratedOperationRequest(request);
    try {
      assert.equal(result.result.case, "pemDecode");
      assert.deepEqual(result.result.value.der, der);
    } finally {
      clearGeneratedOperationResult(result);
    }

    assertCodecError(() => decodePem(padded, { maxInputLen: padded.length - 1 }), "invalid-input");
    assertCodecError(() => decodePem(pem, { maxDerLen: der.length - 1 }), "invalid-input");
  } finally {
    der.fill(0);
    pem.fill(0);
    padded.fill(0);
  }
});

test("encodePem rejects oversized proto options before provider work", () => {
  const privateDer = bytesFromHex(codecVectors.pemPrivateDerHex);
  assertCodecError(
    () => encodePem(codecVectors.pemPrivateLabel, privateDer, { maxDerLen: 2 ** 40 }),
    "invalid-input",
  );
});

test("codec proto exports carry codec-owned error reasons", () => {
  assert.equal(CodecErrorReason.BASE_INVALID_HEX, 120);
});

test("codec proto facade exports DAG-CBOR operation schemas", () => {
  assert.equal(
    CodecDagCborEncodeRequestSchema.typeName,
    "reallyme.codec.v1.CodecDagCborEncodeRequest",
  );
  assert.equal(
    CodecDagCborEncodeResultSchema.typeName,
    "reallyme.codec.v1.CodecDagCborEncodeResult",
  );
  assert.equal(
    CodecDagCborDecodeRequestSchema.typeName,
    "reallyme.codec.v1.CodecDagCborDecodeRequest",
  );
  assert.equal(
    CodecDagCborDecodeResultSchema.typeName,
    "reallyme.codec.v1.CodecDagCborDecodeResult",
  );
});

test("binary protobuf and generated ProtoJSON return equivalent responses", () => {
  const request = create(CodecApiOperationRequestSchema, {
    operation: {
      case: "multicodecPrefixForName",
      value: create(CodecMulticodecPrefixForNameRequestSchema, {
        name: "ed25519-pub",
      }),
    },
  });
  const binaryResponse = fromBinary(
    CodecApiOperationResponseSchema,
    processOperation(toBinary(CodecApiOperationRequestSchema, request)),
  );
  const jsonResponse = fromBinary(
    CodecApiOperationResponseSchema,
    processOperationJson(
      new TextEncoder().encode(
        '{"multicodecPrefixForName":{"name":"ed25519-pub"}}',
      ),
    ),
  );

  assert.equal(binaryResponse.outcome.case, "result");
  assert.equal(jsonResponse.outcome.case, "result");
  assert.deepEqual(jsonResponse, binaryResponse);
});

test("malformed protobuf and ProtoJSON fail inside typed responses", () => {
  const malformedProtobuf = fromBinary(
    CodecApiOperationResponseSchema,
    processOperation(bytes(0xff)),
  );
  assert.equal(malformedProtobuf.outcome.case, "error");
  const protobufError = malformedProtobuf.outcome.value;
  assert.equal(protobufError.error.case, "boundary");
  assert.equal(
    protobufError.error.value.reason,
    CodecErrorReason.BOUNDARY_MALFORMED_PROTOBUF,
  );

  const malformedJson = fromBinary(
    CodecApiOperationResponseSchema,
    processOperationJson(new TextEncoder().encode('{"unknownOperation":{}}')),
  );
  assert.equal(malformedJson.outcome.case, "error");
  const jsonError = malformedJson.outcome.value;
  assert.equal(jsonError.error.case, "boundary");
  assert.equal(
    jsonError.error.value.reason,
    CodecErrorReason.BOUNDARY_MALFORMED_JSON,
  );
});

test("WASM boundaries reject oversized non-proto inputs before codec allocation", () => {
  const oversizedRaw = new Uint8Array(MAX_CODEC_FFI_INPUT_BYTES + 1);
  assertCodecError(() => base64Encode(oversizedRaw), "invalid-input");
  const oversizedPem = utf8(
    `-----BEGIN PUBLIC KEY-----\n${"A".repeat(MAX_CODEC_PEM_INPUT_BYTES)}\n-----END PUBLIC KEY-----`,
  );
  assert.ok(oversizedPem.length > MAX_CODEC_PEM_INPUT_BYTES);
  assertCodecError(() => decodePem(oversizedPem), "invalid-input");
  const oversizedJsonString = `"${"a".repeat(MAX_CODEC_FFI_INPUT_BYTES)}"`;
  assert.ok(utf8(oversizedJsonString).length > MAX_CODEC_FFI_INPUT_BYTES);
  assertCodecError(
    () => canonicalizeJsonText(oversizedJsonString),
    "invalid-input",
  );
});

test("WASM string boundaries enforce UTF-8 byte length before Rust string copy", () => {
  const threeByteScalar = "\u0800";
  const jsonText = JSON.stringify(
    threeByteScalar.repeat(Math.floor(MAX_CODEC_FFI_INPUT_BYTES / 3) + 1),
  );
  assert.ok(jsonText.length <= MAX_CODEC_FFI_INPUT_BYTES);
  assert.ok(utf8(jsonText).length > MAX_CODEC_FFI_INPUT_BYTES);
  assertCodecError(() => canonicalizeJsonText(jsonText), "invalid-input");

  const aggregateBoundaryText = threeByteScalar.repeat(
    Math.floor(MAX_CODEC_FFI_INPUT_BYTES / 6) + 1,
  );
  assert.ok(aggregateBoundaryText.length * 2 <= MAX_CODEC_FFI_INPUT_BYTES);
  assert.ok(utf8(aggregateBoundaryText).length * 2 > MAX_CODEC_FFI_INPUT_BYTES);
  assertWasmError(
    () => wasm.bindingTypeMatchesCodec(aggregateBoundaryText, aggregateBoundaryText),
    "invalid-input",
  );
});

test("raw WASM string exports reject repeated nulls without exhausting the bindgen stack", () => {
  for (let attempt = 0; attempt < 1_025; attempt += 1) {
    assertWasmError(() => wasm.canonicalizeJson(null), "invalid-input");
  }
  assert.equal(wasm.canonicalizeJson("null"), "null");
  wasm.reinstantiate();
  assert.equal(wasm.canonicalizeJson("null"), "null");
});

test("WASM operation boundaries enforce oversized operation inputs", () => {
  for (const excess of [1, 16]) {
    const binaryInput = new Uint8Array(MAX_CODEC_PROTO_MESSAGE_BYTES + excess);
    const binaryOutput = processOperation(binaryInput);
    assert.deepEqual(binaryOutput, wasm.processOperation(binaryInput));
    const binary = fromBinary(CodecApiOperationResponseSchema, binaryOutput);
    assert.equal(binary.outcome.case, "error");
    assert.equal(binary.outcome.value.error.case, "boundary");
    assert.equal(binary.outcome.value.error.value.reason, CodecErrorReason.BOUNDARY_RESOURCE_LIMIT_EXCEEDED);

    const jsonInput = new Uint8Array(MAX_CODEC_PROTO_JSON_BYTES + excess);
    const jsonOutput = processOperationJson(jsonInput);
    assert.deepEqual(jsonOutput, wasm.processOperationJson(jsonInput));
    assert.deepEqual(jsonOutput, binaryOutput);
  }
});
