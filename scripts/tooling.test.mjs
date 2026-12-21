// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startStaticServer } from "../packages/ts/scripts/browser-test-server.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const posixHost = process.platform !== "win32";
// Retry fixtures spawn several child processes. Keep a finite hang guard without
// making a loaded runner's process-startup speed part of the tested contract.
const toolFixtureTimeoutMs = 60_000;

const fixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), "codec tooling # "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "bin"));
  return root;
};

const copy = (root, path) => {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(join(repositoryRoot, path), destination, { recursive: true });
  return destination;
};

const command = (root, name, source) => {
  writeFileSync(join(root, "bin", name), `#!/usr/bin/env node\n${source}`, { mode: 0o700 });
};

const environment = (root) => ({
  ...process.env,
  PATH: `${join(root, "bin")}:${process.env.PATH}`,
  TOOLING_FIXTURE: root,
  TMPDIR: root,
});

function localPublisherEnvironment(root) {
  const env = environment(root);
  // These retry and checksum fixtures exercise local publishing with fake Cargo.
  delete env.GITHUB_ACTIONS;
  delete env.CRATE_ARCHIVE_DIR;
  delete env.CARGO_REGISTRY_TOKEN;
  return env;
}

function copyPublisher(root) {
  copy(root, "scripts/verify_release_version.mjs");
  copy(root, "packages/ts/package.json");
  copy(root, "packages/ts/scripts/release-metadata.mjs");
  copy(root, "packages/ts/scripts/generated");
  symlinkSync(join(repositoryRoot, "packages/ts/node_modules"), join(root, "packages/ts/node_modules"), "dir");
  return copy(root, "scripts/publish_crates_in_order.mjs");
}

for (const scenario of ["success", "package-unavailable", "mount-unavailable", "activity-failure"]) {
  test(`Android runtime gate handles ${scenario}`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copy(root, "scripts/test_android_consumer_r8_runtime.sh");
    const shellFixture = (path, body) => {
      const destination = join(root, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`, { mode: 0o700 });
    };
    const env = {
      ...environment(root),
      ANDROID_HOME: join(root, "sdk"),
      ANDROID_NDK_HOME: join(root, "ndk"),
      ANDROID_AVD_HOME: join(root, "avd"),
      ADB: join(root, "bin", "adb"),
      EMULATOR: join(root, "bin", "emulator"),
      SDKMANAGER: join(root, "bin", "sdkmanager"),
      AVDMANAGER: join(root, "bin", "avdmanager"),
      REALLYME_CODEC_ANDROID_AVD: "runtime-gate",
      RUNTIME_FIXTURE_SCENARIO: scenario,
      BASH_ENV: join(root, "clock.sh"),
    };
    // Advance the real polling loop's clock without waiting a minute on missing services.
    writeFileSync(env.BASH_ENV, 'sleep() { SECONDS=$((SECONDS + 61)); }\n');
    shellFixture("bin/sdkmanager", "exit 1");
    shellFixture("bin/avdmanager", "exit 1");
    shellFixture("bin/emulator", `
      if [[ "$1" == "-list-avds" ]]; then
        printf 'runtime-gate\\n'
      else
        printf 'fixture emulator output\\n'
      fi
    `);
    for (const host of ["darwin-x86_64", "linux-x86_64"]) {
      shellFixture(`ndk/toolchains/llvm/prebuilt/${host}/bin/llvm-readelf`, "printf 'LOAD 0x4000\\n'");
    }
    shellFixture("scripts/build_android_native_resources.sh", `
      printf 'build\\n' >> "$TOOLING_FIXTURE/events"
      for abi in arm64-v8a armeabi-v7a x86_64 x86; do
        mkdir -p "$1/$abi"
        touch "$1/$abi/libreallyme_codec_ffi.so"
      done
    `);
    writeFileSync(join(root, "scripts", "write_native_manifest.mjs"), "");
    shellFixture("packages/kotlin/gradlew", "exit 0");
    shellFixture("bin/adb", `
      case "$*" in
        "get-state") printf 'device\\n' ;;
        "shell getprop sys.boot_completed") printf '1\\n' ;;
        "shell am get-started-user-state 0") printf 'RUNNING_UNLOCKED\\n' ;;
        "shell service check package"|"shell service check mount")
          service="$4"
          if [[ "$RUNTIME_FIXTURE_SCENARIO" == "$service-unavailable" ]]; then
            printf 'Service %s: not found\\r\\n' "$service"
          else
            printf 'Service %s: found\\r\\n' "$service"
          fi
          ;;
        "shell sm list-volumes all") printf 'private mounted null\\n' ;;
        "shell pm path android") printf 'package:/system/framework/framework-res.apk\\n' ;;
        "shell getconf PAGE_SIZE") printf '16384\\n' ;;
        "install --no-streaming -r "*)
          printf 'install\\n' >> "$TOOLING_FIXTURE/events"
          printf 'Success\\n'
          ;;
        "logcat -b main -c") printf 'clear-main\\n' >> "$TOOLING_FIXTURE/events" ;;
        "shell am force-stop "*) ;;
        "shell am start -W -n "*)
          if [[ "$RUNTIME_FIXTURE_SCENARIO" == "activity-failure" ]]; then exit 1; fi
          printf 'Status: ok\\n'
          ;;
        "logcat -d -v brief -s ReallyMeCodecR8Gate:I") printf 'ReallyMeCodecR8Gate PASS\\n' ;;
        "logcat -d -t 300 -b system,events,crash -v threadtime")
          printf 'collect-guest-logs\\n' >> "$TOOLING_FIXTURE/events"
          if [[ "$RUNTIME_FIXTURE_SCENARIO" == "mount-unavailable" ]]; then exit 7; fi
          printf 'fixture guest crash trace\\n'
          ;;
        "emu kill") printf 'shutdown\\n' >> "$TOOLING_FIXTURE/events" ;;
        *) exit 1 ;;
      esac
    `);

    const result = spawnSync("bash", [script], { cwd: root, env, encoding: "utf8", timeout: toolFixtureTimeoutMs });
    assert.equal(result.error, undefined);
    const events = readFileSync(join(root, "events"), "utf8").trim().split("\n");
    if (scenario === "success") {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Android consumer R8 runtime gate passed/u);
      assert.deepEqual(events, ["build", "install", "clear-main", "shutdown"]);
    } else {
      assert.equal(result.status, 1, result.stderr);
      if (scenario === "activity-failure") {
        assert.match(result.stderr, /Android consumer R8 activity launch failed/u);
        assert.deepEqual(events, ["build", "install", "clear-main", "collect-guest-logs", "shutdown"]);
      } else {
        const service = scenario.split("-")[0];
        assert.match(result.stderr, /Android readiness at timeout:/u);
        assert.ok(result.stderr.includes(String.raw`${service}_service=Service\ ${service}:\ not\ found`));
        assert.match(result.stderr, /Android package and storage services were not ready before timeout/u);
        assert.deepEqual(events, ["collect-guest-logs", "shutdown"]);
      }
      assert.match(result.stderr, /fixture emulator output/u);
      assert.match(result.stderr, scenario === "mount-unavailable"
        ? /Android guest logcat could not be fully collected/u
        : /fixture guest crash trace/u);
    }
  });
}

for (const { name, launchStatus, runtimeResult, status, diagnostic } of [
  { name: "allows a slow cold start", launchStatus: 0, runtimeResult: "PASS", status: 0,
    diagnostic: /Android consumer R8 runtime gate passed/u },
  { name: "reports a bounded launch timeout", launchStatus: 124, status: 1,
    diagnostic: /Android consumer R8 activity launch timed out after 45 seconds/u },
  { name: "reports an activity launch error", launchStatus: 1, status: 1,
    diagnostic: /Android consumer R8 activity launch failed \(exit 1\)/u },
  { name: "propagates a consumer runtime failure", launchStatus: 0, runtimeResult: "FAIL", status: 1,
    diagnostic: /Android consumer R8 runtime gate failed/u },
]) {
  test(`Android consumer CI ${name}`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copy(root, "scripts/test-android-runtime.sh");
    const adb = join(root, "bin", "adb");
    command(root, "timeout", `
      import assert from "node:assert/strict";
      const [killAfter, limit, adb, selector, device, ...args] = process.argv.slice(2);
      assert.deepEqual([killAfter, adb, selector, device],
        ["--kill-after=2s", ${JSON.stringify(adb)}, "-s", "emulator-5554"]);
      const command = args.join(" ");
      if (command === "shell am start -W -n me.really.codec.consumer.r8/me.really.codec.consumer.r8.ConsumerR8RuntimeActivity") {
        if (limit === "10s") process.exit(124);
        assert.equal(limit, "45s");
        if (${launchStatus} === 0) console.log("Status: ok");
        process.exit(${launchStatus});
      }
      assert.equal(limit, "10s");
      switch (command) {
        case "shell getconf PAGE_SIZE": console.log("16384"); break;
        case "shell am force-stop me.really.codec.consumer.r8": break;
        case "logcat -d -v raw -s ReallyMeCodecR8Gate:I": console.log(${JSON.stringify(runtimeResult)}); break;
        default: assert.fail(command);
      }
    `);
    const result = spawnSync("bash", [script, "emulator-5554"], {
      cwd: root, env: { ...environment(root), ADB: adb }, encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, status, result.stderr);
    assert.match(status === 0 ? result.stdout : result.stderr, diagnostic);
  });
}

for (const { name, outcomes, status, events } of [
  { name: "rechecks a warm device", outcomes: [0, 75, 0, 0], status: 0,
    events: ["wait 420", "install", "sleep 5", "wait 60", "install"] },
  { name: "bounds recovery attempts", outcomes: [0, 75, 0, 75, 0, 75], status: 75,
    events: ["wait 420", "install", "sleep 5", "wait 60", "install", "sleep 5", "wait 60", "install"] },
  { name: "propagates readiness timeout", outcomes: [75], status: 75, events: ["wait 420"] },
  { name: "propagates APK rejection", outcomes: [0, 1], status: 1, events: ["wait 420", "install"] },
]) {
  test(`Android APK installation ${name}`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copy(root, "scripts/install-android-runtime-apk.sh");
    const helper = join(root, ".release-readiness/scripts/android-runtime.mjs");
    mkdirSync(dirname(helper), { recursive: true });
    const trace = join(root, "events");
    const clock = join(root, "clock.sh");
    writeFileSync(trace, "");
    writeFileSync(clock, 'sleep() { printf "sleep %s\\n" "$1" >> "$TOOLING_FIXTURE/events"; }\n');
    writeFileSync(helper, `
      import assert from "node:assert/strict";
      import { appendFileSync, readFileSync } from "node:fs";
      const [command, serial, argument] = process.argv.slice(2);
      assert.equal(serial, "emulator-5554");
      assert.ok(command === "wait" || command === "install");
      if (command === "install") assert.equal(argument, "/fixture/consumer.apk");
      const trace = ${JSON.stringify(trace)};
      const previous = readFileSync(trace, "utf8").split("\\n");
      const attempt = previous.filter((line) => /^(?:wait |install$)/u.test(line)).length;
      appendFileSync(trace, (command === "wait" ? "wait " + argument : command) + "\\n");
      process.exit(${JSON.stringify(outcomes)}[attempt] ?? 2);
    `);
    const result = spawnSync("bash", ["-e", "-o", "pipefail", script, "emulator-5554", "/fixture/consumer.apk"], {
      cwd: dirname(root), env: { ...environment(root), BASH_ENV: clock }, encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, status, result.stderr);
    assert.deepEqual(readFileSync(trace, "utf8").trim().split("\n"), events);
  });
}

test("Swift binary manifest rejects ancestor path components", (t) => {
  const root = fixture(t);
  const script = copy(root, "scripts/prepare_swift_binary_manifest.mjs");
  writeFileSync(join(root, "Package.swift"), [
    'let ffiArtifactChecksum = ""',
    'let ffiArtifactVersion = ""',
    'let ffiArtifactLocalPathOverride = ""',
  ].join("\n"));
  const checksum = "a".repeat(64);
  for (const path of ["artifact/../bundle.zip", "artifact/./bundle.zip"]) {
    const result = spawnSync(process.execPath, [script, "0.3.1", checksum, "--local-artifact-path", path], {
      cwd: root, encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ancestor or current-directory components/u);
  }
  const accepted = spawnSync(process.execPath, [script, "0.3.1", checksum, "--local-artifact-path", "artifact/bundle.zip"], {
    cwd: root, encoding: "utf8", timeout: toolFixtureTimeoutMs,
  });
  assert.equal(accepted.error, undefined);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(readFileSync(join(root, "Package.swift"), "utf8"), /artifact\/bundle\.zip/u);
});

for (const succeeds of [false, true]) {
  test(`publish retries ${succeeds ? "accept a later success" : "fail after exhaustion"}`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copyPublisher(root);
    const preload = join(root, "skip-wait.mjs");
    // Keep the real retry loop, but omit wall-clock sleeps in the child process.
    writeFileSync(preload, 'Atomics.wait = () => "timed-out"; globalThis.fetch = async () => ({ status: 404 });\n');
    command(root, "cargo", `
      const fs = require("node:fs");
      const path = require("node:path");
      fs.writeFileSync(path.join(process.env.TOOLING_FIXTURE, "working-directory"), fs.realpathSync(process.cwd()));
      if (process.argv[2] === "metadata") {
        console.log(JSON.stringify({ target_directory: path.join(process.env.TOOLING_FIXTURE, "target"), packages: [{ name: "fixture", version: "0.2.3", publish: null, dependencies: [] }] }));
      } else if (process.argv[2] === "package") {
        const directory = path.join(process.env.TOOLING_FIXTURE, "target/package");
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, "fixture-0.2.3.crate"), "package fixture");
      } else {
        const counter = path.join(process.env.TOOLING_FIXTURE, "attempts");
        const count = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) + 1 : 1;
        fs.writeFileSync(counter, String(count));
        if (${succeeds} && count === 3) process.exit(0);
        console.error("too many requests; try again after Thu, 01 Jan 1970 00:00:00 GMT");
        process.exit(1);
      }
    `);
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, script, "publish"], {
      cwd: dirname(root), env: localPublisherEnvironment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, succeeds ? 0 : 1, result.stderr);
    assert.equal(readFileSync(join(root, "working-directory"), "utf8"), realpathSync(root));
    assert.equal(Number(readFileSync(join(root, "attempts"), "utf8")), succeeds ? 3 : 12);
    if (!succeeds) assert.match(result.stderr, /publish retry limit exhausted/u);
  });
}

test("crate packaging waits for the preceding workspace release to reach the index", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const script = copyPublisher(root);
  const preload = join(root, "registry.mjs");
  writeFileSync(preload, 'Atomics.wait = () => "timed-out"; globalThis.fetch = async () => ({ status: 404 });\n');
  command(root, "cargo", `
    const fs = require("node:fs");
    const path = require("node:path");
    const root = process.env.TOOLING_FIXTURE;
    if (process.argv[2] === "metadata") {
      console.log(JSON.stringify({ target_directory: path.join(root, "target"), packages: [
        { name: "base", version: "0.3.1", publish: null, dependencies: [] },
        { name: "fixture", version: "0.3.1", publish: null, dependencies: [
          { name: "base", source: null, path: path.join(root, "base"), req: "^0.3.1" },
        ] },
      ] }));
    } else if (process.argv[2] === "package") {
      const name = process.argv[process.argv.indexOf("-p") + 1];
      if (name === "fixture") {
        const counter = path.join(root, "package-attempts");
        const count = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) + 1 : 1;
        fs.writeFileSync(counter, String(count));
        if (count < 3) {
          console.error('failed to select a version for the requirement \`base = "^0.3.1"\`');
          process.exit(101);
        }
      }
      const directory = path.join(root, "target/package");
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, name + "-0.3.1.crate"), "package " + name);
    } else {
      const name = process.argv[process.argv.indexOf("-p") + 1];
      fs.appendFileSync(path.join(root, "uploads"), name + "\\n");
    }
  `);
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, script, "publish"], {
    cwd: root, env: localPublisherEnvironment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, "package-attempts"), "utf8"), "3");
  assert.equal(readFileSync(join(root, "uploads"), "utf8"), "base\nfixture\n");
});

for (const matches of [false, true]) {
  test(`already published crate ${matches ? "requires a matching" : "rejects a different"} checksum`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copyPublisher(root);
    const checksum = createHash("sha256").update("package fixture").digest("hex");
    const registryChecksum = matches ? checksum : "0".repeat(64);
    const preload = join(root, "registry.mjs");
    writeFileSync(preload, `globalThis.fetch = async () => Response.json({ version: { checksum: "${registryChecksum}" } });\n`);
    command(root, "cargo", `
      const fs = require("node:fs");
      const path = require("node:path");
      if (process.argv[2] === "metadata") {
        console.log(JSON.stringify({ target_directory: path.join(process.env.TOOLING_FIXTURE, "target"), packages: [{ name: "fixture", version: "0.3.1", publish: null, dependencies: [] }] }));
      } else if (process.argv[2] === "package") {
        const directory = path.join(process.env.TOOLING_FIXTURE, "target/package");
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, "fixture-0.3.1.crate"), "package fixture");
      } else {
        fs.writeFileSync(path.join(process.env.TOOLING_FIXTURE, "unexpected-publish"), "yes");
        process.exit(1);
      }
    `);
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, script, "publish"], {
      cwd: root, env: localPublisherEnvironment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, matches ? 0 : 1, result.stderr);
    assert.equal(existsSync(join(root, "unexpected-publish")), false);
    if (!matches) assert.match(result.stderr, /published-crate-checksum-mismatch/u);
  });
}

for (const scenario of [
  { name: "already uploaded becomes visible", cargoError: "crate is already uploaded", registryChecksum: "matching", status: 0, queries: 3 },
  { name: "publish index timeout becomes visible", cargoError: "timed out waiting for published package", registryChecksum: "matching", status: 0, queries: 3 },
  { name: "already uploaded has a different checksum", cargoError: "crate is already uploaded", registryChecksum: "different", status: 1, queries: 3 },
  { name: "already uploaded never becomes visible", cargoError: "crate is already uploaded", registryChecksum: "missing", status: 1, queries: 13 },
]) {
  test(`publish verification ${scenario.name}`, { skip: !posixHost }, (t) => {
    const root = fixture(t);
    const script = copyPublisher(root);
    const checksum = createHash("sha256").update("package fixture").digest("hex");
    const registryChecksum = scenario.registryChecksum === "matching" ? checksum : "0".repeat(64);
    const preload = join(root, "registry.mjs");
    writeFileSync(preload, `
      import { readFileSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      Atomics.wait = () => "timed-out";
      globalThis.fetch = async () => {
        const counter = join(process.env.TOOLING_FIXTURE, "queries");
        const count = Number(readFileSync(counter, "utf8")) + 1;
        writeFileSync(counter, String(count));
        if (count < 3 || ${scenario.registryChecksum === "missing"}) return { status: 404 };
        return Response.json({ version: { checksum: "${registryChecksum}" } });
      };
    `);
    writeFileSync(join(root, "queries"), "0");
    command(root, "cargo", `
      const fs = require("node:fs");
      const path = require("node:path");
      if (process.argv[2] === "metadata") {
        console.log(JSON.stringify({ target_directory: path.join(process.env.TOOLING_FIXTURE, "target"), packages: [{ name: "fixture", version: "0.3.1", publish: null, dependencies: [] }] }));
      } else if (process.argv[2] === "package") {
        const directory = path.join(process.env.TOOLING_FIXTURE, "target/package");
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, "fixture-0.3.1.crate"), "package fixture");
      } else {
        const counter = path.join(process.env.TOOLING_FIXTURE, "uploads");
        const count = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) + 1 : 1;
        fs.writeFileSync(counter, String(count));
        console.error(${JSON.stringify(scenario.cargoError)});
        process.exit(1);
      }
    `);
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, script, "publish"], {
      cwd: root, env: localPublisherEnvironment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, scenario.status, result.stderr);
    assert.equal(Number(readFileSync(join(root, "queries"), "utf8")), scenario.queries);
    assert.equal(Number(readFileSync(join(root, "uploads"), "utf8")), 1);
    if (scenario.registryChecksum === "different") {
      assert.match(result.stderr, /published-crate-checksum-mismatch/u);
    }
    if (scenario.registryChecksum === "missing") {
      assert.match(result.stderr, /published-crate-not-verifiable/u);
    }
  });
}

test("Swift artifact path check accepts runner toolchain paths and rejects unremapped build paths", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const script = copy(root, "scripts/check_swift_static_library_paths.sh");
  const library = join(root, "fixture.a");
  const stringsOutput = join(root, "strings-output");
  writeFileSync(library, "fixture");
  command(root, "strings", 'process.stdout.write(require("node:fs").readFileSync(process.env.STRINGS_OUTPUT, "utf8"));');
  const env = { ...environment(root), HOME: "/Users/runner", STRINGS_OUTPUT: stringsOutput };
  const args = [script, library, "/Users/runner/work/codec", "/Users/runner/.cargo", "/Users/runner/.rustup"];
  for (const [value, expectedStatus] of [
    ["/Users/runner/work/rust/library/std/src/lib.rs", 0],
    ["/Users/runner/work/codec/crates/ffi/src/lib.rs", 1],
    ["/Users/runner/.cargo/registry/src/package.rs", 1],
    ["/Users/runner/.rustup/toolchains/custom/lib.rs", 1],
  ]) {
    writeFileSync(stringsOutput, `${value}\n`);
    const result = spawnSync("bash", args, { cwd: root, env, encoding: "utf8", timeout: toolFixtureTimeoutMs });
    assert.equal(result.error, undefined);
    assert.equal(result.status, expectedStatus, result.stderr);
  }
});

test("Linux native glibc floor rejects a newer symbol requirement", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const script = copy(root, "scripts/verify_linux_glibc_floor.sh");
  const resources = join(root, "resources");
  for (const architecture of ["linux-x86_64", "linux-aarch64"]) {
    const directory = join(resources, "me/really/codec/native", architecture);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "libreallyme_codec_ffi.so"), "ELF fixture");
  }
  command(root, "readelf", 'console.log(`Version needs section: Name: GLIBC_${process.env.REQUIRED_GLIBC_VERSION}`);');
  for (const [version, expectedStatus] of [["2.34", 0], ["2.35", 1]]) {
    const result = spawnSync("bash", [script, resources], {
      cwd: root,
      env: { ...environment(root), REQUIRED_GLIBC_VERSION: version },
      encoding: "utf8",
      timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, expectedStatus, result.stderr);
  }
});

test("protobuf hardening supports checkout paths containing spaces and URL characters", (t) => {
  const root = fixture(t);
  for (const path of [
    "scripts/harden_codec_sdk_proto.mjs", "scripts/codec_proto_sensitivity.mjs", "scripts/codec_proto_schema.mjs",
    "crates/proto/proto", "crates/proto/src/generated", "packages/ts/src/proto/generated", "packages/swift/Sources/ReallyMeCodec/Generated/CodecProto.swift", "gen",
  ]) copy(root, path);
  const result = spawnSync(process.execPath, [join(root, "scripts/harden_codec_sdk_proto.mjs"), "--check-idempotent"], {
    cwd: root, encoding: "utf8", timeout: toolFixtureTimeoutMs,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
});

test("ABI test rejects unrelated build failures and cleans private temporary files", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const script = copy(root, "scripts/test_ffi_abi_release_artifact.sh");
  command(root, "cargo", 'console.error("network unavailable"); process.exit(1);');
  const result = spawnSync("bash", [script], { cwd: root, env: environment(root), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /failed before verifying the panic=unwind requirement/u);
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("reallyme-ffi-abi.")), []);
});

test("ABI test stops immediately if private temporary storage cannot be created", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const script = copy(root, "scripts/test_ffi_abi_release_artifact.sh");
  command(root, "mktemp", "process.exit(1);");
  const result = spawnSync("bash", [script], { cwd: root, env: environment(root), encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
});

const abiFixture = (t, packageId) => {
  const root = fixture(t);
  const script = copy(root, "scripts/test_ffi_abi_release_artifact.sh");
  command(root, "cargo", `
    const fs = require("node:fs");
    const path = require("node:path");
    if (process.argv[2] === "pkgid") {
      console.log(${JSON.stringify(packageId)});
    } else if (!process.env.RUSTFLAGS?.includes("panic=unwind")) {
      console.error("reallyme-codec-ffi must be compiled with panic=unwind");
      process.exit(101);
    } else {
      const output = path.join(process.env.TOOLING_FIXTURE, "target/release");
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(path.join(output, process.platform === "darwin"
        ? "libreallyme_codec_ffi.dylib" : "libreallyme_codec_ffi.so"), "fixture");
    }
  `);
  command(root, "nm", `
    for (const name of ${JSON.stringify([
      "rm_codec_abi_version", "rm_codec_package_version_major", "rm_codec_package_version_minor",
      "rm_codec_package_version_patch", "rm_codec_max_ffi_input_bytes", "rm_codec_max_ffi_output_bytes",
      "rm_codec_max_operation_response_bytes",
      "rm_codec_process_operation", "rm_codec_process_operation_json",
    ])}) console.log("T " + name);
  `);
  command(root, "clang", `
    const fs = require("node:fs");
    const path = require("node:path");
    const args = process.argv.slice(2);
    fs.writeFileSync(path.join(process.env.TOOLING_FIXTURE, "compiler-args"), JSON.stringify(args));
    fs.writeFileSync(args[args.indexOf("-o") + 1], "#!/bin/sh\\nexit 0\\n", { mode: 0o700 });
  `);
  return { root, script };
};

for (const version of ["9.12.345", "4294967295.0.1"]) {
  test(`ABI harness derives Cargo package version ${version}`, { skip: !posixHost }, (t) => {
    // A version unrelated to this checkout catches another copied release number.
    const { root, script } = abiFixture(t, `path+file:///fixture#reallyme-codec-ffi@${version}`);
    const result = spawnSync("bash", [script], {
      cwd: root, env: environment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const args = JSON.parse(readFileSync(join(root, "compiler-args"), "utf8"));
    const components = version.split(".");
    for (const [index, component] of ["MAJOR", "MINOR", "PATCH"].entries()) {
      assert.ok(args.includes(`-DCODEC_PACKAGE_VERSION_${component}=${components[index]}U`));
    }
    assert.ok(args.includes("-fsanitize=address,undefined"));
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("reallyme-ffi-abi.")), []);
  });
}

for (const version of ["", "1.2", "01.2.3", "1.2.3-rc.1", "1.2.3+build", "4294967296.2.3", "1.99999999999.3"]) {
  test(`ABI harness rejects unsupported package version ${version || "empty"}`, { skip: !posixHost }, (t) => {
    const { root, script } = abiFixture(t, `path+file:///fixture#reallyme-codec-ffi@${version}`);
    const result = spawnSync("bash", [script], {
      cwd: root, env: environment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /release FFI package version/u);
    assert.equal(existsSync(join(root, "compiler-args")), false);
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("reallyme-ffi-abi.")), []);
  });
}

test("ABI harness rejects metadata for another package", { skip: !posixHost }, (t) => {
  const { root, script } = abiFixture(t, "path+file:///fixture#different-package@9.12.345");
  const result = spawnSync("bash", [script], {
    cwd: root, env: environment(root), encoding: "utf8", timeout: toolFixtureTimeoutMs,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /release FFI package version/u);
  assert.equal(existsSync(join(root, "compiler-args")), false);
});

test("C ABI harness rejects a library from a different package release", { skip: !posixHost }, (t) => {
  const root = fixture(t);
  const source = copy(root, "scripts/ffi_abi_sanitizer.c");
  const missingVersion = spawnSync("clang", ["-std=c11", "-fsyntax-only", source], {
    encoding: "utf8", timeout: toolFixtureTimeoutMs,
  });
  assert.equal(missingVersion.error, undefined);
  assert.notEqual(missingVersion.status, 0);
  assert.match(missingVersion.stderr, /release FFI package version definitions are required/u);
  const stub = join(root, "stale-library.c");
  writeFileSync(stub, `
    #include <stddef.h>
    #include <stdint.h>
    uint32_t rm_codec_abi_version(void) { return 7; }
    uint32_t rm_codec_package_version_major(void) { return 9; }
    uint32_t rm_codec_package_version_minor(void) { return 12; }
    uint32_t rm_codec_package_version_patch(void) { return 344; }
    size_t rm_codec_max_ffi_output_bytes(void) { return 4096; }
    int32_t rm_codec_process_operation(const uint8_t *a, size_t al,
      uint8_t *out, size_t cap, size_t *len) {
      (void)a; (void)al;
      (void)out; (void)cap; (void)len;
      return 0;
    }
  `);
  const executable = join(root, "stale-library-check");
  const compiler = spawnSync("clang", [
    "-std=c11", "-Wall", "-Wextra", "-Werror", "-DCODEC_PACKAGE_VERSION_MAJOR=9U",
    "-DCODEC_PACKAGE_VERSION_MINOR=12U", "-DCODEC_PACKAGE_VERSION_PATCH=345U",
    source, stub, "-o", executable,
  ], { encoding: "utf8", timeout: toolFixtureTimeoutMs });
  assert.equal(compiler.error, undefined);
  assert.equal(compiler.status, 0, compiler.stderr);
  const result = spawnSync(executable, [], { encoding: "utf8", timeout: toolFixtureTimeoutMs });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "release FFI package version mismatch\n");
});

for (const android of [false, true]) {
  test(`${android ? "Android" : "Kotlin"} builder stages this checkout's fresh artifacts from another working directory`, {
    skip: !["darwin", "linux"].includes(process.platform),
  }, (t) => {
    const root = fixture(t);
    const scriptName = android ? "build_android_native_resources.sh" : "build_kotlin_native_resource.sh";
    const script = copy(root, `scripts/${scriptName}`);
    copy(root, "scripts/stage_kotlin_native_resource.mjs");
    writeFileSync(join(root, "Cargo.toml"), "[workspace]\n");
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    command(root, "cargo", `
      const fs = require("node:fs");
      const path = require("node:path");
      const args = process.argv.slice(2);
      const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
      const manifest = option("--manifest-path") ?? path.join(process.cwd(), "Cargo.toml");
      if (!fs.existsSync(manifest)) process.exit(101);
      const targetDir = option("--target-dir") ?? process.env.CARGO_TARGET_DIR;
      const target = option("--target");
      const output = path.join(targetDir, target ?? "", "release");
      fs.mkdirSync(output, { recursive: true });
      const name = target || process.platform === "linux" ? "libreallyme_codec_ffi.so" : "libreallyme_codec_ffi.dylib";
      fs.writeFileSync(path.join(output, name), "fresh fixture library");
    `);
    command(root, "rustup", "process.exit(0);");
    const ndk = join(root, "ndk");
    const toolchain = join(ndk, "toolchains/llvm/prebuilt", process.platform === "darwin" ? "darwin-x86_64" : "linux-x86_64", "bin");
    mkdirSync(toolchain, { recursive: true });
    writeFileSync(join(toolchain, "llvm-strip"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    if (android) {
      writeFileSync(
        join(toolchain, "llvm-readelf"),
        "#!/bin/sh\nprintf '  LOAD 0x0 0x0 0x0 0x1000 0x1000 R E 0x4000\\n'\n",
        { mode: 0o700 },
      );
    }
    const result = spawnSync("bash", [script], {
      cwd: elsewhere,
      env: { ...environment(root), ANDROID_NDK_HOME: ndk, CARGO_TARGET_DIR: join(root, "other-target") },
      encoding: "utf8", timeout: toolFixtureTimeoutMs,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    const directories = android
      ? ["arm64-v8a", "armeabi-v7a", "x86_64", "x86"].map((abi) => join(root, "packages/kotlin-android/build/generated/android-jniLibs", abi))
      : [join(root, "build/kotlin-native-resources/me/really/codec/native", `${process.platform === "darwin" ? "macos" : "linux"}-${process.arch === "arm64" ? "aarch64" : "x86_64"}`)];
    const libraryName = android || process.platform === "linux" ? "libreallyme_codec_ffi.so" : "libreallyme_codec_ffi.dylib";
    for (const directory of directories) {
      assert.equal(readFileSync(join(directory, libraryName), "utf8"), "fresh fixture library");
    }
    assert.equal(existsSync(join(root, "packages/kotlin/native")), false);
    if (android) {
      writeFileSync(
        join(toolchain, "llvm-readelf"),
        "#!/bin/sh\nprintf '  LOAD 0x0 0x0 0x0 0x1000 0x1000 R E 0x1000\\n'\n",
        { mode: 0o700 },
      );
      const misaligned = spawnSync("bash", [script], {
        cwd: elsewhere,
        env: { ...environment(root), ANDROID_NDK_HOME: ndk, CARGO_TARGET_DIR: join(root, "other-target") },
        encoding: "utf8", timeout: toolFixtureTimeoutMs,
      });
      assert.equal(misaligned.status, 1, misaligned.stderr);
      assert.match(misaligned.stderr, /below 16 KB page alignment/u);
    }
  });
}

test("browser server exposes only test assets and rejects malformed URLs, rebinding hosts, and escaping symlinks", { skip: !posixHost }, async (t) => {
  const root = fixture(t);
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/index.js"), "export const fixture = true;");
  writeFileSync(join(root, ".npmrc"), "private fixture");
  writeFileSync(join(root, "outside.js"), "private fixture");
  symlinkSync(join(root, "outside.js"), join(root, "dist/escape.js"));
  const { server, port } = await startStaticServer({ packageDirectory: root, testPage: () => "test page" });
  try {
    for (const [path, status] of [
      ["/browser-wasm-test.html", 200], ["/dist/index.js", 200], ["/.npmrc", 404],
      ["/outside.js", 404], ["/dist/escape.js", 404], ["/%", 400], ["/dist/%2e%2e/.npmrc", 404],
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(response.status, status, path);
      await response.arrayBuffer();
    }
    const status = await new Promise((resolveStatus, rejectStatus) => {
      const req = request({ host: "127.0.0.1", port, path: "/dist/index.js", headers: { Host: "untrusted.example" } }, (response) => {
        response.resume();
        resolveStatus(response.statusCode);
      });
      req.once("error", rejectStatus);
      req.end();
    });
    assert.equal(status, 403);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});
