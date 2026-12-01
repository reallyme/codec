// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Swift manifest admits only explicit, existing runtime library files", async (t) => {
  const compiler = spawnSync("swift", ["--version"], { encoding: "utf8", timeout: 60_000 });
  if (compiler.error?.code === "ENOENT") {
    t.skip("Swift is not installed on this tooling host");
    return;
  }
  assert.equal(compiler.error, undefined);
  assert.equal(compiler.status, 0, compiler.stderr);
  const version = /Swift version (\d+)\.(\d+)/u.exec(compiler.stdout);
  assert.notEqual(version, null, compiler.stdout);
  if (Number(version[1]) < 6 || (Number(version[1]) === 6 && Number(version[2]) < 3)) {
    t.skip("The package manifest requires Swift 6.3 or newer");
    return;
  }

  const root = mkdtempSync(join(tmpdir(), "codec-swift-manifest-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL("../Package.swift", import.meta.url), join(root, "Package.swift"));
  const library = join(root, "runtime library");
  writeFileSync(library, "manifest admission fixture");
  const directory = join(root, "directory");
  mkdirSync(directory);
  const diagnostic = "REALLYME_CODEC_SWIFTPM_RUNTIME_FFI requires an existing FFI library file.";
  const environment = { ...process.env };
  delete environment.REALLYME_CODEC_SWIFTPM_RUNTIME_FFI;
  delete environment.REALLYME_CODEC_FFI_LIBRARY_PATH;

  const scenarios = [
    { name: "default provider", enabled: undefined, path: undefined, accepted: true },
    { name: "disabled override", enabled: "0", path: undefined, accepted: true },
    { name: "missing path", enabled: "1", path: undefined, accepted: false },
    { name: "empty path", enabled: "1", path: "", accepted: false },
    { name: "nonexistent file", enabled: "1", path: join(root, "missing"), accepted: false },
    { name: "directory", enabled: "1", path: directory, accepted: false },
    { name: "existing library file", enabled: "1", path: library, accepted: true },
  ];
  for (const scenario of scenarios) {
    await t.test(scenario.name, () => {
      const env = { ...environment };
      if (scenario.enabled !== undefined) env.REALLYME_CODEC_SWIFTPM_RUNTIME_FFI = scenario.enabled;
      if (scenario.path !== undefined) env.REALLYME_CODEC_FFI_LIBRARY_PATH = scenario.path;
      // dump-package compiles and evaluates the real manifest without fetching dependencies.
      const result = spawnSync("swift", ["package", "--package-path", root, "dump-package"], {
        env, encoding: "utf8", timeout: 60_000, maxBuffer: 1024 * 1024,
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, scenario.accepted ? 0 : 1, result.stderr);
      if (scenario.accepted) {
        assert.equal(JSON.parse(result.stdout).name, "reallyme-codec");
        assert.equal(result.stderr.includes(diagnostic), false);
      } else {
        assert.ok(result.stderr.includes(diagnostic), result.stderr);
        assert.equal(result.stdout, "");
      }
    });
  }
});
