import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import type { CreationMode } from "@jansee/contracts";
import { AdminConsole } from "./AdminConsole";

type Attachment = {
  name: string;
  kind: "image" | "video";
  size: number;
  assetId?: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "director";
  text: string;
  attachments?: Attachment[];
  plan?: string[];
  jobId?: string;
  jobStatus?: string;
  jobProgress?: number;
  jobPayload?: {
    mode: CreationMode;
    prompt: string;
    assetIds: string[];
    plan: unknown;
  };
};

type SpeechResult = { 0: { transcript: string }; isFinal: boolean };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function mediaKind(file: File): Attachment["kind"] | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return null;
}

export default function App() {
  const [conversations, setConversations] = useState<SavedConversation[]>(() => loadSavedConversations());
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const messages = conversations.find((conversation) => conversation.id === activeConversationId)?.messages ?? [];
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [fileError, setFileError] = useState("");
  const [isDirectorThinking, setIsDirectorThinking] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isUploadMenuOpen, setIsUploadMenuOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [activeHeaderPanel, setActiveHeaderPanel] = useState<"works" | "login" | "recharge" | "admin" | null>(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("admin") === "1" || window.location.hash === "#admin") {
        return "admin";
      }
    }
    return null;
  });
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [walletCredits, setWalletCredits] = useState<number | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const refreshWallet = useCallback(() => {
    fetch("/api/v1/billing/wallet", { credentials: "include" })
      .then(async (response) => (response.ok ? (await response.json() as { wallet?: { availableCredits: number } }) : null))
      .then((payload) => {
        if (payload?.wallet?.availableCredits !== undefined) {
          setWalletCredits(payload.wallet.availableCredits);
        }
      })
      .catch(() => undefined);
  }, []);

  const isEmpty = messages.length === 0;

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/me", { credentials: "include" })
      .then(async (response) => response.ok ? await response.json() as { user: AuthUser } : null)
      .then((payload) => {
        if (active && payload?.user) {
          setAuthUser(payload.user);
          refreshWallet();
        }
      })
      .catch(() => undefined);
    refreshWallet();
    return () => { active = false; };
  }, [refreshWallet]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  useEffect(() => {
    if (!isSidebarOpen && !activeHeaderPanel && !isUploadMenuOpen) return;
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSidebarOpen(false);
        setActiveHeaderPanel(null);
        setIsUploadMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isSidebarOpen, activeHeaderPanel, isUploadMenuOpen]);

  const conversationTitle = activeConversationId
    ? conversations.find((conversation) => conversation.id === activeConversationId)?.title
    : undefined;
  const filteredConversations = conversations.filter((conversation) =>
    conversation.title.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase()),
  );

  useEffect(() => {
    persistSavedConversations(conversations);
  }, [conversations]);

  function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;

    const firstCurrent = files.at(0);
    const currentKind = firstCurrent ? mediaKind(firstCurrent) : null;
    const incomingKinds = new Set(incoming.map(mediaKind).filter(Boolean));
    if (incomingKinds.size > 1 || (currentKind && incomingKinds.size && !incomingKinds.has(currentKind))) {
      setFileError("一次创作请上传同一类素材：图片或视频。");
      return;
    }

    const valid = incoming.filter((file) => {
      const kind = mediaKind(file);
      if (!kind) {
        setFileError("目前只支持图片和视频文件，请移除其他类型的文件。");
        return false;
      }
      const limit = kind === "image" ? 20 : 200;
      if (file.size > limit * 1024 * 1024) {
        setFileError(`${file.name} 超过 ${limit} MB 限制，未添加该文件。`);
        return false;
      }
      return true;
    });
    if (valid.length === incoming.length) setFileError("");

    const merged = [...files, ...valid];
    const unique = Array.from(new Map(
      merged.map((file) => [`${file.name}:${file.size}:${file.lastModified}`, file]),
    ).values());

    const totalBytes = unique.reduce((total, file) => total + file.size, 0);
    if (totalBytes > 500 * 1024 * 1024) {
      setFileError("\u5355\u8f6e\u7d20\u6750\u603b\u91cf\u4e0d\u80fd\u8d85\u8fc7 500 MB\uff0c\u8bf7\u79fb\u9664\u90e8\u5206\u6587\u4ef6\u3002");
      return;
    }

    if (unique.length > 9) {
      setFileError("一轮创作最多添加 9 个素材，超出的文件未添加。");
    }
    setFiles(unique.slice(0, 9));
    if (imageInputRef.current) imageInputRef.current.value = "";
    if (videoInputRef.current) videoInputRef.current.value = "";
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setFileError("");
  }

  function moveFile(index: number, direction: -1 | 1) {
    setFiles((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const reordered = [...current];
      const currentFile = reordered[index];
      const targetFile = reordered[target];
      if (!currentFile || !targetFile) return current;
      reordered[index] = targetFile;
      reordered[target] = currentFile;
      return reordered;
    });
  }

  async function submitMessage(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const trimmed = draft.trim();
    if (isDirectorThinking) return;
    if (!files.length) { setFileError("请先上传图片或视频素材，导演才能结合实际素材制定方案。"); return; }
    if (!trimmed) { setFileError("请告诉导演你希望这支视频呈现什么内容或效果。"); return; }
    if (recognitionRef.current) { recognitionRef.current.stop(); recognitionRef.current = null; setIsListening(false); }
    const firstFile = files[0]; if (!firstFile) return;
    const kind = mediaKind(firstFile); if (!kind) return;
    const mode: CreationMode = kind === "image" ? "image-film" : files.length === 1 ? "video-dub" : "storyboard";
    if (mode === "storyboard" && files.length < 2) { setFileError("分镜成片至少需要两个视频素材。"); return; }
    if (!authUser) {
      setFileError("\u8bf7\u5148\u767b\u5f55\u6216\u6ce8\u518c\uff0c\u518d\u4e0a\u4f20\u7d20\u6750\u5e76\u5f00\u59cb\u521b\u4f5c\u3002");
      setActiveHeaderPanel("login");
      return;
    }
    setIsDirectorThinking(true); setFileError("");
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append("files", file));
      const uploadResponse = await fetch("/api/v1/assets", { method: "POST", credentials: "include", body: formData });
      const uploadPayload = await uploadResponse.json() as { assets?: Array<{ assetId: string; mediaType: "image" | "video"; mimeType: string; sizeBytes: number; status: string }>; error?: { message?: string } };
      if (!uploadResponse.ok || !uploadPayload.assets || uploadPayload.assets.length !== files.length) {
        throw new Error(uploadPayload.error?.message || "\u7d20\u6750\u4e0a\u4f20\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u767b\u5f55\u72b6\u6001\u6216\u7a0d\u540e\u91cd\u8bd5\u3002");
      }
      const attachments: Attachment[] = uploadPayload.assets.map((asset, index) => ({
        name: files[index]?.name ?? "\u7d20\u6750",
        kind: asset.mediaType,
        size: asset.sizeBytes,
        assetId: asset.assetId,
      }));
      const response = await fetch("/api/v1/director/plan", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          prompt: trimmed,
          aspectRatio: "9:16",
          assetIds: uploadPayload.assets.map((asset) => asset.assetId),
          assets: attachments.map(({ name, kind, size }) => ({ name, kind, size })),
        }),
      });
      const payload = await response.json() as {
        plan?: {
          title: string;
          concept: string;
          durationSeconds: number;
          scenes: Array<{ order: number; description: string; durationSeconds: number }>;
          style: string;
          soundtrack: string;
          anchor?: string;
          voice_id?: string;
          bgm_emotion?: string;
        };
        error?: { message?: string };
      };
      if (!response.ok || !payload.plan) throw new Error(payload.error?.message || "导演服务暂时不可用，请稍后重试。");
      const userMessage: ChatMessage = { id: makeId(), role: "user", text: trimmed, attachments };
      const plan = payload.plan;
      const directorMessage: ChatMessage = {
        id: makeId(), role: "director",
        text: "已根据你提供的素材制定初步导演方案：" + plan.title + "。" + plan.concept + " 这是一份待你确认的创作方案，不代表视频已经生成。",
        plan: [
          ...plan.scenes.map((scene) => "镜头 " + scene.order + "（" + scene.durationSeconds + " 秒）：" + scene.description),
          "整体风格：" + plan.style,
          "配乐方向：" + plan.soundtrack,
          "推荐主播：" + (plan.anchor || "商业主播") + "（音色气质：" + (plan.voice_id || "温暖亲切") + "）",
          "BGM 情绪：" + (plan.bgm_emotion || "温和垫底") + "（两段式音量 0.10/0.22 避让人声）",
          "转场效果：0.7 秒柔和叠画（宪法级过渡）",
          "建议成片时长：" + plan.durationSeconds + " 秒",
        ],
        jobPayload: {
          mode,
          prompt: trimmed,
          assetIds: uploadPayload.assets.map((asset) => asset.assetId),
          plan,
        },
      };
      const nextMessages = [...messages, userMessage, directorMessage];
      const conversationId = activeConversationId ?? makeId();
      const nextConversation: SavedConversation = { id: conversationId, title: makeConversationTitle(nextMessages), updatedAt: Date.now(), messages: nextMessages };
      setConversations((current) => [nextConversation, ...current.filter((conversation) => conversation.id !== conversationId)].slice(0, MAX_SAVED_CONVERSATIONS));
      setActiveConversationId(conversationId); setDraft(""); setFiles([]);
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "导演方案生成失败，请稍后重试。");
    } finally { setIsDirectorThinking(false); }
  }

  async function confirmJob(messageId: string, payload: NonNullable<ChatMessage["jobPayload"]>) {
    try {
      const idempotencyKey = crypto.randomUUID();
      const response = await fetch("/api/v1/jobs", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: payload.mode,
          prompt: payload.prompt,
          aspectRatio: "9:16",
          assetIds: payload.assetIds,
          directorPlan: payload.plan as Record<string, unknown>,
          idempotencyKey,
        }),
      });
      const data = await response.json() as { job?: { id: string; status: string; progress: number }; error?: { message?: string } };
      if (!response.ok || !data.job) throw new Error(data.error?.message || "创建制作任务失败，请稍后重试。");
      refreshWallet();
      setConversations((current) => current.map((c) => {
        if (c.id !== activeConversationId) return c;
        return {
          ...c,
          messages: c.messages.map((m) => m.id === messageId ? { ...m, jobId: data.job!.id, jobStatus: data.job!.status, jobProgress: data.job!.progress } : m),
        };
      }));
    } catch (err) {
      setFileError(err instanceof Error ? err.message : "创建制作任务失败");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitMessage();
    }
  }

  function toggleVoiceInput() {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
      setIsListening(false);
      return;
    }

    const speechWindow = window as SpeechWindow;
    const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setFileError("当前浏览器暂不支持语音输入，请使用 Chrome 或 Edge。");
      return;
    }

    setFileError("");
    const recognition = new SpeechRecognition();
    recognition.lang = "zh-CN";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.onresult = (event) => {
      let finalText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) finalText += result[0].transcript;
      }
      if (finalText.trim()) {
        setDraft((current) => `${current}${current.trim() ? " " : ""}${finalText.trim()}`);
      }
    };
    recognition.onerror = () => {
      setIsListening(false);
      recognitionRef.current = null;
      setFileError("语音输入暂不可用，请检查麦克风权限。");
    };
    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setFileError("无法启动语音输入，请检查浏览器麦克风权限。");
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  }

  function openConversation(conversationId: string) {
    setActiveConversationId(conversationId);
    setDraft("");
    setFiles([]);
    setFileError("");
    setSearchQuery("");
    setIsSidebarOpen(false);
  }

  function startNewConversation() {
    setActiveConversationId(null);
    setDraft("");
    setFiles([]);
    setFileError("");
    setIsSidebarOpen(false);
    setActiveHeaderPanel(null);
  }

  return (
    <main
      className={`app-shell ${isDragging ? "is-dragging" : ""}`}
      onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        const nextTarget = event.relatedTarget;
        if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
          setIsDragging(false);
        }
      }}
      onDrop={handleDrop}
    >
      <header className="app-header">
        <div className="header-brand-group">
          <button
            className="menu-button"
            type="button"
            aria-label="打开导航菜单"
            aria-expanded={isSidebarOpen}
            onClick={() => setIsSidebarOpen(true)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <a className="brand" href="/" aria-label="JANSEE 首页">
            <img className="brand-mark" src="/assets/jansee-mark.svg" alt="" />
            <span className="brand-name">简兮</span>
            <span className="brand-subtitle">JANSEE</span>
          </a>
        </div>
        <div className="header-actions">
          <div
            className="credits-badge"
            role="button"
            tabIndex={0}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "4px 10px",
              borderRadius: "16px",
              fontSize: "13px",
              fontWeight: 500,
              background: "rgba(255, 255, 255, 0.08)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              color: "#e2e8f0",
              cursor: "pointer",
            }}
            title="点击打开积分中心与充值（制作成片扣除 200 积分）"
            onClick={() => setActiveHeaderPanel("recharge")}
            onKeyDown={(e) => { if (e.key === "Enter") setActiveHeaderPanel("recharge"); }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: "#38bdf8" }}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 6v12M15 9.5a3 3 0 0 0-6 0c0 3 6 2 6 5a3 3 0 0 1-6 0" />
            </svg>
            <span>{walletCredits !== null ? `${walletCredits} 分` : "1,000 分"}</span>
          </div>
          <button
            className="works-button"
            type="button"
            onClick={() => setActiveHeaderPanel("works")}
            aria-label="我的成片"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M8 5v4m4-4v4m4-4v4M8 15h8" /></svg>
            <span>我的成片</span>
          </button>
          <button
            className="admin-badge-button"
            type="button"
            onClick={() => setActiveHeaderPanel("admin")}
            aria-label="OPC 指挥中心"
            title="OPC 一人公司运营与 AI 导演履约追踪中心"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></svg>
            <span>指挥台</span>
          </button>
          <button className="login-button" type="button" onClick={() => setActiveHeaderPanel("login")}>{authUser ? (authUser.displayName || authUser.phone || "已登录用户") : "手机登录"}</button>
        </div>
      </header>

      <section className={`chat-stage ${isEmpty ? "chat-stage-empty" : "chat-stage-active"}`} aria-label="简兮 AI 导演对话">
        {isEmpty ? (
          <div className="welcome-panel">
            <div className="welcome-orb" aria-hidden="true"><img src="/assets/jansee-mark.svg" alt="" /></div>
            <p className="welcome-eyebrow">YOUR CREATIVE DIRECTOR</p>
            <h1>今天，想拍一支<br /><span>什么样的作品？</span></h1>
            <p className="welcome-copy">告诉我你的想法，或者把素材交给我。<br className="desktop-break" />我会理解你的目标，再决定如何导演。</p>

          </div>
        ) : (
          <div className="message-thread" aria-live="polite">
            {messages.map((message) => (
              <article className={`message-row message-${message.role}`} key={message.id}>
                {message.role === "director" && (
                  <span className="director-avatar" aria-hidden="true"><img src="/assets/jansee-mark.svg" alt="" /></span>
                )}
                <div className="message-content">
                  <div className="message-author">{message.role === "user" ? "你" : "简兮导演"}</div>
                  <div className="message-bubble">
                    <p>{message.text}</p>
                    {message.attachments && message.attachments.length > 0 && (
                      <div className="message-attachments">
                        {message.attachments.map((attachment, index) => (
                          <span className="message-attachment" key={`${attachment.name}-${index}`}>
                            <span className="attachment-icon">{attachment.kind === "image" ? "▧" : "▶"}</span>
                            <span className="attachment-name">{attachment.name}</span>
                            <span className="attachment-size">{(attachment.size / 1024 / 1024).toFixed(1)} MB</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {message.plan && (
                      <div className="director-plan">
                        <div className="plan-heading">导演构思 · 创作方案</div>
                        <ol>{message.plan.map((step) => <li key={step}>{step}</li>)}</ol>
                        {message.jobId ? (
                          <div className="job-badge" style={{ marginTop: "12px", padding: "8px 12px", background: "rgba(0,0,0,0.04)", borderRadius: "6px", fontSize: "13px" }}>
                            <strong>生成任务已排队</strong> · 进度: {message.jobProgress ?? 0}%（任务号：{message.jobId.slice(0, 8)}...）
                          </div>
                        ) : message.jobPayload ? (
                          <button
                            type="button"
                            className="panel-primary-action"
                            style={{ marginTop: "12px", width: "auto", padding: "8px 16px", fontSize: "14px" }}
                            onClick={() => confirmJob(message.id, message.jobPayload!)}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <polygon points="5 3 19 12 5 21 5 3" />
                              </svg>
                              确认方案并开始制作（消耗 200 积分）
                            </span>
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}
            <div ref={endRef} />
          </div>
        )}
      </section>

      <footer className="composer-dock">
        <form className="composer" onSubmit={submitMessage}>
          <input
            ref={imageInputRef}
            className="visually-hidden"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => addFiles(event.currentTarget.files ?? [])}
            aria-label="上传图片素材"
          />
          <input
            ref={videoInputRef}
            className="visually-hidden"
            type="file"
            accept="video/*"
            multiple
            onChange={(event) => addFiles(event.currentTarget.files ?? [])}
            aria-label="上传视频素材"
          />
          {files.length > 0 && (
            <div className="pending-attachments" aria-label="待发送素材">
              {files.map((file, index) => (
                <article className="pending-attachment" key={`${file.name}:${file.size}:${file.lastModified}`}>
                  <div className="pending-preview">
                    {mediaKind(file) === "image" ? (
                      <img src={previewUrls[index]} alt={`素材预览：${file.name}`} />
                    ) : (
                      <video src={previewUrls[index]} muted playsInline preload="metadata" aria-label={`视频预览：${file.name}`} />
                    )}
                    <span className="pending-order">{index + 1}</span>
                  </div>
                  <div className="pending-meta">
                    <span className="pending-kind">{mediaKind(file) === "image" ? "图片" : "视频"}</span>
                    <span className="pending-name" title={file.name}>{file.name}</span>
                    <span className="pending-size">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                  </div>
                  <div className="pending-controls">
                    <button type="button" aria-label={`将 ${file.name} 上移`} disabled={index === 0} onClick={() => moveFile(index, -1)}>↑</button>
                    <button type="button" aria-label={`将 ${file.name} 下移`} disabled={index === files.length - 1} onClick={() => moveFile(index, 1)}>↓</button>
                    <button type="button" className="pending-remove" aria-label={`移除 ${file.name}`} onClick={() => removeFile(index)}>×</button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {fileError && <p className="composer-error" role="alert">{fileError}</p>}
          <div className="composer-main">
            <div className="upload-menu-anchor">
              <button
                className={`attach-button ${isUploadMenuOpen ? "is-active" : ""}`}
                type="button"
                onClick={() => setIsUploadMenuOpen((open) => !open)}
                aria-label="添加素材"
                aria-haspopup="menu"
                aria-expanded={isUploadMenuOpen}
                title="添加素材"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              </button>
              {isUploadMenuOpen && (
                <div className="upload-menu" role="menu" aria-label="选择上传类型">
                  <button type="button" role="menuitem" onClick={() => { setIsUploadMenuOpen(false); imageInputRef.current?.click(); }}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>
                    <span><strong>上传图片</strong><small>选择 JPG、PNG、WebP 等图片</small></span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setIsUploadMenuOpen(false); videoInputRef.current?.click(); }}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="13" height="14" rx="3" /><path d="m16 10 5-3v10l-5-3z" /></svg>
                    <span><strong>上传视频</strong><small>选择 MP4、MOV 等视频</small></span>
                  </button>
                </div>
              )}
            </div>
            <label className="visually-hidden" htmlFor="director-message">告诉简兮你想创作什么</label>
            <textarea
              ref={textareaRef}
              id="director-message"
              value={draft}
              rows={1}
              maxLength={2000}
              placeholder="和简兮聊聊你想创作什么"
              onChange={(event) => {
                setDraft(event.target.value);
                event.currentTarget.style.height = "auto";
                event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 160)}px`;
              }}
              onKeyDown={handleKeyDown}
            />
            <div className="composer-actions">
              <button
                className={`voice-button ${isListening ? "is-listening" : ""}`}
                type="button"
                onClick={toggleVoiceInput}
                aria-label={isListening ? "停止语音输入" : "语音输入"}
                title={isListening ? "停止语音输入" : "语音输入"}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="3" width="6" height="12" rx="3" />
                  <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-4 0h8" />
                </svg>
              </button>
              <button className="send-button" type="submit" disabled={isDirectorThinking || (!draft.trim() && files.length === 0)} aria-label={isDirectorThinking ? "导演正在构思" : "发送消息"} title={isDirectorThinking ? "导演正在构思" : "发送"}>
                {isDirectorThinking ? <span className="send-loading" aria-hidden="true">···</span> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>}
              </button>
            </div>
          </div>
        </form>
      </footer>

      {isSidebarOpen && (
        <div className="navigation-layer">
          <button
            className="navigation-backdrop"
            type="button"
            aria-label="关闭导航菜单"
            onClick={() => setIsSidebarOpen(false)}
          />
          <aside className="navigation-drawer" aria-label="主导航">
            <div className="drawer-header">
              <a className="brand" href="/" aria-label="JANSEE 首页" onClick={() => setIsSidebarOpen(false)}>
                <img className="brand-mark" src="/assets/jansee-mark.svg" alt="" />
                <span className="brand-name">简兮</span>
                <span className="brand-subtitle">JANSEE</span>
              </a>
              <button className="drawer-close" type="button" aria-label="关闭菜单" onClick={() => setIsSidebarOpen(false)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            <button className="drawer-new-chat" type="button" onClick={startNewConversation}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              <span>新对话</span>
            </button>
            <div className="drawer-section">
              <p className="drawer-section-label">最近对话</p>
              <label className="conversation-search">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="搜索对话"
                  aria-label="搜索历史对话"
                />
              </label>
              {filteredConversations.length ? (
                <div className="recent-conversation-list">
                  {filteredConversations.map((conversation) => (
                    <button
                      className={`recent-conversation ${conversation.id === activeConversationId ? "is-current" : ""}`}
                      type="button"
                      key={conversation.id}
                      onClick={() => openConversation(conversation.id)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H10l-5 4v-4.8A2.5 2.5 0 0 1 4 14.5z" /></svg>
                      <span>{conversation.title}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="drawer-empty">{searchQuery ? "没有找到匹配的对话" : "还没有最近对话"}</p>
              )}
              <p className="drawer-note">访客记录仅保存在当前设备，登录后的云端同步将在账号服务接入后开放。</p>
            </div>
            <button
              className="drawer-nav-item"
              type="button"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                width: "100%",
                padding: "9px 12px",
                margin: "10px 0 4px",
                borderRadius: "10px",
                border: "1px solid rgba(109, 101, 217, 0.2)",
                background: "rgba(109, 101, 217, 0.05)",
                color: "#6d65d9",
                fontSize: "12px",
                fontWeight: 600,
                cursor: "pointer",
                textAlign: "left",
              }}
              onClick={() => { setIsSidebarOpen(false); setActiveHeaderPanel("admin"); }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: 15, height: 15, stroke: "currentColor", fill: "none", strokeWidth: 1.8 }}><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></svg>
              <span>OPC 指挥中心 (后台管理)</span>
            </button>
            <div className="drawer-footer">
              <img className="drawer-footer-mark" src="/assets/jansee-mark.svg" alt="" />
              <span>简兮 · AI 智能导演</span>
            </div>
          </aside>
        </div>
      )}

      {activeHeaderPanel && (
        activeHeaderPanel === "admin" ? (
          <AdminConsole onClose={() => setActiveHeaderPanel(null)} />
        ) : (
          <div className="header-panel-layer">
            <button
              className="header-panel-backdrop"
              type="button"
              aria-label="关闭窗口"
              onClick={() => setActiveHeaderPanel(null)}
            />
            <section className="header-panel" role="dialog" aria-modal="true" aria-labelledby="header-panel-title">
              <button className="header-panel-close" type="button" aria-label="关闭" onClick={() => setActiveHeaderPanel(null)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
              {activeHeaderPanel === "works" ? (
                <WorksPanel
                  user={authUser}
                  onNew={() => { setActiveHeaderPanel(null); startNewConversation(); }}
                />
              ) : activeHeaderPanel === "recharge" ? (
                <RechargePanel
                  user={authUser}
                  credits={walletCredits}
                  onSuccess={() => { refreshWallet(); }}
                />
              ) : (
                <AuthPanel
                  user={authUser}
                  onSuccess={(user) => { setAuthUser(user); setActiveHeaderPanel(null); }}
                  onLogout={() => { setAuthUser(null); setActiveHeaderPanel(null); }}
                />
              )}
            </section>
          </div>
        )
      )}

      {isDragging && <div className="drop-overlay" aria-hidden="true"><div><span>＋</span><strong>把素材放在这里</strong><small>支持图片与视频文件</small></div></div>}
    </main>
  );
}
export type SavedConversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
};

const CONVERSATION_STORAGE_KEY = "jansee.v4.guest-conversations.v1";
const MAX_SAVED_CONVERSATIONS = 30;

function loadSavedConversations(): SavedConversation[] {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SavedConversation =>
      item && typeof item === "object"
      && typeof item.id === "string"
      && typeof item.title === "string"
      && typeof item.updatedAt === "number"
      && Array.isArray(item.messages),
    ).slice(0, MAX_SAVED_CONVERSATIONS);
  } catch {
    return [];
  }
}

function persistSavedConversations(conversations: SavedConversation[]) {
  try {
    window.localStorage.setItem(
      CONVERSATION_STORAGE_KEY,
      JSON.stringify(conversations.slice(0, MAX_SAVED_CONVERSATIONS)),
    );
  } catch {
    // Private browsing or a full storage quota must not break the chat.
  }
}

function makeConversationTitle(messages: ChatMessage[]) {
  const firstUserMessage = messages.find((message) => message.role === "user");
  return (firstUserMessage?.text || "新对话").replace(/\s+/g, " ").slice(0, 34);
}

type AuthUser = { id: string; email?: string; phone?: string; displayName: string | null; createdAt: string };

function AuthPanel({ user, onSuccess, onLogout }: { user: AuthUser | null; onSuccess: (user: AuthUser) => void; onLogout: () => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // 倒计时计时器
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  async function handleSendSms() {
    const cleanPhone = phone.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(cleanPhone)) {
      setError("请输入 11 位有效的大陆手机号");
      return;
    }
    setError(""); setNotice(""); setSending(true);
    try {
      const res = await fetch("/api/v1/auth/sms/send", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone }),
      });
      const data = await res.json() as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !data.ok) throw new Error(data.error?.message || "短信发送失败");
      setCountdown(60);
      setNotice("验证码已发送至您的手机，请查收");
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败，请稍后重试");
    } finally {
      setSending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleanPhone = phone.replace(/\D/g, "");
    const cleanCode = code.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(cleanPhone)) { setError("请输入 11 位有效手机号"); return; }
    if (!/^\d{6}$/.test(cleanCode)) { setError("请输入 6 位短信验证码"); return; }

    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/auth/sms/login", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone, code: cleanCode }),
      });
      const payload = await response.json() as { user?: AuthUser; error?: { message?: string } };
      if (!response.ok || !payload.user) throw new Error(payload.error?.message || "登录失败，验证码错误或已失效");
      onSuccess(payload.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "网络不可用，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("logout failed");
      onLogout();
    } catch { setError("退出登录失败，请检查网络后重试。"); }
  }

  if (user) return <>
    <div className="panel-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg></div>
    <h2 id="header-panel-title">账户中心</h2>
    <p className="header-panel-copy">已成功登录 JANSEE 账户。</p>
    <div className="login-notice">
      <strong>{user.displayName || (user.phone ? `用户_${user.phone.slice(-4)}` : "创作者")}</strong>
      <span>{user.phone ? `${user.phone.slice(0, 3)}****${user.phone.slice(-4)}` : (user.email || "")}</span>
    </div>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <button className="panel-primary-action" type="button" onClick={logout}>退出登录</button>
  </>;

  return <>
    <div className="panel-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg></div>
    <h2 id="header-panel-title">手机快捷登录</h2>
    <p className="header-panel-copy">国内用户统一采用手机短信一键验证，免去繁琐密码。未注册手机验证后将自动建号。</p>

    {notice && <p style={{ color: "#4ade80", fontSize: "14px", margin: "6px 0" }}>{notice}</p>}
    {error && <p className="auth-error" role="alert">{error}</p>}

    <form className="auth-form" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span>手机号</span>
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
          maxLength={11}
          autoComplete="tel"
          placeholder="请输入 11 位手机号"
          style={{ width: "100%", padding: "10px 12px", borderRadius: "6px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff" }}
        />
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span>短信验证码</span>
        <div style={{ display: "flex", gap: "8px" }}>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            maxLength={6}
            placeholder="6 位数字验证码"
            style={{ flex: 1, padding: "10px 12px", borderRadius: "6px", background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff" }}
          />
          <button
            type="button"
            className="panel-primary-action"
            style={{ width: "auto", padding: "10px 16px", margin: 0, fontSize: "13px", whiteSpace: "nowrap" }}
            disabled={sending || countdown > 0 || !phone.trim()}
            onClick={handleSendSms}
          >
            {countdown > 0 ? `${countdown}s 后重发` : sending ? "发送中..." : "获取验证码"}
          </button>
        </div>
      </label>

      <button className="panel-primary-action" type="submit" disabled={busy} style={{ marginTop: "8px" }}>
        {busy ? "登录中…" : "登录 / 快速进入"}
      </button>
    </form>
  </>;
}

type WorkItem = {
  id: string;
  jobId: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  status: string;
  createdAt: string;
  expiresAt: string | null;
};

function WorksPanel({ user, onNew }: { user: AuthUser | null; onNew: () => void }) {
  const [works, setWorks] = useState<WorkItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    fetch("/api/v1/works", { credentials: "include" })
      .then((res) => res.json() as Promise<{ works?: WorkItem[]; error?: { message?: string } }>)
      .then((data) => {
        if (data.works) setWorks(data.works);
        else if (data.error?.message) setError(data.error.message);
      })
      .catch(() => setError("无法获取成片列表"))
      .finally(() => setLoading(false));
  }, [user]);

  if (!user) {
    return (
      <>
        <div className="panel-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M8 5v4m4-4v4m4-4v4M8 15h8" /></svg></div>
        <h2 id="header-panel-title">我的成片</h2>
        <p className="header-panel-copy">请先登录，即可查看你生成的所有商业短视频成片。</p>
        <button className="panel-primary-action" type="button" onClick={onNew}>开始创作</button>
      </>
    );
  }

  return (
    <>
      <div className="panel-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M8 5v4m4-4v4m4-4v4M8 15h8" /></svg></div>
      <h2 id="header-panel-title">我的成片</h2>
      <p className="header-panel-copy">已制作完成的视频成片集中保存在这里（成片文件将保留 24 小时）。</p>
      {error && <p className="composer-error" role="alert">{error}</p>}
      {loading ? (
        <p style={{ textAlign: "center", color: "#666", padding: "24px 0" }}>正在加载作品库…</p>
      ) : works.length > 0 ? (
        <div className="works-list" style={{ display: "flex", flexDirection: "column", gap: "12px", maxHeight: "360px", overflowY: "auto", margin: "16px 0" }}>
          {works.map((work) => (
            <article key={work.id} style={{ border: "1px solid rgba(0,0,0,0.08)", borderRadius: "8px", padding: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>成片 MP4</strong>
                <span style={{ fontSize: "12px", color: "#888" }}>{(work.sizeBytes / 1024 / 1024).toFixed(2)} MB</span>
              </div>
              <video src={`/api/v1/works/${work.id}/stream`} controls style={{ width: "100%", maxHeight: "200px", borderRadius: "4px", backgroundColor: "#000" }} preload="metadata" />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", color: "#666" }}>
                <span>生成时间: {new Date(work.createdAt).toLocaleDateString()}</span>
                <a href={`/api/v1/works/${work.id}/stream`} download={`jansee-${work.id}.mp4`} style={{ color: "#1a73e8", textDecoration: "none", fontWeight: 500 }}>下载成片</a>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="panel-empty-state">
          <span className="panel-empty-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 10 6-10 6z" /></svg></span>
          <strong>暂无成片</strong>
          <span>你还没有制作成片，快去让简兮导演为你制作第一支商业视频吧！</span>
        </div>
      )}
      <button className="panel-primary-action" type="button" onClick={onNew}>开始新创作</button>
    </>
  );
}

function RechargePanel({
  user,
  credits,
  onSuccess,
}: {
  user: AuthUser | null;
  credits: number | null;
  onSuccess: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const memberPlans = [
    { id: "lite", name: "Lite 体验版", price: 41, strike: "¥69", credits: 7600, clipsText: "约 38 条成片", desc: "1080P 全高清 · 每日限 30 次上传" },
    { id: "plus", name: "Plus 日常版", price: 119, strike: "¥199", credits: 24800, clipsText: "约 124 条成片", desc: "高峰期优先渲染通道 · 每日限 60 次上传" },
    { id: "pro", name: "Pro 旗舰版", price: 299, strike: "¥499", credits: 66600, clipsText: "约 333 条成片", desc: "专属商业运镜库 · 最高优先级 · 矩阵带货首选", tag: "官方主推" },
    { id: "ultra", name: "Ultra 团队版", price: 599, strike: "¥999", credits: 153800, clipsText: "约 769 条成片", desc: "旗舰级顶级算力 · 满血并发 · 无限次上传" },
  ];

  const boostPack = {
    id: "boost_small",
    name: "1,000 算力加油包",
    price: 9.9,
    strike: "¥19.9",
    credits: 1000,
    clipsText: "约 5 次成片",
    desc: "即时到账 · 永久有效 · 无需按月订阅",
    tag: "基础补给",
  };

  async function handleBuy(packageId: string) {
    if (!user) { setError("请先登录账户后再进行充值"); return; }
    setLoading(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/v1/billing/orders", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ packageId }),
      });
      const data = await res.json() as { order?: { id: string } };
      if (!res.ok || !data.order) throw new Error("创建订单失败");
      // 模拟调起支付完成入账
      const simRes = await fetch(`/api/v1/billing/orders/${data.order.id}/simulate`, {
        method: "POST",
        credentials: "include",
      });
      if (!simRes.ok) throw new Error("支付入账失败");
      setNotice("充值成功！积分已即时注入账户。");
      onSuccess();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "充值异常，请稍后重试";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="panel-icon">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v10M9 10h6" />
        </svg>
      </div>
      <h2 id="header-panel-title">算力积分中心</h2>
      <p className="header-panel-copy">
        当前可用余额：<strong>{credits !== null ? credits : 1000}</strong> 积分（每生成 1 条成片扣 200 积分）
      </p>

      {notice && <p style={{ color: "#4ade80", fontSize: "14px", margin: "8px 0" }}>{notice}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}

      <div style={{ display: "flex", flexDirection: "column", gap: "16px", margin: "16px 0" }}>
        {/* 4 档会员套餐 */}
        <div>
          <div style={{ fontSize: "13px", fontWeight: 600, color: "#94a3b8", marginBottom: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "#38bdf8" }}>
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
            <span>会员订阅套餐（单月有效 · 算力充足）</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {memberPlans.map((plan) => (
              <div
                key={plan.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 14px",
                  background: plan.tag ? "rgba(59, 130, 246, 0.08)" : "rgba(255, 255, 255, 0.04)",
                  border: plan.tag ? "1px solid rgba(59, 130, 246, 0.3)" : "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: "8px",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, color: "#f8fafc", display: "flex", alignItems: "center", gap: "6px" }}>
                    <span>{plan.name}</span>
                    <span style={{ fontSize: "13px", color: "#38bdf8", fontWeight: 700 }}>+{plan.credits.toLocaleString()} 积分</span>
                    <span style={{ fontSize: "11px", color: "#a1a1aa" }}>({plan.clipsText})</span>
                    {plan.tag && (
                      <span style={{ fontSize: "11px", background: "rgba(59, 130, 246, 0.25)", color: "#60a5fa", padding: "1px 6px", borderRadius: "10px" }}>
                        {plan.tag}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                    {plan.desc}
                  </div>
                </div>
                <button
                  type="button"
                  className="panel-primary-action"
                  style={{ width: "auto", padding: "6px 14px", fontSize: "13px", margin: 0 }}
                  disabled={loading}
                  onClick={() => handleBuy(plan.id)}
                >
                  ¥{plan.price}
                  <span style={{ fontSize: "11px", textDecoration: "line-through", color: "rgba(255,255,255,0.6)", marginLeft: "4px" }}>
                    {plan.strike}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 1 档小加油包 */}
        <div>
          <div style={{ fontSize: "13px", fontWeight: 600, color: "#94a3b8", marginBottom: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "#f59e0b" }}>
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
            <span>算力加油包（免订阅 · 永久有效）</span>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "12px 14px",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              borderRadius: "8px",
            }}
          >
            <div>
              <div style={{ fontWeight: 600, color: "#f8fafc", display: "flex", alignItems: "center", gap: "6px" }}>
                <span>{boostPack.name}</span>
                <span style={{ fontSize: "13px", color: "#38bdf8", fontWeight: 700 }}>+{boostPack.credits.toLocaleString()} 积分</span>
                <span style={{ fontSize: "11px", color: "#a1a1aa" }}>({boostPack.clipsText})</span>
                <span style={{ fontSize: "11px", background: "rgba(16, 185, 129, 0.2)", color: "#34d399", padding: "1px 6px", borderRadius: "10px" }}>
                  {boostPack.tag}
                </span>
              </div>
              <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "3px" }}>
                {boostPack.desc}
              </div>
            </div>
            <button
              type="button"
              className="panel-primary-action"
              style={{ width: "auto", padding: "6px 14px", fontSize: "13px", margin: 0 }}
              disabled={loading}
              onClick={() => handleBuy(boostPack.id)}
            >
              ¥{boostPack.price}
              <span style={{ fontSize: "11px", textDecoration: "line-through", color: "rgba(255,255,255,0.6)", marginLeft: "4px" }}>
                {boostPack.strike}
              </span>
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
