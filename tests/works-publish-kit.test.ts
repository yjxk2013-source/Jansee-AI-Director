import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fastify from "fastify";
import { registerOutputRoutes, type OutputStore, type OutputRecord } from "../apps/api/src/outputs.js";
import type { AuthStore } from "../apps/api/src/auth.js";
import type { LocalObjectStorage } from "../apps/api/src/storage-local.js";
import type { JobStore, GenerationJobRecord } from "../apps/api/src/jobs.js";

test("works list returns associated publish-kit data from jobStore", async () => {
  const app = fastify();
  const testUserId = "user-123";
  const testJobId = "job-456";
  const testWorkId = "work-789";
  const validToken = "a".repeat(48);
  const validTokenHash = createHash("sha256").update(validToken).digest("hex");

  const fakeAuthStore: Partial<AuthStore> = {
    async findSession(hash: string) {
      if (hash === validTokenHash) {
        return {
          user: { id: testUserId, phone: "13800000000", createdAt: new Date() },
          expiresAt: new Date(Date.now() + 60000),
        };
      }
      return null;
    },
  };

  const fakeOutputStore: OutputStore = {
    async createOutput() {
      throw new Error("not implemented");
    },
    async listUserOutputs(userId: string): Promise<OutputRecord[]> {
      if (userId !== testUserId) return [];
      return [
        {
          id: testWorkId,
          jobId: testJobId,
          userId: testUserId,
          storageKey: "outputs/test.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1024 * 1024 * 5,
          durationMs: 15000,
          width: 1080,
          height: 1920,
          status: "ready",
          createdAt: new Date("2026-03-20T10:00:00Z"),
          expiresAt: new Date("2026-03-21T10:00:00Z"),
        },
      ];
    },
    async findOutputById() {
      return null;
    },
  };

  const fakeJobStore: Partial<JobStore> = {
    async findJobById(userId: string, jobId: string): Promise<GenerationJobRecord | null> {
      if (userId === testUserId && jobId === testJobId) {
        return {
          id: testJobId,
          userId: testUserId,
          mode: "image-to-video",
          scene: "online-ecommerce",
          aspectRatio: "9:16",
          status: "completed",
          progress: 100,
          directorPlan: {
            publish: {
              cover_title: "爆款咖啡机深度评测",
              caption: "打工人早八必备！沉浸式体验一键现磨萃取 #咖啡机 #好物推荐",
              pinned_comment: "戳主页左下角领粉丝立减券～",
              post_time: "工作日 18:00 - 20:00",
            },
          },
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      }
      return null;
    },
  };

  registerOutputRoutes(app, {
    authStore: fakeAuthStore as AuthStore,
    outputStore: fakeOutputStore,
    storage: {} as LocalObjectStorage,
    allowedOrigins: ["*"],
    jobStore: fakeJobStore as JobStore,
  });

  const response = await app.inject({
    method: "GET",
    url: "/api/v1/works",
    headers: {
      cookie: `jansee_session=${validToken}`,
    },
  });

  assert.equal(response.statusCode, 200);
  const data = JSON.parse(response.body);
  assert.equal(data.works.length, 1);
  const work = data.works[0];
  assert.equal(work.id, testWorkId);
  assert.equal(work.jobId, testJobId);
  assert.ok(work.publish);
  assert.equal(work.publish.cover_title, "爆款咖啡机深度评测");
  assert.match(work.publish.caption, /打工人早八必备/);
  assert.equal(work.publish.pinned_comment, "戳主页左下角领粉丝立减券～");
  assert.equal(work.publish.post_time, "工作日 18:00 - 20:00");
});
