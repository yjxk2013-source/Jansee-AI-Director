import { randomUUID } from "node:crypto";
import { CAPABILITIES } from "@jansee/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { DirectorPlanRequestSchema, type DirectorPlanner } from "./director.js";
import { registerAuthRoutes, type AuthStore } from "./auth.js";
import { registerAssetRoutes, authenticatedUser, type AssetStore } from "./assets.js";
import { registerJobRoutes, type JobStore } from "./jobs.js";
import { registerOutputRoutes, type OutputStore } from "./outputs.js";
import type { LocalObjectStorage } from "./storage-local.js";
import type { BillingStore } from "./billing.js";
import { GENERATION_COST_CREDITS, MEMBER_PLANS, BOOST_PACKS, ALL_PRICING_PLANS } from "./billing.js";

export interface AppConfig {
  allowedOrigins: string[];
  logLevel: string;
  production: boolean;
  directorPlanner?: DirectorPlanner;
  database?: { isHealthy(): Promise<boolean>; close(): Promise<void> };
  authStore?: AuthStore;
  assetStore?: AssetStore;
  jobStore?: JobStore;
  outputStore?: OutputStore;
  billingStore?: BillingStore;
  mediaStorage?: LocalObjectStorage;
  workerReady?: boolean;
}

export function buildApp(config: AppConfig): FastifyInstance {
  if (config.production && config.allowedOrigins.length === 0) throw new Error("WEB_ORIGINS must be configured in production");
  const app = Fastify({
    logger: { level: config.logLevel, redact: { paths: ["req.headers.authorization","req.headers.cookie","res.headers.set-cookie","*.password","*.accessToken","*.refreshToken","*.apiKey"], censor: "[REDACTED]" } },
    bodyLimit: 2 * 1024 * 1024, requestTimeout: 300_000, connectionTimeout: 10_000,
    keepAliveTimeout: 5_000, trustProxy: false, genReqId: () => randomUUID(),
  });
  app.register(helmet,{global:true,crossOriginEmbedderPolicy:false,referrerPolicy:{policy:"strict-origin-when-cross-origin"},...(!config.production?{contentSecurityPolicy:false}:{})});
  app.register(cors,{credentials:true,origin(origin,callback){callback(null,!origin||config.allowedOrigins.includes(origin));}});
  app.register(rateLimit,{global:true,max:120,timeWindow:"1 minute",ban:0});
  app.get("/health/live",async()=>({status:"alive",service:"jansee-api",version:process.env.APP_VERSION??"4.0.0-alpha.1"}));
  app.get("/health/ready",async(_request,reply)=>{
    const databaseReady=config.database?await config.database.isHealthy():false;
    const workerReady=config.workerReady===true;
    if(!databaseReady||!workerReady) reply.code(503);
    return {status:databaseReady&&workerReady?"ready":"not-ready",checks:{database:databaseReady,worker:workerReady}};
  });
  app.addHook("onClose",async()=>{await config.database?.close();});
  if(config.authStore) registerAuthRoutes(app,{store:config.authStore,allowedOrigins:config.allowedOrigins,production:config.production});
  if(config.authStore&&config.assetStore&&config.mediaStorage) {
    registerAssetRoutes(app,{authStore:config.authStore,assetStore:config.assetStore,storage:config.mediaStorage,allowedOrigins:config.allowedOrigins});
  }
  if (config.authStore && config.assetStore && config.jobStore) {
    registerJobRoutes(app, {
      authStore: config.authStore,
      assetStore: config.assetStore,
      jobStore: config.jobStore,
      billingStore: config.billingStore,
      allowedOrigins: config.allowedOrigins,
    });
  }
  if (config.authStore && config.billingStore) {
    app.get("/api/v1/billing/wallet", async (request, reply) => {
      const user = await authenticatedUser(request, config.authStore!);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录" } });
      const wallet = await config.billingStore!.getWallet(user.id);
      return reply.send({
        wallet,
        costPerGeneration: GENERATION_COST_CREDITS,
      });
    });

    app.get("/api/v1/billing/packages", async () => ({
      members: MEMBER_PLANS,
      boostPacks: BOOST_PACKS,
      packages: ALL_PRICING_PLANS,
    }));
    app.get("/api/v1/pricing", async () => ({
      members: MEMBER_PLANS,
      boostPacks: BOOST_PACKS,
    }));

    app.post("/api/v1/billing/orders", async (request, reply) => {
      const user = await authenticatedUser(request, config.authStore!);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录" } });
      const { packageId } = (request.body as { packageId?: string }) || {};
      if (!packageId) return reply.code(400).send({ error: { code: "INVALID_PARAM", message: "缺少 packageId" } });
      try {
        const order = await config.billingStore!.createOrder(user.id, packageId);
        return reply.code(201).send({ order });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return reply.code(400).send({ error: { code: "ORDER_FAILED", message } });
      }
    });

    app.post("/api/v1/billing/orders/:id/simulate", async (request, reply) => {
      const user = await authenticatedUser(request, config.authStore!);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录" } });
      const { id } = request.params as { id: string };
      try {
        const order = await config.billingStore!.fulfillOrder(id);
        const wallet = await config.billingStore!.getWallet(user.id);
        return reply.send({ ok: true, order, wallet });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return reply.code(400).send({ error: { code: "FULFILL_FAILED", message } });
      }
    });

    app.post("/api/v1/billing/redeem", async (request, reply) => {
      const user = await authenticatedUser(request, config.authStore!);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录" } });
      const { code } = (request.body as { code?: string }) || {};
      if (!code) return reply.code(400).send({ error: { code: "INVALID_PARAM", message: "请输入兑换码" } });
      try {
        const result = await config.billingStore!.redeemVoucher(user.id, code);
        return reply.send({ ok: true, credits: result.credits, wallet: result.wallet });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return reply.code(400).send({ error: { code: "REDEEM_FAILED", message } });
      }
    });
  }
  if (config.authStore && config.outputStore && config.mediaStorage) {
    registerOutputRoutes(app, {
      authStore: config.authStore,
      outputStore: config.outputStore,
      storage: config.mediaStorage,
      allowedOrigins: config.allowedOrigins,
    });
  }
  app.get("/api/v1/capabilities",async()=>({capabilities:CAPABILITIES}));
  app.post("/api/v1/director/plan", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (!config.directorPlanner) return reply.code(503).send({ error: { code: "DIRECTOR_NOT_CONFIGURED", message: "AI 导演服务尚未配置，请稍后再试", requestId: request.id } });
    let user = null;
    if (config.authStore) {
      user = await authenticatedUser(request, config.authStore);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录后再进行创作规划", requestId: request.id } });
    }
    const parsed = DirectorPlanRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_DIRECTOR_REQUEST", message: "创作需求或素材信息不符合要求", requestId: request.id } });

    let resolvedAssets = parsed.data.assets ?? [];
    if (parsed.data.assetIds && parsed.data.assetIds.length > 0) {
      if (!config.assetStore?.findUserAssets || !user) {
        return reply.code(400).send({ error: { code: "ASSET_STORE_UNAVAILABLE", message: "资产服务不可用", requestId: request.id } });
      }
      const ownedAssets = await config.assetStore.findUserAssets(user.id, parsed.data.assetIds);
      if (ownedAssets.length !== parsed.data.assetIds.length) {
        return reply.code(404).send({ error: { code: "ASSET_NOT_FOUND", message: "部分素材不存在或不属于当前账号", requestId: request.id } });
      }
      const kinds = new Set(ownedAssets.map((a) => a.mediaType));
      if (kinds.size !== 1) {
        return reply.code(400).send({ error: { code: "INVALID_DIRECTOR_REQUEST", message: "一次创作只能使用同一类素材", requestId: request.id } });
      }
      if (parsed.data.mode === "image-film" && ownedAssets.some((a) => a.mediaType !== "image")) {
        return reply.code(400).send({ error: { code: "INVALID_DIRECTOR_REQUEST", message: "图片成片只接受图片素材", requestId: request.id } });
      }
      if (parsed.data.mode !== "image-film" && ownedAssets.some((a) => a.mediaType !== "video")) {
        return reply.code(400).send({ error: { code: "INVALID_DIRECTOR_REQUEST", message: "视频创作只接受视频素材", requestId: request.id } });
      }
      const assetMap = new Map(ownedAssets.map((a) => [a.id, a]));
      resolvedAssets = parsed.data.assetIds.map((id) => {
        const item = assetMap.get(id)!;
        return { name: item.originalName, kind: item.mediaType, size: item.sizeBytes };
      });
    }

    if (resolvedAssets.length === 0) {
      return reply.code(400).send({ error: { code: "INVALID_DIRECTOR_REQUEST", message: "未提供有效的素材信息", requestId: request.id } });
    }

    try {
      const plan = await config.directorPlanner.createPlan({
        mode: parsed.data.mode,
        prompt: parsed.data.prompt,
        aspectRatio: parsed.data.aspectRatio,
        assets: resolvedAssets,
      });
      return reply.send({ plan });
    } catch (error) {
      request.log.error({ err: error }, "director planning failed");
      return reply.code(502).send({ error: { code: "DIRECTOR_PROVIDER_ERROR", message: "导演方案暂时生成失败，请稍后重试", requestId: request.id } });
    }
  });
  app.setErrorHandler((error,request,reply)=>{
    request.log.error({err:error},"request failed");
    const normalized=error instanceof Error?error:new Error("Unknown request error");
    const candidate=(normalized as Error&{statusCode?:number}).statusCode;
    const status=typeof candidate==="number"&&candidate>=400&&candidate<500?candidate:500;
    reply.code(status).send({error:{code:status===500?"INTERNAL_ERROR":"REQUEST_ERROR",message:status===500?"服务暂时不可用，请稍后重试":"请求无法处理，请检查输入后重试",requestId:request.id}});
  });
  return app;
}
