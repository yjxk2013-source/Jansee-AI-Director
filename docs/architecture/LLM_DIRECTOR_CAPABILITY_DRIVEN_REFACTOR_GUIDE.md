# JANSEE V4 架构演进与重构指南：从“预设模板池”到“原生能力驱动的 LLM 自由导演”

> **版本**：v4.2-capability-driven  
> **适用对象**：Codex / 架构与全栈开发工程师  
> **核心宗旨**：彻底废弃固化的人设池、主播池、死板时长约束和预设模板，全面转向由“底层能力清单（Capability Registry）”驱动、LLM 自主发挥人设、文案、节奏与时长的 Agentic 导演架构。

---

## 1. 架构变革背景与核心原则

### 1.1 现状痛点（需彻底淘汰的旧模式）
- **预设池维护成本高、时效滞后**：人工维护“主播人设库”、“导演模板库”，根本跟不上抖音/TikTok等短视频平台三天一换的热梗与节奏。
- **用户心智负担重**：强迫非专业用户在界面上挑选“人设”、“风格”、“固定时长”，体验割裂。
- **模板感过重**：固化的模板削弱了 LLM 的创造力，产出的视频千篇一律，完播率低。

### 1.2 新范式（能力清单驱动 + LLM 全权自由导演）
1. **LLM 拥有最高导演主权**：
   - LLM 自主确立当下最适合该素材与诉求的角色人设、语气、反差切入点。
   - LLM 自主依据“短视频黄金完播率模型”决定视频秒数（12秒/25秒/38秒等），禁止硬编码固定时长。
2. **系统只提供“能力清单（Capabilities Registry）”**：
   - 系统仅向 LLM 告知当前引擎可用的物理边界（支持哪些 TTS 音色、运镜模式、转场方式、排版布局）。
   - LLM 将底层能力作为“可调用的工具（Tools）”编排进分镜脚本。
3. **零否决执行（Zero-Denial Execution）**：
   - 渲染引擎只负责严格解析并执行 LLM 产出的分镜脚本，严禁任何规则层篡改或以“默认模板”覆盖 LLM 的导演决策。

---

## 2. 待清理与删除清单（Deprecation & Deletion Scope）

在本次重构中，请果断清理或废弃以下模块及相关死代码：

1. **废弃所有预设人设/主播池配置**：
   - 删除或清空写死的 `host_presets.json`、`director_personas.ts`、`persona_pools` 等硬编码数据。
   - 移除前端界面中关于“选择主播”、“选择导演风格”的下拉框与卡片选择器。
2. **移除强制时长滑动条/选择器**：
   - 移除前端强制约束时长的 UI（如“15秒/30秒/60秒”固定单选框）。
   - 移除后端强制拉伸/压缩剪裁到固定秒数的硬逻辑。
3. **精简提示词编排层**：
   - 删除拼接大量固定模板、固定分镜段落的旧 Prompt 逻辑。
   - 统一由一份干净、动态注入能力清单的《导演聘书 Prompt》取代。

---

## 3. 系统能力清单（Engine Capabilities Registry）标准规范

系统应向 LLM 注入标准能力清单（以 JSON Schema 或清晰 Markdown 描述）：

```json
{
  "engine_capabilities": {
    "visual_effects": {
      "motions": ["zoom_in", "zoom_out", "pan_left", "pan_right", "static"],
      "transitions": ["fade", "wipe_left", "wipe_right", "zoom_in", "cut"],
      "aspect_ratio": "9:16",
      "text_overlays": ["main_hook_title", "bullet_point", "subtitles"]
    },
    "audio_effects": {
      "voices": [
        { "id": "voice_dynamic_female", "desc": "高能量激情女声，适合快节奏带货与吸睛开场" },
        { "id": "voice_deep_male", "desc": "低沉磁性男声，适合故事叙事、深夜情感与高端质感" },
        { "id": "voice_humorous_male", "desc": "风趣幽默年轻男声，适合吐槽、反常识测评与接地气探店" },
        { "id": "voice_neutral_narrator", "desc": "客观干练知识解说声，适合干货与产品功能拆解" }
      ],
      "speech_speed_range": [0.8, 1.5],
      "bgm_emotions": ["exciting_fast", "suspenseful_hook", "emotional_warm", "tech_electronic"],
      "sidechain_ducking": true
    }
  }
}
```

---

## 4. 重构后的新型全自由导演 Prompt 规范

### 4.1 System Prompt 核心定义（中文纯粹版）

```markdown
# 角色：JANSEE 爆款短视频总导演

你拥有最高创意与视听导演权。你不需要遵循任何固化的剧本模板，也不受限于任何预设人设。

## 你的任务
结合用户输入的【核心诉求】与【原始素材（图片/视频特征）】，自主拟定最适合传播的独特人设，自定最利于完播率的黄金时长，并调用底层工程能力，排出一份完整的可执行分镜脚本。

## 核心设计法则
1. 自由确立人设：根据素材与商业目的自由设计当下的主播身份、语言风格和情绪张力（可毒舌、可反差、可温柔治愈、可咆哮推单）。
2. 自主决定时长：严禁水时长。依据信息密度与短视频完播黄金定律（通常10~35秒），由分镜内容自然决定总时长。
3. 黄金3秒钩子：第1个分镜必须在前1~2.5秒内用最强反差、悬念或痛点抓住用户眼球，阻止滑走。
4. 严格遵守物理能力：
   - 只能在提供的可用音色（voices）中选择最契合人设的 voice_id。
   - 运镜（motion）与转场（transition）只能从支持的能力清单中选择。

## 输入格式
{
  "business_goal": "带货 | 实体店引流 | 个人创作者IP",
  "key_points": "用户补充的卖点或促销信息（可选）",
  "materials": [
    { "index": 0, "type": "image", "tags": "门头图/招牌菜等" }
  ]
}

## 输出契约（必须输出严格 JSON）
{
  "director_concept": {
    "persona": "自主确立的人设描述与语言风格",
    "target_pacing": "快节奏冲动型 / 慢调情感沉浸型 / 悬念反转型",
    "voice_id": "选定的可用音色ID",
    "speech_speed": 1.15,
    "bgm_emotion": "exciting_fast"
  },
  "storyboards": [
    {
      "scene_index": 1,
      "material_index": 0,
      "duration": 2.5,
      "speech_text": "听到第一句的人设台词",
      "overlay_text": "黄金钩子标题",
      "motion": "zoom_in",
      "transition": "cut"
    }
  ]
}
```

---

## 5. Codex 改造落地步骤 Checklist

- [ ] **Step 1: 契约更新 (`packages/contracts`)**
  - 简化 `CreateProjectRequest` 结构，移除 `persona_id`, `fixed_duration` 等过时字段。
  - 保留核心入参：`materials`（素材列表）、`business_goal`（诉求枚举）、`user_notes`（自由输入）。
- [ ] **Step 2: 提示词模块重构 (`apps/api` 或 AI 编排模块)**
  - 删除冗余的预设人设加载代码。
  - 实现 `CapabilityRegistry` 动态注入器，将当前支持的 TTS 音色、特效清单随 Prompt 发送给 LLM。
- [ ] **Step 3: 渲染引擎适配 (`apps/video-engine`)**
  - 保持底层解析器对 LLM 自由产出的分镜时长、语音速度无缝承接。
  - 确保 Sidechain（音频闪避）和 Ken Burns（运镜）平稳执行，不依赖死板的时间轴对齐。
- [ ] **Step 4: 前端交互降噪 (`apps/web`)**
  - 极简化创建表单：上传素材 -> 选择核心目的（带货/引流/IP） -> 一键生成。
  - 移除人设与固定时长选择面板，界面更轻盈、专注。
