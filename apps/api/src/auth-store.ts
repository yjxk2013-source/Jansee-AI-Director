import type { Pool } from "pg";
import type { AuthStore, AuthUser } from "./auth.js";

interface UserRow { id: string; email: string; display_name: string | null; created_at: Date; password_hash?: string; status?: string }
function mapUser(row: UserRow): AuthUser { return { id: row.id, email: row.email, displayName: row.display_name, createdAt: row.created_at }; }

export function createPgAuthStore(pool: Pool): AuthStore {
  return {
    async createUser(input) {
      const result = await pool.query<UserRow>(
        "INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id, email, display_name, created_at",
        [input.email, input.passwordHash, input.displayName],
      );
      return mapUser(result.rows[0]!);
    },
    async findUserByEmail(email) {
      const result = await pool.query<UserRow>(
        "SELECT id, email, display_name, created_at, password_hash, status FROM users WHERE lower(email) = $1 AND deleted_at IS NULL LIMIT 1",
        [email],
      );
      const row = result.rows[0];
      return row?.password_hash ? { ...mapUser(row), passwordHash: row.password_hash, status: row.status ?? "active" } : null;
    },
    async createSession(input) {
      await pool.query(
        "INSERT INTO auth_sessions (user_id, token_hash, user_agent, ip_hash, expires_at) VALUES ($1, $2, $3, $4, $5)",
        [input.userId, input.tokenHash, input.userAgent, input.ipHash, input.expiresAt],
      );
    },
    async findSession(tokenHash) {
      const result = await pool.query<UserRow & { expires_at: Date }>(
        "SELECT u.id, u.email, u.display_name, u.created_at, s.expires_at FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL LIMIT 1",
        [tokenHash],
      );
      const row = result.rows[0];
      return row ? { user: mapUser(row), expiresAt: row.expires_at } : null;
    },
    async revokeSession(tokenHash) {
      await pool.query("UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [tokenHash]);
    },
  };
}
