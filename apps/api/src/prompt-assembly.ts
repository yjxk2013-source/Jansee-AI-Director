import fs from "node:fs";
import path from "node:path";
import { randomInt } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { CreationMode, EngineCapabilityRegistry } from "@jansee/contracts";
import { ENGINE_BGM_EMOTIONS, ENGINE_VISUAL_CAPABILITIES } from "@jansee/contracts";
import { detectUserVoiceIntent, CANTONESE_DIALECT, ENGLISH_VOICES, getAvailableTencentVoiceCandidates } from "@jansee/tts-kit";
import type { DirectorPlanResolvedInput } from "./director.ts";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function resolvePromptsDir(): string {
  const candidates = [
    path.resolve(currentDir, "../prompts"),
    path.resolve(process.cwd(), "apps/api/prompts"),
    path.resolve(currentDir, "../../apps/api/prompts"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.existsSync(path.join(candidate, "constitution.md"))) {
      return candidate;
    }
  }
  return candidates[0]!;
}

const PROMPT_DIR = resolvePromptsDir();

function safeReadFile(filename: string): string {
  try {
    const fullPath = path.join(PROMPT_DIR, filename);
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, "utf-8");
    }
  } catch {
    // fallback below
  }
  return "";
}

// 缓存各提示词文档资产
const CONSTITUTION_MD = safeReadFile("constitution.md");
const PUBLISH_RULES_MD = safeReadFile("publish-rules.md");
// Keep global constitution principles, excluding its legacy JSON schema (V4 owns the output contract).
const CONSTITUTION_RULES_MD = CONSTITUTION_MD.split(/^# ==================== 2\..*$/m)[0]!.trim();
// Add storyboard constraints without the legacy output schema.

const COMMERCE_REGEX = /(保暖|打底|衣服|裤|裙|鞋|包|手表|机械表|数码|手机|电脑|美妆|护肤|面霜|精华|防晒|口红|耳机|音响|水杯|保温杯|炒锅|收纳|零食|特产|材质|做工|尺码|面料|版型|修身|显瘦|加厚|防风|防水|透气|现货|性价比|包邮|秒杀|福利|活动价|特惠|买一赠|拍下|下单|到手价|正品|专柜|带货|同款|推荐买|值得入|神器|好物)/i;
const LOCAL_REGEX = /(老店|老字号|餐馆|火锅|烤鸭|烧烤|烤肉|咖啡|小酒馆|奶茶|甜品|门店|门头|档口|招牌菜|堂食|包间|人均|位置|同城|探店|打卡|免预约|地址|商圈|步行街|地铁站|营业时间|聚餐|约会|排队|环境好|到店|附近)/i;

/**
 * 智能识别文本中的商业实体属性（区分线上电商带货与同城探店）
 */
export type CreationScene = "online-ecommerce" | "physical-store" | "personal-creation";

/** Resolve explicit composer choice before any keyword inference. */
export function detectCreationScene(text = "", mode: CreationMode = "image-film"): CreationScene {
  const selected = text.match(/User-selected creation scene:\s*(online-ecommerce|physical-store|personal-creation)/i)?.[1]?.toLowerCase();
  if (selected === "online-ecommerce" || selected === "physical-store" || selected === "personal-creation") return selected;
  if (text.includes("physical-store")) return "physical-store";
  if (text.includes("online-ecommerce")) return "online-ecommerce";
  if (text.includes("personal-creation")) return "personal-creation";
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

/** 导演路由解析结果：场景识别、人设方向与系统锁定变体，用于提示词组装与遥测上报。 */
export interface DirectorRouteResolution {
  creationScene: CreationScene;
  scene: "sell" | "local";
  isPersonal: boolean;
  decidedVariant: string | null;
  sceneSource: "user-selected" | "keyword-inferred";
}

/** 统一解析创建场景与锁定变体，供提示词组装与导演遥测共用，保证单一事实来源。 */
export function resolveDirectorRoute(input: DirectorPlanResolvedInput): DirectorRouteResolution {
  const userSelected = /User-selected creation scene:\s*(online-ecommerce|physical-store|personal-creation)/i.test(input.prompt)
    || ["physical-store", "online-ecommerce", "personal-creation"].some((key) => input.prompt.includes(key));
  const creationScene = detectCreationScene(input.prompt, input.mode);
  const scene = creationScene === "physical-store" ? "local" : "sell";
  const isPersonal = creationScene === "personal-creation";
  const decidedVariant = null;
  return { creationScene, scene, isPersonal, decidedVariant, sceneSource: userSelected ? "user-selected" : "keyword-inferred" };
}

function buildCapabilityRegistry(input: DirectorPlanResolvedInput): EngineCapabilityRegistry {
  const userIntent = detectUserVoiceIntent(input.prompt) || {};
  const language = userIntent.isCantonese ? "yue" : userIntent.isEnglish ? "en" : "zh";
  const candidates = getAvailableTencentVoiceCandidates({
    language,
    gender: userIntent.explicitGender || null,
    limit: 8,
    preferredTemperament: userIntent.explicitTemperament || null,
  });
  return {
    visualEffects: {
      motions: [...ENGINE_VISUAL_CAPABILITIES.motions],
      transitions: [...ENGINE_VISUAL_CAPABILITIES.transitions],
      aspectRatios: [...ENGINE_VISUAL_CAPABILITIES.aspectRatios],
      textOverlays: [...ENGINE_VISUAL_CAPABILITIES.textOverlays],
      layouts: [...ENGINE_VISUAL_CAPABILITIES.layouts],
      fonts: [...ENGINE_VISUAL_CAPABILITIES.fonts],
      introTemplates: [...ENGINE_VISUAL_CAPABILITIES.introTemplates],
      endingTemplates: [...ENGINE_VISUAL_CAPABILITIES.endingTemplates],
      subtitleStyles: [...ENGINE_VISUAL_CAPABILITIES.subtitleStyles],
    },
    audioEffects: {
      voices: candidates.map((voice: { voiceType: number; label: string; gender: "male" | "female"; language: string }) => ({
        id: String(voice.voiceType), label: voice.label, gender: voice.gender, language: voice.language,
      })),
      speechSpeedRange: [0.8, 1.5],
      bgmEmotions: [...ENGINE_BGM_EMOTIONS],
      sidechainDucking: true,
    },
  };
}

/**
 * 组装声音与音色指令
 */
function buildVoiceInstructions(prompt: string, creationScene: CreationScene): string[] {
  const userIntent = detectUserVoiceIntent(prompt) || {};
  const language = userIntent.isCantonese ? "yue" : userIntent.isEnglish ? "en" : "zh";
  const preferredTemperament = userIntent.explicitTemperament || (creationScene === "physical-store" ? "f-soft" : creationScene === "online-ecommerce" ? "f-bright" : "f-warm");
  const candidates = getAvailableTencentVoiceCandidates({ language, gender: userIntent.explicitGender || null, limit: 8, preferredTemperament });
  // 随机调整候选展示顺序，打破模型对固定首位音色的偏好；最终选择仍由 LLM 完成。
  const shuffled = [...candidates];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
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
    lines.push("[普通话语言约束]：本次使用腾讯明确支持普通话的健康音色候选。");
  }
  if (userIntent.explicitTemperament) {
    lines.push(`[音色倾向]：用户表达了「${userIntent.explicitTemperament}」倾向；优先参考候选顺序，但仍由你结合场景、人设 DNA 和内容决定最终音色。`);
  }

  lines.push("[真实腾讯 TTS 动态候选集]：以下数字均为腾讯官方 VoiceType，且在本次提示词组装时健康状态明确为 healthy。只能从本次候选集选择一个 voice_id，必须原样输出数字 ID；禁止输出别名、旧 ID 或自行编造 ID。");
  if (!candidates.length) {
    lines.push("[无可用音色]：当前没有同时满足语言、性别与健康条件的腾讯音色。不得伪造 voice_id 或使用其他语言音色；必须返回无法满足配音条件。");
  } else {
    for (const gender of (randomInt(2) === 0 ? ["male", "female"] : ["female", "male"])) {
      const group = shuffled.filter((item: { gender: string }) => item.gender === gender);
      if (group.length) lines.push(`${gender === "male" ? "男声" : "女声"}候选：${group.map((item: { voiceType: number; label: string }) => `${item.voiceType}（${item.label}）`).join(" / ")}`);
    }
    lines.push(`本次候选数量：${candidates.length}；候选上限：8。候选不足时只提供全部合格音色，不得跨语言或跨性别凑数。`);
  }
  lines.push("[导演音色决策]：必须结合当前场景、人设 DNA、旁白情绪与内容表达，从本次候选中明确选择 voice_id；不得使用固定默认音色，不得总是选择候选列表第一项。不同任务应根据内容主动变化，不能为了省事反复复用同一个音色。voice_id 必须是上方列出的数字 ID。");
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
  const { creationScene, scene } = resolveDirectorRoute(input);
  const capabilityRegistry = buildCapabilityRegistry(input);
  const voiceBlock = buildVoiceInstructions(input.prompt, creationScene);

  const sections: string[] = [
    `Director route: ${creationScene}. Constitution Director owns global rules; persona directors operate within its boundaries.`,
    "===== 简兮 AI 导演 · 全局宪法核心视听铁律 (Constitution Core) =====",
    "1. 导演最高决策权铁律：你拥有全案最高总导演决策权。成片时长、分镜镜头时长、排版装饰英文、叙事节奏与宣发方案均由你自主裁决；系统执行层全面服从你的规划并彻底执行，严禁任何规则否决或机械篡改；",
    "2. 素材与分镜对齐铁律：用户的 N 个实拍素材是唯一定格画面来源，输入 N 个素材必须且恰好规划 N 个分镜镜头，按视觉叙事顺序编排，严禁遗漏任何素材；",
    "3. 时长与呼吸气口铁律：全片时长 durationSeconds 及各分镜时长 scenes[].durationSeconds 由你根据文案呼吸节奏全权决定（各分镜镜头通常规划 3~6 秒，留足视觉呼吸感，严禁机械固定为 2 秒闪切；全片时长通常在 15~45 秒之间）；系统将 100% 遵照你的时长决策进行视频合成与配音渲染；",
    "4. 黑曜石高奢排版英文装饰铁律：黑曜石版式设计的精髓在于发丝微光与英文排版标尺。site 字段为全片英文署名/品牌标尺（1~3 个大写英文单词，如「SILK SLEEPWEAR」「PURE SILK」「JANSEE STUDIO」）；scenes[].side_typo 字段为对应每镜的画面英文标尺（如「100% PURE SILK」「MULBERRY SILK」「HEAVYWEIGHT SILK」「NATURAL DRAPE」「LUXURY NIGHTWEAR」）。英文槽位是高奢质感不可或缺的版式装饰，必须保留并提供；系统执行层对你返回的中英文案与英文槽位统统接受，严禁清洗或删除；",
    "5. 真实性绝对红线：只提炼用户明确给出的客观事实，严禁编造参数、价格、功效或权威背书；严禁出现「左下角」「小黄车」「点击链接」等虚构导流；",
    "6. 视听高级感铁律：死守无损物理安全区与 0 Emoji 规范；标题极简克制，副标留白点睛，正文旁白自然松弛。",
    CONSTITUTION_RULES_MD,
    "===== Capability Registry =====",
    "以下 JSON 是当前执行引擎的物理能力清单。你可以自由创作人设、文案、时长、节奏和叙事；只有实际调用的 motion、transition、layout、voice_id 等工具参数必须来自这份清单。",
    JSON.stringify(capabilityRegistry, null, 2),
    "===== 已探测素材清单 =====",
    "以下素材事实由上传阶段与 FFmpeg/图像解析器测得，不是用户文件名推断。必须按 assetIndex 对应素材，不得猜测缺失数据：",
    JSON.stringify(input.assets.map(({ assetIndex, kind, durationSeconds, width, height, hasAudio }) => ({ assetIndex, kind, durationSeconds, width, height, hasAudio })), null, 2),
    `简兮总导演。Mode: ${input.mode === "image-film" ? "image film" : input.mode === "video-dub" ? "single video dub" : "storyboard"}。不要根据素材文件名猜测事实。`,
    creationScene === "personal-creation" ? "Personal creator path：围绕创作者本人表达、知识分享、生活记录或个人 IP 自主创作。" : "",
    "",
    creationScene === "physical-store"
      ? [
          "===== 线下实体探店获客准则 (Physical Store Focus) =====",
          "1. 到店沉浸感钩子：第一句口播必须以「同城地标/烟火气招牌/环境反差/主理人手艺」切入，建立同城向往，严禁「大家好/今天探店」等陈旧开场；",
          "2. 绝对禁区：严禁出现「现货/包邮/发货/尺码/下单/加购」等电商物流与网购词汇，聚焦「堂食/位置/打卡/环境/必点招牌/到店体验」；",
          "3. 叙事核心：让同城观众产生「周末就要去尝一次/坐一下」的线下消费冲动，提升同城收藏与到店核销；",
          "4. 事实红线：只用用户明确提供的位置与门店事实，严禁编造人均、价格或虚构免预约资质。",
        ].join("\n")
      : creationScene === "personal-creation"
        ? [
            "===== 个人创作与生活记录准则 (Personal Creation Focus) =====",
            "1. 自然共鸣开篇：拒绝任何咆哮逼单或生硬推销，第一句以「生活感受/审美金句/情绪共鸣/私人叙事」自然切入；",
            "2. 绝对禁区：彻底杜绝商业广告腔、推销词与引流套路，严禁「爆款/必入/强烈推荐」等商业带货术语；",
            "3. 叙事核心：围绕创作者本人的真实表达、视觉审美、旅行见闻或日常思考，赋予成片松弛感、呼吸感与高级艺术质感；",
            "4. 事实红线：只提炼画面和真实经历，严禁任何商业捏造。",
          ].join("\n")
        : [
            "===== 线上电商品牌带货准则 (E-Commerce Sell Focus) =====",
            "1. 全权商业导演：本片为商业带货场景。系统不设任何固定人设库、主播池或僵化模板，由你根据素材产品特征自由确立最契合的主播人格、口吻与表达方式；",
            "2. 黄金 3 秒法则（自由切入）：第一句口播台词严禁平铺直叙（严禁「大家好/今天介绍」等陈旧开场），由你自由构思最能唤醒好奇、反常识/认知颠覆型、痛点具象或极致省钱的独特切入点，在 3 秒内牢牢抓住停留；",
            "3. 去播音腔与去 AI 感：像朋友当面分享一样自然松弛，赋予松弛感与情绪价值，集中讲透真实素材中的 1~2 个核心亮点，避免机械罗列参数与咆哮逼单；",
            "4. 商业合规底线：只提炼用户明确给出的客观事实，严禁凭空捏造功效或权威背书；严禁出现「左下角/小黄车/点击购买/全网第一」等平台违规硬广词。",
          ].join("\n"),
    "",
    "===== 成片旁白与分镜节奏对齐律（极其重要） =====",
    "1. narration 字段是全片口播配音的唯一样本。如果用户输入提供了 N 个素材（无论是图片还是视频），narration 必须恰好由 N 句精炼台词组成，每句用标点符号（句号、感叹号或问号）清晰隔开；",
    "2. 每一句台词按顺序严格对应第 1 到第 N 个分镜素材，执行层会将每句话与对应分镜无缝绑定；",
    "3. 严禁单句长难句跨越多个分镜镜头，必须确保每一句话在当前镜头内语意完整、富有呼吸节奏；",
    "4. scenes 数组的长度必须为 N（与素材数量一致），order 从 1 到 N，description 为该分镜镜头的视觉焦点与运镜节奏安排；durationSeconds 必须结合素材真实时长与叙事节奏决定；transition_id 和 transition_duration 从能力清单选择；line 为该镜头台词，字幕由执行层根据真实 TTS 时间轴生成。",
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
    `[背景音乐 BGM 情绪池]（从 Capability Registry 选择 1 个填入 bgm_emotion）：${ENGINE_BGM_EMOTIONS.join(" / ")}`,
    "视听铁律：1.相邻分镜叠画转场0.7s（禁跳切）；2.两段式音量避让：口播段BGM=0.10，纯画面段BGM=0.22；3.packaging中intro/ending/subtitles/bgm默认全true；4.operation: standard/video-slice/keep-original。",
    "",
    "===== 发布方案规则 =====",
    "publish必填：caption(正文+3-5个精准长尾话题标签，若含带货英文或品牌英文字样原样保留)、cover_title(10-25字爆款标题)、pinned_comment(互动引流或置顶问句)、post_time(建议发布时段)。严禁过时年份与虚构物流。",
    "",
    "===== 统一 JSON 输出格式契约 (Strict JSON Only) =====",
    "仅输出一个合法纯 JSON 对象，严禁 Markdown 代码块包裹（禁 ```json），严禁前后缀解释。字段列表：",
    JSON.stringify({
      operation: "standard 或 video-slice 或 keep-original",
      sliceSeconds: 20,
      title: "画面视觉主标题（4~6字最佳的凝炼高奢短语，如「素履以往」「手作咖啡」「现烤蛋挞」，字数越少排版越大气高级，严禁冗长句子，严禁复制发布标题）",
      subtitle: "成片副标题/说明钩子（10字内短句，与底部说明行互补）",
      site: "全片英文署名/英文品牌装饰槽位（1~3个大写英文单词，高奢版面核心视觉元素，如「SILK SLEEPWEAR」「PURE SILK」「JANSEE STUDIO」等，系统执行层100%保留）",
      layout_id: "仅图片成片场景使用：从以下5套黑曜石高奢版式中选1个（layout_t1 / layout_t2 / layout_t3 / layout_t4 / layout_t5；视频场景填空字符串）",
      pairing_id: "仅图片成片场景使用：字体配对ID（modern-editorial / swiss-grid / gallery-catalog / literary-light / oriental-vertical / playful-round / classic-serif / retro-signboard；留空则系统自适应）",
      intro_template_id: "从 Capability Registry 的 introTemplates 选择",
      ending_template_id: "从 Capability Registry 的 endingTemplates 选择",
      font_id: "从 Capability Registry 的 fonts 选择 font id",
      subtitle_style_id: "从 Capability Registry 的 subtitleStyles 选择",
      ending_id: "片尾收束卡ID（仅选择系统已注册的结尾卡）",
      climax_index: 1,
      concept: "结合变体与主播风格的情绪创作阐述（20~100字）",
      note: "版式底部点睛说明行（6~16字，东方极简/品牌高奢短句，如「东方草本 匠心慢熬」「天然材质 触手生温」「寻味山野 一席清欢」，严禁句号，严禁复述旁白原文）",
      durationSeconds: 24,
      narration: "完整的中文口播旁白原话（40~120字，必须由对应素材数量的N句精炼台词组成，第一句必须为黄金3秒抓人钩子，去播音腔，绝不复述用户制作指令）",
      shots: [
        {
          asset: 1,
          line: "第1镜精准口播台词原话（与视觉画面紧密对应）",
          motion: "该镜运镜方式（zoom_in / zoom_out / pan / rise_up / sweep_lr）",
          pause_after: 0.4,
          side_typo: "第1镜画面侧边英文排版装饰标尺（1~3个大写英文单词，如「100% PURE SILK」「MULBERRY SILK」，必须提供）",
        },
        {
          asset: 2,
          line: "第2镜精准口播台词原话（与视觉画面紧密对应）",
          motion: "该镜运镜方式（zoom_in / zoom_out / pan / rise_up / sweep_lr）",
          pause_after: 0.4,
          side_typo: "第2镜画面侧边英文排版装饰标尺（1~3个大写英文单词，如「HEAVYWEIGHT SILK」「NATURAL DRAPE」，必须提供）",
        },
      ],
      scenes: [
        {
          order: 1,
          description: "第1个镜头的视觉焦点与运镜节奏安排",
          durationSeconds: 4,
          side_typo: "第1镜画面英文排版装饰标尺",
        },
        {
          order: 2,
          description: "第2个镜头的视觉焦点与运镜节奏安排",
          durationSeconds: 5,
          side_typo: "第2镜画面英文排版装饰标尺",
        },
      ],
      end_line: "全片最后一句口头收束旁白（视频配音专用，≤20字；图片场景填空字符串）",
      style: "简兮商业视觉流（叠化0.7s转场，人声音量0.10/0.22避让）",
      soundtrack: "匹配主播与调性的 BGM 说明",
      ...(creationScene === "personal-creation" ? { anchor: "none" } : {}),
      voice_id: "从 Capability Registry.audioEffects.voices 选择一个 id",
      speech_speed: 1.15,
      bgm_emotion: "从 Capability Registry 的 bgmEmotions 选 1 个",
      packaging: { intro: true, ending: true, subtitles: true, bgm: true },
      publish: {
        caption: "发布正文文案（≤150字，不复述旁白台词，文末带 3-5 个垂直长尾话题标签，如 #打工人救星 #私藏宝藏好物）",
        cover_title: "平台发布爆款标题（10~25字，给抖音/小红书/视频号填写的引流标题，直击痛点与利益点，如「打工人宵夜救星！2块钱一包的光友酸辣粉丝」）",
        pinned_comment: "高转化置顶互动评论（≤50字，抛出互动问题或客观指引，拉升评论区停留互动）",
        post_time: "黄金发布时段建议（一句话，如「晚间 19:30-21:30 黄金流量档」）",
      },
    }, null, 2),
  ];

  return sections.filter((s) => typeof s === "string" && s.trim().length > 0).join("\n");
}

/**
 * 组装动态 User Prompt
 */
export function buildDirectorUserPrompt(input: DirectorPlanResolvedInput): string {
  const isVideo = input.mode !== "image-film";
  const assetCount = input.assets.length;

  return JSON.stringify({
    creationGoal: input.prompt,
    mode: input.mode,
    aspectRatio: input.aspectRatio,
    mediaFacts: {
      assetCount,
      assetType: isVideo ? "实拍视频" : "实拍图片",
      assets: input.assets.map((a, i) => ({
        index: i + 1,
        name: a.name,
        kind: a.kind,
        sizeBytes: a.size,
      })),
    },
    promptInstructions: [
      "请作为拥有最高创意决策权的专业总导演，自主确立人设、语言风格、节奏和发布包装，输出可直接执行的完整方案。不要匹配任何预设主播、变体或模板。",
      `分镜与台词精准对齐：本次任务共有 ${assetCount} 个实拍素材，请规划恰好 ${assetCount} 个 storyboard 镜头；每个镜头必须明确 material_index、duration、speech_text、overlay_text、motion、transition。`,
      "时长完全自主：由内容自然决定总时长与每镜时长，系统会保留并执行你的数值，不使用固定时长档位或强制拉伸。",
      "所有 motion、transition、layout_id、voice_id 必须从 Capability Registry 选择；人设、台词、标题、排版装饰和 BGM 情绪由你自由决定。",
      "切记：第一句台词必须是抓人的黄金3秒钩子，去播音腔，不要编造用户未提及的任何数据或事实！",
      "输出 director_concept 与 storyboards；可同时提供旧版兼容字段，但不要让兼容字段覆盖新导演决策。",
    ],
  }, null, 2);
}
