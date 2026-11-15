import { z } from "zod";
import type { CreationMode } from "@jansee/contracts";
// @ts-expect-error anchor-kit has no bundled type declarations
import { rankAnchors, HOST_LIBRARY } from "@jansee/anchor-kit";
// @ts-expect-error prompts/index.js is plain JS module
import { decideVariantLocal, SELL_VARIANT_TYPES, LOCAL_VARIANT_TYPES } from "../prompts/index.js";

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
  title: z.string().trim().min(2).max(60),
  concept: z.string().trim().min(10).max(500),
  durationSeconds: z.number().int().min(6).max(60),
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
  variant_type: z.string().trim().max(50).optional(),
}).strict();
export type DirectorPlan = z.infer<typeof DirectorPlanSchema>;

export interface DirectorPlanner {
  createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan>;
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
        description: `镜头 ${i + 1}：呈现【${input.assets[i]?.name || `分镜 ${i + 1}`}】视觉细节与卖点，转场叠化 0.7 秒。`,
        durationSeconds: sceneDuration,
      }));

      const totalDuration = scenes.reduce((sum, s) => sum + s.durationSeconds, 0);

      return {
        title: `${input.prompt.slice(0, 15)} 商业成片方案`,
        concept: `基于简兮成熟 AI 导演引擎，选用【${topAnchor.name}】风格叙事，结合两段式人声避让与叠画转场。`,
        durationSeconds: Math.max(6, Math.min(60, totalDuration)),
        scenes,
        style: `简兮商业视觉流（叠化0.7s转场，人声音量0.10/0.22避让）`,
        soundtrack: `情绪曲目 [${bgmEmotion}] 匹配 ${topAnchor.name} 风格`,
        anchor: topAnchor.id,
        voice_id: voiceId,
        bgm_emotion: bgmEmotion,
        variant_type: variantType,
      };
    },
  };
}

export function createOpenAICompatiblePlanner(config: {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): DirectorPlanner {
  const fetchImpl = config.fetchImpl ?? fetch;
  const fallbackPlanner = createHeuristicDirectorPlanner();

  return {
    async createPlan(input) {
      if (!config.apiKey || config.apiKey === "test-key" || config.apiKey.startsWith("mock-")) {
        // 无有效大模型密钥时优雅使用启发式成熟导演兜底
        return fallbackPlanner.createPlan(input);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 20_000);
      try {
        const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            "content-type": "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: config.model,
            temperature: 0.4,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content: `你是简兮 JANSEE 的成熟商业短视频导演。
根据用户目标与素材元数据，制定可执行、真实、不虚构素材内容的拍摄后期方案。
必须遵循简兮宪法音画原则：
1. 视觉：相邻分镜必须有叠画过渡（cross-dissolve 0.7秒），绝对禁止硬切；
2. 听觉：两段式音量，有人声区间 BGM 压低避让至 0.10，无人声区间恢复至 0.22 垫底；
3. 主播：从主流主播池 (li-jiaqi, xin-ba, dong-yuhui, luo-yonghao, dundun 等) 中挑选最契合气质的 anchor 与 voice_id；
4. 背景音乐：从可选情绪库 (${CANDIDATE_EMOTIONS.join(", ")}) 中挑选最匹配的 bgm_emotion。
只输出 JSON 对象，字段必须包含：title、concept、durationSeconds、scenes、style、soundtrack、anchor、voice_id、bgm_emotion。scenes 每项包含 order、description、durationSeconds。不得声称已经生成视频。`,
              },
              {
                role: "user",
                content: JSON.stringify({
                  mode: input.mode as CreationMode,
                  goal: input.prompt,
                  aspectRatio: input.aspectRatio,
                  assets: input.assets.map(({ name, kind, size }) => ({ name, kind, sizeBytes: size })),
                }),
              },
            ],
          }),
        });
        if (!response.ok) throw new Error(`Director provider returned HTTP ${response.status}`);
        const payload: unknown = await response.json();
        const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> })
          .choices?.[0]?.message?.content;
        if (typeof content !== "string") throw new Error("Director provider returned no structured content");
        const parsed: unknown = JSON.parse(content);
        return DirectorPlanSchema.parse(parsed);
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
