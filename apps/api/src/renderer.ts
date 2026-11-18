import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
// @ts-expect-error video-dub is a frozen JavaScript workspace module
import { produceVideoDub } from "@jansee/video-dub";
// @ts-expect-error image-film is a frozen JavaScript workspace module
import { produceImageFilm } from "@jansee/image-film";
import { probeDurationSec, probeVideoSize } from "@jansee/ffmpeg-kit/probe.mjs";
import { BGM, XFADE } from "@jansee/domain";
import { packagingEnabled } from "./engine-adapters.js";
// @ts-expect-error audio-kit has no bundled type declarations
import { selectBgmByEmotion, buildDuckFilter } from "@jansee/audio-kit";
import { buildTtsAudio } from "@jansee/tts-kit";
// @ts-expect-error subtitle-kit has no bundled type declarations
import { buildDrawtextFilters, resolveObsidianFont } from "@jansee/subtitle-kit";
import type { LocalObjectStorage } from "./storage-local.js";
import type { GenerationJobRecord } from "./jobs.js";
import { detectCreationScene, type CreationScene } from "./prompt-assembly.js";
import type { AssetRecord } from "./assets.js";

const require = createRequire(import.meta.url);
const DIRECTOR_FONT_FILES: Record<string, string> = {
  "noto-sans-sc": "materials/fonts/noto-sans-sc/NotoSansSC_400Regular.ttf",
  "noto-serif-sc": "materials/fonts/noto-serif-sc/NotoSerifSC_400Regular.ttf",
  "ma-shan-zheng": "materials/fonts/ma-shan-zheng/MaShanZheng_400Regular.ttf",
  "zcool-xiaowei": "materials/fonts/zcool-xiaowei/ZCOOLXiaoWei_400Regular.ttf",
};
function directorFontFile(id: unknown): string | undefined {
  const relative = typeof id === "string" ? DIRECTOR_FONT_FILES[id.trim()] : undefined;
  return relative ? join(process.cwd(), relative) : undefined;
}
const bundledFfmpeg = require("ffmpeg-static") as string | null;

export interface RenderResult {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
  width: number;
  height: number;
  subtitleTimeline?: Array<{ start: number; end: number }>;
  ttsDurationMs?: number;
  ffmpegDurationMs?: number;
}

export interface MediaRenderer {
  render(job: GenerationJobRecord, assets: AssetRecord[], onProgress?: (progress: number) => void): Promise<RenderResult>;
}

export interface VideoDubEngineInput {
  taskId: string;
  taskDir: string;
  videoFile: string;
  cut: Record<string, unknown>;
  voiceId: string;
  scene: string;
  endingId?: string | undefined;
}

export interface VideoDubEngineResult {
  outputPath: string;
  videoSec: number;
  timings?: Record<string, number>;
}

export type VideoDubEngine = (input: VideoDubEngineInput) => Promise<VideoDubEngineResult>;

export interface MediaRendererOptions {
  storage: LocalObjectStorage;
  ffmpegPath?: string;
  renderTimeoutMs?: number;
  /** Injectable for deterministic tests; production defaults to the migrated V2 video-dub engine. */
  videoDubEngine?: VideoDubEngine;
}

function resolveDimensions(aspectRatio: string): { width: number; height: number } {
  switch (aspectRatio) {
    case "16:9": return { width: 1920, height: 1080 };
    case "1:1": return { width: 1080, height: 1080 };
    case "4:3": return { width: 1440, height: 1080 };
    case "9:16":
    default:
      return { width: 1080, height: 1920 };
  }
}

export function resolveRendererScene(job: GenerationJobRecord): "personal" | "sell" | "local" {
  const stored = job.requestPayload?.creationScene;
  const scene: CreationScene = stored === "online-ecommerce" || stored === "physical-store" || stored === "personal-creation"
    ? stored
    : /个人|博主|口播|vlog/i.test(job.prompt)
      ? "personal-creation"
      : detectCreationScene(job.prompt, job.mode);
  return scene === "personal-creation" ? "personal" : scene === "online-ecommerce" ? "sell" : "local";
}

export function createMediaRenderer(options: MediaRendererOptions): MediaRenderer {
  const timeoutMs = options.renderTimeoutMs ?? 60_000;

  return {
    async render(job, assets, onProgress) {
      if (assets.length === 0) throw new Error("Cannot render a job with zero assets");
      const renderScene = resolveRendererScene(job);

      // 图片成片优先走 V2 冻结的完整引擎：真实逐镜 TTS、杂志版式、开场、BGM、CTA 片尾及 AI 标识。
      // 开发环境未配置 TTS 时保留通用 FFmpeg 预览；生产启动会强制要求 TTS 凭据。
      if (job.mode === "image-film" && Boolean(process.env.JX_TTS_TENCENT_SECRET_ID && process.env.JX_TTS_TENCENT_SECRET_KEY)) {
        const plan = (job.directorPlan || job.requestPayload?.directorPlan) as Record<string, unknown> | undefined;
        const narration = typeof plan?.narration === "string" ? plan.narration.trim() : "";
        if (assets.some((asset) => asset.mediaType !== "image")) throw new Error("IMAGE_FILM_REQUIRES_IMAGES: 图片成片只接受图片素材");
        if (!narration) throw new Error("DIRECTOR_NARRATION_MISSING: 图片成片缺少导演旁白");
        const voiceId = typeof plan?.voice_id === "string" && /^\d{4,9}$/.test(plan.voice_id) ? plan.voice_id : "403010";
        const speechSpeed = typeof plan?.speech_speed === "number" && !isNaN(plan.speech_speed)
          ? Math.max(0.85, Math.min(1.25, plan.speech_speed))
          : 1.0;
        const taskDir = await mkdtemp(join(tmpdir(), `jansee-image-film-${job.id}-`));
        const outputKey = `users/${job.userId}/outputs/${job.id}`;
        try {
          // 音画对齐最优编排：优先按主标点分句（。！？!?\n），最大化尊重 LLM 导演对齐 N 个素材的台词意图
          const primarySentences = narration.split(/(?<=[。！？!?\n]+)/).map((p) => p.trim()).filter(Boolean);
          let sentences: string[];
          if (primarySentences.length === assets.length) {
            // 当主标点切出的句数恰好对齐素材数时，100% 遵从导演 1:1 分镜意图，绝不拆断逗号截断语意！
            sentences = primarySentences;
          } else {
            // 仅当句子数不匹配素材数时，才按逗号、分号次要标点细化切分或自适应平衡
            sentences = narration.split(/(?<=[。！？!?；;，,、\n]+)/).map((part) => part.trim()).filter(Boolean);
            while (sentences.length < assets.length) {
              const longestIndex = sentences.reduce((best, part, index) => part.length > sentences[best]!.length ? index : best, 0);
              const longest = sentences[longestIndex] || narration;
              const splitAt = Math.max(1, Math.floor(longest.length / 2));
              sentences.splice(longestIndex, 1, longest.slice(0, splitAt), longest.slice(splitAt));
            }
          }
          const shotLines = Array.from({ length: assets.length }, (_, index) => {
            const start = Math.floor(index * sentences.length / assets.length);
            const end = Math.floor((index + 1) * sentences.length / assets.length);
            return sentences.slice(start, Math.max(start + 1, end)).join("");
          });
          const rawPlanSite = typeof plan?.site === "string" && plan.site.trim() ? plan.site.trim() : "";
          const effectiveSite = rawPlanSite || "JANSEE";
          const scenesList = Array.isArray(plan?.scenes) ? (plan.scenes as Array<Record<string, unknown>>) : [];
          const shotsList = Array.isArray(plan?.shots) ? (plan.shots as Array<Record<string, unknown>>) : [];

          const cut = {
            title: typeof plan?.title === "string" ? plan.title : job.prompt.slice(0, 60),
            // 版式底部说明行（cut.subtitle → T1–T5 版式 note 槽）：由导演方案 note 字段提供，完整保留
            subtitle: typeof plan?.note === "string" ? plan.note.trim().slice(0, 100) : "",
            site: effectiveSite,
            layout_id: typeof plan?.layout_id === "string" && plan.layout_id.trim() ? plan.layout_id.trim() : undefined,
            pairing_id: typeof plan?.pairing_id === "string" && plan.pairing_id.trim() ? plan.pairing_id.trim() : undefined,
            ending_id: typeof plan?.ending_id === "string" && plan.ending_id.trim() ? plan.ending_id.trim() : undefined,
            climax_index: typeof plan?.climax_index === "number" ? plan.climax_index : undefined,
            bgm_emotion: typeof plan?.bgm_emotion === "string" ? plan.bgm_emotion : "warm",
            bgm_on: (plan?.packaging as Record<string, unknown> | undefined)?.bgm !== false,
            speech_speed: speechSpeed,
            intro_on: (plan?.packaging as Record<string, unknown> | undefined)?.intro !== false,
            ending_on: packagingEnabled((plan?.packaging as Record<string, unknown> | undefined)?.ending, job.prompt, "结尾|片尾"),
            subtitles_on: (plan?.packaging as Record<string, unknown> | undefined)?.subtitles !== false,
            shots: assets.map((_, index) => {
              const sceneItem = scenesList[index];
              const shotItem = shotsList[index];
              // 优先采用 LLM 导演指定的每镜口播台词，绝不无端用正则重切覆盖！
              const directLine = (typeof shotItem?.line === "string" && shotItem.line.trim())
                ? shotItem.line.trim()
                : (typeof sceneItem?.line === "string" && sceneItem.line.trim())
                  ? sceneItem.line.trim()
                  : shotLines[index] || "";
              // 优先采用 LLM 导演指定的运镜决策
              const requestedMotion = (typeof shotItem?.motion === "string" && shotItem.motion.trim())
                ? shotItem.motion.trim()
                : (typeof sceneItem?.motion === "string" && sceneItem.motion.trim())
                  ? sceneItem.motion.trim()
                  : (index % 2 === 0 ? "zoom_in" : "zoom_out");
              const customTypo = (typeof sceneItem?.side_typo === "string" && sceneItem.side_typo.trim())
                ? sceneItem.side_typo.trim()
                : (typeof shotItem?.side_typo === "string" && shotItem.side_typo.trim())
                  ? shotItem.side_typo.trim()
                  : effectiveSite;
              const isClimax = (typeof shotItem?.climax === "boolean")
                ? shotItem.climax
                : (typeof plan?.climax_index === "number")
                  ? plan.climax_index === index + 1
                  : index === assets.length - 1;
              return {
                asset: index + 1,
                line: directLine,
                motion: requestedMotion,
                side_typo: customTypo,
                climax: isClimax,
              };
            }),
          };
          const result = await (produceImageFilm as (input: Record<string, unknown>) => Promise<{ outputPath: string; videoSec: number; timings?: Record<string, number> }>)({
            taskId: job.id,
            taskDir,
            materials: await Promise.all(assets.map(async (asset) => ({ filePath: await options.storage.getFilePath(asset.storageKey) }))),
            cut,
            voiceId,
            scene: renderScene,
            layoutId: typeof plan?.layout_id === "string" && plan.layout_id.trim() ? plan.layout_id.trim() : undefined,
            pairingId: typeof plan?.pairing_id === "string" && plan.pairing_id.trim() ? plan.pairing_id.trim() : undefined,
            onStage: (e: { progress?: number }) => {
              if (typeof e?.progress === "number" && onProgress) {
                const scaled = Math.min(89, Math.max(50, 50 + Math.round(e.progress * 0.39)));
                onProgress(scaled);
              }
            },
          });
          const stored = await options.storage.putFile(outputKey, result.outputPath);
          const measuredSize = probeVideoSize(result.outputPath);
          const fallbackSize = resolveDimensions(job.aspectRatio);
          return {
            storageKey: outputKey,
            mimeType: "video/mp4",
            sizeBytes: stored.sizeBytes,
            durationMs: Math.round((probeDurationSec(result.outputPath) || result.videoSec) * 1000),
            width: measuredSize?.width || fallbackSize.width,
            height: measuredSize?.height || fallbackSize.height,
            ttsDurationMs: Math.round((result.timings?.tts || 0) * 1000),
            ffmpegDurationMs: Math.round((result.timings?.render || result.timings?.grandTotalSec || 0) * 1000),
          };
        } finally {
          await rm(taskDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      // 视频配音必须走 V2 成熟专用引擎：它负责真实 TTS、字幕时间轴、BGM 人声避让、开场与结尾。
      // 不允许把该模式降级到通用 renderer（通用 renderer 不具备等价的音画制作链）。
      if (job.mode === "video-dub") {
        if (assets.length !== 1 || assets[0]!.mediaType !== "video") {
          throw new Error("VIDEO_DUB_REQUIRES_ONE_VIDEO: 视频配音引擎只接受一个视频素材");
        }
        const plan = (job.directorPlan || job.requestPayload?.directorPlan) as Record<string, unknown> | undefined;
        const narration = typeof plan?.narration === "string" ? plan.narration.trim() : "";
        if (!narration) throw new Error("DIRECTOR_NARRATION_MISSING: 视频配音任务缺少可验证的旁白文本");
        const voiceId = typeof plan?.voice_id === "string" && /^\d{4,9}$/.test(plan.voice_id) ? plan.voice_id : "403010";
        const speechSpeed = typeof plan?.speech_speed === "number" && !isNaN(plan.speech_speed)
          ? Math.max(0.85, Math.min(1.25, plan.speech_speed))
          : 1.0;

        const taskDir = await mkdtemp(join(tmpdir(), `jansee-video-dub-${job.id}-`));
        const outputKey = `users/${job.userId}/outputs/${job.id}`;
        try {
          const scene = renderScene;
          const rawSentences = narration.split(/(?<=[。！？；])/).map((s) => s.trim()).filter(Boolean);
          const shotsList = Array.isArray(plan?.shots) ? (plan.shots as Array<Record<string, unknown>>) : [];
          // 优先采用 LLM 导演指定的台词分段与呼吸停顿节奏，绝不机械抹杀 pause_after
          const dubShots = (shotsList.length > 0 && shotsList.some((s) => typeof s?.line === "string" && s.line.trim()))
            ? shotsList.map((s, idx, arr) => ({
                line: typeof s?.line === "string" ? s.line.trim() : "",
                pause_after: typeof s?.pause_after === "number" && s.pause_after >= 0
                  ? Math.min(2.0, Number(s.pause_after))
                  : (idx === arr.length - 1 ? 0.25 : 0.4),
              })).filter((s) => s.line)
            : (rawSentences.length > 1 ? rawSentences : [narration]).map((line, idx, arr) => ({
                line,
                pause_after: idx === arr.length - 1 ? 0.25 : 0.4,
              }));
          const effectiveSite = (typeof plan?.site === "string" && plan.site.trim()) ? plan.site.trim() : "JANSEE";
          const cut: Record<string, unknown> = {
            title: typeof plan?.title === "string" ? plan.title : job.prompt.slice(0, 60),
            intro_title: typeof plan?.title === "string" ? plan.title : job.prompt.slice(0, 60),
            intro_en: effectiveSite,
            site: effectiveSite,
            intro_note: typeof plan?.note === "string" && plan.note.trim() ? plan.note.trim().slice(0, 100) : "AI DIRECTOR",
            shots: dubShots,
            bgm_emotion: typeof plan?.bgm_emotion === "string" ? plan.bgm_emotion : "warm",
            bgm_on: (plan?.packaging as Record<string, unknown> | undefined)?.bgm !== false && plan?.bgm_on !== false,
            speech_speed: speechSpeed,
            intro_on: (plan?.packaging as Record<string, unknown> | undefined)?.intro !== false,
            ending_on: packagingEnabled((plan?.packaging as Record<string, unknown> | undefined)?.ending, job.prompt, "结尾|片尾"),
            subtitles_on: (plan?.packaging as Record<string, unknown> | undefined)?.subtitles !== false,
            ending_id: typeof plan?.ending_id === "string" && plan.ending_id.trim() ? plan.ending_id.trim() : undefined,
            ...(typeof plan?.end_line === "string" ? { end_line: plan.end_line } : {}),
          };
          const engine = options.videoDubEngine ?? (produceVideoDub as VideoDubEngine);
          const result = await engine({
            taskId: job.id,
            taskDir,
            videoFile: await options.storage.getFilePath(assets[0]!.storageKey),
            cut,
            voiceId,
            scene,
            endingId: typeof plan?.ending_id === "string" && plan.ending_id.trim() ? plan.ending_id.trim() : undefined,
          });
          const stored = await options.storage.putFile(outputKey, result.outputPath);
          const measuredSize = probeVideoSize(result.outputPath);
          const fallbackSize = resolveDimensions(job.aspectRatio);
          return {
            storageKey: outputKey,
            mimeType: "video/mp4",
            sizeBytes: stored.sizeBytes,
            durationMs: Math.round((probeDurationSec(result.outputPath) || result.videoSec) * 1000),
            width: measuredSize?.width || fallbackSize.width,
            height: measuredSize?.height || fallbackSize.height,
            ttsDurationMs: Math.round((result.timings?.tts ?? 0) * 1000),
            ffmpegDurationMs: Math.round(((result.timings?.ffmpeg ?? 0) + (result.timings?.concat ?? 0) + (result.timings?.bgm ?? 0)) * 1000),
          };
        } finally {
          await rm(taskDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      const { width, height } = resolveDimensions(job.aspectRatio);
      const outputKey = `users/${job.userId}/outputs/${job.id}`;
      const tempOutput = join(tmpdir(), `jansee-render-${job.id}-${randomUUID()}.mp4`);

      // 优先使用 V4 自己安装的 ffmpeg-static，避免依赖开发机的全局 PATH。
      const ffmpegCmd = options.ffmpegPath ?? bundledFfmpeg ?? "ffmpeg";
      let hasFfmpeg = false;
      try {
        await new Promise<void>((resolve, reject) => {
          const check = spawn(ffmpegCmd, ["-version"]);
          check.on("error", reject);
          check.on("close", (code) => code === 0 ? resolve() : reject(new Error(`exit ${code}`)));
        });
        hasFfmpeg = true;
      } catch {
        hasFfmpeg = false;
      }

      // 提取导演方案中的分镜节奏与视觉设定
      const planObj = (job.directorPlan || job.requestPayload?.directorPlan) as Record<string, unknown> | undefined;
      const scenes = Array.isArray(planObj?.scenes) ? planObj.scenes : [];
      const bgmEmotion = typeof planObj?.bgm_emotion === "string" ? planObj.bgm_emotion : "warm";
      const packaging = planObj?.packaging && typeof planObj.packaging === "object"
        ? planObj.packaging as Record<string, unknown>
        : {};
      const narration = typeof planObj?.narration === "string" ? planObj.narration.trim() : "";
      const directorFont = directorFontFile(planObj?.font_id);
      const subtitleStyle = typeof planObj?.subtitle_style_id === "string" ? planObj.subtitle_style_id : "obsidian_hairline";
      const ttsConfigured = Boolean(process.env.JX_TTS_TENCENT_SECRET_ID && process.env.JX_TTS_TENCENT_SECRET_KEY);

      // 提取导演音色；TTS 实际时长将成为字幕时间轴的唯一依据。
      const voiceId = typeof planObj?.voice_id === "string" && /^\d{4,9}$/.test(planObj.voice_id) ? planObj.voice_id : "403010";
      const speechSpeed = typeof planObj?.speech_speed === "number" && !isNaN(planObj.speech_speed)
        ? Math.max(0.85, Math.min(1.25, planObj.speech_speed))
        : 1.0;
      const cues: Array<{ content: string; audioStart: number; audioEnd: number }> = [];
      // 未配置正式 TTS 时，开发环境允许无旁白预览；生产环境必须拒绝静音成片。
      if (process.env.NODE_ENV === "production" && (!ttsConfigured || !narration)) {
        throw new Error(!ttsConfigured ? "TTS_NOT_CONFIGURED: production requires Tencent TTS credentials" : "DIRECTOR_NARRATION_MISSING: director did not provide narration");
      }

      let ttsWorkDir: string | null = null;
      let voiceTrackPath: string | null = null;
      let ttsDurationMs = 0;
      let ffmpegDurationMs = 0;
      if (hasFfmpeg && ttsConfigured && narration) {
        ttsWorkDir = join(tmpdir(), `jansee-tts-${job.id}-${randomUUID()}`);
        try {
          const ttsStartedAt = Date.now();
          const tts = await buildTtsAudio(ttsWorkDir, narration, voiceId, { targetSpanSec: Number(planObj?.durationSeconds) || 0, speed: speechSpeed });
          ttsDurationMs = Date.now() - ttsStartedAt;
          voiceTrackPath = tts.audioFile;
          cues.push(...tts.cues);
        } catch (error) {
          await rm(ttsWorkDir, { recursive: true, force: true }).catch(() => undefined);
          throw new Error(`TTS_SYNTHESIS_FAILED: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // 没有真实 TTS 时间戳或用户提供的字幕文本时，不把导演分镜描述/用户指令伪装成字幕。
      // 按真实旁白时间窗压低 BGM，句间停顿恢复底乐音量。
      const voiceIntervals = cues.filter((cue) => voiceTrackPath && cue.audioEnd > cue.audioStart).map((cue) => ({ start: cue.audioStart, end: cue.audioEnd }));
      let selectedBgm: { bgmPath: string; filterChain: string; folder: string; track: string } | null = null;
      if (packaging.bgm !== false) {
        try {
          selectedBgm = await selectBgmByEmotion(bgmEmotion, voiceIntervals);
        } catch {
          selectedBgm = null;
        }
      }

      // 生成黑曜石发丝字幕滤镜（70mm 电影工业美学，冷高光钛白字，发丝微光边缘）
      let subtitleFilterText = "";
      try {
            const subFilters = buildDrawtextFilters(packaging.subtitles === false ? [] : cues, directorFont, {
          theme: "obsidian_capsule",
              style: subtitleStyle,
          shortEdge: Math.min(width, height),
        });
        if (Array.isArray(subFilters) && subFilters.length > 0) {
          subtitleFilterText = subFilters.join(",").replace(/^,+/, "");
        }
      } catch {
        subtitleFilterText = "";
      }

      if (hasFfmpeg) {
        // 调用真实 FFmpeg 执行确定性媒体合成
        try {
          const assetPaths: string[] = [];
          for (const asset of assets) {
            assetPaths.push(await options.storage.getFilePath(asset.storageKey));
          }

          // 构造 FFmpeg 参数，生成安全标准 H.264/AAC MP4 视频，并混合避让 BGM 与发丝字幕
          // 每份素材独立成为一个镜头；多镜头通过 xfade 平滑衔接，最长控制在约 30 秒。
          const fallbackClipDuration = assets.length === 1
            ? Math.max(1, Math.min(3600, Number(assets[0]!.durationMs ?? 10000) / 1000))
            : Math.min(5, 30 / assets.length);
          const clipDurations = assets.map((_, index) => {
            const scene = scenes[index] as { durationSeconds?: number } | undefined;
            const requested = Number(scene?.durationSeconds);
            return Number.isFinite(requested) && requested >= 1.0 && requested <= 60
              ? requested
              : fallbackClipDuration;
          });
          const transitionFor = (index: number) => {
            const scene = scenes[index] as { transition_id?: string; transition_duration?: number } | undefined;
            const id = typeof scene?.transition_id === "string" ? scene.transition_id : "fade";
            const filter = ({ fade: "fade", dissolve: "dissolve", wipe_left: "wipeleft", wipe_right: "wiperight", zoom_in: "zoomin", cut: "fade" } as Record<string, string>)[id] || "fade";
            const duration = id === "cut" ? 0 : Math.max(0.05, Math.min(XFADE.duration, Number(scene?.transition_duration) || XFADE.duration));
            return { id, filter, duration };
          };
          const transitionDurations = assets.slice(1).map((_, index) => transitionFor(index + 1).duration);
          const totalDuration = clipDurations.reduce((sum, duration) => sum + duration, 0) - transitionDurations.reduce((sum, duration) => sum + duration, 0);
          const args = ["-y", "-threads", "2"];

          for (let index = 0; index < assets.length; index += 1) {
            const duration = clipDurations[index]!;
            if (assets[index]!.mediaType === "image") args.push("-loop", "1");
            else args.push("-stream_loop", "-1");
            args.push("-t", duration.toFixed(3), "-i", assetPaths[index]!);
          }

          const renderFps = job.mode === "image-film" ? 24 : 30;
          const baseVideoFilter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${renderFps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS`;
          const filterParts: string[] = [];
          for (let index = 0; index < assets.length; index += 1) {
            filterParts.push(`[${index}:v]${baseVideoFilter}[v${index}]`);
          }

          let currentLabel = "v0";
          let currentDuration = clipDurations[0]!;
          for (let index = 1; index < assets.length; index += 1) {
            const nextLabel = `vx${index}`;
            const transition = transitionFor(index);
            if (transition.duration === 0) {
              filterParts.push(`[${currentLabel}][v${index}]concat=n=2:v=1:a=0[${nextLabel}]`);
            } else {
              const offset = Math.max(0, currentDuration - transition.duration);
              filterParts.push(`[${currentLabel}][v${index}]xfade=transition=${transition.filter}:duration=${transition.duration.toFixed(3)}:offset=${offset.toFixed(3)}[${nextLabel}]`);
            }
            currentLabel = nextLabel;
            currentDuration += clipDurations[index]! - transition.duration;
          }

          filterParts.push(`[${currentLabel}]${subtitleFilterText || "null"}[vout]`);

          let nextInputIndex = assets.length;
          const audioLabels: string[] = [];
          if (voiceTrackPath) {
            const voiceIndex = nextInputIndex++;
            args.push("-i", voiceTrackPath);
            filterParts.push(`[${voiceIndex}:a]atrim=duration=${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS,apad=pad_dur=${totalDuration.toFixed(3)}[voice]`);
            audioLabels.push("[voice]");
          }
          if (selectedBgm?.bgmPath) {
            const bgmIndex = nextInputIndex++;
            args.push("-stream_loop", "-1", "-i", selectedBgm.bgmPath);
            const duckFilter = buildDuckFilter(voiceIntervals, BGM.baseVol, BGM.duckVol)
              .replace("[bgm]", `[${bgmIndex}:a]`)
              .replace("[bgmout]", "[bgmduck]");
            const fadeOutStart = Math.max(0, totalDuration - 0.7);
            filterParts.push(`${duckFilter};[bgmduck]atrim=duration=${totalDuration.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.7[bgmout]`);
            audioLabels.push("[bgmout]");
          }
          if (audioLabels.length === 2) {
            filterParts.push(`${audioLabels.join("")}amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`);
          } else if (audioLabels.length === 1) {
            filterParts.push(`${audioLabels[0]}anull[aout]`);
          }

          args.push(
            "-filter_complex", filterParts.join(";"),
            "-map", "[vout]",
            ...(audioLabels.length ? ["-map", "[aout]", "-c:a", "aac", "-b:a", "160k"] : ["-an"]),
            "-t", totalDuration.toFixed(3),
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-crf", "20",
            "-r", String(renderFps),
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            tempOutput
          );

          const ffmpegStartedAt = Date.now();
          await new Promise<void>((resolve, reject) => {
            const proc = spawn(ffmpegCmd, args, { windowsHide: true });
            let stderr = "";
            proc.stderr?.setEncoding("utf8");
            proc.stderr?.on("data", (chunk: string) => {
              stderr = (stderr + chunk).slice(-6000);
            });
            const timer = setTimeout(() => {
              proc.kill("SIGKILL");
              reject(new Error("FFmpeg render process timed out"));
            }, timeoutMs);

            proc.on("error", (err) => {
              clearTimeout(timer);
              reject(err);
            });
            proc.on("close", (code) => {
              clearTimeout(timer);
              if (code === 0) resolve();
              else reject(new Error(`FFmpeg exited with error code ${code}: ${stderr}`));
            });
          });

          ffmpegDurationMs = Date.now() - ffmpegStartedAt;
          const stored = await options.storage.putFile(outputKey, tempOutput);
          return {
            storageKey: outputKey,
            mimeType: "video/mp4",
            sizeBytes: stored.sizeBytes,
            durationMs: Math.round(totalDuration * 1000),
            width,
            height,
            ttsDurationMs,
            ffmpegDurationMs,
          };
        } finally {
          await rm(tempOutput, { force: true }).catch(() => undefined);
          if (ttsWorkDir) await rm(ttsWorkDir, { recursive: true, force: true }).catch(() => undefined);
        }
      } else {
        throw new Error("FFMPEG_UNAVAILABLE: refusing to publish a placeholder file as a finished video");
      }
    },
  };
}

