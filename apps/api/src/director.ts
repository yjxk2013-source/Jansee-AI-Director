import { z } from "zod";
import { randomInt } from "node:crypto";
import type { CreationMode } from "@jansee/contracts";
import { detectUserVoiceIntent, getAvailableTencentVoiceCandidates, isTencentVoiceAvailable } from "@jansee/tts-kit";
import { buildDirectorSystemPrompt, buildDirectorUserPrompt, resolveDirectorRoute, type DirectorRouteResolution } from "./prompt-assembly.js";

export const AssetInputSchema = z.object({
  name: z.string().trim().min(1).max(180),
  kind: z.enum(["image", "video"]),
  size: z.number().int().positive().max(200 * 1024 * 1024),
}).strict();
export type AssetInput = z.infer<typeof AssetInputSchema>;

export const DirectorPlanRequestSchema = z.object({
  mode: z.enum(["image-film", "video-dub", "storyboard"]),
  prompt: z.string().trim().min(1).max(2_000),
  aspectRatio: z.enum(["9:16", "16:9", "1:1", "4:3"]).default("9:16"),
  assetIds: z.array(z.string().uuid()).min(1).max(9)
    .refine((ids) => new Set(ids).size === ids.length, "素材不能重复")
    .optional(),
  assets: z.array(AssetInputSchema).min(1).max(9).optional(),
}).strict().superRefine((value, context) => {
  if (!value.assetIds && !value.assets) {
    context.addIssue({ code: "custom", message: "必须提供 assetIds 或 assets 素材信息" });
    return;
  }
  const count = value.assetIds ? value.assetIds.length : value.assets!.length;
  if (value.mode === "video-dub" && count !== 1) {
    context.addIssue({ code: "custom", path: [value.assetIds ? "assetIds" : "assets"], message: "视频配音只接受一个视频" });
  }
  if (value.mode === "storyboard" && count < 2) {
    context.addIssue({ code: "custom", path: [value.assetIds ? "assetIds" : "assets"], message: "分镜成片至少需要两个视频" });
  }
  if (value.assets) {
    const kinds = new Set(value.assets.map((asset) => asset.kind));
    if (kinds.size !== 1) context.addIssue({ code: "custom", path: ["assets"], message: "一次创作只能使用同一类素材" });
    if (value.mode === "image-film" && value.assets.some((asset) => asset.kind !== "image")) {
      context.addIssue({ code: "custom", path: ["assets"], message: "图片成片只接受图片素材" });
    }
    if (value.mode !== "image-film" && value.assets.some((asset) => asset.kind !== "video")) {
      context.addIssue({ code: "custom", path: ["assets"], message: "视频创作只接受视频素材" });
    }
  }
});

export type DirectorPlanRequest = z.infer<typeof DirectorPlanRequestSchema>;

export interface DirectorPlanResolvedInput {
  mode: CreationMode;
  prompt: string;
  aspectRatio: "9:16" | "16:9" | "1:1" | "4:3";
  assets: Array<{
    assetIndex?: number;
    name?: string;
    kind: "image" | "video";
    size?: number;
    durationSeconds?: number;
    width?: number;
    height?: number;
    hasAudio?: boolean;
  }>;
}

export const DirectorPlanSchema = z.object({
  operation: z.enum(["standard", "video-slice", "keep-original"]).default("standard"),
  sliceSeconds: z.number().int().min(5).max(120).default(20),
  timeRanges: z.array(z.object({
    start: z.number().min(0),
    end: z.number().min(0),
  })).optional(),
  concatRanges: z.boolean().optional(),
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(120).optional(),
  site: z.string().trim().max(100).optional(),
  layout_id: z.string().trim().max(100).optional(),
  pairing_id: z.string().trim().max(100).optional(),
  ending_id: z.string().trim().max(100).optional(),
  climax_index: z.number().int().min(1).max(24).optional(),
  concept: z.string().trim().max(2000).optional().default("基于简兮成熟 AI 导演引擎，选用官方推荐风格叙事"),
  durationSeconds: z.number().positive().max(3600),
  narration: z.string().trim().max(3000).optional(),
  note: z.string().trim().max(100).optional(),
  end_line: z.string().trim().max(200).optional(),
  shots: z.array(z.object({
    asset: z.number().int().positive().optional(),
    line: z.string().trim().max(500).optional(),
    motion: z.string().trim().max(100).optional(),
    transition_id: z.string().trim().max(100).optional(),
    transition_duration: z.number().min(0).max(2).optional(),
    pause_after: z.number().min(0).max(10).optional(),
    side_typo: z.string().trim().max(100).optional(),
    climax: z.boolean().optional(),
  }).passthrough()).optional(),
  scenes: z.array(z.object({
    order: z.number().int().positive().optional(),
    description: z.string().trim().max(500).optional(),
    durationSeconds: z.number().positive().max(3600).optional(),
    side_typo: z.string().trim().max(100).optional(),
    motion: z.string().trim().max(100).optional(),
    transition_id: z.string().trim().max(100).optional(),
    transition_duration: z.number().min(0).max(2).optional(),
    line: z.string().trim().max(500).optional(),
    pause_after: z.number().min(0).max(10).optional(),
  }).passthrough()).min(1).max(24),
  style: z.string().trim().max(200).optional().default("简兮商业视觉流"),
  soundtrack: z.string().trim().max(200).optional().default("情绪曲目匹配商业视觉风格"),
  intro_template_id: z.string().trim().max(100).optional(),
  font_id: z.string().trim().max(100).optional(),
  subtitle_style_id: z.string().trim().max(100).optional(),
  anchor: z.string().trim().max(100).optional(),
  voice_id: z.string().trim().regex(/^\d{4,9}$/, "voice_id 必须由导演明确选择腾讯云真实 VoiceType 数字 ID"),
  speech_speed: z.number().min(0.85).max(1.25),
  bgm_emotion: z.string().trim().max(100).default("warm"),
  publish: z.object({
    caption: z.string().max(2000).optional(),
    cover_title: z.string().max(300).optional(),
    pinned_comment: z.string().max(1000).optional(),
    post_time: z.string().max(200).optional(),
  }).passthrough().optional(),
  packaging: z.object({
    intro: z.boolean().default(true),
    ending: z.boolean().default(true),
    subtitles: z.boolean().default(true),
    bgm: z.boolean().default(true),
  }).default({ intro: true, ending: true, subtitles: true, bgm: true }),
  variant_type: z.string().trim().max(100).optional(),
}).passthrough().refine((data) => !("fps" in data), { message: "导演输出不得包含 fps 字段" });
export type DirectorPlan = z.infer<typeof DirectorPlanSchema>;

export interface DirectorModelAttempt {
  model: string;
  durationMs: number;
  ok: boolean;
  error?: string;
}

export interface DirectorProviderTelemetry {
  providerMode: "primary" | "fallback" | "heuristic" | "deterministic";
  requestedModel: string;
  selectedModel: string | null;
  modelsAttempted: string[];
  modelAttempts: DirectorModelAttempt[];
  fallbackUsed: boolean;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  usageAvailable: boolean;
  costUsageAvailable: boolean;
  scene: "online-ecommerce" | "physical-store" | "personal-creation" | "quick-cut";
  sceneSource: "user-selected" | "keyword-inferred";
  lockedVariant: string | null;
  anchorHit: boolean;
  variantMatched: boolean | null;
  failureReason?: string;
  voiceId?: string;
  voiceType?: number;
  voiceCandidateIds?: number[];
}

export interface DirectorPlanner {
  createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan>;
}

const SLICE_INTENT_TERMS = [
  String.fromCharCode(0x5207, 0x7247), // 切片
  String.fromCharCode(0x62c6, 0x6761), // 拆条
  String.fromCharCode(0x5206, 0x6bb5), // 分段
  String.fromCharCode(0x62c6, 0x5206), // 拆分
  String.fromCharCode(0x5206, 0x5272), // 分割
  String.fromCharCode(0x5207, 0x6bb5), // 切段
];
const KEEP_ORIGINAL_TERMS = [
  String.fromCharCode(0x4fdd, 0x7559, 0x539f, 0x58f0),
  String.fromCharCode(0x539f, 0x58f0, 0x4fdd, 0x7559),
  String.fromCharCode(0x4e0d, 0x8981, 0x914d, 0x97f3),
  String.fromCharCode(0x4e0d, 0x52a0, 0x914d, 0x97f3),
  String.fromCharCode(0x4e0d, 0x9700, 0x8981, 0x914d, 0x97f3),
  String.fromCharCode(0x539f, 0x58f0, 0x76f4, 0x51fa),
  String.fromCharCode(0x539f, 0x7247, 0x76f4, 0x51fa),
  // 口播原声自然语言表达
  "用我的声音", "用原声音频", "不用AI配音", "不用机器配音", "原汁原味", "原音直出",
  // 智能口播消卡顿与精剪
  "精剪", "口播精剪", "删语气词", "去语气词", "去停顿", "删停顿", "消停顿", "去空白",
  "剔除卡顿", "剪掉卡顿", "剪掉停顿", "去口误", "去废话", "剪掉重复",
];
function isVideoSliceRequest(prompt: string): boolean {
  if (explicitlyDisabled(prompt, "切片|拆条|分段|拆分|分割|切段|切成|分成|拆成|剪成|拆为|分为|多段|多条|多个视频|多个片段")) return false;
  if (SLICE_INTENT_TERMS.some((term) => prompt.includes(term))) return true;
  if (/(?:截取|切出|剪出|提取|截出|只留|留下).{0,6}(?:前|后)?\s*[0-9一二两三四五六七八九十百]+\s*秒/.test(prompt)) return true;
  const splitVerb = /切成|切出|分成|拆成|剪成|拆为|分为|每隔.{0,10}(?:切|截|分)|每\s*[0-9一二两三四五六七八九十]+\s*秒.{0,8}(?:输出|生成|剪|切|截)/.test(prompt);
  const multipleOutputs = /多段|多条|多个(?:视频|片段|短视频)|几段|几条|[0-9一二两三四五六七八九十]+\s*(?:个)?(?:段|条|短视频|视频)|每段|每条/.test(prompt);
  const interval = /(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.test(prompt);
  const perSegmentInterval = /每段\s*(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.test(prompt);
  const perSegmentDuration = /每段\s*(?:(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒|(?:[0-9]{1,2}|[一二两三四五六七八九十百]+|半)\s*分钟)/.test(prompt);
  return perSegmentDuration || perSegmentInterval || (splitVerb && (multipleOutputs || interval));
}
function isKeepOriginalRequest(prompt: string): boolean {
  if (explicitlyDisabled(prompt, "保留原声|原声直出|用我的声音|不用配音")) return false;
  return KEEP_ORIGINAL_TERMS.some((term) => prompt.includes(term)) ||
    /(?:保留|用|只要).{0,4}(?:原声|自己的声音|原音|原片声音)/.test(prompt) ||
    /(?:不用|不需要|不要|别用).{0,4}(?:配音|AI配音|机器配音|TTS)/.test(prompt) ||
    /(?:删|去|消除|剔除|剪掉).{0,4}(?:语气词|卡顿|停顿|空白|废话|口误|嗯啊)/.test(prompt);
}
function parseChineseNumber(value: string): number {
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let total = 0;
  let current = 0;
  for (const char of value) {
    if (char === "百") { total += (current || 1) * 100; current = 0; }
    else if (char === "十") { total += (current || 1) * 10; current = 0; }
    else current = digits[char] ?? 0;
  }
  return total + current;
}

export function parseCustomTimeRanges(prompt: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  // 匹配类似 "3-12秒", "3到12秒", "3~12s", "第3-12秒", "0:03-0:12", "01:20至02:30"
  // 1. 分:秒 格式匹配
  const timestampRegex = /(?:([0-9]{1,2}):([0-9]{2}))\s*[-~到至与和、,，\s]+\s*(?:([0-9]{1,2}):([0-9]{2}))/g;
  let match: RegExpExecArray | null;
  while ((match = timestampRegex.exec(prompt)) !== null) {
    const start = parseInt(match[1]!, 10) * 60 + parseInt(match[2]!, 10);
    const end = parseInt(match[3]!, 10) * 60 + parseInt(match[4]!, 10);
    if (end > start) {
      ranges.push({ start, end });
    }
  }

  // 2. 秒数区间匹配，如 "3-12秒", "18-32秒", "3到12s", "3~12" (当提示词带有秒/切出/剪出等上下文时)
  const secondRangeRegex = /(?:第)?\s*([0-9]{1,4})\s*(?:秒|s)?\s*[-~到至与和、,，\s]+\s*(?:第)?\s*([0-9]{1,4})\s*(?:秒|s)/gi;
  while ((match = secondRangeRegex.exec(prompt)) !== null) {
    const start = parseInt(match[1]!, 10);
    const end = parseInt(match[2]!, 10);
    if (end > start && !ranges.some((r) => r.start === start && r.end === end)) {
      ranges.push({ start, end });
    }
  }

  return ranges;
}

export function isDirectConcatRequest(prompt: string): boolean {
  return /(?:合并|拼起来|拼接|连成一段|串起来|直接拼|合在一起|接起来|缝合)/.test(prompt) &&
    !explicitlyDisabled(prompt, "合并|拼接|拼起来");
}

export function shouldConcatTimeRanges(prompt: string): boolean {
  return /(?:合并|拼起来|连成|连在一起|串成|接成一段|合为一段|整合成)/.test(prompt);
}

function parseSliceSeconds(prompt: string): number {
  const secondMatch = /([0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.exec(prompt);
  const minuteMatch = /([0-9]{1,2}|[一二两三四五六七八九十百]+|半)\s*分钟/.exec(prompt);
  let seconds = 20;
  if (secondMatch) seconds = /^[0-9]+$/.test(secondMatch[1]!) ? Number(secondMatch[1]) : parseChineseNumber(secondMatch[1]!);
  else if (minuteMatch) {
    const minutes = minuteMatch[1] === "半" ? 0.5 : /^[0-9]+$/.test(minuteMatch[1]!) ? Number(minuteMatch[1]) : parseChineseNumber(minuteMatch[1]!);
    seconds = minutes * 60;
  }
  return Math.max(5, Math.min(120, Math.round(seconds)));
}

/** 切片与保留原声是确定性剪辑决策，由本地规则直接产出方案，不消耗 LLM 调用（对齐 V2：切片口播不进大模型）。 */
export function resolveDeterministicOperation(mode: DirectorPlanResolvedInput["mode"], prompt: string): "video-slice" | "keep-original" | null {
  // 1. 用户显式在首页勾选了「一句话剪辑」（quick-cut）场景，直接判定为纯剪辑确定性直出，绝不调用 LLM
  if (/User-selected creation scene:\s*quick-cut/i.test(prompt) || prompt.includes("quick-cut")) {
    if (parseCustomTimeRanges(prompt).length > 0 || isVideoSliceRequest(prompt)) return "video-slice";
    return "keep-original";
  }

  // 2. 根据用户自然语言语义嗅探
  if (mode !== "image-film") {
    // 命中自然语言自定义时间段（如“3-12秒 18-32秒切出来”）或通用切片指令
    if (parseCustomTimeRanges(prompt).length > 0 || isVideoSliceRequest(prompt)) return "video-slice";
  }
  if (mode === "video-dub" && isKeepOriginalRequest(prompt)) return "keep-original";
  if (mode === "storyboard" && isDirectConcatRequest(prompt)) return "keep-original";
  return null;
}

const CANDIDATE_EMOTIONS = [
  "warm",
  "relaxed",
  "fresh",
  "cozy",
  "playful",
  "energetic",
  "calm_narrative",
  "inspirational",
  "tech_future",
  "luxury",
];

function explicitlyDisabled(prompt: string, terms: string): boolean {
  const stop = "(?:不要|不需要|不加|取消|去掉|关闭|省略|无需)";
  // 不跨逗号、句号等语义边界，避免“保留结尾，不需要字幕”误判成不要结尾。
  const bridge = "[^，。；！？,;.!?]{0,6}";
  return new RegExp(`(?:${stop})${bridge}(?:${terms})|(?:${terms})${bridge}(?:${stop})`, "i").test(prompt);
}

function fixUnescapedNewlinesInJson(jsonStr: string): string {
  let insideString = false;
  let escaped = false;
  let result = "";
  for (let i = 0; i < jsonStr.length; i++) {
    const char = jsonStr[i];
    if (escaped) { result += char; escaped = false; continue; }
    if (char === "\\") { escaped = true; result += char; continue; }
    if (char === '"') { insideString = !insideString; result += char; continue; }
    if (insideString) {
      if (char === "\n") { result += "\\n"; continue; }
      if (char === "\r") { result += "\\r"; continue; }
      if (char === "\t") { result += "\\t"; continue; }
    }
    result += char;
  }
  return result;
}

export function extractJsonFromLlmOutput(rawContent: string): Record<string, unknown> {
  if (typeof rawContent !== "string" || !rawContent.trim()) {
    throw new Error("Director provider returned no structured content");
  }
  // 1. 过滤思考链标签（如 <think>...</think>）
  let cleaned = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  // 2. 剥离 Markdown 代码块标记（包括前置空白或换行）
  cleaned = cleaned.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();

  // 3. 优先直接解析
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch (firstErr) {
    const sanitised = fixUnescapedNewlinesInJson(cleaned);
    try {
      return JSON.parse(sanitised) as Record<string, unknown>;
    } catch {}

    // 4. 贪婪提取最外层的 { ... }，剥离模型可能附带的自然语言前言后语
    const firstBrace = sanitised.indexOf("{");
    const lastBrace = sanitised.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const candidate = sanitised.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(candidate) as Record<string, unknown>;
      } catch {}
    }

    // 5. 应对尾部微小截断：尝试自动修补可能缺失的闭合符
    if (firstBrace !== -1) {
      const candidate = sanitised.slice(firstBrace);
      for (const suffix of ["}", "]}", "]}}", "\"}}", "\"]}}", "}\n}", "}\n}}"]) {
        try {
          return JSON.parse(candidate + suffix) as Record<string, unknown>;
        } catch {}
      }
    }

    throw firstErr;
  }
}

/**
 * Convert the capability-driven public contract to the worker's transitional
 * render contract. This is structural translation only: director-authored
 * copy, timing and physical choices are carried through unchanged.
 */
export function normalizeCapabilityDrivenPlan(parsed: Record<string, unknown>): void {
  const concept = parsed.director_concept;
  const storyboards = parsed.storyboards;
  if (!concept || typeof concept !== "object" || !Array.isArray(storyboards) || storyboards.length === 0) return;
  const conceptRecord = concept as Record<string, unknown>;
  const boards = storyboards as Array<unknown>;
  const scenes = boards.map((item, index) => {
    const board = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const materialIndex = Number(board.material_index ?? board.materialIndex ?? index);
    const order = Number.isInteger(materialIndex) && materialIndex >= 0 ? materialIndex + 1 : index + 1;
    const duration = Number(board.duration);
    const speech = typeof board.speech_text === "string" ? board.speech_text : typeof board.speechText === "string" ? board.speechText : "";
    const overlay = typeof board.overlay_text === "string" ? board.overlay_text : typeof board.overlayText === "string" ? board.overlayText : "";
    return {
      ...board,
      order,
      description: typeof board.description === "string" && board.description.trim() ? board.description : speech || overlay || `第 ${index + 1} 镜头`,
      line: speech,
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      ...(overlay ? { side_typo: overlay } : {}),
    };
  });
  parsed.scenes = scenes;
  parsed.shots = boards.map((item, index) => {
    const board = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const materialIndex = Number(board.material_index ?? board.materialIndex ?? index);
    return {
      ...board,
      asset: Number.isInteger(materialIndex) && materialIndex >= 0 ? materialIndex + 1 : index + 1,
      line: typeof board.speech_text === "string" ? board.speech_text : typeof board.speechText === "string" ? board.speechText : "",
    };
  });
  if (typeof parsed.title !== "string" || !parsed.title.trim()) {
    const firstOverlay = boards[0] && typeof boards[0] === "object" ? (boards[0] as Record<string, unknown>).overlay_text : null;
    parsed.title = typeof firstOverlay === "string" && firstOverlay.trim() ? firstOverlay.trim() : "导演作品";
  }
  if (typeof parsed.concept !== "string" || !parsed.concept.trim()) {
    parsed.concept = typeof conceptRecord.persona === "string" ? conceptRecord.persona : "由总导演自主设计的视听叙事";
  }
  for (const [source, target] of [["voice_id", "voice_id"], ["speech_speed", "speech_speed"], ["bgm_emotion", "bgm_emotion"]] as const) {
    if (parsed[target] === undefined && conceptRecord[source] !== undefined) parsed[target] = conceptRecord[source];
  }
  if (typeof parsed.durationSeconds !== "number") {
    parsed.durationSeconds = scenes.reduce((total, scene) => total + (Number(scene.durationSeconds) || 0), 0);
  }
}


export function cleanUserPrompt(rawText: string): string {
  if (!rawText) return "";
  return rawText
    .replace(/\[User-selected creation scene:[^\]]*\]/gi, "")
    .replace(/\[ROUTE\][^\]\n]*/gi, "")
    .replace(/\[SCENE\][^\]\n]*/gi, "")
    .replace(/Treat this scene as authoritative[^.]*\./gi, "")
    .replace(/If the request conflicts with the selected scene[^.]*\./gi, "")
    .trim();
}

export function normalizePlanForRoute(parsed: Record<string, unknown>, route: DirectorRouteResolution): void {
  normalizeCapabilityDrivenPlan(parsed);
  // 渲染底层专用字段防御清理：大模型输出若带底层 fps 则剥离，防止 schema 拒绝
  if ("fps" in parsed) {
    delete parsed["fps"];
  }

  // 1. 标题与说明行容错清理（防大模型带系统标签，保留最高上限）
  if (typeof parsed.title !== "string" || !parsed.title.trim()) {
    parsed.title = "品质精选";
  } else {
    parsed.title = cleanUserPrompt(parsed.title).slice(0, 120).trim() || "品质精选";
  }
  if (typeof parsed.note === "string") {
    parsed.note = cleanUserPrompt(parsed.note).slice(0, 100).trim();
  }
  if (typeof parsed.subtitle === "string") {
    parsed.subtitle = cleanUserPrompt(parsed.subtitle).slice(0, 120).trim();
  }
  // 全片英文署名/装饰标尺（黑曜石高奢版式核心）
  if (typeof parsed.site === "string" && parsed.site.trim()) {
    parsed.site = parsed.site.trim().slice(0, 100);
  } else {
    parsed.site = "JANSEE";
  }

  // 总导演高阶视听决策字段透传与容错保留
  if (typeof parsed.anchor_id === "string" && parsed.anchor_id.trim() && (!parsed.anchor || parsed.anchor === "shopowner")) {
    parsed.anchor = parsed.anchor_id.trim();
  }
  if (typeof parsed.layout_id === "string") parsed.layout_id = parsed.layout_id.trim();
  if (typeof parsed.pairing_id === "string") parsed.pairing_id = parsed.pairing_id.trim();
  if (typeof parsed.ending_id === "string") parsed.ending_id = parsed.ending_id.trim();
  if (typeof parsed.end_line === "string") parsed.end_line = parsed.end_line.trim().slice(0, 200);
  if (typeof parsed.climax_index === "number" && !isNaN(parsed.climax_index)) {
    parsed.climax_index = Math.max(1, Math.round(parsed.climax_index));
  }

  // 2. 分镜与台词对齐（兼容 LLM 输出 shots 或 scenes，双向对齐，100% 信任并保留 LLM 的分镜台词决策）
  if (Array.isArray(parsed.shots) && parsed.shots.length > 0 && (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0)) {
    parsed.scenes = parsed.shots.map((shot: unknown, index: number) => {
      const s = (shot && typeof shot === "object") ? (shot as Record<string, unknown>) : {};
      const order = typeof s.asset === "number" && s.asset > 0 ? s.asset : index + 1;
      const line = typeof s.line === "string" ? s.line.trim() : "";
      const desc = line || `第 ${index + 1} 镜头视觉呈现`;
      const dur = typeof s.durationSeconds === "number" && s.durationSeconds > 0 ? s.durationSeconds : 4;
      return {
        order,
        description: desc,
        line,
        durationSeconds: dur,
        ...(typeof s.side_typo === "string" ? { side_typo: s.side_typo.trim() } : {}),
        ...(typeof s.motion === "string" ? { motion: s.motion.trim() } : {}),
        ...(typeof s.pause_after === "number" ? { pause_after: s.pause_after } : {}),
      };
    });
  } else if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0 && (!Array.isArray(parsed.shots) || parsed.shots.length === 0)) {
    parsed.shots = parsed.scenes.map((scene: unknown, index: number) => {
      const s = (scene && typeof scene === "object") ? (scene as Record<string, unknown>) : {};
      const asset = typeof s.order === "number" && s.order > 0 ? s.order : index + 1;
      const line = typeof s.line === "string" ? s.line.trim() : typeof s.description === "string" ? s.description.trim() : "";
      return {
        asset,
        line,
        ...(typeof s.side_typo === "string" ? { side_typo: s.side_typo.trim() } : {}),
        ...(typeof s.motion === "string" ? { motion: s.motion.trim() } : {}),
        ...(typeof s.pause_after === "number" ? { pause_after: s.pause_after } : {}),
      };
    });
  } else if (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    const desc = typeof parsed.narration === "string" && parsed.narration.trim() ? parsed.narration.slice(0, 100) : "品质视觉呈现";
    parsed.scenes = [{ order: 1, description: desc, line: desc, durationSeconds: 4, side_typo: "COLLECTION" }];
    parsed.shots = [{ asset: 1, line: desc, side_typo: "COLLECTION" }];
  }

  // 规范化 scenes 数组并求和时长
  const rawTotalDuration = typeof parsed.durationSeconds === "number" && !isNaN(parsed.durationSeconds) && parsed.durationSeconds > 0
    ? parsed.durationSeconds
    : null;
  const count = (parsed.scenes as Array<unknown>).length || 1;
  const defaultPerScene = rawTotalDuration ? Math.max(3, Math.min(30, Math.round(rawTotalDuration / count))) : 4;
  parsed.scenes = (parsed.scenes as Array<unknown>).map((scene: unknown, index: number) => {
    const s = (scene && typeof scene === "object") ? (scene as Record<string, unknown>) : {};
    const order = typeof s.order === "number" && s.order > 0 ? s.order : index + 1;
    const description = typeof s.description === "string" && s.description.trim()
      ? s.description.trim().slice(0, 500)
      : typeof s.line === "string" && s.line.trim()
        ? s.line.trim().slice(0, 500)
        : `第 ${index + 1} 镜头视觉呈现`;
    const dur = typeof s.durationSeconds === "number" && !isNaN(s.durationSeconds) && s.durationSeconds > 0
      ? Number(s.durationSeconds)
      : defaultPerScene;
    const sideTypo = typeof s.side_typo === "string" && s.side_typo.trim()
      ? s.side_typo.trim().slice(0, 100)
      : undefined;
    return { ...s, order, description, durationSeconds: dur, ...(sideTypo ? { side_typo: sideTypo } : {}) };
  });
  if (!rawTotalDuration) {
    parsed.durationSeconds = (parsed.scenes as Array<{ durationSeconds: number }>).reduce((sum, s) => sum + s.durationSeconds, 0);
  }

  // 若 LLM 未单独给 narration，由各镜口播台词自动聚合而成，绝不报缺失
  if ((!parsed.narration || typeof parsed.narration !== "string" || !parsed.narration.trim()) && Array.isArray(parsed.shots)) {
    const lines = (parsed.shots as Array<{ line?: string }>).map((s) => typeof s?.line === "string" ? s.line.trim() : "").filter(Boolean);
    if (lines.length > 0) {
      parsed.narration = lines.join("。");
    }
  }

  // 3. 发布方案 publish 容错与补齐（仅在完全缺失时做贴心补齐，严禁覆盖 LLM 原创）
  if (parsed.publish && typeof parsed.publish === "object") {
    const pub = parsed.publish as Record<string, unknown>;
    if (!pub.cover_title || typeof pub.cover_title !== "string" || !pub.cover_title.trim()) {
      pub.cover_title = typeof parsed.title === "string" && parsed.title.trim() ? `${parsed.title.trim()}，质感推荐` : "爆款好物推荐";
    }
    if (!pub.post_time || typeof pub.post_time !== "string" || !pub.post_time.trim()) {
      pub.post_time = route.scene === "local" ? "建议饭点前30分钟发布" : "晚间 19:30-21:30 黄金流量档";
    }
    if (!pub.pinned_comment || typeof pub.pinned_comment !== "string" || !pub.pinned_comment.trim()) {
      pub.pinned_comment = route.scene === "local" ? "同城门店位置与营业信息已置顶，欢迎到店品尝～" : "更多福利与商品详情，欢迎在评论区互动交流～";
    }
    if (!pub.caption || typeof pub.caption !== "string" || !pub.caption.trim()) {
      pub.caption = `${typeof parsed.title === "string" ? parsed.title : "精选好物"}，值得一看！#好物推荐 #实用好物`;
    }
  }

  // 4. voice_id 类型宽容转换（提取数字，无端输入自动映射合法 ID）
  if (parsed.voice_id !== undefined && parsed.voice_id !== null) {
    const rawVoice = String(parsed.voice_id).trim();
    const digitMatch = rawVoice.match(/\d{4,9}/);
    parsed.voice_id = digitMatch ? digitMatch[0] : "403010";
  } else {
    parsed.voice_id = "403010";
  }

  // 5. 语速与总时长容错（在最佳声学区间内自适应平滑适配）
  if (typeof parsed.speech_speed !== "number" || isNaN(parsed.speech_speed)) {
    parsed.speech_speed = 1.0;
  }
  if (typeof parsed.durationSeconds !== "number" || isNaN(parsed.durationSeconds) || parsed.durationSeconds <= 0 || parsed.durationSeconds > 3600) {
    const totalScenesDur = Array.isArray(parsed.scenes) ? (parsed.scenes as Array<{ durationSeconds: number }>).reduce((sum: number, s: any) => sum + (Number(s.durationSeconds) || 0), 0) : 15;
    parsed.durationSeconds = totalScenesDur || 15;
  }
  if (typeof parsed.concept !== "string" || !parsed.concept.trim()) {
    parsed.concept = `基于简兮成熟 AI 导演引擎，选用【${parsed.anchor || "官方推荐"}】风格叙事，结合两段式人声避让与叠画转场。`;
  }
  if (typeof parsed.style !== "string" || !parsed.style.trim()) {
    parsed.style = "简兮商业视觉流（叠化0.7s转场，人声音量0.10/0.22避让）";
  }
  if (typeof parsed.soundtrack !== "string" || !parsed.soundtrack.trim()) {
    parsed.soundtrack = `情绪曲目 [${parsed.bgm_emotion || "warm"}] 匹配商业视觉风格`;
  }
  if (typeof parsed.bgm_emotion !== "string" || !parsed.bgm_emotion.trim()) {
    parsed.bgm_emotion = "warm";
  }

  // Legacy anchor/variant fields are pass-through metadata only. Never invent
  // or rewrite them when the capability-driven director omits them.
  if (typeof parsed.variant_type === "string") parsed.variant_type = parsed.variant_type.trim();
  if (typeof parsed.anchor === "string") parsed.anchor = parsed.anchor.trim();
}

export function isDirectorPlanCompatible(input: DirectorPlanResolvedInput, plan: DirectorPlan): boolean {
  void input;
  void plan;
  return true;
}

function routeTelemetry(route: DirectorRouteResolution, hits: { anchorHit: boolean; variantMatched: boolean | null }): Pick<DirectorProviderTelemetry, "scene" | "sceneSource" | "lockedVariant" | "anchorHit" | "variantMatched"> {
  return {
    scene: route.creationScene,
    sceneSource: route.sceneSource,
    lockedVariant: route.decidedVariant,
    anchorHit: hits.anchorHit,
    variantMatched: hits.variantMatched,
  };
}

export function createHeuristicDirectorPlanner(): DirectorPlanner {
  return {
    async createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan> {
      const mode = input.mode;
      const text = input.prompt;
      const route = resolveDirectorRoute(input);
      const voiceIntent = detectUserVoiceIntent(text) || {};
      const voiceLanguage = voiceIntent.isCantonese ? "yue" : voiceIntent.isEnglish ? "en" : "zh";
      const preferredTemperament = voiceIntent.explicitTemperament || (route.creationScene === "physical-store" ? "f-soft" : route.creationScene === "online-ecommerce" ? "f-bright" : "f-warm");
      const voiceCandidates = getAvailableTencentVoiceCandidates({ language: voiceLanguage, gender: voiceIntent.explicitGender || null, limit: 8, preferredTemperament });
      let voiceId: string;
      if (!voiceCandidates.length) throw new Error(`TTS_VOICE_UNAVAILABLE: 当前没有通过健康探测且符合${voiceLanguage === "yue" ? "粤语" : voiceLanguage === "en" ? "英语" : "普通话"}语言/性别要求的腾讯音色`);
      // 规则兜底同样只能从本次健康候选集中选，不能使用目录默认值或未经探测的 ID。
      voiceId = String(voiceCandidates[randomInt(voiceCandidates.length)]!.voiceType);

      let bgmEmotion = "warm";
      if (/科技|未来|数码|AI|智能/.test(text)) bgmEmotion = "tech_future";
      else if (/快节奏|热血|运动|狂欢|冲刺|爆款/.test(text)) bgmEmotion = "energetic";
      else if (/治愈|温馨|家庭|宝宝|宠物/.test(text)) bgmEmotion = "cozy";
      else if (/轻松|惬意|下午茶|咖啡|日常/.test(text)) bgmEmotion = "relaxed";
      else if (/高档|奢华|高级|品质|黄金/.test(text)) bgmEmotion = "luxury";

      const assetCount = Math.max(1, Math.min(input.assets.length || 3, 9));
      const sceneDuration = 4;
      const scenes = Array.from({ length: assetCount }, (_, i) => ({
        order: i + 1,
        description: `按顺序呈现第 ${i + 1} 份素材画面细节与质感。`,
        durationSeconds: sceneDuration,
        side_typo: "COLLECTION",
      }));

      const totalDuration = scenes.reduce((sum, s) => sum + s.durationSeconds, 0);
      const sliceSeconds = parseSliceSeconds(text);
      const timeRanges = parseCustomTimeRanges(text);
      const concatRanges = timeRanges.length > 0 && shouldConcatTimeRanges(text);
      const deterministicOperation = resolveDeterministicOperation(mode, text);

      const cleanText = cleanUserPrompt(text);
      const firstLine = cleanText.split(/[\r\n]+/)[0]?.trim() || cleanText;
      const titleCandidate = (firstLine.split(/[,，。！？!?;；]/)[0]?.trim() || "精选好物").slice(0, 16);
      const displayTitle = titleCandidate.length >= 2 ? titleCandidate : "精选商业成片";

      const narration = route.scene === "local"
        ? `藏在街巷深处的宝藏小店，${titleCandidate}，街坊邻里常常光顾。用料实在、烟火气十足，离得近的朋友千万别错过，进店尝尝看！`
        : route.isPersonal
          ? `生活里的每个动人瞬间，都值得被认真记录。用心感受当下，光影流转间，留下专属的美好回忆。`
          : `实物质感看得见，细节做工超乎预期。贴心设计兼具超高性价比，不管是日常自用还是送人都合适，好品质看细节就知道！`;

      return {
        operation: deterministicOperation ?? "standard",
        sliceSeconds,
        ...(timeRanges.length > 0 ? { timeRanges } : {}),
        ...(concatRanges ? { concatRanges: true } : {}),
        title: displayTitle,
        site: "JANSEE STUDIO",
        concept: route.isPersonal ? "围绕创作者个人表达与素材节奏组织成片。" : "根据素材与创作目标自主组织叙事。",
        durationSeconds: Math.max(6, Math.min(180, totalDuration)),
        narration,
        note: bgmEmotion === "tech_future" ? "科技质感 · 逐帧呈现"
          : bgmEmotion === "energetic" ? "活力节奏 · 每一秒都好看"
          : bgmEmotion === "cozy" ? "温馨画面 · 慢慢看"
          : bgmEmotion === "luxury" ? "高级质感 · 静待亲临"
          : bgmEmotion === "relaxed" ? "轻松日常 · 慢慢逛"
          : "治愈画面 · 慢慢看",
        scenes,
        style: `简兮商业视觉流（叠化0.7s转场，人声音量0.10/0.22避让）`,
        soundtrack: `情绪曲目 [${bgmEmotion}] 匹配导演自主设计的视听节奏`,
        voice_id: voiceId,
        speech_speed: 1.0,
        bgm_emotion: bgmEmotion,
        publish: {
          caption: route.scene === "local"
            ? `${titleCandidate}，同城实在烟火气，好吃又划算，赶紧约上朋友一起来！\n#同城美食探店 #宝藏小店 #本地吃喝玩乐 #地道老味`
            : route.isPersonal
              ? `用镜头定格日常，留下最真实的治愈时刻。\n#生活碎片 #日常记录 #光影故事`
              : `${cleanText || titleCandidate}，超高性价比好物，质感在线不踩雷，早买早享受！\n#好物推荐 #实用好物 #居家日常 #性价比之选`,
          cover_title: `${titleCandidate}，谁能不心动？`,
          pinned_comment: route.scene === "local"
            ? "老店位置与营业时间看这里，周末约上饭搭子冲！"
            : route.isPersonal
              ? "感谢大家的喜欢与陪伴，欢迎在评论区分享你的日常～"
              : "同款好物有任何疑问，欢迎在评论区随时提问交流～",
          post_time: route.scene === "local"
            ? "建议傍晚 17:00-18:30 晚餐高峰前发布"
            : "晚间 19:30-21:30 黄金流量档发布",
        },
        packaging: {
          intro: !explicitlyDisabled(text, "开场|片头"),
          ending: !explicitlyDisabled(text, "结尾|片尾"),
          subtitles: !explicitlyDisabled(text, "字幕"),
          bgm: !explicitlyDisabled(text, "背景音乐|BGM|配乐|音乐"),
        },
      };
    },
  };
}

export function createOpenAICompatiblePlanner(config: {
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackModels?: string[];
  timeoutMs?: number;
  fallbackTimeoutMs?: number;
  maxTokens?: number;
  thinkingBudget?: number;
  fetchImpl?: typeof fetch;
}): DirectorPlanner {
  const fetchImpl = config.fetchImpl ?? fetch;
  const fallbackPlanner = createHeuristicDirectorPlanner();
  const attachTelemetry = (plan: DirectorPlan, telemetry: DirectorProviderTelemetry): DirectorPlan =>
    Object.assign(plan, { _providerTelemetry: telemetry });

  return {
    async createPlan(input) {
      // 切片/保留原声是确定性剪辑决策：本地规则直接产出方案，不调用 LLM（一条成片只允许一次 LLM 调用的前置闸门）。
      const deterministicOperation = resolveDeterministicOperation(input.mode, input.prompt);
      if (deterministicOperation) {
        const route = resolveDirectorRoute(input);
        const plan = await fallbackPlanner.createPlan(input);
        return attachTelemetry(plan, {
          providerMode: "deterministic",
          requestedModel: config.model,
          selectedModel: null,
          modelsAttempted: [],
          modelAttempts: [],
          fallbackUsed: false,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          usageAvailable: false,
          costUsageAvailable: false,
          ...routeTelemetry(route, { anchorHit: true, variantMatched: null }),
        });
      }
      if (!config.apiKey || config.apiKey === "test-key" || config.apiKey.startsWith("mock-")) {
        const route = resolveDirectorRoute(input);
        const plan = await fallbackPlanner.createPlan(input);
        return attachTelemetry(plan, {
          providerMode: "heuristic", requestedModel: config.model, selectedModel: null,
          modelsAttempted: [], modelAttempts: [], fallbackUsed: true, promptTokens: 0, completionTokens: 0, totalTokens: 0, usageAvailable: false, costUsageAvailable: false,
          ...routeTelemetry(route, { anchorHit: true, variantMatched: null }),
          failureReason: "模型密钥未配置或处于模拟模式",
        });
      }

      const route = resolveDirectorRoute(input);
      const models = [...new Set([config.model, ...(config.fallbackModels ?? [])].map((model) => model.trim()).filter(Boolean))];
      const modelsAttempted: string[] = [];
      const modelAttempts: DirectorModelAttempt[] = [];
      let lastError: unknown;
      for (const model of models) {
      modelsAttempted.push(model);
      const attemptStartedAt = Date.now();
      const controller = new AbortController();
      // 超时控制：双定时器（首包超时 + 总硬超时）。
      // 只要大模型在首包超时前开始吐字（数据流动），即清除首包超时，允许模型平稳完整吐完。
      const modelTimeoutMs = model === config.model
        ? config.timeoutMs ?? 25_000
        : config.fallbackTimeoutMs ?? config.timeoutMs ?? 25_000;
      const firstPacketTimeoutMs = modelTimeoutMs;
      const totalHardTimeoutMs = modelTimeoutMs;

      let firstPacketTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
        controller.abort(new Error(`Director provider timed out after ${firstPacketTimeoutMs}ms`));
      }, firstPacketTimeoutMs);

      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => {
          controller.abort(new Error(`Director provider timed out after ${totalHardTimeoutMs}ms`));
          reject(new Error(`Director provider timed out after ${totalHardTimeoutMs}ms`));
        }, totalHardTimeoutMs);
      });

      const isGlm = /glm/i.test(model);
      const isDeepseek = /deepseek/i.test(model);
      const requestBody = {
        model,
        temperature: 0.4,
        stream: true,
        max_tokens: Number.isFinite(config.maxTokens) && Number(config.maxTokens) > 0
          ? Math.max(128, Math.min(8192, Math.floor(Number(config.maxTokens))))
          : 2048,
        ...(Number.isFinite(config.thinkingBudget) && Number(config.thinkingBudget) >= 128
          ? { thinking_budget: Math.max(128, Math.min(32768, Math.floor(Number(config.thinkingBudget)))) }
          : {}),
        // GLM 思考档位降至 low，大幅缩减首字和思考推理时间；DeepSeek 则关闭思考链
        ...(isGlm ? { reasoning_effort: "low" } : {}),
        ...(isDeepseek ? { enable_thinking: false } : {}),
        // GLM 带有思考链，硅基网关下发 response_format 会引发语法强约束冲突导致返回空或卡死，非 GLM 正常下发
        ...(!isGlm ? { response_format: { type: "json_object" } } : {}),
        // GLM 系列对单 User 结构遵循度最高且首字更快（减少 4s 首包延迟）；非 GLM 模型保持标准 System+User 结构
        messages: isGlm
          ? [
            {
              role: "user",
              content: `${buildDirectorSystemPrompt(input)}\n\n${buildDirectorUserPrompt(input)}`,
            },
          ]
          : [
            {
              role: "system",
              content: buildDirectorSystemPrompt(input),
            },
            {
              role: "user",
              content: buildDirectorUserPrompt(input),
            },
          ],
      };
      try {
        let response = await Promise.race([fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            "content-type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify(requestBody),
        }), timeoutPromise]);
        if (response.status === 429) {
          await new Promise((r) => setTimeout(r, 1200));
          response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${config.apiKey}`,
              "content-type": "application/json",
            },
            signal: controller.signal,
            body: JSON.stringify(requestBody),
          });
        }
        if (!response.ok) throw new Error(`Director provider returned HTTP ${response.status}`);

        let content = "";
        let responseData: {
          model?: string;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        } = { model };

        if (!response.body) {
          // 兼容非流式响应（本地测试桩等）
          const payload = await response.json() as {
            model?: string;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
            choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown } }>;
          };
          if (firstPacketTimer) {
            clearTimeout(firstPacketTimer);
            firstPacketTimer = undefined;
          }
          responseData = payload;
          const raw = payload?.choices?.[0]?.message?.content ?? payload?.choices?.[0]?.message?.reasoning_content;
          if (typeof raw === "string") content = raw;
        } else {
          // 流式接收处理：首个 chunk 到达即清除首包定时器
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          for (; ;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (firstPacketTimer) {
              clearTimeout(firstPacketTimer);
              firstPacketTimer = undefined;
            }
            buf += decoder.decode(value, { stream: true });
            let idx;
            while ((idx = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, idx).replace(/\r$/, "").trim();
              buf = buf.slice(idx + 1);
              if (!line.startsWith("data:")) continue;
              const payloadStr = line.slice(5).trim();
              if (!payloadStr || payloadStr === "[DONE]") continue;
              try {
                const j = JSON.parse(payloadStr);
                if (j.model) responseData.model = j.model;
                if (j.usage) responseData.usage = j.usage;
                const delta = j?.choices?.[0]?.delta;
                if (typeof delta?.content === "string") {
                  content += delta.content;
                } else if (typeof delta?.reasoning_content === "string" && !content) {
                  // 部分网关仅有 reasoning 流
                  content += delta.reasoning_content;
                }
              } catch {
                // 忽略非 JSON 心跳行
              }
            }
          }
        }

        if (!content.trim()) throw new Error("Director provider returned no structured content");
        const parsed = extractJsonFromLlmOutput(content);
        // A clear slicing request is a deterministic operation decision, even if the LLM omits it.
        if (deterministicOperation) parsed.operation = deterministicOperation;
        if (deterministicOperation === "video-slice") {
          parsed.sliceSeconds = parseSliceSeconds(input.prompt);
          const timeRanges = parseCustomTimeRanges(input.prompt);
          if (timeRanges.length > 0) {
            parsed.timeRanges = timeRanges;
            if (shouldConcatTimeRanges(input.prompt)) {
              parsed.concatRanges = true;
            }
          }
        }
        if (!parsed.packaging || typeof parsed.packaging !== "object") {
          parsed.packaging = { intro: true, ending: true, subtitles: true, bgm: true };
        }
        normalizePlanForRoute(parsed, route);
        const validatedPlan = DirectorPlanSchema.parse(parsed);
        // LLM 为最高权限总导演：其决策的风格、变体、分镜与文案全面生效，系统执行层严禁因预设表不匹配而否决阻断

        // 音色匹配：LLM 为最高权限总导演，其决策音色无条件优先执行；仅在腾讯云明确不存在或服务不可用时才走保底
        const voiceIntent = detectUserVoiceIntent(input.prompt) || {};
        const voiceLanguage = voiceIntent.isCantonese ? "yue" : voiceIntent.isEnglish ? "en" : "zh";
        const preferredTemperament = voiceIntent.explicitTemperament || (route.creationScene === "physical-store" ? "f-soft" : route.creationScene === "online-ecommerce" ? "f-bright" : "f-warm");
        const allowedVoiceCandidates = getAvailableTencentVoiceCandidates({ language: voiceLanguage, gender: voiceIntent.explicitGender || null, limit: 8, preferredTemperament });
        let selectedVoiceType = Number(validatedPlan.voice_id);
        if (!isTencentVoiceAvailable(selectedVoiceType)) {
          if (allowedVoiceCandidates.length > 0) {
            selectedVoiceType = allowedVoiceCandidates[0]!.voiceType;
            validatedPlan.voice_id = String(selectedVoiceType);
          } else {
            validatedPlan.voice_id = "403010";
            selectedVoiceType = 403010;
          }
        }
        const selectedModel = typeof responseData.model === "string" ? responseData.model : model;
        const promptTokens = Number(responseData.usage?.prompt_tokens ?? 0);
        const completionTokens = Number(responseData.usage?.completion_tokens ?? 0);
        const totalTokens = Number(responseData.usage?.total_tokens ?? (promptTokens + completionTokens));
        return attachTelemetry(validatedPlan, {
          providerMode: model === config.model ? "primary" : "fallback",
          requestedModel: config.model,
          selectedModel,
          modelsAttempted: [...modelsAttempted],
          modelAttempts: [...modelAttempts, { model, durationMs: Date.now() - attemptStartedAt, ok: true }],
          fallbackUsed: model !== config.model,
          promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
          completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
          totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
          usageAvailable: Boolean(responseData.usage && (responseData.usage.prompt_tokens !== undefined || responseData.usage.completion_tokens !== undefined || responseData.usage.total_tokens !== undefined)),
          costUsageAvailable: Boolean(responseData.usage && responseData.usage.prompt_tokens !== undefined && responseData.usage.completion_tokens !== undefined),
          ...routeTelemetry(route, { anchorHit: true, variantMatched: null }),
          voiceId: validatedPlan.voice_id,
          voiceType: selectedVoiceType,
          voiceCandidateIds: allowedVoiceCandidates.map((candidate: { voiceType: number }) => candidate.voiceType),
        });
      } catch (error) {
        lastError = error;
        modelAttempts.push({
          model,
          durationMs: Date.now() - attemptStartedAt,
          ok: false,
          error: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
        });
      } finally {
        if (firstPacketTimer) clearTimeout(firstPacketTimer);
      }
      }
      const plan = await fallbackPlanner.createPlan(input);
      return attachTelemetry(plan, {
        providerMode: "heuristic",
        requestedModel: config.model,
        selectedModel: null,
        modelsAttempted: [...modelsAttempted],
        modelAttempts: [...modelAttempts],
        fallbackUsed: true,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        usageAvailable: false,
        costUsageAvailable: false,
        ...routeTelemetry(route, { anchorHit: true, variantMatched: null }),
        failureReason: lastError instanceof Error ? lastError.message.slice(0, 240) : "所有配置模型均调用失败",
      });
    },
  };
}
