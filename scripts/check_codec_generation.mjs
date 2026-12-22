#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openRegularFileSnapshot } from "./open_regular_file_snapshot.mjs";

const root = realpathSync(resolve(import.meta.dirname, ".."));
const dependencies = "packages/ts/node_modules";
const generator = "scripts/generate_codec_proto.mjs";
const entryPoint = "packages/ts/src/proto.ts";
const maxFileBytes = 16 * 1024 * 1024;
const maxTreeDepth = 32;

class GenerationError extends Error {
  constructor(code, path) {
    super(path === undefined ? code : `${code} (${path})`);
    this.name = "GenerationError";
    this.code = code;
  }
}

function checkPath(path) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/u.test(path)) {
    throw new GenerationError("INVALID_PATH");
  }
}

function digest(base, path, destination) {
  const file = join(base, path);
  if (realpathSync(file) !== file) throw new GenerationError("LINKED_PATH", path);
  const snapshot = openRegularFileSnapshot(file, maxFileBytes);
  try {
    if (snapshot.status.nlink !== 1n) throw new GenerationError("LINKED_FILE", path);
    if (destination !== undefined) {
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, snapshot.bytes, { flag: "wx" });
    }
    snapshot.assertUnchanged();
    return createHash("sha256").update(snapshot.bytes).digest("hex");
  } finally {
    snapshot.close();
  }
}

function verify(scratch) {
  const { values: { input = [] }, positionals: directories } = parseArgs({
    options: { input: { type: "string", multiple: true } }, allowPositionals: true,
  });
  if (!directories.length || !input.includes(generator)) throw new GenerationError("MISSING_PLAN");
  for (const path of [...input, ...directories]) checkPath(path);
  const isOutput = path => path === entryPoint || directories.some(dir => path.startsWith(dir + "/"));
  const tracked = new Set(execFileSync("git", ["ls-files", "-z"], {
    cwd: root, encoding: "utf8", maxBuffer: maxFileBytes,
  }).split("\0").filter(Boolean));

  const unexpected = execFileSync("git", ["ls-files", "-z", "--others", "--", ...directories], {
    cwd: root, maxBuffer: maxFileBytes,
  });
  if (unexpected.length) throw new GenerationError("UNTRACKED_OUTPUT");

  // Start with only the schema, configuration and reviewed generation modules.
  // Existing outputs must never satisfy a generator that omits a file.
  const expected = new Map();
  for (const path of input) {
    if (!tracked.has(path) || isOutput(path)) throw new GenerationError("INVALID_INPUT", path);
    expected.set(path, digest(root, path, join(scratch, path)));
  }
  for (const path of tracked) {
    if (!isOutput(path)) continue;
    checkPath(path);
    expected.set(path, digest(root, path));
  }
  if (!expected.has(entryPoint)) throw new GenerationError("UNTRACKED_ENTRY_POINT");
  for (const dir of directories) {
    if (![...tracked].some(path => path.startsWith(dir + "/"))) throw new GenerationError("EMPTY_OUTPUT", dir);
  }

  // Reuse the locked npm installation from the tool setup step. It is the
  // only link allowed in the staging tree and is never traversed for outputs.
  const modules = join(root, dependencies);
  if (!lstatSync(modules).isDirectory() || realpathSync(modules) !== modules) {
    throw new GenerationError("INVALID_TOOL_DIRECTORY");
  }
  symlinkSync(modules, join(scratch, dependencies), "dir");
  execFileSync(process.execPath, [generator], {
    cwd: scratch, stdio: "inherit", timeout: 300_000, killSignal: "SIGKILL",
  });

  function compare(directory, depth) {
    if (depth > maxTreeDepth) throw new GenerationError("TREE_TOO_DEEP");
    for (const entry of readdirSync(join(scratch, directory), { withFileTypes: true })) {
      const path = directory ? directory + "/" + entry.name : entry.name;
      checkPath(path);
      if (path === dependencies && entry.isSymbolicLink() && realpathSync(join(scratch, path)) === modules) continue;
      if (entry.isDirectory()) {
        compare(path, depth + 1);
        continue;
      }
      if (!entry.isFile() || !expected.has(path)) throw new GenerationError("UNEXPECTED_FILE", path);
      if (digest(scratch, path) !== expected.get(path)) throw new GenerationError("CHANGED_FILE", path);
      expected.delete(path);
    }
  }
  compare("", 0);
  if (expected.size) throw new GenerationError("MISSING_FILE", expected.keys().next().value);
}

if (import.meta.main) {
  try {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), "codec-generation-")));
    try {
      verify(scratch);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } catch (error) {
    const reason = error instanceof GenerationError ? error.message : "VERIFICATION_FAILED";
    console.error("codec generation check failed: " + reason);
    process.exitCode = 1;
  }
}
