<script lang="ts">
  import { onMount } from 'svelte';
  import type { Preset } from '$lib/types';
  import { autoSegment, deriveCaptions, newId } from '$lib/segment';
  import { renderAt, fontString } from '$lib/render';
  import { store } from '$lib/store.svelte';

  let { preset, active = false, onclick }: { preset: Preset; active?: boolean; onclick: () => void } = $props();
  let canvas: HTMLCanvasElement;

  const SAMPLE = ['Make', 'your', 'captions', 'pop', 'today'];

  let off: OffscreenCanvas | null = null;

  function draw() {
    if (!canvas) return;
    const vertical = store.frameH >= store.frameW;
    const W = vertical ? 1080 : 1920;
    const H = vertical ? 1920 : 1080;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    g.addColorStop(0, '#3a3f4d');
    g.addColorStop(1, '#1b1d24');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // render the sample caption at full size, then zoom onto it so the thumbnail is legible
    const style = { ...preset.style, position: { ...preset.style.position, y: 0.5, x: 0.5 } };
    const words = SAMPLE.map((t, i) => ({ id: newId(), text: t, start: i * 0.3, end: i * 0.3 + 0.28 }));
    const caps = deriveCaptions(autoSegment(words, style), style);
    if (!off || off.width !== W || off.height !== H) off = new OffscreenCanvas(W, H);
    const octx = off.getContext('2d')!;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, W, H);
    const b = renderAt(octx, 0.75, caps, style, 'preset:' + preset.id + JSON.stringify(preset.style), W, H, 1);
    if (!b) return;
    // tight-ish crop around the text with some breathing room
    const pad = 0.12;
    const bw = b.w * (1 + pad);
    const bh = b.h * (1 + pad);
    const s = Math.min(canvas.width / bw, canvas.height / bh, (canvas.height / H) * 4);
    const dw = b.w * s;
    const dh = b.h * s;
    ctx.drawImage(off, b.x, b.y, b.w, b.h, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  }

  onMount(() => {
    document.fonts.load(fontString(preset.style, 40)).then(draw);
    draw();
  });
  $effect(() => {
    void store.frameW;
    void store.fontEpoch;
    void preset.style;
    draw();
  });
</script>

<button class="card" class:active {onclick} title={preset.description ?? preset.name}>
  <canvas bind:this={canvas}></canvas>
  <span class="nm">{preset.name}</span>
</button>

<style>
  .card { display: flex; flex-direction: column; gap: 5px; padding: 5px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; text-align: left; transition: border-color 0.12s; min-width: 0; }
  .card:hover { border-color: var(--line-2); }
  .card.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  canvas { width: 100%; aspect-ratio: 16 / 10; border-radius: 6px; display: block; }
  .nm { font-size: 11px; font-weight: 500; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0 2px; }
  .card.active .nm { color: var(--text); }
</style>
