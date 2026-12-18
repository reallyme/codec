// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { requireBoundaryUtf8String } from "./boundary.js";
import { readStringOutput } from "./readOutput.js";
import { requireReallyMeCodecWasmProvider } from "./wasmProvider.js";

export const canonicalizeJsonText = (json: string): string => {
  requireBoundaryUtf8String(json, false);
  return readStringOutput(requireReallyMeCodecWasmProvider().canonicalizeJson(json));
};
