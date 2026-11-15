import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Fastify from "fastify";
import { buildApp } from "../apps/api/src/app.ts";
import type { AuthStore, AuthUser } from "../apps/api/src/auth.ts";
import type { AssetStore, AssetRecord } from "../apps/api/src/assets.ts";
import type { JobStore, GenerationJobRecord } from "../apps/api/src/jobs.ts";
import type { OutputStore, OutputRecord, NewOutput } from "../apps/api/src/outputs.ts";
import type { LocalObjectStorage } from "../apps/api/src/storage-local.js";
import { createMediaRenderer } from "../apps/api/src/renderer.js";
import { processJob } from "../apps/api/src/worker.js";
import { assertJobTransition } from "@jansee/domain";

const origin = "https://jansee.example";
const token = "d".repeat(43);
const user: AuthUser = { id: "user-999", email: "creator999@example.com", displayName: "Creator999", createdAt: new Date() };

function createTestHarness() {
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

  const assetId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const assetKey = `users/${user.id}/${assetId}`;
  const assetRecord: AssetRecord = {
    id: assetId,
    originalName: "source.jpg",
    mediaType: "image",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
    sha256: "fakehash",
    storageKey: assetKey,
  };

  const savedFiles = new Map<string, Buffer>();
  savedFiles.set(assetKey, Buffer.from("dummy-image-data"));

  const storage: LocalObjectStorage = {
    async putFile(key, path) {
      const data = await readFile(path);
      savedFiles.set(key, data);
      return { sizeBytes: data.length };
    },
    async getFilePath(key) {
      const target = join(tmpdir(), `test-file-${key.replace(/\//g, "-")}`);
      await writeFile(target, savedFiles.get(key) ?? Buffer.alloc(10));
      return target;
    },
    async deleteObject(key) { savedFiles.delete(key); },
    async deleteExpired() { return 0; },
  };

  const assetStore: AssetStore = {
    async createAssets() {},
    async findUserAssets(userId, assetIds) {
      if (userId !== user.id) return [];
      return assetIds.includes(assetId) ? [assetRecord] : [];
    },
  };

  const jobs = new Map<string, GenerationJobRecord>();
  const jobStore: JobStore = {
    async createJob(userId, input) {
      const rec: GenerationJobRecord = {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        userId,
        mode: input.mode,
        status: "queued",
        prompt: input.prompt,
        aspectRatio: input.aspectRatio,
        idempotencyKey: input.idempotencyKey,
        requestPayload: {},
        directorPlan: input.directorPlan ?? null,
        progress: 0,
        errorCode: null,
        errorMessage: null,
        queuedAt: new Date(),
        startedAt: null,
        finishedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        assetIds: input.assetIds,
      };
      jobs.set(rec.id, rec);
      return rec;
    },
    async findJobById(userId, jobId) {
      const j = jobs.get(jobId);
      return j && j.userId === userId ? j : null;
    },
    async updateJobStatus(userId, jobId, toStatus, progress, error) {
      const j = jobs.get(jobId);
      if (!j || j.userId !== userId) return null;
      assertJobTransition(j.status, toStatus);
      j.status = toStatus;
      if (typeof progress === "number") j.progress = progress;
      if (error) {
        j.errorCode = error.code;
        j.errorMessage = error.message;
      }
      return j;
    },
  };

  const outputs = new Map<string, OutputRecord>();
  const outputStore: OutputStore = {
    async createOutput(output: NewOutput) {
      const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      const rec: OutputRecord = {
        id,
        jobId: output.jobId,
        userId: output.userId,
        storageKey: output.storageKey,
        mimeType: output.mimeType ?? "video/mp4",
        sizeBytes: output.sizeBytes,
        durationMs: output.durationMs ?? null,
        width: output.width ?? null,
        height: output.height ?? null,
        status: "ready",
        createdAt: new Date(),
        expiresAt: output.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
      };
      outputs.set(id, rec);
      return rec;
    },
    async listUserOutputs(userId) {
      return [...outputs.values()].filter((o) => o.userId === userId);
    },
    async findOutputById(userId, outputId) {
      const o = outputs.get(outputId);
      return o && o.userId === userId ? o : null;
    },
  };

  const renderer = createMediaRenderer({ storage });

  return { authStore, assetStore, jobStore, outputStore, storage, renderer, jobs, outputs, assetId };
}

test("worker pipeline transitions job through stages, renders output, and publishes ready work", async () => {
  const h = createTestHarness();
  const job = await h.jobStore.createJob(user.id, {
    mode: "image-film",
    prompt: "生产一支短片",
    aspectRatio: "9:16",
    assetIds: [h.assetId],
    idempotencyKey: "11111111-2222-4333-8444-555555555555",
  });

  const success = await processJob(job, {
    storage: h.storage,
    renderer: h.renderer,
    jobStore: h.jobStore,
    assetStore: h.assetStore,
    outputStore: h.outputStore,
  });

  assert.equal(success, true);
  assert.equal(job.status, "completed");
  assert.equal(job.progress, 100);
  assert.equal(h.outputs.size, 1);
  const out = [...h.outputs.values()][0]!;
  assert.equal(out.mimeType, "video/mp4");
  assert.ok(out.sizeBytes > 0);
});

test("authenticated user can query works library and stream mp4 output", async (t) => {
  const h = createTestHarness();
  const app = buildApp({
    allowedOrigins: [origin],
    logLevel: "silent",
    production: false,
    authStore: h.authStore,
    assetStore: h.assetStore,
    jobStore: h.jobStore,
    outputStore: h.outputStore,
    mediaStorage: h.storage,
  });
  t.after(async () => app.close());

  // 渲染并产生一个成片
  const job = await h.jobStore.createJob(user.id, {
    mode: "image-film",
    prompt: "生产一支短片",
    aspectRatio: "9:16",
    assetIds: [h.assetId],
    idempotencyKey: "11111111-2222-4333-8444-555555555555",
  });
  await processJob(job, {
    storage: h.storage,
    renderer: h.renderer,
    jobStore: h.jobStore,
    assetStore: h.assetStore,
    outputStore: h.outputStore,
  });

  // 获取作品库列表
  const listRes = await app.inject({
    method: "GET",
    url: "/api/v1/works",
    headers: { cookie: `jansee_session=${token}` },
  });
  assert.equal(listRes.statusCode, 200);
  const works = listRes.json().works;
  assert.equal(works.length, 1);
  const workId = works[0].id;

  // 查询单条作品元数据
  const detailRes = await app.inject({
    method: "GET",
    url: `/api/v1/works/${workId}`,
    headers: { cookie: `jansee_session=${token}` },
  });
  assert.equal(detailRes.statusCode, 200);
  assert.equal(detailRes.json().work.id, workId);

  // 流式下载 / 播放
  const streamRes = await app.inject({
    method: "GET",
    url: `/api/v1/works/${workId}/stream`,
    headers: { cookie: `jansee_session=${token}` },
  });
  assert.equal(streamRes.statusCode, 200);
  assert.equal(streamRes.headers["content-type"], "video/mp4");
  assert.ok(streamRes.rawPayload.length > 0);
});

