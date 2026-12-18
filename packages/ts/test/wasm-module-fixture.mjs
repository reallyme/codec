// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

export * from "../dist/wasm/reallyme_codec_wasm.js?fixture-original";
import { ReallyMeCodecError } from "../dist/errors.js";

let operationHandler;
let jsonOperationHandler;
let codecNameHandler = (name) => name;
let cidHandler = () => undefined;
let initialized = true;
let recoveries = 0;

export const reinstantiate = () => {
  if (!initialized) {
    throw new TypeError("WASM module is not initialized");
  }
  recoveries += 1;
};

export const recoveryCount = () => recoveries;

export const setInitialized = (value) => {
  initialized = value;
};

export const dagCborCodecCode = () => {
  if (!initialized) {
    throw new TypeError("WASM module is not initialized");
  }
  return 0x71;
};

export const setOperationHandler = (handler) => {
  operationHandler = handler;
  jsonOperationHandler = handler;
};

export const setJsonOperationHandler = (handler) => {
  jsonOperationHandler = handler;
};

export const setCodecNameHandler = (handler) => {
  codecNameHandler = handler;
};

export const requireSupportedMulticodec = (name) => codecNameHandler(name);

export const setCidHandler = (handler) => {
  cidHandler = handler;
};

export const tryParseCid = (cid) => cidHandler(cid);

export const processOperation = (request) => {
  if (operationHandler === undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
  return operationHandler(request);
};

export const processOperationJson = (request) => {
  if (jsonOperationHandler === undefined) {
    throw new ReallyMeCodecError("provider-failure");
  }
  return jsonOperationHandler(request);
};
