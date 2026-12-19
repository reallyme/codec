// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { create, createFileRegistry, toBinary } from "@bufbuild/protobuf";
import {
  FieldDescriptorProto_Label,
  FieldDescriptorProto_Type,
  FileDescriptorProtoSchema,
  FileDescriptorSetSchema,
} from "@bufbuild/protobuf/wkt";

import { ReallyMeCodecError } from "../dist/index.js";
import { serializeExactBinary } from "../dist/serializeExactBinary.js";
import {
  CodecApiOperationRequestSchema,
  CodecBase64DecodeLimitsSchema,
  CodecBase64DecodeRequestSchema,
  CodecDerDecodeRequestSchema,
  CodecDerLimitsSchema,
  CodecGeneralCborOptionsSchema,
  CodecGeneralCborSourceRequestSchema,
  CodecJsonDecodeRequestSchema,
  CodecJsonLimitsSchema,
  CodecTlvLimitsSchema,
  CodecTlvOptionsSchema,
  CodecTlvSourceRequestSchema,
  CodecValidateKeyBindingRequestSchema,
} from "../dist/proto.js";

const buildAllScalarsSchema = () => {
  const field = (name, number, type, extra = {}) => ({
    name,
    number,
    label: FieldDescriptorProto_Label.OPTIONAL,
    type,
    jsonName: name,
    ...extra,
  });
  const file = create(FileDescriptorProtoSchema, {
    name: "synthetic_scalars.proto",
    package: "test",
    syntax: "proto3",
    messageType: [
      {
        name: "AllScalars",
        oneofDecl: [
          { name: "_opt_uint32" },
          { name: "_opt_int64" },
          { name: "_opt_bool" },
          { name: "_opt_string" },
          { name: "_opt_float" },
        ],
        field: [
          field("f_double", 1, FieldDescriptorProto_Type.DOUBLE),
          field("f_float", 2, FieldDescriptorProto_Type.FLOAT),
          field("f_int64", 3, FieldDescriptorProto_Type.INT64),
          field("f_uint64", 4, FieldDescriptorProto_Type.UINT64),
          field("f_int32", 5, FieldDescriptorProto_Type.INT32),
          field("f_fixed64", 6, FieldDescriptorProto_Type.FIXED64),
          field("f_fixed32", 7, FieldDescriptorProto_Type.FIXED32),
          field("f_bool", 8, FieldDescriptorProto_Type.BOOL),
          field("f_string", 9, FieldDescriptorProto_Type.STRING),
          field("f_bytes", 10, FieldDescriptorProto_Type.BYTES),
          field("f_uint32", 11, FieldDescriptorProto_Type.UINT32),
          field("f_sfixed32", 12, FieldDescriptorProto_Type.SFIXED32),
          field("f_sfixed64", 13, FieldDescriptorProto_Type.SFIXED64),
          field("f_sint32", 14, FieldDescriptorProto_Type.SINT32),
          field("f_sint64", 15, FieldDescriptorProto_Type.SINT64),
          field("opt_uint32", 16, FieldDescriptorProto_Type.UINT32, {
            proto3Optional: true,
            oneofIndex: 0,
          }),
          field("opt_int64", 17, FieldDescriptorProto_Type.INT64, {
            proto3Optional: true,
            oneofIndex: 1,
          }),
          field("opt_bool", 18, FieldDescriptorProto_Type.BOOL, {
            proto3Optional: true,
            oneofIndex: 2,
          }),
          field("opt_string", 19, FieldDescriptorProto_Type.STRING, {
            proto3Optional: true,
            oneofIndex: 3,
          }),
          field("opt_float", 20, FieldDescriptorProto_Type.FLOAT, {
            proto3Optional: true,
            oneofIndex: 4,
          }),
          {
            name: "rep_sint32",
            number: 21,
            label: FieldDescriptorProto_Label.REPEATED,
            type: FieldDescriptorProto_Type.SINT32,
            jsonName: "repSint32",
          },
          {
            name: "rep_fixed64",
            number: 22,
            label: FieldDescriptorProto_Label.REPEATED,
            type: FieldDescriptorProto_Type.FIXED64,
            jsonName: "repFixed64",
          },
        ],
      },
    ],
  });
  const registry = createFileRegistry(create(FileDescriptorSetSchema, { file: [file] }));
  const schema = registry.getMessage("test.AllScalars");
  assert.ok(schema);
  return schema;
};

const assertParity = (schema, message) => {
  assert.deepEqual(serializeExactBinary(schema, message), toBinary(schema, message));
};

test("serializeExactBinary preserves explicit-presence optional zero/empty/false defaults across codec.proto", () => {
  const requests = [
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "jsonDecode",
        value: create(CodecJsonDecodeRequestSchema, {
          encoded: Uint8Array.of(0x7b, 0x7d),
          limits: create(CodecJsonLimitsSchema, {
            inputBytes: 0n,
            nestingDepth: 0n,
            nodes: 0n,
            containerEntries: 0n,
            stringBytes: 0n,
            totalStringBytes: 0n,
            workBytes: 0n,
          }),
        }),
      },
    }),
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "derDecode",
        value: create(CodecDerDecodeRequestSchema, {
          encoded: Uint8Array.of(0x05, 0x00),
          limits: create(CodecDerLimitsSchema, {
            inputLen: 0n,
            nestingDepth: 0n,
            elements: 0n,
            integerLen: 0n,
          }),
        }),
      },
    }),
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "tlvReadHeader",
        value: create(CodecTlvSourceRequestSchema, {
          encoded: Uint8Array.of(0x05, 0x00),
          options: create(CodecTlvOptionsSchema, {
            limits: create(CodecTlvLimitsSchema, {
              inputBytes: 0n,
              identifierOctets: 0n,
              lengthOctets: 0n,
            }),
          }),
        }),
      },
    }),
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "generalCborFrameExact",
        value: create(CodecGeneralCborSourceRequestSchema, {
          encoded: Uint8Array.of(0xf6),
          options: create(CodecGeneralCborOptionsSchema, {
            inputBytes: 0n,
            outputBytes: 0n,
            depth: 0n,
            nodes: 0n,
            entries: 0n,
            textBytes: 0n,
            byteStringBytes: 0n,
            work: 0n,
          }),
        }),
      },
    }),
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "base64DecodeWithLimits",
        value: create(CodecBase64DecodeRequestSchema, {
          value: "",
          limits: create(CodecBase64DecodeLimitsSchema, {
            encodedInputBytes: 0n,
            decodedOutputBytes: 0n,
          }),
        }),
      },
    }),
    create(CodecApiOperationRequestSchema, {
      operation: {
        case: "validateKeyBinding",
        value: create(CodecValidateKeyBindingRequestSchema, {
          bindingType: "Ed25519VerificationKey2020",
          algorithm: "",
          multikey: "z",
        }),
      },
    }),
  ];

  for (const message of requests) {
    assertParity(CodecApiOperationRequestSchema, message);
  }
});

test("serializeExactBinary matches toBinary across every protobuf scalar wire type and rejects float overflow", () => {
  const schema = buildAllScalarsSchema();

  const cases = [
    create(schema, {
      fDouble: -0.0,
      fFloat: 1.5,
      fInt64: -9_223_372_036_854_775_808n,
      fUint64: 18_446_744_073_709_551_615n,
      fInt32: -2_147_483_648,
      fFixed64: 0x0123_4567_89ab_cdefn,
      fFixed32: 0xdead_beef,
      fBool: true,
      fString: "hello \u00e9 \ud83d\ude00",
      fBytes: Uint8Array.of(0, 1, 255),
      fUint32: 4_294_967_295,
      fSfixed32: -2_147_483_648,
      fSfixed64: -9_223_372_036_854_775_808n,
      fSint32: -1,
      fSint64: -9_223_372_036_854_775_808n,
      optUint32: 0,
      optInt64: 0n,
      optBool: false,
      optString: "",
      optFloat: 0,
      repSint32: [0, -1, 1, -2_147_483_648, 2_147_483_647],
      repFixed64: [0n, 1n, 18_446_744_073_709_551_615n],
    }),
    create(schema, {
      fDouble: Number.POSITIVE_INFINITY,
      fFloat: Number.NEGATIVE_INFINITY,
      fSint32: 2_147_483_647,
      fSint64: 9_223_372_036_854_775_807n,
      optFloat: -0.0,
    }),
    create(schema, {
      fDouble: Number.NaN,
      fFloat: Number.NaN,
      optFloat: 3.4028234663852886e38, // exact max finite binary32
    }),
  ];

  for (const message of cases) {
    assertParity(schema, message);
  }

  for (const overflow of [3.5e38, -3.5e38, Number.MAX_VALUE]) {
    assert.throws(
      () => serializeExactBinary(schema, create(schema, { fFloat: overflow })),
      (error) => error instanceof ReallyMeCodecError && error.code === "provider-failure",
    );
  }
});
