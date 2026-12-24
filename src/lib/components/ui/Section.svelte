<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ChevronRight } from '@lucide/svelte';
  let {
    title,
    open = $bindable(true),
    enabled = $bindable(),
    children,
  }: { title: string; open?: boolean; enabled?: boolean; children: Snippet } = $props();
</script>

<div class="sec">
  <div class="sh">
    <button class="tbtn" onclick={() => (open = !open)}>
      <span class="chev" class:open><ChevronRight size={13} /></span>
      <span>{title}</span>
    </button>
    {#if enabled !== undefined}
      <label class="en" title="Enable">
        <input type="checkbox" bind:checked={enabled} />
        <span class="sw" class:on={enabled}><span class="knob"></span></span>
      </label>
    {/if}
  </div>
  {#if open}
    <div class="body" class:disabled={enabled === false}>{@render children()}</div>
  {/if}
</div>

<style>
  .sec { border-bottom: 1px solid var(--line); }
  .sh { display: flex; align-items: center; padding: 0 12px 0 6px; height: 38px; }
  .tbtn { flex: 1; display: flex; align-items: center; gap: 6px; background: none; border: none; font-weight: 600; font-size: 12px; color: var(--text); text-align: left; height: 100%; }
  .chev { display: inline-flex; color: var(--text-3); transition: transform 0.15s; }
  .chev.open { transform: rotate(90deg); }
  .body { padding: 0 14px 12px; display: flex; flex-direction: column; gap: 4px; }
  .body.disabled { opacity: 0.45; pointer-events: none; }
  .en { position: relative; cursor: pointer; }
  .en input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; z-index: 1; }
  .sw { display: block; width: 30px; height: 17px; border-radius: 9px; background: var(--panel-3); border: 1px solid var(--line-2); position: relative; }
  .sw.on { background: var(--accent); border-color: var(--accent); }
  .knob { position: absolute; top: 2px; left: 2px; width: 11px; height: 11px; border-radius: 50%; background: #fff; transition: transform 0.15s; }
  .sw.on .knob { transform: translateX(13px); }
</style>
