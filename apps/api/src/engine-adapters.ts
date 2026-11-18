import path from "node:path";
import { access } from "node:fs/promises";
import { createProductionEngineRegistry, type ProductionEngine } from "./engine-registry.js";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { composeStoryboard, runKeepOriginalAsr } from "@jansee/video-creator";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { appendEndingTail } from "@jansee/ending-kit";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { renderIntroPng } from "@jansee/intro-kit";
// @ts-expect-error workspace package is JavaScript with runtime exports
import { selectBgmByEmotion } from "@jansee/audio-kit/bgm.js";
import { probeVideoSize } from "@jansee/ffmpeg-kit/probe.mjs";
// @ts-expect-error speech-cut workspace package exposes JavaScript runtime functions
import { composeSpeechcut } from "@jansee/speech-cut";

function sceneForPrompt(prompt: string): "sell" | "local" | "personal" {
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
    const keepOriginal = plan.operation === "keep-original" || speechCut;
    if (videoAssets.length < (keepOriginal ? 1 : 2)) throw new Error(keepOriginal ? "KEEP_ORIGINAL_REQUIRES_ONE_VIDEO" : "STORYBOARD_REQUIRES_TWO_VIDEOS");
    if (context.aspectRatio !== "9:16" && context.aspectRatio !== "16:9" && context.aspectRatio !== "1:1" && context.aspectRatio !== "4:3") {
      throw new Error("STORYBOARD_ASPECT_RATIO_UNSUPPORTED");
    }
    const warnings: string[] = [];
    const rawNarration = typeof plan.narration === "string" ? plan.narration.trim() : "";
    const scenesList = Array.isArray(plan.scenes) ? (plan.scenes as Array<Record<string, unknown>>) : [];
    const shotsList = Array.isArray(plan.shots) ? (plan.shots as Array<Record<string, unknown>>) : [];
    let shotTexts: string[] = [];
    if (!keepOriginal) {
      // 优先采用 LLM 导演规划的每镜台词，绝不无故重切覆盖
      if (shotsList.length >= videoAssets.length && shotsList.some((s) => typeof s?.line === "string" && s.line.trim())) {
        shotTexts = videoAssets.map((_, i) => typeof shotsList[i]?.line === "string" ? String(shotsList[i]!.line).trim() : "");
      } else if (scenesList.length >= videoAssets.length && scenesList.some((s) => typeof s?.description === "string" && s.description.trim())) {
        shotTexts = videoAssets.map((_, i) => typeof scenesList[i]?.description === "string" ? String(scenesList[i]!.description).trim() : "");
      } else if (rawNarration) {
        const sentences = rawNarration.split(/(?<=[。！？；，、])/).map((part) => part.trim()).filter(Boolean);
        while (sentences.length < videoAssets.length) {
          const longestIndex = sentences.reduce((best, part, index) => part.length > sentences[best]!.length ? index : best, 0);
          const longest = sentences[longestIndex] || rawNarration;
          const splitAt = Math.max(1, Math.floor(longest.length / 2));
          sentences.splice(longestIndex, 1, longest.slice(0, splitAt), longest.slice(splitAt));
        }
        shotTexts = Array.from({ length: videoAssets.length }, (_, index) => {
          const start = Math.floor(index * sentences.length / videoAssets.length);
          const end = Math.floor((index + 1) * sentences.length / videoAssets.length);
          return sentences.slice(start, Math.max(start + 1, end)).join("");
        });
      }
    }

    const shots = await Promise.all(videoAssets.map(async (asset, index) => ({
      mediaType: "video" as const,
      file: await context.storage.getFilePath(asset.storageKey),
      text: shotTexts[index] || "",
    })));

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
            brandEn: effectiveSite,
            site: effectiveSite,
            note: typeof plan.note === "string" && plan.note.trim() ? plan.note.trim().slice(0, 24) : "AI DIRECTOR",
            fontId: typeof plan.font_id === "string" ? plan.font_id : undefined,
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
        words,
        deletedStarts,
        durationSec: Number(saved.durationSec),
        pauseCuts,
        introFile,
        subtitlesEnabled,
        bgmEnabled,
      });
      const endingEnabled = packagingEnabled(packaging.ending, context.prompt, "结尾|片尾") && plan.ending_template_id !== "none";
      let tailed: { output: string; durationSec: number } | null = null;
      if (endingEnabled) {
        tailed = await appendEndingTail({
          workDir: context.taskDir,
          videoFile: composed.finalPath,
          outPath: path.join(context.taskDir, "final_with_ending.mp4"),
          taskId: context.jobId,
          scene: sceneForPrompt(context.prompt),
          brandZh: typeof plan.title === "string" && plan.title.trim() ? plan.title.trim().slice(0, 24) : "简兮",
          brandEn: effectiveSite,
          endingId: typeof plan.ending_id === "string" && plan.ending_id.trim() ? plan.ending_id.trim() : undefined,
        });
        if (!tailed) warnings.push("ENDING_UNAVAILABLE: 片尾卡生成失败，已保留主体成片");
      }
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
          brandEn: effectiveSite,
          site: effectiveSite,
          note: typeof plan.note === "string" && plan.note.trim() ? plan.note.trim().slice(0, 24) : "AI DIRECTOR",
          fontId: typeof plan.font_id === "string" ? plan.font_id : undefined,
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
    const result = await composeStoryboard({
      taskDir: context.taskDir,
      shots,
      autoMode,
      voiceId: voiceId || "403010",
      speed: Number.isFinite(speechSpeed) ? speechSpeed : 1.0,
      bgmPath,
      subtitles,
      introFile,
      aspectRatio: context.aspectRatio,
      subtitlesEnabled,
    });

    const endingEnabled = packagingEnabled(packaging.ending, context.prompt, "结尾|片尾") && plan.ending_template_id !== "none";
    let tailed: { output: string; durationSec: number } | null = null;
    if (endingEnabled) {
      tailed = await appendEndingTail({
        workDir: context.taskDir,
        videoFile: result.output,
        outPath: path.join(context.taskDir, "final_with_ending.mp4"),
        taskId: context.jobId,
        scene: sceneForPrompt(context.prompt),
        brandZh: typeof plan.title === "string" && plan.title.trim() ? plan.title.trim().slice(0, 24) : "简兮",
        brandEn: effectiveSite,
        endingId: typeof plan.ending_id === "string" && plan.ending_id.trim() ? plan.ending_id.trim() : undefined,
      });
      if (!tailed) {
        warnings.push("ENDING_UNAVAILABLE: 片尾卡生成失败，已保留主体成片");
      }
    }
    const outputPath = tailed?.output || result.output;
    const size = probeVideoSize(outputPath);
    return {
      outputPath,
      durationMs: Math.round(Number(tailed?.durationSec || result.durationSec || 0) * 1000),
      width: size?.width || 1080,
      height: size?.height || 1920,
      warnings,
    };
  },
};

function createRendererEngine(id: "image-film" | "video-dub"): ProductionEngine {
  return {
    id,
    async execute(context) {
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
