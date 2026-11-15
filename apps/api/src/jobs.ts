import { z } from "zod";
import type { CreationMode, AspectRatio, JobStatus } from "@jansee/contracts";
import type { FastifyInstance } from "fastify";
import type { AuthStore } from "./auth.js";
import type { AssetStore } from "./assets.js";
import { authenticatedUser } from "./assets.js";
import { assertJobTransition } from "@jansee/domain";
import type { BillingStore } from "./billing.js";
import { GENERATION_COST_CREDITS } from "./billing.js";

export const CreateJobRequestSchema = z.object({
  mode: z.enum(["image-film", "video-dub", "storyboard"]),
  prompt: z.string().trim().min(1).max(2_000),
  aspectRatio: z.enum(["9:16", "16:9", "1:1", "4:3"]).default("9:16"),
  assetIds: z.array(z.string().uuid()).min(1).max(9).refine((ids) => new Set(ids).size === ids.length, "素材不能重复"),
  directorPlan: z.record(z.string(), z.unknown()).optional(),
  idempotencyKey: z.string().uuid(),
}).strict().superRefine((val, ctx) => {
  if (val.mode === "video-dub" && val.assetIds.length !== 1) {
    ctx.addIssue({ code: "custom", path: ["assetIds"], message: "视频配音只接受一个视频素材" });
  }
  if (val.mode === "storyboard" && val.assetIds.length < 2) {
    ctx.addIssue({ code: "custom", path: ["assetIds"], message: "分镜成片至少需要两个视频素材" });
  }
});
export type CreateJobRequest = z.infer<typeof CreateJobRequestSchema>;

export interface GenerationJobRecord {
  id: string;
  userId: string;
  mode: CreationMode;
  status: JobStatus;
  prompt: string;
  aspectRatio: AspectRatio;
  idempotencyKey: string;
  requestPayload: Record<string, unknown>;
  directorPlan: Record<string, unknown> | null;
  progress: number;
  errorCode: string | null;
  errorMessage: string | null;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  assetIds: string[];
}

export interface JobStore {
  createJob(userId: string, input: CreateJobRequest): Promise<GenerationJobRecord>;
  findJobById(userId: string, jobId: string): Promise<GenerationJobRecord | null>;
  updateJobStatus?(userId: string, jobId: string, toStatus: JobStatus, progress?: number, error?: { code: string; message: string }): Promise<GenerationJobRecord | null>;
}

export interface JobRoutesOptions {
  authStore: AuthStore;
  assetStore: AssetStore;
  jobStore: JobStore;
  billingStore?: BillingStore | undefined;
  allowedOrigins: string[];
}

export function registerJobRoutes(app: FastifyInstance, options: JobRoutesOptions): void {
  app.post("/api/v1/jobs", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    if (typeof request.headers.origin === "string" && !options.allowedOrigins.includes(request.headers.origin)) {
      return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED" } });
    }
    const user = await authenticatedUser(request, options.authStore);
    if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED", message: "请先登录后再提交制作任务" } });

    const parsed = CreateJobRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_JOB_REQUEST", message: "生成任务参数不符合要求", requestId: request.id } });
    }

    if (options.assetStore.findUserAssets) {
      const owned = await options.assetStore.findUserAssets(user.id, parsed.data.assetIds);
      if (owned.length !== parsed.data.assetIds.length) {
        return reply.code(404).send({ error: { code: "ASSET_NOT_FOUND", message: "指定的部分素材不存在或不属于当前账号", requestId: request.id } });
      }
      const kinds = new Set(owned.map((a) => a.mediaType));
      if (kinds.size !== 1) {
        return reply.code(400).send({ error: { code: "INVALID_JOB_REQUEST", message: "一次创作只能使用同一类素材", requestId: request.id } });
      }
      if (parsed.data.mode === "image-film" && owned.some((a) => a.mediaType !== "image")) {
        return reply.code(400).send({ error: { code: "INVALID_JOB_REQUEST", message: "图片成片只接受图片素材", requestId: request.id } });
      }
      if (parsed.data.mode !== "image-film" && owned.some((a) => a.mediaType !== "video")) {
        return reply.code(400).send({ error: { code: "INVALID_JOB_REQUEST", message: "视频创作只接受视频素材", requestId: request.id } });
      }
    }

    // 计费检查：制作单条成片需扣除 200 积分（第一阶段：预冻结）
    if (options.billingStore) {
      const wallet = await options.billingStore.getWallet(user.id);
      if (wallet.availableCredits < GENERATION_COST_CREDITS) {
        return reply.code(402).send({
          error: {
            code: "INSUFFICIENT_CREDITS",
            message: `积分不足：当前可用 ${wallet.availableCredits} 积分，本次制作需要 ${GENERATION_COST_CREDITS} 积分`,
            availableCredits: wallet.availableCredits,
            requiredCredits: GENERATION_COST_CREDITS,
            requestId: request.id,
          },
        });
      }
    }

    const job = await options.jobStore.createJob(user.id, parsed.data);
    if (options.billingStore) {
      await options.billingStore.holdCredits(user.id, job.id, GENERATION_COST_CREDITS);
    }
    return reply.code(201).send({
      job: {
        id: job.id,
        mode: job.mode,
        status: job.status,
        prompt: job.prompt,
        aspectRatio: job.aspectRatio,
        progress: job.progress,
        directorPlan: job.directorPlan,
        createdAt: job.createdAt.toISOString(),
      },
    });
  });

  app.get("/api/v1/jobs/:id", async (request, reply) => {
    const user = await authenticatedUser(request, options.authStore);
    if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
    const { id } = request.params as { id: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return reply.code(400).send({ error: { code: "INVALID_JOB_ID", message: "任务 ID 格式无效" } });
    }
    const job = await options.jobStore.findJobById(user.id, id);
    if (!job) {
      return reply.code(404).send({ error: { code: "JOB_NOT_FOUND", message: "任务不存在或无权访问" } });
    }
    return reply.send({
      job: {
        id: job.id,
        mode: job.mode,
        status: job.status,
        prompt: job.prompt,
        aspectRatio: job.aspectRatio,
        progress: job.progress,
        directorPlan: job.directorPlan,
        errorCode: job.errorCode,
        errorMessage: job.errorMessage,
        queuedAt: job.queuedAt.toISOString(),
        startedAt: job.startedAt?.toISOString() ?? null,
        finishedAt: job.finishedAt?.toISOString() ?? null,
        createdAt: job.createdAt.toISOString(),
      },
    });
  });
}
