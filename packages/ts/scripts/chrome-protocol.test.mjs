// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { browserImports, debuggerEndpoint, runPage } from "./chrome-protocol.mjs";

const endpoint = "ws://127.0.0.1:9222/devtools/page/A023";
const page = "http://127.0.0.1:8000/browser-wasm-test.html";
const marker = "browser-result";

test("browser module imports and debugger discovery use exact local authorities", async () => {
  const imports = { "@example/package": "/module.js" };
  assert.deepEqual(JSON.parse(browserImports(imports)), { imports });
  const lookup = webSocketDebuggerUrl => debuggerEndpoint(Response.json([
    { type: "worker", webSocketDebuggerUrl: endpoint }, { type: "page", webSocketDebuggerUrl },
  ]), 9222);
  assert.equal(await lookup(endpoint), endpoint);
  for (const address of [
    endpoint.replace(":9222", ":9223"), endpoint.replace("127.0.0.1", "example.org"),
    endpoint + "?redirect", endpoint + "/../browser", endpoint.replace("ws:", "wss:"), undefined,
  ]) await assert.rejects(lookup(address), { code: "invalid-debugger-endpoint" });
  assert.equal(await debuggerEndpoint(Response.json([]), 9222), undefined);
});

function session(timeout = 2_000) {
  const commands = [];
  const socket = new EventTarget();
  socket.send = data => commands.push(JSON.parse(data));
  const result = runPage(socket, page, marker, timeout);
  socket.dispatchEvent(new Event("open"));
  const receive = message => socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  const report = value => receive({
    method: "Runtime.consoleAPICalled",
    params: { type: "log", args: [{ value: marker }, { value }] },
  });
  return { commands, receive, report, result, socket };
}

test("the boolean result and successful navigation are both required in either delivery order", async () => {
  for (const early of [false, true]) {
    const { commands, receive, report, result } = session();
    receive({ id: 1, result: {} });
    receive({ id: 2, result: {} });
    assert.deepEqual(commands, [
      { id: 1, method: "Runtime.enable", params: {} },
      { id: 2, method: "Page.enable", params: {} },
      { id: 3, method: "Page.navigate", params: { url: page } },
    ]);
    if (early) report(true);
    receive({ id: 3, result: { frameId: "frame" } });
    if (!early) report(true);
    await result;
  }
});

test("mismatched, out-of-order, failed or malformed DevTools messages cannot authorize release", async () => {
  for (const trigger of [
    s => s.receive({ id: 3, result: { errorText: "failed" } }),
    s => s.receive({ id: 3, error: { message: "failed" } }),
    s => s.receive({ id: 2, result: {} }),
    s => s.receive({ id: "3", result: {} }),
    s => s.receive({ id: 3 }),
    s => s.receive({ method: "Runtime.exceptionThrown" }),
    s => s.receive({ method: "Runtime.consoleAPICalled", params: { type: "error" } }),
    s => s.report(false), s => s.report("true"),
    s => s.socket.dispatchEvent(new MessageEvent("message", { data: "untrusted" })),
    s => s.socket.dispatchEvent(new Event("close")),
    s => s.socket.dispatchEvent(new Event("error")),
  ]) {
    const current = session();
    current.receive({ id: 1, result: {} });
    current.receive({ id: 2, result: {} });
    trigger(current);
    current.receive({ id: 3, result: {} });
    current.report(true);
    await assert.rejects(current.result, error => error.name === "BrowserGateError" && error.code !== "browser-test-timeout");
  }
  const stale = session();
  stale.report(true);
  await assert.rejects(stale.result, { code: "browser-test-failed" });
  await assert.rejects(session(5).result, { code: "browser-test-timeout" });
});
