import { invoke } from '@tauri-apps/api/core';
import type {
  FfmpegStatus,
  FontFamily,
  HwStats,
  MediaInfo,
  ModelStatus,
  TranscribeResult,
} from './types';

export const api = {
  ffmpegStatus: () => invoke<FfmpegStatus>('ffmpeg_status'),
  ffmpegInstall: () => invoke<FfmpegStatus>('ffmpeg_install'),
  cancelDownload: (id: string) => invoke<void>('cancel_download', { id }),

  probe: (path: string) => invoke<MediaInfo>('probe_media', { path }),
  loadAudio: (path: string) =>
    invoke<{ peaks: number[]; peaksPerSec: number; duration: number }>('load_audio', { path }),
  frameTimes: (path: string, startTime: number) => invoke<number[]>('frame_times', { path, startTime }),
  detectScenes: (path: string, duration: number, threshold: number, lowPriority: boolean) =>
    invoke<number[]>('detect_scenes', { path, duration, threshold, lowPriority }),
  makeProxy: (info: MediaInfo) => invoke<string>('make_proxy', { info }),

  listModels: () => invoke<ModelStatus[]>('list_models'),
  downloadModel: (id: string) => invoke<void>('download_model', { id }),
  deleteModel: (id: string) => invoke<void>('delete_model', { id }),

  transcribe: (
    path: string,
    request: {
      modelId: string;
      language: string;
      prompt: string | null;
      maxThreads: number;
      lowPriority: boolean;
      useGpu: boolean;
      rangeStart: number | null;
      rangeEnd: number | null;
    },
  ) => invoke<TranscribeResult>('transcribe', { path, request }),
  cancelTranscribe: () => invoke<void>('cancel_transcribe'),
  unloadModel: () => invoke<void>('unload_model'),

  hwStats: () => invoke<HwStats>('hw_stats'),
  listFonts: () => invoke<FontFamily[]>('list_fonts'),
  logicalCores: () => invoke<number>('logical_cores'),

  exportPrepare: (width: number, height: number) => invoke<string>('export_prepare', { width, height }),
  exportFrame: (
    job: string,
    index: number,
    rgba: Uint8Array | Uint8ClampedArray,
    rect?: { x: number; y: number; w: number; h: number },
  ) => {
    const headers: Record<string, string> = { 'x-job': job, 'x-index': String(index) };
    if (rect) {
      headers['x-rx'] = String(rect.x);
      headers['x-ry'] = String(rect.y);
      headers['x-rw'] = String(rect.w);
      headers['x-rh'] = String(rect.h);
    }
    const bytes = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    return invoke<void>('export_frame', bytes, { headers });
  },
  exportRun: (jobId: string, segments: { index: number; duration: number }[], settings: Record<string, unknown>) =>
    invoke<string>('export_run', { jobId, segments, settings }),
  exportCancel: (jobId: string) => invoke<void>('export_cancel', { jobId }),

  readText: (path: string) => invoke<string>('read_text_file', { path }),
  writeText: (path: string, contents: string) => invoke<void>('write_text_file', { path, contents }),
  fileExists: (path: string) => invoke<boolean>('file_exists', { path }),
  dataRead: (name: string) => invoke<string | null>('app_data_read', { name }),
  dataWrite: (name: string, contents: string) => invoke<void>('app_data_write', { name, contents }),
  autosaveList: () => invoke<{ name: string; mtimeMs: number }[]>('autosave_list'),
  autosaveRemove: (name: string, archive = false) => invoke<void>('autosave_remove', { name, archive }),
  appDir: () => invoke<string>('app_dir'),
  cacheSize: () => invoke<number>('cache_size'),
  clearCache: () => invoke<number>('clear_cache'),
};

export function errMsg(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
