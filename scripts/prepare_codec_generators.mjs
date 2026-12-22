// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { codecGenerationPolicy } from "./release-readiness/native-proto-policy.mjs";

const entry = "packages/ts/src/proto.ts";
const schema = "crates/proto/proto/reallyme/codec/v1/codec.proto";
const configPath = "buf.gen.yaml";

export function approvedPlan(root, bin) {
  // Read the approved revision's inputs, never the checker under review.
  const policy = readFileSync(join(root, "scripts/check_release_readiness.mjs"), "utf8");
  const modules = [...policy.matchAll(/\["(scripts\/[^"]+)", "[a-f0-9]{64}"/gu)].map(match => match[1]);
  const { generatedPaths, commands } = codecGenerationPolicy(schema, modules);
  const extraInputs = commands[0][1].filter(arg => arg.startsWith("--input="))
    .map(arg => arg.slice("--input=".length))
    .filter(path => !path.endsWith(".proto") && path !== configPath);
  const generators = [
    ["node", process.versions.node],
    ["protoc-gen-reallyme-buffa", "0.1.5"],
    ["protoc-gen-reallyme-buffa-packaging", "0.1.5"],
  ].map(([id, version]) => ({ id, version, executablePath: join(bin, id), configPath }));
  const tools = ["buf", "rustfmt", "protoc", "protoc-gen-swift"].map(name =>
    createHash("sha256").update(readFileSync(join(bin, name))).digest("hex"));
  return {
    root, generators, extraInputs, outputDirectories: generatedPaths,
    commands: [
      ...generators.slice(1).map(tool => [tool.executablePath, ["--version"]]),
      [generators[0].executablePath, [join(root, "scripts/rebuild_codec_bindings.mjs"), ...tools]],
    ],
  };
}

async function prepare() {
  const root = realpathSync(resolve(import.meta.dirname, ".."));
  const candidate = realpathSync(process.cwd());
  if (!relative(candidate, root).startsWith(".." + sep) || basename(root) !== "approved") {
    throw new TypeError("generator policy requires a separate approved checkout");
  }
  const bin = resolve(root, "../bin");
  // This facade is a single generated file alongside authored sources. Its
  // parent must never qualify as an entirely generated output directory.
  if (!readFileSync(join(root, entry)).equals(readFileSync(join(candidate, entry)))) {
    throw new TypeError("the TypeScript facade differs from the reviewed entry point");
  }
  const path = join(candidate, ".release-readiness/scripts/provenance.mjs");
  const { generatorEnvironment } = await import(pathToFileURL(path).href);
  const plan = approvedPlan(root, bin);
  execFileSync(join(bin, "node"), ["scripts/generate_codec_proto.mjs", "--check-tools"], {
    cwd: root, env: { PATH: bin + ":/usr/bin:/bin" }, stdio: "inherit",
  });
  const { RELEASE_READINESS_CI_GENERATORS: value } = generatorEnvironment(plan);
  if (/[\r\n]/u.test(value)) throw new TypeError("invalid generator environment");
  if (process.env.GITHUB_ENV) {
    appendFileSync(process.env.GITHUB_ENV, "RELEASE_READINESS_CI_GENERATORS=" + value + "\n");
  } else {
    process.stdout.write(value);
  }
}

if (import.meta.main) await prepare();
