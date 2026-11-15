import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../apps/api/migrations/0001_initial.sql", import.meta.url), "utf8");
const architecture = readFileSync(new URL("../docs/architecture/DATA-OWNERSHIP.md", import.meta.url), "utf8");

test("initial PostgreSQL migration creates the core account and media lifecycle tables", () => {
  for (const table of ["users", "auth_sessions", "conversations", "conversation_messages", "assets", "generation_jobs", "generation_job_assets", "generated_outputs"]) {
    assert.match(migration, new RegExp(`CREATE TABLE ${table}\\s*\\(`));
  }
});

test("user-owned media and job relationships enforce same-owner composite foreign keys", () => {
  assert.match(migration, /FOREIGN KEY \(conversation_id, user_id\) REFERENCES conversations\(id, user_id\)/);
  assert.match(migration, /FOREIGN KEY \(job_id, user_id\) REFERENCES generation_jobs\(id, user_id\)/);
  assert.match(migration, /FOREIGN KEY \(asset_id, user_id\) REFERENCES assets\(id, user_id\)/);
  assert.match(migration, /UNIQUE \(user_id, idempotency_key\)/);
});

test("session schema stores token hashes and outputs support explicit expiry/deletion", () => {
  assert.match(migration, /token_hash text NOT NULL UNIQUE/);
  assert.match(migration, /expires_at timestamptz/);
  assert.match(migration, /deleted_at timestamptz/);
  assert.match(architecture, /raw bearer\/session tokens must never be persisted/i);
});
