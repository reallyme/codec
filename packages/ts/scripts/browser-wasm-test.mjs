// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserImports, BrowserGateError, debuggerEndpoint, runPage } from "./chrome-protocol.mjs";
import { startStaticServer } from "./browser-test-server.mjs";
import { readDevToolsActivePort, readDevToolsListeningPort } from "./chrome-devtools-port.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const packageDirectory = resolve(scriptDirectory, "..");
const browserResultPrefix = "__REALLYME_CODEC_BROWSER_WASM_RESULT__";
const browserTestTimeoutMs = 45_000;
const chromeStartupTimeoutMs = 30_000;
const chromeLaunchAttempts = 2;
const chromeStderrLimit = 4_096;
const chromeDiagnosticLimit = 1_024;

const chromeCandidates = [
  process.env.REALLYME_CODEC_CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((candidate) => typeof candidate === "string" && candidate.length > 0);

const fail = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};

const chromeExecutable = chromeCandidates.find((candidate) => existsSync(candidate));
if (chromeExecutable === undefined) {
  fail("Chrome or Chromium is required for the browser WASM release gate.");
}

if (typeof WebSocket !== "function") {
  fail("Node.js with a global WebSocket implementation is required.");
}

const importMap = browserImports({
  "@bufbuild/protobuf": "/node_modules/@bufbuild/protobuf/dist/esm/index.js",
  "@bufbuild/protobuf/codegenv2": "/node_modules/@bufbuild/protobuf/dist/esm/codegenv2/index.js",
  "@bufbuild/protobuf/reflect": "/node_modules/@bufbuild/protobuf/dist/esm/reflect/index.js",
  "@bufbuild/protobuf/wire": "/node_modules/@bufbuild/protobuf/dist/esm/wire/index.js",
});

const browserTestPage = () => `<!doctype html>
<meta charset="utf-8">
<script type="importmap">${importMap}</script>
<script type="module">
const report = (passed) => console.log("${browserResultPrefix}", passed);
const assert = (condition, code) => {
  if (!condition) {
    throw new Error(code);
  }
};

try {
  const wasm = await import("/dist/wasm/reallyme_codec_wasm.js");
  const codec = await import("/dist/index.js");
  await wasm.default();
  codec.installReallyMeCodecWasmProvider(wasm);

  const bytes = new Uint8Array([1, 2, 3, 4]);
  assert(codec.base64Encode(bytes) === "AQIDBA==", "base64-browser-result");
  assert(codec.base64urlEncode(bytes) === "AQIDBA", "base64url-browser-result");
  assert(codec.bytesToLowerHex(bytes) === "01020304", "hex-browser-result");

  const encoded = codec.deterministicCborEncode({
    type: "map",
    value: [
      {
        key: { type: "text", value: "answer" },
        value: {
          type: "integer",
          value: { type: "unsigned", value: 42n },
        },
      },
    ],
  });
  assert(encoded instanceof Uint8Array, "deterministic-encode-type");
  assert(Array.from(encoded).join(",") === "161,102,97,110,115,119,101,114,24,42", "deterministic-encode-bytes");
  const decoded = codec.deterministicCborDecode(encoded);
  assert(decoded.type === "map", "deterministic-decode-map");
  assert(decoded.value.length === 1, "deterministic-decode-map-length");
  assert(decoded.value[0].key.type === "text", "deterministic-decode-key-type");
  assert(decoded.value[0].key.value === "answer", "deterministic-decode-key-value");
  assert(decoded.value[0].value.type === "integer", "deterministic-decode-value-type");
  assert(decoded.value[0].value.value.type === "unsigned", "deterministic-decode-integer-type");
  assert(decoded.value[0].value.value.value === 42n, "deterministic-decode-integer-value");

  let rejected = false;
  try {
    codec.deterministicCborDecode(new Uint8Array([0x18, 0x01]));
  } catch (error) {
    rejected = error instanceof codec.ReallyMeCodecError && error.code === "non-canonical";
  }
  assert(rejected, "deterministic-invalid-browser-rejection");

  report(true);
} catch {
  report(false);
}
</script>`;

const waitForPageDebuggerUrl = async (port) => {
  const deadline = Date.now() + chromeStartupTimeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        redirect: "error", signal: AbortSignal.timeout(2_000),
      });
      const address = await debuggerEndpoint(response, port);
      if (address) return address;
    } catch (error) {
      // Chrome can publish the port before its HTTP endpoint is listening.
      if (error instanceof BrowserGateError && error.code !== "debugger-not-ready") throw error;
    }
    await new Promise(resolveTimer => setTimeout(resolveTimer, 100));
  }
  throw new BrowserGateError("debugger-startup-timeout");
};

const waitForChromeExit = (chrome) =>
  new Promise((resolveClose) => {
    if (chrome.exitCode !== null || chrome.signalCode !== null) {
      resolveClose();
      return;
    }
    const timeout = setTimeout(resolveClose, 2_000);
    chrome.once("close", () => {
      clearTimeout(timeout);
      resolveClose();
    });
  });

const runBrowserTest = async ({ serverPort, debuggerPort }) => {
  const debuggerUrl = await waitForPageDebuggerUrl(debuggerPort);
  const socket = new WebSocket(debuggerUrl);
  try {
    const url = `http://127.0.0.1:${serverPort}/browser-wasm-test.html`;
    await runPage(socket, url, browserResultPrefix, browserTestTimeoutMs);
  } finally {
    socket.close();
  }
};

const sanitizedChromeDiagnostics = (stderr, userDataDir) => {
  const home = homedir();
  const redactedHome = home.length === 0 ? stderr : stderr.replaceAll(home, "<home>");
  return redactedHome
    .replaceAll(userDataDir, "<profile>")
    .replace(/ws:\/\/\S+/gu, "<devtools-endpoint>")
    .replace(/[^\x20-\x7e\n]/gu, " ")
    .slice(-chromeDiagnosticLimit)
    .trim() || "no Chrome startup diagnostics";
};

const run = async () => {
  const { server, port: serverPort } = await startStaticServer({ packageDirectory, testPage: browserTestPage });
  const startupFailures = [];
  try {
    for (let attempt = 0; attempt < chromeLaunchAttempts; attempt += 1) {
      // A fresh profile makes a retry independent of a stalled first launch.
      const userDataDir = mkdtempSync(resolve(tmpdir(), "reallyme-codec-chrome-"));
      const chrome = spawn(chromeExecutable, [
        "--headless=new",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        "--no-sandbox",
        "--remote-debugging-port=0",
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      let chromeStderr = "";
      chrome.stderr.setEncoding("utf8");
      chrome.stderr.on("data", (chunk) => {
        // Retain only bounded startup output. The result is redacted before
        // reporting and never includes the test page's application data.
        chromeStderr = (chromeStderr + chunk).slice(-chromeStderrLimit);
      });
      let launchFailed = false;
      chrome.once("error", () => { launchFailed = true; });

      try {
        const deadline = Date.now() + chromeStartupTimeoutMs;
        const devToolsPortFile = resolve(userDataDir, "DevToolsActivePort");
        let debuggerPort;
        let startupReason = "timeout";
        while (debuggerPort === undefined && Date.now() < deadline) {
          // Chrome normally writes this file when DevTools is ready. Its
          // stderr announcement is a fallback for browser builds that omit it.
          debuggerPort = readDevToolsActivePort(devToolsPortFile) ??
            readDevToolsListeningPort(chromeStderr);
          if (debuggerPort !== undefined) {
            break;
          }
          if (launchFailed || chrome.exitCode !== null || chrome.signalCode !== null) {
            startupReason = "process exited";
            break;
          }
          await new Promise((resolveTimer) => setTimeout(resolveTimer, 100));
        }
        if (debuggerPort === undefined) {
          startupFailures.push(`${startupReason}: ${sanitizedChromeDiagnostics(chromeStderr, userDataDir)}`);
          continue;
        }
        await runBrowserTest({ serverPort, debuggerPort });
        return;
      } finally {
        chrome.kill();
        await waitForChromeExit(chrome);
        rmSync(userDataDir, {
          force: true,
          maxRetries: 5,
          recursive: true,
          retryDelay: 100,
        });
      }
    }
    throw new Error(`Chrome did not start DevTools: ${startupFailures.join(" | ")}`);
  } finally {
    server.close();
  }
};

try {
  await run();
  process.stdout.write("browser WASM release gate passed\n");
} catch (error) {
  fail(error instanceof Error ? error.message : "browser WASM release gate failed");
}
