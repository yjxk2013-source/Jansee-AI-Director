import test from "node:test";
import assert from "node:assert/strict";
import { cleanupExpiredAssets, cleanupExpiredAssetPreviews, PREVIEW_RETENTION_MS, type AssetStore } from "../apps/api/src/assets.js";
import { cleanupExpiredOutputs, cleanupExpiredOutputCovers, COVER_RETENTION_MS, type OutputStore } from "../apps/api/src/outputs.js";
import type { LocalObjectStorage } from "../apps/api/src/storage-local.js";

test("分层生命周期: 原始素材与成片视频 24 小时删除，缩略图与封面保留 7 天", async () => {
  const cosObjects = new Set<string>();

  const assetId = "11111111-1111-4111-8111-111111111111";
  const rawAssetKey = `users/user-1/${assetId}`;
  const assetPreviewKey = `users/user-1/previews/${assetId}.jpg`;

  const outputId = "22222222-2222-4222-8222-222222222222";
  const outputVideoKey = `outputs/${outputId}.mp4`;
  const outputCoverKey = `users/user-1/covers/${outputId}`;

  // 初始存入 COS
  cosObjects.add(rawAssetKey);
  cosObjects.add(assetPreviewKey);
  cosObjects.add(outputVideoKey);
  cosObjects.add(outputCoverKey);

  assert.equal(cosObjects.size, 4);

  const mockStorage = {
    async deleteObject(key: string) {
      cosObjects.delete(key);
    },
  } as unknown as LocalObjectStorage;

  let assetStatus = "uploaded";
  const mockAssetStore: AssetStore = {
    async createAssets() {},
    async findExpiredAssets() {
      if (assetStatus === "uploaded") {
        return [{ id: assetId, userId: "user-1", storageKey: rawAssetKey }];
      }
      return [];
    },
    async markAssetsExpired(ids) {
      if (ids.includes(assetId)) assetStatus = "expired";
    },
    async findExpiredAssetPreviews() {
      if (assetStatus === "expired") {
        return [{ id: assetId, userId: "user-1" }];
      }
      return [];
    },
    async markAssetPreviewsDeleted(ids) {
      if (ids.includes(assetId)) assetStatus = "deleted";
    },
  };

  let outputStatus = "ready";
  let coverStorageKey: string | null = outputCoverKey;
  const mockOutputStore: OutputStore = {
    async createOutput() { throw new Error("not used"); },
    async listUserOutputs() { return []; },
    async findOutputById() { return null; },
    async findExpiredOutputs() {
      if (outputStatus === "ready") {
        return [{ id: outputId, storageKey: outputVideoKey }];
      }
      return [];
    },
    async markOutputExpired(id) {
      if (id === outputId) outputStatus = "expired";
    },
    async findExpiredOutputCovers() {
      if (coverStorageKey) {
        return [{ id: outputId, coverStorageKey }];
      }
      return [];
    },
    async markOutputCoverDeleted(id) {
      if (id === outputId) coverStorageKey = null;
    },
  };

  // 阶段 1: 24 小时生命周期到期，清理原始素材与大视频
  const asset24hRes = await cleanupExpiredAssets(mockAssetStore, mockStorage);
  const output24hRes = await cleanupExpiredOutputs(mockOutputStore, mockStorage);

  assert.equal(asset24hRes.storageDeleted, 1);
  assert.equal(output24hRes, 1);
  assert.equal(assetStatus, "expired");
  assert.equal(outputStatus, "expired");

  // 验证: 大文件从 COS 物理删除，但 7 天缩略图和封面依然安然存在
  assert.ok(!cosObjects.has(rawAssetKey), "原素材大文件必须在 24 小时被物理清理");
  assert.ok(!cosObjects.has(outputVideoKey), "成片大视频必须在 24 小时被物理清理");
  assert.ok(cosObjects.has(assetPreviewKey), "素材缩略图在 24 小时后必须继续保留");
  assert.ok(cosObjects.has(outputCoverKey), "成片封面在 24 小时后必须继续保留");
  assert.equal(cosObjects.size, 2);

  // 验证生命周期常量契约: 均为 7 天
  assert.equal(PREVIEW_RETENTION_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(COVER_RETENTION_MS, 7 * 24 * 60 * 60 * 1000);

  // 阶段 2: 7 天生命周期到期，清理缩略图与封面
  const preview7dRes = await cleanupExpiredAssetPreviews(mockAssetStore, mockStorage);
  const cover7dRes = await cleanupExpiredOutputCovers(mockOutputStore, mockStorage);

  assert.equal(preview7dRes, 1);
  assert.equal(cover7dRes, 1);
  assert.equal(assetStatus, "deleted");
  assert.equal(coverStorageKey, null);

  // 验证: 7 天到期后 COS 完全清空
  assert.equal(cosObjects.size, 0, "7 天后所有预览和封面从 COS 彻底销毁，不留任何死文件");
});
