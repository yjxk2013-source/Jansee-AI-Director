import assert from "node:assert/strict";
import test from "node:test";
import { buildDirectorSystemPrompt } from "../apps/api/src/prompt-assembly.ts";
import { DirectorPlanSchema, normalizeCapabilityDrivenPlan } from "../apps/api/src/director.ts";
import { ENGINE_VISUAL_CAPABILITIES } from "@jansee/contracts";

test("capability-driven director output is structurally normalized without losing authored decisions", () => {
  const raw: Record<string, unknown> = {
    director_concept: {
      persona: "冷静的夜间观察者",
      voice_id: "403010",
      speech_speed: 1.12,
      bgm_emotion: "suspenseful_hook",
    },
    storyboards: [{
      material_index: 0,
      duration: 2.75,
      speech_text: "第一句完全由导演写下的钩子。",
      overlay_text: "DON'T SCROLL",
      motion: "zoom_in",
      transition: "cut",
    }],
  };

  normalizeCapabilityDrivenPlan(raw);
  const parsed = DirectorPlanSchema.parse({
    ...raw,
    narration: "第一句完全由导演写下的钩子。",
    speech_speed: raw.speech_speed,
    voice_id: raw.voice_id,
    bgm_emotion: raw.bgm_emotion,
    durationSeconds: raw.durationSeconds,
    scenes: raw.scenes,
  });

  assert.equal(parsed.scenes[0]?.line, "第一句完全由导演写下的钩子。");
  assert.equal(parsed.scenes[0]?.durationSeconds, 2.75);
  assert.equal((parsed.scenes[0] as Record<string, unknown>).motion, "zoom_in");
  assert.equal((parsed.scenes[0] as Record<string, unknown>).transition, "cut");
  assert.deepEqual([...ENGINE_VISUAL_CAPABILITIES.motions], ["zoom_in", "zoom_out", "pan_left", "pan_right", "static"]);
});

test("director prompt injects physical capabilities and explicitly removes persona-pool authority", () => {
  const prompt = buildDirectorSystemPrompt({
    mode: "image-film",
    prompt: "做一支有反差的产品短片",
    aspectRatio: "9:16",
    assets: [{ name: "asset.png", kind: "image", size: 1024 }],
  });

  assert.match(prompt, /Capability Registry/);
  assert.match(prompt, /主播风格层不再是预设候选池/);
  assert.match(prompt, /zoom_in/);
  assert.match(prompt, /sidechainDucking/);
  assert.doesNotMatch(prompt, /本片候选主播池/);
});
