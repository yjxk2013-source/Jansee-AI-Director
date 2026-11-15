import { z } from "zod";
import type { CreationMode } from "@jansee/contracts";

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
}).strict();
export type DirectorPlan = z.infer<typeof DirectorPlanSchema>;

export interface DirectorPlanner {
  createPlan(input: DirectorPlanResolvedInput): Promise<DirectorPlan>;
}

export function createOpenAICompatiblePlanner(config: {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): DirectorPlanner {
  const fetchImpl = config.fetchImpl ?? fetch;
  return {
    async createPlan(input) {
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
                content: "你是简兮 JANSEE 的商业短视频导演。根据用户目标和素材元数据，制定可执行、真实、不虚构素材内容的拍摄后期方案。只输出 JSON 对象，字段必须为 title、concept、durationSeconds、scenes、style、soundtrack。scenes 每项包含 order、description、durationSeconds。不得声称已经生成视频。",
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
