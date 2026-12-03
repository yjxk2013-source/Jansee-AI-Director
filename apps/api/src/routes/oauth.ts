import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticatedSession, type AuthStore } from "../auth.js";

export interface OAuthRoutesOptions {
  authStore: AuthStore;
  /** 允许的 OAuth 回调地址前缀（逗号分隔环境变量或默认允许主流连接器回调） */
  allowedRedirectPrefixes?: string[];
  webBaseUrl?: string;
}

interface AuthCodeRecord {
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge?: string;
  expiresAt: number;
}

interface RefreshTokenRecord {
  userId: string;
  clientId: string;
  expiresAt: number;
}

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_SEC = 7 * 24 * 3600;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;

const AuthorizeQuerySchema = z.object({
  client_id: z.string().trim().min(1).max(120),
  redirect_uri: z.string().trim().url().max(500),
  response_type: z.literal("code"),
  state: z.string().trim().max(256).optional(),
  code_challenge: z.string().trim().max(128).optional(),
  confirm: z.string().optional(),
});

const TokenBodySchema = z.object({
  grant_type: z.enum(["authorization_code", "refresh_token"]),
  code: z.string().trim().optional(),
  redirect_uri: z.string().trim().optional(),
  client_id: z.string().trim().optional(),
  code_verifier: z.string().trim().optional(),
  refresh_token: z.string().trim().optional(),
});

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function isAllowedRedirectUri(uri: string, prefixes: string[]): boolean {
  if (prefixes.length === 0) return true;
  return prefixes.some((prefix) => uri.startsWith(prefix));
}

export function registerOAuthRoutes(app: FastifyInstance, options: OAuthRoutesOptions): void {
  const authCodes = new Map<string, AuthCodeRecord>();
  const refreshTokens = new Map<string, RefreshTokenRecord>();
  const webBaseUrl = (options.webBaseUrl ?? process.env.WEB_BASE_URL ?? "https://jansee.cn").replace(/\/$/, "");
  const allowedPrefixes = options.allowedRedirectPrefixes ?? (
    process.env.OAUTH_ALLOWED_REDIRECT_PREFIXES
      ? process.env.OAUTH_ALLOWED_REDIRECT_PREFIXES.split(",").map((s) => s.trim()).filter(Boolean)
      : []
  );

  // GET /oauth/authorize：连接器跳转授权入口
  app.get("/oauth/authorize", async (request, reply) => {
    const parsed = AuthorizeQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_request", error_description: "缺少或无效的 OAuth 授权参数" });
    }
    const { client_id, redirect_uri, state, code_challenge } = parsed.data;
    if (!isAllowedRedirectUri(redirect_uri, allowedPrefixes)) {
      return reply.code(400).send({ error: "invalid_redirect_uri", error_description: "回调地址不在允许列表中" });
    }

    const session = await authenticatedSession(request, options.authStore);
    if (!session) {
      // 未登录时引导用户前往简兮官网完成登录，登录后自动跳回继续授权
      const nextUrl = encodeURIComponent(request.url);
      return reply.redirect(`${webBaseUrl}/?next=${nextUrl}`);
    }

    const code = randomBytes(24).toString("base64url");
    authCodes.set(code, {
      userId: session.user.id,
      clientId: client_id,
      redirectUri: redirect_uri,
      ...(code_challenge ? { codeChallenge: code_challenge } : {}),
      expiresAt: Date.now() + AUTH_CODE_TTL_MS,
    });

    const callback = new URL(redirect_uri);
    callback.searchParams.set("code", code);
    if (state) callback.searchParams.set("state", state);
    return reply.redirect(callback.toString());
  });

  // POST /oauth/token：换取或刷新 Bearer Access Token
  app.post("/oauth/token", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    const parsed = TokenBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_request", error_description: "Token 请求参数无效" });
    }
    const body = parsed.data;

    let userId: string | null = null;
    let clientId = body.client_id ?? "mcp-connector";

    if (body.grant_type === "authorization_code") {
      if (!body.code) return reply.code(400).send({ error: "invalid_request", error_description: "缺少 code" });
      const record = authCodes.get(body.code);
      authCodes.delete(body.code);
      if (!record || record.expiresAt <= Date.now()) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "授权码无效或已过期" });
      }
      if (body.redirect_uri && body.redirect_uri !== record.redirectUri) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "redirect_uri 不匹配" });
      }
      if (record.codeChallenge) {
        const expected = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
        if (expected !== record.codeChallenge) {
          return reply.code(400).send({ error: "invalid_grant", error_description: "PKCE 校验失败" });
        }
      }
      userId = record.userId;
      clientId = record.clientId;
    } else {
      if (!body.refresh_token) return reply.code(400).send({ error: "invalid_request", error_description: "缺少 refresh_token" });
      const rt = refreshTokens.get(body.refresh_token);
      refreshTokens.delete(body.refresh_token);
      if (!rt || rt.expiresAt <= Date.now()) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "refresh_token 无效或已过期" });
      }
      userId = rt.userId;
      clientId = rt.clientId;
    }

    const accessToken = randomBytes(32).toString("base64url");
    const newRefreshToken = randomBytes(32).toString("base64url");
    await options.authStore.createSession({
      userId,
      tokenHash: hashToken(accessToken),
      userAgent: `oauth:${clientId}`,
      ipHash: createHash("sha256").update(request.ip).digest("hex"),
      expiresAt: new Date(Date.now() + ACCESS_TOKEN_TTL_SEC * 1000),
    });
    refreshTokens.set(newRefreshToken, {
      userId,
      clientId,
      expiresAt: Date.now() + REFRESH_TOKEN_TTL_MS,
    });

    return reply.header("cache-control", "no-store").send({
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SEC,
      refresh_token: newRefreshToken,
    });
  });
}
