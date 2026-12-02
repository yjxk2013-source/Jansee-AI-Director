import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type {
  Attachment,
  AuthUser,
  ChatMessage,
  SavedConversation,
  WorkItem,
} from "./types/client.js";
import {
  useTimedNotice,
  detectClientPlatform,
} from "./utils/clientPlatform.js";
import {
  clearPendingConversationIfMatches,
  loadPendingConversations,
  loadSavedConversations,
  persistSavedConversations,
  resolveActiveConversationId,
  resolveLatestConversationId,
  saveActiveConversationId,
  saveConversationToServer,
  savePendingConversation,
} from "./utils/conversationStorage.js";
import {
  CACHE_KEYS,
  getLocalCache,
  getWorksCacheKey,
  removeLocalCache,
  setLocalCache,
} from "./utils/offlineCache.js";
import { preloadMediaUrls } from "./utils/mediaCache.js";
import { saveMediaToDevice } from "./utils/mediaSave.js";
import { StandaloneAdminApp, isAdminHostRequested } from "./components/admin/StandaloneAdminApp.js";
import { ChatHeader } from "./components/chat/ChatHeader.js";
import { ComposerDock } from "./components/composer/ComposerDock.js";
import { WorkbenchStage } from "./components/chat/WorkbenchStage.js";
import { SidebarDrawer } from "./components/chat/SidebarDrawer.js";
import { HeaderModalContainer } from "./components/modals/HeaderModalContainer.js";
import { useJobPolling } from "./hooks/useJobPolling.js";
import { useComposerMedia } from "./hooks/useComposerMedia.js";
import { useDirectorWorkflow } from "./hooks/useDirectorWorkflow.js";

type HeaderPanelType = "works" | "login" | "recharge" | "orders" | "ledger" | "inbox" | "install" | "admin" | "admin-login" | null;

export default function App() {
  const [isStandaloneAdmin] = useState(() => isAdminHostRequested());
  if (isStandaloneAdmin) {
    return <StandaloneAdminApp />;
  }
  return <ClientApp />;
}

function ClientApp() {
  const [conversations, setConversations] = useState<SavedConversation[]>(() => loadSavedConversations());
  // 打开应用时默认落在全局最新（最近更新）的对话，而非上次停留
  const [activeConversationId, setActiveConversationId] = useState<string | null>(() =>
    resolveLatestConversationId(loadSavedConversations())
  );
  const [activePlayingVideoId, setActivePlayingVideoId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [creationScene, setCreationScene] = useState<"online-ecommerce" | "physical-store" | "personal-creation">("online-ecommerce");
  const [placeholderTick, setPlaceholderTick] = useState(0);
  useEffect(() => {
    if (draft.trim().length > 0) return;
    const timer = window.setInterval(() => {
      if (document.activeElement?.id !== "director-message") {
        setPlaceholderTick((t) => t + 1);
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [draft]);

  const SCENE_PLACEHOLDERS: Record<"online-ecommerce" | "physical-store" | "personal-creation", string[]> = {
    "online-ecommerce": [
      "请描述你的产品和卖点，如：这款防晒霜清爽不油腻、防水防汗，适合夏天通勤，价格实惠…",
      "请写明商品名称与核心优势，如：四川手工红糖糍粑，外酥里糯、独立小包装，追剧解馋必备…",
      "请告诉我们产品亮点与适用人群，如：无线便携榨汁杯，30秒鲜榨、一冲即净，上班族健身党都在用…",
    ],
    "physical-store": [
      "请写明店名、位置和特色，如：成都春熙路老火锅，锅底香辣不燥、毛肚脆嫩，周末双人餐很划算…",
      "请介绍你的门店与招牌项目，如：高新区纯手绘美甲工作室，款式显白耐看、无隐形消费，欢迎预约…",
      "请描述店铺位置与优惠活动，如：武侯区社区现烤面包房，每天新鲜出炉、低糖健康，到店买一送一…",
    ],
    "personal-creation": [
      "请描述你想拍的内容或情绪，如：记录周末去川西露营的治愈vlog，想要轻松温暖的节奏…",
      "请告诉我们故事主题与风格，如：分享租房改造的极简小技巧，节奏轻快干货满满…",
      "请描述画面主题与表达重点，如：探店偶遇的宝藏咖啡馆，阳光和拉花都很治愈，配轻柔旁白…",
    ],
  };
  const activePool = SCENE_PLACEHOLDERS[creationScene] ?? SCENE_PLACEHOLDERS["online-ecommerce"];
  const activePlaceholder = activePool[placeholderTick % activePool.length] ?? "";

  const [guestTip, setGuestTip] = useTimedNotice();
  const [fileError, setFileError] = useTimedNotice();
  const [notice, showNotice] = useTimedNotice();
  const [isDragging, setIsDragging] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isUploadMenuOpen, setIsUploadMenuOpen] = useState(false);
  const [activeHeaderPanel, setActiveHeaderPanel] = useState<HeaderPanelType>(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("admin") === "1" || window.location.hash === "#admin" || window.location.pathname.replace(/\/+$/, "") === "/admin") {
        return "admin-login";
      }
    }
    return null;
  });
  const [highlightWorkId, setHighlightWorkId] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(() => {
    if (typeof window !== "undefined" && window.location.search.includes("mock=1")) {
      return {
        id: "local-preview-user",
        email: "preview@jansee.local",
        phone: "13800000000",
        displayName: "本地测试用户",
        isGuest: false,
        createdAt: new Date().toISOString(),
      };
    }
    return getLocalCache<AuthUser>(CACHE_KEYS.AUTH_USER);
  });
  const [pendingDownloadWork, setPendingDownloadWork] = useState<{ id: string; filename: string } | null>(null);
  const [authResolved, setAuthResolved] = useState(() => {
    return getLocalCache<AuthUser>(CACHE_KEYS.AUTH_USER) !== null;
  });
  const [walletCredits, setWalletCredits] = useState<number | null>(() => {
    const snap = getLocalCache<{ credits: number; membership: { tierId: string; expiresAt: string; active: boolean } | null }>(CACHE_KEYS.WALLET_SNAPSHOT);
    return typeof snap?.credits === "number" ? snap.credits : null;
  });
  const [membership, setMembership] = useState<{ tierId: string; expiresAt: string; active: boolean } | null>(() => {
    const snap = getLocalCache<{ credits: number; membership: { tierId: string; expiresAt: string; active: boolean } | null }>(CACHE_KEYS.WALLET_SNAPSHOT);
    return snap?.membership ?? null;
  });
  const [recentWorks, setRecentWorks] = useState<WorkItem[]>(() => {
    const cachedUser = getLocalCache<AuthUser>(CACHE_KEYS.AUTH_USER);
    return getLocalCache<WorkItem[]>(getWorksCacheKey(cachedUser?.id)) ?? [];
  });
  const [recentWorksLoading, setRecentWorksLoading] = useState(false);
  const [recentWorksExpanded, setRecentWorksExpanded] = useState(false);
  const [conversationsOwnerId, setConversationsOwnerId] = useState<string | null>(null);
  const [initialConversationSyncComplete, setInitialConversationSyncComplete] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatStageRef = useRef<HTMLElement>(null);
  const conversationSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // 每次打开应用只强制跳一次“全局最新对话”，避免运行期多端同步把用户拽走
  const didAutoJumpRef = useRef(false);
  // 心跳同步的内容指纹：与上次完全一致时跳过整屏 setState，避免移动端持续重渲染与布局抖动。
  const lastSyncSignatureRef = useRef<string>("");

  // 启动即刻预热当前会话与历史作品的缩略图及封面，实现首屏秒开无黑屏
  useEffect(() => {
    const preloadUrls: string[] = [];
    recentWorks.forEach((w) => {
      if (w.coverUrl) preloadUrls.push(w.coverUrl);
      w.assets?.forEach((a) => {
        if (a.assetId) preloadUrls.push(`/api/v1/assets/${encodeURIComponent(a.assetId)}/preview`);
      });
    });
    conversations.forEach((conv) => {
      conv.messages.forEach((m) => {
        if (m.jobWorkId) preloadUrls.push(`/api/v1/works/${m.jobWorkId}/cover`);
        m.attachments?.forEach((att) => {
          if (att.assetId) {
            preloadUrls.push(`/api/v1/assets/${encodeURIComponent(att.assetId)}/preview`);
          } else if (att.previewUrl && typeof att.previewUrl === "string" && !att.previewUrl.startsWith("data:")) {
            preloadUrls.push(att.previewUrl);
          }
        });
      });
    });
    if (preloadUrls.length > 0) {
      preloadMediaUrls(preloadUrls);
    }
  }, []);

  const saveAccountConversation = useCallback((conversation: SavedConversation) => {
    const operation = conversationSaveQueueRef.current.catch(() => undefined).then(async () => {
      savePendingConversation(authUser?.id ?? "unknown", conversation);
      const response = await saveConversationToServer(conversation);
      if (response && response.ok) {
        try {
          const payload = await response.json() as { conversation?: SavedConversation };
          if (payload?.conversation) {
            clearPendingConversationIfMatches(authUser?.id ?? "unknown", payload.conversation);
          }
        } catch {
          // ignore json parse error
        }
      }
    });
    conversationSaveQueueRef.current = operation;
    return operation;
  }, [authUser?.id]);

  const refreshWallet = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/billing/wallet", { credentials: "include" });
      if (!res.ok) return;
      const payload = await res.json() as { wallet?: { availableCredits: number }; membership?: { tierId: string; expiresAt: string; active: boolean } };
      let newCredits = walletCredits;
      let newMembership = membership;
      if (typeof payload.wallet?.availableCredits === "number") {
        newCredits = payload.wallet.availableCredits;
        setWalletCredits(newCredits);
      }
      if (payload.membership !== undefined) {
        newMembership = payload.membership;
        setMembership(newMembership);
      }
      if (typeof newCredits === "number") {
        setLocalCache(CACHE_KEYS.WALLET_SNAPSHOT, { credits: newCredits, membership: newMembership });
      }
    } catch {
      // ignore network errors
    }
  }, [walletCredits, membership]);

  const isGuestViewer = !authUser || authUser.isGuest === true;

  // 1. 素材选择与上传 Hook
  const {
    files,
    setFiles,
    previewUrls,
    uploadProgresses,
    isAnyFileUploading,
    uploadPromisesRef,
    videoFramesRef,
    imageInputRef,
    videoInputRef,
    cameraCaptureInputRef,
    addFiles,
    removeFile,
    reorderFile,
    startUploads,
    startTouchAttachmentDrag,
    moveTouchAttachmentDrag,
    endTouchAttachmentDrag,
  } = useComposerMedia({
    authUser,
    onError: useCallback((msg: string) => setFileError(msg), []),
  });

  const guideGuestToRegister = useCallback((sceneName: string) => {
    setGuestTip(`请先登录后再体验${sceneName}，新用户注册即赠送免费额度`);
    setActiveHeaderPanel("login");
  }, []);

  // 3. 任务轮询 Hook
  useJobPolling({
    conversations,
    setConversations,
    saveAccountConversation,
  });

  // 4. 导演任务流与语音粗剪 Hook
  const {
    isDirectorThinking,
    submitMessage,
    toggleSpeechCutSuggestion,
    confirmSpeechCut,
  } = useDirectorWorkflow({
    draft,
    setDraft,
    files,
    setFiles,
    creationScene,
    isAnyFileUploading,
    isGuestViewer,
    authUser,
    setAuthUser,
    conversations,
    setConversations,
    activeConversationId,
    setActiveConversationId,
    conversationsOwnerId,
    uploadPromisesRef,
    videoFramesRef,
    startUploads,
    saveAccountConversation,
    refreshWallet,
    guideGuestToRegister,
    setFileError,
    textareaRef,
  });

  // 真实访客上报
  useEffect(() => {
    const storageKey = "jansee_verified_visitor_id";
    let visitorId = "";
    try {
      visitorId = window.localStorage.getItem(storageKey) || "";
      if (!visitorId) {
        visitorId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        window.localStorage.setItem(storageKey, visitorId);
      }
    } catch {
      visitorId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    let sent = false;
    const sendOnce = (verifiedBy: string) => {
      if (sent) return;
      sent = true;
      fetch("/api/v1/site-analytics/track", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: window.location.pathname,
          referrer: document.referrer || null,
          visitorId,
          verifiedBy,
        }),
      }).catch(() => undefined);
    };
    const listeners: Array<[string, (event: Event) => void]> = [
      ["mousemove", () => sendOnce("mousemove")],
      ["scroll", () => sendOnce("scroll")],
      ["touchstart", () => sendOnce("touch")],
      ["click", () => sendOnce("click")],
      ["keydown", () => sendOnce("keydown")],
    ];
    for (const [name, handler] of listeners) window.addEventListener(name, handler, { once: true, passive: true });
    return () => {
      for (const [name, handler] of listeners) window.removeEventListener(name, handler);
    };
  }, []);

  // 用户认证初始化
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.includes("mock=1")) {
      setAuthUser({
        id: "local-preview-user",
        email: "preview@jansee.local",
        phone: "13800000000",
        displayName: "本地测试用户",
        isGuest: false,
        createdAt: new Date().toISOString(),
      });
      setWalletCredits(1280);
      setMembership(null);
      setAuthResolved(true);
      return;
    }

    let active = true;
    fetch("/api/v1/auth/me", { credentials: "include" })
      .then((res) => {
        if (res.status === 401) return { unauthenticated: true };
        return res.ok ? res.json() : null;
      })
      .then((payload: { user?: AuthUser; unauthenticated?: boolean } | null) => {
        if (!active) return;
        if (payload?.user) {
          setAuthUser(payload.user);
          setLocalCache(CACHE_KEYS.AUTH_USER, payload.user);
          if (!payload.user.isGuest) void refreshWallet();
        } else if (payload?.unauthenticated) {
          setAuthUser(null);
          setWalletCredits(null);
          removeLocalCache(CACHE_KEYS.AUTH_USER);
          removeLocalCache(CACHE_KEYS.WALLET_SNAPSHOT);
        }
      })
      .catch(() => {
        // 网络请求故障时不立即抹除离线缓存，维持离线可用性
      })
      .finally(() => {
        if (active) setAuthResolved(true);
      });
    return () => {
      active = false;
    };
  }, [refreshWallet]);

  // 保持本地持久化与用户状态同步（登入/登出）
  useEffect(() => {
    if (authUser && !authUser.isGuest) {
      setLocalCache(CACHE_KEYS.AUTH_USER, authUser);
    } else if (authResolved && !authUser) {
      removeLocalCache(CACHE_KEYS.AUTH_USER);
      removeLocalCache(CACHE_KEYS.WALLET_SNAPSHOT);
    }
  }, [authUser, authResolved]);

  // 登录后拉取对话历史，并支持跨端（PC与移动端APP）实时多端同步对齐
  useEffect(() => {
    if (!authResolved || !authUser || authUser.isGuest) return;
    const currentUserId = authUser.id;
    let active = true;

    const syncConversations = async () => {
      try {
        const res = await fetch("/api/v1/conversations", { credentials: "include" });
        if (!res.ok) return;
        const payload = (await res.json()) as { conversations?: SavedConversation[] };
        if (!active || !payload?.conversations) return;
        const serverConversations = payload.conversations;
        const pendingConversations = loadPendingConversations(currentUserId);
        const map = new Map<string, SavedConversation>();
        serverConversations.forEach((c) => map.set(c.id, c));
        pendingConversations.forEach((c) => {
          const existing = map.get(c.id);
          if (!existing || c.updatedAt > existing.updatedAt) map.set(c.id, c);
        });
        const localSaved = loadSavedConversations();
        localSaved.forEach((localConv) => {
          const serverConv = map.get(localConv.id);
          if (!serverConv) {
            map.set(localConv.id, localConv);
            void saveAccountConversation(localConv);
          } else {
            const localHasJobs = localConv.messages.some((m) => m.jobId || m.jobWorkId);
            const serverHasJobs = serverConv.messages.some((m) => m.jobId || m.jobWorkId);
            if ((localHasJobs && !serverHasJobs) || localConv.messages.length > serverConv.messages.length || localConv.updatedAt > serverConv.updatedAt) {
              map.set(localConv.id, localConv);
              void saveAccountConversation(localConv);
            }
          }
        });
        const merged = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);

        // 自动自愈与素材补齐：检查是否有已完成且有效的作品在当前工作台会话中遗漏挂载或素材不全
        try {
          const worksRes = await fetch("/api/v1/works", { credentials: "include" });
          if (worksRes.ok) {
            const worksData = await worksRes.json() as { works?: WorkItem[] };
            const readyWorks = (worksData.works ?? []).filter((w) => !w.expiresAt || Date.parse(w.expiresAt) > Date.now());
            if (readyWorks.length > 0) {
              setLocalCache(getWorksCacheKey(currentUserId), readyWorks);
              setRecentWorks(readyWorks);
              const previewUrlsToPreload: string[] = [];
              readyWorks.forEach((w) => {
                if (w.coverUrl) previewUrlsToPreload.push(w.coverUrl);
                w.assets?.forEach((a) => {
                  if (a.assetId) previewUrlsToPreload.push(`/api/v1/assets/${encodeURIComponent(a.assetId)}/preview`);
                });
              });
              preloadMediaUrls(previewUrlsToPreload);
              const workMap = new Map<string, WorkItem>();
              readyWorks.forEach((w) => {
                workMap.set(w.id, w);
                if (w.jobId) workMap.set(w.jobId, w);
              });

              // 补齐已有消息中丢失的多素材列表（如历史恢复时仅存了单张封面）
              let hasEnriched = false;
              merged.forEach((conv) => {
                conv.messages = conv.messages.map((m) => {
                  const matchedWork = (m.jobWorkId ? workMap.get(m.jobWorkId) : null)
                    || (m.jobId ? workMap.get(m.jobId) : null);
                  if (matchedWork && matchedWork.assets && matchedWork.assets.length > 1) {
                    const currentAtts = m.attachments ?? [];
                    if (currentAtts.length <= 1) {
                      hasEnriched = true;
                      return {
                        ...m,
                        attachments: matchedWork.assets.map((a, i): Attachment => ({
                          id: `att-${matchedWork.id}-${a.assetId || i}`,
                          assetId: a.assetId,
                          name: a.name || `素材 0${i + 1}`,
                          kind: (a.kind || "image") as "image" | "video",
                          size: a.size || 0,
                          ...(a.assetId ? { previewUrl: `/api/v1/assets/${encodeURIComponent(a.assetId)}/preview` } : {}),
                        })),
                      };
                    }
                  }
                  return m;
                });
              });

              const allMessageWorkIds = new Set(merged.flatMap((c) => c.messages.map((m) => m.jobWorkId)).filter(Boolean));
              const allMessageJobIds = new Set(merged.flatMap((c) => c.messages.map((m) => m.jobId)).filter(Boolean));
              const unattachedWorks = readyWorks.filter((w) => !allMessageWorkIds.has(w.id) && !allMessageJobIds.has(w.jobId));
              if (unattachedWorks.length > 0 && merged.length > 0) {
                const targetConv = merged[0]!;
                const restoredMessages: ChatMessage[] = unattachedWorks.map((work) => {
                  const materials: Attachment[] = (work.assets && work.assets.length > 0)
                    ? work.assets.map((a, i): Attachment => ({
                      id: `att-${work.id}-${a.assetId || i}`,
                      assetId: a.assetId,
                      name: a.name || `素材 0${i + 1}`,
                      kind: (a.kind || "image") as "image" | "video",
                      size: a.size || 0,
                      ...(a.assetId ? { previewUrl: `/api/v1/assets/${encodeURIComponent(a.assetId)}/preview` } : {}),
                    }))
                    : (work.coverUrl ? [{ name: "cover.jpg", size: 0, id: `cover-${work.id}`, url: work.coverUrl, previewUrl: work.coverUrl, kind: "image" as const }] : []);

                  return {
                    id: `restored-${work.id}`,
                    role: "director",
                    text: `《${work.title || "商业成片"}》已定影交付，欢迎沉浸预览～`,
                    createdAt: Date.parse(work.createdAt) || Date.now(),
                    jobId: work.jobId,
                    jobWorkId: work.id,
                    jobStatus: "completed",
                    jobProgress: 100,
                    jobDirectorPlan: (work.directorPlan as Record<string, unknown>) ?? {
                      title: work.title || "商业成片",
                      publish: work.publish ?? {},
                    },
                    attachments: materials,
                  };
                });
                targetConv.messages = [...targetConv.messages, ...restoredMessages];
                targetConv.updatedAt = Date.now();
                hasEnriched = true;
              }

              if (hasEnriched && merged.length > 0) {
                void saveAccountConversation(merged[0]!);
              }
            }
          }
        } catch {
          // 自愈网络容错
        }

        // 双端 4 秒心跳：若内容指纹与上次完全一致，跳过整屏 setState 与本地持久化，
        // 避免移动端每隔几秒就整体重渲染、重排（这正是手机上画面持续抖动/位移的根源之一）。
        const syncSignature = merged
          .map((c) => `${c.id}|${c.updatedAt}|${c.messages.length}`)
          .join("§");
        if (syncSignature !== lastSyncSignatureRef.current) {
          lastSyncSignatureRef.current = syncSignature;
          setConversations(merged);
          persistSavedConversations(merged);
        }
        setActiveConversationId((currentActiveId) => {
          // 每次打开应用：首次同步时强制跳到全局最新（最近更新）的对话
          if (!didAutoJumpRef.current) {
            didAutoJumpRef.current = true;
            const latestId = resolveLatestConversationId(merged);
            if (latestId) return latestId;
          }
          if (currentActiveId && merged.some((c) => c.id === currentActiveId && c.messages.length > 0)) {
            return currentActiveId;
          }
          const resolved = resolveActiveConversationId(merged);
          if (resolved) return resolved;
          return merged.length > 0 && merged[0]!.messages.length > 0 ? merged[0]!.id : null;
        });
        setConversationsOwnerId(currentUserId);
        setInitialConversationSyncComplete(true);
      } catch {
        // 网络抖动静默重试
      }
    };

    void syncConversations();

    // 1. 移动端/桌面端窗口激活或切换回前台时，立即同步云端对话
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncConversations();
      }
    };
    window.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);

    // 2. 双端保活轻量同步心跳（每 4 秒静默对齐最新会话）
    const intervalTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncConversations();
      }
    }, 4000);

    return () => {
      active = false;
      window.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      window.clearInterval(intervalTimer);
    };
  }, [authResolved, authUser, saveAccountConversation]);

  // 对话本地持久化
  useEffect(() => {
    persistSavedConversations(conversations);
  }, [conversations]);

  // 侧边栏打开时拉取作品
  useEffect(() => {
    if (!isSidebarOpen || !authUser) return;
    let active = true;
    if (recentWorks.length === 0) setRecentWorksLoading(true);
    fetch("/api/v1/works", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { works?: WorkItem[] } | null) => {
        if (!active) return;
        const validWorks = (payload?.works ?? [])
          .filter((work) => !work.expiresAt || Date.parse(work.expiresAt) > Date.now())
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        setRecentWorks(validWorks);
        setLocalCache(getWorksCacheKey(authUser.id), validWorks);
        const sidebarUrlsToPreload: string[] = [];
        validWorks.forEach((w) => {
          if (w.coverUrl) sidebarUrlsToPreload.push(w.coverUrl);
          w.assets?.forEach((a) => {
            if (a.assetId) sidebarUrlsToPreload.push(`/api/v1/assets/${encodeURIComponent(a.assetId)}/preview`);
          });
        });
        preloadMediaUrls(sidebarUrlsToPreload);
      })
      .catch(() => {
        // 网络异常不清除已有的本地展示
      })
      .finally(() => {
        if (active) setRecentWorksLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isSidebarOpen, authUser]);

  // Escape 键关闭浮层
  useEffect(() => {
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsSidebarOpen(false);
        setActiveHeaderPanel(null);
        setIsUploadMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  const triggerDownloadFile = useCallback(async (
    url: string,
    filename: string,
    onNotice?: (message: string) => void,
  ) => {
    await saveMediaToDevice({
      url,
      filename,
      mimeType: "video/mp4",
      onNotice: onNotice ?? showNotice,
    });
  }, [showNotice]);

  const handleWorkDownload = useCallback((
    workId: string,
    filename: string,
    onNotice?: (message: string) => void,
  ) => {
    if (!authUser || authUser.isGuest) {
      setPendingDownloadWork({ id: workId, filename });
      setGuestTip("视频制作完成！请登录或注册账号后保存并下载高清原片。");
      setActiveHeaderPanel("login");
      return;
    }
    void triggerDownloadFile(`/api/v1/works/${workId}/download`, filename, onNotice);
  }, [authUser, triggerDownloadFile]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isAnyFileUploading) {
        void submitMessage();
      }
    }
  }, [isAnyFileUploading, submitMessage]);

  const handleDrop = useCallback((event: DragEvent<HTMLElement>) => {
    if (Array.from(event.dataTransfer.types).includes("application/x-jansee-attachment")) {
      event.preventDefault();
      event.stopPropagation();
      setIsDragging(false);
      return;
    }
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  }, [addFiles]);

  const startNewConversation = useCallback(() => {
    saveActiveConversationId(null);
    setActiveConversationId(null);
    setDraft("");
    setFiles([]);
    setFileError("");
    setIsSidebarOpen(false);
  }, [setFiles]);

  const activeMessages = conversations.find((c) => c.id === activeConversationId)?.messages ?? [];
  const isEmpty = activeMessages.length === 0;

  // 关闭浏览器默认的滚动恢复，确保移动端刷新时直接由工作台逻辑精准定位到最新卡片，不被浏览器强制还原到顶部
  useEffect(() => {
    if (typeof window !== "undefined" && "scrollRestoration" in window.history) {
      try {
        window.history.scrollRestoration = "manual";
      } catch {
        // 忽略非标环境异常
      }
    }
  }, []);

  // 打开或切到某个对话，以及首次云端历史同步完成时，定位到最新一张工作台卡片。
  useLayoutEffect(() => {
    const stage = chatStageRef.current;
    if (!stage || isEmpty) return;

    let cancelled = false;
    let userInteracted = false;

    const performScroll = () => {
      if (userInteracted || cancelled) return;
      // 优先聚焦最后一张最新、最下方的工作台卡片，使最新卡片完整展示在可视区域内
      const cards = stage.querySelectorAll<HTMLElement>(".workbench-card");
      const latestCard = cards.length > 0 ? cards[cards.length - 1] : null;
      if (latestCard) {
        latestCard.scrollIntoView({ block: "end", inline: "nearest" });
      }
      stage.scrollTop = stage.scrollHeight;
    };

    // 1. 立即执行一次（保证初次渲染无白帧）
    performScroll();

    // 2. 移动端/触摸设备：一旦用户主动触摸滑动或鼠标滚轮翻看历史，立刻释放定位，不与用户打架
    const onUserTouch = () => {
      userInteracted = true;
    };
    stage.addEventListener("touchstart", onUserTouch, { passive: true });
    stage.addEventListener("wheel", onUserTouch, { passive: true });

    // 3. 覆盖移动端开屏 Splash（1.2s）、云端首次同步及图片异步渲染排版期，有限次按节奏校准
    const timers: number[] = [];
    const delays = [64, 200, 500, 1250, 1600];
    for (const delay of delays) {
      timers.push(window.setTimeout(performScroll, delay));
    }

    return () => {
      cancelled = true;
      timers.forEach((t) => clearTimeout(t));
      stage.removeEventListener("touchstart", onUserTouch);
      stage.removeEventListener("wheel", onUserTouch);
    };
  }, [activeConversationId, initialConversationSyncComplete, isEmpty, activeMessages.length]);

  // 监听窗口尺寸变化（如移动端键盘弹出、横竖屏切换），确保在必要时保持贴底。
  useEffect(() => {
    const platform = detectClientPlatform();
    if (platform === "desktop") return;

    const handleResize = () => {
      const stage = chatStageRef.current;
      if (!stage || isEmpty) return;
      // 如果用户当前就在底部附近（允许 100px 误差），则在尺寸变化后继续保持贴底
      const isAtBottom = stage.scrollHeight - stage.scrollTop - stage.clientHeight < 100;
      if (isAtBottom) {
        stage.scrollTop = stage.scrollHeight;
      }
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isEmpty]);

  return (
    <main
      className={`app-shell ${isDragging ? "is-dragging" : ""}`}
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("application/x-jansee-attachment")) {
          setIsDragging(true);
        }
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("application/x-jansee-attachment")) {
          event.preventDefault();
          setIsDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      <ChatHeader
        isSidebarOpen={isSidebarOpen}
        setIsSidebarOpen={setIsSidebarOpen}
        authUser={authUser}
        setActiveHeaderPanel={setActiveHeaderPanel}
      />

      {notice && (
        <aside className="toast-notice" role="status" aria-live="polite">
          {notice}
        </aside>
      )}

      <WorkbenchStage
        chatStageRef={chatStageRef}
        isEmpty={isEmpty}
        messages={activeMessages}
        creationScene={creationScene}
        activePlayingVideoId={activePlayingVideoId}
        setActivePlayingVideoId={setActivePlayingVideoId}
        onRestoreDraft={(text) => setDraft(text)}
        toggleSpeechCutSuggestion={toggleSpeechCutSuggestion}
        confirmSpeechCut={confirmSpeechCut}
        onRequestDownload={handleWorkDownload}
        onShowNotice={showNotice}
      />

      <ComposerDock
        creationScene={creationScene}
        setCreationScene={setCreationScene}
        guestTip={guestTip}
        isGuestViewer={isGuestViewer}
        guideGuestToRegister={guideGuestToRegister}
        onSceneChange={() => setFileError("")}
        submitMessage={submitMessage}
        imageInputRef={imageInputRef}
        videoInputRef={videoInputRef}
        cameraCaptureInputRef={cameraCaptureInputRef}
        textareaRef={textareaRef}
        addFiles={addFiles}
        files={files}
        previewUrls={previewUrls}
        uploadProgresses={uploadProgresses}
        reorderFile={reorderFile}
        startTouchAttachmentDrag={startTouchAttachmentDrag}
        moveTouchAttachmentDrag={moveTouchAttachmentDrag}
        endTouchAttachmentDrag={endTouchAttachmentDrag}
        removeFile={removeFile}
        fileError={fileError}
        isUploadMenuOpen={isUploadMenuOpen}
        setIsUploadMenuOpen={setIsUploadMenuOpen}
        draft={draft}
        setDraft={setDraft}
        activePlaceholder={activePlaceholder}
        handleKeyDown={handleKeyDown}
        isDirectorThinking={isDirectorThinking}
        isAnyFileUploading={isAnyFileUploading}
      />

      <SidebarDrawer
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        startNewConversation={startNewConversation}
        isGuestViewer={isGuestViewer}
        walletCredits={walletCredits}
        setActiveHeaderPanel={setActiveHeaderPanel}
        authUser={authUser}
        recentWorksLoading={recentWorksLoading}
        recentWorks={recentWorks}
        recentWorksExpanded={recentWorksExpanded}
        setRecentWorksExpanded={setRecentWorksExpanded}
      />

      <HeaderModalContainer
        activeHeaderPanel={activeHeaderPanel}
        setActiveHeaderPanel={setActiveHeaderPanel}
        authUser={authUser}
        setAuthUser={setAuthUser}
        conversations={conversations}
        startNewConversation={startNewConversation}
        highlightWorkId={highlightWorkId}
        setHighlightWorkId={setHighlightWorkId}
        handleWorkDownload={handleWorkDownload}
        walletCredits={walletCredits}
        membership={membership}
        refreshWallet={refreshWallet}
        pendingDownloadWork={pendingDownloadWork}
        setPendingDownloadWork={setPendingDownloadWork}
        triggerDownloadFile={triggerDownloadFile}
      />

      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div>
            <span>＋</span>
            <strong>把素材放在这里</strong>
            <small>支持图片与视频文件</small>
          </div>
        </div>
      )}
    </main>
  );
}
