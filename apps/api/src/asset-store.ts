import type { Pool } from "pg";
import type { AssetRecord, AssetStore } from "./assets.js";
export function createPgAssetStore(pool: Pool): AssetStore {
 return { async createAssets(userId, assets) { const client=await pool.connect(); try { await client.query("BEGIN"); for(const a of assets) await client.query("INSERT INTO assets (id,user_id,original_name,media_type,mime_type,size_bytes,sha256,storage_key,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'uploaded')",[a.id,userId,a.originalName,a.mediaType,a.mimeType,a.sizeBytes,a.sha256,a.storageKey]); await client.query("COMMIT"); } catch(error){ await client.query("ROLLBACK").catch(()=>undefined); throw error; } finally { client.release(); } } };
}
