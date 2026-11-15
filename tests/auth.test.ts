import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerAuthRoutes, type AuthStore, type AuthUser } from "../apps/api/src/auth.js";

function makeStore(): AuthStore {
  const users = new Map<string, AuthUser & { passwordHash?: string; status: string }>();
  const phoneUsers = new Map<string, AuthUser & { status: string }>();
  const sessions = new Map<string, { user: AuthUser; expiresAt: Date; revoked: boolean }>();
  return {
    async createUser(input) {
      if (input.email && users.has(input.email)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      const user: AuthUser = {
        id: `user-${users.size + phoneUsers.size + 1}`,
        ...(input.email ? { email: input.email } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        displayName: input.displayName,
        createdAt: new Date(),
      };
      if (input.email) users.set(input.email, { ...user, passwordHash: input.passwordHash, status: "active" });
      if (input.phone) phoneUsers.set(input.phone, { ...user, status: "active" });
      return user;
    },
    async findUserByEmail(email) { return users.get(email) ?? null; },
    async findUserByPhone(phone) { return phoneUsers.get(phone) ?? null; },
    async createSession(input) {
      const all = [...users.values(), ...phoneUsers.values()];
      const user = all.find((candidate) => candidate.id === input.userId)!;
      sessions.set(input.tokenHash, { user, expiresAt: input.expiresAt, revoked: false });
    },
    async findSession(tokenHash) {
      const session = sessions.get(tokenHash);
      return session && !session.revoked ? { user: { id: session.user.id, email: session.user.email, phone: session.user.phone, displayName: session.user.displayName, createdAt: session.user.createdAt }, expiresAt: session.expiresAt } : null;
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

test("sms auth: sends verify code, rejects invalid phone, logins with code, and creates session", async () => {
  const app = Fastify();
  registerAuthRoutes(app, { store: makeStore(), allowedOrigins: [origin], production: false });
  try {
    // 1. 错误格式手机号拒绝
    const badPhone = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sms/send",
      headers: { origin },
      payload: { phone: "12345" },
    });
    assert.equal(badPhone.statusCode, 400);

    // 2. 正常手机号下发验证码
    const testPhone = "13800138000";
    const sendRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sms/send",
      headers: { origin },
      payload: { phone: testPhone },
    });
    assert.equal(sendRes.statusCode, 200);
    assert.equal(sendRes.json().ok, true);

    // 3. 错误验证码登录拒绝
    const wrongLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sms/login",
      headers: { origin },
      payload: { phone: testPhone, code: "999999" },
    });
    assert.equal(wrongLogin.statusCode, 401);

    // 4. 正确验证码登录（123456）并免密自动注册用户
    const goodLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/sms/login",
      headers: { origin },
      payload: { phone: testPhone, code: "123456" },
    });
    assert.equal(goodLogin.statusCode, 200);
    const user = goodLogin.json().user;
    assert.ok(user.id);
    assert.equal(user.phone, testPhone);
    assert.equal(user.displayName, "用户_8000");

    // 5. 校验 HttpOnly Session Cookie 并访问 /me
    const cookie = (goodLogin.headers["set-cookie"] as string).split(";")[0]!;
    const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } });
    assert.equal(me.statusCode, 200);
    assert.equal(me.json().user.id, user.id);
    assert.equal(me.json().user.phone, testPhone);
  } finally { await app.close(); }
});
