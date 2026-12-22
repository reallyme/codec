// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  ReleaseMetadataError, readCargoMetadata, readMavenDeployment, readNpmMetadata, readRegistryRelease,
  readRetainedArtifact, readVectorManifest, readWorkflowRuns, renderNativeManifest,
} from "./release-metadata.mjs";

test("Cargo projection preserves empty publish lists, null path sources and the exact workspace", () => {
  const packages = [
    { name: "internal", id: "one", dependencies: [], publish: [] },
    { name: "public", id: "two", dependencies: [
      { name: "internal", req: "^1.0.0", path: "/src", source: null },
      { name: "other", req: "^2.0.0", source: "registry+index" },
    ], publish: null },
  ];
  const metadata = readCargoMetadata(JSON.stringify({
    packages, workspace_members: ["one", "two"], target_directory: "/target", unrelated: true,
  }));
  assert.deepEqual(metadata.workspace_members, ["one", "two"]);
  assert.equal(metadata.target_directory, "/target");
  assert.deepEqual(metadata.packages[0].publish, []);
  assert.equal(metadata.packages[1].publish, undefined);
  assert.deepEqual(metadata.packages[1].dependencies, packages[1].dependencies);
  assert.ok(!Object.hasOwn(metadata, "unrelated"));
  for (const broken of [
    {}, { packages: [] }, { packages: [{ name: "missing" }] },
    { packages: [{ dependencies: [{ path: "/src" }] }] },
    { packages: [{ dependencies: [], publish: false }] },
  ]) assert.throws(() => readCargoMetadata(JSON.stringify(broken)), ReleaseMetadataError);
});

test("workflow and artifact evidence preserves null conclusions, exact identifiers and absent flags", () => {
  const run = { attempt: 3, databaseId: 41000000003, conclusion: null, event: "push",
    headBranch: "main", status: "queued", headSha: "a".repeat(40) };
  assert.deepEqual(readWorkflowRuns(JSON.stringify([run])), [run]);
  const artifact = {
    id: 456, name: "publication", digest: "sha256:" + "b".repeat(64), size_in_bytes: 1024,
    workflow_run: { id: run.databaseId, head_sha: run.headSha, head_branch: run.headBranch },
  };
  assert.deepEqual(readRetainedArtifact(JSON.stringify(artifact)), artifact);
  assert.equal(readRetainedArtifact('{"expired":false}').expired, false);
  // A quoted identifier must not be coerced to a trusted integer.
  assert.equal(readRetainedArtifact('{"id":"456"}').id, "456");
  assert.throws(() => readRetainedArtifact('{"expired":"false"}'), ReleaseMetadataError);
  assert.throws(() => readWorkflowRuns("[null]"), ReleaseMetadataError);
  assert.throws(() => readWorkflowRuns("{}"), ReleaseMetadataError);
});

test("untrusted metadata rejects ambiguous or excessive inputs without disclosing them", () => {
  for (const text of [
    '{"version":"1","version":"2"}', '{"version":42}', '{"version": "sensitive-value"',
    " ".repeat(2 * 1024 * 1024) + "{}", "[]",
  ]) assert.throws(() => readNpmMetadata(text), error =>
    error instanceof ReleaseMetadataError && !error.message.includes("sensitive-value"));
  const deep = '{"deterministicCbor":{"input":' + "[".repeat(128) + "0" + "]".repeat(128) + "}}";
  assert.throws(() => readVectorManifest(deep), ReleaseMetadataError);
});

test("registry and portal metadata bounds apply to decoded bytes across stream chunks", async () => {
  const version = { checksum: "a".repeat(64) };
  assert.deepEqual(await readRegistryRelease(Response.json({ version, ignored: true })), { version });
  const deployment = { deploymentState: "PUBLISHED", deploymentId: "test", purls: ["pkg:maven/example"] };
  assert.deepEqual(await readMavenDeployment(Response.json(deployment)), deployment);
  for (const read of [readRegistryRelease, readMavenDeployment]) {
    await assert.rejects(read(new Response(new Uint8Array([0xff]))), ReleaseMetadataError);
    await assert.rejects(read(new Response("not a response")), ReleaseMetadataError);
    await assert.rejects(read(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(2 * 1024 * 1024));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    }))), { code: "invalid-response-size" });
  }
});

test("native sidecar metadata preserves zero sizes and rejects inexact lengths", () => {
  const entry = { path: "lib.dll", sha256: "f".repeat(64), size: 0 };
  const commitSha = "c".repeat(40);
  assert.equal(renderNativeManifest(commitSha, [entry]), JSON.stringify({
    schemaVersion: 1, package: "reallyme-codec-native", commitSha, entries: [entry],
  }, null, 2) + "\n");
  for (const size of [-1, 1.5, 2 ** 53, Infinity]) {
    assert.throws(() => renderNativeManifest(commitSha, [{ ...entry, size }]), ReleaseMetadataError);
  }
});
