<script lang="ts">
  import { store } from '$lib/store.svelte';
  import Transcript from './Transcript.svelte';
  import Player from './Player.svelte';
  import StylePanel from './StylePanel.svelte';
  import Timeline from './Timeline.svelte';

  function drag(e: PointerEvent, which: 'left' | 'right' | 'timeline') {
    e.preventDefault();
    const s = store.settings;
    const sx = e.clientX;
    const sy = e.clientY;
    const start = which === 'left' ? s.leftWidth : which === 'right' ? s.rightWidth : s.timelineHeight;
    const move = (ev: PointerEvent) => {
      if (which === 'left') s.leftWidth = Math.max(280, Math.min(720, start + ev.clientX - sx));
      else if (which === 'right') s.rightWidth = Math.max(280, Math.min(560, start - (ev.clientX - sx)));
      else s.timelineHeight = Math.max(110, Math.min(420, start - (ev.clientY - sy)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      store.saveSettings();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
</script>

<div class="editor">
  <div class="upper">
    <aside class="left" style:width="{store.settings.leftWidth}px">{#key store.doc}<Transcript />{/key}</aside>
    <div class="split v" role="separator" onpointerdown={(e) => drag(e, 'left')}></div>
    <section class="center">{#key store.doc}<Player />{/key}</section>
    <div class="split v" role="separator" onpointerdown={(e) => drag(e, 'right')}></div>
    <aside class="right" style:width="{store.settings.rightWidth}px"><StylePanel /></aside>
  </div>
  <div class="split h" role="separator" onpointerdown={(e) => drag(e, 'timeline')}></div>
  <div class="tl" style:height="{store.settings.timelineHeight}px">{#key store.doc}<Timeline />{/key}</div>
</div>

<style>
  .editor { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .upper { flex: 1; display: flex; min-height: 0; }
  aside { flex-shrink: 0; background: var(--panel); display: flex; flex-direction: column; min-height: 0; }
  .center { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--bg); }
  .split.v { width: 5px; cursor: col-resize; background: var(--line); border-left: 2px solid var(--bg); border-right: 2px solid var(--bg); flex-shrink: 0; }
  .split.h { height: 5px; cursor: row-resize; background: var(--line); border-top: 2px solid var(--bg); border-bottom: 2px solid var(--bg); flex-shrink: 0; }
  .split:hover { background: var(--accent); }
  .tl { flex-shrink: 0; background: var(--panel); }
</style>
