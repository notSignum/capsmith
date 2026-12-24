<script lang="ts">
  import { onMount } from 'svelte';
  import { convertFileSrc } from '@tauri-apps/api/core';
  import { diag, timed, videoState } from '$lib/diag';
  import { api } from '$lib/api';
  import { store } from '$lib/store.svelte';
  import { computeState, drawState } from '$lib/render';
  import { tcDisplay } from '$lib/subtitles';
  import { Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, ScanLine, Music } from '@lucide/svelte';

  // This component is re-created per tab, so it reports to its own project even while closing.
  const doc = store.doc;
  let gone = false;
  /** follow the video, unless it is being (re-)opened or a newer seek is waiting */
  function setTime(t: number) {
    if (!gone && !videoEl.error && videoEl.readyState > 0 && store.pendingSeek === null) doc.time = t;
  }

  let stage: HTMLDivElement;
  let videoEl: HTMLVideoElement;
  let canvas: HTMLCanvasElement;
  let rect = $state({ x: 0, y: 0, w: 0, h: 0 });
  let lastBounds: { x: number; y: number; w: number; h: number } | null = null;
  let capBounds = $state<{ x: number; y: number; w: number; h: number } | null>(null);
  let hoverCaption = $state(false);
  let draggingPos = $state(false);

  const src = $derived(
    doc.project
      ? (window as any).__CAPSMITH_MOCK__
        ? '/dev-media/en_vertical.mp4'
        : mediaUrl(doc.project.previewPath ?? doc.project.mediaPath)
      : '',
  );
  // The version tag makes the WebView treat a re-rendered file (or a retry) as a new resource,
  // so it never shows cached bytes of an older version. The asset protocol ignores the query.
  function mediaUrl(path: string) {
    const m = doc.project?.media;
    const v = `${m?.size_bytes ?? 0}-${m?.mtime_ms ?? 0}-${doc.mediaReload}`;
    return `${convertFileSrc(path)}?v=${v}`;
  }
  const isAudio = $derived(!doc.project?.media?.has_video);

  function layout() {
    if (!stage) return;
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    const W = store.frameW;
    const H = store.frameH;
    const s = Math.min(sw / W, sh / H);
    const w = Math.floor(W * s);
    const h = Math.floor(H * s);
    rect = { x: Math.floor((sw - w) / 2), y: Math.floor((sh - h) / 2), w, h };
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    draw();
  }

  function draw() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const W = store.frameW;
    const H = store.frameH;
    const ds = canvas.width / W;
    ctx.setTransform(ds, 0, 0, ds, 0, 0);
    const st = computeState(store.time, store.captions, store.style, H, store.fps);
    lastBounds = st ? drawState(ctx, st, store.captions, store.style, store.styleKey, W, H, ds, true) : null;
    const lb = lastBounds;
    if (lb?.x !== capBounds?.x || lb?.y !== capBounds?.y || lb?.w !== capBounds?.w || lb?.h !== capBounds?.h) capBounds = lb;
    if (st && (hoverCaption || draggingPos) && lastBounds) {
      ctx.save();
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim() || '#9a82ff';
      ctx.setLineDash([8 / ds * 2, 6 / ds * 2]);
      ctx.lineWidth = 1.5 / ds * 2;
      const b = lastBounds;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.restore();
    }
  }

  // redraw when anything visual changes while paused
  $effect(() => {
    void store.time;
    void store.captions;
    void store.styleKey;
    void hoverCaption;
    if (canvas) draw();
  });
  $effect(() => {
    void store.frameW;
    void store.frameH;
    layout();
  });

  onMount(() => {
    store.video = videoEl;
    const ro = new ResizeObserver(layout);
    ro.observe(stage);
    let raf = 0;
    // Playback watchdog. Only steps in when playback has made no progress for 2 s although the
    // video claims to be playing, is not seeking and has data. Every seek/play gets a grace
    // period so a slow decoder restart is never mistaken for a stall (the old 0.6 s watchdog
    // could keep re-seeking forever on a busy machine). Escalates: nudge -> reload -> give up.
    let lastT = -1;
    let lastProgress = performance.now();
    let level = 0;
    const grace = (ms: number) => (lastProgress = Math.max(lastProgress, performance.now() + ms));
    const onSeekOrPlay = () => grace(1500);
    videoEl.addEventListener('seeking', onSeekOrPlay);
    videoEl.addEventListener('seeked', onSeekOrPlay);
    videoEl.addEventListener('play', onSeekOrPlay);
    const onErr = () => diag(`video error: code ${videoEl.error?.code} ${videoEl.error?.message ?? ''} src=${videoEl.currentSrc}`);
    videoEl.addEventListener('error', onErr);
    // media events worth having in the trail when playback hangs
    const mediaEvents = ['play', 'pause', 'waiting', 'stalled', 'emptied', 'abort', 'loadstart', 'canplay'] as const;
    const onMedia = (e: Event) => diag(`video ${e.type} (${videoState(videoEl)})`);
    for (const ev of mediaEvents) videoEl.addEventListener(ev, onMedia);

    // Health check every 5 s: video state, how fast the backend answers, and whether the video
    // file can still be read through the asset protocol. Logged while playing, when something
    // looks wrong, and once a minute otherwise.
    let lastRaf = performance.now();
    let tick = 0;
    let checking = false;
    const health = setInterval(async () => {
      if (!doc.project || checking) return;
      checking = true;
      try {
        tick++;
        const rafAge = performance.now() - lastRaf;
        const ipc = await timed(api.appDir(), 3000);
        const srcUrl = videoEl.currentSrc;
        const asset = srcUrl
          ? await timed(fetch(srcUrl, { headers: { Range: 'bytes=0-1' }, cache: 'no-store' }).then((r) => {
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              return r.arrayBuffer();
            }), 3000)
          : '-';
        const heap = (performance as any).memory ? ` heap=${((performance as any).memory.usedJSHeapSize / 1048576).toFixed(0)}MB` : '';
        const bad = !ipc.endsWith('ms') || !asset.endsWith('ms') || parseInt(ipc) > 500 || parseInt(asset) > 500 || rafAge > 1000 || (store.playing && videoEl.paused);
        if (bad || store.playing || tick % 12 === 0) {
          diag(`${bad ? 'HEALTH WARN' : 'health'}: ui.playing=${store.playing} ${videoState(videoEl)} ipc=${ipc} asset=${asset} rafAge=${rafAge.toFixed(0)}ms${heap} words=${store.words.length} undo=${store.undoDepth}`);
        }
      } finally {
        checking = false;
      }
    }, 5000);

    let seekSince = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      lastRaf = now;
      const v = videoEl;
      if (!v.seeking) {
        seekSince = 0;
        if (store.pendingSeek !== null) store.flushSeek();
      } else if (!seekSince) seekSince = now;
      else if (now - seekSince > 4000 && v.paused && !v.error) {
        seekSince = 0;
        diag(`seek never finished (${videoState(v)}) -> reopening video`);
        store.pendingSeek = null;
        doc.mediaReload++;
      }
      if (v.paused || v.ended) {
        lastProgress = Math.max(lastProgress, now);
        level = 0;
        return;
      }
      const t = v.currentTime;
      setTime(t);
      if (t !== lastT && !v.seeking) {
        lastT = t;
        lastProgress = Math.max(lastProgress, now);
        level = 0;
        return;
      }
      lastT = t;
      if (now - lastProgress < 2000) return;
      const info = `t=${t.toFixed(3)} readyState=${v.readyState} network=${v.networkState} buffered=${v.buffered.length ? v.buffered.end(v.buffered.length - 1).toFixed(1) : '-'}`;
      if (level === 0) {
        level = 1;
        diag(`playback stalled (${info}) -> re-seek`);
        v.currentTime = t;
        grace(1000);
      } else if (level === 1) {
        level = 2;
        diag(`playback still stalled (${info}) -> reloading video`);
        store.pendingSeek = null;
        doc.resumePlay = true;
        doc.mediaReload++;
        grace(5000);
      } else {
        diag(`playback could not be recovered (${info}) -> paused`);
        v.pause();
        level = 0;
        store.toast('error', 'Video playback stalled. Try pressing play again, or reopen the project.');
      }
    };
    raf = requestAnimationFrame(loop);
    // precise per-frame time while playing
    const v: any = videoEl;
    let vfc = 0;
    const onFrame = (_: number, meta: { mediaTime: number }) => {
      if (!videoEl.paused) setTime(meta.mediaTime);
      vfc = v.requestVideoFrameCallback(onFrame);
    };
    if (v.requestVideoFrameCallback) vfc = v.requestVideoFrameCallback(onFrame);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      if (v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(vfc);
      videoEl.removeEventListener('seeking', onSeekOrPlay);
      videoEl.removeEventListener('seeked', onSeekOrPlay);
      videoEl.removeEventListener('play', onSeekOrPlay);
      videoEl.removeEventListener('error', onErr);
      for (const ev of mediaEvents) videoEl.removeEventListener(ev, onMedia);
      clearInterval(health);
      gone = true;
      if (store.video === videoEl) store.video = null;
      // release the decoder and the file now instead of whenever it gets garbage-collected
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    };
  });

  function toFrame(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * store.frameW,
      y: ((e.clientY - r.top) / r.height) * store.frameH,
    };
  }
  function inBounds(p: { x: number; y: number }) {
    const b = lastBounds;
    return !!b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
  }

  function onPointerDown(e: PointerEvent) {
    const p = toFrame(e);
    if (!inBounds(p)) {
      store.togglePlay();
      return;
    }
    // drag captions to reposition
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    draggingPos = true;
    const startX = store.style.position.x;
    const startY = store.style.position.y;
    const sx = p.x;
    const sy = p.y;
    const move = (ev: PointerEvent) => {
      const q = toFrame(ev);
      let nx = startX + (q.x - sx) / store.frameW;
      let ny = startY + (q.y - sy) / store.frameH;
      // snap to centre line
      if (Math.abs(nx - 0.5) < 0.012) nx = 0.5;
      store.style.position.x = Math.max(0.05, Math.min(0.95, +nx.toFixed(4)));
      store.style.position.y = Math.max(0.03, Math.min(0.97, +ny.toFixed(4)));
    };
    const up = () => {
      draggingPos = false;
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
  }

  function onPointerMove(e: PointerEvent) {
    if (draggingPos) return;
    hoverCaption = inBounds(toFrame(e));
  }

  const safe = $derived(store.settings.safeArea);
  const vertical = $derived(store.frameH / store.frameW > 1.5);
  // Approximate UI overlays on a 1080x1920 frame (community guides; platforms change their UI,
  // so always double-check in the app's own preview).
  const SAFE: Record<string, { label: string; top: number; bottom: number; left: number; right: number }> = {
    tiktok: { label: 'TikTok', top: 108, bottom: 320, left: 60, right: 120 },
    reels: { label: 'Instagram Reels', top: 210, bottom: 310, left: 42, right: 84 },
    shorts: { label: 'YouTube Shorts', top: 120, bottom: 300, left: 48, right: 96 },
    all: { label: 'All platforms', top: 260, bottom: 320, left: 90, right: 120 },
  };
  const zone = $derived(vertical && safe !== 'none' ? SAFE[safe] : null);
  const zoneRect = $derived.by(() => {
    if (!zone) return null;
    const kx = store.frameW / 1080;
    const ky = store.frameH / 1920;
    return { x: zone.left * kx, y: zone.top * ky, w: store.frameW - (zone.left + zone.right) * kx, h: store.frameH - (zone.top + zone.bottom) * ky };
  });
  const outside = $derived.by(() => {
    const z = zoneRect;
    const b = capBounds;
    if (!z || !b) return false;
    return b.x < z.x || b.y < z.y || b.x + b.w > z.x + z.w || b.y + b.h > z.y + z.h;
  });
  function setSafe(v: typeof store.settings.safeArea) {
    store.settings.safeArea = store.settings.safeArea === v ? 'none' : v;
    store.saveSettings();
  }
</script>

<div class="player">
  <div class="stage" bind:this={stage}>
    <div class="frame" style:left="{rect.x}px" style:top="{rect.y}px" style:width="{rect.w}px" style:height="{rect.h}px">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        bind:this={videoEl}
        {src}
        class:hidden={isAudio}
        preload="auto"
        bind:muted={store.settings.muted}
        bind:volume={store.settings.volume}
        onplay={() => {
          if (!gone) store.playing = true;
        }}
        onpause={() => {
          if (gone) return;
          store.playing = false;
          setTime(videoEl.currentTime);
        }}
        onseeked={() => {
          if (gone) return;
          if (store.pendingSeek !== null) store.flushSeek();
          else if (videoEl.paused) setTime(videoEl.currentTime);
        }}
        onemptied={() => {
          // re-opening stops playback without a pause event
          if (!gone) store.playing = false;
        }}
        onloadedmetadata={() => {
          if (gone) return;
          store.pendingSeek = null;
          if (doc.time > 0.001) videoEl.currentTime = Math.min(doc.time, videoEl.duration || doc.time);
          if (doc.resumePlay) {
            doc.resumePlay = false;
            videoEl.play().catch((e) => diag(`play after re-opening failed: ${e}`));
          }
        }}
        onloadeddata={() => store.onMediaLoaded(doc)}
        onerror={() => {
          const code = videoEl.error?.code ?? 0;
          if (!gone && (!isAudio || code === 2 || code === 3)) store.onMediaError(doc, code, !videoEl.paused);
        }}
      ></video>
      {#if isAudio}
        <div class="audio-bg"><Music size={40} strokeWidth={1.2} /></div>
      {/if}
      {#if doc.tasks.proxy}
        <div class="audio-bg"><span class="muted">This codec can't be previewed directly. Creating a temporary preview…</span></div>
      {:else if doc.mediaFailed}
        <div class="audio-bg media-failed">
          <span>The video couldn't be played.</span>
          <span class="muted small">If it was still being rendered, wait for it to finish and retry.</span>
          <div class="row">
            <button class="btn sm" onclick={() => store.retryMedia()}>Retry</button>
            <button class="btn sm ghost" onclick={() => store.replaceMedia()}>Replace video…</button>
          </div>
        </div>
      {/if}
      <canvas
        bind:this={canvas}
        class:grab={hoverCaption}
        class:grabbing={draggingPos}
        onpointerdown={onPointerDown}
        onpointermove={onPointerMove}
        onpointerleave={() => (hoverCaption = false)}
      ></canvas>
      {#if zone && zoneRect}
        {@const r = zoneRect}
        <div
          class="safe"
          class:bad={outside}
          style:left="{(r.x / store.frameW) * 100}%"
          style:top="{(r.y / store.frameH) * 100}%"
          style:width="{(r.w / store.frameW) * 100}%"
          style:height="{(r.h / store.frameH) * 100}%"
        >
          <span class="safe-label">{zone.label}{outside ? ': captions outside safe area' : ''}</span>
        </div>
      {/if}
    </div>
  </div>
  <div class="controls">
    <button class="btn ghost icon" title="Previous frame (←)" onclick={() => store.stepFrames(-1)}><SkipBack size={15} /></button>
    <button class="btn icon play" title="Play/Pause (Space)" onclick={() => store.togglePlay()}>
      {#if store.playing}<Pause size={16} />{:else}<Play size={16} />{/if}
    </button>
    <button class="btn ghost icon" title="Next frame (→)" onclick={() => store.stepFrames(1)}><SkipForward size={15} /></button>
    <div class="tc">
      <span>{tcDisplay(store.time, store.fps)}</span>
      <span class="faint">/ {tcDisplay(store.duration, store.fps)}</span>
    </div>
    <div class="grow"></div>
    {#if vertical}
      <div class="safe-btns" title="Show where each app's buttons and text cover the video">
        <ScanLine size={14} class="faint" />
        <button class:on={safe === 'tiktok'} onclick={() => setSafe('tiktok')}>TikTok</button>
        <button class:on={safe === 'reels'} onclick={() => setSafe('reels')}>Instagram</button>
        <button class:on={safe === 'shorts'} onclick={() => setSafe('shorts')}>Shorts</button>
        <button class:on={safe === 'all'} onclick={() => setSafe('all')}>All</button>
      </div>
    {/if}
    <button
      class="btn ghost icon"
      title={store.settings.muted ? 'Unmute' : 'Mute'}
      onclick={() => {
        store.settings.muted = !store.settings.muted;
        store.saveSettings();
      }}
    >
      {#if store.settings.muted}<VolumeX size={15} />{:else}<Volume2 size={15} />{/if}
    </button>
    <input class="vol" type="range" min="0" max="1" step="0.01" bind:value={store.settings.volume} onchange={() => store.saveSettings()} />
  </div>
</div>

<style>
  .player { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .stage { flex: 1; position: relative; min-height: 0; margin: 14px; }
  .frame { position: absolute; background: #000; box-shadow: 0 6px 30px rgba(0, 0, 0, 0.5); border-radius: 4px; overflow: hidden; }
  video, canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  video { object-fit: fill; }
  video.hidden { opacity: 0; }
  canvas.grab { cursor: grab; }
  canvas.grabbing { cursor: grabbing; }
  .audio-bg { position: absolute; inset: 0; display: grid; place-items: center; color: #333; padding: 20px; text-align: center; }
  .media-failed { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; background: rgba(0, 0, 0, 0.75); color: var(--text); z-index: 3; }
  .media-failed .row { display: flex; gap: 6px; margin-top: 6px; }
  .media-failed .small { font-size: 12px; }
  .safe { position: absolute; border: 1.5px dashed rgba(255, 225, 77, 0.85); pointer-events: none; box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.5); border-radius: 2px; }
  .safe.bad { border-color: #ff5a6e; border-style: solid; box-shadow: 0 0 0 9999px rgba(110, 0, 20, 0.5); }
  .safe-label { position: absolute; bottom: calc(100% + 3px); left: 0; font-size: 11px; background: rgba(0,0,0,0.6); padding: 1px 6px; border-radius: 4px; font-weight: 600; color: #ffe14d; text-shadow: 0 1px 2px #000; white-space: nowrap; }
  .safe.bad .safe-label { color: #ff8a96; }
  .safe-btns { display: flex; align-items: center; gap: 2px; background: var(--panel); border: 1px solid var(--line-2); border-radius: 7px; padding: 2px 4px 2px 8px; margin-right: 6px; }
  .safe-btns button { border: none; background: none; color: var(--text-2); font-size: 11px; padding: 3px 8px; border-radius: 5px; }
  .safe-btns button.on { background: rgba(255, 225, 77, 0.16); color: #ffe14d; }
  .controls { height: 44px; display: flex; align-items: center; gap: 4px; padding: 0 12px; border-top: 1px solid var(--line); background: var(--bg-2); }
  .play { width: 34px; height: 30px; }
  .tc { font-family: var(--mono); font-size: 12px; margin-left: 10px; display: flex; gap: 6px; }
  .vol { width: 80px; accent-color: var(--accent); }
</style>
