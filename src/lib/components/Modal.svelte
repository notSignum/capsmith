<script lang="ts">
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  import { store } from '$lib/store.svelte';

  let {
    title,
    width = 560,
    children,
    footer,
    onclose,
  }: { title: string; width?: number; children: Snippet; footer?: Snippet; onclose?: () => void } = $props();

  function close() {
    if (onclose) onclose();
    else store.dialog = null;
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} />

<div class="overlay" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()}>
  <div class="modal" style:width="{width}px" role="dialog" aria-label={title}>
    <div class="mh">
      <h2>{title}</h2>
      <button class="btn ghost icon" onclick={close} title="Close"><X size={16} /></button>
    </div>
    <div class="mb">{@render children()}</div>
    {#if footer}<div class="mf">{@render footer()}</div>{/if}
  </div>
</div>

<style>
  .overlay { position: fixed; inset: 0; background: rgba(5, 6, 8, 0.6); display: grid; place-items: center; z-index: 50; backdrop-filter: blur(3px); }
  .modal { max-width: calc(100vw - 40px); max-height: calc(100vh - 60px); background: var(--panel); border: 1px solid var(--line-2); border-radius: 14px; box-shadow: var(--shadow); display: flex; flex-direction: column; }
  .mh { display: flex; align-items: center; padding: 14px 14px 10px 20px; }
  h2 { margin: 0; font-size: 16px; flex: 1; }
  .mb { padding: 6px 20px 16px; overflow-y: auto; }
  .mf { padding: 12px 20px; border-top: 1px solid var(--line); display: flex; justify-content: flex-end; gap: 8px; align-items: center; }
</style>
