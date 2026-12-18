// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { ReallyMeCodecError } from "./errors.js";

import { MAX_CODEC_FFI_INPUT_BYTES } from "./proto/generated/limits.js";
export {
  MAX_CODEC_FFI_INPUT_BYTES,
  MAX_CODEC_FFI_OUTPUT_BYTES,
  MAX_CODEC_PEM_INPUT_BYTES,
  MAX_CODEC_PROTO_MESSAGE_BYTES,
  MAX_CODEC_PROTO_JSON_BYTES,
  MAX_CODEC_BOUNDARY_NODES,
} from "./proto/generated/limits.js";

const invalidInput = (): never => {
  throw new ReallyMeCodecError("invalid-input");
};

export const requireBoundaryAggregate = (
  lengths: ReadonlyArray<number>,
  maximum = MAX_CODEC_FFI_INPUT_BYTES,
): void => {
  let aggregate = 0;
  for (const length of lengths) {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      aggregate > maximum - length
    ) {
      invalidInput();
    }
    aggregate += length;
  }
};

const utf8ByteLengthWithPolicy = (
  value: string,
  rejectUnpairedSurrogates: boolean,
): number => {
  if (typeof value !== "string") {
    invalidInput();
  }
  const total = value.length;
  let length = 0;
  for (let index = 0; index < total; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit <= 0x7f) {
      if (length > Number.MAX_SAFE_INTEGER - 1) {
        invalidInput();
      }
      length += 1;
      continue;
    }
    let increment: number;
    if (codeUnit <= 0x7ff) {
      increment = 2;
    } else if (
      codeUnit >= 0xd800 &&
      codeUnit <= 0xdbff &&
      index + 1 < total
    ) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        increment = 4;
        index += 1;
      } else {
        if (rejectUnpairedSurrogates) {
          invalidInput();
        }
        increment = 3;
      }
    } else if (codeUnit >= 0xd800 && codeUnit <= 0xdfff) {
      if (rejectUnpairedSurrogates) {
        invalidInput();
      }
      increment = 3;
    } else {
      increment = 3;
    }
    if (length > Number.MAX_SAFE_INTEGER - increment) {
      invalidInput();
    }
    length += increment;
  }
  return length;
};

/** Returns UTF-8 length without allocating an encoded copy. */
export const utf8ByteLength = (value: string): number =>
  utf8ByteLengthWithPolicy(value, false);

/**
 * Writes `value` as UTF-8 into `target` at `offset` and returns the next
 * offset. The caller sizes `target` with {@link utf8ByteLength}.
 *
 * Lone UTF-16 surrogates become U+FFFD, matching the WHATWG encoder that
 * protobuf runtimes use for string fields, so framed requests stay byte
 * identical to generated serialization.
 */
export const writeUtf8 = (target: Uint8Array, offset: number, value: string): number => {
  const total = value.length;
  let cursor = offset;
  for (let index = 0; index < total; index += 1) {
    let codePoint = value.charCodeAt(index);
    if (codePoint <= 0x7f) {
      target[cursor] = codePoint;
      cursor += 1;
      continue;
    }
    if (codePoint <= 0x7ff) {
      target[cursor] = 0xc0 | (codePoint >> 6);
      target[cursor + 1] = 0x80 | (codePoint & 0x3f);
      cursor += 2;
      continue;
    }
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && index + 1 < total) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      codePoint = 0xfffd;
    }
    if (codePoint <= 0xffff) {
      target[cursor] = 0xe0 | (codePoint >> 12);
      target[cursor + 1] = 0x80 | ((codePoint >> 6) & 0x3f);
      target[cursor + 2] = 0x80 | (codePoint & 0x3f);
      cursor += 3;
    } else {
      target[cursor] = 0xf0 | (codePoint >> 18);
      target[cursor + 1] = 0x80 | ((codePoint >> 12) & 0x3f);
      target[cursor + 2] = 0x80 | ((codePoint >> 6) & 0x3f);
      target[cursor + 3] = 0x80 | (codePoint & 0x3f);
      cursor += 4;
    }
  }
  return cursor;
};

/**
 * Returns UTF-8 length while rejecting strings that cannot be represented as
 * Unicode scalar values. TextEncoder and protobuf runtimes otherwise replace
 * lone UTF-16 surrogates, silently changing deterministic-CBOR semantics.
 */
export const strictUtf8ByteLength = (value: string): number =>
  utf8ByteLengthWithPolicy(value, true);

export const requireBoundaryUtf8String = (
  value: string,
  allowEmpty = true,
  maximum = MAX_CODEC_FFI_INPUT_BYTES,
): number => {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    invalidInput();
  }
  // Every UTF-16 code unit contributes at least one UTF-8 byte. This rejects
  // obviously oversized strings before walking their full contents.
  if (value.length > maximum) {
    invalidInput();
  }
  const length = strictUtf8ByteLength(value);
  requireBoundaryAggregate([length], maximum);
  return length;
};
