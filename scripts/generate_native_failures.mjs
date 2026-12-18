// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { enumMembers } from "./read_codec_descriptors.mjs";

export function failures(file, kind, { extra = [], fields = new Map(), exhaustive = false, copy = true } = {}) {
  const members = new Map();
  for (const { identifier, metadata } of enumMembers(file, "CodecErrorReason")) {
    for (const line of metadata.split("\n")) {
      if (!line.trim().startsWith("rust-failure:")) continue;
      const match = /^rust-failure: ([A-Z]\w*) ([A-Z]\w*) ([a-zA-Z0-9 :/.,'_=(){}-]+)$/u.exec(line.trim());
      if (!match) throw new TypeError("invalid native failure");
      if (match[1] !== kind) continue;
      const [, , name, description] = match;
      if (members.has(name)) throw new TypeError("ambiguous failure");
      const context = fields.get(name) ?? (name === "DisallowedSimpleValue" ? " {\n        /// Unsupported simple value.\n        value: u64,\n    }" :
        name === "DisallowedMajorType" ? " {\n        /// Rejected major type.\n        major: u8,\n    }" : "");
      // Diagnostics may interpolate only fixed classifications and sizes.
      const plain = description.replace(/\{(\w+)\}/gu, (_, field) => {
        if (kind !== "MultikeyError" || !(field === "0" ? context === "(usize)" :
            /^[a-z_]+$/u.test(field) && context.includes(" " + field + ": "))) {
          throw new TypeError("undeclared diagnostic field");
        }
        return "";
      });
      if (/[{}]/u.test(plain)) throw new TypeError("invalid diagnostic syntax");
      members.set(name, `    /// ${identifier}.\n    #[error("${description}")]\n    ${name}${context},`);
    }
  }
  if (!members.size) throw new TypeError("missing native failures");
  return `/// Errors classified by CodecErrorReason.
#[derive(Debug, thiserror::Error${copy ? ", Clone, Copy, PartialEq, Eq" : ""})]
${exhaustive ? "" : "#[non_exhaustive]\n"}pub enum ${kind} {
${[...members.values(), ...extra].join("\n")}
}
`;
}
