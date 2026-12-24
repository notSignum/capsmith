<script lang="ts" generics="T extends string | number">
  let {
    label,
    value = $bindable(),
    options,
    hint = '',
  }: { label: string; value: T; options: { value: T; label: string }[]; hint?: string } = $props();
</script>

<label class="se" title={hint}>
  <span class="lbl">{label}</span>
  <select class="input" bind:value>
    {#each options as o}<option value={o.value}>{o.label}</option>{/each}
  </select>
</label>

<style>
  .se { display: grid; grid-template-columns: 96px 1fr; align-items: center; gap: 8px; min-height: 28px; }
  .lbl { color: var(--text-2); font-size: 12px; }
  select { height: 26px; font-size: 12px; width: 100%; }
</style>
