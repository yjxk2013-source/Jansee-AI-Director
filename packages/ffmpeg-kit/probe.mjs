// 简兮 · 媒体探测小工具
//
// 从 composer.js 尾部拆出来的两个函数。V1 单体合成器（compose）已删除，但这两个
// 被切片 / 口播 / 语音口播三条链路当成"读文件基本信息"的通用工具在用，与合成无关。
//
// 实现范式：用 `ffmpeg -i` 读裸文件信息（不给输出文件时 ffmpeg 正常报错，信息在 stderr）。
// 不引 ffprobe —— 项目只装了 ffmpeg-static，多一个二进制就多一份部署负担。

import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';
const execFileAsync = promisify(execFile);

const probeCache = new Map();

function readMediaInfo(file) {
  if (probeCache.has(file)) {
    return probeCache.get(file);
  }
  try {
    const res = execFileSync(ffmpegStatic, ['-i', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 8000, // 8秒硬超时保护：畸形/死锁媒体直接强杀，杜绝挂起 Node.js 主事件循环
    });
    probeCache.set(file, res);
    return res;
  } catch (e) {
    const stderr = e?.stderr || ''; // 无输出文件时 ffmpeg 以非 0 退出，stream/Duration 信息在 stderr
    if (stderr) {
      probeCache.set(file, stderr);
    }
    return stderr;
  }
}

// 文件是否含音频流。返回 Boolean。
// 解析到文件本身损坏（无任何 stream）也视为无音频。
export function hasAudioStream(file) {
  const out = readMediaInfo(file);
  if (!out) return false;
  if (!/Stream #/.test(out)) return false;
  return /Stream #0:\s*\d+.*audio/i.test(out);
}

// 文件实际时长（秒）；无法解析（文件损坏、无 Duration 行）时返回 NaN，由调用方判失败。
// 兼容无前导零（0:01:23）与无小数秒（00:01:23）的 Duration 格式（2026-10-18 回归实测）。
export function probeDurationSec(file) {
  const out = readMediaInfo(file);
  const m = /Duration:\s*(\d+):(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(out || '');
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// 首个视频流的像素尺寸 {width,height}；解析失败返回 null。
// 用途：整幅素材（如结尾 CTA 卡）要适配用户视频画幅时，先问真实尺寸再缩放+pad，
// 不猜、不默认 1080×1920——用户视频横竖皆有，猜错的后果是卡面被拉伸或贴错位置。
export function probeVideoSize(file) {
  const out = readMediaInfo(file);
  const m = /Stream #\d+:\d+.*?Video:.*?(\d{2,5})x(\d{2,5})/.exec(out || '');
  if (!m) return null;
  return { width: Number(m[1]), height: Number(m[2]) };
}

export function probeMedia(file) {
  const out = readMediaInfo(file);
  const duration = /Duration:\s*(\d+):(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(out || '');
  const size = /Stream #\d+:\d+.*?Video:.*?(\d{2,5})x(\d{2,5})/.exec(out || '');
  return {
    durationSec: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    hasAudio: /Stream #\d+:\s*\d+.*audio/i.test(out || ''),
  };
}

// 异步版本供 HTTP 请求使用，避免上传探测时阻塞 Node.js 事件循环。
export async function probeMediaAsync(file) {
  if (probeCache.has(file)) {
    const out = probeCache.get(file);
    const duration = /Duration:\s*(\d+):(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(out);
    const size = /Stream #\d+:\d+.*?Video:.*?(\d{2,5})x(\d{2,5})/.exec(out);
    return {
      durationSec: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN,
      width: size ? Number(size[1]) : null,
      height: size ? Number(size[2]) : null,
      hasAudio: /Stream #\d+:\s*\d+.*audio/i.test(out),
    };
  }
  let out = '';
  try {
    const result = await execFileAsync(ffmpegStatic, ['-i', file], {
      encoding: 'utf8',
      timeout: 8000,
      maxBuffer: 1024 * 1024,
    });
    out = result.stderr || '';
  } catch (error) {
    out = error?.stderr || '';
  }
  if (out) {
    probeCache.set(file, out);
  }
  const duration = /Duration:\s*(\d+):(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(out);
  const size = /Stream #\d+:\d+.*?Video:.*?(\d{2,5})x(\d{2,5})/.exec(out);
  return {
    durationSec: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    hasAudio: /Stream #\d+:\s*\d+.*audio/i.test(out),
  };
}
