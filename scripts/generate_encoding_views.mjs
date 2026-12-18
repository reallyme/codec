// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";
import { enumMembers } from "./read_codec_descriptors.mjs";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FileDescriptorProtoSchema, DescriptorProtoSchema, FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } =
  require("@bufbuild/protobuf/wkt");

const families = new Map([
  ["base64", "Base64Error"], ["base64url", "Base64UrlError"], ["hex", "HexError"], ["jcs", "JcsError"],
]);
const proto = "codec_proto::generated::proto::reallyme::codec::v1::";

// Metadata selects the public Rust name. The payload types and wire tag must
// agree on both sides of the operation before a native wrapper can be emitted.
function payload(messages, branch) {
  const message = messages.get(branch?.typeName?.replace(/^\.reallyme\.codec\.v1\./u, ""));
  const field = message?.field[0];
  if (!field || field.name !== "value" || field.number !== 1 || field.proto3Optional ||
      field.label !== Label.OPTIONAL || message.oneofDecl.length || ![Type.STRING, Type.BYTES].includes(field.type)) {
    throw new TypeError("unsupported encoding payload");
  }
  const limits = message.field[1];
  if (message.field.length > 1 && (message.field.length !== 2 || limits.name !== "limits" ||
      limits.typeName !== ".reallyme.codec.v1.CodecBase64DecodeLimits" || limits.number !== 2 ||
      limits.label !== Label.OPTIONAL || limits.type !== Type.MESSAGE)) {
    throw new TypeError("unsupported encoding limits");
  }
  return { text: field.type === Type.STRING, limits: Boolean(limits) };
}

function operations(file, messages) {
  const request = messages.get("CodecApiOperationRequest");
  const results = messages.get("CodecApiOperationResult").field;
  const prefix = [FileDescriptorProtoSchema.field.messageType.number,
    file.messageType.indexOf(request), DescriptorProtoSchema.field.field.number];
  const entries = [];
  for (const { path, leadingComments } of file.sourceCodeInfo.location) {
    if (path.length !== 4 || !prefix.every((number, index) => path[index] === number) ||
        !leadingComments?.includes("rust-api:")) continue;
    const annotations = leadingComments.split("\n").map((line) => line.trim())
      .filter((line) => line.startsWith("rust-api:"));
    if (annotations.length !== 1) throw new TypeError("ambiguous Rust annotation");
    const match = /^rust-api: (\w+) ([a-z][a-z0-9_]*)(?: input=([1-9]\d*))?(?: output=([1-9]\d*))?(?: append=([a-z][a-z0-9_]*))?(?: depth=([1-9]\d*))?$/u.exec(annotations[0]);
    if (!match || !families.has(match[1])) throw new TypeError("invalid Rust encoding declaration");
    const [, family, name, input, output, append, depth] = match;
    const branch = request.field[path[3]];
    const result = results.find((field) => field.number === branch.number && field.name === branch.name);
    const source = payload(messages, branch);
    const target = payload(messages, result);
    if ((family === "jcs") !== Boolean(depth) ||
        (depth && (input || output || append || !target.text || !source.text || !Number.isSafeInteger(Number(depth)))) ||
        target.limits || (!depth && target.text && source.text) || (append && !target.text) ||
        (output && !input) || (source.limits && (family !== "base64" || !source.text || target.text))) {
      throw new TypeError("inconsistent Rust encoding operation");
    }
    entries.push({ family, name, input, output, append, depth, source, target, operation: branch.name });
  }
  return entries;
}

function errors(file, family, error) {
  const variants = new Map();
  for (const { metadata, identifier } of enumMembers(file, "CodecErrorReason")) {
    for (const line of metadata.trim().split("\n")) {
      if (!line.trim().startsWith("rust-error:")) continue;
      const match = /^rust-error: (\w+) ([A-Z][A-Za-z0-9]*) ([a-z0-9 -]+)$/u.exec(line.trim());
      if (!match || !families.has(match[1]) || !identifier.startsWith(match[1] === "jcs" ? "CODEC_ERROR_REASON_CANONICAL_" : "CODEC_ERROR_REASON_BASE_")) {
        throw new TypeError("invalid encoding failure mapping");
      }
      if (match[1] !== family) continue;
      if (variants.has(match[2])) throw new TypeError("duplicate encoding failure");
      variants.set(match[2], { text: match[3], identifier });
    }
  }
  if (!variants.size) throw new TypeError("missing encoding failures");
  const lines = ["/// Schema-defined failures for " + family + ".",
    "#[derive(Debug, thiserror::Error" + (["hex", "jcs"].includes(family) ? ", Eq, PartialEq" : "") + ")]",
    "#[non_exhaustive]", "pub enum " + error + " {"];
  for (const [variant, { text, identifier }] of variants) {
    lines.push("    /// `" + identifier + "`.", '    #[error("' + text + '")]', "    " + variant + ",");
  }
  lines.push("}");
  if (family === "base64") {
    lines.push("impl " + error + " {", "    /// The protobuf reason for this failure.",
      "    #[must_use]", "    pub const fn reason(&self) -> " + proto + "CodecErrorReason {",
      "        use " + proto + "CodecErrorReason as R;", "        match self {");
    for (const [variant, { identifier }] of variants) {
      lines.push("            Self::" + variant + " => R::" + identifier + ",");
    }
    lines.push("        }", "    }", "}");
  }
  return lines;
}

export function encodingViews(file, messages) {
  const entries = operations(file, messages);
  return [...families].map(([family, error]) => {
    const lines = errors(file, family, error);
    const names = new Set();
    for (const entry of entries.filter((item) => item.family === family)) {
      const { source, target, name, input, output, append, operation } = entry;
      if (names.has(name)) throw new TypeError("duplicate encoding function");
      names.add(name);
      if (entry.depth) {
        lines.push("/// Maximum array and object nesting accepted during parsing and canonicalization.",
          "pub const MAX_NESTING_DEPTH: usize = " + entry.depth + ";",
          "pub use canonicalize::" + name + ";",
          "const _: fn(&str) -> Result<String, " + error + "> = canonicalize::" + name + ";");
        continue;
      }
      if (input) lines.push("/// Default maximum encoded input size in bytes.",
        "pub const MAX_" + family.toUpperCase() + "_INPUT_LEN: usize = " + input + ";");
      if (output) lines.push("const DEFAULT_BASE64_DECODED_OUTPUT_BYTES: usize = " + output + ";");
      if (source.limits) lines.push("/// Independent encoded and decoded byte budgets.",
        "pub use " + proto + "CodecBase64DecodeLimits as Base64DecodeLimits;");
      const argument = source.text ? "&str" : "&[u8]";
      const params = source.limits ? ", &Base64DecodeLimits" : "";
      const result = source.limits ? "DecodedBytes" : "Vec<u8>";
      const returnType = target.text ? "String" : "Result<" + result + ", " + error + ">";
      const module = target.text ? "encode" : "decode";
      lines.push("pub use " + module + "::" + name + ";",
        "const _: fn(" + argument + params + ") -> " + returnType + " = " + module + "::" + name + ";");
      if (append) lines.push("pub use encode::" + append + ";",
        "const _: fn(" + argument + ", &mut String) -> Result<(), " + error + "> = encode::" + append + ";");
    }
    if (!names.size) throw new TypeError("missing encoding interface");
    return ["crates/" + family + "/src/generated/api.rs", lines.join("\n") + "\n"];
  });
}
