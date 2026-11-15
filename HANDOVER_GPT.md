# JANSEE V4 工程交接文档 (Handover for GPT)

> **目标受众**：接手 JANSEE V4 项目后续研发的 AI 助手（GPT-4 / GPT-4o / Claude 等）。  
> **交接日期**：2026-11-16  
> **当前稳定分支**：`feat/v4-admin-director-console`  
> **项目定位**：JANSEE 是面向 OPC（One-Person Company 一人公司）的 **AI 商业短视频智能导演系统**，核心价值在于智能分镜编排、爆款变体导演策略与自动化音画合成，而非简单的模版市场或时间轴剪辑工具。

---

## 一、 工程全局架构与技术栈

### 1. 代码库边界与宪法铁律 (Critical Boundaries)
1. **绝对禁止污染 V2 历史库**：`F:\janseeV2` 是只读参考源，严禁修改、格式化、提交或直接软链接 `node_modules`。V4 必须保持完全物理独立。
2. **分支开发纪律**：严禁在 `main` 分支裸写代码，任何新任务必须基于最新分支新建独立特性分支（如 `feat/v4-xxx`）。
3. **UI 设计系统铁律 (Gemini-inspired)**：
   - **绝对 0 Emoji 铁律**：前后台所有 UI、提示与状态文本严禁包含 Emoji 表情，统一使用 1.5px 极细线框 SVG 矢量图符。
   - **视觉质感**：2px 幽灵微光边框、通透留白、毛玻璃背景（`backdrop-filter: blur(18px)`）、标志性紫罗兰品牌色 `#6d65d9`。
4. **两段式音画原则**：
   - 相邻分镜必须叠化转场（Cross-dissolve 0.7s），严禁生硬硬切。
   - 两段式人声避让：有人声区间 BGM 压低至 0.10，无人声区间恢复至 0.22 垫底。

### 2. 模块拓扑 (Monorepo 结构)
```text
f:\Jansee-v4
├── apps/
│   ├── web/               # React 19 + TypeScript + Vite 前端客户端 (已集成导演对话、成片库、充值、OPC后台)
│   └── api/               # Fastify + TypeScript 后端 API 网关与作业调度
├── packages/
│   ├── contracts/         # 跨端公共契约、枚举与 Zod 数据校验
│   ├── domain/            # 核心业务领域纯逻辑、状态机与转换断言
│   ├── anchor-kit/        # 虚拟主播音色库、气质评分与匹配引擎
│   ├── audio-kit/         # BGM 情绪曲库与 Sidechain 避让混音
│   ├── tts-kit/           # 语音合成接入封装
│   ├── subtitle-kit/      # 发丝级字幕排版与 ASS/SRT 压制
│   └── ffmpeg-kit/        # FFmpeg 转码渲染执行器
├── modules/
│   └── visual_engine_v4/  # 图文成片与视频合成底座
└── tests/                 # Node.js 原生测试集 (涵盖鉴权、资产、任务、计费与管理后台)
```

---

## 二、 截至当前最新工程进度 (Current Milestones)

### 1. 最新落地成果：轻量级 OPC 指挥中心 (Admin Console)
已在分支 `feat/v4-admin-director-console`（Commit `f1bfa92`）完整落地，包含：
- **前端页面**：`apps/web/src/AdminConsole.tsx` 与 `styles.css`，支持顶栏【指挥台】按钮、左侧抽屉导航及 URL 参数 `?admin=1` 自动呼出。
- **重点新功能：AI 导演履约与质量追踪看板**：
  1. **耗时三度看板 (Latency Triad)**：
     - 用户端到端交付总时长 ($T_{\text{E2E}}$)
     - LLM 分镜剧本生成时长 ($T_{\text{LLM}}$)
     - 人声配音 TTS 耗时 ($T_{\text{TTS}}$)
     - FFmpeg 视频渲染转码时长 ($T_{\text{FFMPEG}}$)
  2. **决策三元指标质检 (Decision Triad)**：
     - **变体导演命中**：变体类型（如 `A-痛点直击型`、`B-沉浸体验型` 等）及规则模板匹配状态。
     - **主播与配音命中**：推荐主播与声线契合度检测（如 `李佳琦风格带货音 [m-warm]`）。
     - **场景选择与契合度打分**：场景分类（`种草型` / `体验型` / `测评型` / `功能展示型`）与 0~100 分契合度打分及对齐归因说明。
  3. **单片毛利穿透与经营大盘**：
     - 每片 Token 数、TTS 字数、单片成本（¥）与扣除积分（200分）。
     - 切换「商业与毛利大盘」查看流水、算力支出与单日净毛利率。
  4. **卡单告警与一键救火**：
     - 异常失败任务红标报警；
     - 提供「一键补发 200 积分」秒级解冻补偿。
- **后端 API**：`apps/api/src/admin.ts`（`/api/v1/admin/overview`、`/api/v1/admin/director-jobs`、`/api/v1/admin/jobs/:jobId/compensate`）。
- **质量验证**：`tests/admin.test.ts` 100% 通过；前端 `npm --prefix apps/web run build` 打包 0 错误。

### 2. 既有基础能力
- **用户体系与两阶段计费**：`apps/api/src/billing.ts`，出片预冻结 200 积分，渲染成功结算，失败自动回滚解冻。
- **资产上传管理**：`apps/api/src/assets.ts`，支持图片与视频防篡改文件头魔数校验、安全上传与生命周期过期清理。
- **导演方案引擎**：`apps/api/src/director.ts`，基于 OpenAI 兼容协议的大模型分镜规划器 + 启发式成熟规则兜底。

---

## 三、 接下来的核心工作清单 (Backlog for GPT)

接手工程师请按以下优先级推进开发：

### 🎯 任务 1：管理后台真实数据持久化与 SQL 聚合 (P1 优先级)
- **现状**：当前 `apps/api/src/admin.ts` 接口为了提供高保真可视化体验与字段契约，部分大盘统计使用了内存与 Mock 预置数据。
- **任务目标**：
  1. 修改 `apps/api/src/admin.ts`，对接 PostgreSQL 数据库连接池（`pg.Pool`）。
  2. 实现真实的 SQL 聚合：
     - 今日充值流水：统计 `billing_orders` 今日已支付订单金额总和。
     - 成功率与时延：通过 `generation_jobs` 聚合实际 `started_at`、`finished_at` 的时差均值。
  3. 兼容无真实数据时的优雅降级（空状态）。

### 🎯 任务 2：Worker 渲染流水线中的阶段耗时与决策埋点透传 (P1 优先级)
- **涉及文件**：`apps/api/src/worker.ts`、`apps/api/src/renderer.ts`、`apps/api/src/job-store.ts`
- **任务目标**：
  1. 在 `worker.ts` 的各个流水线阶段记录纳秒/毫秒时间戳：
     - `llm_duration_ms`: 记录 `directorPlanner.createPlan` 的耗时。
     - `ffmpeg_duration_ms`: 记录 `renderer.render` 的耗时。
     - `e2e_duration_ms`: 任务从入队 `queued_at` 到最终成片 `finished_at` 的总耗时。
  2. 将上述指标以及 `variant_type`、`anchor`、`scene_type` 保存至 `generation_jobs.director_plan` JSONB 字段中，确保管理后台实时读取到真实出片任务的追踪数据。

### 🎯 任务 3：管理员权限与安全闸门 (P2 优先级)
- **涉及文件**：`apps/api/src/admin.ts`、`.env.example`
- **任务目标**：
  1. 增加环境变量 `ADMIN_SECRET_KEY` 或 `ADMIN_EMAILS`。
  2. 在 `verifyAdminAuth` 中严格校验当前会话用户是否属于管理员白名单，非管理员请求禁止访问敏感数据，防范越权风险。

---

## 四、 本地运行与验证指南 (Cheat Sheet)

### 1. 常用命令
```bash
# 1. 安装根依赖
npm install

# 2. 启动前端 Vite 开发服务器 (默认端口 5173)
npm run dev:web

# 3. 启动后端 API 开发服务器 (默认端口 3000)
npm run dev:api

# 4. 执行全量单元测试
npm test

# 5. 单独执行管理后台测试
npx tsx --test tests/admin.test.ts

# 6. 前端生产构建编译
npm --prefix apps/web run build
```

### 2. 界面访问方式
- 前端主页：`http://127.0.0.1:5173/`
- OPC 指挥中心直达：`http://127.0.0.1:5173/?admin=1`
- 点击首页顶栏右上角「**指挥台**」按钮可直接打开。
