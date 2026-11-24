/**
 * Copyright (c) 2024-2026 JANSEE (简兮). All Rights Reserved.
 *
 * PROPRIETARY SOURCE-AVAILABLE CODE.
 * This software is licensed under the JANSEE Proprietary Evaluation License (FSL).
 * For architecture review and evaluation only. Commercial use, reproduction,
 * or redistribution without prior written authorization is strictly prohibited.
 *
 * Official Website: https://jansee.cn | Contact: admin@jansee.cn
 */
import { z } from "zod";

export const CreationModeSchema = z.enum(["image-film", "video-dub", "storyboard"]);
export type CreationMode = z.infer<typeof CreationModeSchema>;
export const AspectRatioSchema = z.enum(["9:16", "16:9", "1:1", "4:3"]);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

/**
 * The only creative constraints exposed to the director are physical engine
 * capabilities.  Keep this contract shared by API, workers and clients so a
 * capability never exists in one surface only.
 */
export const EngineCapabilityRegistrySchema = z.object({
  visualEffects: z.object({
    motions: z.array(z.string().min(1)).min(1),
    transitions: z.array(z.string().min(1)).min(1),
    aspectRatios: z.array(AspectRatioSchema).min(1),
    textOverlays: z.array(z.string().min(1)).min(1),
    layouts: z.array(z.string().min(1)).min(1),
    fonts: z.array(z.object({ id: z.string().min(1), label: z.string().min(1), license: z.string().min(1) })).min(1),
    introTemplates: z.array(z.string().min(1)).min(1),
    endingTemplates: z.array(z.string().min(1)).min(1),
    subtitleStyles: z.array(z.string().min(1)).min(1),
  }),
  audioEffects: z.object({
    voices: z.array(z.object({
      id: z.string().min(1),
      label: z.string().min(1),
      gender: z.enum(["male", "female"]).optional(),
      language: z.string().min(1).optional(),
    })).min(1),
    speechSpeedRange: z.tuple([z.number().min(0.85), z.number().max(1.25)]),
    bgmEmotions: z.array(z.string().min(1)).min(1),
    sidechainDucking: z.boolean(),
  }),
});
export type EngineCapabilityRegistry = z.infer<typeof EngineCapabilityRegistrySchema>;

export const ENGINE_VISUAL_CAPABILITIES = {
  motions: ["zoom_in", "zoom_out", "pan_left", "pan_right", "static"],
  transitions: ["fade", "wipe_left", "wipe_right", "zoom_in", "cut"],
  aspectRatios: ["9:16", "16:9", "1:1", "4:3"],
  textOverlays: ["main_hook_title", "bullet_point", "subtitles"],
  layouts: ["layout_t1", "layout_t2", "layout_t3", "layout_t4", "layout_t5"],
  fonts: [
    { id: "noto-sans-sc", label: "思源黑体", license: "OFL" },
    { id: "noto-serif-sc", label: "思源宋体", license: "OFL" },
    { id: "playfair-display", label: "Playfair Display", license: "OFL" },
    { id: "jost", label: "Jost", license: "OFL" },
  ],
  introTemplates: ["cinematic-title", "minimal-brand", "none"],
  endingTemplates: ["brand-cta", "quiet-close", "none"],
  subtitleStyles: ["obsidian-hairline", "minimal-white", "editorial-serif"],
} as const;

export const ENGINE_BGM_EMOTIONS = [
  "exciting_fast", "suspenseful_hook", "emotional_warm", "tech_electronic",
  "warm", "relaxed", "fresh", "cozy", "playful", "energetic",
  "calm_narrative", "inspirational", "tech_future", "luxury",
] as const;

export const CreateDirectorRequestSchema = z.object({
  mode: CreationModeSchema,
  prompt: z.string().trim().min(1).max(2_000),
  assetIds: z.array(z.string().uuid()).min(1).max(9)
    .refine((ids) => new Set(ids).size === ids.length, "素材不能重复"),
  aspectRatio: AspectRatioSchema.default("9:16"),
  idempotencyKey: z.string().uuid(),
}).strict().superRefine((request, context) => {
  if (request.mode === "video-dub" && request.assetIds.length !== 1) {
    context.addIssue({
      code: "custom",
      path: ["assetIds"],
      message: "视频配音必须且只能选择一个视频素材",
    });
  }
  if (request.mode === "storyboard" && request.assetIds.length < 2) {
    context.addIssue({
      code: "custom",
      path: ["assetIds"],
      message: "多视频分镜合成至少需要两个视频素材",
    });
  }
});

export type CreateDirectorRequest = z.infer<typeof CreateDirectorRequestSchema>;

export const JobStatusSchema = z.enum([
  "queued", "inspecting", "planning", "rendering",
  "quality-check", "completed", "failed", "cancelled",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const CAPABILITIES = [
  {
    id: "image-film",
    label: "图片成片",
    description: "几张实拍图，交给导演完成一支完整视频",
    acceptedMedia: ["image"],
    minAssets: 1,
    maxAssets: 9,
  },
  {
    id: "video-dub",
    label: "视频配音",
    description: "一段原始视频，自动完成旁白、字幕、音乐与收束",
    acceptedMedia: ["video"],
    minAssets: 1,
    maxAssets: 1,
  },
  {
    id: "storyboard",
    label: "多视频分镜合成",
    description: "多段视频素材，自动整理节奏与叙事顺序",
    acceptedMedia: ["video"],
    minAssets: 2,
    maxAssets: 9,
  },
] as const satisfies ReadonlyArray<{
  id: CreationMode;
  label: string;
  description: string;
  acceptedMedia: readonly ("image" | "video")[];
  minAssets: number;
  maxAssets: number;
}>;

export function getCapability(mode: CreationMode) {
  return CAPABILITIES.find((item) => item.id === mode)!;
}

