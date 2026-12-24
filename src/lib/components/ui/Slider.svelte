<script lang="ts">
  let {
    label,
    value = $bindable(),
    min = 0,
    max = 100,
    step = 1,
    unit = '',
    hint = '',
    format,
  }: {
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    hint?: string;
    format?: (v: number) => string;
  } = $props();
  const decimals = $derived(step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
</script>

<label class="sl" title={hint}>
  <span class="lbl">{label}</span>
  <input type="range" {min} {max} {step} bind:value />
  <span class="val">
    {#if format}{format(value)}{:else}
      <input
        class="num"
        type="number"
        {step}
        value={(+value).toFixed(decimals)}
        onchange={(e) => {
          const v = parseFloat((e.target as HTMLInputElement).value);
          if (!isNaN(v)) value = v;
        }}
      />{unit}
    {/if}
  </span>
</label>

<style>
  .sl { display: grid; grid-template-columns: 96px 1fr 62px; align-items: center; gap: 8px; min-height: 28px; }
  .lbl { color: var(--text-2); font-size: 12px; }
  input[type='range'] { width: 100%; accent-color: var(--accent); min-width: 0; }
  .val { font-family: var(--mono); font-size: 11px; color: var(--text-2); text-align: right; display: flex; align-items: center; justify-content: flex-end; }
  .num { width: 44px; background: transparent; border: 1px solid transparent; border-radius: 4px; color: var(--text); text-align: right; font: inherit; padding: 1px 2px; user-select: text; }
  .num:hover, .num:focus { border-color: var(--line-2); background: var(--bg-2); outline: none; }
  .num::-webkit-inner-spin-button { display: none; }
</style>
