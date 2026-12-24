// Drives a video export: decides which overlay frame is visible for every source frame,
// renders each distinct frame once with the shared renderer, streams it to the backend, then
// lets FFmpeg composite/encode.

import { listen } from '@tauri-apps/api/event';
import { api } from './api';
import { computeState, drawState, stateKey } from './render';
import type { Caption, Style } from './types';

export interface VideoExportOptions {
  mode: 'burn' | 'alpha' | 'matte';
  output: string;
  source: string | null;
  codec: string;
  encoder: 'cpu' | 'nvenc';
  quality: string;
  crf: number | null;
  includeAudio: boolean;
  matteColor: string;
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  duration: number;
  /** real frame timestamps of the source (for VFR-exact sync); null = constant rate */
  frameTimes: number[] | null;
  maxThreads: number;
  lowPriority: boolean;
}

export interface ExportHandle {
  cancel: () => void;
  done: Promise<string>;
}

export function runVideoExport(
  caps: Caption[],
  style: Style,
  styleKey: string,
  o: VideoExportOptions,
  onProgress: (stage: string, p: number) => void,
): ExportHandle {
  let jobId: string | null = null;
  let cancelled = false;
  const done = (async () => {
    const W = o.width;
    const H = o.height;
    const fps = o.fpsNum / Math.max(1, o.fpsDen);
    // 1) frame schedule
    let times = o.frameTimes;
    if (!times || times.length < 2 || o.mode !== 'burn') {
      const n = Math.max(1, Math.ceil(o.duration * fps));
      times = Array.from({ length: n }, (_, i) => i / fps);
    }
    onProgress('Planning frames', 0);
    const keyToIndex = new Map<string, number>();
    const uniques: { t: number; key: string }[] = [];
    const segments: { index: number; start: number }[] = [];
    let lastKey: string | null = null;
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      const st = computeState(t, caps, style, H, fps);
      const key = stateKey(st);
      if (key === lastKey) continue;
      lastKey = key;
      let idx = keyToIndex.get(key);
      if (idx === undefined) {
        idx = uniques.length;
        keyToIndex.set(key, idx);
        uniques.push({ t, key });
      }
      // overlay frame becomes active slightly before the source frame to avoid rounding misses
      const start = i === 0 ? 0 : Math.max(0, t - 0.002);
      segments.push({ index: idx, start });
    }
    // For burn-in the overlay must not outlast the source's last frame, otherwise FFmpeg emits
    // one extra frame. Overlay-only exports run to the full duration instead.
    const endT = o.mode === 'burn' ? times[times.length - 1] : o.duration;
    const durSegs = segments.map((s, i) => ({
      index: s.index,
      duration: Math.max(0.0005, (i < segments.length - 1 ? segments[i + 1].start : endT) - s.start),
    }));

    // 2) render + upload distinct frames
    jobId = await api.exportPrepare(W, H);
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    for (let u = 0; u < uniques.length; u++) {
      if (cancelled) throw new Error('cancelled');
      ctx.clearRect(0, 0, W, H);
      const st = computeState(uniques[u].t, caps, style, H, fps);
      if (!st) {
        await api.exportFrame(jobId, u, new Uint8Array(4), { x: 0, y: 0, w: 1, h: 1 });
      } else {
        const r = drawState(ctx, st, caps, style, styleKey, W, H, 1);
        const img = ctx.getImageData(r.x, r.y, r.w, r.h);
        await api.exportFrame(jobId, u, img.data, { x: r.x, y: r.y, w: r.w, h: r.h });
      }
      if (u % 4 === 0) onProgress('Rendering subtitles', (u + 1) / uniques.length);
    }
    if (cancelled) throw new Error('cancelled');

    // 3) encode
    onProgress('Encoding video', 0);
    const un = await listen<{ job: string; progress: number; message: string }>('export-progress', (e) => {
      if (e.payload.job === jobId) onProgress(e.payload.message, e.payload.progress);
    });
    try {
      return await api.exportRun(jobId, durSegs, {
        mode: o.mode,
        output: o.output,
        source: o.source,
        codec: o.codec,
        encoder: o.encoder,
        quality: o.quality,
        crf: o.crf,
        includeAudio: o.includeAudio,
        matteColor: o.matteColor,
        fpsNum: o.fpsNum,
        fpsDen: o.fpsDen,
        duration: o.duration,
        maxThreads: o.maxThreads,
        lowPriority: o.lowPriority,
      });
    } finally {
      un();
    }
  })();
  return {
    cancel: () => {
      cancelled = true;
      if (jobId) api.exportCancel(jobId);
    },
    done,
  };
}
