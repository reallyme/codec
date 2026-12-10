// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./with_maven_download_retries.sh", import.meta.url));
const header = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 3).join("\n");
const centralError = "Could not GET 'https://repo.maven.apache.org/maven2/example/item.pom'.\n"
  + "Received status code 429 from server: Too Many Requests\n";

const fixture = (t, { failures = 0, diagnostic = centralError, args = [] } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "maven-retry-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, "bin");
  mkdirSync(tools);
  const command = join(root, "build.cjs");
  writeFileSync(command, `${header}
const fs = require("node:fs");
const root = process.env.RETRY_FIXTURE;
const countFile = require("node:path").join(root, "attempts");
const count = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, "utf8")) : 0;
fs.writeFileSync(countFile, String(count + 1));
fs.writeFileSync(require("node:path").join(root, "args.json"), JSON.stringify(process.argv.slice(2)));
if (count < ${failures}) {
  process.stderr.write(${JSON.stringify(diagnostic)});
  process.exit(17);
}
process.stdout.write("build-success\\n");
`);
  const sleep = join(tools, "sleep");
  writeFileSync(sleep, `#!/usr/bin/env node\n${header}\n`
    + 'require("node:fs").appendFileSync(require("node:path").join(process.env.RETRY_FIXTURE, "delays"), process.argv[2] + "\\n");\n');
  chmodSync(sleep, 0o755);
  const environment = { ...process.env, RETRY_FIXTURE: root, PATH: tools + delimiter + process.env.PATH };
  const result = spawnSync("bash", [script, process.execPath, command, ...args], {
    env: environment, encoding: "utf8", timeout: 15_000,
  });
  return {
    result,
    attempts: Number(readFileSync(join(root, "attempts"), "utf8")),
    delays: existsSync(join(root, "delays")) ? readFileSync(join(root, "delays"), "utf8").trim().split("\n") : [],
    args: JSON.parse(readFileSync(join(root, "args.json"), "utf8")),
  };
};

test("successful commands run once with literal arguments and unchanged output", (t) => {
  const args = ["space value", "$(literal)", ";literal"];
  const value = fixture(t, { args });
  assert.equal(value.result.status, 0, value.result.stderr);
  assert.equal(value.attempts, 1);
  assert.deepEqual(value.args, args);
  assert.deepEqual(value.delays, []);
  assert.equal(value.result.stdout, "build-success\n");
});

test("official Maven Central 429 responses receive bounded backoff", (t) => {
  const value = fixture(t, { failures: 2 });
  assert.equal(value.result.status, 0, value.result.stderr);
  assert.equal(value.attempts, 3);
  assert.deepEqual(value.delays, ["30", "60"]);
});

test("exhausted rate limits preserve the original failure status", (t) => {
  const value = fixture(t, { failures: 5 });
  assert.equal(value.result.status, 17, value.result.stderr);
  assert.equal(value.attempts, 3);
  assert.deepEqual(value.delays, ["30", "60"]);
});

test("compilation, lock, checksum and other-host failures are never retried", (t) => {
  for (const diagnostic of ["Compilation failed", "Dependency lock mismatch",
    "Dependency verification failed", centralError.replace("repo.maven.apache.org", "example.invalid"),
    centralError.replace("429", "403")]) {
    const value = fixture(t, { failures: 5, diagnostic });
    assert.equal(value.result.status, 17, value.result.stderr);
    assert.equal(value.attempts, 1);
    assert.deepEqual(value.delays, []);
  }
});

test("a missing command fails closed", () => {
  const result = spawnSync("bash", [script], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /maven-retry-missing-command/u);
});
