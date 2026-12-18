// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readCodecDescriptors } from "./read_codec_descriptors.mjs";
import { parserViews } from "./generate_parser_views.mjs";
import { swiftFacade } from "./generate_swift_facade.mjs";
import { mobileProviders } from "./generate_mobile_providers.mjs";
import { cborFactories } from "./generate_cbor_factories.mjs";
import { encodingViews } from "./generate_encoding_views.mjs";
import { wasmExports } from "./generate_wasm_exports.mjs";
import { wireViews } from "./generate_wire_views.mjs";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { clone } = require("@bufbuild/protobuf");
const { FileDescriptorProtoSchema } = require("@bufbuild/protobuf/wkt");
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
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const schema = messages(file);
  schema.get("CodecApiOperationResult").field.find((f) => f.name === "base64_encode").number++;
  assert.throws(() => encodingViews(file, schema), TypeError);
});

test("optional presence cannot disappear in a native projection", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const schema = messages(file);
  schema.get("CodecTextRequest").field[0].proto3Optional = true;
  assert.throws(() => encodingViews(file, schema), TypeError);
});

test("Rust declaration metadata accepts identifiers only", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes("rust-api:"));
  location.leadingComments = location.leadingComments.replace("rust-api: ", "rust-api: arbitrary_code(); ");
  assert.throws(() => encodingViews(file, messages(file)), TypeError);
});

test("duplicated error annotations fail closed", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes("rust-error:"));
  location.leadingComments += location.leadingComments;
  assert.throws(() => encodingViews(file, messages(file)), TypeError);
});

test("map preflight refuses a second ProtoJSON spelling", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const schema = messages(file);
  schema.get("CodecGeneralCborMap").field[0].jsonName = "pairs";
  assert.throws(() => wireViews(file, schema), TypeError);
});

test("WASM projection rejects result tag drift and added payload fields", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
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
    const file = clone(FileDescriptorProtoSchema, descriptor);
    const location = file.sourceCodeInfo.location.find((l) => l.leadingComments?.includes(prefix));
    location.leadingComments += location.leadingComments;
    assert.throws(() => generate(file, messages(file)), TypeError);
  }
});

const camel = (name) => name.toLowerCase().replace(/_([a-z])/gu, (_, initial) => initial.toUpperCase());
const upperCamel = (name) => name[0].toUpperCase() + camel(name).slice(1);

test("native projections are bound to reader operations and their source spans", () => {
  const build = (file) => new Map(parserViews(file, messages(file), camel, upperCamel));
  const output = build(descriptor);
  assert.match(output.get("crates/codec/src/generated/der_reader.rs"), /pub fn read_boolean/u);
  assert.match(output.get("crates/cbor/src/generated/general_frame.rs"), /pub fn tagged_bytes/u);
  for (const [message, field] of [
    ["CodecApiOperationResult", "der_decode"], ["CodecApiOperationRequest", "der_read"],
    ["CodecGeneralCborFrame", "received"], ["CodecTlvIdentifier", "identifier"],
    ["CodecTlvLength", "declared_value_length"], ["CodecByteSpan", "offset"],
  ]) {
    const file = clone(FileDescriptorProtoSchema, descriptor);
    messages(file).get(message).field.find((item) => item.name === field).name = "different";
    assert.throws(() => build(file), TypeError, message + "." + field);
  }
});

test("TS and Swift projections follow the request field type and refuse unpaired results", () => {
  const file = clone(FileDescriptorProtoSchema, descriptor);
  const schema = messages(file);
  const ts = () => new Map(wasmExports(file, schema, "operations")).get("packages/ts/src/proto/generated/bindings.ts");
  const swift = () => new Map(swiftFacade(schema, camel)).get("packages/swift/Sources/ReallyMeCodec/Generated/CodecFacade.swift");
  assert.match(ts(), /multikeyParse: \(multikey: string\) => ReallyMeParsedMultikey/u);
  assert.match(swift(), /multikeyParse\(_ multikey: String\)/u);
  schema.get("CodecMultikeyParseRequest").field[0].type = schema.get("CodecBytesRequest").field[0].type;
  assert.match(ts(), /multikeyParse: \(multikey: Uint8Array\) => ReallyMeParsedMultikey/u);
  assert.match(swift(), /multikeyParse\(_ multikey: \[UInt8\]\)/u);
  schema.get("CodecApiOperationResult").field.find((item) => item.name === "multikey_parse").number++;
  assert.throws(ts, TypeError);
  assert.throws(swift, TypeError);
});

test("mobile provider projections reject drift in library policy, PEM ownership and CBOR wrappers", () => {
  const schema = messages(clone(FileDescriptorProtoSchema, descriptor));
  assert.equal(mobileProviders(schema).length, 2);
  assert.equal(cborFactories(schema).length, 2);
  const fields = schema.get("CodecVerifiedLibraryRequest").field;
  const digest = fields.pop();
  assert.throws(() => mobileProviders(schema), TypeError);
  fields.push(digest);
  schema.get("CodecPemDecodeResult").field[1].name = "unowned";
  assert.throws(() => mobileProviders(schema), TypeError);
  schema.get("CodecDeterministicCborValue").field[1].typeName = ".reallyme.codec.v1.CodecTextResult";
  assert.throws(() => cborFactories(schema), TypeError);
});
