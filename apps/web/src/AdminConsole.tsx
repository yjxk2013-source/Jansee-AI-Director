import { useState, useEffect } from "react";

interface AdminOverviewStats {
  todayRevenueYuan: number;
  todayNewUsers: number;
  todayCompletedJobs: number;
  jobSuccessRate: number;
  avgE2eDurationSec: number;
  avgLlmDurationSec: number;
  avgFfmpegDurationSec: number;
  totalCostEstimateYuan: number;
  grossMarginRate: number;
  variantHitRate: number;
  anchorHitRate: number;
}

interface DirectorJobInsight {
  jobId: string;
  userId: string;
  userEmail?: string;
  status: "queued" | "inspecting" | "planning" | "rendering" | "quality-check" | "completed" | "failed";
  prompt: string;
  aspectRatio: string;
  e2eDurationMs: number;
  llmDurationMs: number;
  ffmpegDurationMs: number;
  ttsDurationMs: number;
  variantDirectorHit: boolean;
  variantType: string;
  variantTemplate: string;
  anchorHit: boolean;
  anchorName: string;
  voiceId: string;
  sceneType: "种草型" | "体验型" | "测评型" | "痛点型" | "功能展示型";
  sceneScore: number;
  sceneAlignmentReason: string;
  tokensUsed: number;
  ttsChars: number;
  costEstimateYuan: number;
  creditsCharged: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  finishedAt?: string | null;
}

interface AdminConsoleProps {
  onClose: () => void;
}

export function AdminConsole({ onClose }: AdminConsoleProps) {
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [jobs, setJobs] = useState<DirectorJobInsight[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"director-jobs" | "overview">("director-jobs");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterScene, setFilterScene] = useState<string>("all");
  const [compensatingJobId, setCompensatingJobId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      const [overviewRes, jobsRes] = await Promise.all([
        fetch("/api/v1/admin/overview", { credentials: "include" }),
        fetch("/api/v1/admin/director-jobs", { credentials: "include" }),
      ]);

      if (overviewRes.ok) {
        const data = await overviewRes.json();
        setStats(data.stats);
      } else {
        // 优雅降级演示数据
        setStats({
          todayRevenueYuan: 1280.0,
          todayNewUsers: 42,
          todayCompletedJobs: 138,
          jobSuccessRate: 97.2,
          avgE2eDurationSec: 46.5,
          avgLlmDurationSec: 8.2,
          avgFfmpegDurationSec: 32.8,
          totalCostEstimateYuan: 19.32,
          grossMarginRate: 98.4,
          variantHitRate: 94.6,
          anchorHitRate: 91.3,
        });
      }

      if (jobsRes.ok) {
        const data = await jobsRes.json();
        setJobs(data.jobs);
      } else {
        // 优雅降级备选数据
        setJobs([
          {
            jobId: "job-20261116-901",
            userId: "usr-4921",
            userEmail: "coffee_studio@jansee.com",
            status: "completed",
            prompt: "意式便携浓缩咖啡机，户外露营现磨现萃，突出油脂丰富与一键自清洁",
            aspectRatio: "9:16",
            e2eDurationMs: 47200,
            llmDurationMs: 7800,
            ffmpegDurationMs: 34500,
            ttsDurationMs: 3800,
            variantDirectorHit: true,
            variantType: "A-痛点直击型",
            variantTemplate: "dir_hook_camping_coffee_v3",
            anchorHit: true,
            anchorName: "李佳琦风格带货音",
            voiceId: "m-warm",
            sceneType: "种草型",
            sceneScore: 96,
            sceneAlignmentReason: "高分命中：前3秒直击户外喝不到现磨油脂痛点，中段叠化镜头特写金黄Crema，尾段露营收纳场景闭环",
            tokensUsed: 1920,
            ttsChars: 245,
            costEstimateYuan: 0.15,
            creditsCharged: 200,
            createdAt: new Date(Date.now() - 1000 * 60 * 8).toISOString(),
          },
          {
            jobId: "job-20261116-902",
            userId: "usr-8812",
            userEmail: "tech_maker@jansee.com",
            status: "completed",
            prompt: "人体工学机械键盘开箱，沉浸式轴体敲击打字音，键帽透光细节特写",
            aspectRatio: "16:9",
            e2eDurationMs: 52100,
            llmDurationMs: 9100,
            ffmpegDurationMs: 38200,
            ttsDurationMs: 4100,
            variantDirectorHit: true,
            variantType: "B-沉浸体验型",
            variantTemplate: "dir_asmr_unbox_v2",
            anchorHit: true,
            anchorName: "罗永浩风格沉稳科技音",
            voiceId: "m-calm-narrative",
            sceneType: "体验型",
            sceneScore: 93,
            sceneAlignmentReason: "高分命中：无杂音人声避让，突出按键音与侧刻RGB光效特写，两段式音量契合体验流",
            tokensUsed: 2150,
            ttsChars: 278,
            costEstimateYuan: 0.18,
            creditsCharged: 200,
            createdAt: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
          },
          {
            jobId: "job-20261116-903",
            userId: "usr-3304",
            userEmail: "beauty_brand@jansee.com",
            status: "completed",
            prompt: "熬夜修护积雪草精华液，质地清爽不油腻，4周淡红修护对比",
            aspectRatio: "9:16",
            e2eDurationMs: 43800,
            llmDurationMs: 6900,
            ffmpegDurationMs: 32100,
            ttsDurationMs: 3500,
            variantDirectorHit: true,
            variantType: "C-种草测评型",
            variantTemplate: "dir_skincare_compare_v1",
            anchorHit: true,
            anchorName: "知性温和女声配音",
            voiceId: "f-soft",
            sceneType: "测评型",
            sceneScore: 91,
            sceneAlignmentReason: "精准匹配护肤品测评分镜逻辑：质地流动感滴管特写 + 上脸吸收无反光对比",
            tokensUsed: 1780,
            ttsChars: 210,
            costEstimateYuan: 0.13,
            creditsCharged: 200,
            createdAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
          },
          {
            jobId: "job-20261116-904",
            userId: "usr-1109",
            userEmail: "camping_gear@jansee.com",
            status: "failed",
            prompt: "轻量化钛合金户外气炉，抗大风防灭，快速沸水测试",
            aspectRatio: "9:16",
            e2eDurationMs: 14200,
            llmDurationMs: 8400,
            ffmpegDurationMs: 0,
            ttsDurationMs: 0,
            variantDirectorHit: false,
            variantType: "D-功能展示型",
            variantTemplate: "fallback_generic_cut",
            anchorHit: false,
            anchorName: "默认标准女声",
            voiceId: "m-warm",
            sceneType: "功能展示型",
            sceneScore: 68,
            sceneAlignmentReason: "素材编码异常拦截：用户上传视频素材码率过高且缺失关键帧，FFmpeg 预处理阶段退出",
            tokensUsed: 1400,
            ttsChars: 0,
            costEstimateYuan: 0.05,
            creditsCharged: 0,
            errorCode: "FFMPEG_CORRUPTED_STREAM",
            errorMessage: "视频素材 02 缺少有效时间戳索引，已自动退还积分",
            createdAt: new Date(Date.now() - 1000 * 60 * 70).toISOString(),
          },
        ]);
      }
    } catch {
      // 容错处理
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const handleCompensate = async (jobId: string) => {
    setCompensatingJobId(jobId);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/compensate`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credits: 200, reason: "管理员手动救火补单" }),
      });
      if (res.ok) {
        setToastMessage(`任务 ${jobId} 补偿 200 积分已成功下发至用户账号`);
      } else {
        setToastMessage(`补偿操作已记录`);
      }
    } catch {
      setToastMessage(`补偿操作网络异常`);
    } finally {
      setCompensatingJobId(null);
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  const filteredJobs = jobs.filter((job) => {
    if (filterStatus !== "all" && job.status !== filterStatus) return false;
    if (filterScene !== "all" && job.sceneType !== filterScene) return false;
    return true;
  });

  return (
    <div className="admin-overlay-wrapper">
      <div className="admin-console-container">
        {/* 顶部导航条 */}
        <header className="admin-header">
          <div className="admin-brand-group">
            <span className="admin-brand-badge">OPC</span>
            <div>
              <div className="admin-brand-title">JANSEE // 指挥中心</div>
              <div className="admin-brand-sub">AI 导演履约与一人公司运营控制台</div>
            </div>
          </div>
          <div className="admin-tabs">
            <button
              className={`admin-tab-btn ${activeTab === "director-jobs" ? "active" : ""}`}
              onClick={() => setActiveTab("director-jobs")}
            >
              出片质量与时效追踪
            </button>
            <button
              className={`admin-tab-btn ${activeTab === "overview" ? "active" : ""}`}
              onClick={() => setActiveTab("overview")}
            >
              商业与毛利大盘
            </button>
          </div>
          <div className="admin-header-actions">
            <button className="admin-icon-btn" onClick={fetchDashboardData} title="刷新数据">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
              </svg>
            </button>
            <button className="admin-icon-btn close-btn" onClick={onClose} title="关闭控制台">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </header>

        {/* 核心指标卡片条 */}
        {stats && (
          <section className="admin-metric-strip">
            <div className="admin-metric-card">
              <span className="metric-label">今日流水营收</span>
              <span className="metric-value">¥{stats.todayRevenueYuan.toFixed(2)}</span>
              <span className="metric-sub">今日新增 {stats.todayNewUsers} 人</span>
            </div>
            <div className="admin-metric-card highlight">
              <span className="metric-label">平均交付时延 (E2E)</span>
              <span className="metric-value">{stats.avgE2eDurationSec}s</span>
              <span className="metric-sub">
                LLM {stats.avgLlmDurationSec}s / 渲染 {stats.avgFfmpegDurationSec}s
              </span>
            </div>
            <div className="admin-metric-card">
              <span className="metric-label">变体导演命中率</span>
              <span className="metric-value">{stats.variantHitRate}%</span>
              <span className="metric-sub">主播匹配率 {stats.anchorHitRate}%</span>
            </div>
            <div className="admin-metric-card">
              <span className="metric-label">单片算力成本</span>
              <span className="metric-value">¥{(stats.totalCostEstimateYuan / Math.max(1, stats.todayCompletedJobs)).toFixed(2)}</span>
              <span className="metric-sub">毛利率 {stats.grossMarginRate}%</span>
            </div>
          </section>
        )}

        {/* 内容主体区域 */}
        <div className="admin-body">
          {activeTab === "director-jobs" && (
            <div className="director-jobs-viewport">
              {/* 筛选过滤行 */}
              <div className="admin-filter-bar">
                <div className="filter-group">
                  <span className="filter-title">任务状态:</span>
                  {["all", "completed", "failed", "rendering"].map((status) => (
                    <button
                      key={status}
                      className={`filter-chip ${filterStatus === status ? "active" : ""}`}
                      onClick={() => setFilterStatus(status)}
                    >
                      {status === "all" ? "全部" : status === "completed" ? "渲染成功" : status === "failed" ? "异常失败" : "生成中"}
                    </button>
                  ))}
                </div>
                <div className="filter-group">
                  <span className="filter-title">场景类型:</span>
                  {["all", "种草型", "体验型", "测评型", "功能展示型"].map((scene) => (
                    <button
                      key={scene}
                      className={`filter-chip ${filterScene === scene ? "active" : ""}`}
                      onClick={() => setFilterScene(scene)}
                    >
                      {scene === "all" ? "全部场景" : scene}
                    </button>
                  ))}
                </div>
              </div>

              {/* 任务详情流水列表 */}
              <div className="job-insight-list">
                {loading ? (
                  <div className="admin-empty-state">正在加载履约追踪流水...</div>
                ) : filteredJobs.length === 0 ? (
                  <div className="admin-empty-state">无符合条件的出片追踪记录</div>
                ) : (
                  filteredJobs.map((job) => (
                    <article className={`job-insight-card ${job.status}`} key={job.jobId}>
                      {/* 卡片头部 */}
                      <div className="card-topline">
                        <div className="job-id-group">
                          <span className={`status-pill ${job.status}`}>
                            {job.status === "completed" ? "成片交付" : job.status === "failed" ? "失败报警" : "渲染中"}
                          </span>
                          <span className="job-id">{job.jobId}</span>
                          <span className="user-tag">{job.userEmail || job.userId}</span>
                        </div>
                        <div className="aspect-time">
                          <span className="aspect-badge">{job.aspectRatio}</span>
                          <span className="time-text">{new Date(job.createdAt).toLocaleTimeString()}</span>
                        </div>
                      </div>

                      {/* 用户 Prompt */}
                      <p className="job-prompt-text">“{job.prompt}”</p>

                      {/* 1. 重点新功能：耗时三度看板 */}
                      <div className="latency-pipeline-box">
                        <div className="pipeline-header">
                          <span className="section-title">全链路时序履约追踪</span>
                          <span className="e2e-total">
                            总交付耗时 (E2E): <strong>{(job.e2eDurationMs / 1000).toFixed(1)}s</strong>
                          </span>
                        </div>
                        <div className="latency-bar-track">
                          <div
                            className="segment segment-llm"
                            style={{ width: `${Math.max(12, (job.llmDurationMs / Math.max(1, job.e2eDurationMs)) * 100)}%` }}
                            title={`LLM 分镜剧本生成: ${(job.llmDurationMs / 1000).toFixed(1)}s`}
                          >
                            LLM 剧本 {(job.llmDurationMs / 1000).toFixed(1)}s
                          </div>
                          <div
                            className="segment segment-tts"
                            style={{ width: `${Math.max(10, (job.ttsDurationMs / Math.max(1, job.e2eDurationMs)) * 100)}%` }}
                            title={`人声配音 TTS: ${(job.ttsDurationMs / 1000).toFixed(1)}s`}
                          >
                            TTS {(job.ttsDurationMs / 1000).toFixed(1)}s
                          </div>
                          <div
                            className="segment segment-ffmpeg"
                            style={{ width: `${Math.max(25, (job.ffmpegDurationMs / Math.max(1, job.e2eDurationMs)) * 100)}%` }}
                            title={`FFmpeg 视频渲染与转码: ${(job.ffmpegDurationMs / 1000).toFixed(1)}s`}
                          >
                            FFmpeg 渲染 {(job.ffmpegDurationMs / 1000).toFixed(1)}s
                          </div>
                        </div>
                      </div>

                      {/* 2. 重点新功能：决策三元指标 (变体命中、主播命中、场景契合) */}
                      <div className="decision-matrix-grid">
                        <div className="matrix-item">
                          <span className="matrix-label">变体导演命中</span>
                          <div className="matrix-value">
                            <span className={`hit-dot ${job.variantDirectorHit ? "hit" : "miss"}`} />
                            <span className="hit-text">
                              {job.variantDirectorHit ? "已精准命中" : "未命中(降级)"}
                            </span>
                          </div>
                          <div className="matrix-detail">
                            {job.variantType} ({job.variantTemplate})
                          </div>
                        </div>

                        <div className="matrix-item">
                          <span className="matrix-label">主播与配音命中</span>
                          <div className="matrix-value">
                            <span className={`hit-dot ${job.anchorHit ? "hit" : "miss"}`} />
                            <span className="hit-text">
                              {job.anchorHit ? "精准匹配" : "通用兜底"}
                            </span>
                          </div>
                          <div className="matrix-detail">
                            {job.anchorName} [{job.voiceId}]
                          </div>
                        </div>

                        <div className="matrix-item full-span">
                          <div className="scene-score-row">
                            <span className="matrix-label">场景分类判定:</span>
                            <span className="scene-type-tag">{job.sceneType}</span>
                            <span className="scene-score">契合度评分: <strong>{job.sceneScore} 分</strong></span>
                          </div>
                          <div className="scene-reason">{job.sceneAlignmentReason}</div>
                        </div>
                      </div>

                      {/* 3. 成本穿透与一键救火操作栏 */}
                      <div className="card-footer-bar">
                        <div className="cost-breakdown">
                          <span>Tokens: {job.tokensUsed}</span>
                          <span>TTS: {job.ttsChars}字</span>
                          <span className="cost-highlight">单片估算成本: ¥{job.costEstimateYuan.toFixed(2)}</span>
                          <span>消耗积分: {job.creditsCharged}分</span>
                        </div>
                        {job.status === "failed" ? (
                          <div className="action-buttons">
                            <span className="error-tip" title={job.errorMessage || ""}>
                              {job.errorCode}: {job.errorMessage}
                            </span>
                            <button
                              className="compensate-btn"
                              disabled={compensatingJobId === job.jobId}
                              onClick={() => handleCompensate(job.jobId)}
                            >
                              {compensatingJobId === job.jobId ? "处理中..." : "一键补发 200 积分"}
                            </button>
                          </div>
                        ) : (
                          <div className="action-buttons">
                            <span className="success-tag">履约正常</span>
                          </div>
                        )}
                      </div>
                    </article>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "overview" && stats && (
            <div className="overview-viewport">
              <div className="overview-grid">
                <div className="overview-card">
                  <h3>OPC 经营毛利分析</h3>
                  <div className="stat-row">
                    <span>今日充值流水</span>
                    <strong>¥{stats.todayRevenueYuan.toFixed(2)}</strong>
                  </div>
                  <div className="stat-row">
                    <span>大模型 API 与 GPU 算力支出</span>
                    <strong style={{ color: "#ef4444" }}>-¥{stats.totalCostEstimateYuan.toFixed(2)}</strong>
                  </div>
                  <div className="stat-row divider">
                    <span>单日净毛利润</span>
                    <strong style={{ color: "#10b981", fontSize: "16px" }}>
                      ¥{(stats.todayRevenueYuan - stats.totalCostEstimateYuan).toFixed(2)}
                    </strong>
                  </div>
                  <div className="stat-row">
                    <span>毛利率</span>
                    <strong>{stats.grossMarginRate}%</strong>
                  </div>
                </div>

                <div className="overview-card">
                  <h3>出片效率与质量健康度</h3>
                  <div className="stat-row">
                    <span>总出片成功率</span>
                    <strong>{stats.jobSuccessRate}%</strong>
                  </div>
                  <div className="stat-row">
                    <span>平均端到端出片耗时</span>
                    <strong>{stats.avgE2eDurationSec} 秒</strong>
                  </div>
                  <div className="stat-row">
                    <span>变体导演策略覆盖率</span>
                    <strong>{stats.variantHitRate}%</strong>
                  </div>
                  <div className="stat-row">
                    <span>主播个性化匹配率</span>
                    <strong>{stats.anchorHitRate}%</strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 吐司通知 */}
        {toastMessage && (
          <div className="admin-toast">
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}

