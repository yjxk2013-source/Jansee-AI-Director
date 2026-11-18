declare module "@jansee/ffmpeg-kit/probe.mjs" {
  export function hasAudioStream(file: string): boolean;
  export function probeDurationSec(file: string): number;
  export function probeVideoSize(file: string): { width: number; height: number } | null;
  export function probeMedia(file: string): { durationSec: number; width: number | null; height: number | null; hasAudio: boolean };
  export function probeMediaAsync(file: string): Promise<{ durationSec: number; width: number | null; height: number | null; hasAudio: boolean }>;
}
