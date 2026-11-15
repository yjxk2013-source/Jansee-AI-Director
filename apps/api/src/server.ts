import { isAbsolute } from "node:path";
import { buildApp } from "./app.js";
import { createOpenAICompatiblePlanner, createHeuristicDirectorPlanner } from "./director.js";
import { checkDatabase, createDatabasePool } from "./database.js";
import { createPgAuthStore } from "./auth-store.js";
import { createPgAssetStore } from "./asset-store.js";
import { createPgJobStore } from "./job-store.js";
import { createPgOutputStore } from "./output-store.js";
import { InMemoryBillingStore } from "./billing.js";
import { createMediaRenderer } from "./renderer.js";
import { startJobWorkerLoop } from "./worker.js";
import { createLocalObjectStorage } from "./storage-local.js";
import { cleanupExpiredAssets } from "./assets.js";

const port = Number(process.env.API_PORT ?? 4100);
const host = process.env.API_HOST ?? "127.0.0.1";
const origins = (process.env.WEB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173").split(",").map(x => x.trim()).filter(Boolean);
const directorBaseUrl = process.env.DIRECTOR_API_BASE_URL;
const directorApiKey = process.env.DIRECTOR_API_KEY;
const directorModel = process.env.DIRECTOR_MODEL;
const directorPlanner = directorBaseUrl && directorApiKey && directorModel ? createOpenAICompatiblePlanner({ baseUrl: directorBaseUrl, apiKey: directorApiKey, model: directorModel, timeoutMs: Number(process.env.DIRECTOR_TIMEOUT_MS ?? 20_000) }) : undefined;
const databaseUrl = process.env.DATABASE_URL;
const production = process.env.NODE_ENV === "production";
if (production && databaseUrl && process.env.DATABASE_SSL !== "true") throw new Error("DATABASE_SSL=true is required for production database connections");
const databasePool = databaseUrl ? createDatabasePool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === "true" }) : undefined;
const database = databasePool ? { isHealthy: () => checkDatabase(databasePool), close: () => databasePool.end() } : undefined;
const mediaRoot = process.env.MEDIA_STORAGE_ROOT;
if (mediaRoot && !isAbsolute(mediaRoot)) throw new Error("MEDIA_STORAGE_ROOT must be an absolute dedicated V4 path");
if (production && databasePool && !mediaRoot) throw new Error("MEDIA_STORAGE_ROOT must be configured for authenticated media uploads");
const mediaStorage = mediaRoot ? createLocalObjectStorage({ rootDir: mediaRoot, maxObjectBytes: 200 * 1024 * 1024, minFreeBytes: Number(process.env.MEDIA_MIN_FREE_BYTES ?? (1024 * 1024 * 1024)) }) : undefined;
const authStore = databasePool ? createPgAuthStore(databasePool) : undefined;
const assetStore = databasePool ? createPgAssetStore(databasePool) : undefined;
const jobStore = databasePool ? createPgJobStore(databasePool) : undefined;
const outputStore = databasePool ? createPgOutputStore(databasePool) : undefined;
const billingStore = new InMemoryBillingStore();
const mediaRenderer = mediaStorage ? createMediaRenderer({ storage: mediaStorage }) : undefined;

const app = buildApp({
  allowedOrigins: origins, logLevel: process.env.LOG_LEVEL ?? "info", production,
  directorPlanner: directorPlanner ?? createHeuristicDirectorPlanner(),
  ...(database ? { database } : {}),
  ...(authStore ? { authStore } : {}), ...(assetStore ? { assetStore } : {}), ...(jobStore ? { jobStore } : {}),
  ...(outputStore ? { outputStore } : {}),
  billingStore,
  ...(mediaStorage ? { mediaStorage } : {}),
});
let cleanupTimer: NodeJS.Timeout | undefined;
if (assetStore && mediaStorage) {
  cleanupTimer = setInterval(() => {
    cleanupExpiredAssets(assetStore, mediaStorage, new Date(Date.now() - 24 * 60 * 60 * 1000)).catch((err) => {
      app.log.error({ err }, "Periodic asset cleanup failed");
    });
  }, 60 * 60 * 1000);
  cleanupTimer.unref?.();
}

let workerLoop: { stop(): void } | undefined;
if (databasePool && mediaStorage && jobStore && assetStore && outputStore && mediaRenderer) {
  workerLoop = startJobWorkerLoop({
    pool: databasePool,
    storage: mediaStorage,
    renderer: mediaRenderer,
    jobStore,
    assetStore,
    outputStore,
    billingStore,
  });
}

try { await app.listen({ port, host }); }
catch (error) { app.log.error(error, "API startup failed"); process.exitCode = 1; }
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, async () => {
  if (cleanupTimer) clearInterval(cleanupTimer);
  if (workerLoop) workerLoop.stop();
  app.log.info({ signal }, "shutting down");
  await app.close();
  process.exit(0);
});
