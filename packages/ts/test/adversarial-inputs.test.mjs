// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { MAX_CODEC_FFI_INPUT_BYTES } from "../dist/boundary.js";
import * as wasm from "../dist/wasm/reallyme_codec_wasm.js";
import {
  ReallyMeCodecError,
  bindingTypeMatchesCodec,
  dagCborDecode,
  dagCborEncode,
  decodePem,
  deterministicCborDecode,
  deterministicCborEncode,
  encodePem,
  installReallyMeCodecWasmProvider,
  multicodecPrefixForName,
  multikeyEncode,
  requireSupportedMulticodec,
  tryParseCid,
  validateKeyBinding,
} from "../dist/index.js";

wasm.initSync({
  module: readFileSync(new URL("../dist/wasm/reallyme_codec_wasm_bg.wasm", import.meta.url)),
});
installReallyMeCodecWasmProvider(wasm);

const assertInvalidInput = (operation) => {
  assert.throws(
    operation,
    (error) => error instanceof ReallyMeCodecError && error.code === "invalid-input",
  );
};

test("CBOR encoders reject exotic Uint8Array views, safely snapshot resizable/shared buffers, and reject oversized decimal strings", () => {
  class SubUint8Array extends Uint8Array {}

  const ownLength = Uint8Array.of(1, 2, 3, 4);
  Object.defineProperty(ownLength, "length", { value: 0 });

  const ownCtor = Uint8Array.of(1, 2, 3);
  Object.defineProperty(ownCtor, "constructor", {
    value: { [Symbol.species]: SubUint8Array },
  });

  const hostileViews = [
    ownLength,
    ownCtor,
    new SubUint8Array([1, 2, 3]),
    new Proxy(Uint8Array.of(1, 2, 3), {}),
  ];

  for (const hostile of hostileViews) {
    assertInvalidInput(() => deterministicCborEncode({ type: "bytes", value: hostile }));
    assertInvalidInput(() => dagCborEncode({ type: "bytes", value: hostile }));
  }

  // Length-tracking resizable/growable views must snapshot safely to their current bytes.
  const snapshottedViews = [];
  if (typeof SharedArrayBuffer === "function") {
    try {
      const growable = new SharedArrayBuffer(4, { maxByteLength: 16 });
      const view = new Uint8Array(growable);
      view.set([10, 20, 30, 40]);
      snapshottedViews.push(view);
    } catch {
      // Runtime without growable SharedArrayBuffer support.
    }
  }
  try {
    const resizable = new ArrayBuffer(4, { maxByteLength: 16 });
    const view = new Uint8Array(resizable);
    view.set([10, 20, 30, 40]);
    snapshottedViews.push(view);
  } catch {
    // Runtime without resizable ArrayBuffer support.
  }
  for (const view of snapshottedViews) {
    const detEncoded = deterministicCborEncode({ type: "bytes", value: view });
    const detDecoded = deterministicCborDecode(detEncoded);
    assert.deepEqual(detDecoded, { type: "bytes", value: Uint8Array.of(10, 20, 30, 40) });

    const dagEncoded = dagCborEncode({ type: "bytes", value: view });
    const dagDecoded = dagCborDecode(dagEncoded);
    assert.deepEqual(dagDecoded, { type: "bytes", value: Uint8Array.of(10, 20, 30, 40) });
  }

  for (const invalidDecimal of [
    "-0",
    "9223372036854775808",
    "-9223372036854775809",
    "99999999999999999999999999999",
  ]) {
    assertInvalidInput(() => dagCborEncode({ type: "int", value: invalidDecimal }));
  }
});

test("decodePem rejects hostile proxied allowedLabels traps as invalid-input", () => {
  const pemBytes = new TextEncoder().encode(
    "-----BEGIN PUBLIC KEY-----\nAQID\n-----END PUBLIC KEY-----\n",
  );
  const throwingDescriptorProxy = new Proxy(["PUBLIC KEY"], {
    getOwnPropertyDescriptor() {
      throw new Error("hostile descriptor trap");
    },
  });
  const throwingProtoProxy = new Proxy(["PUBLIC KEY"], {
    getPrototypeOf() {
      throw new Error("hostile prototype trap");
    },
  });
  assertInvalidInput(() => decodePem(pemBytes, { allowedLabels: throwingDescriptorProxy }));
  assertInvalidInput(() => decodePem(pemBytes, { allowedLabels: throwingProtoProxy }));
});

test("cross-lane edge cases fail closed with typed errors and outcomes", () => {
  // Duplicate CBOR map keys fail on encode across both CBOR profiles.
  assertInvalidInput(() =>
    dagCborEncode({
      type: "map",
      value: [
        { key: "dup", value: { type: "null" } },
        { key: "dup", value: { type: "bool", value: true } },
      ],
    }),
  );
  assertInvalidInput(() =>
    deterministicCborEncode({
      type: "map",
      value: [
        { key: { type: "text", value: "dup" }, value: { type: "null" } },
        { key: { type: "text", value: "dup" }, value: { type: "bool", value: true } },
      ],
    }),
  );

  // Empty strings fail closed across multicodec/multikey helpers.
  assertInvalidInput(() => bindingTypeMatchesCodec("", "ed25519-pub"));
  assertInvalidInput(() => bindingTypeMatchesCodec("Ed25519VerificationKey2020", ""));
  assert.throws(
    () => multicodecPrefixForName(""),
    (error) => error instanceof ReallyMeCodecError,
  );
  assert.throws(
    () => requireSupportedMulticodec(""),
    (error) => error instanceof ReallyMeCodecError,
  );
  assert.throws(
    () => multikeyEncode("", new Uint8Array(32)),
    (error) => error instanceof ReallyMeCodecError,
  );

  // validateKeyBinding rejects unknown multicodec prefixes.
  assert.throws(
    () => validateKeyBinding("Ed25519VerificationKey2020", undefined, "z6Mkunknownprefix"),
    (error) => error instanceof ReallyMeCodecError,
  );

  // tryParseCid rejects oversized inputs cleanly by returning undefined without panicking.
  assert.equal(tryParseCid("b" + "a".repeat(MAX_CODEC_FFI_INPUT_BYTES + 16)), undefined);

  // Custom > 1 MiB PEM limits are bounded consistently.
  const validPem = encodePem("PUBLIC KEY", Uint8Array.of(1, 2, 3), { maxDerLen: 2 * 1024 * 1024 });
  const decoded = decodePem(validPem, {
    maxInputLen: 2 * 1024 * 1024,
    maxDerLen: 2 * 1024 * 1024,
  });
  assert.deepEqual(decoded.der, Uint8Array.of(1, 2, 3));
});
