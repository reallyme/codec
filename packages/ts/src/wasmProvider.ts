// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { bindings } from "./proto/generated/bindings.js";
import { ReallyMeCodecError } from "./errors.js";
import type { ReallyMeCodecErrorCode } from "./errors.js";
import { isReallyMeCodecErrorCode } from "./proto/generated/sdkContract.js";
import { matchesBundledWasmModule } from "../dist/wasm/bundledModule.js";

import { bindWasmProvider, type ReallyMeCodecWasmProvider } from "./proto/generated/wasm.js";
export { REALLYME_CODEC_WASM_EXPORTS, type ReallyMeCodecWasmProvider } from "./proto/generated/wasm.js";

type WasmArgument = Uint8Array | string | undefined;
type WasmCallable = (...args: ReadonlyArray<WasmArgument>) => unknown;

let installedProvider: ReallyMeCodecWasmProvider | undefined;
let providerNeedsRecovery = false;
let reinstantiate: (() => unknown) | undefined;
const DAG_CBOR_CODEC_CODE = 0x71;

const wasmErrorCode = (error: unknown): ReallyMeCodecErrorCode | undefined =>
  isReallyMeCodecErrorCode(error) ? error : undefined;

const requireObject = (module: unknown): object => {
  if (typeof module !== "object" || module === null) {
    throw new ReallyMeCodecError("provider-failure");
  }
  return module;
};

const requireFunction = (module: object, name: string): WasmCallable => {
  let candidate: unknown;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(module, name);
    if (descriptor === undefined || !("value" in descriptor)) {
      throw new ReallyMeCodecError("provider-failure");
    }
    candidate = descriptor.value;
  } catch (error: unknown) {
    if (error instanceof ReallyMeCodecError) {
      throw error;
    }
    throw new ReallyMeCodecError("provider-failure");
  }
  if (typeof candidate !== "function") {
    throw new ReallyMeCodecError("provider-failure");
  }
  return (...args: ReadonlyArray<WasmArgument>): unknown => {
    recoverProviderIfNeeded();
    try {
      return candidate(...args);
    } catch (error: unknown) {
      const code = wasmErrorCode(error);
      if (code === undefined) {
        // Any exception escaping the WASM call may have skipped Rust cleanup.
        // Reinstantiate immediately so unwiped linear memory does not persist
        // when no further codec call follows; keep the recovery flag set if
        // reinstantiation fails so subsequent calls remain fail-closed.
        providerNeedsRecovery = true;
        if (reinstantiate !== undefined) {
          try {
            reinstantiate();
            providerNeedsRecovery = false;
          } catch {
            // Leave providerNeedsRecovery set so the next call retries or fails closed.
          }
        }
        throw new ReallyMeCodecError("provider-failure");
      }
      throw new ReallyMeCodecError(code);
    }
  };
};

const recoverProviderIfNeeded = (): void => {
  if (!providerNeedsRecovery) {
    return;
  }
  if (reinstantiate === undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
  try {
    reinstantiate();
    providerNeedsRecovery = false;
  } catch {
    throw new ReallyMeCodecError("provider-failure");
  }
};

const installReallyMeCodecWasmProvider = (module: unknown): void => {
  if (installedProvider !== undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
  // The generated ES module namespace is immutable. Identity pins the public
  // installer to the Rust build shipped in this package instead of accepting
  // a structurally compatible object supplied by another script.
  if (!matchesBundledWasmModule(module)) {
    throw new ReallyMeCodecError("provider-failure");
  }
  const providerModule = requireObject(module);
  // This zero-argument export accesses the initialized WASM module but does
  // not handle caller data. Reject pre-init installation before making the
  // install-once provider visible; a later initialized attempt can succeed.
  const probe = Object.getOwnPropertyDescriptor(providerModule, "dagCborCodecCode")?.value;
  if (typeof probe !== "function") {
    throw new ReallyMeCodecError("provider-failure");
  }
  let codecCode: unknown;
  try {
    codecCode = probe();
  } catch {
    throw new ReallyMeCodecError("provider-failure");
  }
  if (codecCode !== DAG_CBOR_CODEC_CODE) {
    throw new ReallyMeCodecError("provider-failure");
  }
  const recovery = Object.getOwnPropertyDescriptor(providerModule, "reinstantiate")?.value;
  if (typeof recovery !== "function") {
    throw new ReallyMeCodecError("provider-failure");
  }
  const provider = bindWasmProvider((name) => requireFunction(providerModule, name));
  reinstantiate = recovery;
  installedProvider = provider;
};

const requireReallyMeCodecWasmProvider = (): ReallyMeCodecWasmProvider => {
  if (installedProvider === undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
  recoverProviderIfNeeded();
  return installedProvider;
};

bindings.wasmProvider.bind({
  requireReallyMeCodecWasmProvider,
  installReallyMeCodecWasmProvider,
});

export { requireReallyMeCodecWasmProvider } from "./proto/generated/bindings.js";
