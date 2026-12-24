<script lang="ts">
  let { label, checked = $bindable(), hint = '' }: { label: string; checked: boolean; hint?: string } = $props();
</script>

<label class="tg" title={hint}>
  <span class="lbl">{label}</span>
  <span class="sw" class:on={checked}><input type="checkbox" bind:checked /><span class="knob"></span></span>
</label>

<style>
  .tg { display: flex; align-items: center; justify-content: space-between; min-height: 28px; gap: 8px; cursor: pointer; }
  .lbl { color: var(--text-2); font-size: 12px; }
  .sw { width: 32px; height: 18px; border-radius: 9px; background: var(--panel-3); border: 1px solid var(--line-2); position: relative; transition: background 0.15s; flex-shrink: 0; }
  .sw.on { background: var(--accent); border-color: var(--accent); }
  .sw input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: transform 0.15s; pointer-events: none; }
  .sw.on .knob { transform: translateX(14px); }
</style>
