import path from "node:path";
import { access } from "node:fs/promises";
import { createProductionEngineRegistry, type ProductionEngine } from "./engine-registry.js";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { composeStoryboard, runKeepOriginalAsr } from "@jansee/video-creator";
// @ts-expect-error video-creator exposes its reusable fixed-interval slicer
import { prepareSlicer, videoDurationSec } from "@jansee/video-creator/video/slicer.js";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { appendEndingTail } from "@jansee/ending-kit";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { renderIntroPng, composePureCover } from "@jansee/intro-kit";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { selectBgmByEmotion } from "@jansee/audio-kit/bgm.js";
import { probeVideoSize } from "@jansee/ffmpeg-kit/probe.mjs";
// @ts-expect-error speech-cut workspace package exposes JavaScript runtime functions
import { composeSpeechcut } from "@jansee/speech-cut";

function sceneForPrompt(prompt: string): "sell" | "local" | "personal" {
  if (prompt.includes("quick-cut")) return "personal";
  if (/门店|餐饮|实体|到店|线下|店铺|本地生活/.test(prompt)) return "local";
  if (/个人|口播|自媒体|博主|创作者|个人品牌/.test(prompt)) return "personal";
  return "sell";
}

export function explicitlyDisabled(prompt: string, terms: string): boolean {
  const stop = "(?:不要|不需要|不加|取消|去掉|关闭|省略|无需)";
  // Respect sentence boundaries: “保留结尾，不需要字幕” must not disable the ending.
  const bridge = "[^，。；！？,;.!?]{0,6}";
  return new RegExp(`(?:${stop})${bridge}(?:${terms})|(?:${terms})${bridge}(?:${stop})`, "i").test(prompt);
}

/** A user's explicit opt-out always wins; otherwise honor the structured DirectorPlan. */
export function packagingEnabled(value: unknown, prompt: string, terms: string): boolean {
  return value !== false && !explicitlyDisabled(prompt, terms);
}

function canvasFor(aspectRatio: string) {
  switch (aspectRatio) {
    case "16:9": return { width: 1920, height: 1080 };
    case "1:1": return { width: 1080, height: 1080 };
    case "4:3": return { width: 1440, height: 1080 };
    default: return { width: 1080, height: 1920 };
  }
}

const storyboardEngine: ProductionEngine = {
  id: "storyboard",
  async execute(context) {
    const plan = context.directorPlan;
    const packaging = plan.packaging && typeof plan.packaging === "object"
      ? plan.packaging as Record<string, unknown>
      : {};
    const videoAssets = context.assets.filter((asset) => asset.mediaType === "video");
    const speechCut = plan.operation === "speech-cut";
    const keepOriginal = plan.operation === "keep-original" || speechCut || plan.keepOriginalAudio === true;
    const isSliced = plan.operation === "video-slice";
    if (videoAssets.length < (keepOriginal || isSliced ? 1 : 2)) throw new Error(keepOriginal || isSliced ? "VIDEO_EDIT_REQUIRES_ONE_VIDEO" : "STORYBOARD_REQUIRES_TWO_VIDEOS");
    if (context.aspectRatio !== "9:16" && context.aspectRatio !== "16:9" && context.aspectRatio !== "1:1" && context.aspectRatio !== "4:3") {
      throw new Error("STORYBOARD_ASPECT_RATIO_UNSUPPORTED");
    }
    const warnings: string[] = [];
    const narration = typeof plan.narration === "string" ? plan.narration.trim() : "";
    const isTtsMode = Boolean(narration && !keepOriginal);
    if (!keepOriginal && !isTtsMode) throw new Error("DIRECTOR_NARRATION_REQUIRED: 完整成片需要旁白，或由导演明确选择保留原声");

    let shotLines: string[] = [];
    const shotSources: Array<{ mediaType: "video"; file: string }> = [];
    if (isSliced) {
      const sliceSeconds = Number(plan.sliceSeconds ?? 20);
      if (!Number.isInteger(sliceSeconds) || sliceSeconds < 5 || sliceSeconds > 120) {
        throw new Error("VIDEO_SLICE_INTERVAL_INVALID: segment interval must be 5 to 120 seconds");
      }
      let totalSegments = 0;
      for (let index = 0; index < videoAssets.length; index += 1) {
        const asset = videoAssets[index]!;
        const source = await context.storage.getFilePath(asset.storageKey, { tempDir: context.taskDir });
        const duration = videoDurationSec(source);
        if (!Number.isFinite(duration) || duration <= 0 || duration > 20 * 60) {
          throw new Error("VIDEO_SLICE_DURATION_UNSUPPORTED: each source video must be between 0 and 20 minutes");
        }
        totalSegments += Math.ceil(duration / sliceSeconds);
        if (totalSegments > 20) {
          throw new Error("VIDEO_SLICE_TOO_MANY: maximum 20 storyboard segments per job; increase the segment interval");
        }
        const prepared = await prepareSlicer({
          taskDir: path.join(context.taskDir, `slicer-${index + 1}`),
          videoFile: source,
          segSec: sliceSeconds,
          transcribe: false,
          onProgress: context.onProgress,
        });
        shotSources.push(...prepared.segments.map((segment: { file: string }) => ({
          mediaType: "video" as const,
          file: segment.file,
        })));
      }
    } else {
      shotSources.push(...await Promise.all(videoAssets.map(async (asset) => ({
        mediaType: "video" as const,
        file: await context.storage.getFilePath(asset.storageKey, { tempDir: context.taskDir }),
      }))));
    }

    if (isTtsMode) {
      const sentences = narration.split(/(?<=[。！？；，、])/).map((part) => part.trim()).filter(Boolean);
      while (sentences.length < shotSources.length) {
        const longestIndex = sentences.reduce((best, part, index) => part.length > (sentences[best] || "").length ? index : best, 0);
        const longest = sentences[longestIndex] || narration;
        const splitAt = Math.max(1, Math.floor(longest.length / 2));
        sentences.splice(longestIndex, 1, longest.slice(0, splitAt), longest.slice(splitAt));
      }
      shotLines = Array.from({ length: shotSources.length }, (_, index) => {
        const start = Math.floor(index * sentences.length / shotSources.length);
        const end = Math.floor((index + 1) * sentences.length / shotSources.length);
        return sentences.slice(start, Math.max(start + 1, end)).join("");
      });
    }

    const shots = shotSources.map((source, idx) => ({
      mediaType: source.mediaType,
      file: source.file,
      text: shotLines[idx] || "",
    }));

    if (speechCut) {
      if (context.directorPlan._serverValidatedSpeechCut !== true || !context.directorPlan.speechCut || typeof context.directorPlan.speechCut !== "object") {
        throw new Error("SPEECH_CUT_PLAN_NOT_SERVER_VALIDATED");
      }
      const saved = context.directorPlan.speechCut as Record<string, unknown>;
      const words = Array.isArray(saved.words) ? saved.words : [];
      const selected = Array.isArray(saved.selectedSuggestions) ? saved.selectedSuggestions as Array<Record<string, unknown>> : [];
      if (!words.length) throw new Error("SPEECH_CUT_WORDS_MISSING");
      const wordEntries = words as Array<{ start: number; end: number }>;
      const deletedStarts = new Set(wordEntries.filter((word) => selected.some((item) => item.reason !== "pause" && Number(word.start) < Number(item.end) && Number(word.end) > Number(item.start))).map((word) => Number(word.start)));
      const pauseCuts = selected.filter((item) => item.reason === "pause").map((item) => ({ start: Number(item.start), end: Number(item.end) })).filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start);
      const subtitlesEnabled = packagingEnabled(packaging.subtitles, context.prompt, "字幕");
      const bgmEnabled = packagingEnabled(packaging.bgm, context.prompt, "背景音乐|BGM|配乐|音乐");
      const canvas = canvasFor(context.aspectRatio);
      const introPath = path.join(context.taskDir, "intro.png");
      let introFile: string | undefined;
      const effectiveSite = typeof plan.site === "string" && plan.site.trim() ? plan.site.trim() : "JANSEE";
      if (packagingEnabled(packaging.intro, context.prompt, "开场|片头") && plan.intro_template_id !== "none") {
        try {
          renderIntroPng({
            title: String(plan.title || "JANSEE"),
            brandEn: "JANSEE",
            site: "JANSEE",
            note: String(plan.note || "AI DIRECTOR"),
            idx: "JANSEE FILM",
            width: canvas.width,
            height: canvas.height,
            outPath: introPath,
          });
          await access(introPath);
          introFile = introPath;
        } catch (error) {
          warnings.push(`INTRO_UNAVAILABLE: ${error instanceof Error ? error.message.slice(0, 180) : String(error).slice(0, 180)}`);
        }
      }
      const composed = await composeSpeechcut({
        videoFile: shots[0]!.file,
        taskDir: context.taskDir,
        style: packagingEnabled(packaging.transition, context.prompt, "转场|过渡") ? plan.style : "cut",
        words,
        deletedStarts,
        durationSec: Number(saved.durationSec),
        pauseCuts,
        introFile,
        subtitlesEnabled,
        bgmEnabled,
      });
      // 合规收束卡是交付硬约束；CTA 文案可变，但不能省略结尾收束。
      const endingEnabled = packagingEnabled(packaging.ending, context.prompt, "结尾|片尾");
      const tailed = endingEnabled ? await appendEndingTail({
          workDir: context.taskDir,
          videoFile: composed.finalPath,
          outPath: path.join(context.taskDir, "final_with_ending.mp4"),
          taskId: context.jobId,
          scene: sceneForPrompt(context.prompt),
          brandZh: "简兮",
          brandEn: "JANSEE",
        }) : null;
      if (endingEnabled && !tailed) warnings.push("ENDING_UNAVAILABLE: 片尾卡生成失败，已保留主体成片");
      const outputPath = tailed?.output || composed.finalPath;
      const size = probeVideoSize(outputPath);
      return {
        outputPath,
        durationMs: Math.round(Number((tailed?.durationSec || composed.durationSec) * 1000)),
        width: size?.width || canvas.width,
        height: size?.height || canvas.height,
        warnings,
        subtitleTimeline: subtitlesEnabled ? (composed.subtitleTimeline ?? []) : [],
      };
    }

    // 原声保留模式使用本地 Whisper 提取原片字幕；TTS 配音模式由分镜内核根据台词自动生成字幕。
    const subtitlesEnabled = packagingEnabled(packaging.subtitles, context.prompt, "字幕");
    const ttsConfigured = Boolean(process.env.JX_TTS_TENCENT_SECRET_ID && process.env.JX_TTS_TENCENT_SECRET_KEY);
    const autoMode = !keepOriginal && rawNarration && (ttsConfigured || process.env.NODE_ENV === "production") ? "tts" : "asr";
    const subtitles = !subtitlesEnabled || autoMode === "tts"
      ? shots.map(() => ({ words: [], deleted: [], finalText: "" }))
      : await Promise.all(shots.map(async (shot, index) => {
          try {
            const asr = await runKeepOriginalAsr(shot.file, path.join(context.taskDir, `asr-${index + 1}`));
            return { words: asr.words, deleted: [], finalText: asr.text };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn("[jansee-director] local ASR unavailable; original audio will be preserved without captions for shot", index + 1, message);
            warnings.push(`ASR_UNAVAILABLE_SHOT_${index + 1}: ${message.slice(0, 180)}`);
            return { words: [], deleted: [], finalText: "" };
          }
        }));

    const emotion = String(plan.bgm_emotion || "warm");
    let bgmPath = "";
    if (packagingEnabled(packaging.bgm, context.prompt, "背景音乐|BGM|配乐")) {
      try {
        const picked = await selectBgmByEmotion(emotion, []);
        if (picked?.bgmPath) bgmPath = picked.bgmPath;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn("[jansee-director] BGM selection unavailable", message);
        warnings.push(`BGM_UNAVAILABLE: ${message.slice(0, 180)}`);
      }
    }

    const canvas = canvasFor(context.aspectRatio);
    const introPath = path.join(context.taskDir, "intro.png");
    let introFile: string | undefined;
    const effectiveSite = typeof plan.site === "string" && plan.site.trim() ? plan.site.trim() : "JANSEE";
    if (packagingEnabled(packaging.intro, context.prompt, "开场|片头") && plan.intro_template_id !== "none") {
      try {
        renderIntroPng({
          title: String(plan.title || "JANSEE"),
          brandEn: "JANSEE",
          site: "JANSEE",
          note: typeof plan.note === "string" && plan.note.trim() ? plan.note.trim().slice(0, 24) : "AI DIRECTOR",
          idx: "JANSEE FILM",
          width: canvas.width,
          height: canvas.height,
          outPath: introPath,
        });
        await access(introPath);
        introFile = introPath;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn("[jansee-director] storyboard intro generation unavailable", message);
        warnings.push(`INTRO_UNAVAILABLE: ${message.slice(0, 180)}`);
      }
    }

    const voiceId = typeof plan.voice_id === "string" && /^\d{4,9}$/.test(plan.voice_id) ? plan.voice_id : "";
    const speechSpeed = typeof plan.speech_speed === "number" ? plan.speech_speed : NaN;
    if (autoMode === "tts" && (!voiceId || !Number.isFinite(speechSpeed) || speechSpeed < 0.85 || speechSpeed > 1.25)) {
      throw new Error("DIRECTOR_VOICE_SPEED_REQUIRED: 分镜导演方案必须明确提供有效腾讯音色和语速");
    }
    console.info(`[VideoEngine-分镜 | 任务:${context.jobId.slice(0, 8)}] 开始分镜合成 (镜头数=${shots.length}, 音色=${voiceId}, 语速=${speechSpeed})`);
    const result = await composeStoryboard({
      taskDir: context.taskDir,
      shots,
      transitionStyle: packagingEnabled(packaging.transition, context.prompt, "转场|过渡") ? plan.style : "cut",
      autoMode: isTtsMode ? "tts" : "asr",
      voiceId,
      speed: speechSpeed,
      bgmPath,
      subtitles,
      introFile,
      aspectRatio: context.aspectRatio,
      keepOriginalAudio: keepOriginal,
    });

    const endingEnabled = packagingEnabled(packaging.ending, context.prompt, "结尾|片尾");
    const tailed = endingEnabled ? await appendEndingTail({
          workDir: context.taskDir,
          videoFile: result.output,
          outPath: path.join(context.taskDir, "final_with_ending.mp4"),
          taskId: context.jobId,
          scene: sceneForPrompt(context.prompt),
          brandZh: "简兮",
          brandEn: "JANSEE",
        }) : null;
    if (endingEnabled && !tailed) {
      warnings.push("ENDING_UNAVAILABLE: 片尾卡生成失败，已保留主体成片");
    }
    const outputPath = tailed?.output || result.output;
    const size = probeVideoSize(outputPath);

    // 纯净宣发封面海报：基于首镜原视频纯净原画 + 开场排版设计 + 100%纯黑羽化遮罩，绝不含台词字幕与AI标识
    let coverStorageKey: string | undefined;
    if (packagingEnabled(packaging.cover, context.prompt, "封面|海报")) {
      const coverPath = path.join(context.taskDir, "cover.jpg");
      try {
        // 设计卡视觉主标题：坚决只取 plan.title（4~6字极简主标），严禁取发布引流长句 cover_title
        const introTitle = String(
          plan.title ||
          plan.intro_title ||
          "JANSEE FILM"
        ).trim();
        const introEn = String(plan.intro_en || plan.site || "JANSEE FILM").trim();
        // 设计卡点睛副标：优先取 plan.note（6~16字调性短句），严禁取几百字的 concept
        const introNote = String(plan.note || plan.intro_note || "一席留白 · 静待亲临").trim();
        await composePureCover({
          bgSource: shots[0]!.file,
          title: introTitle,
          brandEn: introEn,
          site: introEn,
          note: introNote,
          idx: `NO. 01 / ${String(shots.length).padStart(2, "0")} SHOTS`,
          width: size?.width || canvas.width,
          height: size?.height || canvas.height,
          outPath: coverPath,
          captureSec: 1.0,
        });
        const key = `users/${context.userId}/covers/${context.jobId}`;
        await context.storage.putFile(key, coverPath);
        coverStorageKey = key;
      } catch (covErr) {
        console.warn("[storyboard] 纯净封面海报生成异常(非阻断):", covErr);
      }
    }

    return {
      outputPath,
      durationMs: Math.round(Number(tailed?.durationSec || result.durationSec || 0) * 1000),
      width: size?.width || 1080,
      height: size?.height || 1920,
      warnings,
      ...(coverStorageKey ? { coverStorageKey } : {}),
    };
  },
};

function createRendererEngine(id: "image-film" | "video-dub"): ProductionEngine {
  return {
    id,
    async execute(context) {
      console.info(`[VideoEngine-${id} | 任务:${context.jobId.slice(0, 8)}] 引擎开始执行渲染...`);
      const job = { ...context.job, directorPlan: context.directorPlan };
      const rendered = await context.renderer.render(job, [...context.assets], context.onProgress);
      return {
        storageKey: rendered.storageKey,
        sizeBytes: rendered.sizeBytes,
        ...(rendered.mimeType === "video/mp4" ? { mimeType: "video/mp4" as const } : {}),
        durationMs: rendered.durationMs,
        width: rendered.width,
        height: rendered.height,
        ...(rendered.ttsDurationMs !== undefined ? { ttsDurationMs: rendered.ttsDurationMs } : {}),
        ...(rendered.ffmpegDurationMs !== undefined ? { ffmpegDurationMs: rendered.ffmpegDurationMs } : {}),
        ...(rendered.coverStorageKey ? { coverStorageKey: rendered.coverStorageKey } : {}),
      };
    },
  };
}

export function createDefaultProductionEngineRegistry() {
  return createProductionEngineRegistry([
    createRendererEngine("image-film"),
    createRendererEngine("video-dub"),
    storyboardEngine,
  ]);
}
