<script lang="ts">
  import { onDestroy } from 'svelte';
  import { store } from '$lib/store.svelte';
  import Modal from './Modal.svelte';
  import { Sparkles, Download, Cpu, TriangleAlert } from '@lucide/svelte';

  /** newly opened videos, or just the current project */
  const targets = store.transcribeTargets.length ? store.transcribeTargets : [store.doc];
  onDestroy(() => (store.transcribeTargets = []));

  const installed = $derived(store.models.filter((m) => m.installed));
  let modelId = $state(store.settings.modelId ?? '');
  let language = $state(store.settings.language);
  let prompt = $state(store.settings.vocabulary);
  let onlyRange = $state(false);
  let rangeStart = $state(0);
  let rangeEnd = $state(0);

  $effect(() => {
    if (!installed.find((m) => m.id === modelId) && installed.length) {
      modelId = (installed.find((m) => m.recommended) ?? installed[0]).id;
    }
  });
  $effect(() => {
    if (rangeEnd === 0 && store.duration) rangeEnd = +store.duration.toFixed(1);
  });

  const model = $derived(installed.find((m) => m.id === modelId));
  const replacing = $derived(targets.some((d) => d.words.length > 0));

  function start() {
    store.settings.modelId = modelId;
    store.settings.language = language;
    store.settings.vocabulary = prompt;
    store.saveSettings();
    store.transcribe({ modelId, language, prompt, range: onlyRange ? [rangeStart, rangeEnd] : null }, targets);
  }
</script>

<Modal title="Transcribe" width={540}>
  {#if !installed.length}
    <div class="nomodel">
      <Cpu size={26} strokeWidth={1.5} />
      <div>
        <b>Download a speech model first</b>
        <p class="muted">Models run 100% locally on your computer. You only download them once.</p>
      </div>
      <button class="btn primary" onclick={() => { store.settingsTab = 'models'; store.dialog = 'settings'; }}><Download size={14} /> Get a model</button>
    </div>
  {:else}
    <div class="col">
      {#if targets.length > 1}
        <div class="many" title={targets.map((d) => d.project?.name).join('\n')}>
          <b>{targets.length} videos</b> <span class="muted">{targets.map((d) => d.project?.name).join(', ')}</span>
        </div>
      {/if}
      <label class="fld">
        <span>Model</span>
        <select class="input" bind:value={modelId}>
          {#each installed as m}<option value={m.id}>{m.name}{m.recommended ? ' (recommended)' : ''}</option>{/each}
        </select>
      </label>
      {#if model}
        <div class="mdesc">
          {#each model.strengths as s}<span class="tag accent">{s}</span>{/each}
        </div>
      {/if}
      <label class="fld">
        <span>Language</span>
        <select class="input" bind:value={language}>
          <option value="auto">Detect automatically</option>
          <option value="en">English</option>
          <option value="de">German</option>
          <option value="fr">French</option>
          <option value="es">Spanish</option>
          <option value="it">Italian</option>
          <option value="nl">Dutch</option>
          <option value="pt">Portuguese</option>
          <option value="pl">Polish</option>
        </select>
      </label>
      {#if model?.engine === 'parakeet' && language !== 'auto'}
        <div class="faint small">Parakeet always detects the language itself; this setting is only used by Whisper.</div>
      {/if}
      {#if model?.engine === 'whisper'}
        <label class="fld top">
          <span>Vocabulary hints</span>
          <textarea class="input" rows="2" placeholder="Names, brands or jargon that appear in the video, e.g. Capsmith, DaVinci Resolve, Mia" bind:value={prompt}></textarea>
        </label>
      {/if}
      {#if targets.length === 1}
        <label class="row chk">
          <input type="checkbox" bind:checked={onlyRange} />
          <span>Only transcribe part of the file</span>
        </label>
      {/if}
      {#if onlyRange}
        <div class="row">
          <span class="muted small">From</span>
          <input class="input num" type="number" step="0.1" min="0" bind:value={rangeStart} />
          <span class="muted small">to</span>
          <input class="input num" type="number" step="0.1" min="0" bind:value={rangeEnd} />
          <span class="muted small">seconds (existing words outside stay untouched)</span>
        </div>
      {/if}
      {#if replacing && !onlyRange}
        <div class="warn"><TriangleAlert size={14} /> This replaces the current transcript (you can undo with Ctrl+Z).</div>
      {/if}
      <div class="faint small">
        Runs on {store.settings.useGpu ? 'GPU when possible' : 'CPU'}{store.settings.maxThreads ? `, limited to ${store.settings.maxThreads} threads` : ''}{store.settings.lowPriority ? ', low priority' : ''}.
        <button class="link" onclick={() => { store.settingsTab = 'performance'; store.dialog = 'settings'; }}>Change</button>
      </div>
    </div>
  {/if}
  {#snippet footer()}
    <button class="btn ghost" onclick={() => (store.dialog = null)}>{installed.length ? 'Cancel' : 'Close'}</button>
    {#if installed.length}
      <button class="btn primary" disabled={!modelId} onclick={start}><Sparkles size={14} /> Transcribe{targets.length > 1 ? ` all ${targets.length}` : ''}</button>
    {/if}
  {/snippet}
</Modal>

<style>
  .fld { display: grid; grid-template-columns: 120px 1fr; align-items: center; gap: 10px; }
  .fld.top { align-items: start; }
  .fld > span { color: var(--text-2); }
  .mdesc { display: flex; gap: 5px; flex-wrap: wrap; margin-left: 130px; margin-top: -2px; }
  .small { font-size: 11px; }
  .many { padding: 8px 10px; border-radius: 8px; background: var(--bg-2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chk { cursor: pointer; margin-top: 4px; }
  .num { width: 80px; }
  .warn { display: flex; align-items: center; gap: 8px; color: var(--warn); background: rgba(255, 184, 77, 0.1); padding: 8px 10px; border-radius: 8px; }
  .nomodel { display: flex; align-items: center; gap: 14px; padding: 10px 0; }
  .nomodel p { margin: 2px 0 0; }
  .link { background: none; border: none; color: var(--accent-2); padding: 0; text-decoration: underline; font-size: 11px; }
</style>
