import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../apps/api/src/app.ts";
import { createOpenAICompatiblePlanner, type DirectorPlan } from "../apps/api/src/director.ts";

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
