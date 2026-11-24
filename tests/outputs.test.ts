import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import Fastify from "fastify";
import { registerOutputRoutes, type OutputRecord, type OutputStore } from "../apps/api/src/outputs.js";
import type { AuthStore, AuthUser } from "../apps/api/src/auth.js";
import type { ObjectStorage } from "../apps/api/src/storage-local.js";

const user: AuthUser = {
  id: "user-1",
  email: "creator@example.com",
  displayName: "Creator",
  createdAt: new Date(),
};
const token = "a".repeat(43);
const outputId = "11111111-1111-4111-8111-111111111111";
const output: OutputRecord = {
  id: outputId,
  jobId: "job-1",
  userId: user.id,
  storageKey: "users/user-1/outputs/job-1.mp4",
  coverStorageKey: "users/user-1/covers/job-1.jpg",
  mimeType: "video/mp4",
  sizeBytes: 16,
  durationMs: 1000,
  width: 1080,
  height: 1920,
  status: "completed",
  createdAt: new Date(),
  expiresAt: null,
};

function createRouteHarness(signedUrl: string) {
  const app = Fastify();
  const authStore: AuthStore = {
    async createUser() { return user; },
    async findUserByEmail() { return null; },
    async createSession() {},
    async findSession(hash) {
      return hash === createHash("sha256").update(token).digest("hex")
        ? { user, expiresAt: new Date(Date.now() + 60_000) }
        : null;
    },
    async revokeSession() {},
  };
  const outputStore: OutputStore = {
    async createOutput() { return output; },
    async listUserOutputs() { return [output]; },
    async findOutputById(userId, id) { return userId === user.id && id === output.id ? output : null; },
    async findOutputCoverById(userId, id) {
      return userId === user.id && id === output.id && output.coverStorageKey
        ? { coverStorageKey: output.coverStorageKey }
        : null;
    },
  };
  let localReads = 0;
  const storage: ObjectStorage = {
    async putFile() { return { sizeBytes: 1 }; },
    async getFilePath() {
      localReads += 1;
      throw new Error("local media fallback must not be used");
    },
    async deleteObject() {},
    async deleteExpired() { return 0; },
    createSignedUrl() { return signedUrl; },
  };
  registerOutputRoutes(app, {
    authStore,
    outputStore,
    storage,
    allowedOrigins: ["https://jansee.cn"],
    requireCdnDelivery: true,
    cdnDomain: "cdn.jansee.cn",
  });
  return { app, get localReads() { return localReads; } };
}

test("production work playback redirects to the configured CDN without reading media locally", async () => {
  const harness = createRouteHarness("https://cdn.jansee.cn/users/user-1/outputs/job-1.mp4?sign=short-lived");
  try {
    const response = await harness.app.inject({
      method: "GET",
      url: `/api/v1/works/${outputId}/stream`,
      headers: { cookie: `jansee_session=${token}` },
    });
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "https://cdn.jansee.cn/users/user-1/outputs/job-1.mp4?sign=short-lived");
    assert.equal(harness.localReads, 0);
  } finally {
    await harness.app.close();
  }
});

test("production work playback fails closed when the signed URL is not the configured CDN", async () => {
  const harness = createRouteHarness("https://jansee-test.cos.ap-guangzhou.myqcloud.com/object.mp4");
  try {
    const response = await harness.app.inject({
      method: "GET",
      url: `/api/v1/works/${outputId}/stream`,
      headers: { cookie: `jansee_session=${token}` },
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, "CDN_DELIVERY_UNAVAILABLE");
    assert.equal(harness.localReads, 0);
  } finally {
    await harness.app.close();
  }
});

test("production work covers redirect to CDN", async () => {
  const harness = createRouteHarness("https://cdn.jansee.cn/users/user-1/covers/job-1.jpg?sign=short-lived");
  try {
    const response = await harness.app.inject({
      method: "GET",
      url: `/api/v1/works/${outputId}/cover`,
      headers: { cookie: `jansee_session=${token}` },
    });
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, "https://cdn.jansee.cn/users/user-1/covers/job-1.jpg?sign=short-lived");
    assert.equal(harness.localReads, 0);
  } finally {
    await harness.app.close();
  }
});
