import test from "node:test";
import assert from "node:assert/strict";
import { decideVariantLocal } from "../apps/api/prompts/index.js";
import { rankAnchors, HOST_LIBRARY } from "@jansee/anchor-kit";
import { buildDuckFilter, normalizeBgmEmotion } from "@jansee/audio-kit";
import { BGM, XFADE } from "@jansee/domain";
import { createHeuristicDirectorPlanner } from "../apps/api/src/director.js";

test("mature engine decides sales variants from text cues", () => {
  const tutorial = decideVariantLocal("教你三步怎么画出自然眼线教程", "sell");
  assert.equal(tutorial, "K-教程演示型");

  const painPoint = decideVariantLocal("厨房顽固油污清洗困扰去除烦恼", "sell");
  assert.equal(painPoint, "A-痛点直击型");

  const emotional = decideVariantLocal("春茶明前头采回甘，送长辈高端伴手礼盒", "sell");
  assert.equal(emotional, "H-情感共鸣型");
});

test("mature engine ranks anchors compatible with variant and provides DNA temperaments", () => {
  const ranked = rankAnchors({ variantType: "B-反差对比型", taskId: "test-task-1" });
  assert.ok(ranked.length > 0);
  // 兼容反差对比型的主播应当包含李佳琦或辛巴
  const ids = ranked.map((a: { id: string }) => a.id);
  assert.ok(ids.includes("li-jiaqi") || ids.includes("xin-ba"));

  const top = ranked[0];
  assert.ok(top.name);
  assert.ok(Array.isArray(top.temperaments) && top.temperaments.length > 0);
});

test("mature engine generates two-stage ducking volume filter following constitution parameters", () => {
  assert.equal(BGM.baseVol, 0.22);
  assert.equal(BGM.duckVol, 0.10);
  assert.equal(XFADE.duration, 0.7);

  const filter = buildDuckFilter([{ start: 1.0, end: 5.0 }], BGM.baseVol, BGM.duckVol);
  assert.ok(filter.includes("volume=0.1"));
  assert.ok(filter.includes("volume=0.22"));
  assert.ok(filter.includes("between(t\\,1.00\\,5.00)"));
});

test("mature engine normalizes emotions and handles synonyms", () => {
  assert.equal(normalizeBgmEmotion("cheerful"), "relaxed");
  assert.equal(normalizeBgmEmotion("healing"), "cozy");
  assert.equal(normalizeBgmEmotion("hopeful"), "warm");
  assert.equal(normalizeBgmEmotion("warm"), "warm");
});

test("heuristic director planner produces complete plan with anchor, voice_id and bgm_emotion", async () => {
  const planner = createHeuristicDirectorPlanner();
  const plan = await planner.createPlan({
    mode: "image-film",
    prompt: "新品极速除油污清洁喷雾，家庭大扫除必备神器",
    aspectRatio: "9:16",
    assets: [
      { name: "油污对比.jpg", kind: "image", size: 1024 * 1024 },
      { name: "使用效果.jpg", kind: "image", size: 1024 * 1024 },
    ],
  });

  assert.ok(plan.title);
  assert.ok(plan.concept);
  assert.ok(plan.scenes.length >= 2);
  assert.ok(plan.anchor);
  assert.ok(plan.voice_id);
  assert.ok(plan.bgm_emotion);
  assert.ok(plan.variant_type);
});

