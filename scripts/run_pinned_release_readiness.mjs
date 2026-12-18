#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createHash, timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, sep } from "node:path";

// Verify the immutable official package before executing its runner. Local
// checker/module digests remain review tripwires; the package runner supplies
// the core and enforces proof that every applicable source policy was invoked.
const RELEASE_READINESS_COMMIT = "6ce2a3ba45430aea472d1fe349f86e0a30490ea3";
const RELEASE_READINESS_CORE_SHA256 =
  "d0c70bc15b087d1aec2e5db08602aee09ce27f98118dfe68ce75643b0467312b";
const LOCAL_CHECKER_SHA256 =
  "17bd8559001fbe7cfded3ad1b070f046f36aa66ea4203a7869fd7938750a681d";
const RELEASE_READINESS_CORE_URL =
  `https://raw.githubusercontent.com/reallyme/release-readiness/${RELEASE_READINESS_COMMIT}/core.mjs`;
const RELEASE_READINESS_RUNNER_SHA256 =
  "4c1fc4f5f1fda02c0c0b606673fe3844e24383410780f5c00f9d980f3bb8e652";
const RELEASE_READINESS_PACKAGE_SHA256 =
  "45c9dc3492bbff7c63a148e8076899ad2df6239b422085f47c9403d042a5200d";
const RELEASE_READINESS_SUPPORT_FILES = [
  ["scripts/android-publication.mjs", "539660a91b7b9150a9d85cafff35c5bbefd97a57541d2343f55f1d1243e3be7b"],
  ["scripts/android-runtime.mjs", "5e80d5dee4a1ac225dfe155dd6d5477e1c52bc18be103f7b6fef181a0d4cb3c9"],
  ["scripts/cargo-dependencies.mjs", "cfb17590efff98e5ae79dcba220732ed924580a56be142b008f3815e2793f4e3"],
  ["scripts/dependency-compatibility.mjs", "af953956d3d36fb0a2936563fad25077cdde8aeb35ba2930d503aaa068bf54f3"],
  ["scripts/dependency-maintenance.mjs", "452bc7becfba31af95169e1c8f35820e199d71b01a0bd2db71f46054c9ead467"],
  ["scripts/dependency-metadata.py", "ebfab591c35b184914ec8acab2731d77d276c7a9b37a736e5977ca78d56d7c65"],
  ["scripts/dependency-updates.mjs", "d74bb53e0fca45cc99b657b9cf94e55f8845c3679281c2863ef73e2a455bbc23"],
  ["scripts/dependency-versions.mjs", "0bb5da80bf477b545030bc2b96483d46d90168fd77ae7ccf3933278a29f67db0"],
  ["scripts/documentation-policy.mjs", "4fa4bd08e01bca59e9ef3c80e331c371b56ab769195be84366f5a71a6c548859"],
  ["scripts/protobuf-json.mjs", "bd1e9f54d73a5e68fdf385333d457e54d5367718f01bb1fe9e86577c9a9aa497"],
  ["scripts/protobuf-typescript.mjs", "52307f47e12c9676b38d6efee533afc8695785cbee04fa93e4c92d692d9ce17e"],
  ["scripts/protobuf-readers.mjs", "c48a67d564ea032a764e55489534f5469fd9a5fdc8a86ccaa5ab2c96517d3cbf"],
  ["scripts/protobuf-sdk.mjs", "89cf198d85de732dc8c44c23c030688b0f987a0fd545c49b0e3dd06b39eb04b3"],
  ["scripts/protobuf-rust.mjs", "35d273fc86547602387d31776466e1cc8de128ae8730411cd075325e14834910"],
  ["scripts/protobuf-source.mjs", "a089935cfd9f86a03480da774ac7bc6c54491f816d7c3349eb296ea759cc2575"],
  ["scripts/public-ci.mjs", "1d22c142b996f83b5d711504ccc368be1bdfb5f2e10aaefca98005d1f0f6286c"],
  ["scripts/public-release.mjs", "fbd02f292b9cdbdf9eeeda1f04cb9f5a174267bcf7d4738c9768e7c53d75604e"],
  ["scripts/public-repo-policy.mjs", "6ab3e85f5bc49e4af13d14c3648ad60a8137dc76dc6095be1dd261e99c9891e5"],
  ["scripts/publication-paths.py", "34de1a347aae95feb873f978ccf1357e5c9ee0d668965c669f636163c6eabe18"],
  ["scripts/repository-privacy.mjs", "e439055bfb8257307a99bf5f50a41d3ff0f20b66c7939ac5a9a851c96362473e"],
  ["scripts/secondary-dependencies.mjs", "726089831be71e1fb33ae68d2d120c9aa72f78f45af42e99de59c03d9c872495"],
  ["scripts/tooling-compatibility.mjs", "b7681ffb8cb08f446e8f65a1e36b7dc2897fc36758eba7cab46e3a206035e797"],
  ["templates/cla.yaml", "7330ffa42b9a514642b4c59755164fe8d612661d4c216590fc24d991f80c045b"],
];
const LOCAL_CHECKER_PATH = "scripts/check_release_readiness.mjs";
const MAX_CORE_BYTES = 262_144;
const MAX_CHECKER_BYTES = 524_288;
const FETCH_TIMEOUT_MILLISECONDS = 30_000;
const repositoryUrl = new URL("../", import.meta.url);
const repositoryRoot = fileURLToPath(repositoryUrl);
const packageUrl = process.env.REALLYME_RELEASE_READINESS_ROOT === undefined
  ? new URL("../.release-readiness/", import.meta.url)
  : pathToFileURL(`${resolve(process.env.REALLYME_RELEASE_READINESS_ROOT)}${sep}`);
const packageCoreUrl = new URL("core.mjs", packageUrl);
const officialRunnerUrl = new URL("scripts/run-consumer-check.mjs", packageUrl);

const fail = (message) => {
  console.error(`pinned release readiness failed: ${message}`);
  process.exit(1);
};

const sha256 = (value) => createHash("sha256").update(value).digest();

const readBoundedRegularFile = (path, maximumBytes, label) => {
  if (!Number.isInteger(constants.O_NOFOLLOW)) {
    fail("this platform cannot enforce no-follow file reads");
  }
  let descriptor;
  try {
    // Nonblocking opens let us reject special files without waiting on a FIFO.
    descriptor = openSync(new URL(path, repositoryUrl),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const status = fstatSync(descriptor);
    if (!status.isFile()) {
      fail(`${label} must be a regular file`);
    }
    if (!Number.isSafeInteger(status.size) || status.size <= 0 || status.size > maximumBytes) {
      fail(`${label} size is outside the accepted boundary`);
    }
    // Keep the validated descriptor and one extra byte to detect growth. A
    // replaced path cannot redirect this read or cause an unbounded allocation.
    const buffer = Buffer.alloc(status.size + 1);
    let totalLength = 0;
    while (totalLength < buffer.length) {
      const bytesRead = readSync(descriptor, buffer, totalLength, buffer.length - totalLength, null);
      if (bytesRead === 0) {
        break;
      }
      totalLength += bytesRead;
      if (totalLength > status.size) {
        fail(`${label} size is outside the accepted boundary`);
      }
    }
    if (totalLength !== status.size) {
      fail(`${label} size is outside the accepted boundary`);
    }
    return buffer.subarray(0, totalLength);
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
};

const supportedArguments = new Set([
  "--check-pins",
  "--print-commit",
  "--refresh-checker-pin",
  "--verify-upstream",
  "--generated-freshness",
  "--release-packages",
]);
const arguments_ = new Set();
for (const argument of process.argv.slice(2)) {
  if (!supportedArguments.has(argument) || arguments_.has(argument)) {
    fail("unsupported or duplicate argument");
  }
  arguments_.add(argument);
}
if (arguments_.has("--print-commit")) {
  if (arguments_.size !== 1) {
    fail("printing the package commit cannot be combined with checks");
  }
  console.log(RELEASE_READINESS_COMMIT);
  process.exit(0);
}
const refreshCheckerPin = arguments_.has("--refresh-checker-pin");
if (refreshCheckerPin && arguments_.size !== 1) {
  fail("checker pin refresh cannot be combined with checks");
}
if (
  arguments_.has("--check-pins") &&
  (arguments_.has("--generated-freshness") || arguments_.has("--release-packages"))
) {
  fail("pin-only verification cannot be combined with policy modes");
}
// CI must detect stale policy pins, never silently approve changed policy.
if (refreshCheckerPin && process.env.CI !== undefined) {
  fail("checker pin refresh is a local review operation and is forbidden in CI");
}

const expectedDigest = Buffer.from(RELEASE_READINESS_CORE_SHA256, "hex");
if (expectedDigest.length !== 32) {
  fail("configured core digest is invalid");
}
const expectedCheckerDigest = Buffer.from(LOCAL_CHECKER_SHA256, "hex");
if (expectedCheckerDigest.length !== 32) {
  fail("configured local checker digest is invalid");
}

let localCore;
let localChecker;
try {
  localChecker = readBoundedRegularFile(LOCAL_CHECKER_PATH, MAX_CHECKER_BYTES, "local checker");
  localCore = readBoundedRegularFile(packageCoreUrl, MAX_CORE_BYTES, "package core");
  for (const [url, maximum, label, digest] of [
    [officialRunnerUrl, MAX_CORE_BYTES, "package runner", RELEASE_READINESS_RUNNER_SHA256],
    [new URL("package.json", packageUrl), MAX_CORE_BYTES, "package manifest", RELEASE_READINESS_PACKAGE_SHA256],
    ...RELEASE_READINESS_SUPPORT_FILES.map(([path, digest]) => [
      new URL(path, packageUrl), MAX_CORE_BYTES, `package ${path}`, digest,
    ]),
  ]) {
    if (!timingSafeEqual(sha256(readBoundedRegularFile(url, maximum, label)), Buffer.from(digest, "hex"))) {
      fail(`${label} does not match the reviewed upstream pin`);
    }
  }
} catch {
  fail("release readiness inputs are missing or inaccessible");
}
if (!timingSafeEqual(sha256(localCore), expectedDigest)) {
  fail("package core does not match the reviewed upstream pin");
}

// The official runner supplies the canonical core URL. Never import a
// different module just because its path was provided in the environment.
const suppliedCoreUrl = process.env.RELEASE_READINESS_CORE_URL;
if (suppliedCoreUrl !== undefined) {
  const expectedCoreUrl = pathToFileURL(realpathSync(packageCoreUrl)).href;
  if (suppliedCoreUrl !== expectedCoreUrl) {
    fail("supplied core URL does not identify the authenticated package core");
  }
}

if (refreshCheckerPin) {
  try {
    const source = readBoundedRegularFile(import.meta.url, MAX_CHECKER_BYTES, "runner").toString("utf8");
    const declaration = /const LOCAL_CHECKER_SHA256 =\n  "[0-9a-f]{64}";/gu;
    if ([...source.matchAll(declaration)].length !== 1) {
      fail("local checker pin declaration is missing or ambiguous");
    }
    const updated = source.replace(
      declaration,
      `const LOCAL_CHECKER_SHA256 =\n  "${sha256(localChecker).toString("hex")}";`,
    );
    if (updated !== source) {
      // The replacement has the same fixed width; do not truncate the runner
      // or follow a symlink substituted after its contents were validated.
      writeFileSync(new URL(import.meta.url), updated, {
        flag: constants.O_WRONLY | constants.O_NOFOLLOW,
      });
    }
  } catch {
    fail("local checker pin could not be refreshed");
  }
  console.log("local checker pin refreshed; review the checker and pin diff together");
  process.exit(0);
}

if (!timingSafeEqual(sha256(localChecker), expectedCheckerDigest)) {
  fail("local checker does not match the reviewed repository policy pin; after reviewing the policy change, run node scripts/run_pinned_release_readiness.mjs --refresh-checker-pin");
}

const verifyUpstream = async () => {
  let response;
  try {
    response = await fetch(RELEASE_READINESS_CORE_URL, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MILLISECONDS),
    });
  } catch {
    fail("pinned upstream core could not be fetched");
  }
  if (!response.ok || response.body === null) {
    fail("pinned upstream core returned an invalid response");
  }

  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^[1-9][0-9]*$/u.test(contentLength)) {
      fail("pinned upstream core returned an invalid content length");
    }
    const parsedLength = Number.parseInt(contentLength, 10);
    if (!Number.isSafeInteger(parsedLength) || parsedLength <= 0 || parsedLength > MAX_CORE_BYTES) {
      fail("pinned upstream core length is outside the accepted boundary");
    }
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalLength = 0;
  while (true) {
    let result;
    try {
      result = await reader.read();
    } catch {
      fail("pinned upstream core response could not be read");
    }
    if (result.done) {
      break;
    }
    const chunk = result.value;
    if (!(chunk instanceof Uint8Array) || chunk.length > MAX_CORE_BYTES - totalLength) {
      fail("pinned upstream core exceeds the accepted boundary");
    }
    chunks.push(chunk);
    totalLength += chunk.length;
  }
  if (totalLength === 0) {
    fail("pinned upstream core is empty");
  }
  const upstreamCore = Buffer.concat(chunks, totalLength);
  if (!timingSafeEqual(sha256(upstreamCore), expectedDigest)) {
    fail("pinned upstream core digest does not match the reviewed commit");
  }
  if (
    localCore.length !== upstreamCore.length ||
    !timingSafeEqual(localCore, upstreamCore)
  ) {
    fail("package core bytes do not match the pinned upstream core");
  }
};

if (arguments_.has("--verify-upstream")) {
  await verifyUpstream();
}

if (arguments_.has("--check-pins")) {
  console.log("release readiness pins verified");
  process.exit(0);
}

const checkerArguments = [...arguments_].filter((argument) =>
  argument === "--generated-freshness" || argument === "--release-packages",
);
const checker = spawnSync(process.execPath, [fileURLToPath(officialRunnerUrl), ...checkerArguments], {
  cwd: repositoryRoot,
  env: {
    ...process.env,
    RELEASE_READINESS_PUBLIC_REPO: process.env.RELEASE_READINESS_PUBLIC_REPO ?? "true",
  },
  stdio: "inherit",
});
if (checker.error !== undefined) {
  fail("official release readiness runner could not be started");
}
if (!Number.isInteger(checker.status)) {
  fail("local release readiness checker ended without a deterministic status");
}
process.exit(checker.status);
