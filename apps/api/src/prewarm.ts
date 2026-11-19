import path from "node:path";
import { mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { probeVideoSize, probeDurationSec } from "@jansee/ffmpeg-kit/probe.mjs";
// @ts-expect-error ending-kit is plain JS
import { renderEndingPng, fitEndingCard, pickEndingForTask, sceneForEngine } from "@jansee/ending-kit";
// @ts-expect-error intro-kit is plain JS
import { composePureCover } from "@jansee/intro-kit";

/**
 * 资产预热缓存：在 LLM 生成方案的 20s 期间预计算/预解码，避免后续出片串行等待
 */
class AssetPrewarmPool {
  private cache = new Map<string, Promise<any>>();

  public getOrCreate<T>(key: string, factory: () => Promise<T>): Promise<T> {
    if (this.cache.has(key)) {
      return this.cache.get(key)!;
    }
    const promise = factory().catch((err) => {
      this.cache.delete(key);
      throw err;
    });
    this.cache.set(key, promise);
    return promise;
  }

  public get<T>(key: string): Promise<T> | undefined {
    return this.cache.get(key);
  }

  public clear(key?: string) {
    if (key) {
      this.cache.delete(key);
    } else {
      this.cache.clear();
    }
  }
}

export const assetPrewarmPool = new AssetPrewarmPool();

export interface PrewarmResult {
  assetId: string;
  kind: "image" | "video";
  filePath: string;
  videoSize?: { width: number; height: number } | null;
  durationSec?: number;
  coverPath?: string;
  ctaFile?: string | null;
  endingUsed?: string | null;
}

/**
 * 在 LLM 规划期间预热媒体资产（在后台静默执行，绝不阻断主流程）
 */
export async function prewarmAsset(
  assetId: string,
  filePath: string,
  kind: "image" | "video",
  workDir: string,
  scene: string = "sell"
): Promise<PrewarmResult> {
  const cacheKey = `${assetId}:${kind}:${scene}`;
  return assetPrewarmPool.getOrCreate(cacheKey, async () => {
    await mkdir(workDir, { recursive: true });
    const result: PrewarmResult = {
      assetId,
      kind,
      filePath,
    };

    if (kind === "video") {
      // 1. 预热视频画幅尺寸与时长（自动进入 probeCache）
      result.videoSize = probeVideoSize(filePath);
      result.durationSec = probeDurationSec(filePath);

      // 2. 预热片尾收束卡（Ending Card）
      try {
        const ending = pickEndingForTask(assetId, { scene: sceneForEngine(scene) });
        const endingPng = renderEndingPng({
          ending,
          brandZh: "简兮",
          brandEn: "JANSEE",
          outPath: path.join(workDir, `prewarm_ending_${assetId}.png`),
        });
        result.ctaFile = await fitEndingCard(workDir, endingPng, result.videoSize);
        result.endingUsed = ending.id;
      } catch (err) {
        // 预热失败不阻断
      }

      // 3. 预热纯净宣发封面海报
      try {
        const coverOut = path.join(workDir, `prewarm_cover_${assetId}.jpg`);
        await composePureCover({
          bgSource: filePath,
          title: "精选好物",
          brandEn: "JANSEE FILM",
          site: "JANSEE STUDIO",
          note: "留一席留白 · 慢下来品味",
          idx: "NO. 01 / CINEMATIC DUB",
          width: result.videoSize?.width || 1080,
          height: result.videoSize?.height || 1920,
          outPath: coverOut,
          captureSec: 1.0,
        });
        result.coverPath = coverOut;
      } catch (err) {
        // 预热失败不阻断
      }
    } else if (kind === "image") {
      // 预热图片尺寸与预生成封面
      try {
        const coverOut = path.join(workDir, `prewarm_cover_${assetId}.jpg`);
        await composePureCover({
          bgSource: filePath,
          title: "精选好物",
          brandEn: "JANSEE FILM",
          site: "JANSEE STUDIO",
          note: "一席留白 · 静待亲临",
          idx: "NO. 01 / 01 SHOTS",
          outPath: coverOut,
        });
        result.coverPath = coverOut;
      } catch (err) {
        // 预热失败不阻断
      }
    }

    return result;
  });
}
