// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, toJsonString } from "@bufbuild/protobuf";
import { BrowserCommandSchema, BrowserImportMapSchema } from "./generated/reallyme/release/v1/metadata_pb.js";
import { readBrowserEvent, readPageTargets } from "./release-metadata.mjs";

export class BrowserGateError extends Error {
  constructor(code) {
    super(code);
    this.name = "BrowserGateError";
    this.code = code;
  }
}

export function browserImports(imports) {
  return toJsonString(BrowserImportMapSchema, create(BrowserImportMapSchema, { imports }));
}

export async function debuggerEndpoint(response, port) {
  if (!response.ok) throw new BrowserGateError("debugger-not-ready");
  const page = (await readPageTargets(response)).find(target => target.type === "page");
  if (!page) return;
  // Never forward browser commands to a different host or profile.
  const address = page.webSocketDebuggerUrl;
  const prefix = `ws://127.0.0.1:${port}/devtools/page/`;
  if (!address?.startsWith(prefix) || !/^[a-zA-Z0-9_-]+$/u.test(address.slice(prefix.length))) {
    throw new BrowserGateError("invalid-debugger-endpoint");
  }
  return address;
}

// Only a successful navigation and the page's typed boolean acknowledge
// the test. Exceptions, malformed replies and socket closure must also
// terminate in-flight commands, even if Chrome never responds again.
export function runPage(socket, url, marker, timeoutMs) {
  return new Promise((resolve, reject) => {
    let nextId = 0;
    let result;
    let navigated = false;
    let settled = false;
    const timer = setTimeout(() => finish("browser-test-timeout"), timeoutMs);
    function finish(code) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code) reject(new BrowserGateError(code));
      else resolve();
    }

    function command(method, params = {}) {
      const message = create(BrowserCommandSchema, { id: ++nextId, method, params });
      socket.send(toJsonString(BrowserCommandSchema, message));
    }

    function reply(message) {
      if (message.error || !message.result || message.result.errorText ||
          message.id !== nextId || navigated || message.method !== undefined) {
        return finish("invalid-debugger-reply");
      }
      if (nextId === 1) return command("Page.enable");
      if (nextId === 2) return command("Page.navigate", { url });
      navigated = true;
    }

    function notification(message) {
      if (!message.method || message.method === "Runtime.exceptionThrown") return finish("browser-exception");
      if (message.method !== "Runtime.consoleAPICalled") return;
      const event = message.params;
      if (!event?.type || event.type === "error") return finish("browser-console-error");
      if (event.args?.[0]?.value !== marker) return;
      if (nextId !== 3 || event.type !== "log" || event.args.length !== 2 ||
          result !== undefined || event.args[1]?.value !== true) return finish("browser-test-failed");
      result = true;
    }

    socket.addEventListener("error", () => finish("debugger-connection-failed"));
    socket.addEventListener("close", () => finish("debugger-disconnected"));
    socket.addEventListener("message", event => {
      if (settled) return;
      try {
        const message = readBrowserEvent(event.data);
        if (message.id !== undefined) reply(message);
        else notification(message);
        if (navigated && result) finish();
      } catch {
        finish("invalid-debugger-message");
      }
    });
    socket.addEventListener("open", () => {
      if (settled) return;
      try {
        command("Runtime.enable");
      } catch {
        finish("debugger-command-failed");
      }
    }, { once: true });
  });
}
