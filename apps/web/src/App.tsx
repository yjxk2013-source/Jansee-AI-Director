import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CAPABILITIES, type CreationMode } from "@jansee/contracts";

const modeIcons: Record<CreationMode, ReactNode> = {
  "image-film": (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="3" /><circle cx="9" cy="9" r="1.5" /><path d="m4.5 17 5-5 3.5 3 2.5-2 4 4" /></svg>
  ),
  "video-dub": (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="13" height="14" rx="3" /><path d="m16 10 5-3v10l-5-3" /><path d="M8 9v6m3-4v2" /></svg>
  ),
  storyboard: (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="7" rx="1.5" /><rect x="3" y="13" width="8" height="7" rx="1.5" /><rect x="13" y="13" width="8" height="7" rx="1.5" /></svg>
  ),
};

export default function App() {
  const [view, setView] = useState<"director" | "projects" | "assets">("director");
  const [mode, setMode] = useState<CreationMode>("image-film");
  const [prompt, setPrompt] = useState("");
  const [assets, setAssets] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const [showNotice, setShowNotice] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = useMemo(() => CAPABILITIES.find((item) => item.id === mode)!, [mode]);
  const acceptedType = mode === "image-film" ? "image/*" : "video/*";
  const assetsReady = assets.length >= selected.minAssets && assets.length <= selected.maxAssets;

  function handleFiles(fileList: FileList | null) {
    if (!fileList) return;
    const incoming = Array.from(fileList);
    const expectedPrefix = mode === "image-film" ? "image/" : "video/";
    const valid = incoming.filter((file) => file.type.startsWith(expectedPrefix));
    const invalidCount = incoming.length - valid.length;
    let next: File[];

    if (mode === "video-dub") {
      next = valid.slice(0, 1);
      if (assets.length && valid.length) {
        setFileError("视频配音只需要一段视频；新选择的素材已替换原素材。");
      } else if (valid.length > 1) {
        setFileError("视频配音只接受一段视频，已保留第一段。");
      } else {
        setFileError("");
      }
    } else {
      const combined = [...assets, ...valid];
      const unique = Array.from(new Map(
        combined.map((file) => [`${file.name}:${file.size}:${file.lastModified}`, file]),
      ).values());
      next = unique.slice(0, selected.maxAssets);
      if (unique.length > selected.maxAssets) {
        setFileError(`此模式最多选择 ${selected.maxAssets} 个素材。`);
      } else {
        setFileError("");
      }
    }

    if (invalidCount > 0) {
      setFileError(mode === "image-film" ? "图片成片只接受图片文件。" : "当前模式只接受视频文件。");
    }
    setAssets(next);
    setShowNotice(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assetsReady || !prompt.trim()) return;
    setShowNotice(true);
  }

  function changeMode(nextMode: CreationMode) {
    setMode(nextMode);
    setAssets([]);
    setFileError("");
    setShowNotice(false);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="主导航">
        <a className="brand" href="/" aria-label="简兮 JANSEE 首页">
          <span className="brand-mark"><span /></span>
          <span className="brand-copy"><strong>JANSEE</strong><small>AI DIRECTOR</small></span>
        </a>
        <div className="side-caption">工作空间</div>
        <nav className="side-nav" aria-label="工作空间导航">
          <button className={`nav-item ${view === "director" ? "active" : ""}`} type="button" aria-current={view === "director" ? "page" : undefined} onClick={() => setView("director")}><span className="nav-glyph grid-glyph" />导演工作台</button>
          <button className={`nav-item ${view === "projects" ? "active" : ""}`} type="button" aria-current={view === "projects" ? "page" : undefined} onClick={() => setView("projects")}><span className="nav-glyph stack-glyph" />创作记录</button>
          <button className={`nav-item ${view === "assets" ? "active" : ""}`} type="button" aria-current={view === "assets" ? "page" : undefined} onClick={() => setView("assets")}><span className="nav-glyph folder-glyph" />素材空间</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="plan-card">
            <span className="plan-dot" />
            <div><strong>AI 导演系统</strong><small>让创作回归简单</small></div>
          </div>
          <div className="profile-row"><span className="avatar">J</span><span><strong>我的空间</strong><small>个人工作区</small></span><span className="more">···</span></div>
        </div>
      </aside>

      <main className="main-panel" id="director">
        <header className="topbar">
          <div className="breadcrumb"><span>工作空间</span><i>/</i><strong>{view === "director" ? "导演工作台" : view === "projects" ? "创作记录" : "素材空间"}</strong></div>
          <div className="topbar-right"><span className="secure-dot" /> <span>V4 交互预览</span><button className="help-button" type="button" aria-label="帮助">?</button></div>
        </header>

        {view === "director" ? (
        <section className="director-content">
          <div className="eyebrow"><span className="eyebrow-line" /> YOUR CREATIVE DIRECTOR</div>
          <h1>把想法交给导演。<br /><span>把好作品带给世界。</span></h1>
          <p className="hero-description">上传素材，说出你的想法。剩下的交给简兮。</p>

          <div className="section-heading">
            <div><span className="section-index">01</span><h2>从这里开始创作</h2></div>
            <span className="section-hint">选择一种创作方式</span>
          </div>

          <div className="mode-grid" role="group" aria-label="选择创作方式">
            {CAPABILITIES.map((item, index) => (
              <button
                className={`mode-card ${mode === item.id ? "selected" : ""}`}
                key={item.id}
                type="button"
                aria-pressed={mode === item.id}
                onClick={() => changeMode(item.id)}
              >
                <span className="mode-topline"><span className="mode-icon">{modeIcons[item.id]}</span><span className="mode-number">0{index + 1}</span></span>
                <strong>{item.label}</strong>
                <span className="mode-description">{item.description}</span>
                <span className="mode-arrow" aria-hidden="true">↗</span>
              </button>
            ))}
          </div>

          <section className="director-composer" aria-labelledby="composer-title">
            <div className="composer-heading"><span className="section-index">02</span><div><h2 id="composer-title">把素材交给导演</h2><p>{selected.minAssets === selected.maxAssets ? `请选择 ${selected.maxAssets} 个素材` : `请选择 ${selected.minAssets}–${selected.maxAssets} 个素材`}，再用一句话描述你想要的效果。</p></div></div>
            <div className="asset-picker">
              <input
                ref={inputRef}
                className="sr-only"
                type="file"
                accept={acceptedType}
                multiple={selected.maxAssets > 1}
                onChange={(event) => handleFiles(event.currentTarget.files)}
                aria-label="选择创作素材"
              />
              <button className="upload-button" type="button" onClick={() => inputRef.current?.click()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15.5v3A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-3" /></svg>
                <span>选择素材</span>
              </button>
              <span className="asset-hint">{mode === "image-film" ? "支持 JPG、PNG、WEBP 等图片" : "支持 MP4、MOV 等视频"}</span>
              <span className="asset-counter">{assets.length} / {selected.maxAssets}</span>
            </div>
            {assets.length > 0 && (
              <ul className="asset-list" aria-label="已选择素材">
                {assets.map((file, index) => (
                  <li className="asset-chip" key={`${file.name}:${file.size}:${file.lastModified}`}>
                    <span className="asset-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="asset-name" title={file.name}>{file.name}</span>
                    <button
                      type="button"
                      className="asset-remove"
                      aria-label={`移除 ${file.name}`}
                      onClick={() => { setAssets((current) => current.filter((_, i) => i !== index)); setShowNotice(false); }}
                    >×</button>
                  </li>
                ))}
              </ul>
            )}
            {fileError && <p className="file-error" role="alert">{fileError}</p>}

            <form onSubmit={handleSubmit}>
              <label className="sr-only" htmlFor="director-prompt">描述你希望生成的视频</label>
              <textarea
                id="director-prompt"
                value={prompt}
                onChange={(event) => { setPrompt(event.target.value); setShowNotice(false); }}
                maxLength={2000}
                placeholder={mode === "image-film" ? "例如：做一支有质感的新品宣传视频，突出产品材质和细节……" : mode === "video-dub" ? "例如：语气自然、有感染力，重点讲清产品的三个优势……" : "例如：把这几段素材整理成节奏流畅、有故事感的短视频……"}
                rows={3}
              />
              <div className="composer-footer">
                <div className="composer-tools"><span className="input-mode-label">{selected.label}</span><span className="prompt-count">{prompt.length}/2000</span></div>
                <button className="submit-button" type="submit" disabled={!prompt.trim() || !assetsReady}><span>进入导演流程</span><span className="submit-arrow">→</span></button>
              </div>
            </form>
            {showNotice && (
              <div className="preview-notice" role="status">
                <span className="notice-indicator" />
                素材和创作意图已在本地预览中就绪。当前版本尚未接入真实上传、任务编排与视频生成服务。
              </div>
            )}
          </section>

          <div className="bottom-note"><span className="sparkle">✳</span> 简兮负责导演，你只需要做自己。</div>
        </section>
        ) : (
          <section className="director-content empty-page">
            <div className="eyebrow"><span className="eyebrow-line" /> YOUR JANSEE SPACE</div>
            <h1>{view === "projects" ? "每一次创作，都会在这里留下记录。" : "素材与灵感，都有自己的空间。"}</h1>
            <p className="hero-description">{view === "projects" ? "随时回来，继续你的每一次创作。" : "统一管理你的原始素材与创作资源。"}</p>
            <div className="empty-state-card">
              <span className="empty-state-icon">{view === "projects" ? "01" : "02"}</span>
              <h2>{view === "projects" ? "创作记录服务正在搭建" : "素材空间服务正在搭建"}</h2>
              <p>当前预览版本尚未接入账号、数据库与云端存储。接入后，PC 和 APP 将共享同一份作品与素材数据。</p>
              <button className="submit-button" type="button" onClick={() => setView("director")}>回到导演工作台 <span className="submit-arrow">→</span></button>
            </div>
          </section>
        )}
        <footer className="app-footer"><span>JANSEE AI DIRECTOR</span><span>CREATED FOR WHAT'S NEXT</span></footer>
      </main>
    </div>
  );
}
