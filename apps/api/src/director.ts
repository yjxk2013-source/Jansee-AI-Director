import { z } from "zod";
import type { CreationMode } from "@jansee/contracts";
// @ts-expect-error anchor-kit has no bundled type declarations
import { rankAnchors, HOST_LIBRARY } from "@jansee/anchor-kit";
// @ts-expect-error prompts/index.js is plain JS module
import { decideVariantLocal, SELL_VARIANT_TYPES, LOCAL_VARIANT_TYPES } from "../prompts/index.js";
import { buildDirectorSystemPrompt, buildDirectorUserPrompt } from "./prompt-assembly.ts";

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
    name: string;
    kind: "image" | "video";
    size: number;
  }>;
}

export const DirectorPlanSchema = z.object({
  operation: z.enum(["standard", "video-slice", "keep-original"]).default("standard"),
  sliceSeconds: z.number().int().min(5).max(120).default(20),
  title: z.string().trim().min(2).max(60),
  concept: z.string().trim().min(10).max(500),
  durationSeconds: z.number().int().min(6).max(60),
  narration: z.string().trim().min(2).max(1200).optional(),
  scenes: z.array(z.object({
    order: z.number().int().positive(),
    description: z.string().trim().min(2).max(180),
    durationSeconds: z.number().int().min(1).max(30),
  }).strict()).min(2).max(12),
  style: z.string().trim().min(2).max(100),
  soundtrack: z.string().trim().min(2).max(100),
  anchor: z.string().trim().min(1).max(50).default("li-jiaqi"),
  voice_id: z.string().trim().min(1).max(50).default("m-warm"),
  bgm_emotion: z.string().trim().min(1).max(50).default("warm"),
  publish: z.object({
    caption: z.string().max(1000).optional(),
    cover_title: z.string().max(100).optional(),
    pinned_comment: z.string().max(300).optional(),
    post_time: z.string().max(100).optional(),
  }).optional(),
  packaging: z.object({
    intro: z.boolean().default(true),
    ending: z.boolean().default(true),
    subtitles: z.boolean().default(true),
    bgm: z.boolean().default(true),
  }).default({ intro: true, ending: true, subtitles: true, bgm: true }),
  variant_type: z.string().trim().max(50).optional(),
}).strict();
export type DirectorPlan = z.infer<typeof DirectorPlanSchema>;

export interface DirectorProviderTelemetry {
  providerMode: "primary" | "fallback" | "heuristic";
  requestedModel: string;
  selectedModel: string | null;
  modelsAttempted: string[];
  fallbackUsed: boolean;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  usageAvailable: boolean;
  costUsageAvailable: boolean;
  failureReason?: string;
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
];
function isVideoSliceRequest(prompt: string): boolean {
  if (explicitlyDisabled(prompt, "切片|拆条|分段|拆分|分割|切段|切成|分成|拆成|剪成|拆为|分为|多段|多条|多个视频|多个片段")) return false;
  if (SLICE_INTENT_TERMS.some((term) => prompt.includes(term))) return true;

  const splitVerb = /切成|切出|分成|拆成|剪成|拆为|分为|每隔.{0,10}(?:切|截|分)|每\s*[0-9一二两三四五六七八九十]+\s*秒.{0,8}(?:输出|生成|剪|切|截)/.test(prompt);
  const multipleOutputs = /多段|多条|多个(?:视频|片段|短视频)|几段|几条|[0-9一二两三四五六七八九十]+\s*(?:个)?(?:段|条|短视频|视频)|每段|每条/.test(prompt);
  const interval = /(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.test(prompt);
  const perSegmentInterval = /每段\s*(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.test(prompt);
  const perSegmentDuration = /每段\s*(?:(?:[0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒|(?:[0-9]{1,2}|[一二两三四五六七八九十百]+|半)\s*分钟)/.test(prompt);
  return perSegmentDuration || perSegmentInterval || (splitVerb && (multipleOutputs || interval));
}
function isKeepOriginalRequest(prompt: string): boolean {
  return KEEP_ORIGINAL_TERMS.some((term) => prompt.includes(term));
}
function parseChineseNumber(value: string): number {
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let total = 0;
  let current = 0;
  for (const char of value) {
    if (char === "百") {
      total += (current || 1) * 100;
      current = 0;
    } else if (char === "十") {
      total += (current || 1) * 10;
      current = 0;
    } else {
      current = digits[char] ?? 0;
    }
  }
  return total + current;
}

function parseSliceSeconds(prompt: string): number {
  const secondMatch = /([0-9]{1,3}|[一二两三四五六七八九十百]+)\s*秒/.exec(prompt);
  const minuteMatch = /([0-9]{1,2}|[一二两三四五六七八九十百]+|半)\s*分钟/.exec(prompt);
  let seconds = 20;
  if (secondMatch) {
    seconds = /^[0-9]+$/.test(secondMatch[1]!) ? Number(secondMatch[1]) : parseChineseNumber(secondMatch[1]!);
  } else if (minuteMatch) {
    const minutes = minuteMatch[1] === "半"
      ? 0.5
      : /^[0-9]+$/.test(minuteMatch[1]!) ? Number(minuteMatch[1]) : parseChineseNumber(minuteMatch[1]!);
    seconds = minutes * 60;
  }
  return Math.max(5, Math.min(120, Math.round(seconds)));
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

export function createHeuristicDirectorPlanner(): DirectorPlanner {
  return {
    async createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan> {
      const mode = input.mode;
      const text = input.prompt;
      const variantType = decideVariantLocal(text, mode === "image-film" ? "sell" : "local") || "A-痛点直击型";
      const ranked = rankAnchors({ variantType, taskId: text });
      const topAnchor = (ranked && ranked[0]) || HOST_LIBRARY[0] || { id: "li-jiaqi", name: "李佳琦", temperaments: ["m-warm"] };
      const voiceId = topAnchor.temperaments?.[0] || "m-warm";

      let bgmEmotion = "warm";
      if (/科技|未来|数码|AI|智能/.test(text)) bgmEmotion = "tech_future";
      else if (/快节奏|热血|运动|狂欢|冲刺|爆款/.test(text)) bgmEmotion = "energetic";
      else if (/治愈|温馨|家庭|宝宝|宠物/.test(text)) bgmEmotion = "cozy";
      else if (/轻松|惬意|下午茶|咖啡|日常/.test(text)) bgmEmotion = "relaxed";
      else if (/高档|奢华|高级|品质|黄金/.test(text)) bgmEmotion = "luxury";

      const assetCount = Math.max(2, Math.min(input.assets.length || 3, 6));
      const sceneDuration = Math.max(2, Math.floor(15 / assetCount));
      const scenes = Array.from({ length: assetCount }, (_, i) => ({
        order: i + 1,
        // 只有素材元数据和上传顺序可用；不把文件名推断成画面事实。
        description: `按上传顺序呈现第 ${i + 1} 份素材；画面内容未进行视觉识别。`,
        durationSeconds: sceneDuration,
      }));

      const totalDuration = scenes.reduce((sum, s) => sum + s.durationSeconds, 0);
      const sliceSeconds = parseSliceSeconds(text);
      const wantsVideoSlices = mode !== "image-film" && isVideoSliceRequest(text);
      const wantsKeepOriginal = mode === "video-dub" && isKeepOriginalRequest(text);

      return {
        operation: wantsVideoSlices ? "video-slice" : wantsKeepOriginal ? "keep-original" : "standard",
        sliceSeconds,
        title: `${input.prompt.slice(0, 15)} 商业成片方案`,
        concept: `基于简兮成熟 AI 导演引擎，选用【${topAnchor.name}】风格叙事，结合两段式人声避让与叠画转场。`,
        durationSeconds: Math.max(6, Math.min(60, totalDuration)),
        // 规则兜底不把用户的制作目标原样朗读，也不补充未经核实的产品事实。
        narration: "让每一处细节都被认真呈现，让内容表达更清晰、更有吸引力。",
        scenes,
        style: `简兮商业视觉流（叠化0.7s转场，人声音量0.10/0.22避让）`,
        soundtrack: `情绪曲目 [${bgmEmotion}] 匹配 ${topAnchor.name} 风格`,
        anchor: topAnchor.id,
        voice_id: voiceId,
        bgm_emotion: bgmEmotion,
        packaging: {
          intro: !explicitlyDisabled(text, "开场|片头"),
          ending: !explicitlyDisabled(text, "结尾|片尾"),
          subtitles: !explicitlyDisabled(text, "字幕"),
          bgm: !explicitlyDisabled(text, "背景音乐|BGM|配乐|音乐"),
        },
        variant_type: variantType,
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
  fetchImpl?: typeof fetch;
}): DirectorPlanner {
  const fetchImpl = config.fetchImpl ?? fetch;
  const fallbackPlanner = createHeuristicDirectorPlanner();
  const attachTelemetry = (plan: DirectorPlan, telemetry: DirectorProviderTelemetry): DirectorPlan =>
    Object.assign(plan, { _providerTelemetry: telemetry });

  return {
    async createPlan(input) {
      if (!config.apiKey || config.apiKey === "test-key" || config.apiKey.startsWith("mock-")) {
        const plan = await fallbackPlanner.createPlan(input);
        return attachTelemetry(plan, {
          providerMode: "heuristic", requestedModel: config.model, selectedModel: null,
          modelsAttempted: [], fallbackUsed: true, promptTokens: 0, completionTokens: 0, totalTokens: 0, usageAvailable: false, costUsageAvailable: false,
          failureReason: "模型密钥未配置或处于模拟模式",
        });
      }

      const models = [...new Set([config.model, ...(config.fallbackModels ?? [])].map((model) => model.trim()).filter(Boolean))];
      const modelsAttempted: string[] = [];
      let lastError: unknown;
      for (const model of models) {
      modelsAttempted.push(model);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 12_000);
      try {
        const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            "content-type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.4,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content: buildDirectorSystemPrompt(input),
              },
              {
                role: "user",
                content: buildDirectorUserPrompt(input),
              },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Director provider returned HTTP ${response.status}`);
        const payload: unknown = await response.json();
        const responseData = payload as {
          model?: string;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          choices?: Array<{ message?: { content?: unknown } }>;
        };
        const content = responseData.choices?.[0]?.message?.content;
        if (typeof content !== "string") throw new Error("Director provider returned no structured content");
        const cleanJson = content.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
        const parsed = JSON.parse(cleanJson) as Record<string, unknown>;
        // A clear slicing request is a deterministic operation decision, even if the LLM omits it.
        if (input.mode !== "image-film" && isVideoSliceRequest(input.prompt)) parsed.operation = "video-slice";
        else if (input.mode === "video-dub" && isKeepOriginalRequest(input.prompt)) parsed.operation = "keep-original";
        if (isVideoSliceRequest(input.prompt)) parsed.sliceSeconds = parseSliceSeconds(input.prompt);
        if (!parsed.packaging || typeof parsed.packaging !== "object") {
          parsed.packaging = { intro: true, ending: true, subtitles: true, bgm: true };
        }
        const validatedPlan = DirectorPlanSchema.parse(parsed);
        const selectedModel = typeof responseData.model === "string" ? responseData.model : model;
        const promptTokens = Number(responseData.usage?.prompt_tokens ?? 0);
        const completionTokens = Number(responseData.usage?.completion_tokens ?? 0);
        const totalTokens = Number(responseData.usage?.total_tokens ?? (promptTokens + completionTokens));
        return attachTelemetry(validatedPlan, {
          providerMode: model === config.model ? "primary" : "fallback",
          requestedModel: config.model,
          selectedModel,
          modelsAttempted: [...modelsAttempted],
          fallbackUsed: model !== config.model,
          promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
          completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
          totalTokens: Number.isFinite(totalTokens) ? totalTokens : 0,
          usageAvailable: Boolean(responseData.usage && (responseData.usage.prompt_tokens !== undefined || responseData.usage.completion_tokens !== undefined || responseData.usage.total_tokens !== undefined)),
          costUsageAvailable: Boolean(responseData.usage && responseData.usage.prompt_tokens !== undefined && responseData.usage.completion_tokens !== undefined),
        });
      } catch (error) {
        lastError = error;
      } finally {
        clearTimeout(timeout);
      }
      }
      const plan = await fallbackPlanner.createPlan(input);
      return attachTelemetry(plan, {
        providerMode: "heuristic",
        requestedModel: config.model,
        selectedModel: null,
        modelsAttempted: [...modelsAttempted],
        fallbackUsed: true,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        usageAvailable: false,
        costUsageAvailable: false,
        failureReason: lastError instanceof Error ? lastError.message.slice(0, 240) : "所有配置模型均调用失败",
      });
    },
  };
}
