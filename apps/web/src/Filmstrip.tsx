import { useEffect, useMemo, useRef, useState } from "react";
import {
  bgmLabel,
  buildScriptLines,
  calculateDarkroomDeveloping,
  filmstripPreviewUrl,
  motionLabel,
  revealFromProgress,
  revealFromTime,
} from "./filmstrip-logic";
import { JobDeliveryVideoPlayer } from "./components/video/JobDeliveryVideoPlayer";
import { useCachedMediaUrl } from "./utils/mediaCache.js";
import type { Attachment } from "./types/client.js";

/** 与主消息流共用同一套消息形状；这里声明组件实际用到的字段。 */
type FilmstripMessage = {
  id: string;
  jobId?: string | undefined;
  jobWorkId?: string | undefined;
  jobStatus?: string | undefined;
  jobProgress?: number | undefined;
  jobDirectorPlan?: Record<string, unknown> | undefined;
  creationScene?: "online-ecommerce" | "physical-store" | "personal-creation" | "quick-cut" | undefined;
  attachments?: Attachment[] | undefined;
};

export type FilmstripProps = {
  message: FilmstripMessage;
  fallbackScene: FilmstripMessage["creationScene"];
  activePlayingVideoId?: string | null;
  setActivePlayingVideoId?: (id: string | null | ((curr: string | null) => string | null)) => void;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 逐字打字机。文本变化（方案刚返回）或 active 由假变真时从 0 重新打；
 * 系统开了“减少动态效果”则直接全显。按 Unicode 字符步进，中文不会切断。
 */
function useTypewriter(text: string, active: boolean, charMs: number): { shown: string; typing: boolean } {
  const chars = useMemo(() => Array.from(text), [text]);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!active || chars.length === 0) {
      setCount(chars.length);
      return;
    }
    if (prefersReducedMotion()) {
      setCount(chars.length);
      return;
    }
    setCount(0);
    let current = 0;
    const timer = window.setInterval(() => {
      current += 1;
      setCount(current);
      if (current >= chars.length) window.clearInterval(timer);
    }, charMs);
    return () => window.clearInterval(timer);
  }, [chars, active, charMs]);
  return { shown: chars.slice(0, count).join(""), typing: active && count < chars.length };
}

function FilmstripThumbImage({ src, alt, index }: { src: string; alt: string; index: number }) {
  const [loadFailed, setLoadFailed] = useState(false);
  const cachedSrc = useCachedMediaUrl(src);
  const effectiveSrc = cachedSrc || src;

  if (loadFailed) {
    return (
      <div className="filmstrip-thumb-placeholder filmstrip-thumb-expired" title="素材已过期或已转存">
        <span className="frame-num">0{index + 1}</span>
        <span className="filmstrip-expired-tag">已过期</span>
      </div>
    );
  }
  return (
    <img
      src={effectiveSrc}
      alt={alt}
      className="filmstrip-img"
      decoding="async"
      onError={() => setLoadFailed(true)}
    />
  );
}

/**
 * 计算当前应揭示到第几个镜头。
 * 驱动源：真实渲染进度为主 + 缓慢定时兜底，取较大值。
 * - 方案未到（planning 前）→ 0 镜
 * - rendering 阶段 progress 70→89 → 逐镜铺开
 * - quality-check/completed → 一次性全部揭示
 * 定时兜底保证进度分阶段跳变、某几秒不涨时画面仍在推进，避免“卡住”错觉。
 */
function useRevealCount(total: number, hasPlan: boolean, status: string | undefined, progress: number): number {
  const [revealed, setRevealed] = useState(0);
  const startedAtRef = useRef<number | null>(null);
  const statusRef = useRef(status);
  const progressRef = useRef(progress);
  statusRef.current = status;
  progressRef.current = progress;

  useEffect(() => {
    if (!hasPlan) {
      setRevealed(0);
      startedAtRef.current = null;
      return;
    }
    if (status === "quality-check" || status === "completed") {
      setRevealed(total);
      return;
    }
    if (startedAtRef.current === null) startedAtRef.current = Date.now();

    const reduced = prefersReducedMotion();

    const tick = () => {
      const currentStatus = statusRef.current;
      if (currentStatus === "quality-check" || currentStatus === "completed") {
        setRevealed(total);
        return;
      }
      const elapsed = Date.now() - (startedAtRef.current ?? Date.now());
      const timeReveal = revealFromTime(total, elapsed, reduced);
      const progressReveal = revealFromProgress(total, hasPlan, currentStatus, progressRef.current);
      setRevealed((prev) => Math.max(prev, Math.min(total, Math.max(timeReveal, progressReveal))));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [total, hasPlan, status]);

  return revealed;
}

/** 暗房 35 秒平滑显影 Hook：双轨平滑推进 + 软着陆质检定影态 */
function useDarkroomDevelopingState(
  status: string | undefined,
  progress: number,
  settled: boolean,
): { progress: number; opacity: number; label: string } {
  const startedAtRef = useRef<number | null>(null);
  const maxProgressRef = useRef<number>(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (settled) {
      startedAtRef.current = null;
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    const timer = window.setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsed(Date.now() - startedAtRef.current);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [settled]);

  return useMemo(() => {
    const raw = calculateDarkroomDeveloping(elapsed, progress, settled, status);
    if (settled || status === "completed") {
      maxProgressRef.current = 100;
      return raw;
    }
    const monotonicProgress = Math.max(maxProgressRef.current, raw.progress);
    maxProgressRef.current = monotonicProgress;
    return {
      ...raw,
      progress: monotonicProgress,
      opacity: Math.max(raw.opacity, monotonicProgress / 100),
    };
  }, [elapsed, progress, settled, status]);
}

/** 单镜台词：未揭示时保持“构思中”占位；制作中揭示后逐字打出；已成片直接全显，杜绝无效定时器与重排。 */
function ScriptLine({ text, active, settled }: { text: string; active: boolean; settled?: boolean }) {
  if (settled) {
    if (!text) return null;
    return <span>“{text}”</span>;
  }
  const { shown, typing } = useTypewriter(text, active, 26);
  if (!text) return <span className="filmstrip-script-placeholder">台词执笔构思中…</span>;
  if (!active) return <span className="filmstrip-script-placeholder">台词执笔构思中…</span>;
  return <span>“{shown}”{typing && <span className="typewriter-cursor" aria-hidden="true" />}</span>;
}

export function Filmstrip({
  message,
  fallbackScene,
  activePlayingVideoId = null,
  setActivePlayingVideoId,
}: FilmstripProps) {
  const plan = message.jobDirectorPlan;
  const hasPlan = Boolean(plan && Object.keys(plan).length > 0);
  const scenes = (plan?.scenes as Array<Record<string, unknown>>) || [];
  const attachments = message.attachments || [];

  // 镜头数取分镜数与素材数的较大值，保证多张素材绝不被截断
  const total = Math.max(1, scenes.length, attachments.length);
  // 台词用与后端 renderer.ts 完全相同的分桶算法分配到每个镜头，保证工作台与成片逐镜一致。
  const narration = typeof plan?.narration === "string" ? plan.narration.trim() : "";
  const scriptLines = useMemo(() => buildScriptLines(narration, total), [narration, total]);

  const status = message.jobStatus;
  const progress = typeof message.jobProgress === "number" ? message.jobProgress : 0;
  const settled = Boolean(message.jobWorkId) || status === "quality-check" || status === "completed";
  const revealed = useRevealCount(total, hasPlan, status, progress);

  const concept = typeof plan?.concept === "string" ? plan.concept.trim() : "";
  const { shown: conceptShown, typing: conceptTyping } = useTypewriter(concept, hasPlan && !settled, 42);

  const bgmText = bgmLabel(plan?.bgm_emotion);
  const darkroom = useDarkroomDevelopingState(status, progress, settled);

  // 首镜素材底片或封面：用于暗房物理透明度显影
  const firstAtt = attachments.find((att) => {
    const raw = att as Record<string, unknown>;
    return Boolean(raw.localPreviewUrl || (typeof raw.previewUrl === "string" && raw.previewUrl.startsWith("data:image/")) || raw.assetId || raw.previewUrl || raw.url);
  }) || attachments[0];
  const developingCoverUrl = firstAtt
    ? filmstripPreviewUrl(firstAtt as { assetId?: string; previewUrl?: string; url?: string; localPreviewUrl?: string })
    : (message.jobWorkId ? `/api/v1/works/${message.jobWorkId}/cover` : undefined);

  const scene = message.creationScene ?? fallbackScene;
  const sceneName = scene === "online-ecommerce" ? "带货视频"
    : scene === "physical-store" ? "门店获客"
      : scene === "personal-creation" ? "个人创作"
        : "一句话剪辑";

  const frameSource: Array<Record<string, unknown>> = Array.from({ length: total }, (_, idx) => {
    const att = attachments[idx];
    if (att) return att as Record<string, unknown>;
    return { id: `scene-stub-${idx}`, name: `镜头 0${idx + 1}`, kind: "image" as const };
  });

  return (
    <div className={`director-filmstrip-panel${settled ? " is-settled" : ""}`} aria-label="片场分镜手稿与冲洗监视舱">
      <div className="filmstrip-header">
        <div className="filmstrip-live-badge">
          <span className="filmstrip-rec-dot" aria-hidden="true" />
          <span className="filmstrip-rec-text">REC 35MM · {settled ? "DELIVERED" : "DIRECTING"} · {sceneName}</span>
        </div>
        <div className="filmstrip-meta-status">
          {!status && "素材已就位 · 正在连接导演团队"}
          {status === "queued" && "排队调度中 · 准备算力"}
          {status === "inspecting" && "素材底片校验 · 构图分析"}
          {status === "planning" && "导演分镜执笔 · 台词显影"}
          {status === "rendering" && `暗房多轨混音与转场压制 · ${Math.round(progress || 45)}%`}
          {status === "quality-check" && "画质与音频合规复验 · 即将成片"}
          {(status === "completed" || message.jobWorkId) && "成片已定影交付 · 支持在线沉浸预览"}
        </div>
      </div>

      {concept && (
        <div className="filmstrip-concept">
          <span className="filmstrip-concept-label">导演阐述</span>
          <span className="filmstrip-concept-text">
            {settled ? concept : conceptShown}{!settled && conceptTyping && <span className="typewriter-cursor" aria-hidden="true" />}
          </span>
        </div>
      )}

      {/* 胶卷分镜走带轨道 */}
      <div className="filmstrip-track-wrapper">
        <div className="filmstrip-track">
          {frameSource.map((att, idx) => {
            const planScene = scenes[idx];
            const speech = scriptLines[idx] || (typeof planScene?.line === "string" ? planScene.line : "");
            const motionText = motionLabel(planScene?.motion);
            const frameRevealed = hasPlan && idx < revealed;

            const frameKey = (att.id as string) || (att.assetId as string) || `frame-${idx}`;
            const previewUrl = filmstripPreviewUrl(att as { assetId?: string; previewUrl?: string; url?: string });

            return (
              <div className={`filmstrip-frame${frameRevealed ? " is-revealed" : ""}`} key={frameKey}>
                <div className="filmstrip-frame-perforations-top"><span /><span /><span /><span /></div>
                <div className="filmstrip-thumbnail-box">
                  {previewUrl ? (
                    <FilmstripThumbImage src={previewUrl} alt={`第 ${idx + 1} 镜头素材`} index={idx} />
                  ) : (
                    <div className="filmstrip-thumb-placeholder"><span className="frame-num">0{idx + 1}</span></div>
                  )}
                  <span className="filmstrip-frame-tag">SCENE 0{idx + 1}</span>
                </div>
                <div className="filmstrip-frame-perforations-bottom"><span /><span /><span /><span /></div>

                <div className="filmstrip-script-notes">
                  {motionText && (
                    <div className="filmstrip-motion-tag">
                      <span className="motion-icon" aria-hidden="true" />
                      {motionText}
                    </div>
                  )}
                  <div className="filmstrip-script-text">
                    <ScriptLine text={speech} active={frameRevealed} settled={settled} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 工作台内嵌核心主监视舱：暗房物理透明度显影 -> 100%成片播放 */}
      <div className="director-main-monitor">
        {message.jobWorkId ? (
          <div className="monitor-screen monitor-delivered">
            <JobDeliveryVideoPlayer
              workId={message.jobWorkId}
              activeId={activePlayingVideoId ?? null}
              onPlay={(id) => setActivePlayingVideoId?.(id)}
              onPause={() => setActivePlayingVideoId?.((curr) => (curr === message.jobWorkId ? null : curr))}
              fallbackCoverUrl={developingCoverUrl}
            />
          </div>
        ) : (
          <div className="monitor-screen monitor-developing">
            {developingCoverUrl ? (
              <img
                src={developingCoverUrl}
                alt="底片显影中"
                className="developing-cover-image"
                style={{ opacity: darkroom.opacity }}
              />
            ) : null}

            <div className="developing-center-indicator">
              <span className="developing-spinner" aria-hidden="true" />
              <span className="developing-text">
                {darkroom.label}
              </span>
            </div>

            <div className="hairline-progress-track">
              <div
                className="hairline-progress-bar"
                style={{ width: `${darkroom.progress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* 工作台底部：音频引擎信息与出片归档提示 */}
      <div className="filmstrip-footer">
        <div className="filmstrip-sound-engine">
          <span className="sound-engine-dot" />
          <span className="sound-engine-label">
            VOICE: {String(plan?.voice_id || "403011")}
            {bgmText ? ` · BGM ${bgmText}` : " · 混音避让已就绪"}
          </span>
        </div>
        <div className="filmstrip-archive-note">
          {message.jobWorkId ? (
            <span>成片预览就绪 · 高清原片下载请至「我的作品」</span>
          ) : (
            <div className="filmstrip-wave-bars" aria-hidden="true">
              <span /><span /><span /><span /><span />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
