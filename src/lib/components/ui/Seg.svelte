<script lang="ts" generics="T extends string | number">
  let {
    label = '',
    value = $bindable(),
    options,
    hint = '',
  }: { label?: string; value: T; options: { value: T; label: string; title?: string }[]; hint?: string } = $props();
</script>

<div class="seg-row" class:nolabel={!label} title={hint}>
  {#if label}<span class="lbl">{label}</span>{/if}
  <div class="seg">
    {#each options as o}
      <button class:on={value === o.value} title={o.title ?? ''} onclick={() => (value = o.value)}>{o.label}</button>
    {/each}
  </div>
</div>

<style>
  .seg-row { display: grid; grid-template-columns: 96px 1fr; align-items: center; gap: 8px; min-height: 28px; }
  .seg-row.nolabel { grid-template-columns: 1fr; }
  .lbl { color: var(--text-2); font-size: 12px; }
  .seg { display: flex; background: var(--bg-2); border: 1px solid var(--line-2); border-radius: 7px; padding: 2px; gap: 2px; min-width: 0; }
  .seg button { flex: 1; border: none; background: none; padding: 3px 4px; border-radius: 5px; color: var(--text-2); font-size: 12px; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .seg button.on { background: var(--panel-3); color: var(--text); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
</style>
