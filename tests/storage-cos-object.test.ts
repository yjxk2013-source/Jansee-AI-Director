import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createTencentCosObjectStorage } from "../apps/api/src/storage-cos-object.js";

test("Tencent COS stores durable objects remotely and releases temporary downloads", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jansee-cos-object-"));
  const source = join(root, "source.mp4");
  const tempRoot = join(root, "temp");
  const remote = new Map<string, Buffer>();
  let downloadCount = 0;
  const fakeClient = {
    async uploadFile({ Key, FilePath }: { Key: string; FilePath: string }) {
      remote.set(Key, await readFile(FilePath));
      return { ETag: "etag" };
    },
    async headObject({ Key }: { Key: string }) {
      const data = remote.get(Key);
      if (!data) throw Object.assign(new Error("NoSuchKey"), { code: "NoSuchKey", statusCode: 404 });
      return { headers: { "content-length": String(data.length) } };
    },
    getObjectStream({ Key }: { Key: string }) {
      const data = remote.get(Key);
      if (!data) throw Object.assign(new Error("NoSuchKey"), { code: "NoSuchKey", statusCode: 404 });
      downloadCount += 1;
      return Readable.from([data]);
    },
    async deleteObject({ Key }: { Key: string }) {
      remote.delete(Key);
      return {};
    },
    async getBucket() {
      return { Contents: [], IsTruncated: false };
    },
  };

  t.after(async () => rm(root, { recursive: true, force: true }));
  const payload = Buffer.from("cos-backed-private-media-payload");
  await writeFile(source, payload);
  const storage = createTencentCosObjectStorage({
    secretId: "test-id",
    secretKey: "test-secret",
    bucket: "jansee-test-1250000000",
    region: "ap-guangzhou",
    tempRoot,
    maxObjectBytes: 1024 * 1024,
    minFreeBytes: 0,
    client: fakeClient as never,
  });

  const stored = await storage.putFile("users/test/source", source);
  assert.equal(stored.sizeBytes, payload.length);
  assert.deepEqual(remote.get("users/test/source"), payload);
  await assert.rejects(stat(tempRoot));

  const downloadedPath = await storage.getFilePath("users/test/source");
  assert.deepEqual(await readFile(downloadedPath), payload);
  const secondDownloadedPath = await storage.getFilePath("users/test/source");
  assert.notEqual(secondDownloadedPath, downloadedPath);
  assert.deepEqual(await readFile(secondDownloadedPath), payload);
  assert.equal(downloadCount, 2);
  assert.equal(await storage.hasObject?.("users/test/source"), true);
  assert.equal(await storage.hasObject?.("users/test/missing"), false);
  await storage.releaseFilePath?.(downloadedPath);
  await storage.releaseFilePath?.(secondDownloadedPath);
  await assert.rejects(readFile(downloadedPath));
  assert.deepEqual(await readdir(tempRoot), []);

  await storage.deleteObject("users/test/source");
  assert.equal(remote.has("users/test/source"), false);
  assert.equal(await storage.hasObject?.("users/test/source"), false);
  await assert.rejects(storage.getFilePath("users/test/source"));
});

test("Tencent COS object storage rejects unsafe keys and oversized source files", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jansee-cos-guard-"));
  const source = join(root, "source.bin");
  await writeFile(source, Buffer.alloc(32));
  t.after(async () => rm(root, { recursive: true, force: true }));

  const fakeClient = {
    async uploadFile() { return {}; },
    async headObject() { return { headers: { "content-length": "32" } }; },
    getObjectStream() { return Readable.from([Buffer.alloc(32)]); },
    async deleteObject() { return {}; },
    async getBucket() { return { Contents: [], IsTruncated: false }; },
  };
  const storage = createTencentCosObjectStorage({
    secretId: "test-id",
    secretKey: "test-secret",
    bucket: "jansee-test-1250000000",
    region: "ap-guangzhou",
    tempRoot: join(root, "temp"),
    maxObjectBytes: 16,
    minFreeBytes: 0,
    client: fakeClient as never,
  });

  await assert.rejects(storage.putFile("../escape", source), /Invalid private object key/);
  await assert.rejects(storage.putFile("users/test/large", source), /exceeds the COS object size limit/);
});

test("Tencent COS object storage generates CDN signed URLs with Type A anti-leech token", async () => {
  const fakeClient = {
    async uploadFile() { return {}; },
    async headObject() { return { headers: { "content-length": "32" } }; },
    getObjectStream() { return Readable.from([Buffer.alloc(32)]); },
    async deleteObject() { return {}; },
    async getBucket() { return { Contents: [], IsTruncated: false }; },
    getObjectUrl({ Key }: { Key: string }) {
      return `https://jansee-test.cos.ap-guangzhou.myqcloud.com/${Key}?sign=cos-raw-sign`;
    },
  };

  const storageWithCdnAuth = createTencentCosObjectStorage({
    secretId: "test-id",
    secretKey: "test-secret",
    bucket: "jansee-test-1250000000",
    region: "ap-guangzhou",
    cdnDomain: "cdn.jansee.cn",
    cdnAuthKey: "secret_cdn_token_key_123",
    maxObjectBytes: 1024 * 1024,
    client: fakeClient as never,
  });

  const url = storageWithCdnAuth.createSignedUrl!("outputs/test-video.mp4", {
    downloadFilename: "final_video.mp4",
    ttlSeconds: 600,
  });

  assert.ok(url.startsWith("https://cdn.jansee.cn/outputs/test-video.mp4?sign="));
  const parsed = new URL(url);
  assert.equal(parsed.host, "cdn.jansee.cn");
  assert.equal(parsed.pathname, "/outputs/test-video.mp4");
  assert.ok(parsed.searchParams.has("sign"));

  const sign = parsed.searchParams.get("sign")!;
  const [timestampStr, rand, uid, md5hash] = sign.split("-");
  assert.equal(rand, "0");
  assert.equal(uid, "0");
  const now = Math.floor(Date.now() / 1000);
  assert.ok(Number(timestampStr) <= now && Number(timestampStr) >= now - 5);
  assert.equal(md5hash?.length, 32);

  // 验证无 cdnAuthKey 时，优先走 CDN 域名加速，绝不回退到 COS 源站消耗外网下行计费
  const storageWithoutKey = createTencentCosObjectStorage({
    secretId: "test-id",
    secretKey: "test-secret",
    bucket: "jansee-test-1250000000",
    region: "ap-guangzhou",
    cdnDomain: "cdn.jansee.cn",
    maxObjectBytes: 1024 * 1024,
    client: fakeClient as never,
  });

  const urlWithoutKey = storageWithoutKey.createSignedUrl("outputs/test-video.mp4");
  assert.equal(urlWithoutKey, "https://cdn.jansee.cn/outputs/test-video.mp4");
});
