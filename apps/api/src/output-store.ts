import type { Pool } from "pg";
import type { OutputRecord, OutputStore, NewOutput } from "./outputs.js";

interface OutputRow {
  id: string;
  job_id: string;
  user_id: string;
  storage_key: string;
  mime_type: string;
  size_bytes: string | number;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  status: string;
  created_at: Date;
  expires_at: Date | null;
}

function mapOutput(row: OutputRow): OutputRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    userId: row.user_id,
    storageKey: row.storage_key,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    durationMs: row.duration_ms ? Number(row.duration_ms) : null,
    width: row.width ? Number(row.width) : null,
    height: row.height ? Number(row.height) : null,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export function createPgOutputStore(pool: Pool): OutputStore {
  return {
    async createOutput(output: NewOutput) {
      const expiresAt = output.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000);
      const result = await pool.query<OutputRow>(
        `INSERT INTO generated_outputs
          (job_id, user_id, storage_key, mime_type, size_bytes, duration_ms, width, height, status, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ready', $9)
         RETURNING *`,
        [
          output.jobId,
          output.userId,
          output.storageKey,
          output.mimeType ?? "video/mp4",
          output.sizeBytes,
          output.durationMs ?? null,
          output.width ?? null,
          output.height ?? null,
          expiresAt,
        ],
      );
      return mapOutput(result.rows[0]!);
    },

    async listUserOutputs(userId: string) {
      const result = await pool.query<OutputRow>(
        "SELECT * FROM generated_outputs WHERE user_id = $1 AND status = 'ready' AND deleted_at IS NULL ORDER BY created_at DESC",
        [userId],
      );
      return result.rows.map(mapOutput);
    },

    async findOutputById(userId: string, outputId: string) {
      const result = await pool.query<OutputRow>(
        "SELECT * FROM generated_outputs WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1",
        [userId, outputId],
      );
      const row = result.rows[0];
      return row ? mapOutput(row) : null;
    },
  };
}

