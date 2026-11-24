import COS from "cos-nodejs-sdk-v5";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, mkdtemp, rename, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ObjectStorage } from "./storage-local.js";

type CosClient = Pick<InstanceType<typeof COS>, "uploadFile" | "getObjectStream" | "headObject" | "deleteObject" | "getBucket" | "getObjectUrl">;

export interface TencentCosObjectStorageConfig {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
  cdnDomain?: string | undefined;
  cdnAuthKey?: string | undefined;
  tempRoot?: string | undefined;
  maxObjectBytes: number;
  minFreeBytes?: number | undefined;
  client?: CosClient | undefined;
}

const SAFE_KEY = /^[a-zA-Z0-9._/-]{1,512}$/;

function assertKey(key: string): void {
  if (!SAFE_KEY.test(key) || key.startsWith("/") || key.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error("Invalid private object key");
  }
}

export function createTencentCosObjectStorage(config: TencentCosObjectStorageConfig): ObjectStorage {
  if (!config.secretId || !config.secretKey || !config.bucket || !config.region) {
    throw new Error("Tencent COS configuration is incomplete");
  }
  if (!Number.isSafeInteger(config.maxObjectBytes) || config.maxObjectBytes <= 0) {
    throw new Error("COS object storage requires a positive object size limit");
  }

  const configuredTempRoot = config.tempRoot ?? join(tmpdir(), "jansee-v4-cos-temp");
  if (!isAbsolute(configuredTempRoot)) throw new Error("COS temp root must be an absolute path");
  const tempRoot = resolve(configuredTempRoot);
  const minFreeBytes = Math.max(0, config.minFreeBytes ?? 512 * 1024 * 1024);
  const existingKeysCache = new Map<string, number>();
  const MAX_CACHE_SIZE = 5000;
  const CACHE_TTL_MS = 15 * 60 * 1000; // 15 分钟内存热缓存，杜绝重复 headObject 网络往返
  const client: CosClient = config.client ?? new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    Protocol: "https:",
  });
  const ownedTempPaths = new Map<string, string | null>();

  async function ensureTempRoot(): Promise<void> {
    await mkdir(tempRoot, { recursive: true, mode: 0o700 });
    const info = await lstat(tempRoot);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("COS temp root must be a real directory");
  }

  return {
    async putFile(key, sourcePath) {
      assertKey(key);
      const source = await stat(sourcePath);
      if (!source.isFile() || source.size <= 0 || source.size > config.maxObjectBytes) {
        throw new Error("Source file is invalid or exceeds the COS object size limit");
      }

      let detectedContentType = "application/octet-stream";
      if (key.endsWith(".mp4") || key.includes("/outputs/")) {
        detectedContentType = "video/mp4";
      } else if (key.endsWith(".jpg") || key.endsWith(".jpeg") || key.includes("/covers/")) {
        detectedContentType = "image/jpeg";
      } else if (key.endsWith(".png")) {
        detectedContentType = "image/png";
      } else if (key.endsWith(".json")) {
        detectedContentType = "application/json";
      }

      await client.uploadFile({
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        FilePath: sourcePath,
        ContentType: detectedContentType,
        ACL: "private",
      });
      const head = await client.headObject({ Bucket: config.bucket, Region: config.region, Key: key });
      const sizeBytes = Number(head.headers?.["content-length"] ?? head.headers?.["Content-Length"] ?? 0);
      if (sizeBytes !== source.size || sizeBytes > config.maxObjectBytes) {
        throw new Error("COS object size verification failed");
      }
      existingKeysCache.set(key, Date.now());
      if (existingKeysCache.size > MAX_CACHE_SIZE) {
        const oldest = existingKeysCache.keys().next().value;
        if (oldest) existingKeysCache.delete(oldest);
      }
      return { sizeBytes };
    },

    async getFilePath(key, options) {
      assertKey(key);
      await ensureTempRoot();
      if (options?.tempDir && !isAbsolute(options.tempDir)) throw new Error("COS temp directory must be absolute");
      const requestedTempDir = options?.tempDir ? resolve(options.tempDir) : null;
      let tempDir = requestedTempDir;
      let ownedTempDir: string | null = null;
      if (!tempDir) {
        ownedTempDir = await mkdtemp(join(tempRoot, "jansee-cos-file-"));
        tempDir = ownedTempDir;
      } else {
        await mkdir(tempDir, { recursive: true, mode: 0o700 });
        const info = await lstat(tempDir);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("COS work directory must be a real directory");
      }

      const suffix = extname(key).replace(/[^a-zA-Z0-9.]/g, "");
      const target = join(tempDir, `${createHash("sha256").update(key).digest("hex")}-${randomUUID()}${suffix}`);
      const temp = `${target}.${randomUUID()}.part`;
      try {
        const head = await client.headObject({ Bucket: config.bucket, Region: config.region, Key: key });
        const expected = Number(head.headers?.["content-length"] ?? head.headers?.["Content-Length"] ?? 0);
        if (!Number.isSafeInteger(expected) || expected <= 0 || expected > config.maxObjectBytes) {
          throw new Error("COS object is invalid or exceeds the object size limit");
        }
        const disk = await statfs(tempDir);
        const available = Number(disk.bavail) * Number(disk.bsize);
        if (available - expected < minFreeBytes) throw new Error("Insufficient temporary disk space for COS download");
        const stream = client.getObjectStream({ Bucket: config.bucket, Region: config.region, Key: key });
        await pipeline(stream as Readable, createWriteStream(temp, { flags: "wx", mode: 0o600 }));
        const actual = await stat(temp);
        if (!actual.isFile() || actual.size !== expected || actual.size > config.maxObjectBytes) {
          throw new Error("Downloaded COS object failed size verification");
        }
        await rename(temp, target);
        if (ownedTempDir) ownedTempPaths.set(resolve(target), ownedTempDir);
        return target;
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        if (ownedTempDir) await rm(ownedTempDir, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
    },

    async hasObject(key) {
      assertKey(key);
      const cached = existingKeysCache.get(key);
      if (cached && Date.now() - cached < CACHE_TTL_MS) {
        return true;
      }
      try {
        await client.headObject({ Bucket: config.bucket, Region: config.region, Key: key });
        existingKeysCache.set(key, Date.now());
        if (existingKeysCache.size > MAX_CACHE_SIZE) {
          const oldest = existingKeysCache.keys().next().value;
          if (oldest) existingKeysCache.delete(oldest);
        }
        return true;
      } catch (error) {
        const details = error as { code?: string; statusCode?: number };
        if (details.statusCode === 404 || details.code === "NoSuchKey" || details.code === "NotFound") {
          existingKeysCache.delete(key);
          return false;
        }
        throw error;
      }
    },

    async releaseFilePath(filePath) {
      const resolved = resolve(filePath);
      if (!ownedTempPaths.has(resolved)) return;
      const ownedTempDir = ownedTempPaths.get(resolved) ?? null;
      ownedTempPaths.delete(resolved);
      await rm(resolved, { force: true });
      if (ownedTempDir) await rm(ownedTempDir, { recursive: true, force: true });
    },

    async deleteObject(key) {
      assertKey(key);
      existingKeysCache.delete(key);
      await client.deleteObject({ Bucket: config.bucket, Region: config.region, Key: key });
    },

    async deleteExpired(prefix, olderThan, now = new Date()) {
      assertKey(prefix);
      if (olderThan.getTime() > now.getTime()) throw new Error("Expiry cutoff cannot be in the future");
      let marker: string | undefined;
      let removed = 0;
      do {
        const page = await client.getBucket({
          Bucket: config.bucket,
          Region: config.region,
          Prefix: prefix,
          MaxKeys: 1000,
          ...(marker ? { Marker: marker } : {}),
        });
        for (const item of page.Contents ?? []) {
          if (new Date(item.LastModified).getTime() <= olderThan.getTime()) {
            await client.deleteObject({ Bucket: config.bucket, Region: config.region, Key: item.Key });
            removed += 1;
          }
        }
        marker = page.IsTruncated === "true" ? page.NextMarker : undefined;
      } while (marker);
      return removed;
    },

    createSignedUrl(key, options) {
      assertKey(key);
      const ttl = Math.min(Math.max(options?.ttlSeconds ?? 3600, 60), 86400);
      const query: Record<string, string> = {};
      if (options?.downloadFilename) {
        query["response-content-disposition"] = `attachment; filename="${encodeURIComponent(options.downloadFilename)}"`;
      }
      const rawUrl = client.getObjectUrl({
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        Method: "GET",
        Sign: true,
        Expires: ttl,
        Protocol: "https:",
        ...(Object.keys(query).length > 0 ? { Query: query } : {}),
      });

      // 腾讯云 CDN 优先分流：
      // 只要配置了 cdnDomain，下载与播放一律通过 CDN 边缘节点（如 cdn.jansee.cn）分发，
      // 彻底杜绝回退到 COS 源站产生昂贵的外网下行流量（0.50 元/GB）；
      // 若同时配置了 cdnAuthKey，则按照腾讯云 Type A 规范追加 URL 鉴权防盗链 token；
      // 若未配置 cdnAuthKey，则直接输出 CDN 加速链接（依赖 CDN 私有 Bucket 回源授权与系统接口鉴权）。
      if (config.cdnDomain) {
        const cleanKey = key.startsWith("/") ? key.slice(1) : key;
        const uri = `/${cleanKey}`;
        const queryParams = new URLSearchParams();

        if (config.cdnAuthKey) {
          try {
            const issueTimestamp = Math.floor(Date.now() / 1000);
            const rand = "0";
            const uid = "0";
            const hash = createHash("md5")
              .update(`${uri}-${issueTimestamp}-${rand}-${uid}-${config.cdnAuthKey}`)
              .digest("hex");

            queryParams.set("sign", `${issueTimestamp}-${rand}-${uid}-${hash}`);
          } catch {
            // 鉴权 token 计算异常时降级
          }
        }

        if (options?.downloadFilename) {
          queryParams.set("response-content-disposition", `attachment; filename="${encodeURIComponent(options.downloadFilename)}"`);
        }

        const queryString = queryParams.toString();
        return `https://${config.cdnDomain}${uri}${queryString ? `?${queryString}` : ""}`;
      }

      return rawUrl;
    },
  };
}
