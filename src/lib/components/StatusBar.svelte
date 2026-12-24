<script lang="ts">
  import { onMount } from 'svelte';
  import { store } from '$lib/store.svelte';
  import { api } from '$lib/api';
  import type { HwStats } from '$lib/types';
  import { X, Activity } from '@lucide/svelte';

  let hw = $state<HwStats | null>(null);

  onMount(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!alive) return;
      if (store.settings.showHw) {
        try {
          hw = await api.hwStats();
        } catch {}
      }
      timer = setTimeout(tick, busy ? 700 : 1500);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  const gb = (b: number) => (b / 1024 ** 3).toFixed(1);
  const level = (p: number) => (p > 85 ? 'hot' : p > 60 ? 'warm' : '');
  // work in every tab shows up here, with the project's name once there is more than one
  const tasks = $derived([
    ...Object.entries(store.appTasks).map(([id, t]) => ({ key: id, name: '', t })),
    ...store.docs.flatMap((d) => Object.entries(d.tasks).map(([id, t]) => ({ key: d.id + id, name: store.docs.length > 1 ? (d.project?.name ?? '') : '', t }))),
  ]);
  const busy = $derived(tasks.length > 0);
</script>

<footer class="status">
  <div class="tasks">
    {#each tasks as { key, name, t } (key)}
      <div class="task">
        <span class="spin"></span>
        <span>{name ? `${name}: ` : ''}{t.label}{t.message && t.message !== t.label ? ` · ${t.message}` : ''}</span>
        {#if t.progress >= 0}<span class="faint">{Math.round(t.progress * 100)}%</span>{/if}
        {#if t.cancel}<button class="x" title="Cancel" onclick={() => t.cancel?.()}><X size={12} /></button>{/if}
      </div>
    {:else}
      <span class="faint">{store.project ? (store.project.language ? `Language: ${store.project.language.toUpperCase()}` : '') : 'Ready'}</span>
    {/each}
  </div>
  <div class="grow"></div>
  {#if store.settings.showHw && hw}
    <button class="hw" class:expanded={store.settings.hwExpanded} title="Hardware usage (click to expand)" onclick={() => { store.settings.hwExpanded = !store.settings.hwExpanded; store.saveSettings(); }}>
      <Activity size={12} />
      <span class="m {level(hw.cpu)}">CPU <b>{Math.round(hw.cpu)}%</b><i style:width="{hw.cpu}%"></i></span>
      <span class="m {level((hw.ramUsed / hw.ramTotal) * 100)}">RAM <b>{gb(hw.ramUsed)}</b>{#if store.settings.hwExpanded}/{gb(hw.ramTotal)} GB{/if}<i style:width="{(hw.ramUsed / hw.ramTotal) * 100}%"></i></span>
      {#if hw.gpu}
        <span class="m {level(hw.gpu.util)}">GPU <b>{Math.round(hw.gpu.util)}%</b><i style:width="{hw.gpu.util}%"></i></span>
        {#if store.settings.hwExpanded}
          <span class="m {level((hw.gpu.vramUsed / hw.gpu.vramTotal) * 100)}">VRAM <b>{gb(hw.gpu.vramUsed)}</b>/{gb(hw.gpu.vramTotal)} GB<i style:width="{(hw.gpu.vramUsed / hw.gpu.vramTotal) * 100}%"></i></span>
          {#if hw.gpu.temp}<span class="m">{hw.gpu.temp}°C</span>{/if}
        {/if}
      {/if}
      {#if store.settings.hwExpanded}<span class="m">App <b>{gb(hw.appRam)}</b> GB</span>{/if}
    </button>
  {/if}
</footer>

<style>
  .status { height: 26px; display: flex; align-items: center; gap: 10px; padding: 0 10px; border-top: 1px solid var(--line); background: var(--bg-2); font-size: 11px; flex-shrink: 0; }
  .tasks { display: flex; gap: 14px; align-items: center; min-width: 0; overflow: hidden; }
  .task { display: flex; align-items: center; gap: 6px; white-space: nowrap; color: var(--text-2); }
  .spin { width: 10px; height: 10px; border: 2px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .x { background: none; border: none; color: var(--text-3); padding: 0; display: inline-flex; }
  .x:hover { color: var(--text); }
  .hw { display: flex; align-items: center; gap: 10px; background: none; border: 1px solid transparent; border-radius: 6px; padding: 1px 8px; color: var(--text-3); font-size: 11px; height: 20px; }
  .hw:hover { border-color: var(--line-2); background: var(--panel); }
  .m { position: relative; display: inline-flex; gap: 3px; align-items: baseline; padding-bottom: 2px; }
  .m b { color: var(--text-2); font-weight: 600; font-variant-numeric: tabular-nums; }
  .m i { position: absolute; left: 0; bottom: 0; height: 2px; background: var(--accent); border-radius: 1px; max-width: 100%; transition: width 0.4s; }
  .m.warm i { background: var(--warn); }
  .m.hot i { background: var(--danger); }
  .m.hot b { color: var(--danger); }
</style>
