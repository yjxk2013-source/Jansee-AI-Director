import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryBillingStore, GENERATION_COST_CREDITS } from "../apps/api/src/billing.js";
import { buildApp } from "../apps/api/src/app.js";
import type { AuthStore, AuthUser } from "../apps/api/src/auth.js";
import type { AssetStore, AssetRecord } from "../apps/api/src/assets.js";
import type { JobStore, GenerationJobRecord } from "../apps/api/src/jobs.js";
import type { OutputStore } from "../apps/api/src/outputs.js";
import { processJob } from "../apps/api/src/worker.js";
import type { MediaRenderer } from "../apps/api/src/renderer.js";

const testUser: AuthUser = {
  id: "44444444-4444-4444-8444-444444444444",
  email: "billing-tester@example.com",
  displayName: "Billing Tester",
  createdAt: new Date().toISOString(),
};

test("billing store initializes wallet with default grant and tracks two-phase credit lifecycle", async () => {
  const store = new InMemoryBillingStore({ initialGrant: 1000 });
  const wallet = await store.getWallet(testUser.id);
  assert.equal(wallet.availableCredits, 1000);
  assert.equal(wallet.frozenCredits, 0);

  // 1. 冻结 200 积分
  const held = await store.holdCredits(testUser.id, "job-1", GENERATION_COST_CREDITS);
  assert.equal(held.availableCredits, 800);
  assert.equal(held.frozenCredits, 200);

  // 2. 成片成功结转扣款
  const settled = await store.settleCredits(testUser.id, "job-1");
  assert.equal(settled.availableCredits, 800);
  assert.equal(settled.frozenCredits, 0);
  assert.equal(settled.totalSpentCredits, 200);

  // 3. 失败时自动退回
  await store.holdCredits(testUser.id, "job-2", GENERATION_COST_CREDITS);
  const refunded = await store.refundCredits(testUser.id, "job-2");
  assert.equal(refunded.availableCredits, 800);
  assert.equal(refunded.frozenCredits, 0);

  const ledgers = await store.getLedger(testUser.id);
  assert.ok(ledgers.length >= 4);
});

test("job creation rejects requests when available credits are insufficient", async () => {
  const billingStore = new InMemoryBillingStore({ initialGrant: 100 }); // 少于 200 积分
  const validToken = "c".repeat(43);
  const authStore: AuthStore = {
    async createUser() { throw new Error("not implemented"); },
    async findUserByEmail() { return null; },
    async createSession() { },
    async findSession() {
      return { user: testUser, expiresAt: new Date(Date.now() + 60_000) };
    },
    async revokeSession() { },
  };
  const assetRecord: AssetRecord = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    userId: testUser.id,
    mediaType: "image",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
    sha256Hex: "abcd",
    storageKey: "users/u1/assets/a1.jpg",
    status: "ready",
    originalName: "test.jpg",
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  };
  const assetStore: AssetStore = {
    async createAsset() { return assetRecord; },
    async findAssetById() { return assetRecord; },
    async findUserAssets() { return [assetRecord, { ...assetRecord, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }]; },
    async markAssetDeleted() { return true; },
  };
  const jobStore: JobStore = {
    async createJob() { throw new Error("Should not be called"); },
    async findJobById() { return null; },
  };

  const app = buildApp({
    allowedOrigins: ["http://localhost:5173"],
    logLevel: "silent",
    production: false,
    authStore,
    assetStore,
    jobStore,
    billingStore,
  });

  const res = await app.inject({
    method: "POST",
    url: "/api/v1/jobs",
    headers: {
      origin: "http://localhost:5173",
      cookie: `jansee_session=${validToken}`,
    },
    payload: {
      mode: "image-film",
      prompt: "短视频带货",
      aspectRatio: "9:16",
      assetIds: [assetRecord.id, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    },
  });

  assert.equal(res.statusCode, 402);
  const data = res.json();
  assert.equal(data.error?.code, "INSUFFICIENT_CREDITS");
});

test("worker pipeline settles credits on completion and refunds on failure", async () => {
  const billingStore = new InMemoryBillingStore({ initialGrant: 1000 });
  await billingStore.holdCredits(testUser.id, "job-success", GENERATION_COST_CREDITS);
  await billingStore.holdCredits(testUser.id, "job-fail", GENERATION_COST_CREDITS);

  let statusHistory: string[] = [];
  const jobStore: JobStore = {
    async createJob() { throw new Error("not implemented"); },
    async findJobById() { return null; },
    async updateJobStatus(_userId, _jobId, toStatus) {
      statusHistory.push(toStatus);
      return null;
    },
  };
  const assetStore: AssetStore = {
    async createAsset() { throw new Error("not implemented"); },
    async findAssetById() { return null; },
    async findUserAssets() {
      return [{
        id: "a1", userId: testUser.id, mediaType: "image", mimeType: "image/jpeg",
        sizeBytes: 100, sha256Hex: "1", storageKey: "k", status: "ready", originalName: "o",
        createdAt: new Date(), expiresAt: new Date(),
      }];
    },
    async markAssetDeleted() { return true; },
  };
  const outputStore: OutputStore = {
    async createOutput() { return {} as any; },
    async findOutputsByUserId() { return []; },
    async findOutputById() { return null; },
  };

  const successRenderer: MediaRenderer = {
    async render() {
      return {
        storageKey: "out.mp4", mimeType: "video/mp4", sizeBytes: 1024, durationMs: 10000, width: 1080, height: 1920,
      };
    },
  };

  const jobRecord: GenerationJobRecord = {
    id: "job-success",
    userId: testUser.id,
    mode: "image-film",
    status: "queued",
    prompt: "测试带货",
    aspectRatio: "9:16",
    idempotencyKey: "k1",
    requestPayload: {},
    directorPlan: { bgm_emotion: "warm" },
    progress: 0,
    errorCode: null,
    errorMessage: null,
    queuedAt: new Date(),
    startedAt: null,
    finishedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    assetIds: ["a1"],
  };

  // 执行成功用例
  const ok = await processJob(jobRecord, {
    storage: {} as any,
    renderer: successRenderer,
    jobStore,
    assetStore,
    outputStore,
    billingStore,
  });
  assert.equal(ok, true);
  const w1 = await billingStore.getWallet(testUser.id);
  assert.equal(w1.frozenCredits, 200); // job-fail 还在冻结
  assert.equal(w1.totalSpentCredits, 200); // job-success 已实扣

  // 执行失败用例
  const failRenderer: MediaRenderer = {
    async render() {
      throw new Error("FFmpeg timeout error");
    },
  };
  const ok2 = await processJob({ ...jobRecord, id: "job-fail" }, {
    storage: {} as any,
    renderer: failRenderer,
    jobStore,
    assetStore,
    outputStore,
    billingStore,
  });
  assert.equal(ok2, false);
  const w2 = await billingStore.getWallet(testUser.id);
  assert.equal(w2.frozenCredits, 0); // 失败已解冻返还
  assert.equal(w2.availableCredits, 800); // 1000 - 200(实扣) + (200冻结返还) = 800
});

test("billing endpoints support packages listing, checkout, simulate-pay and voucher redemption", async () => {
  const billingStore = new InMemoryBillingStore({ initialGrant: 1000 });
  const validToken = "c".repeat(43);
  const authStore: AuthStore = {
    async createUser() { throw new Error("not implemented"); },
    async findUserByEmail() { return null; },
    async createSession() { },
    async findSession() {
      return { user: testUser, expiresAt: new Date(Date.now() + 60_000) };
    },
    async revokeSession() { },
  };

  const app = buildApp({
    allowedOrigins: ["http://localhost:5173"],
    logLevel: "silent",
    production: false,
    authStore,
    billingStore,
  });

  // 1. 获取套餐列表
  const pkgRes = await app.inject({ method: "GET", url: "/api/v1/billing/packages" });
  assert.equal(pkgRes.statusCode, 200);
  const pkgs = pkgRes.json().packages;
  assert.equal(pkgs.length, 5);

  // 2. 下单购买加油包
  const orderRes = await app.inject({
    method: "POST",
    url: "/api/v1/billing/orders",
    headers: { origin: "http://localhost:5173", cookie: `jansee_session=${validToken}` },
    payload: { packageId: "boost_small" },
  });
  assert.equal(orderRes.statusCode, 201);
  const orderId = orderRes.json().order.id;
  assert.ok(orderId);

  // 3. 模拟支付完成
  const payRes = await app.inject({
    method: "POST",
    url: `/api/v1/billing/orders/${orderId}/simulate`,
    headers: { origin: "http://localhost:5173", cookie: `jansee_session=${validToken}` },
  });
  assert.equal(payRes.statusCode, 200);
  assert.equal(payRes.json().wallet.availableCredits, 2000); // 1000 + 1000 = 2000

  // 4. 卡密兑换
  const redeemRes = await app.inject({
    method: "POST",
    url: "/api/v1/billing/redeem",
    headers: { origin: "http://localhost:5173", cookie: `jansee_session=${validToken}` },
    payload: { code: "JANSEE-VIP-2026" },
  });
  assert.equal(redeemRes.statusCode, 200);
  assert.equal(redeemRes.json().credits, 1000);
  assert.equal(redeemRes.json().wallet.availableCredits, 3000); // 2000 + 1000 = 3000

  // 5. 重复兑换拦截
  const dupRes = await app.inject({
    method: "POST",
    url: "/api/v1/billing/redeem",
    headers: { origin: "http://localhost:5173", cookie: `jansee_session=${validToken}` },
    payload: { code: "JANSEE-VIP-2026" },
  });
  assert.equal(dupRes.statusCode, 400);

  // 6. 验证 /api/v1/pricing 包含 4 档会员与 1 个加油包
  const pricingRes = await app.inject({ method: "GET", url: "/api/v1/pricing" });
  assert.equal(pricingRes.statusCode, 200);
  const pricingData = pricingRes.json();
  assert.equal(pricingData.members.length, 4);
  assert.equal(pricingData.boostPacks.length, 1);
  assert.deepEqual(
    pricingData.members.map((m: { id: string }) => m.id),
    ["lite", "plus", "pro", "ultra"]
  );
  assert.equal(pricingData.boostPacks[0].id, "boost_small");
  assert.equal(pricingData.boostPacks[0].priceYuan, 9.9);
});
