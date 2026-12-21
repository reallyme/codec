// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, fromJson, fromJsonString, toJson, toJsonString } from "@bufbuild/protobuf";
import { ListValueSchema, StructSchema } from "@bufbuild/protobuf/wkt";
import {
  BrowserEventSchema, PageTargetSchema, CargoMetadataSchema, MavenDeploymentSchema, NativeManifestSchema, NpmMetadataSchema,
  RegistryReleaseSchema, RetainedArtifactSchema, VectorManifestSchema, WorkflowRunSchema,
} from "./generated/reallyme/release/v1/metadata_pb.js";

export class ReleaseMetadataError extends Error {
  constructor(code) {
    super(code);
    this.name = "ReleaseMetadataError";
    this.code = code;
  }
}

const maxMetadataBytes = 2 * 1024 * 1024;
const readOptions = Object.freeze({ ignoreUnknownFields: true, recursionLimit: 64 });

// Keep release-only descriptors out of the SDK entry points. External tools
// can add fields to their output. Only schema-selected fields reach the gates.
function project(schema, text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > maxMetadataBytes) {
    throw new ReleaseMetadataError("invalid-metadata-size");
  }
  try {
    const message = fromJsonString(schema, text, readOptions);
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

export function readNpmMetadata(text) {
  return project(NpmMetadataSchema, text);
}

export function readCargoMetadata(text) {
  // A missing dependency list must never become an empty list via proto3
  // defaults. Preserve Cargo's null source for workspace path dependencies.
  const input = project(StructSchema, text);
  if (!Array.isArray(input.packages) || !input.packages.length ||
      input.packages.some(pkg => !Array.isArray(pkg?.dependencies) ||
        pkg.dependencies.some(dep => dep?.source !== null && typeof dep?.source !== "string"))) {
    throw new ReleaseMetadataError("invalid-cargo-metadata");
  }
  try {
    const metadata = fromJson(CargoMetadataSchema, input, readOptions);
    return toJson(CargoMetadataSchema, metadata, { alwaysEmitImplicit: true });
  } catch {
    throw new ReleaseMetadataError("invalid-cargo-metadata");
  }
}

export function readWorkflowRuns(text) {
  // gh emits a top-level list. Validate every element before the caller
  // selects a run, including attempts that might invalidate an older success.
  const runs = project(ListValueSchema, text);
  try {
    return runs.map(run => toJson(WorkflowRunSchema, fromJson(WorkflowRunSchema, run, readOptions)));
  } catch {
    throw new ReleaseMetadataError("invalid-workflow-run-response");
  }
}

export function readRetainedArtifact(text) {
  return project(RetainedArtifactSchema, text);
}

// Bound the decompressed stream even when the server omits Content-Length.
// A malformed response must fail before any publishing decision is made.
async function readBody(response) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let remaining = maxMetadataBytes;
  let text = "";
  try {
    for await (const chunk of response.body) {
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > remaining) {
        throw new ReleaseMetadataError("invalid-response-size");
      }
      remaining -= chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    if (error instanceof ReleaseMetadataError) throw error;
    throw new ReleaseMetadataError("invalid-metadata-response");
  }
}

export async function readRegistryRelease(response) {
  return project(RegistryReleaseSchema, await readBody(response));
}

export async function readMavenDeployment(response) {
  return project(MavenDeploymentSchema, await readBody(response));
}

export async function readPageTargets(response) {
  const targets = project(ListValueSchema, await readBody(response));
  try {
    return targets.map(page => fromJson(PageTargetSchema, page, readOptions));
  } catch {
    throw new ReleaseMetadataError("invalid-debugger-targets");
  }
}

export function readBrowserEvent(text) {
  return project(BrowserEventSchema, text);
}
