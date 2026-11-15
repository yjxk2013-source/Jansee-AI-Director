import type { Pool } from "pg";
import type { LocalObjectStorage } from "./storage-local.js";
import type { MediaRenderer } from "./renderer.js";
import type { JobStore, GenerationJobRecord } from "./jobs.js";
import type { AssetStore, AssetRecord } from "./assets.js";
import type { OutputStore } from "./outputs.js";
import type { BillingStore } from "./billing.js";

export interface WorkerContext {
  pool?: Pool;
  storage: LocalObjectStorage;
  renderer: MediaRenderer;
  jobStore: JobStore;
  assetStore: AssetStore;
  outputStore: OutputStore;
  billingStore?: BillingStore | undefined;
}

export async function processJob(
  job: GenerationJobRecord,
  context: WorkerContext,
): Promise<boolean> {
  const { jobStore, assetStore, storage, renderer, outputStore } = context;

  try {
    // 1. inspecting (20%)
    await jobStore.updateJobStatus?.(job.userId, job.id, "inspecting", 20);

    let assets: AssetRecord[] = [];
    if (assetStore.findUserAssets) {
      assets = await assetStore.findUserAssets(job.userId, job.assetIds);
    }
    if (assets.length === 0) {
      throw new Error("No valid assets found for this job");
    }

    // 2. planning (40%)
    await jobStore.updateJobStatus?.(job.userId, job.id, "planning", 40);

    // 3. rendering (70%)
    await jobStore.updateJobStatus?.(job.userId, job.id, "rendering", 70);
    const renderResult = await renderer.render(job, assets);

    // 4. quality-check (90%)
    await jobStore.updateJobStatus?.(job.userId, job.id, "quality-check", 90);
    if (!renderResult.sizeBytes || renderResult.sizeBytes <= 0) {
      throw new Error("Rendered video file is empty");
    }

    // 5. completed (100%)
    await outputStore.createOutput({
      jobId: job.id,
      userId: job.userId,
      storageKey: renderResult.storageKey,
      mimeType: renderResult.mimeType,
      sizeBytes: renderResult.sizeBytes,
      durationMs: renderResult.durationMs,
      width: renderResult.width,
      height: renderResult.height,
    });

    await jobStore.updateJobStatus?.(job.userId, job.id, "completed", 100);
    // 渲染成功，确认扣除 200 积分
    await context.billingStore?.settleCredits(job.userId, job.id);
    return true;
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await jobStore.updateJobStatus?.(job.userId, job.id, "failed", undefined, {
      code: "RENDER_FAILED",
      message: error.message.slice(0, 500),
    });
    // 渲染失败，自动秒级解冻返还预留的 200 积分
    await context.billingStore?.refundCredits(job.userId, job.id);
    return false;
  }
}

export async function processNextQueuedJob(context: WorkerContext): Promise<boolean> {
  if (!context.pool) return false;

  const client = await context.pool.connect();
  let candidateJobId: string | null = null;
  let candidateUserId: string | null = null;

  try {
    const res = await client.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM generation_jobs WHERE status = 'queued' ORDER BY queued_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED",
    );
    if (!res.rows[0]) return false;
    candidateJobId = res.rows[0].id;
    candidateUserId = res.rows[0].user_id;
  } finally {
    client.release();
  }

  if (!candidateJobId || !candidateUserId) return false;

  const job = await context.jobStore.findJobById(candidateUserId, candidateJobId);
  if (!job || job.status !== "queued") return false;

  return await processJob(job, context);
}

export function startJobWorkerLoop(context: WorkerContext, pollIntervalMs = 2_000): { stop(): void } {
  let running = true;
  let timer: NodeJS.Timeout | undefined;

  async function tick() {
    if (!running) return;
    try {
      await processNextQueuedJob(context);
    } catch {
      // Worker cycle errors are logged/handled without crashing the loop
    } finally {
      if (running) {
        timer = setTimeout(tick, pollIntervalMs);
        timer.unref?.();
      }
    }
  }

  timer = setTimeout(tick, 100);
  timer.unref?.();

  return {
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
    },
  };
}

