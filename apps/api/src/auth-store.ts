import type { Pool } from "pg";
import type { AuthStore, AuthUser } from "./auth.js";

interface UserRow { id: string; email?: string | null; phone?: string | null; display_name: string | null; created_at: Date; password_hash?: string; status?: string }
function mapUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    ...(row.email ? { email: row.email } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    displayName: row.display_name,
    createdAt: row.created_at,
  };
}

export function createPgAuthStore(pool: Pool): AuthStore {
  return {
    async createUser(input) {
      const email = input.email ?? null;
      const phone = input.phone ?? null;
      const passwordHash = input.passwordHash ?? null;
      const result = await pool.query<UserRow>(
        "INSERT INTO users (email, phone, password_hash, display_name) VALUES ($1, $2, $3, $4) RETURNING id, email, phone, display_name, created_at",
        [email, phone, passwordHash, input.displayName],
      );
      return mapUser(result.rows[0]!);
    },
    async findUserByEmail(email) {
      const result = await pool.query<UserRow>(
        "SELECT id, email, phone, display_name, created_at, password_hash, status FROM users WHERE lower(email) = $1 AND deleted_at IS NULL LIMIT 1",
        [email],
      );
      const row = result.rows[0];
      return row?.password_hash ? { ...mapUser(row), passwordHash: row.password_hash, status: row.status ?? "active" } : null;
    },
    async findUserByPhone(phone) {
      const result = await pool.query<UserRow>(
        "SELECT id, email, phone, display_name, created_at, password_hash, status FROM users WHERE phone = $1 AND deleted_at IS NULL LIMIT 1",
        [phone],
      );
      const row = result.rows[0];
      return row ? { ...mapUser(row), status: row.status ?? "active" } : null;
    },
    async createSession(input) {
      await pool.query(
        "INSERT INTO auth_sessions (user_id, token_hash, user_agent, ip_hash, expires_at) VALUES ($1, $2, $3, $4, $5)",
        [input.userId, input.tokenHash, input.userAgent, input.ipHash, input.expiresAt],
      );
    },
    async findSession(tokenHash) {
      const result = await pool.query<UserRow & { expires_at: Date }>(
        "SELECT u.id, u.email, u.phone, u.display_name, u.created_at, s.expires_at FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL LIMIT 1",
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
