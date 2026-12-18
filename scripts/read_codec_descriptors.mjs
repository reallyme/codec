// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { fromBinary } = require("@bufbuild/protobuf");
const { FileDescriptorProtoSchema, EnumDescriptorProtoSchema, FileDescriptorSetSchema, FieldDescriptorProto_Label: Label, FieldDescriptorProto_Type: Type } =
  require("@bufbuild/protobuf/wkt");

export function readCodecDescriptors(root) {
  const bytes = execFileSync("buf", ["build", "--as-file-descriptor-set", "-o", "-"], { cwd: root });
  const descriptor = fromBinary(FileDescriptorSetSchema, bytes);
  const file = descriptor.file.find((entry) => entry.name === "reallyme/codec/v1/codec.proto");
  if (file?.package !== "reallyme.codec.v1") throw new TypeError("missing codec schema");
  return file;
}

// Presence and oneofs require distinct representations. Never silently flatten
// a field that stops being an implicit scalar or a repeated value.
export function viewFields(messages, name) {
  const message = messages.get(name);
  if (!message || message.oneofDecl.length || !message.field.length) throw new TypeError("unsupported view contract");
  return message.field.map((field) => {
    if (field.proto3Optional || field.options || field.label === Label.REQUIRED) {
      throw new TypeError("unsupported view field");
    }
    const type = field.typeName
      ? field.typeName.replace(/^\.reallyme\.codec\.v1\./u, "")
      : Type[field.type].toLowerCase();
    return [field.name, field.label === Label.REPEATED ? "repeated " + type : type];
  });
}

// SourceCodeInfo identifies a declaration by alternating descriptor field
// numbers and repeated indices. Use the generated descriptor definitions so
// a formatting change in the schema cannot silently drop an enum member.
export function enumMembers(file, name) {
  const index = file.enumType.findIndex((entry) => entry.name === name);
  if (index < 0 || !file.sourceCodeInfo) throw new TypeError("missing enum metadata");
  const comments = new Map();
  for (const { path, leadingComments } of file.sourceCodeInfo.location) {
    if (path.length === 4 && path[0] === FileDescriptorProtoSchema.field.enumType.number &&
        path[1] === index && path[2] === EnumDescriptorProtoSchema.field.value.number) {
      comments.set(path[3], leadingComments);
    }
  }
  return file.enumType[index].value.map(({ name: identifier, number }, position) =>
    ({ identifier, number, metadata: comments.get(position) ?? "" }));
}
