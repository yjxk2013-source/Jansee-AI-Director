import type { Pool } from "pg";
import type { AssetRecord, AssetStore } from "./assets.js";

export function createPgAssetStore(pool: Pool): AssetStore {
  return {
    async createAssets(userId, assets) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const a of assets) {
          await client.query(
            "INSERT INTO assets (id,user_id,original_name,media_type,mime_type,size_bytes,sha256,storage_key,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'uploaded')",
            [a.id, userId, a.originalName, a.mediaType, a.mimeType, a.sizeBytes, a.sha256, a.storageKey],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async findUserAssets(userId, assetIds) {
      if (assetIds.length === 0) return [];
      const result = await pool.query<{
        id: string;
        original_name: string;
        media_type: "image" | "video";
        mime_type: string;
        size_bytes: string | number;
        sha256: string;
        storage_key: string;
      }>(
        "SELECT id, original_name, media_type, mime_type, size_bytes, sha256, storage_key FROM assets WHERE user_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL",
        [userId, assetIds],
      );
      return result.rows.map((r) => ({
        id: r.id,
        originalName: r.original_name,
        mediaType: r.media_type,
        mimeType: r.mime_type,
        sizeBytes: Number(r.size_bytes),
        sha256: r.sha256,
        storageKey: r.storage_key,
      }));
    },
  };
}
