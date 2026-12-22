// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { codecGenerationPolicy } from "./release-readiness/native-proto-policy.mjs";
import { approvedPlan } from "./prepare_codec_generators.mjs";
import { verifyTools } from "./rebuild_codec_bindings.mjs";

const checker = "scripts/check_codec_generation.mjs";
const generator = "scripts/generate_codec_proto.mjs";
const entryPoint = "packages/ts/src/proto.ts";
const schema = "contract.proto";
const output = "gen/binding.ts";
const source = `
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
if (existsSync("gen") || existsSync("packages/ts/src/proto.ts")) process.exit(2);
mkdirSync("gen");
mkdirSync("packages/ts/src");
writeFileSync("gen/binding.ts", readFileSync("contract.proto"));
writeFileSync("packages/ts/src/proto.ts", "entry");
`;

function fixture(t, program = source) {
  const cwd = mkdtempSync(join(tmpdir(), "codec clean generation # "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const temporary = join(cwd, "scratch");
  for (const dir of ["scripts", "packages/ts/src", "packages/ts/node_modules", "gen", "scratch"]) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  for (const path of [checker, "scripts/open_regular_file_snapshot.mjs"]) {
    copyFileSync(join(import.meta.dirname, "..", path), join(cwd, path));
  }
  writeFileSync(join(cwd, "packages/ts/package.json"), "{}");
  writeFileSync(join(cwd, generator), program);
  writeFileSync(join(cwd, schema), "owned\n");
  writeFileSync(join(cwd, output), "owned\n");
  writeFileSync(join(cwd, entryPoint), "entry");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
  execFileSync("git", ["add", "-f", "."], { cwd });
  function run(...extra) {
    const result = spawnSync(process.execPath, [checker, "--input=" + generator,
      "--input=" + schema, "--input=packages/ts/package.json", ...extra, "gen"], {
      cwd, encoding: "utf8", timeout: 30_000, env: { ...process.env, TMPDIR: temporary },
    });
    assert.equal(result.error, undefined);
    // Platform tools such as xcrun also use TMPDIR.
    assert.deepEqual(readdirSync(temporary).filter(name => name.startsWith("codec-generation-")), []);
    return result;
  }
  return { cwd, run };
}

test("the generator starts without checked-in outputs and verification never repairs drift", (t) => {
  const { cwd, run } = fixture(t);
  const original = run();
  assert.equal(original.status, 0, original.stderr);
  for (const path of [output, entryPoint]) {
    const file = join(cwd, path);
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.concat([bytes, Buffer.from([0])]));
    const changed = run();
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /CHANGED_FILE/u);
    assert.ok(changed.stderr.includes(path));
    assert.equal(readFileSync(file).at(-1), 0);
    writeFileSync(file, bytes);
  }
});

for (const [description, program, reason] of [
  ["a no-op", "process.exit(0);", /MISSING_FILE/u],
  ["an omitted binding", source.replace('writeFileSync("gen/binding.ts", readFileSync("contract.proto"));', ""), /MISSING_FILE/u],
  ["an extra output", source + 'writeFileSync("gen/extra.ts", "extra");', /UNEXPECTED_FILE/u],
  ["a side output", source + 'writeFileSync("outside", "extra");', /UNEXPECTED_FILE/u],
  ["a symlink", source + 'symlinkSync("binding.ts", "gen/link.ts");', /UNEXPECTED_FILE/u],
  ["a modified schema", source + 'writeFileSync("contract.proto", "other");', /CHANGED_FILE/u],
  ["a failed command", source + "process.exit(1);", /VERIFICATION_FAILED/u],
]) {
  test("clean generation rejects " + description, (t) => {
    const { cwd, run } = fixture(t, program);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.equal(readFileSync(join(cwd, schema), "utf8"), "owned\n");
  });
}

test("clean generation rejects unsafe inputs and untracked files in output directories", (t) => {
  const { cwd, run } = fixture(t);
  assert.match(run("--input=../unsafe").stderr, /INVALID_PATH/u);
  assert.match(run("--input=" + output).stderr, /INVALID_INPUT/u);
  assert.match(run("--input=missing").stderr, /INVALID_INPUT/u);
  symlinkSync("binding.ts", join(cwd, "gen", "untracked.ts"));
  assert.match(run().stderr, /UNTRACKED_OUTPUT/u);
});

test("the shared freshness check and the clean build use the same output roots and pinned generators", () => {
  const unrelated = "scripts/verify_release_version.mjs";
  const { generatedPaths, commands } = codecGenerationPolicy(schema, [generator, unrelated]);
  assert.equal(commands.length, 1);
  const [[command, [script, ...args]]] = commands;
  assert.equal(command, process.execPath);
  assert.equal(script, checker);
  assert.deepEqual(args.filter(arg => !arg.startsWith("--input=")), generatedPaths);
  assert.ok(args.includes("--input=" + generator));
  assert.ok(args.includes("--input=" + schema));
  assert.ok(args.includes("--input=scripts/proto/reallyme/release/v1/metadata.proto"));
  assert.ok(args.includes("--input=buf.gen.tools.yaml"));
  assert.ok(generatedPaths.includes("packages/ts/scripts/generated"));
  assert.ok(!args.includes("--input=" + unrelated));
});

test("approved generation binds tools and excludes candidate outputs from the input set", (t) => {
  const bin = mkdtempSync(join(tmpdir(), "codec-toolchain-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  for (const name of ["buf", "rustfmt", "protoc", "protoc-gen-swift"]) {
    writeFileSync(join(bin, name), name);
  }
  const plan = approvedPlan(join(import.meta.dirname, ".."), bin);
  assert.deepEqual(plan.outputDirectories, codecGenerationPolicy(schema, []).generatedPaths);
  assert.ok(plan.extraInputs.includes(generator));
  assert.ok(!plan.extraInputs.includes(entryPoint));
  assert.ok(plan.extraInputs.every(path => !plan.outputDirectories.some(dir => path.startsWith(dir + "/"))));
  assert.ok(plan.generators.every(tool => tool.executablePath === join(bin, tool.id)));
  const hashes = plan.commands.at(-1)[1].slice(1);
  verifyTools(bin, hashes);
  assert.throws(() => verifyTools(bin, hashes.slice(1)), /missing generator digests/u);
  writeFileSync(join(bin, "buf"), "changed");
  assert.throws(() => verifyTools(bin, hashes), /generator executable changed/u);
});

test("the isolated generator cannot run directly in a working checkout", () => {
  const result = spawnSync(process.execPath, ["scripts/rebuild_codec_bindings.mjs"], {
    encoding: "utf8", env: {},
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /expected an isolated generator directory/u);
});
