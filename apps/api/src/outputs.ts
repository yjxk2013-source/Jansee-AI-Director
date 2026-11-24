import { createReadStream, existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthStore } from "./auth.js";
import { authenticatedUser } from "./assets.js";
import { withStorageFilePath, type ObjectStorage } from "./storage-local.js";
// @ts-expect-error intro-kit exposes composePureCover
import { composePureCover } from "@jansee/intro-kit";

const requireMod = createRequire(import.meta.url);
const bundledFfmpegPath: string | null = (() => {
  try {
    return requireMod("ffmpeg-static") as string;
  } catch {
    return null;
  }
})();

export interface WorkAssetSummary {
  assetId: string;
  name?: string;
  kind?: "image" | "video";
  size?: number;
}

export interface OutputRecord {
  id: string;
  jobId: string;
  userId: string;
  storageKey: string;
  coverStorageKey?: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  status: string;
  createdAt: Date;
  expiresAt: Date | null;
  title?: string | null;
  publish?: {
    caption?: string;
    cover_title?: string;
    pinned_comment?: string;
    post_time?: string;
  } | null;
  directorPlan?: Record<string, unknown> | null;
  assets?: WorkAssetSummary[];
}

export interface NewOutput {
  id?: string;
  jobId: string;
  userId: string;
  storageKey: string;
  coverStorageKey?: string;
  mimeType?: string;
  sizeBytes: number;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  expiresAt?: Date | null;
  workerId?: string;
}

export const COVER_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface OutputStore {
  createOutput(output: NewOutput): Promise<OutputRecord>;
  listUserOutputs(userId: string): Promise<OutputRecord[]>;
  findOutputById(userId: string, outputId: string): Promise<OutputRecord | null>;
  findOutputCoverById?(userId: string, outputId: string): Promise<{ coverStorageKey: string } | null>;
  incrementDownloadCount?(userId: string, outputId: string): Promise<void>;
  findExpiredOutputs?(now: Date, limit?: number): Promise<Array<{ id: string; storageKey: string }>>;
  markOutputExpired?(outputId: string, now: Date): Promise<void>;
  findExpiredOutputCovers?(cutoff: Date, limit?: number): Promise<Array<{ id: string; coverStorageKey: string }>>;
  markOutputCoverDeleted?(outputId: string): Promise<void>;
}

export async function cleanupExpiredOutputs(
  store: OutputStore,
  storage: ObjectStorage,
  now = new Date(),
): Promise<number> {
  if (!store.findExpiredOutputs || !store.markOutputExpired) return 0;
  const expired = await store.findExpiredOutputs(now, 100);
  let removed = 0;
  for (const output of expired) {
    try {
      await storage.deleteObject(output.storageKey);
      await store.markOutputExpired(output.id, now);
      removed += 1;
    } catch {
      // Keep the row eligible for the next cleanup pass if either operation fails.
    }
  }
  return removed;
}

/** 封面缩略图 7 天生命周期到期物理清理 */
export async function cleanupExpiredOutputCovers(
  store: OutputStore,
  storage: ObjectStorage,
  cutoff: Date = new Date(Date.now() - COVER_RETENTION_MS),
): Promise<number> {
  if (!store.findExpiredOutputCovers || !store.markOutputCoverDeleted) return 0;
  const expired = await store.findExpiredOutputCovers(cutoff, 100);
  let removed = 0;
  for (const item of expired) {
    try {
      await storage.deleteObject(item.coverStorageKey);
      await store.markOutputCoverDeleted(item.id);
      removed += 1;
    } catch {
      // Keep the row eligible for the next cleanup pass if either operation fails.
    }
  }
  return removed;
}

export interface OutputRoutesOptions {
  authStore: AuthStore;
  outputStore: OutputStore;
  storage: ObjectStorage;
  allowedOrigins: string[];
  requireCdnDelivery?: boolean | undefined;
  cdnDomain?: string | undefined;
}

export function registerOutputRoutes(app: FastifyInstance, options: OutputRoutesOptions): void {
  const isExpectedCdnUrl = (value: string): boolean => {
    if (!options.cdnDomain) return false;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname.toLowerCase() === options.cdnDomain.toLowerCase();
    } catch {
      return false;
    }
  };

  app.get("/api/v1/works", async (request, reply) => {
    const user = await authenticatedUser(request, options.authStore);
    if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });

    const outputs = await options.outputStore.listUserOutputs(user.id);
    return reply.header("cache-control", "no-store").send({
      works: outputs.map((out) => ({
        id: out.id,
        jobId: out.jobId,
        title: out.title ?? null,
        publish: out.publish ?? null,
        directorPlan: out.directorPlan ?? null,
        assets: out.assets ?? [],
        coverUrl: (out.coverStorageKey || out.mimeType === "video/mp4") ? `/api/v1/works/${out.id}/cover` : null,
        mimeType: out.mimeType,
        sizeBytes: out.sizeBytes,
        durationMs: out.durationMs,
        width: out.width,
        height: out.height,
        status: out.status,
        createdAt: out.createdAt.toISOString(),
        expiresAt: out.expiresAt?.toISOString() ?? null,
      })),
    });
  });

  app.get("/api/v1/works/:id", async (request, reply) => {
    const user = await authenticatedUser(request, options.authStore);
    if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
    const { id } = request.params as { id: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return reply.code(400).send({ error: { code: "INVALID_OUTPUT_ID", message: "作品 ID 格式无效" } });
    }
    const output = await options.outputStore.findOutputById(user.id, id);
    if (!output) {
      return reply.code(404).send({ error: { code: "WORK_NOT_FOUND", message: "作品不存在或已过期" } });
    }
    return reply.header("cache-control", "no-store").send({ work: output });
  });

  // 纯净宣发封面（无烧录台词、无 AI 角标）。与视频预览一致，登录用户可读自己的封面。
  app.route({
    method: ["GET", "HEAD"],
    url: "/api/v1/works/:id/cover",
    handler: async (request, reply) => {
      const user = await authenticatedUser(request, options.authStore);
      if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
      const { id } = request.params as { id: string };
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        return reply.code(400).send({ error: { code: "INVALID_OUTPUT_ID" } });
      }
      let coverKey = "";
      if (options.outputStore.findOutputCoverById) {
        const cover = await options.outputStore.findOutputCoverById(user.id, id);
        if (cover?.coverStorageKey) coverKey = cover.coverStorageKey;
      }
      const output = await options.outputStore.findOutputById(user.id, id);
      if (!coverKey && output?.coverStorageKey) {
        coverKey = output.coverStorageKey;
      }

      if (!coverKey && output?.mimeType === "video/mp4") {
        const generatedKey = `users/${output.userId}/covers/${output.id}`;
        try {
          if (await options.storage.hasObject?.(generatedKey)) {
            coverKey = generatedKey;
          } else {
            const tempDir = await mkdtemp(join(tmpdir(), "jansee-work-cover-"));
            try {
              const videoFilePath = await options.storage.getFilePath(output.storageKey, { tempDir });
              const plan = (output.directorPlan ?? {}) as Record<string, unknown>;
              const coverPath = join(tempDir, "cover.jpg");
              const site = String(plan.site || "JANSEE FILM").trim();
              await composePureCover({
                bgSource: videoFilePath,
                title: String(output.publish?.cover_title || output.title || plan.title || "JANSEE FILM").trim(),
                brandEn: site,
                site,
                note: String(plan.concept || "一席留白 · 静待亲临").trim(),
                idx: "NO. 01 / CINEMATIC COVER",
                width: output.width || 1080,
                height: output.height || 1920,
                outPath: coverPath,
                captureSec: 1.0,
              });
              if (!existsSync(coverPath)) throw new Error("Generated cover file is missing");
              await options.storage.putFile(generatedKey, coverPath);
              coverKey = generatedKey;
            } finally {
              await rm(tempDir, { recursive: true, force: true });
            }
          }
        } catch {
          request.log.warn({ outputId: id }, "Could not materialize and store generated cover");
        }
      }

      if (!coverKey) return reply.code(404).send({ error: { code: "COVER_NOT_FOUND" } });

      try {
        const signedUrl = await options.storage.createSignedUrl(coverKey, { ttlSeconds: 3600 });
        if (isExpectedCdnUrl(signedUrl)) {
          reply.header("cache-control", "private, no-cache");
          return reply.redirect(signedUrl, 302);
        }
        if (options.requireCdnDelivery) {
          request.log.error({ outputId: id }, "CDN cover URL is unavailable or points to an unexpected host");
          return reply.code(503).send({ error: { code: "CDN_DELIVERY_UNAVAILABLE" } });
        }
      } catch {
        if (options.requireCdnDelivery) {
          request.log.error({ outputId: id }, "CDN cover signing failed");
          return reply.code(503).send({ error: { code: "CDN_DELIVERY_UNAVAILABLE" } });
        }
      }

      try {
        return await withStorageFilePath(options.storage, coverKey, async (filePath) => {
          const [fileStat, bytes] = await Promise.all([stat(filePath), readFile(filePath)]);
          const etag = `W/"${fileStat.size.toString(16)}-${Math.floor(fileStat.mtimeMs).toString(16)}"`;
          const ifNoneMatch = request.headers["if-none-match"];
          if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch.includes(etag))) {
            return reply.code(304).header("etag", etag).header("cache-control", "private, max-age=2592000, stale-while-revalidate=86400").send();
          }
          reply.header("etag", etag);
          reply.header("cache-control", "private, max-age=2592000, stale-while-revalidate=86400");
          reply.header("content-type", "image/jpeg");
          reply.header("content-length", bytes.length);
          if (request.method === "HEAD") return reply.send();
          return reply.send(bytes);
        });
      } catch {
        request.log.warn({ outputId: id }, "Could not read cover from storage");
        return reply.code(404).send({ error: { code: "COVER_NOT_FOUND" } });
      }
    },
  });

  const streamOrDownload = async (
    request: FastifyRequest,
    reply: FastifyReply,
    forceDownload = false
  ) => {
    const user = await authenticatedUser(request, options.authStore);
    if (!user) return reply.code(401).send({ error: { code: "AUTH_REQUIRED" } });
    const isDownload = forceDownload || (request.query as { download?: string }).download === "1";
    const isGuest = !user.phone && !user.email;
    if (isDownload && isGuest) {
      return reply.code(401).send({ error: { code: "AUTH_REQUIRED_FOR_DOWNLOAD", message: "请先登录或注册账号后再下载原片作品" } });
    }
    const { id } = request.params as { id: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return reply.code(400).send({ error: { code: "INVALID_OUTPUT_ID" } });
    }
    const output = await options.outputStore.findOutputById(user.id, id);
    if (!output) {
      return reply.code(404).send({ error: { code: "WORK_NOT_FOUND" } });
    }

    if (options.outputStore.incrementDownloadCount && isDownload) {
      try { await options.outputStore.incrementDownloadCount(user.id, output.id); }
      catch { /* 统计失败不影响作品下载 */ }
    }

    let signedUrl: string | null = null;
    try {
      signedUrl = await options.storage.createSignedUrl(output.storageKey, {
        ...(isDownload ? { downloadFilename: `jansee_${output.id.slice(0, 8)}.mp4` } : {}),
        ttlSeconds: isDownload ? 600 : 3600,
      });
    } catch {
      request.log.warn({ outputId: id }, "Could not sign media delivery URL");
    }
    if (signedUrl && (isExpectedCdnUrl(signedUrl) || (!options.cdnDomain && /^https?:\/\//i.test(signedUrl)))) {
      reply.header("cache-control", "private, no-cache");
      return reply.redirect(signedUrl, 302);
    }
    if (options.requireCdnDelivery) {
      request.log.error({ outputId: id }, "CDN delivery URL is unavailable or points to an unexpected host");
      return reply.code(503).send({ error: { code: "CDN_DELIVERY_UNAVAILABLE" } });
    }

    // 仅本地开发存储允许由 API 直接回传；生产 COS 路径必须经 CDN。
    let filePath: string | null = null;
    let fileSize = 0;
    let candidatePath: string | null = null;
    try {
      candidatePath = await options.storage.getFilePath(output.storageKey);
      const st = await stat(candidatePath);
      if (st.isFile() && st.size > 0) {
        filePath = candidatePath;
        fileSize = st.size;
      } else {
        await options.storage.releaseFilePath?.(candidatePath);
      }
    } catch {
      if (candidatePath) await options.storage.releaseFilePath?.(candidatePath).catch(() => undefined);
      filePath = null;
    }

    if (!filePath) {
      return reply.code(404).send({ error: { code: "WORK_FILE_NOT_FOUND", message: "作品文件不可用" } });
    }
    const streamPath = filePath;
    const rangeHeader = request.headers.range;

    // 支持移动端和现代浏览器标准的 HTTP 206 字节分片请求 (Range)
    if (rangeHeader && !isDownload) {
      const parts = rangeHeader.replace(/bytes=/, "").split("-");
      const startStr = parts[0] ?? "";
      const endStr = parts[1] ?? "";
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : fileSize - 1;

      if (isNaN(start) || start >= fileSize || (parts[1] && end >= fileSize) || start > end) {
        await options.storage.releaseFilePath?.(streamPath).catch(() => undefined);
        reply.header("content-range", `bytes */${fileSize}`);
        return reply.code(416).send();
      }

      const chunkSize = end - start + 1;
      reply.code(206);
      reply.header("content-range", `bytes ${start}-${end}/${fileSize}`);
      reply.header("accept-ranges", "bytes");
      reply.header("content-length", chunkSize);
      reply.header("content-type", output.mimeType || "video/mp4");
      reply.header("cache-control", "private, max-age=604800, immutable");
      const stream = createReadStream(streamPath, { start, end });
      stream.once("close", () => { void options.storage.releaseFilePath?.(streamPath).catch(() => undefined); });
      stream.once("error", () => { void options.storage.releaseFilePath?.(streamPath).catch(() => undefined); });
      return reply.send(stream);
    }

    reply.header("cache-control", isDownload ? "private, no-cache" : "private, max-age=604800, immutable");
    reply.header("content-type", output.mimeType || "video/mp4");
    reply.header("content-length", fileSize);
    reply.header("accept-ranges", "bytes");
    if (isDownload) {
      reply.header("content-disposition", `attachment; filename="${encodeURIComponent(`jansee_${output.id.slice(0, 8)}.mp4`)}"`);
    }
    const stream = createReadStream(streamPath);
    stream.once("close", () => { void options.storage.releaseFilePath?.(streamPath).catch(() => undefined); });
    stream.once("error", () => { void options.storage.releaseFilePath?.(streamPath).catch(() => undefined); });
    return reply.send(stream);
  };

  app.get("/api/v1/works/:id/stream", async (request, reply) => {
    return streamOrDownload(request, reply, false);
  });

  app.get("/api/v1/works/:id/download", async (request, reply) => {
    return streamOrDownload(request, reply, true);
  });
}

