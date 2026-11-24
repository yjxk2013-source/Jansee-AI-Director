import { detectClientPlatform } from "./clientPlatform";

declare global {
  interface Window {
    JanseeBridge?: {
      isNativeApp?: () => boolean;
      saveMedia?: (base64Data: string, filename: string, mimeType: string) => void;
      downloadMedia?: (url: string, filename: string, mimeType: string) => void;
    };
  }
}

export interface SaveMediaOptions {
  url?: string;
  blob?: Blob;
  filename: string;
  mimeType?: string;
  onNotice?: (msg: string) => void;
}

function guessMimeType(filename: string, blob?: Blob, explicitMime?: string): string {
  if (explicitMime) return explicitMime;
  if (blob?.type) return blob.type;
  const lower = filename.toLowerCase();
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result;
      if (typeof res === "string") {
        resolve(res);
      } else {
        reject(new Error("Failed to convert blob to base64"));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("Blob reading failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * 跨端多媒体文件统一保存器：
 * 1. 安卓 APP 端：调用 JanseeBridge 原生接口，直接静默存入手机系统相册（DCIM/Jansee），触发 MediaScanner 广播；
 * 2. iOS 端（Safari / PWA / 微信内）：唤起系统级 Web Share API 操作面板，引导一键点击「存储视频」或「存储图像」直接存入 iPhone 相册；
 * 3. 桌面端或降级环境：优雅使用 Blob ObjectURL 触发浏览器下载落盘。
 */
export async function saveMediaToDevice(options: SaveMediaOptions): Promise<boolean> {
  const { url, filename, onNotice } = options;
  let blob = options.blob;
  const mimeType = guessMimeType(filename, blob, options.mimeType);
  const isVideo = mimeType.startsWith("video/") || filename.toLowerCase().endsWith(".mp4");

  // 1. 安卓原生客户端壳（JanseeBridge）：直接落入相册
  if (typeof window !== "undefined" && window.JanseeBridge) {
    if (url && typeof window.JanseeBridge.downloadMedia === "function") {
      onNotice?.(isVideo ? "正在启动视频直存相册…" : "正在保存图片到系统相册…");
      try {
        const fullUrl = url.startsWith("/") ? `${window.location.origin}${url}` : url;
        window.JanseeBridge.downloadMedia(fullUrl, filename, mimeType);
        return true;
      } catch (err) {
        console.warn("[mediaSave] JanseeBridge downloadMedia failed, falling back", err);
      }
    }

    if (blob && typeof window.JanseeBridge.saveMedia === "function") {
      onNotice?.("正在写入系统相册…");
      try {
        const base64Data = await blobToBase64(blob);
        window.JanseeBridge.saveMedia(base64Data, filename, mimeType);
        return true;
      } catch (err) {
        console.warn("[mediaSave] JanseeBridge saveMedia failed, falling back", err);
      }
    }
  }

  const platform = detectClientPlatform();
  const isTouchDevice =
    typeof navigator !== "undefined" &&
    (navigator.maxTouchPoints > 0 ||
      (typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(pointer: coarse)").matches));
  const isMobile = platform === "ios" || platform === "android" || isTouchDevice;

  // Use native file sharing on touch devices, including UOS browsers that do not
  // identify themselves as Android or iOS.
  if (
    isMobile &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    try {
      if (!blob && url) {
        onNotice?.(isVideo ? "正在准备高清成片…" : "正在准备图片…");
        const res = await fetch(url, { credentials: "include" });
        if (res.ok) {
          blob = await res.blob();
        }
      }

      if (blob) {
        const file = new File([blob], filename, { type: mimeType });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          onNotice?.(
            platform === "ios"
              ? isVideo
                ? "正在唤起系统保存，请在面板中点击「存储视频」存入相册"
                : "正在唤起系统保存，请在面板中点击「存储图像」存入相册"
              : "正在唤起系统保存…"
          );
          await navigator.share({
            files: [file],
            title: filename,
          });
          onNotice?.(
            isVideo
              ? "视频保存操作已完成，请在照片中查看。"
              : "图片保存操作已完成，请在照片中查看。"
          );
          return true;
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        onNotice?.("已取消保存，文件未提交。");
        return false;
      }
      console.warn("[mediaSave] Web Share API failed, falling back to download", err);
    }
  }

  // 3. 桌面端或移动端兜底：Blob ObjectURL 物理下载
  try {
    if (!blob && url) {
      onNotice?.(isVideo ? "正在拉取高清视频流…" : "正在拉取图片数据…");
      const res = await fetch(url, { credentials: "include" });
      if (res.ok) {
        blob = await res.blob();
      }
    }

    if (blob) {
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(objectUrl);
      }, 30_000);
      onNotice?.(isVideo ? "高清成片已开始下载，请查看下载列表。" : "图片已开始下载，请查看下载列表。");
      return true;
    }

    if (url) {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => a.remove(), 1000);
      onNotice?.("已发起下载请求。");
      return true;
    }
  } catch (err) {
    console.error("[mediaSave] download fallback failed", err);
    if (url) {
      window.open(url, "_blank");
      onNotice?.("已在浏览器新窗口打开，可长按或右键另存为。");
      return true;
    }
  }

  return false;
}
