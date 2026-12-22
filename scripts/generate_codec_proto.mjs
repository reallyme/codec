#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const generators = ["protoc-gen-reallyme-buffa", "protoc-gen-reallyme-buffa-packaging"];

const fail = (message) => {
  console.error(`codec protocol generation failed: ${message}`);
  process.exit(1);
};

const arguments_ = process.argv.slice(2);
if (arguments_.length > 1 || (arguments_.length === 1 && arguments_[0] !== "--check-tools")) {
  fail("unsupported arguments");
}

// Matching package versions alone is insufficient: old upstream executables
// may coexist on PATH. Require both the fork's name and exact release output.
for (const generator of generators) {
  const result = spawnSync(generator, ["--version"], { cwd: root, encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0 || result.stdout.trim() !== `${generator} 0.1.5`) {
    fail(`install ${generator} from its published 0.1.5 package`);
  }
}
if (arguments_[0] === "--check-tools") {
  process.exit(0);
}

const toolsCheck = spawnSync(process.execPath, ["scripts/check_local_proto_tools.mjs"], {
  cwd: root, stdio: "inherit",
});
if (toolsCheck.error !== undefined || toolsCheck.status !== 0) fail("local tool checks failed");

const directory = mkdtempSync(join(tmpdir(), "codec-protobuf-"));
const descriptor = join(directory, "codec.binpb");
let failed = false;
try {
  for (const [command, arguments_] of [
    ["buf", ["lint"]],
    ["buf", ["build", "--output", descriptor]],
    ["buf", ["generate", descriptor]],
    // Build the private tooling schema separately so the public descriptor
    // set, language bindings and SDK packages never contain release types.
    ["buf", ["lint", "scripts/proto"]],
    ["buf", ["generate", "scripts/proto", "--template", "buf.gen.tools.yaml"]],
    [process.execPath, ["scripts/generate_codec_proto_support.mjs"]],
    [process.execPath, ["scripts/generate_codec_sdk_contract.mjs"]],
    [process.execPath, ["scripts/generate_codec_sdk_contract.mjs", "--check"]],
    [process.execPath, ["scripts/harden_codec_sdk_proto.mjs"]],
    [process.execPath, ["scripts/harden_codec_sdk_proto.mjs", "--check-idempotent"]],
    // Only the Buffa module root needs formatting. Never rewrite authored Rust
    // or require a complete Cargo workspace to reproduce generated sources.
    ["rustfmt", ["--edition", "2021", "crates/proto/src/generated/buffa/mod.rs"]],
  ]) {
    const result = spawnSync(command, arguments_, { cwd: root, stdio: "inherit" });
    if (result.error !== undefined || result.status !== 0) {
      failed = true;
      break;
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
if (failed) fail("generation step failed");
