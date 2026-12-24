<script lang="ts">
  import { store } from '$lib/store.svelte';
  import { CircleCheck, CircleAlert, Info, X } from '@lucide/svelte';
</script>

<div class="toasts">
  {#each store.toasts as t (t.id)}
    <div class="toast {t.kind}">
      {#if t.kind === 'success'}<CircleCheck size={15} />{:else if t.kind === 'error'}<CircleAlert size={15} />{:else}<Info size={15} />{/if}
      <span class="txt">{t.text}</span>
      {#if t.action}
        <button class="btn sm" onclick={() => { t.action!.run(); store.toasts = store.toasts.filter((x) => x.id !== t.id); }}>{t.action.label}</button>
      {/if}
      <button class="x" onclick={() => (store.toasts = store.toasts.filter((x) => x.id !== t.id))}><X size={13} /></button>
    </div>
  {/each}
</div>

<style>
  .toasts { position: fixed; bottom: 36px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: 8px; z-index: 80; align-items: center; pointer-events: none; }
  .toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; padding: 9px 10px 9px 14px; border-radius: 10px; background: var(--panel-2); border: 1px solid var(--line-2); box-shadow: var(--shadow); max-width: 620px; animation: in 0.18s ease-out; }
  .toast.success { color: var(--ok); }
  .toast.error { color: var(--danger); }
  .toast.info { color: var(--accent-2); }
  .txt { color: var(--text); white-space: pre-wrap; user-select: text; }
  .x { background: none; border: none; color: var(--text-3); display: inline-flex; padding: 2px; }
  @keyframes in { from { opacity: 0; transform: translateY(8px); } }
</style>
