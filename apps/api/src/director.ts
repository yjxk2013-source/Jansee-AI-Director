import { z } from "zod";
import { randomInt } from "node:crypto";
import type { CreationMode } from "@jansee/contracts";
import { TENCENT_VOICE_CANDIDATES, detectUserVoiceIntent, getAvailableTencentVoiceCandidates, isTencentVoiceAvailable, mapVoiceFor } from "@jansee/tts-kit";
import { buildDirectorSystemPrompt, buildDirectorUserPrompt, resolveDirectorRoute, type DirectorRouteResolution } from "./prompt-assembly.js";
import { validatePublicUrlSafety } from "./security-shield.js";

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
  creationScene: z.enum(["online-ecommerce", "physical-store", "personal-creation", "quick-cut"]).optional(),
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
    size: number;
    durationSec?: number;
  }>;
  /** 批量赛马总版数，仅由 createPlans 编排使用。 */
  batchVersions?: number;
  raceContext?: DirectorRaceContext;
}

export interface DirectorRacePlanSummary {
  title: string;
  concept: string;
  openingLine?: string;
}

export interface DirectorRaceContext {
  versionIndex: number;
  totalVersions: number;
  previousPlans: DirectorRacePlanSummary[];
}

/**
 * 导演运镜能力白名单（受控枚举）：只有这 4 种是渲染引擎支持的无损平移运镜
 * （见 modules/visual_engine_v4/imageFilm.js 的 MOTIONS / MOTION_MAP）。
 * LLM 必须为每镜从这份清单里选一个 ID，禁止返回清单外或自造的运镜词——
 * 引擎的"运镜放权"逻辑只认这些 ID，返回其他词会被忽略、退化为 seed 随机运镜。
 */
export const DIRECTOR_MOTION_IDS = ["sweep_lr", "sweep_rl", "rise_up", "diagonal"] as const;

export const DirectorPlanSchema = z.object({
  operation: z.enum(["standard", "video-slice", "keep-original", "speech-cut"]).default("standard"),
  sliceSeconds: z.number().int().min(5).max(120).default(20),
  keepOriginalAudio: z.boolean().default(false),
  title: z.string().trim().min(2).max(60),
  concept: z.string().trim().min(10).max(500),
  narration: z.string().trim().min(2).max(1200).optional(),
  note: z.string().trim().min(2).max(24).optional(),
  scenes: z.array(z.object({
    // 英文小标尺：T1 顶部小标 / T2、T4 英文槽
    side_typo: z.string().trim().min(1).max(40).default("JANSEE"),
    // 运镜编排：LLM 必须从 DIRECTOR_MOTION_IDS 中选一个；strict 会拒绝自造运镜词。
    // 缺失时给合法默认（不让单个字段遗漏毁掉整份方案）；清单外的值仍会被拒绝。
    motion: z.enum(DIRECTOR_MOTION_IDS).default("sweep_lr"),
  }).strict()).min(1).max(12),
  style: z.enum(["cut", "slide_down"]),
  soundtrack: z.string().trim().min(2).max(100),
  voice_id: z.string().trim().regex(/^\d{4,9}$/, "voice_id 必须由导演明确选择腾讯云真实 VoiceType 数字 ID"),
  speech_speed: z.number().min(0.85).max(1.25),
  bgm_emotion: z.string().trim().max(100).default("warm"),
  publish: z.object({
    title: z.string().max(100).optional(),
    caption: z.string().max(1000).optional(),
    cover_title: z.string().max(100).optional(),
    pinned_comment: z.string().max(300).optional(),
    post_time: z.string().max(100).optional(),
  }).optional(),
  packaging: z.object({
    intro: z.boolean().default(true),
    transition: z.boolean().default(true),
    subtitles: z.boolean().default(true),
    bgm: z.boolean().default(true),
    ending: z.boolean().default(true),
    cover: z.boolean().default(true),
    promotion: z.boolean().default(true),
  }).default({ intro: true, transition: true, subtitles: true, bgm: true, ending: true, cover: true, promotion: true }),
}).strict();
export type DirectorPlan = z.infer<typeof DirectorPlanSchema>;

export function summarizeDirectorPlan(plan: DirectorPlan): DirectorRacePlanSummary {
  const openingLine = plan.narration?.split(/[。！!？?]/)[0]?.trim().slice(0, 100);
  return {
    title: plan.title.slice(0, 60),
    concept: plan.concept.slice(0, 120),
    ...(openingLine ? { openingLine } : {}),
  };
}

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
  failureReason?: string;
  voiceId?: string;
  voiceType?: number;
  voiceSubstituted?: boolean;
  voiceCandidateIds?: number[];
}

export interface DirectorPlanner {
  createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan>;
  /** 批量赛马：逐版独立调用；后续版本接收此前方案的精简摘要。 */
  createPlans(input: DirectorPlanResolvedInput): Promise<DirectorPlan[]>;
}

const KEEP_ORIGINAL_TERMS = [
  String.fromCharCode(0x4fdd, 0x7559, 0x539f, 0x58f0), // 保留原声
  String.fromCharCode(0x539f, 0x58f0, 0x4fdd, 0x7559), // 原声保留
  String.fromCharCode(0x4e0d, 0x8981, 0x914d, 0x97f3), // 不要配音
  String.fromCharCode(0x4e0d, 0x52a0, 0x914d, 0x97f3), // 不加配音
  String.fromCharCode(0x4e0d, 0x9700, 0x8981, 0x914d, 0x97f3), // 不需要配音
  String.fromCharCode(0x539f, 0x58f0, 0x76f4, 0x51fa), // 原声直出
  String.fromCharCode(0x539f, 0x7247, 0x76f4, 0x51fa), // 原片直出
];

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

/**
 * 确定性剪辑决策：
 * 1. 只有用户在 prompt 中明确表达“保留原声”意图时，才路由到 keep-original（进而触发 ASR 和文本人声核对面板）；
 * 2. 默认三大场景（带货/门店/个人）与一句话剪辑均不拦截，完整交由 LLM 进行需求意图分析与导演规划。
 */
export function resolveDeterministicOperation(mode: DirectorPlanResolvedInput["mode"], prompt: string): "video-slice" | "keep-original" | null {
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

function routeTelemetry(route: DirectorRouteResolution): Pick<DirectorProviderTelemetry, "scene" | "sceneSource"> {
  const telemetryScene = (route.creationScene === "quick-cut" ? "personal-creation" : route.creationScene) as DirectorProviderTelemetry["scene"];
  return {
    scene: telemetryScene,
    sceneSource: route.sceneSource,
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
      const voiceCandidates = getAvailableTencentVoiceCandidates({ language: voiceLanguage, gender: voiceIntent.explicitGender || null, preferredTemperament });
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

      const assetCount = Math.max(2, Math.min(input.assets.length || 3, 6));
      const scenes = Array.from({ length: assetCount }, (_, i) => ({
        // 英文小标尺兜底：JANSEE
        side_typo: "JANSEE",
        // 规则兜底也给出合法运镜（4 种轮转），保持引擎可放权采纳。
        motion: DIRECTOR_MOTION_IDS[i % DIRECTOR_MOTION_IDS.length]!,
      }));

      const sliceSeconds = parseSliceSeconds(text);
      const operation = resolveDeterministicOperation(mode, text) ?? "standard";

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
        operation,
        sliceSeconds,
        keepOriginalAudio: operation === "keep-original",
        title: `${input.prompt.slice(0, 15)} 商业成片方案`,
        concept: route.isPersonal ? "基于简兮宪法导演规则，围绕创作者个人表达与素材节奏组织成片。" : "基于简兮成熟 AI 导演引擎，结合两段式人声避让与转场节奏组织成片。",
        // 规则兜底不把用户的制作目标原样朗读，也不补充未经核实的产品事实。
        narration: "让每一处细节都被认真呈现，让内容表达更清晰、更有吸引力。",
        note: bgmEmotion === "tech_future" ? "科技质感 · 逐帧呈现"
          : bgmEmotion === "energetic" ? "活力节奏 · 每一秒都好看"
            : bgmEmotion === "cozy" ? "温馨画面 · 慢慢看"
              : bgmEmotion === "luxury" ? "高级质感 · 静待亲临"
                : bgmEmotion === "relaxed" ? "轻松日常 · 慢慢逛"
                  : "治愈画面 · 慢慢看",
        scenes,
        style: "slide_down",
        soundtrack: `情绪曲目 [${bgmEmotion}] 匹配${route.isPersonal ? "个人表达" : "内容"}风格`,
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
          transition: !explicitlyDisabled(text, "转场|过渡"),
          subtitles: !explicitlyDisabled(text, "字幕"),
          bgm: !explicitlyDisabled(text, "背景音乐|BGM|配乐|音乐"),
          ending: !explicitlyDisabled(text, "结尾|片尾"),
          cover: !explicitlyDisabled(text, "封面|海报"),
          promotion: !explicitlyDisabled(text, "宣发套件|宣发文案|发布方案|发布文案"),
        },
        publish: {
          caption: `${text.slice(0, 30)}，让好内容自然发声。 #商用短视频 #优质创作`,
          cover_title: `${text.slice(0, 15)} 商业成片精选`,
          pinned_comment: "欢迎在评论区留言交流。",
          post_time: "晚间 18:00-21:00 黄金时段",
        },
      };
    },
    async createPlans(input: DirectorPlanResolvedInput): Promise<DirectorPlan[]> {
      // 规则兜底的批量路径：逐版独立生成（音色每版随机），不涉及 LLM 调用。
      const count = Math.max(1, Math.floor(input.batchVersions ?? 1));
      const plans: DirectorPlan[] = [];
      for (let index = 0; index < count; index += 1) {
        plans.push(await this.createPlan(input));
      }
      return plans;
    },
  };
}

/**
 * 从 LLM 流式输出里提取并解析导演 JSON 方案。
 * V2 的 callDirectorLLM 用「截取首尾 {} + JSON.parse」，没有 zod 强校验层；V4 保留了强校验，
 * 但 LLM（尤其 GLM 思考模型）偶发两类脏输出会让 JSON.parse 直接抛错：
 *   1. JSON 前后夹带说明文字 / markdown 标记；
 *   2. 字符串值里出现未转义的裸控制字符（0x00-0x1f），如真实换行、制表。
 * 生产赛马实测 GLM 报 "Bad control character in string literal" / "Expected ':' after property name"，
 * 两个模型都解析失败后旧版会静默回退模板片（用户看到的 mock）。此处在解析前做无损清洗，
 * 只转义字符串字面量内部的控制字符、保留 JSON 结构空白，不改变方案语义。
 */
function parseDirectorJsonContent(content: string): Record<string, unknown> {
  const stripped = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("DIRECTOR_JSON_NOT_FOUND: 导演输出中未找到 JSON 方案");
  const sliced = stripped.slice(start, end + 1);
  let cleaned = "";
  let inString = false;
  let escaped = false;
  for (const ch of sliced) {
    if (inString) {
      if (escaped) { cleaned += ch; escaped = false; continue; }
      if (ch === "\\") { cleaned += ch; escaped = true; continue; }
      if (ch === '"') { cleaned += ch; inString = false; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) { cleaned += `\\u${code.toString(16).padStart(4, "0")}`; continue; }
      cleaned += ch;
      continue;
    }
    if (ch === '"') inString = true;
    cleaned += ch;
  }
  return JSON.parse(cleaned) as Record<string, unknown>;
}

/**
 * LLM 常把 voice_id（腾讯 VoiceType 数字，如 403010）输出成 JSON number，
 * 而 DirectorPlanSchema 要求数字字符串（^\d{4,9}$）。V2 用 String() 静默归一化，
 * V4 曾因 "expected string, received number" 让 DeepSeek 在赛马里每次都校验失败。
 * 这里只做类型归一化：转成字符串后仍要经过健康候选集白名单校验，不绕过任何安全约束。
 */
function normalizeDirectorVoiceId(parsed: Record<string, unknown>): void {
  const raw = parsed.voice_id;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    parsed.voice_id = String(Math.trunc(raw));
  }
}

/**
 * 确保宣发封面引流标题有效：
 * 商业视频在作品库及社交媒体分发时依赖 cover_title；
 * 若大模型偶尔留空或输出空字符串，自动基于 caption、title、note 或 prompt 智能提炼 10~25 字爆款标题，杜绝前端空占位。
 */
function ensureValidCoverTitle(parsed: Record<string, unknown>, prompt: string): void {
  const publish = (parsed.publish && typeof parsed.publish === "object" && !Array.isArray(parsed.publish))
    ? { ...(parsed.publish as Record<string, unknown>) }
    : {};
  parsed.publish = publish;

  const rawCoverTitle = typeof publish.cover_title === "string" ? publish.cover_title.trim() : "";
  const planTitle = typeof parsed.title === "string" ? parsed.title.trim() : "";
  const caption = typeof publish.caption === "string" ? publish.caption.trim() : "";
  const note = typeof parsed.note === "string" ? parsed.note.trim() : "";
  const narration = typeof parsed.narration === "string" ? parsed.narration.trim() : "";

  // 尊重大模型创作：只要 LLM 输出了非空且非单纯设计卡短词的内容，按 LLM 填写为准；为空或与短标题重复时触发提炼
  if (rawCoverTitle.length >= 8 && (!planTitle || rawCoverTitle !== planTitle)) {
    publish.cover_title = rawCoverTitle.slice(0, 50);
  } else {
    let candidate = "";
    if (caption) {
      const firstSentence = caption.split(/[#\n。！!？?]/)[0]?.trim() || "";
      if (firstSentence.length >= 8 && firstSentence.length <= 28) {
        candidate = firstSentence;
      }
    }
    if (!candidate && narration) {
      const firstSentence = narration.split(/[。！!？?]/)[0]?.trim() || "";
      if (firstSentence.length >= 8 && firstSentence.length <= 28) {
        candidate = firstSentence;
      }
    }
    if (!candidate && planTitle) {
      candidate = note ? `${planTitle} · ${note}` : `${planTitle} 商业精选推荐`;
    }
    if (!candidate) {
      const cleanPrompt = prompt.replace(/\[.*?\]/g, "").replace(/出\d+条视频/g, "").trim();
      candidate = cleanPrompt.slice(0, 25);
    }

    publish.cover_title = candidate.slice(0, 30);
  }

  // 确保宣发发布标题（publish.title）有效且与设计卡 4~6 字短标题严格区隔
  let rawPublishTitle = typeof publish.title === "string" ? publish.title.trim() : "";
  if (!rawPublishTitle || (planTitle && rawPublishTitle === planTitle) || rawPublishTitle.length < 8) {
    if (typeof publish.cover_title === "string" && publish.cover_title.length >= 8 && publish.cover_title !== planTitle) {
      rawPublishTitle = publish.cover_title;
    } else if (caption) {
      const firstSentence = caption.split(/[#\n。！!？?]/)[0]?.trim() || "";
      if (firstSentence.length >= 8 && firstSentence.length <= 32) {
        rawPublishTitle = firstSentence;
      }
    } else if (narration) {
      const firstSentence = narration.split(/[。！!？?]/)[0]?.trim() || "";
      if (firstSentence.length >= 8 && firstSentence.length <= 32) {
        rawPublishTitle = firstSentence;
      }
    }
    if (!rawPublishTitle || (planTitle && rawPublishTitle === planTitle) || rawPublishTitle.length < 8) {
      rawPublishTitle = note && planTitle ? `${planTitle} · ${note}` : `${planTitle || "精选创作"} · 记录生活里的美好瞬间`;
    }
  }
  publish.title = rawPublishTitle.slice(0, 60);
}

/**
 * 批量赛马契约解析：批量请求要求模型输出 { "versions": [ 方案, ... ] }。
 * 容错三档：顶层 versions 数组 → 裸数组 [...] → 整包当单版方案（模型偶发不按数组契约输出时至少救回一版）。
 */
function parseDirectorPlansFromContent(content: string): Record<string, unknown>[] {
  const stripped = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (stripped.startsWith("[")) {
    const end = stripped.lastIndexOf("]");
    if (end > 0) {
      try {
        const arr = JSON.parse(stripped.slice(0, end + 1)) as unknown;
        if (Array.isArray(arr)) {
          const plans = arr.filter((item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item));
          if (plans.length) return plans;
        }
      } catch {
        // 裸数组解析失败 → 继续走对象路径（大概率也会失败并触发重试，保持行为可预期）
      }
    }
  }
  const parsed = parseDirectorJsonContent(content);
  const versions = (parsed as { versions?: unknown }).versions;
  if (Array.isArray(versions)) {
    const plans = versions.filter((item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item));
    if (plans.length) return plans;
  }
  return [parsed];
}

export function createOpenAICompatiblePlanner(config: {
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackModels?: string[];
  timeoutMs?: number;
  fallbackTimeoutMs?: number;
  streamTimeoutMs?: number;
  maxTokens?: number;
  thinkingBudget?: number;
  maxAttemptsPerModel?: number;
  fetchImpl?: typeof fetch;
}): DirectorPlanner {
  const fetchImpl = config.fetchImpl ?? fetch;
  const fallbackPlanner = createHeuristicDirectorPlanner();

  // SSRF 安全校验：生产环境或非模拟调用时，校验 baseUrl 绝不能指向内网或保留地址
  if (config.baseUrl && !config.apiKey.startsWith("mock-") && config.apiKey !== "test-key") {
    const safetyCheck = validatePublicUrlSafety(config.baseUrl);
    if (!safetyCheck.safe && process.env.NODE_ENV === "production") {
      throw new Error(`DIRECTOR_API_BASE_URL security violation: ${safetyCheck.reason}`);
    }
  }

  const attachTelemetry = (plan: DirectorPlan, telemetry: DirectorProviderTelemetry): DirectorPlan =>
    Object.assign(plan, { _providerTelemetry: telemetry });

  /**
   * 快捷路径：仅在测试/模拟密钥环境下走本地规则，真实创作全权交由 LLM 大脑进行意图分析。
   * 返回空数组表示走主模型调用。
   */
  async function planViaShortcuts(input: DirectorPlanResolvedInput): Promise<DirectorPlan[]> {
    const count = Math.max(1, Math.floor(input.batchVersions ?? 1));
    const isMockKey = !config.apiKey || config.apiKey === "test-key" || config.apiKey.startsWith("mock-");
    if (!isMockKey) return [];
    const route = resolveDirectorRoute(input);
    const plans: DirectorPlan[] = [];
    for (let index = 0; index < count; index += 1) {
      const plan = await fallbackPlanner.createPlan(input);
      plans.push(attachTelemetry(plan, {
        providerMode: "heuristic", requestedModel: config.model, selectedModel: null,
        modelsAttempted: [], modelAttempts: [], fallbackUsed: true, promptTokens: 0, completionTokens: 0, totalTokens: 0, usageAvailable: false, costUsageAvailable: false,
        ...routeTelemetry(route),
        failureReason: "模型密钥未配置或处于模拟模式",
      }));
    }
    return plans;
  }

  /** 主路径：模型调用循环，一次调用产出 expectedPlans 个方案（expectedPlans=1 即单版老契约）。 */
  async function callModels(input: DirectorPlanResolvedInput, expectedPlans: number): Promise<DirectorPlan[]> {
    // 批量赛马：提示词契约按版数切换（versions 数组），单版保持原样。
    const planningInput = expectedPlans > 1 ? { ...input, batchVersions: expectedPlans } : input;
    const route = resolveDirectorRoute(planningInput);
    const models = [...new Set([config.model, ...(config.fallbackModels ?? [])].map((model) => model.trim()).filter(Boolean))];
    const modelsAttempted: string[] = [];
    const modelAttempts: DirectorModelAttempt[] = [];
    let lastError: unknown;
    const maxAttempts = Math.max(1, config.maxAttemptsPerModel ?? 1);
    for (const model of models) {
      if (!modelsAttempted.includes(model)) modelsAttempted.push(model);
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        // 严格单次调用：默认禁止反复重试 LLM，首选 1 次 + 备选 1 次，杜绝 Token 浪费。
        const attemptStartedAt = Date.now();
        const controller = new AbortController();
        // 首包预算：首选 DeepSeek 25s 吐首字，备选 GLM 60s 吐首字。
        // 一旦收到任意首包（无论是 reasoning 还是 content），立即彻底清除计时器，后续全程耐心等待，不限时。
        const firstPacketTimeoutMs = model === config.model
          ? (Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 25_000)
          : (Number(config.fallbackTimeoutMs) > 0 ? Number(config.fallbackTimeoutMs) : 60_000);
        let timeoutError: Error | undefined;
        let rejectTimeout!: (reason: Error) => void;
        const timeoutPromise = new Promise<never>((_, reject) => { rejectTimeout = reject; });
        const fireTimeout = (error: Error) => {
          timeoutError = error;
          rejectTimeout(error);
          controller.abort();
        };
        let firstPacketReceived = false;
        let timer: NodeJS.Timeout | null = setTimeout(() => {
          fireTimeout(new Error(`Director provider first token timed out after ${firstPacketTimeoutMs}ms`));
        }, firstPacketTimeoutMs);
        try {
        const response = await Promise.race([fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            "content-type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.8,
            stream: true,
            stream_options: { include_usage: true },
            // 批量赛马：一次调用要吐 N 个完整方案，按版数放大输出预算（单版按配置不变；仍受 8192 硬上限钳制）。
            ...(Number.isFinite(config.maxTokens) && Number(config.maxTokens) > 0
              ? {
                max_tokens: Math.max(128, Math.min(8192, Math.floor(
                  expectedPlans > 1
                    ? Math.max(Number(config.maxTokens), Math.ceil(expectedPlans * 1400))
                    : Number(config.maxTokens),
                ))),
              }
              : {}),
            // thinking_budget 只发给主模型：备选 DeepSeek 收到该参数会只吐残缺 JSON。
            ...(model === config.model && Number.isFinite(config.thinkingBudget) && Number(config.thinkingBudget) >= 128
              ? { thinking_budget: Math.max(128, Math.min(32768, Math.floor(Number(config.thinkingBudget)))) }
              : {}),
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content: buildDirectorSystemPrompt(planningInput),
              },
              {
                role: "user",
                content: buildDirectorUserPrompt(planningInput),
              },
            ],
          }),
        }), timeoutPromise]);
        if (!response.ok) {
          const detail = (await Promise.race([response.text(), timeoutPromise])).slice(0, 200).replace(/\s+/g, " ");
          throw new Error(`Director provider returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
        }
        const reader = response.body?.getReader();
        if (!reader) throw new Error("Director provider returned no stream body");
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let streamedModel: string | undefined;
        let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
        const consumeLine = (line: string) => {
          const raw = line.trim();
          if (!raw.startsWith("data:")) return;
          const data = raw.slice(5).trim();
          if (!data || data === "[DONE]") return;
          const chunk = JSON.parse(data) as {
            model?: string;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
            error?: { message?: string } | string;
            choices?: Array<{ delta?: { content?: unknown; reasoning_content?: unknown } }>;
          };
          if (chunk.error) throw new Error(`Director provider stream error: ${typeof chunk.error === "string" ? chunk.error : (chunk.error.message ?? "unknown")}`);
          // 思考模型的 reasoning_content 或 content 均代表首包到达：停止首包计时，后续不限时等待完整吐出。
          if (!firstPacketReceived) {
            firstPacketReceived = true;
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
          }
          if (typeof chunk.model === "string") streamedModel = chunk.model;
          if (chunk.usage) usage = chunk.usage;
          const delta = chunk.choices?.[0]?.delta;
          if (typeof delta?.content === "string") content += delta.content;
        };
        while (true) {
          // 首字到达后 timer 已销毁，timeoutPromise 不再触发超时中断，安心等待流完成。
          const { value, done } = firstPacketReceived
            ? await reader.read()
            : await Promise.race([reader.read(), timeoutPromise]);
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) consumeLine(line);
        }
        consumeLine(buffer);
        if (!content.trim()) throw new Error("Director provider returned no structured content");
        // 解析：批量走 versions 数组契约（容错三档）；单版保持原有单对象解析不变。
        const rawPlans = expectedPlans > 1
          ? parseDirectorPlansFromContent(content)
          : [parseDirectorJsonContent(content)];
        // 音色健康候选集一次计算，逐版共用（支持全量健康音色池）。
        const voiceIntent = detectUserVoiceIntent(input.prompt) || {};
        const voiceLanguage = voiceIntent.isCantonese ? "yue" : voiceIntent.isEnglish ? "en" : "zh";
        const preferredTemperament = voiceIntent.explicitTemperament || (route.creationScene === "physical-store" ? "f-soft" : route.creationScene === "online-ecommerce" ? "f-bright" : "f-warm");
        const allowedVoiceCandidates = getAvailableTencentVoiceCandidates({ language: voiceLanguage, gender: voiceIntent.explicitGender || null, preferredTemperament });
        if (!allowedVoiceCandidates.length) throw new Error(`TTS_VOICE_UNAVAILABLE: 当前没有通过健康探测且符合${voiceLanguage === "yue" ? "粤语" : voiceLanguage === "en" ? "英语" : "普通话"}语言/性别要求的腾讯音色`);
        // 逐版校验：normalize + strict schema + 音色健康替换，任何一版不合格整包重试（保住"N 版都要能出片"的承诺）。
        const validatedPlans = rawPlans.map((rawPlan) => {
          const parsed = { ...rawPlan };
          normalizeDirectorVoiceId(parsed);
          if (parsed.operation === "video-slice" && !Number(parsed.sliceSeconds)) {
            parsed.sliceSeconds = parseSliceSeconds(input.prompt);
          }
          if (!parsed.packaging || typeof parsed.packaging !== "object") {
            parsed.packaging = { intro: true, subtitles: true, bgm: true };
          }
          ensureValidCoverTitle(parsed, input.prompt);
          const validatedPlan = DirectorPlanSchema.parse(parsed);
          // 赛马每条都必须出片（2026-11-20 用户定案）。
          // 方案是完整真实的 LLM 创作，执行层无条件执行（2026-11-20 用户定案）：
          // 创作归 LLM，物理可行性静默归一化——LLM 选了不健康/不在候选集的音色时，
          // 静默替换为健康候选，替换事实记录在遥测 voiceSubstituted 供追溯。
          const requestedVoiceType = Number(validatedPlan.voice_id);
          const requestedCandidate = allowedVoiceCandidates.find((candidate: { voiceType: number }) => candidate.voiceType === requestedVoiceType);
          let finalCandidate = requestedCandidate;
          if (!finalCandidate || !isTencentVoiceAvailable(requestedVoiceType)) {
            finalCandidate = allowedVoiceCandidates[0]!;
          }
          // 以映射层解析结果为最终事实：候选集与映射目录同源，正常情况恒等。
          const selectedVoiceType = mapVoiceFor("tencent", String(finalCandidate.voiceType));
          validatedPlan.voice_id = String(selectedVoiceType);
          return { plan: validatedPlan, substituted: finalCandidate.voiceType !== requestedVoiceType, selectedVoiceType };
        });
        if (validatedPlans.length < expectedPlans) {
          throw new Error(`DIRECTOR_BATCH_INCOMPLETE: 导演本次只输出了 ${validatedPlans.length}/${expectedPlans} 个版本`);
        }
        const selectedModel = streamedModel ?? model;
        const promptTokens = Number(usage?.prompt_tokens ?? 0);
        const completionTokens = Number(usage?.completion_tokens ?? 0);
        const totalTokens = Number(usage?.total_tokens ?? (promptTokens + completionTokens));
        const baseTelemetry = {
          providerMode: model === config.model ? "primary" as const : "fallback" as const,
          requestedModel: config.model,
          selectedModel,
          modelsAttempted: [...modelsAttempted],
          modelAttempts: [...modelAttempts, { model, durationMs: Date.now() - attemptStartedAt, ok: true }],
          fallbackUsed: model !== config.model,
          promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
          completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
          totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
          usageAvailable: Boolean(usage && (usage.prompt_tokens !== undefined || usage.completion_tokens !== undefined || usage.total_tokens !== undefined)),
          costUsageAvailable: Boolean(usage && usage.prompt_tokens !== undefined && usage.completion_tokens !== undefined),
          ...routeTelemetry(route),
          voiceCandidateIds: allowedVoiceCandidates.map((candidate: { voiceType: number }) => candidate.voiceType),
        };
        // 每版携带共享遥测 + 各自的音色事实（批量赛马时 N 版音色由 LLM 统筹、互不相同）。
        return validatedPlans.slice(0, expectedPlans).map((item) => attachTelemetry(item.plan, {
          ...baseTelemetry,
          modelAttempts: [...baseTelemetry.modelAttempts],
          voiceId: item.plan.voice_id,
          voiceType: item.selectedVoiceType,
          voiceSubstituted: item.substituted,
        }));
      } catch (error) {
        lastError = timeoutError ?? error;
        modelAttempts.push({
          model,
          durationMs: Date.now() - attemptStartedAt,
          ok: false,
          error: lastError instanceof Error ? lastError.message.slice(0, 240) : String(lastError).slice(0, 240),
        });
      } finally {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      }
      }
    }
    // 所有配置模型均调用失败：如实抛错，由调用方降级/标 failed。不再静默 heuristic 兜底。
    const lastDetail = lastError instanceof Error
      ? lastError.message.slice(0, 160)
      : String(lastError ?? "unknown").slice(0, 160);
    throw new Error(
      `DIRECTOR_ALL_MODELS_FAILED: AI 导演服务暂时不可用（已尝试 ${modelsAttempted.join("、")}），请稍后重试。详情：${lastDetail}`,
    );
  }

  /** 单版规划：快捷路径 → 主模型调用。 */
  const createSinglePlan = async (singleInput: DirectorPlanResolvedInput): Promise<DirectorPlan> => {
    const shortcut = await planViaShortcuts(singleInput);
    if (shortcut.length) return shortcut[0]!;
    const plans = await callModels(singleInput, 1);
    return plans[0]!;
  };

  return {
    createPlan: (input) => createSinglePlan({ ...input, batchVersions: 1 }),
    async createPlans(input) {
      const count = Math.max(1, Math.floor(input.batchVersions ?? 1));
      const plans: DirectorPlan[] = [];
      for (let index = 0; index < count; index += 1) {
        const raceContext = count > 1
          ? {
            versionIndex: index + 1,
            totalVersions: count,
            previousPlans: plans.map(summarizeDirectorPlan),
          }
          : undefined;
        plans.push(await createSinglePlan({
          ...input,
          batchVersions: 1,
          ...(raceContext ? { raceContext } : {}),
        }));
      }
      return plans;
    },
  };
}
