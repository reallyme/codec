// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readCodecDescriptors } from "./read_codec_descriptors.mjs";
import { encodingViews } from "./generate_encoding_views.mjs";
import { wasmExports } from "./generate_wasm_exports.mjs";
import { wireViews } from "./generate_wire_views.mjs";

const descriptor = readCodecDescriptors(fileURLToPath(new URL("../", import.meta.url)));
function messages(file) {
  return new Map(file.messageType.map((type) => [type.name, type]));
}

test("every declared message is admitted by the generated sealed wire interface", () => {
  const schema = messages(descriptor);
  const api = new Map(wireViews(descriptor, schema)).get("crates/proto/src/generated/wire_api.rs");
  const admitted = [...api.matchAll(/impl Sealed for schema::(\w+) \{\}/gu)].map((match) => match[1]);
  assert.deepEqual(admitted, [...schema.keys()]);
  assert.doesNotMatch(api, /impl<.*> Sealed/u);
});

test("native encoding declarations require matching operation and result tags", () => {
  const file = structuredClone(descriptor);
  const schema = messages(file);
  schema.get("CodecApiOperationResult").field.find((f) => f.name === "base64_encode").number++;
  assert.throws(() => encodingViews(file, schema), TypeError);
});

test("optional presence cannot disappear in a native projection", () => {
  const file = structuredClone(descriptor);
  const schema = messages(file);
  schema.get("CodecTextRequest").field[0].proto3Optional = true;
  assert.throws(() => encodingViews(file, schema), TypeError);
});

test("Rust declaration metadata accepts identifiers only", () => {
  const file = structuredClone(descriptor);
  const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes("rust-api:"));
  location.leadingComments = location.leadingComments.replace("rust-api: ", "rust-api: arbitrary_code(); ");
  assert.throws(() => encodingViews(file, messages(file)), TypeError);
});

test("duplicated error annotations fail closed", () => {
  const file = structuredClone(descriptor);
  const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes("rust-error:"));
  location.leadingComments += location.leadingComments;
  assert.throws(() => encodingViews(file, messages(file)), TypeError);
});

test("map preflight refuses a second ProtoJSON spelling", () => {
  const file = structuredClone(descriptor);
  const schema = messages(file);
  schema.get("CodecGeneralCborMap").field[0].jsonName = "pairs";
  assert.throws(() => wireViews(file, schema), TypeError);
});

test("WASM projection rejects result tag drift and added payload fields", () => {
  const file = structuredClone(descriptor);
  const schema = messages(file);
  assert.match(wasmExports(file, schema), /js_name = base64Encode/u);
  const result = schema.get("CodecApiOperationResult").field.find((f) => f.name === "base64_encode");
  result.number++;
  assert.throws(() => wasmExports(file, schema), TypeError);
  result.number--;
  schema.get("CodecTextResult").field.push({ name: "extra", number: 2 });
  assert.throws(() => wasmExports(file, schema), TypeError);
});

test("duplicated projection annotations fail closed", () => {
  for (const [prefix, generate] of [["rust-api:", encodingViews], ["wasm:", wasmExports]]) {
    const file = structuredClone(descriptor);
    const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes(prefix));
    location.leadingComments += location.leadingComments;
    assert.throws(() => generate(file, messages(file)), TypeError);
  }
});
