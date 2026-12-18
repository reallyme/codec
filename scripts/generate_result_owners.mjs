// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } =
  require("@bufbuild/protobuf/wkt");

const root = "CodecApiOperationResult";

// A result can carry bytes through a recursive message graph. Compute the
// transitive set first so a cycle cannot hide a byte field from either pass.
export function resultOwners(messages, lowerCamel) {
  function child(field) {
    if (field.type !== Type.MESSAGE) return undefined;
    const name = field.typeName.replace(/^\.reallyme\.codec\.v1\./u, "");
    if (!messages.has(name)) throw new TypeError("unknown result message");
    return name;
  }
  const reachable = new Set([root]);
  for (const name of reachable) {
    for (const field of messages.get(name).field) {
      const next = child(field);
      if (next) reachable.add(next);
    }
  }
  const owners = new Set();
  const managed = (field) => field.type === Type.BYTES || owners.has(child(field));
  let previous;
  do {
    previous = owners.size;
    for (const name of reachable) {
      if (messages.get(name).field.some(managed)) owners.add(name);
    }
  } while (owners.size !== previous);
  if (!owners.has(root)) throw new TypeError("missing byte-bearing result");

  const lines = [
    'import { snapshotProviderBytes } from "../../readOutput.js";',
    "import type {", ...[...owners].sort().map((name) => "  " + name + ","),
    '} from "./reallyme/codec/v1/codec_pb.js";',
    "",
    "// Detach views before wiping the serialized response. On partial failure,",
    "// the same traversal wipes both copied bytes and the remaining views.",
    "export const detachGeneratedOperationResultBytes = (result: CodecApiOperationResult): void => {",
    '  visitCodecApiOperationResult(result, "detach");', "};", "",
    "export const clearGeneratedOperationResult = (result: CodecApiOperationResult): void => {",
    '  visitCodecApiOperationResult(result, "wipe");', "};",
  ];
  function visit(field, path, indent) {
    const target = child(field);
    if (field.label === Label.REPEATED) {
      if (!target) throw new TypeError("unsupported repeated byte owner");
      lines.push(indent + "for (const item of " + path + ") {",
        indent + "  visit" + target + "(item, action);", indent + "}");
    } else if (target) {
      lines.push(indent + "visit" + target + "(" + path + ", action);");
    } else {
      lines.push(indent + 'if (action === "wipe") {', indent + "  " + path + ".fill(0);",
        indent + "} else {", indent + "  " + path + " = snapshotProviderBytes(" + path + ");",
        indent + "}");
    }
  }
  for (const name of [...owners].sort()) {
    const message = messages.get(name);
    lines.push("", "function visit" + name + "(",
      "  message: " + name + " | undefined,", '  action: "detach" | "wipe",',
      "): void {", "  if (message === undefined) return;");
    for (const field of message.field.filter(managed)) {
      if (field.proto3Optional) throw new TypeError("unsupported optional owner");
      if (!Object.hasOwn(field, "oneofIndex")) visit(field, "message." + lowerCamel(field.name), "  ");
    }
    for (const [index, group] of message.oneofDecl.entries()) {
      const fields = message.field.filter((field) =>
        Object.hasOwn(field, "oneofIndex") && field.oneofIndex === index && !field.proto3Optional);
      if (!fields.length) continue;
      const path = "message." + lowerCamel(group.name);
      if (fields.some(managed)) {
        lines.push("  switch (" + path + ".case) {");
        for (const field of fields.filter(managed)) {
          lines.push('    case "' + lowerCamel(field.name) + '":');
          visit(field, path + ".value", "      ");
          lines.push("      break;");
        }
        lines.push("  }");
      }
      lines.push('  if (action === "wipe") ' + path + " = { case: undefined };");
    }
    lines.push("}");
  }
  return lines.join("\n") + "\n";
}
