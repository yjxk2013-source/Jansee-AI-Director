import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../apps/api/src/app.js";
import type { AuthStore, AuthUser } from "../apps/api/src/auth.js";

const testAdminUser: AuthUser = {
  id: "99999999-9999-4999-8999-999999999999",
  email: "admin@jansee.com",
  displayName: "OPC Admin",
  createdAt: new Date().toISOString(),
};

test("admin API exposes overview stats and director job insights with triad latency metrics", async () => {
  const validToken = "a".repeat(43);
  const authStore: AuthStore = {
    async createUser() { throw new Error("not implemented"); },
    async findUserByEmail() { return null; },
    async findUserById(id) { return id === testAdminUser.id ? testAdminUser : null; },
    async verifyPassword() { return null; },
    async createSession() { throw new Error("not implemented"); },
    async findSession() {
      return {
        user: testAdminUser,
        expiresAt: new Date(Date.now() + 3600_000),
      };
    },
    async deleteSession() { },
    async deleteUserSessions() { },
  };

  const app = buildApp({
    allowedOrigins: ["http://localhost:3000"],
    logLevel: "silent",
    production: false,
    authStore,
  });

  // 1. 未授权访问应返回 401
  const unauthRes = await app.inject({
    method: "GET",
    url: "/api/v1/admin/overview",
    headers: { origin: "http://localhost:3000" },
  });
  assert.equal(unauthRes.statusCode, 401);

  // 2. 授权访问经营大盘
  const overviewRes = await app.inject({
    method: "GET",
    url: "/api/v1/admin/overview",
    headers: {
      origin: "http://localhost:3000",
      cookie: `jansee_session=${validToken}`,
    },
  });
  assert.equal(overviewRes.statusCode, 200);
  const overviewData = overviewRes.json();
  assert.ok(overviewData.stats);
  assert.ok(overviewData.stats.todayRevenueYuan >= 0);
  assert.ok(overviewData.stats.jobSuccessRate > 90);
  assert.ok(overviewData.stats.avgE2eDurationSec > 0);
  assert.ok(overviewData.stats.variantHitRate > 80);

  // 3. 访问 AI 导演履约与质量追踪列表
  const jobsRes = await app.inject({
    method: "GET",
    url: "/api/v1/admin/director-jobs",
    headers: {
      origin: "http://localhost:3000",
      cookie: `jansee_session=${validToken}`,
    },
  });
  assert.equal(jobsRes.statusCode, 200);
  const jobsData = jobsRes.json();
  assert.ok(Array.isArray(jobsData.jobs));
  assert.ok(jobsData.jobs.length > 0);

  // 验证关键指标字段完整性
  const firstJob = jobsData.jobs[0];
  assert.ok(typeof firstJob.e2eDurationMs === "number");
  assert.ok(typeof firstJob.llmDurationMs === "number");
  assert.ok(typeof firstJob.ffmpegDurationMs === "number");
  assert.ok(typeof firstJob.variantDirectorHit === "boolean");
  assert.ok(typeof firstJob.anchorHit === "boolean");
  assert.ok(typeof firstJob.sceneType === "string");
  assert.ok(typeof firstJob.sceneScore === "number");
  assert.ok(firstJob.costEstimateYuan > 0);

  // 4. 一键补偿接口
  const compRes = await app.inject({
    method: "POST",
    url: `/api/v1/admin/jobs/${firstJob.jobId}/compensate`,
    headers: {
      origin: "http://localhost:3000",
      cookie: `jansee_session=${validToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ credits: 200, reason: "测试人工补单" }),
  });
  assert.equal(compRes.statusCode, 200);
  const compData = compRes.json();
  assert.equal(compData.success, true);
  assert.equal(compData.compensatedCredits, 200);
});
