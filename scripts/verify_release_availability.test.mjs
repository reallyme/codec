// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { strict as assert } from "node:assert";
import test from "node:test";

import {
  ReleaseAvailabilityError,
  verifyReleaseAvailability,
} from "./verify_release_availability.mjs";

const request = {
  version: "0.3.1",
  repository: "reallyme/codec",
  token: "test-token",
  crateNames: ["reallyme-codec", "reallyme-codec-base64"],
};

test("an unused version passes every registry and tag check", async () => {
  const urls = [];
  await verifyReleaseAvailability({
    ...request,
    fetchImpl: async (url, options) => {
      urls.push([url, options.method]);
      return { status: 404 };
    },
  });
  assert.equal(urls.length, 7);
  assert.equal(urls.filter(([, method]) => method === "HEAD").length, 2);
  assert(urls.some(([url]) => url.includes("%40reallyme%2Fcodec/0.3.1")));
});

for (const [registry, urlPart, reason] of [
  ["GitHub tag", "/git/ref/tags/", "github-release-version-in-use"],
  ["GitHub release", "/releases/tags/", "github-release-version-in-use"],
  ["crates.io", "/api/v1/crates/", "crates-release-version-in-use"],
  ["npm", "registry.npmjs.org", "npm-release-version-in-use"],
  ["Maven Central", "repo.maven.apache.org", "maven-release-version-in-use"],
]) {
  test(`a used ${registry} version fails closed`, async () => {
    await assert.rejects(
      verifyReleaseAvailability({
        ...request,
        fetchImpl: async (url) => ({ status: url.includes(urlPart) ? 200 : 404 }),
      }),
      (error) => error instanceof ReleaseAvailabilityError && error.code === reason,
    );
  });
}

test("registry errors and missing authentication fail closed", async () => {
  await assert.rejects(
    verifyReleaseAvailability({ ...request, token: "" }),
    (error) => error instanceof ReleaseAvailabilityError && error.code === "github-authentication-unavailable",
  );
  await assert.rejects(
    verifyReleaseAvailability({ ...request, fetchImpl: async () => ({ status: 403 }) }),
    (error) => error instanceof ReleaseAvailabilityError && error.code === "registry-response-invalid",
  );
});

test("transient failures retry the same slot and still reject an occupied version", async () => {
  const delays = [];
  const statuses = [429, 503, 200];
  await assert.rejects(verifyReleaseAvailability({
    ...request,
    fetchImpl: async (url, options) => {
      assert.ok(url.endsWith("/git/ref/tags/v0.3.1"));
      assert.equal(options.redirect, "error");
      return new Response(null, { status: statuses.shift() });
    },
    wait: async ms => delays.push(ms),
  }), { code: "github-release-version-in-use" });
  assert.deepEqual(delays, [30_000, 60_000]);
});

test("rate limits cannot authorize an unused slot or exceed the retry budget", async () => {
  for (const retryAfter of ["1", "600", "invalid"]) {
    const delays = [];
    await assert.rejects(verifyReleaseAvailability({
      ...request,
      fetchImpl: async () => new Response(null, { status: 429, headers: { "Retry-After": retryAfter } }),
      wait: async ms => delays.push(ms),
    }), { code: "registry-response-invalid" });
    assert.deepEqual(delays, retryAfter === "1" ? [30_000, 60_000] : []);
  }
});

test("only a definitive missing response clears a transient registry error", async () => {
  let attempts = 0;
  await verifyReleaseAvailability({
    ...request,
    fetchImpl: async () => ({ status: ++attempts === 1 ? 502 : 404 }),
    wait: async ms => assert.equal(ms, 30_000),
  });
  assert.equal(attempts, 8);
});
