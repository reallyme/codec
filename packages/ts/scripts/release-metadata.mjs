// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, fromJsonString, toJson, toJsonString } from "@bufbuild/protobuf";
import { NativeManifestSchema, VectorManifestSchema } from "./generated/reallyme/release/v1/metadata_pb.js";

export class ReleaseMetadataError extends Error {
  constructor(code) {
    super(code);
    this.name = "ReleaseMetadataError";
    this.code = code;
  }
}

// Keep release-only descriptors out of the SDK entry points. External tools
// can add fields to their output. Only schema-selected fields reach the gates.
function project(schema, text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > 2 * 1024 * 1024) {
    throw new ReleaseMetadataError("invalid-metadata-size");
  }
  try {
    const message = fromJsonString(schema, text, { ignoreUnknownFields: true, recursionLimit: 64 });
    return toJson(schema, message);
  } catch {
    // Parsing diagnostics may contain untrusted response bodies.
    throw new ReleaseMetadataError("invalid-release-metadata");
  }
}

export function readVectorManifest(text) {
  return project(VectorManifestSchema, text);
}

export function renderNativeManifest(commitSha, entries) {
  if (!/^[0-9a-f]{40}$/u.test(commitSha) || !Array.isArray(entries) || !entries.length ||
      entries.some(file => !file?.path || !/^[0-9a-f]{64}$/u.test(file.sha256) ||
        !Number.isSafeInteger(file.size) || file.size < 0)) {
    throw new ReleaseMetadataError("invalid-native-manifest");
  }
  const manifest = create(NativeManifestSchema, {
    schemaVersion: 1, package: "reallyme-codec-native", commitSha, entries,
  });
  return toJsonString(NativeManifestSchema, manifest, { prettySpaces: 2 }) + "\n";
}
