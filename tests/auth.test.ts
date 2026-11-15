import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerAuthRoutes, type AuthStore, type AuthUser } from "../apps/api/src/auth.js";

function makeStore(): AuthStore {
  const users = new Map<string, AuthUser & { passwordHash: string; status: string }>();
  const sessions = new Map<string, { user: AuthUser; expiresAt: Date; revoked: boolean }>();
  return {
    async createUser(input) {
      if (users.has(input.email)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      const user = { id: `user-${users.size + 1}`, email: input.email, displayName: input.displayName, createdAt: new Date() };
      users.set(input.email, { ...user, passwordHash: input.passwordHash, status: "active" });
      return user;
    },
    async findUserByEmail(email) { return users.get(email) ?? null; },
    async createSession(input) {
      const user = [...users.values()].find((candidate) => candidate.id === input.userId)!;
      sessions.set(input.tokenHash, { user, expiresAt: input.expiresAt, revoked: false });
    },
    async findSession(tokenHash) {
      const session = sessions.get(tokenHash);
      return session && !session.revoked ? { user: { id: session.user.id, email: session.user.email, displayName: session.user.displayName, createdAt: session.user.createdAt }, expiresAt: session.expiresAt } : null;
    },
    async revokeSession(tokenHash) { const session = sessions.get(tokenHash); if (session) session.revoked = true; },
  };
}

const origin = "https://jansee.example";

test("registration creates a user and an HttpOnly session cookie; me returns the authenticated user", async () => {
  const app = Fastify();
  registerAuthRoutes(app, { store: makeStore(), allowedOrigins: [origin], production: true });
  try {
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin }, payload: { email: "Creator@Example.com", password: "a-very-long-password-123", displayName: "Creator" } });
    assert.equal(response.statusCode, 201);
    assert.equal(response.json().user.email, "creator@example.com");
    assert.equal(response.json().user.passwordHash, undefined);
    const cookie = response.headers["set-cookie"] as string;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie: cookie.split(";")[0]! } });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().user.id, response.json().user.id);
  } finally { await app.close(); }
});

test("login rejects invalid credentials and logout revokes the session", async () => {
  const app = Fastify();
  registerAuthRoutes(app, { store: makeStore(), allowedOrigins: [origin], production: false });
  try {
    const register = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin }, payload: { email: "a@example.com", password: "another-long-password-456" } });
    const cookie = (register.headers["set-cookie"] as string).split(";")[0]!;
    const badLogin = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { origin }, payload: { email: "a@example.com", password: "wrong-password" } });
    assert.equal(badLogin.statusCode, 401);
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { origin }, payload: { email: "a@example.com", password: "another-long-password-456" } });
    assert.equal(login.statusCode, 200);
    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { origin, cookie } });
    assert.equal(logout.statusCode, 204);
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    assert.equal(me.statusCode, 401);
  } finally { await app.close(); }
});

test("auth endpoints reject untrusted origins and weak registration passwords", async () => {
  const app = Fastify();
  registerAuthRoutes(app, { store: makeStore(), allowedOrigins: [origin], production: false });
  try {
    const untrusted = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin: "https://evil.example" }, payload: { email: "a@example.com", password: "a-very-long-password" } });
    assert.equal(untrusted.statusCode, 403);
    const weak = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin }, payload: { email: "a@example.com", password: "short" } });
    assert.equal(weak.statusCode, 400);
    const noOrigin = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "a@example.com", password: "password" } });
    assert.equal(noOrigin.statusCode, 403);
  } finally { await app.close(); }
});
