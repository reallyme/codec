// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";

const approved = resolve(import.meta.dirname, "..");
const bin = resolve(approved, "../bin");
const modules = "packages/ts/node_modules";
const entry = "packages/ts/src/proto.ts";

export function verifyTools(directory, hashes) {
  const tools = ["buf", "rustfmt", "protoc", "protoc-gen-swift"];
  if (hashes.length !== tools.length) throw new TypeError("missing generator digests");
  for (const [index, name] of tools.entries()) {
    const digest = createHash("sha256").update(readFileSync(join(directory, name))).digest("hex");
    if (hashes[index] !== digest) throw new TypeError("generator executable changed");
  }
}

if (import.meta.main) {
  if (process.env.REALLYME_PROVENANCE_ISOLATED !== "1") {
    throw new TypeError("expected an isolated generator directory");
  }
  verifyTools(bin, process.argv.slice(2));
  symlinkSync(join(approved, modules), modules);
  try {
    execFileSync(process.execPath, ["scripts/generate_codec_proto.mjs"], {
      env: { ...process.env, PATH: bin + ":/usr/bin:/bin" }, stdio: "inherit",
    });
    // The shared verifier inventories directories only. Compare the loose
    // entry point independently before returning the remaining output tree.
    if (!readFileSync(entry).equals(readFileSync(join(approved, entry)))) {
      throw new TypeError("generated TypeScript facade changed");
    }
    unlinkSync(entry);
  } finally {
    unlinkSync(modules);
  }
}
