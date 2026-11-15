import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
// @ts-ignore
import { sendVerifyCode, checkVerifyCode } from "@jansee/sms-kit";

function scrypt(password: string, salt: Buffer, length: number, options: { N: number; r: number; p: number; maxmem: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCallback(password, salt, length, options, (error, derived) => error ? reject(error) : resolve(derived as Buffer)));
}
const SESSION_COOKIE = "jansee_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const RegisterSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(1).max(80).optional(),
}).strict();
const LoginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(128) }).strict();

const SmsSendSchema = z.object({
  phone: z.string().trim(),
}).strict();

const SmsLoginSchema = z.object({
  phone: z.string().trim(),
  code: z.string().trim(),
}).strict();

export interface AuthUser {
  id: string;
  email?: string;
  phone?: string;
  displayName: string | null;
  createdAt: Date;
}
export interface AuthStore {
  createUser(input: { email?: string; phone?: string; passwordHash?: string; displayName: string | null }): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<(AuthUser & { passwordHash?: string; status: string }) | null>;
  findUserByPhone?(phone: string): Promise<(AuthUser & { status: string }) | null>;
  createSession(input: { userId: string; tokenHash: string; userAgent: string | null; ipHash: string; expiresAt: Date }): Promise<void>;
  findSession(tokenHash: string): Promise<{ user: AuthUser; expiresAt: Date } | null>;
  revokeSession(tokenHash: string): Promise<void>;
}
export interface AuthOptions {
  store: AuthStore;
  allowedOrigins: string[];
  production: boolean;
  now?: () => Date;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
function parseCookie(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0 || part.slice(0, index).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(index + 1).trim();
    return /^[A-Za-z0-9_-]{40,100}$/.test(value) ? value : null;
  }
  return null;
}
function setSessionCookie(token: string, production: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${production ? "; Secure" : ""}`;
}
function clearSessionCookie(production: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${production ? "; Secure" : ""}`;
}
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }) as Buffer;
  return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}
async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, n, r, p, saltHex, hashHex] = encoded.split("$");
  if (algorithm !== "scrypt" || n !== "16384" || r !== "8" || p !== "1" || !/^[a-f0-9]{32}$/.test(saltHex ?? "") || !/^[a-f0-9]{128}$/.test(hashHex ?? "")) return false;
  const actual = await scrypt(password, Buffer.from(saltHex!, "hex"), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }) as Buffer;
  return timingSafeEqual(actual, Buffer.from(hashHex!, "hex"));
}
function originAllowed(request: FastifyRequest, origins: string[]): boolean {
  const origin = request.headers.origin;
  return typeof origin === "string" && origins.includes(origin);
}

export function registerAuthRoutes(app: FastifyInstance, options: AuthOptions): void {
  const now = options.now ?? (() => new Date());
  app.post("/api/v1/auth/register", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!originAllowed(request, options.allowedOrigins)) return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    const parsed = RegisterSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_REGISTRATION", message: "请检查邮箱和密码格式；密码至少 12 位。" } });
    const email = parsed.data.email.toLowerCase();
    try {
      const passwordHash = await hashPassword(parsed.data.password);
      const user = await options.store.createUser({ email, passwordHash, displayName: parsed.data.displayName ?? null });
      const token = randomBytes(32).toString("base64url");
      await options.store.createSession({ userId: user.id, tokenHash: hashToken(token), userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null, ipHash: createHash("sha256").update(request.ip).digest("hex"), expiresAt: new Date(now().getTime() + SESSION_TTL_SECONDS * 1000) });
      reply.header("set-cookie", setSessionCookie(token, options.production));
      return reply.code(201).send({ user });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return reply.code(409).send({ error: { code: "EMAIL_ALREADY_REGISTERED", message: "该邮箱已注册。" } });
      throw error;
    }
  });

  app.post("/api/v1/auth/login", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!originAllowed(request, options.allowedOrigins)) return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    const parsed = LoginSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_LOGIN" } });
    const record = await options.store.findUserByEmail(parsed.data.email.toLowerCase());
    const valid = record && record.status === "active" && record.passwordHash ? await verifyPassword(parsed.data.password, record.passwordHash) : false;
    if (!valid || !record) return reply.code(401).send({ error: { code: "INVALID_CREDENTIALS", message: "邮箱或密码不正确。" } });
    const token = randomBytes(32).toString("base64url");
    await options.store.createSession({ userId: record.id, tokenHash: hashToken(token), userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null, ipHash: createHash("sha256").update(request.ip).digest("hex"), expiresAt: new Date(now().getTime() + SESSION_TTL_SECONDS * 1000) });
    reply.header("set-cookie", setSessionCookie(token, options.production));
    return reply.send({ user: { id: record.id, email: record.email, displayName: record.displayName, createdAt: record.createdAt } });
  });

  app.post("/api/v1/auth/sms/send", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!originAllowed(request, options.allowedOrigins)) return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    const parsed = SmsSendSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_PARAM", message: "请输入有效的手机号" } });
    const cleanPhone = parsed.data.phone.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(cleanPhone)) return reply.code(400).send({ error: { code: "INVALID_PHONE", message: "手机号格式不正确，请输入 11 位大陆手机号" } });

    const result = await sendVerifyCode(cleanPhone);
    if (!result.ok) {
      return reply.code(400).send({ error: { code: "SMS_SEND_FAILED", message: result.message || "短信发送失败，请稍后重试" } });
    }
    return reply.send({ ok: true, message: "验证码已发送" });
  });

  app.post("/api/v1/auth/sms/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!originAllowed(request, options.allowedOrigins)) return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    const parsed = SmsLoginSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_PARAM", message: "请输入手机号和验证码" } });
    const cleanPhone = parsed.data.phone.replace(/\D/g, "");
    const cleanCode = parsed.data.code.replace(/\D/g, "");

    const check = await checkVerifyCode(cleanPhone, cleanCode);
    if (!check.ok || !check.passed) {
      return reply.code(401).send({ error: { code: "INVALID_CODE", message: check.message || "验证码不正确或已失效" } });
    }

    // 查找用户，不存在则免密自动注册
    let user: AuthUser | null = null;
    if (options.store.findUserByPhone) {
      const existing = await options.store.findUserByPhone(cleanPhone);
      if (existing) {
        if (existing.status !== "active") return reply.code(403).send({ error: { code: "USER_SUSPENDED", message: "账号已被冻结" } });
        user = existing;
      }
    }
    if (!user) {
      const defaultName = `用户_${cleanPhone.slice(-4)}`;
      user = await options.store.createUser({
        phone: cleanPhone,
        displayName: defaultName,
      });
    }

    const token = randomBytes(32).toString("base64url");
    await options.store.createSession({
      userId: user.id,
      tokenHash: hashToken(token),
      userAgent: request.headers["user-agent"]?.slice(0, 500) ?? null,
      ipHash: createHash("sha256").update(request.ip).digest("hex"),
      expiresAt: new Date(now().getTime() + SESSION_TTL_SECONDS * 1000),
    });
    reply.header("set-cookie", setSessionCookie(token, options.production));
    return reply.send({ ok: true, user });
  });

  app.get("/api/v1/auth/me", async (request, reply) => {
    const token = parseCookie(request);
    if (!token) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
    const session = await options.store.findSession(hashToken(token));
    if (!session || session.expiresAt <= now()) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
    return reply.send({ user: session.user });
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    if (!originAllowed(request, options.allowedOrigins)) return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    const token = parseCookie(request);
    if (token) await options.store.revokeSession(hashToken(token));
    reply.header("set-cookie", clearSessionCookie(options.production));
    return reply.code(204).send();
  });
}


