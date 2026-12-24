<script lang="ts">
  import { store } from '$lib/store.svelte';
  import type { Doc } from '$lib/doc.svelte';
  import { Plus, X } from '@lucide/svelte';

  let strip: HTMLDivElement;

  // keep the tab in front visible when there are more tabs than fit
  $effect(() => {
    const id = store.active?.id;
    if (id) strip?.querySelector(`[data-tab="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  function hint(d: Doc) {
    const p = d.project!;
    return `${p.name}\n${p.filePath ? `Project: ${p.filePath}` : 'Not saved as a project file (autosaved)'}\nVideo: ${p.mediaPath}`;
  }
</script>

<div class="tabbar" role="tablist" aria-label="Open projects">
  <div
    class="strip"
    bind:this={strip}
    onwheel={(e) => {
      if (!e.deltaX) strip.scrollLeft += e.deltaY;
    }}
  >
    {#each store.docs as d (d.id)}
      {@const t = d.tasks.transcribe}
      <div class="tab" class:on={store.active === d} data-tab={d.id}>
        <button
          class="name"
          role="tab"
          aria-selected={store.active === d}
          title={hint(d)}
          onclick={() => store.switchTo(d)}
          onauxclick={(e) => {
            if (e.button === 1) store.closeDoc(d);
          }}
        >
          {#if t}<span class="spin"></span>{/if}
          <span class="txt">{d.project?.name}</span>
          {#if t && t.progress > 0}<span class="faint">{Math.round(t.progress * 100)}%</span>
          {:else if d.dirty}<span class="dot" title="Changes not saved to a project file"></span>{/if}
        </button>
        <button class="x" title="Close tab (Ctrl+W)" aria-label="Close {d.project?.name}" onclick={() => store.closeDoc(d)}><X size={12} /></button>
      </div>
    {/each}
  </div>
  <button class="new" class:on={!store.active} title="New tab: open another video or project (Ctrl+T)" aria-label="New tab" onclick={() => store.activate(null)}><Plus size={14} /></button>
</div>

<style>
  .tabbar { height: 34px; display: flex; align-items: stretch; background: var(--bg); border-bottom: 1px solid var(--line); flex-shrink: 0; padding-left: 6px; }
  .strip { display: flex; min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .strip::-webkit-scrollbar { display: none; }
  .tab { display: flex; align-items: center; flex: 0 1 230px; width: 230px; min-width: 120px; border-right: 1px solid var(--line); color: var(--text-2); position: relative; }
  .tab:hover { background: var(--bg-2); color: var(--text); }
  .tab.on { background: var(--panel-2); color: var(--text); }
  .tab.on::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 2px; background: var(--accent); }
  .name { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; gap: 7px; background: none; border: none; padding: 0 2px 0 11px; font-size: 12px; text-align: left; }
  .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent-2); flex-shrink: 0; }
  .spin { width: 10px; height: 10px; border: 2px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; flex-shrink: 0; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .x { width: 20px; height: 20px; margin-right: 6px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; background: none; border: none; border-radius: 5px; padding: 0; color: var(--text-3); }
  .x:hover { background: var(--panel-3); color: var(--text); }
  .new { width: 34px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; background: none; border: none; color: var(--text-3); }
  .new:hover, .new.on { color: var(--text); background: var(--bg-2); }
  .new.on { box-shadow: inset 0 2px 0 var(--accent); }
</style>
