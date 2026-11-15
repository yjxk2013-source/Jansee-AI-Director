import { randomUUID } from "node:crypto";
import { CAPABILITIES } from "@jansee/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { DirectorPlanRequestSchema, type DirectorPlanner } from "./director.js";
import { registerAuthRoutes, type AuthStore } from "./auth.js";

export interface AppConfig {
  allowedOrigins: string[];
  logLevel: string;
  production: boolean;
  directorPlanner?: DirectorPlanner;
  database?: { isHealthy(): Promise<boolean>; close(): Promise<void> };
  authStore?: AuthStore;
  workerReady?: boolean;
}

export function buildApp(config: AppConfig): FastifyInstance {
  if (config.production && config.allowedOrigins.length === 0) {
    throw new Error("WEB_ORIGINS must be configured in production");
  }

  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "res.headers.set-cookie",
          "*.password",
          "*.accessToken",
          "*.refreshToken",
          "*.apiKey",
        ],
        censor: "[REDACTED]",
      },
    },
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 15_000,
    connectionTimeout: 10_000,
    keepAliveTimeout: 5_000,
    trustProxy: false,
    genReqId: () => randomUUID(),
  });

  app.register(helmet, {
    global: true,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    ...(!config.production ? { contentSecurityPolicy: false } : {}),
  });

  app.register(cors, {
    credentials: true,
    origin(origin, callback) {
      callback(null, !origin || config.allowedOrigins.includes(origin));
    },
  });

  app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    ban: 0,
  });

  app.get("/health/live", async () => ({
    status: "alive",
    service: "jansee-api",
    version: process.env.APP_VERSION ?? "4.0.0-alpha.1",
  }));

  app.get("/health/ready", async (_request, reply) => {
    const databaseReady = config.database ? await config.database.isHealthy() : false;
    const workerReady = config.workerReady === true;
    if (!databaseReady || !workerReady) reply.code(503);
    return {
      status: databaseReady && workerReady ? "ready" : "not-ready",
      checks: { database: databaseReady, worker: workerReady },
    };
  });

  app.addHook("onClose", async () => {
    await config.database?.close();
  });

  if (config.authStore) {
    registerAuthRoutes(app, { store: config.authStore, allowedOrigins: config.allowedOrigins, production: config.production });
  }

  app.get("/api/v1/capabilities", async () => ({
    capabilities: CAPABILITIES,
  }));

  app.post("/api/v1/director/plan", async (request, reply) => {
    if (!config.directorPlanner) {
      return reply.code(503).send({
        error: {
          code: "DIRECTOR_NOT_CONFIGURED",
          message: "AI 导演服务尚未配置，请稍后再试。",
          requestId: request.id,
        },
      });
    }

    const parsed = DirectorPlanRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "INVALID_DIRECTOR_REQUEST",
          message: "创作需求或素材信息不符合要求。",
          requestId: request.id,
        },
      });
    }

    try {
      const plan = await config.directorPlanner.createPlan(parsed.data);
      return reply.send({ plan });
    } catch (error) {
      request.log.error({ err: error }, "director planning failed");
      return reply.code(502).send({
        error: {
          code: "DIRECTOR_PROVIDER_ERROR",
          message: "导演方案暂时生成失败，请稍后重试。",
          requestId: request.id,
        },
      });
    }
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, "request failed");
    const normalized = error instanceof Error ? error : new Error("Unknown request error");
    const statusCandidate = (normalized as Error & { statusCode?: number }).statusCode;
    const statusCode = typeof statusCandidate === "number"
      && statusCandidate >= 400 && statusCandidate < 500
      ? statusCandidate
      : 500;

    reply.code(statusCode).send({
      error: {
        code: statusCode === 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR",
        message: statusCode === 500 ? "服务暂时不可用，请稍后重试。" : "请求无法处理，请检查输入后重试。",
        requestId: request.id,
      },
    });
  });

  return app;
}
