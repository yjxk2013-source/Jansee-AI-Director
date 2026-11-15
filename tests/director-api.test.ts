import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildApp } from "../apps/api/src/app.ts";
import { createOpenAICompatiblePlanner, type DirectorPlan } from "../apps/api/src/director.ts";
import type { AuthStore } from "../apps/api/src/auth.ts";
import type { AssetStore } from "../apps/api/src/assets.ts";

const validPlan: DirectorPlan = {
  title: "产品质感短片",
  concept: "以产品细节和真实使用场景建立可信赖的品牌印象。",
  durationSeconds: 24,
  scenes: [
    { order: 1, description: "用产品整体画面建立第一印象", durationSeconds: 5 },
    { order: 2, description: "通过细节画面呈现材质与功能", durationSeconds: 9 },
    { order: 3, description: "以使用场景和品牌信息收尾", durationSeconds: 10 },
  ],
  style: "自然光、克制的商业电影感",
  soundtrack: "轻节奏、现代感纯音乐",
};

const requestBody = {
  mode: "image-film",
  prompt: "为新品制作一支高级感短片",
  aspectRatio: "9:16",
  assets: [{ name: "product.jpg", kind: "image", size: 1024 }],
};

test("director endpoint clearly reports when the provider is not configured", async (t) => {
  const app = buildApp({ allowedOrigins: [], logLevel: "silent", production: false });
  t.after(async () => app.close());
  const response = await app.inject({ method: "POST", url: "/api/v1/director/plan", payload: requestBody });
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "DIRECTOR_NOT_CONFIGURED");
});

test("director endpoint validates input before calling the provider", async (t) => {
  let called = false;
  const app = buildApp({
    allowedOrigins: [], logLevel: "silent", production: false,
    directorPlanner: { async createPlan() { called = true; return validPlan; } },
  });
  t.after(async () => app.close());
  const response = await app.inject({
    method: "POST", url: "/api/v1/director/plan",
    payload: { ...requestBody, assets: [{ name: "clip.mp4", kind: "video", size: 1024 }] },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(called, false);
});

test("director endpoint returns a validated plan from the configured planner", async (t) => {
  const app = buildApp({
    allowedOrigins: [], logLevel: "silent", production: false,
    directorPlanner: { async createPlan() { return validPlan; } },
  });
  t.after(async () => app.close());
  const response = await app.inject({ method: "POST", url: "/api/v1/director/plan", payload: requestBody });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().plan.title, validPlan.title);
});

test("OpenAI-compatible planner keeps the API key server-side and parses structured output", async () => {
  let capturedHeaders: HeadersInit | undefined;
  let capturedBody: Record<string, unknown> | undefined;
  const planner = createOpenAICompatiblePlanner({
    baseUrl: "https://provider.example/v1/",
    apiKey: "server-secret",
    model: "test-model",
    fetchImpl: async (_input, init) => {
      capturedHeaders = init?.headers;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(validPlan) } }] }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  const plan = await planner.createPlan(requestBody as Parameters<typeof planner.createPlan>[0]);
  assert.equal(plan.title, validPlan.title);
  assert.equal((capturedHeaders as Record<string, string>).authorization, "Bearer server-secret");
  assert.equal(capturedBody?.model, "test-model");
});

test("OpenAI-compatible planner rejects malformed model output", async () => {
  const planner = createOpenAICompatiblePlanner({
    baseUrl: "https://provider.example/v1",
    apiKey: "server-secret",
    model: "test-model",
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: "not-json" } }] }), {
      status: 200, headers: { "content-type": "application/json" },
    }),
  });
  await assert.rejects(() => planner.createPlan(requestBody as Parameters<typeof planner.createPlan>[0]));
});

test("director endpoint requires authentication when authStore is configured", async (t) => {
  const authStore: AuthStore = {
    async createUser() { throw new Error("not implemented"); },
    async findUserByEmail() { return null; },
    async createSession() {},
    async findSession() { return null; },
    async revokeSession() {},
  };
  const app = buildApp({
    allowedOrigins: [], logLevel: "silent", production: false,
    authStore,
    directorPlanner: { async createPlan() { return validPlan; } },
  });
  t.after(async () => app.close());

  const response = await app.inject({ method: "POST", url: "/api/v1/director/plan", payload: requestBody });
  assert.equal(response.statusCode, 401);
  assert.equal(response.json().error.code, "AUTH_REQUIRED");
});

test("director endpoint resolves owned assets by assetIds and rejects foreign assets", async (t) => {
  const token = "b".repeat(43);
  const user = { id: "user-abc", email: "user@example.com", displayName: "User", createdAt: new Date() };
  const authStore: AuthStore = {
    async createUser() { throw new Error("not implemented"); },
    async findUserByEmail() { return null; },
    async createSession() {},
    async findSession(hash) {
      return hash === createHash("sha256").update(token).digest("hex") ? { user, expiresAt: new Date(Date.now() + 60_000) } : null;
    },
    async revokeSession() {},
  };

  const asset1Id = "11111111-1111-4111-8111-111111111111";
  const asset2Id = "22222222-2222-4222-8222-222222222222";
  const foreignAssetId = "99999999-9999-4999-8999-999999999999";

  const assetStore: AssetStore = {
    async createAssets() {},
    async findUserAssets(userId, assetIds) {
      if (userId !== "user-abc") return [];
      const owned = [
        { id: asset1Id, originalName: "clip1.mp4", mediaType: "video" as const, mimeType: "video/mp4", sizeBytes: 1000, sha256: "hash1", storageKey: "key1" },
        { id: asset2Id, originalName: "clip2.mp4", mediaType: "video" as const, mimeType: "video/mp4", sizeBytes: 2000, sha256: "hash2", storageKey: "key2" },
      ];
      return owned.filter((a) => assetIds.includes(a.id));
    },
  };

  let capturedInput: Parameters<NonNullable<Parameters<typeof buildApp>[0]["directorPlanner"]>["createPlan"]>[0] | undefined;
  const app = buildApp({
    allowedOrigins: [], logLevel: "silent", production: false,
    authStore,
    assetStore,
    directorPlanner: {
      async createPlan(input) {
        capturedInput = input;
        return validPlan;
      },
    },
  });
  t.after(async () => app.close());

  // 尝试使用未授权或他人的资产ID -> 404
  const foreignResponse = await app.inject({
    method: "POST", url: "/api/v1/director/plan",
    headers: { cookie: `jansee_session=${token}` },
    payload: {
      mode: "storyboard",
      prompt: "制作一段生活短视频",
      aspectRatio: "9:16",
      assetIds: [asset1Id, foreignAssetId],
    },
  });
  assert.equal(foreignResponse.statusCode, 404);
  assert.equal(foreignResponse.json().error.code, "ASSET_NOT_FOUND");

  // 使用自己的合法资产ID -> 200，并正确解析资产元数据
  const okResponse = await app.inject({
    method: "POST", url: "/api/v1/director/plan",
    headers: { cookie: `jansee_session=${token}` },
    payload: {
      mode: "storyboard",
      prompt: "制作一段生活短视频",
      aspectRatio: "9:16",
      assetIds: [asset1Id, asset2Id],
    },
  });
  assert.equal(okResponse.statusCode, 200);
  assert.equal(capturedInput?.mode, "storyboard");
  assert.equal(capturedInput?.assets.length, 2);
  assert.equal(capturedInput?.assets[0]?.name, "clip1.mp4");
  assert.equal(capturedInput?.assets[1]?.name, "clip2.mp4");
});
