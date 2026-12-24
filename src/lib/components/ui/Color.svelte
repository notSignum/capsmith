<script lang="ts">
  let { label, value = $bindable(), hint = '' }: { label: string; value: string; hint?: string } = $props();
</script>

<label class="cf" title={hint}>
  <span class="lbl">{label}</span>
  <span class="sw" style:background={value}><input type="color" bind:value /></span>
  <input
    class="hex"
    value={value?.toUpperCase()}
    onchange={(e) => {
      let v = (e.target as HTMLInputElement).value.trim();
      if (!v.startsWith('#')) v = '#' + v;
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) value = v;
    }}
  />
</label>

<style>
  .cf { display: grid; grid-template-columns: 96px 26px 1fr; align-items: center; gap: 8px; min-height: 28px; }
  .lbl { color: var(--text-2); font-size: 12px; }
  .sw { width: 26px; height: 22px; border-radius: 6px; border: 1px solid var(--line-2); position: relative; overflow: hidden; }
  .sw input { position: absolute; inset: -6px; width: 40px; height: 40px; opacity: 0; cursor: pointer; }
  .hex { width: 84px; height: 24px; background: var(--bg-2); border: 1px solid var(--line-2); border-radius: 6px; padding: 0 7px; font-family: var(--mono); font-size: 11px; outline: none; user-select: text; }
  .hex:focus { border-color: var(--accent); }
</style>
