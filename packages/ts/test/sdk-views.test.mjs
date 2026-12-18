// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { FieldDescriptorProto_Label } from "@bufbuild/protobuf/wkt";
import { file_reallyme_codec_v1_codec as codec } from "../dist/proto.js";
import { viewFields } from "../../../scripts/read_codec_descriptors.mjs";
import { sdkViews } from "../../../scripts/generate_sdk_views.mjs";

const messages = new Map(codec.proto.messageType.map((message) => [message.name, message]));
const options = messages.get("CodecPemDecodeOptions");

test("compiled PEM views distinguish lists from scalar limits", () => {
  assert.deepEqual(viewFields(messages, options.name), [
    ["allowed_labels", "repeated CodecPemLabel"],
    ["max_input_len", "uint32"],
    ["max_der_len", "uint32"],
  ]);
});

test("a new presence rule cannot silently become a defaulted SDK field", () => {
  for (const change of [
    { oneofDecl: [{ name: "selection" }] },
    { field: [{ ...options.field[1], proto3Optional: true }] },
    { field: [{ ...options.field[1], label: FieldDescriptorProto_Label.REQUIRED }] },
    { field: [{ ...options.field[1], options: { deprecated: true } }] },
    { field: [] },
  ]) {
    const modified = new Map(messages).set(options.name, { ...options, ...change });
    assert.throws(() => viewFields(modified, options.name), TypeError);
  }
});

test("SDK generation rejects field types without a projection", () => {
  const modified = new Map(messages).set(options.name, {
    ...options,
    field: [{ ...options.field[0], typeName: ".foreign.CodecPemLabel" }],
  });
  assert.throws(() => sdkViews(modified, (key) => key), /unknown SDK field type/u);
});

test("CBOR oneof projections reject a swapped payload type", async () => {
  const { cborViews } = await import("../../../scripts/generate_cbor_views.mjs");
  const value = messages.get("CodecDeterministicCborValue");
  const modified = new Map(messages).set(value.name, {
    ...value,
    field: value.field.map((field) => field.name === "bool_value"
      ? { ...field, typeName: ".reallyme.codec.v1.CodecDeterministicCborBytes" }
      : field),
  });
  assert.throws(() => cborViews(modified), /unexpected CBOR wrapper/u);
});
