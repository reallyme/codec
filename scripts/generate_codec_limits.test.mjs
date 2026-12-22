// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../", import.meta.url));
const swiftFile = "packages/swift/Sources/ReallyMeCodec/CallCodecWithRustCAbi.swift";
const declaration = /private let maxProtoJsonRequestLength = [\d_]+/u;
const inputs = [
  "scripts/generate_codec_limits.mjs", "scripts/read_codec_limits.mjs",
  "scripts/read_codec_descriptors.mjs", "buf.yaml", "crates/proto/proto/reallyme/codec/v1/codec.proto",
  "crates/proto/src/limits.rs",
  "packages/kotlin/src/main/kotlin/me/really/codec/CodecWireLimits.kt",
  swiftFile, "packages/swift/Sources/ReallyMeCodec/ValidateDeterministicCbor.swift",
  "packages/ts/src/proto/generated/limits.ts",
];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "codec-limit-generation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const relative of inputs) {
    const destination = join(root, relative);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(repository, relative), destination);
  }
  symlinkSync(join(repository, "packages/ts/node_modules"), join(root, "packages/ts/node_modules"), "dir");
  return { root, run: (mode) => spawnSync(process.execPath,
    ["scripts/generate_codec_limits.mjs", mode], { cwd: root, encoding: "utf8" }) };
}

test("limit generation checks and repairs the Swift ProtoJSON transport cap", (t) => {
  const { root, run } = fixture(t);
  const file = join(root, swiftFile);
  const original = readFileSync(file, "utf8");
  assert.equal(run("--check").status, 0);
  writeFileSync(file, original.replace(declaration, "private let maxProtoJsonRequestLength = 1"));
  const rejected = run("--check");
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /codec limits differ from codec.proto/u);
  assert.equal(run("--write").status, 0);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(run("--check").status, 0);
});

test("Swift ProtoJSON cap follows changed shared payload and framing limits", (t) => {
  const { root, run } = fixture(t);
  const path = join(root, "crates/proto/proto/reallyme/codec/v1/codec.proto");
  const source = readFileSync(path, "utf8");
  writeFileSync(path, source.replace("tlv.maximumInputBytes 16777216", "tlv.maximumInputBytes 16777223")
    .replace("protobuf.fixedOperationBytes 4096", "protobuf.fixedOperationBytes 4128"));
  assert.notEqual(run("--check").status, 0);
  assert.equal(run("--write").status, 0);
  const expected = Math.ceil(16777223 / 3) * 4 + 4128;
  const text = readFileSync(join(root, swiftFile), "utf8");
  const actual = text.match(declaration)?.[0].split(" = ")[1].replaceAll("_", "");
  assert.equal(actual, String(expected));
  assert.equal(run("--check").status, 0);
});

test("limits reject a descriptor with the expected file name but the wrong package before writing", (t) => {
  const { root, run } = fixture(t);
  const path = join(root, "crates/proto/proto/reallyme/codec/v1/codec.proto");
  const original = readFileSync(join(root, swiftFile));
  const source = readFileSync(path, "utf8");
  writeFileSync(path, source.replaceAll("reallyme.codec.v1", "reallyme.unrelated.v1")
    .replace("tlv.maximumInputBytes 16777216", "tlv.maximumInputBytes 16777223"));
  for (const mode of ["--check", "--write"]) {
    const rejected = run(mode);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /missing codec schema/u);
  }
  assert.deepEqual(readFileSync(join(root, swiftFile)), original);
});
