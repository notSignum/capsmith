<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { store } from '$lib/store.svelte';
  import { displayText } from '$lib/segment';
  import { tcShort } from '$lib/subtitles';
  import { timelinePalette } from '$lib/theme';
  import { ZoomIn, ZoomOut, Scissors, Magnet, Maximize2, FoldHorizontal } from '@lucide/svelte';
  import { openMenu } from './menu.svelte';

  let wrap: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = $state(800);
  let height = $state(140);
  // zoom and position are remembered per tab
  const view = store.doc.view;
  let pps = $state(view.pps); // pixels per second
  let scroll = $state(view.scroll); // seconds at left edge
  let fitted = view.fitted;
  let measured = $state(false);
  let hover: { kind: string; id?: string; edge?: 'l' | 'r' } | null = null;
  let cursor = $state('default');

  const RULER = 20;
  const CAP_Y = 22;
  const CAP_H = 28;
  const WORD_Y = CAP_Y + CAP_H + 4;
  const WORD_H = 24;
  const WAVE_Y = WORD_Y + WORD_H + 6;

  const x2t = (x: number) => scroll + x / pps;
  const t2x = (t: number) => (t - scroll) * pps;

  function fit() {
    const d = store.duration || 10;
    pps = Math.max(4, (width - 20) / d);
    scroll = 0;
  }

  function clampScroll() {
    const v = clamped(scroll);
    if (v !== scroll) scroll = v;
  }

  let raf = 0;
  const pal = $derived(timelinePalette(store.settings.accent));

  function requestDraw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  }

  $effect(() => {
    void store.time;
    void store.words;
    void store.captions;
    void store.peaks;
    void store.project?.cuts;
    void store.selected;
    void store.styleKey;
    void pps;
    void scroll;
    void pal;
    void width;
    void height;
    requestDraw();
  });

  // follow playhead. Reads scroll/pps untracked and writes at most once, so it can never
  // re-trigger itself (it used to loop forever once the timeline couldn't scroll any further).
  function clamped(v: number) {
    const d = store.duration || 10;
    const maxScroll = Math.max(0, d - width / pps + 0.5);
    return Math.max(0, Math.min(maxScroll, v));
  }
  $effect(() => {
    const t = store.time;
    if (!store.playing || !store.settings.followPlayhead) return;
    untrack(() => {
      const x = t2x(t);
      if (x > width * 0.85 || x < 0) {
        const next = clamped(t - (width * 0.15) / pps);
        if (Math.abs(next - scroll) > 1e-6) scroll = next;
      }
    });
  });

  $effect(() => {
    if (!fitted && measured && store.duration > 0 && width > 100) {
      fitted = true;
      if (store.duration < 40) fit();
      else pps = 60;
    }
  });

  function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(0, w), h, Math.min(r, w / 2, h / 2));
  }

  function draw() {
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const t0 = scroll;
    const t1 = x2t(width);
    const dur = store.duration;

    // waveform
    const pk = store.peaks;
    const waveH = height - WAVE_Y - 4;
    if (pk && waveH > 8) {
      const mid = WAVE_Y + waveH / 2;
      ctx.fillStyle = pal.wave;
      const step = 1;
      for (let x = 0; x < width; x += step) {
        const ta = x2t(x);
        const tb = x2t(x + step);
        const a = Math.max(0, Math.floor(ta * pk.perSec));
        const b = Math.min(pk.data.length, Math.ceil(tb * pk.perSec));
        let m = 0;
        for (let i = a; i < b; i++) if (pk.data[i] > m) m = pk.data[i];
        if (b <= a && a < pk.data.length) m = pk.data[a];
        const h = (m / 255) * (waveH / 2);
        if (h > 0.3) ctx.fillRect(x, mid - h, step, h * 2);
      }
    } else if (!pk && store.project?.media?.has_audio) {
      ctx.fillStyle = '#6f7380';
      ctx.font = '11px Inter';
      ctx.fillText('Loading waveform…', 10, WAVE_Y + 16);
    }

    // ruler
    ctx.fillStyle = '#15161a';
    ctx.fillRect(0, 0, width, RULER);
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const minor = steps.find((s) => s * pps >= 9) ?? 600;
    const major = steps.find((s) => s * pps >= 80) ?? 600;
    ctx.strokeStyle = '#2f323a';
    ctx.fillStyle = '#7d8190';
    ctx.font = '10px Inter';
    ctx.beginPath();
    for (let t = Math.floor(t0 / minor) * minor; t <= t1; t += minor) {
      const x = Math.round(t2x(t)) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.moveTo(x, isMajor ? 8 : 14);
      ctx.lineTo(x, RULER);
      if (isMajor) ctx.fillText(tcShort(t), x + 3, 10);
    }
    ctx.stroke();
    if (dur > 0) {
      const xe = t2x(dur);
      if (xe < width) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(xe, RULER, width - xe, height - RULER);
      }
    }

    // captions
    ctx.font = '11px Inter';
    for (const c of store.captions) {
      if (c.end < t0 || c.start > t1) continue;
      const x = t2x(c.start);
      const w = Math.max(2, (c.end - c.start) * pps);
      const sel = c.words.some((w) => w.id === store.selected);
      ctx.fillStyle = sel ? pal.capFillSel : pal.capFill;
      rr(ctx, x + 0.5, CAP_Y, w - 1, CAP_H, 5);
      ctx.fill();
      ctx.strokeStyle = sel ? pal.capStrokeSel : pal.capStroke;
      ctx.stroke();
      if (w > 24) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 4, CAP_Y, w - 8, CAP_H);
        ctx.clip();
        ctx.fillStyle = pal.light;
        ctx.fillText(c.words.map((w) => displayText(w, store.style)).join(' '), x + 6, CAP_Y + 18);
        ctx.restore();
      }
    }

    // words
    const issueIds = new Set(store.issues.map((i) => i.wordId));
    for (const w of store.words) {
      if (w.end < t0 || w.start > t1) continue;
      const x = t2x(w.start);
      const ww = Math.max(1.5, (w.end - w.start) * pps);
      const sel = w.id === store.selected;
      ctx.fillStyle = w.hidden ? '#26272c' : sel ? pal.accent : issueIds.has(w.id) ? '#5a2530' : '#2a2d35';
      rr(ctx, x + 0.5, WORD_Y, ww - 1, WORD_H, 4);
      ctx.fill();
      if (w.cueBreak) {
        ctx.fillStyle = pal.capText;
        ctx.fillRect(x, WORD_Y - 2, 2, WORD_H + 4);
      }
      if (ww > 18) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 2, WORD_Y, ww - 4, WORD_H);
        ctx.clip();
        ctx.fillStyle = w.hidden ? '#555' : sel ? '#fff' : '#c5c8d2';
        ctx.fillText(w.text, x + 4, WORD_Y + 16);
        ctx.restore();
      }
    }

    // cuts
    const cuts = store.project?.cuts;
    if (cuts) {
      ctx.strokeStyle = 'rgba(255,184,77,0.85)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (const c of cuts) {
        if (c < t0 || c > t1) continue;
        const x = Math.round(t2x(c)) + 0.5;
        ctx.moveTo(x, RULER);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // playhead
    const px = Math.round(t2x(store.time)) + 0.5;
    if (px >= 0 && px <= width) {
      ctx.strokeStyle = '#ff5a6a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = '#ff5a6a';
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.fill();
    }
  }

  function hitTest(x: number, y: number) {
    const t = x2t(x);
    const edgeT = 5 / pps;
    if (y >= WORD_Y && y <= WORD_Y + WORD_H) {
      const ws = store.words;
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        if (t < w.start - edgeT || t > w.end + edgeT) continue;
        if (Math.abs(t - w.start) <= edgeT) return { kind: 'word', id: w.id, edge: 'l' as const };
        if (Math.abs(t - w.end) <= edgeT && !(ws[i + 1] && Math.abs(ws[i + 1].start - t) < Math.abs(w.end - t))) return { kind: 'word', id: w.id, edge: 'r' as const };
        if (t >= w.start && t <= w.end) return { kind: 'word', id: w.id };
      }
    }
    if (y >= CAP_Y && y <= CAP_Y + CAP_H) {
      for (const c of store.captions) {
        if (t < c.start - edgeT || t > c.end + edgeT) continue;
        if (Math.abs(t - c.start) <= edgeT) return { kind: 'cap', id: c.id, edge: 'l' as const };
        if (Math.abs(t - c.end) <= edgeT) return { kind: 'cap', id: c.id, edge: 'r' as const };
        if (t >= c.start && t <= c.end) return { kind: 'cap', id: c.id };
      }
    }
    return { kind: 'bg' };
  }

  function localXY(e: PointerEvent | MouseEvent) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onMove(e: PointerEvent) {
    const { x, y } = localXY(e);
    hover = hitTest(x, y);
    cursor = hover.edge ? 'ew-resize' : hover.kind === 'word' ? 'grab' : hover.kind === 'cap' ? 'pointer' : 'text';
  }

  function onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    // Premiere-style: clicking or scrubbing in the timeline stops playback at the clicked spot
    store.pause();
    const { x, y } = localXY(e);
    const h = hitTest(x, y);
    canvas.setPointerCapture(e.pointerId);
    const startT = x2t(x);
    if (h.kind === 'bg') {
      store.selected = null;
      store.seek(startT);
      const move = (ev: PointerEvent) => store.seek(x2t(localXY(ev).x));
      const up = () => {
        canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up);
      };
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
      return;
    }
    if (h.kind === 'cap' && !h.edge) {
      const c = store.captions.find((c) => c.id === h.id);
      if (c) {
        store.selected = c.words[0].id;
        store.seek(c.start);
      }
      return;
    }
    // word / caption edge drags (retime)
    let wordId = h.id!;
    let edge = h.edge;
    if (h.kind === 'cap') {
      const c = store.captions.find((c) => c.id === h.id)!;
      wordId = edge === 'l' ? c.words[0].id : c.words[c.words.length - 1].id;
    }
    const ws0 = store.words;
    const i = ws0.findIndex((w) => w.id === wordId);
    if (i < 0) return;
    const w0 = ws0[i];
    store.selected = w0.id;
    if (!edge) store.seek(w0.start);
    store.beginDrag();
    let moved = false;
    const fps = store.fps;
    const snap = (t: number) => {
      // snap to cuts and to frame grid
      const cuts = store.project?.cuts ?? [];
      for (const c of cuts) if (Math.abs(c - t) * pps < 6) return c;
      return Math.round(t * fps) / fps;
    };
    const move = (ev: PointerEvent) => {
      const dt = x2t(localXY(ev).x) - startT;
      if (!moved && Math.abs(dt * pps) < 3) return;
      moved = true;
      store.dragWords((ws) => {
        const out = [...ws];
        const prev = ws[i - 1];
        const next = ws[i + 1];
        const w = { ...ws[i] };
        if (edge === 'l') {
          w.start = Math.min(w.end - 0.02, Math.max(prev ? prev.start + 0.02 : 0, snap(w0.start + dt)));
          if (prev && prev.end > w.start) out[i - 1] = { ...prev, end: w.start };
        } else if (edge === 'r') {
          w.end = Math.max(w.start + 0.02, Math.min(next ? next.end - 0.02 : Infinity, snap(w0.end + dt)));
          if (next && next.start < w.end) out[i + 1] = { ...next, start: w.end };
        } else {
          const len = w0.end - w0.start;
          let s = snap(w0.start + dt);
          s = Math.max(prev ? prev.start + 0.02 : 0, Math.min(next ? next.end - 0.02 - len : Infinity, s));
          w.start = s;
          w.end = s + len;
          if (prev && prev.end > w.start) out[i - 1] = { ...prev, end: w.start };
          if (next && next.start < w.end) out[i + 1] = { ...next, start: w.end };
        }
        out[i] = w;
        return out;
      });
      if (edge === 'l' || !edge) store.seek(store.words[i].start);
      else store.seek(store.words[i].end - 0.001);
    };
    const up = () => {
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      store.commitDrag(edge ? 'Retime word' : 'Move word');
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    void ws0;
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const { x } = localXY(e);
    if (e.altKey) {
      const t = x2t(x);
      const f = Math.exp(-e.deltaY * 0.0015);
      pps = Math.max(2, Math.min(2000, pps * f));
      scroll = t - x / pps;
    } else {
      scroll += ((e.deltaY + e.deltaX) / pps) * 0.9;
    }
    clampScroll();
  }

  function onContext(e: MouseEvent) {
    e.preventDefault();
    const { x, y } = localXY(e);
    const h = hitTest(x, y);
    if (h.kind === 'word' && h.id) {
      store.selected = h.id;
      openMenu(e.clientX, e.clientY, h.id);
    }
  }

  onMount(() => {
    const ro = new ResizeObserver(() => {
      width = wrap.clientWidth;
      height = wrap.clientHeight;
      measured = true;
    });
    ro.observe(wrap);
    return () => {
      ro.disconnect();
      Object.assign(view, { pps, scroll, fitted });
    };
  });
</script>

<div class="timeline">
  <div class="bar">
    <span class="section-title">Timeline</span>
    <div class="grow"></div>
    <button
      class="btn sm"
      class:on={store.style.layout.closeGaps}
      title="Close gaps: every caption stays on screen until the next one starts (click again to turn off)"
      aria-pressed={store.style.layout.closeGaps}
      disabled={!store.words.length}
      onclick={() => (store.style.layout.closeGaps = !store.style.layout.closeGaps)}><FoldHorizontal size={13} /> Close gaps</button
    >
    <div class="sep"></div>
    <button
      class="btn sm"
      title="Detect hard cuts in the video and snap nearby word starts to them (undoable)"
      disabled={!!store.tasks.scenes || !store.project?.media?.has_video || !store.words.length}
      onclick={() => store.snapToCuts()}><Magnet size={13} /> Snap to cuts</button
    >
    <select
      class="input mini"
      title="Maximum distance to snap"
      bind:value={store.settings.snapFrames}
      onchange={() => store.saveSettings()}
    >
      {#each [1, 2, 3, 4, 5] as n}<option value={n}>≤ {n} frame{n > 1 ? 's' : ''}</option>{/each}
    </select>
    <button
      class="btn ghost sm"
      title="Run scene-cut detection again (shows cut markers)"
      disabled={!!store.tasks.scenes || !store.project?.media?.has_video}
      onclick={() => store.detectCuts()}><Scissors size={13} /> {store.project?.cuts ? `${store.project.cuts.length} cuts` : 'Detect cuts'}</button
    >
    <div class="sep"></div>
    <button class="btn ghost sm icon" title="Zoom out (Alt + scroll)" onclick={() => { pps = Math.max(2, pps / 1.5); clampScroll(); }}><ZoomOut size={14} /></button>
    <button class="btn ghost sm icon" title="Zoom in (Alt + scroll)" onclick={() => { const c = store.time; pps = Math.min(2000, pps * 1.5); scroll = c - width / 2 / pps; clampScroll(); }}><ZoomIn size={14} /></button>
    <button class="btn ghost sm icon" title="Fit whole video" onclick={fit}><Maximize2 size={13} /></button>
  </div>
  <div class="area" bind:this={wrap}>
    <canvas
      bind:this={canvas}
      style:cursor
      style:width="{width}px"
      style:height="{height}px"
      onpointerdown={onDown}
      onpointermove={onMove}
      onwheel={onWheel}
      oncontextmenu={onContext}
    ></canvas>
  </div>
</div>

<style>
  .timeline { height: 100%; display: flex; flex-direction: column; }
  .btn.on { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
  .bar { height: 34px; display: flex; align-items: center; gap: 6px; padding: 0 10px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .area { flex: 1; position: relative; overflow: hidden; min-height: 0; }
  canvas { position: absolute; left: 0; top: 0; display: block; }
  .sep { width: 1px; height: 18px; background: var(--line); margin: 0 4px; }
  .input.mini { height: 26px; font-size: 12px; width: 98px; }
</style>
