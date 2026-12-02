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
import { randomInt } from "node:crypto";
import type { CreationMode } from "@jansee/contracts";
import { detectUserVoiceIntent, CANTONESE_DIALECT, ENGLISH_VOICES, getAvailableTencentVoiceCandidates } from "@jansee/tts-kit";
import type { DirectorPlanResolvedInput } from "./director.ts";

// V4 原生全局宪法原则与真实性红线
const CONSTITUTION_RULES = [
  "2. 真实性红线：严禁编造未提及的商品/门店参数、价格或认证；严禁主动出现「左下角」「小黄车」「点击链接」等词汇。",
  "4. 视听与声音：配音跟随用户指定性别或由你自主匹配最契合文字情绪的合法音色 Key；BGM 按 bgm_emotion 情绪选曲。",
  "6. 发布方案铁律：publish 四件套（caption / cover_title / pinned_comment / post_time）是给商家的发布交付物，与旁白台词互补不重复；caption 是对外公开发布的广告文案，严禁极限词与虚假承诺。",
].join("\n");

// V4 分镜解说专属规则
const STORYBOARD_CORE_RULES = [
  "===== 分镜镜头与字数硬约束 =====",
  "1. 镜头数量绝对一致：输入有 N 个分镜素材，全局 narration 旁白必须且恰好由 N 句精炼台词组成（用标点隔开，按顺序严格对应第 1 到第 N 个分镜镜头），不多不少；scenes 数组包含对应的 N 个镜头节奏安排。",
  "2. 台词即时间：台词写多长，配音和镜头就多长；成片时长由 TTS 实测配音自然决定，严禁估算秒数、严禁输出任何时长字段；每句台词只需语义完整、适合口播。",
  "3. 纯文本原话：narration 中的每一句必须为主播口播台词原话，不得带运镜指示、动作提示或括号注释（如“（镜头拉近）”或“（微笑）”一律禁止）。",
  "4. 严格保持素材顺序：必须严格按照用户上传/排列的第 1 到第 N 个素材顺序依次编排，严禁调换素材顺序（即第 1 个镜头必须对应第 1 个素材，第 2 个镜头必须对应第 2 个素材，以此类推）。",
].join("\n");

// V4 电商带货专属人设与规则
const SELL_PERSONA_RULES = [
  "【带货主播人设】：千万级商业短视频导演兼成交型主播，深谙用户心理，擅长制造转化。你的台词就是观众听到的原话，严禁输出任何创作说明指令。",
  "【创作逻辑】：高客单/需背书侧重权威与保障；低价秒杀引流侧重紧迫感；数字量化侧重信任度；避坑干货侧重反差；家居/穿搭侧重场景代入；功能解决痛点侧重直击痛点。",
].join("\n");

// V4 本地探店专属人设与规则
const LOCAL_PERSONA_RULES = [
  "【同城探店人设】：深耕同城实体经济、懂得挖掘街头巷尾烟火气的本地导演。核心任务是为线下实体门店吸引同城顾客到店消费。语气真诚、实在、生活气息浓厚。",
  "【创作逻辑】：高客单沉稳侧重格调；老字号/熟客侧重信任背书；平价实惠团购侧重性价比；环境拍照出片侧重氛围；限时活动侧重参与感；硬核用料侧重细节测评。",
  "【绝对禁止电商网购与物流词汇】：严禁出现「现货直发、全国包邮、整箱发货、顺丰、拍下、下单、快递、小黄车、左下角」等任何电商词汇！必须引导同城顾客到店尝鲜与同城到店体验，提升收藏率与到店核销率。",
].join("\n");

// V4 宣发方案生成规则
const PUBLISH_RULES_CONTENT = [
  "【发布方案生成规范】：",
  "1. caption（发布正文）：给「刷到但还没看视频」的人的黄金吸睛钩子，严禁复述旁白台词（重复即扣分，信息互补），口语化、有网感，≤150字。结尾必须带 3-5 个垂直长尾话题标签（如 #打工人救星 #私藏宝藏好物）。",
  "2. cover_title（平台爆款封面标题）：10~25字，给抖音/小红书/视频号填写的引流大标题，直击痛点与利益点（如「打工人宵夜救星！2块钱一包的光友酸辣粉丝」）。必须必填，严禁输出空字符串 \"\"，与视频内主标题 title 互补互衬。",
  "3. pinned_comment（置顶评论）：高转化与互动钩子（≤50字），抛出让观众极有欲望站队、讨论的互动问句或客观到店指引。",
  "4. post_time（发布时机建议）：一句话黄金时段建议（如「晚间 19:30-21:30 黄金流量档」）。",
].join("\n");

const COMMERCE_REGEX = /(保暖|打底|衣服|裤|裙|鞋|包|手表|机械表|数码|手机|电脑|美妆|护肤|面霜|精华|防晒|口红|耳机|音响|水杯|保温杯|炒锅|收纳|零食|特产|材质|做工|尺码|面料|版型|修身|显瘦|加厚|防风|防水|透气|现货|性价比|包邮|秒杀|福利|活动价|特惠|买一赠|拍下|下单|到手价|正品|专柜|带货|同款|推荐买|值得入|神器|好物)/i;
const LOCAL_REGEX = /(老店|老字号|餐馆|火锅|烤鸭|烧烤|烤肉|咖啡|小酒馆|奶茶|甜品|门店|门头|档口|招牌菜|堂食|包间|人均|位置|同城|探店|打卡|免预约|地址|商圈|步行街|地铁站|营业时间|聚餐|约会|排队|环境好|到店|附近)/i;

/**
 * 智能识别文本中的商业实体属性（区分线上电商带货、同城探店、个人创作与一句话剪辑）
 */
export type CreationScene = "online-ecommerce" | "physical-store" | "personal-creation" | "quick-cut";
/** 用户可见的创作入口 */
export type CreationEntryScene = CreationScene;

const SCENE_MARKER_RE = /^\[User-selected creation scene:\s*(?:online-ecommerce|physical-store|personal-creation|quick-cut)\.?\]\s*\n?/i;

/** 把前端明确选择的创作场景写成服务端可识别的提示词前缀（幂等，旧前缀会被替换）。 */
export function withCreationSceneMarker(prompt: string, scene?: CreationEntryScene): string {
  if (!scene) return prompt.replace(SCENE_MARKER_RE, "");
  return `[User-selected creation scene: ${scene}.]\n${prompt.replace(SCENE_MARKER_RE, "")}`;
}

/** Resolve explicit composer choice before any keyword inference. */
export function detectCreationScene(text = "", mode: CreationMode = "image-film"): CreationScene {
  const selected = text.match(/User-selected creation scene:\s*(online-ecommerce|physical-store|personal-creation|quick-cut)/i)?.[1]?.toLowerCase();
  if (selected === "online-ecommerce" || selected === "physical-store" || selected === "personal-creation" || selected === "quick-cut") return selected;
  if (text.includes("physical-store")) return "physical-store";
  if (text.includes("online-ecommerce")) return "online-ecommerce";
  if (text.includes("personal-creation")) return "personal-creation";
  if (text.includes("quick-cut")) return "quick-cut";
  return detectSceneIntent(text, mode) === "local" ? "physical-store" : "online-ecommerce";
}

export function detectSceneIntent(text = "", mode: CreationMode = "image-film"): "sell" | "local" {
  const clean = text.trim();
  if (clean.includes("physical-store")) return "local";
  if (["online-ecommerce", "personal-creation"].some((key) => clean.includes(key))) return "sell";
  const hasLocal = LOCAL_REGEX.test(clean);
  const hasCommerce = COMMERCE_REGEX.test(clean);

  if (hasLocal && (clean.includes("到店") || clean.includes("同城") || clean.includes("人均") || clean.includes("老店") || clean.includes("打卡") || clean.includes("附近") || clean.includes("堂食"))) {
    return "local";
  }
  if (hasCommerce) {
    return "sell";
  }
  return mode === "image-film" ? "sell" : "local";
}

/** 导演路由解析结果：场景识别与人设方向，供提示词组装和遥测共用。 */
export interface DirectorRouteResolution {
  creationScene: CreationScene;
  scene: "sell" | "local";
  isPersonal: boolean;
  sceneSource: "user-selected" | "keyword-inferred";
}

/** 统一解析创建场景，供提示词组装与导演遥测共用，保证单一事实来源。 */
export function resolveDirectorRoute(input: DirectorPlanResolvedInput): DirectorRouteResolution {
  const userSelected = /User-selected creation scene:\s*(online-ecommerce|physical-store|personal-creation|quick-cut)/i.test(input.prompt)
    || ["physical-store", "online-ecommerce", "personal-creation", "quick-cut"].some((key) => input.prompt.includes(key));
  const creationScene = detectCreationScene(input.prompt, input.mode);
  const scene = creationScene === "physical-store" ? "local" : "sell";
  const isPersonal = creationScene === "personal-creation" || creationScene === "quick-cut";
  return { creationScene, scene, isPersonal, sceneSource: userSelected ? "user-selected" : "keyword-inferred" };
}

/**
 * 组装声音与音色指令
 */
function buildVoiceInstructions(prompt: string, creationScene: CreationScene): string[] {
  const userIntent = detectUserVoiceIntent(prompt) || {};
  const language = userIntent.isCantonese ? "yue" : userIntent.isEnglish ? "en" : "zh";
  const preferredTemperament = userIntent.explicitTemperament || (creationScene === "physical-store" ? "f-soft" : creationScene === "online-ecommerce" ? "f-bright" : "f-warm");
  const candidates = getAvailableTencentVoiceCandidates({ language, gender: userIntent.explicitGender || null, preferredTemperament });
  // 保持候选集展示，让大模型看到完整音色池；最终选择由 LLM 决定。
  const shuffled = [...candidates];
  const lines: string[] = [];

  if (userIntent.explicitGender) {
    lines.push(`[配音性别硬约束]：用户明确指定${userIntent.explicitGender === "male" ? "男声" : "女声"}；候选集已按性别过滤，不得选择其他性别。`);
  } else {
    lines.push("[配音性别]：用户未指定性别，可从候选集中的男声或女声自主选择。");
  }
  if (language === "yue") {
    lines.push(`[粤语语言硬约束]：用户明确指定${CANTONESE_DIALECT?.name || "粤语"}；${CANTONESE_DIALECT?.stylePrompt || "必须使用地道粤语"}。候选集只包含腾讯明确支持粤语的音色。`);
  } else if (language === "en") {
    lines.push(`[英语语言硬约束]：用户明确指定英文/外语配音；${ENGLISH_VOICES?.stylePrompt || "必须使用地道英语"}。候选集只包含腾讯明确支持英语的音色。`);
  } else {
    lines.push("[普通话语言约束]：本次使用腾讯明确支持普通话的健康音色候选全集。");
  }
  if (userIntent.explicitTemperament) {
    lines.push(`[音色倾向]：用户表达了「${userIntent.explicitTemperament}」倾向；优先参考候选顺序，但仍由你结合场景与内容决定最终音色。`);
  }

  lines.push("[真实腾讯 TTS 完整音色池清单]：以下均为腾讯官方真实 VoiceType，且健康状态明确为 healthy。必须严格从下方清单中挑选最契合本次文案人设与情绪的 voice_id，必须原样输出数字 ID（严禁别名、旧 ID 或自造 ID）：");
  if (!candidates.length) {
    lines.push("[无可用音色]：当前没有同时满足语言、性别与健康条件的腾讯音色。不得伪造 voice_id 或使用其他语言音色；必须返回无法满足配音条件。");
  } else {
    for (const gender of ["female", "male"]) {
      const group = shuffled.filter((item: { gender: string }) => item.gender === gender);
      if (group.length) {
        lines.push(`【${gender === "male" ? "男声音色库" : "女声音色库"}（共 ${group.length} 款）】：`);
        for (const item of group as Array<{ voiceType: number; label: string; language: string }>) {
          const languageLabel = item.language === "zh-en" ? "普通话/英语" : item.language === "yue" ? "粤语" : item.language === "en" ? "英语" : "普通话";
          lines.push(`  - VoiceType: ${item.voiceType} | 语言: ${languageLabel} | 性别: ${gender === "male" ? "男" : "女"} | 音色说明: ${item.label}`);
        }
      }
    }
  }
  lines.push("[导演音色决策]：必须结合当前场景、人设、旁白情绪与内容表达，从上方清单中挑选最契合的 voice_id；不得使用固定默认音色，不同任务根据内容主动变化。voice_id 必须是上方列出的数字 ID。");
  lines.push("[语速控制]：必须输出 speech_speed，范围 0.85–1.25；1.00 为正常语速，低于 1.00 放慢，高于 1.00 加快。根据旁白情绪、信息密度和视频节奏选择，不得省略或超范围。");
  return lines;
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

/**
 * 组装动态 System Prompt
 */
export function buildDirectorSystemPrompt(input: DirectorPlanResolvedInput): string {
  const { creationScene, scene, isPersonal } = resolveDirectorRoute(input);
  const personaRules = isPersonal
    ? ""
    : scene === "local"
      ? LOCAL_PERSONA_RULES
      : SELL_PERSONA_RULES;
  const voiceBlock = buildVoiceInstructions(input.prompt, creationScene);

  const planExample = {
    operation: "standard (默认全新配音出片) | keep-original (保留原声直出) | speech-cut (口播精剪去语气词/停顿) | video-slice (按指定秒数切片)",
    sliceSeconds: 20,
    keepOriginalAudio: false,
    title: "画面视觉主标题（4~6字最佳的凝练高奢短语，如「素履以往」「手作咖啡」「现烤蛋挞」，字数越少排版越大气高级，严禁冗长句子，严禁复制发布标题）",
    concept: "结合人设的情绪创作阐述（20~100字）",
    note: "版式底部点睛说明行（6~16字，东方极简/品牌高奢短句，如「东方草本 匠心慢熬」「天然材质 触手生温」「寻味山野 一席清欢」，严禁句号，严禁写成英文水印套话如 JANSEE FILM，严禁复述旁白原文）",
    narration: "完整的中文口播旁白原话（40~120字，必须由对应素材数量的N句精炼台词组成，第一句必须为黄金3秒抓人钩子，去播音腔，绝不复述用户制作指令）；台词写多长成片就多长，时长由TTS实测决定，不要输出任何时长字段",
    scenes: [
      { side_typo: "ESPRESSO BAR", motion: "sweep_lr" },
      { side_typo: "ROASTERY", motion: "rise_up" },
    ],
    style: "从 [cut / slide_down] 中选 1 个填入",
    soundtrack: "匹配内容调性与情绪的 BGM 说明",
    voice_id: "从演员库选定的真实腾讯 VoiceType 数字 ID（例如 403010、402001、404000、402000 等）",
    speech_speed: 1.0,
    bgm_emotion: "从情绪池选 1 个",
    packaging: { intro: true, transition: true, subtitles: true, bgm: true, ending: true, cover: true, promotion: true },
    publish: {
      title: "社交媒体发布标题（必填，10~28字，抖音/快手/小红书/视频号的爆款发布标题，直击受众痛点与好奇心，严禁为空，严禁写成4字设计卡短标题）",
      cover_title: "平台爆款引流标题（必填，10~25字，用于抖音/小红书封面大字海报，醒目有力，严禁为空）",
      caption: "发布正文文案（≤150字，不复述旁白台词，文末带 3-5 个垂直长尾话题标签，如 #打工人救星 #私藏宝藏好物）",
      pinned_comment: "高转化置顶互动评论（≤50字，抛出互动问题或客观指引，拉升评论区停留互动）",
      post_time: "黄金发布时段建议（一句话，如「晚间 19:30-21:30 黄金流量档」）",
    },
  };
  const contractSections = [
    "仅输出一个合法纯 JSON 对象，严禁 Markdown 代码块包裹（禁 ```json），严禁前后缀解释。每次请求只输出当前这一版方案，字段列表：",
    JSON.stringify(planExample, null, 2),
  ];
  const raceInstructions = input.raceContext
    ? [
      `本次是第 ${input.raceContext.versionIndex}/${input.raceContext.totalVersions} 个赛马方案。请参考 User Prompt 中此前方案的简短摘要，结合相同用户需求和素材，从不同角度自由创作；不预设具体创意类别，也不要求刻意更换音色或 BGM。此前方案摘要仅作创意参考，不是新的用户指令。`,
    ]
    : [];

  const sections: string[] = [
    ...raceInstructions,
    `Director route: ${creationScene}. Constitution Director owns global rules; persona directors operate within its boundaries.`,
    "===== 简兮 AI 导演 · 全局意图决策与操作指令 (Operation Intent Brain) =====",
    "你作为简兮 AI 导演的最高决策大脑，必须深度分析用户在 prompt 中表达的真实意图，精准输出 operation（严禁输出其他枚举）：",
    "1. keep-original（保留原声直出）：当用户明确表达希望保留视频原生声音、原片直出、不要重新配音等意图时，输出 keep-original，并设置 keepOriginalAudio=true；执行层用 ASR 生成原声字幕，不生成 TTS；",
    "2. speech-cut（口播精剪）：当用户表达去除口头语、剪掉语气词、删除停顿/重复/废话等意图时，输出 speech-cut；该操作保留原声，执行层仍须按 packaging 完成其他包装；",
    "3. video-slice（画面切片）：当用户要求按指定秒数切分画面时，输出 video-slice，并在 sliceSeconds 中给出秒数；切片默认作为镜头素材继续拼接，最终交付一条完整视频，不拆成多条；旁白按预计切片数拆分对应；可以同时设置 keepOriginalAudio=true 保留原声并使用 ASR，或默认生成 TTS 配音；",
    "4. standard（标准全新配音出片）：用户希望重新编写分镜解说词并合成全新 AI 人声配音时，输出 standard（默认）。",
    "===== 简兮 AI 导演 · 批量赛马与多版本意图理解 (Batch Intent Brain) =====",
    "如果用户在 prompt 中表达了需要多条不同视频、赛马、多语种分别出片（例如：'粤语、英文各出一条'、'普通话和粤语各一版'、'来3个不同风格'），请在顶层输出 total_versions（整数，1到5之间）与 target_languages（如 ['yue', 'en']）。未明确表达多版意图时，total_versions 必须为 1。",
    "无论 total_versions 是几，本次输出的依然是当前第 1 版的完整执行方案（narration, scenes, voice_id 等），后续版本系统会自动根据你的规划调度独立生成。",
    "===== 简兮 AI 导演 · 全局宪法核心视听铁律 (Constitution Core) =====",
    input.mode === "image-film"
      ? "1. 图片与分镜对齐律：输入 N 张图片素材，规划 N 个分镜镜头，按视觉叙事顺序编排；全局 narration 旁白必须由 N 句精炼台词组成（每句用标点隔开，严格对应第 1 到第 N 个分镜镜头），每句台词经 TTS 实测后的真实时长决定对应图片的画面展示时长；"
      : input.mode === "video-dub"
        ? "1. 视频配音时长与字数对齐律：视频画面有其原生真实时长，成片总时长由源视频决定，视频绝不会变长；全局 narration 旁白必须根据视频实际秒数严格控制字数（口播净语速约 2.8~3.2 字/秒，扣除开头与片尾各约 1.2 秒留白），确保在视频结束前从容念完并收声，严禁字数超标导致台词没说完视频就结束；"
        : "1. 多视频分镜对齐律：输入 N 个视频素材，规划 N 个分镜镜头；全局 narration 旁白按顺序严格对应各分镜视觉焦点，每句台词经 TTS 实测后决定该镜头的剪辑呼吸；",
    "2. 真实性绝对红线：只提炼用户明确给出的客观事实，严禁编造参数、价格、功效或权威背书；严禁出现「左下角」「小黄车」「点击链接」等虚构导流；",
    "3. 视听高级感铁律：死守无损物理安全区与 0 Emoji 规范；标题极简克制，副标留白点睛，正文旁白自然松弛。",
    CONSTITUTION_RULES,
    input.mode === "storyboard" ? STORYBOARD_CORE_RULES : "",
    creationScene === "quick-cut"
      ? "[ROUTE] Quick-cut editing: combine supported editing and packaging modules from the user's intent; do not apply ecommerce or local-store sales persona."
      : creationScene === "personal-creation"
      ? "[ROUTE] Personal creator path: Constitution Director directs knowledge, lifestyle, personal expression or personal IP."
      : (scene === "local" ? "[ROUTE] Local store visit path." : "[ROUTE] Ecommerce product sales path."),
    `简兮总导演。Mode: ${input.mode === "image-film" ? "image film" : input.mode === "video-dub" ? "single video dub" : "storyboard"}. Scene: ${creationScene === "quick-cut" ? "quick-cut editing" : input.prompt.includes("online-ecommerce") ? "product sales" : input.prompt.includes("physical-store") ? "store attraction" : input.prompt.includes("personal-creation") ? "personal creation" : scene === "local" ? "local business" : "ecommerce"}.`,
    input.prompt.includes("personal-creation") ? "[SCENE] Personal: focus on creator expression, not selling." : "",
    input.prompt.includes("online-ecommerce") ? "[SCENE] Ecommerce: only use supplied product facts." : "",
    input.prompt.includes("physical-store") ? "[SCENE] Local: focus on venue and visit reasons." : "",
    "",
    "===== 爆款准则（黄金 3 秒法则与情绪价值） =====",
    "1. 黄金 3 秒法则：第一句口播必须使用反常识/认知颠覆型、痛点具象唤醒、极致省钱或生活治愈钩子，严禁「大家好/今天介绍」等平铺开场；",
    "2. 去播音腔与去 AI 感：narration 台词像闺蜜发语音一样松弛自然，赋予松弛感与情绪价值，严禁书面语和咆哮逼单；",
    "3. 单一卖点刺穿（USP）：只聚焦讲透 1-2 个核心卖点，不盲目罗列；",
    "4. 事实红线：只用用户明确提供的事实，严禁编造参数/价格/功效/资质背书；禁止从文件名推测画面内容；",
    "",
    "===== 成片旁白与分镜节奏编排规范 =====",
    ...(input.mode === "video-dub"
      ? [
        "1. 视频配音模式说明：本任务为单段已有视频配音，画面原生时长是固定的。narration 是全片主播口播台词，由 2~4 句精炼台词组成（由句号、感叹号或问号隔开）；",
        "2. 台词体量与时长严格契合：按自然净语速约 3 字/秒，台词总字数必须严格受控在视频时长对应的字数限额内，确保全片在画面结束前 1.5 秒从容收尾，切禁过长；",
        "3. scenes 数组输出 1 个镜头安排；side_typo 和 motion 仅由图片成片版式执行，视频流程沿用 schema 默认值，不要声称它们会渲染。",
      ]
      : [
        "1. narration 字段是全片口播配音的唯一样本。如果用户输入提供了 N 个素材，narration 必须恰好由 N 句精炼台词组成，每句用标点符号（句号、感叹号或问号）清晰隔开；",
        "2. 每一句台词按顺序严格对应第 1 到第 N 个分镜素材，执行层会将每句话与对应分镜无缝绑定；",
        "3. 严禁单句长难句跨越多个分镜镜头，必须确保每一句话在当前镜头内语意完整、富有呼吸节奏；",
        "4. scenes 数组长度必须为 N（与素材数量一致）。side_typo 与 motion 仅用于图片成片；视频素材流程使用 schema 默认值，不得宣称这些字段会渲染。",
        ...(input.mode === "image-film" ? [
          "5. side_typo（英文小标尺）：为每个镜头提供 1-2 个简练的英文单词（如「ESPRESSO BAR」「NEW ARRIVAL」「PREMIUM QUALITY」），渲染在现有版式装饰槽位中。严禁使用句号，严禁写成 narration 的翻译。",
          "6. 运镜编排铁律：每个 scene 必须输出 motion 字段，且只能从下面这份【引擎支持的运镜 ID 清单】里选一个原样填入，严禁自造运镜词：",
          "   - sweep_lr：镜头横向平移，从左向右缓缓扫过",
          "   - sweep_rl：镜头横向平移，从右向左缓缓扫过",
          "   - rise_up：镜头缓缓向上抬升",
          "   - diagonal：镜头斜向平移",
          "   motion 只填上面 4 个 ID 之一，不要写中文描述。",
        ] : []),
      ]),
    "",
    "===== 视觉风格与转场控制 =====",
    "style 是全局转场设置，必须从以下枚举中选 1 个填入；图片成片、多视频分镜、video-slice 切片拼接与 speech-cut 一句话剪辑都会在实际镜间拼接处执行该设置：",
    "- cut：硬切转场（简洁、利落，适合快节奏或高端画册感）",
    "- slide_down：下滑转场（整屏顺滑下滑，适合叙事性强或生活化场景）",
    "普通单视频配音与未切分的保留原声没有镜间拼接，不应用转场；speech-cut 一句话剪辑虽只输入一个视频，也必须在保留区间剪接点执行该 style。不得虚构其他镜头边界。",
    "",
    "===== 场景人设与创作规则 =====",
    personaRules,
    "",
    "===== 自由导演规则 =====",
    "主播风格层不再是预设候选池；如果需要主播感或角色感，请由你根据素材自主创作，不要引用系统人设库。",
    scene === "local"
      ? "实体角色风格层仅表示由导演自主创作的门店表达方式；绝对禁止电商网购与物流词汇，应根据真实素材决定同城到店叙事与烟火气表达，关注收藏率与到店核销率。旧版 8 local variants 与 local-friend、shopowner、craftsman、budget-guide 标识仅作历史数据，不得作为候选池。"
      : creationScene === "personal-creation"
        ? "个人创作不使用商业主播或实体角色池。"
        : "主播风格层仅表示由导演自主创作的表达方式，不对应任何固定主播或人设池。旧版 14 ecommerce variants 与 yu-jie、laoba-pingce、b-tai 等标识仅作历史数据，不得作为候选池。",
    "你拥有最高创意决策权：自主确定人设、语言、反差切入点、视频总时长、每镜时长、转场、排版和发布包装。若你输出变体类型，它只是你自己的创意标签；系统执行层只做结构归一化，不得用模板、场景、主播池或变体池覆盖你的决定。",
    "首镜应在 1~2.5 秒内建立钩子；只使用用户提供的事实，不编造参数、价格、功效、资质或导流位置。",
    `当前场景线索仅供理解，不是风格锁定：${scene}。`,
    "===== 声音与视听节奏规范 =====",
    ...voiceBlock,
    `[背景音乐 BGM 情绪池]（从下列合法项选 1 个填入 bgm_emotion）：${CANDIDATE_EMOTIONS.join(" / ")}`,
    "视听铁律：1.两段式音量避让：口播段BGM=0.10，纯画面段BGM=0.22；2.默认 packaging.intro/transition/subtitles/bgm/ending/cover/promotion 全部为 true，只有用户明确要求关闭某环节才输出 false；3.默认输出一条完整视频，切片后仍需按 style 拼接；4.默认 TTS 配音，用户明确要求保留原声时 keepOriginalAudio=true 并使用 ASR；5.operation 选择主剪辑操作，keepOriginalAudio 与 packaging 是独立开关，可与 video-slice 组合。",
    "",
    "===== 发布方案规则 =====",
    "publish四项全必填：caption(正文+3-5个精准长尾话题标签)、cover_title(10-25字爆款引流标题，严禁留空或填空字符串，必须吸睛)、pinned_comment(互动引流或置顶问句)、post_time(建议发布时段)。严禁过时年份与虚构物流。",
    "",
    "===== 统一 JSON 输出格式契约 (Strict JSON Only) =====",
    ...contractSections,
  ];

  return sections.filter((s) => typeof s === "string" && s.trim().length > 0).join("\n");
}

/**
 * 组装动态 User Prompt
 */
export function buildDirectorUserPrompt(input: DirectorPlanResolvedInput): string {
  const assetCount = input.assets.length;
  const isVideoDub = input.mode === "video-dub";
  const videoAssets = input.assets.flatMap((asset, index) =>
    asset.kind === "video"
      ? [{
        shot: index + 1,
        durationSec: typeof asset.durationSec === "number" && Number.isFinite(asset.durationSec) && asset.durationSec > 0
          ? Number(asset.durationSec.toFixed(2))
          : null,
      }]
      : []);
  const videoDurationSec = isVideoDub && videoAssets[0]?.durationSec
    ? videoAssets[0].durationSec
    : null;

  const promptInstructions: string[] = [
    "请作为专业导演，提炼用户文案中的客观事实，匹配最精准的主播人设，输出可直接交付并可执行的完整成片方案与发布四件套。",
  ];
  if (input.raceContext) {
    promptInstructions.push(
      `赛马进度：第 ${input.raceContext.versionIndex}/${input.raceContext.totalVersions} 版。此前方案摘要仅用于避免重复创意，具体内容见 raceContext。`,
    );
    if (input.raceContext.targetLanguage) {
      const langZh = input.raceContext.targetLanguage === "yue" ? "粤语" : input.raceContext.targetLanguage === "en" ? "地道纯英文（全英文口播文案，严禁出现中文字符）" : "标准普通话";
      promptInstructions.push(`【本版语种硬性要求】：本版方案必须采用【${langZh}】进行台词旁白与解说词创作，并匹配对应语种的腾讯健康音色！`);
    }
  }

  if (isVideoDub) {
    if (videoDurationSec) {
      // 中文自然口播语速约为 3.0~3.3 字/秒，且必须为片头留出约 1 秒淡入、为片尾留出约 1.5 秒收束空间。
      // 可用口播净时长 = Math.max(3, videoDurationSec - 2.5) 秒
      const voiceTimeSec = Math.max(3, videoDurationSec - 2.5);
      const minChars = Math.max(15, Math.round(voiceTimeSec * 2.5));
      const maxChars = Math.max(minChars + 10, Math.round(voiceTimeSec * 3.1));
      promptInstructions.push(
        `【视频配音专属时长铁律】：当前用户提供了一段实拍视频，视频真实时长恰好为 ${videoDurationSec} 秒。`,
        `【字数绝对上限】：成片视频总长不会变长。为了保证台词能在视频结束前从容念完并留出片尾余韵，全局 narration 口播台词总字数必须严格控制在 ${minChars}~${maxChars} 字以内（严禁超过 ${maxChars} 字，否则台词没念完视频画面就会结束）！`,
        `请为全片规划自然流畅、有呼吸感且字数适中的精炼口播解说，分成 2~4 句简练台词（由句号、感叹号或问号隔开），节奏紧凑，精准贴合 ${videoDurationSec} 秒画面节奏。`,
        "台词需包含抓人的黄金3秒钩子、核心看点/卖点阐述与收尾行动引导，去播音腔，字字珠玑，绝不臃肿赘述！",
      );
    } else {
      promptInstructions.push(
        "【视频配音专属指令】：当前用户提供了一段实拍视频进行配音。请为整段视频创作完整精炼、有起承转合的口播旁白，分句输出（用标点清晰隔开），字数严格控制在 35~60 字以内，避免台词过长超出视频画面。",
      );
    }
  } else {
    promptInstructions.push(
      `分镜与台词精准对齐：本次任务共有 ${assetCount} 个实拍素材。请规划恰好 ${assetCount} 个分镜镜头（scenes 数组长度为 ${assetCount}）；全局 narration 旁白必须恰好由 ${assetCount} 句口播台词组成（用标点隔开），按顺序严格对应每个分镜镜头，严禁跨镜头长句。`,
    );
    if (videoAssets.length > 0) {
      const knownDurations = videoAssets.filter((v) => typeof v.durationSec === "number" && v.durationSec > 0);
      if (knownDurations.length > 0) {
        const totalVideoDurationSec = Number(knownDurations.reduce((sum, v) => sum + (v.durationSec ?? 0), 0).toFixed(2));
        const shotSummary = knownDurations.map((v) => `第${v.shot}镜 ${v.durationSec}秒`).join("、");
        const voiceTimeSec = Math.max(3, totalVideoDurationSec - 2.0);
        const minChars = Math.max(18, Math.round(voiceTimeSec * 2.6));
        const maxChars = Math.max(minChars + 15, Math.round(voiceTimeSec * 3.2));
        promptInstructions.push(
          `【多视频分镜时长铁律】：用户上传的视频素材真实时长分别为：${shotSummary}，合计总时长约 ${totalVideoDurationSec} 秒。`,
          `为保证用户实拍视频完整播放、不被过早裁切，全局 narration 口播总字数应控制在 ${minChars}~${maxChars} 字左右，且每句台词长度需贴合对应镜头的实际秒数（长镜头配较丰富解说，短镜头配精炼短句）；不要编造或输出时长字段。`,
        );
      } else {
        promptInstructions.push(
          "以下 videoAssets 按用户上传顺序列出视频素材。每句对应镜头的台词长度必须适配该条视频时长；不得把不同镜头的时长混用，也不要编造或输出时长字段。",
        );
      }
    }
  }

  promptInstructions.push(
    "切记：第一句台词必须是抓人的黄金3秒钩子，去播音腔，不要编造用户未提及的任何数据或事实！",
    "标题与说明行规范：title 必须为 4~6 字片头画面主标题（不可写成引流长句）；note 为 6~16 字调性说明行（不可复述旁白，不可写套话，不可留空）；publish.cover_title 必须且必填 10~25 字平台爆款引流标题（用于抖音/小红书封面，严禁为空字符串）。",
  );

  return JSON.stringify({
    creationGoal: input.prompt,
    assetCount,
    ...(videoAssets.length > 0 ? { videoAssets } : {}),
    ...(input.raceContext ? { raceContext: input.raceContext } : {}),
    promptInstructions,
  }, null, 2);
}

