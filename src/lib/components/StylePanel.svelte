<script lang="ts">
  import { store } from '$lib/store.svelte';
  import type { BoxAnim } from '$lib/types';
  import PresetCard from './PresetCard.svelte';
  import Section from './ui/Section.svelte';
  import Slider from './ui/Slider.svelte';
  import Color from './ui/Color.svelte';
  import Toggle from './ui/Toggle.svelte';
  import Seg from './ui/Seg.svelte';
  import Select from './ui/Select.svelte';
  import { Save, RefreshCw, Upload, Download, Trash2, Pencil, AlignLeft, AlignCenter, AlignRight } from '@lucide/svelte';

  const boxAnims: { value: BoxAnim; label: string }[] = [
    { value: 'none', label: 'Off' },
    { value: 'slide', label: 'Slide' },
    { value: 'pop', label: 'Pop' },
  ];
  const fadeLabel = (v: number) => (v === 0 ? 'Off' : `${v} frame${v === 1 ? '' : 's'}`);
  const fadeHint = 'Captions fade out over a few frames instead of vanishing, wherever no caption follows straight away (pauses, end of the video)';

  const s = $derived(store.style);
  const adv = $derived(store.settings.mode === 'advanced');
  let naming = $state(false);
  let newName = $state('');
  let showAllPresets = $state(false);

  const currentPreset = $derived(store.allPresets.find((p) => p.id === store.project?.presetId));
  const presets = $derived(showAllPresets || store.allPresets.length <= 8 ? store.allPresets : store.allPresets.slice(0, 8));

  const weights = [
    { value: 300, label: 'Light' },
    { value: 400, label: 'Regular' },
    { value: 500, label: 'Medium' },
    { value: 600, label: 'Semibold' },
    { value: 700, label: 'Bold' },
    { value: 800, label: 'Extra bold' },
    { value: 900, label: 'Black' },
  ];
  const fontOptions = $derived(store.fontList.map((f) => ({ value: f, label: f })));

  function savePreset() {
    store.savePresetAs(newName);
    naming = false;
    newName = '';
  }
</script>

<div class="panel">
  <div class="head">
    <span class="section-title">Style</span>
    <div class="grow"></div>
    {#if currentPreset && !currentPreset.builtin && store.presetModified}
      <button class="btn sm" title="Save changes into “{currentPreset.name}”" onclick={() => store.updatePreset(currentPreset.id)}><RefreshCw size={13} /> Update preset</button>
    {/if}
    <button class="btn sm" title="Save the current look as a reusable preset" onclick={() => { naming = true; newName = currentPreset && store.presetModified ? currentPreset.name + ' (custom)' : ''; }}><Save size={13} /> Save preset</button>
  </div>

  <div class="scroll">
    {#if naming}
      <div class="naming">
        <!-- svelte-ignore a11y_autofocus -->
        <input class="input grow" placeholder="Preset name, e.g. Client X" bind:value={newName} autofocus onkeydown={(e) => { if (e.key === 'Enter') savePreset(); if (e.key === 'Escape') naming = false; }} />
        <button class="btn primary sm" onclick={savePreset}>Save</button>
        <button class="btn ghost sm" onclick={() => (naming = false)}>Cancel</button>
      </div>
    {/if}

    <Section title="Presets">
      <div class="grid">
        {#each presets as p (p.id)}
          <PresetCard preset={p} active={store.project?.presetId === p.id} onclick={() => store.applyPreset(p)} />
        {/each}
      </div>
      {#if store.allPresets.length > 8}
        <button class="btn ghost sm" onclick={() => (showAllPresets = !showAllPresets)}>{showAllPresets ? 'Show fewer' : `Show all ${store.allPresets.length}`}</button>
      {/if}
      <div class="row prow">
        {#if currentPreset}
          <span class="faint small grow">
            {currentPreset.name}{store.presetModified ? ' · modified' : ''}
          </span>
          {#if !currentPreset.builtin}
            <button class="btn ghost sm icon" title="Rename preset" onclick={() => { const n = prompt('Rename preset', currentPreset.name); if (n) store.renamePreset(currentPreset.id, n); }}><Pencil size={13} /></button>
            <button class="btn ghost sm icon" title="Delete preset" onclick={() => { if (confirm(`Delete preset “${currentPreset.name}”?`)) store.deletePreset(currentPreset.id); }}><Trash2 size={13} /></button>
          {/if}
          <button class="btn ghost sm icon" title="Export preset to a file (to share it)" onclick={() => store.exportPreset(currentPreset.id)}><Download size={13} /></button>
        {:else}
          <span class="faint small grow">Custom style</span>
        {/if}
        <button class="btn ghost sm icon" title="Import a preset file" onclick={() => store.importPreset()}><Upload size={13} /></button>
      </div>
    </Section>

    {#if !adv}
      <!-- ---------------- SIMPLE MODE ---------------- -->
      <Section title="Text">
        <Select label="Font" bind:value={store.style.text.font} options={fontOptions} />
        <Select label="Weight" bind:value={store.style.text.weight} options={weights} />
        <Slider label="Size" bind:value={store.style.text.size} min={16} max={220} />
        <Color label="Text colour" bind:value={store.style.text.color} />
        <Toggle label="UPPERCASE" bind:checked={store.style.text.uppercase} />
        <Toggle label="Hide punctuation" bind:checked={store.style.text.removePunctuation} hint="Punctuation stays in the transcript (shown in red) but is removed from the subtitles" />
      </Section>
      <Section title="Spoken word">
        <Seg
          label="Highlight"
          bind:value={store.style.highlight.mode}
          options={[
            { value: 'none', label: 'None' },
            { value: 'color', label: 'Colour' },
            { value: 'box', label: 'Box' },
            { value: 'underline', label: 'Line' },
          ]}
        />
        {#if s.highlight.mode === 'box'}
          <Color label="Box colour" bind:value={store.style.highlight.boxColor} />
          <Seg label="Box moves" bind:value={store.style.highlight.boxAnim} options={boxAnims} />
        {:else if s.highlight.mode !== 'none'}
          <Color label="Colour" bind:value={store.style.highlight.color} />
        {/if}
        <Seg
          label="Words appear"
          bind:value={store.style.words.reveal}
          options={[
            { value: 'all', label: 'All at once' },
            { value: 'progressive', label: 'As spoken' },
          ]}
        />
      </Section>
      <Section title="Lines">
        <Slider label="Words / caption" bind:value={store.style.layout.maxWordsPerCaption} min={0} max={12} format={(v) => (v === 0 ? 'Any' : String(v))} hint="0 = no word limit, only the character limit applies" />
        <Slider label="Chars / line" bind:value={store.style.layout.maxCharsPerLine} min={6} max={60} />
        <Seg label="Lines" bind:value={store.style.layout.maxLines} options={[{ value: 1, label: '1 line' }, { value: 2, label: '2 lines' }, { value: 3, label: '3 lines' }]} />
        <Toggle label="Close gaps between captions" bind:checked={store.style.layout.closeGaps} hint="Each caption stays on screen until the next one starts, even across pauses" />
        <Slider label="Fade out" bind:value={store.style.animation.exitFrames} min={0} max={6} format={fadeLabel} hint={fadeHint} />
      </Section>
      <Section title="Look">
        <Toggle label="Outline" bind:checked={store.style.outline.enabled} />
        {#if s.outline.enabled}<Slider label="Outline width" bind:value={store.style.outline.width} min={0} max={20} step={0.5} />{/if}
        <Toggle label="Shadow" bind:checked={store.style.shadow.enabled} />
        <Toggle label="Background box" bind:checked={store.style.box.enabled} />
        <Slider label="Height" bind:value={store.style.position.y} min={0.05} max={0.95} step={0.01} format={(v) => `${Math.round(v * 100)}%`} hint="Tip: you can also drag the captions in the player" />
      </Section>
      <div class="adv-hint faint small">Want full control? Switch to <button class="link" onclick={() => { store.settings.mode = 'advanced'; store.saveSettings(); }}>Advanced</button> mode.</div>
    {:else}
      <!-- ---------------- ADVANCED MODE ---------------- -->
      <Section title="Caption rules">
        <Slider label="Chars / line" bind:value={store.style.layout.maxCharsPerLine} min={4} max={80} />
        <Seg label="Max lines" bind:value={store.style.layout.maxLines} options={[{ value: 1, label: '1' }, { value: 2, label: '2' }, { value: 3, label: '3' }]} />
        <Slider label="Words / caption" bind:value={store.style.layout.maxWordsPerCaption} min={0} max={20} format={(v) => (v === 0 ? 'Any' : String(v))} />
        <Slider label="Split on pause" bind:value={store.style.layout.pauseSplit} min={0} max={2} step={0.05} unit="s" hint="Start a new caption when the speaker pauses at least this long (0 = off)" />
        <Slider label="Max duration" bind:value={store.style.layout.maxDuration} min={0.5} max={12} step={0.1} unit="s" />
        <Slider label="Min duration" bind:value={store.style.layout.minDuration} min={0} max={3} step={0.05} unit="s" />
        <Toggle label="Close all gaps" bind:checked={store.style.layout.closeGaps} hint="Each caption stays on screen until the next one starts, even across long pauses" />
        {#if !s.layout.closeGaps}
          <Slider label="Fill gaps <" bind:value={store.style.layout.gapFill} min={0} max={2} step={0.05} unit="s" hint="Keep a caption on screen until the next one when the gap is shorter than this (avoids flicker)" />
        {/if}
        <Toggle label="Break after sentences" bind:checked={store.style.layout.breakOnSentence} />
        <Toggle label="Prefer breaks at commas" bind:checked={store.style.layout.breakOnComma} />
        <Toggle label="Balance line lengths" bind:checked={store.style.layout.balanceLines} />
        <div class="row" style="margin-top:4px">
          <button class="btn sm" onclick={() => store.resegment()}>Re-flow now</button>
          <button class="btn sm ghost" title="Forget manual caption/line splits and re-flow everything" onclick={() => store.resetManualBreaks()}>Reset manual breaks</button>
        </div>
      </Section>

      <Section title="Text">
        <Select label="Font" bind:value={store.style.text.font} options={fontOptions} />
        <Select label="Weight" bind:value={store.style.text.weight} options={weights} />
        <Toggle label="Italic" bind:checked={store.style.text.italic} />
        <Slider label="Size" bind:value={store.style.text.size} min={12} max={240} />
        <Slider label="Letter spacing" bind:value={store.style.text.letterSpacing} min={-0.1} max={0.4} step={0.005} unit="em" />
        <Slider label="Line height" bind:value={store.style.text.lineHeight} min={0.8} max={2} step={0.01} />
        <Color label="Colour" bind:value={store.style.text.color} />
        <div class="seg-align">
          <span class="lbl">Align</span>
          <div class="row">
            <button class="btn sm icon" class:active={s.text.align === 'left'} onclick={() => (store.style.text.align = 'left')}><AlignLeft size={14} /></button>
            <button class="btn sm icon" class:active={s.text.align === 'center'} onclick={() => (store.style.text.align = 'center')}><AlignCenter size={14} /></button>
            <button class="btn sm icon" class:active={s.text.align === 'right'} onclick={() => (store.style.text.align = 'right')}><AlignRight size={14} /></button>
          </div>
        </div>
        <Toggle label="UPPERCASE" bind:checked={store.style.text.uppercase} />
        {#if s.text.uppercase}
          <Seg
            label="ß in capitals"
            bind:value={store.style.text.sharpS}
            hint="What UPPERCASE does with ß. Many fonts have no capital ẞ, so by default ß stays as it is."
            options={[{ value: 'keep', label: 'ß' }, { value: 'capital', label: 'ẞ', title: 'Capital sharp s; only looks right if the font has it' }, { value: 'ss', label: 'SS' }]}
          />
        {/if}
        <Toggle label="Hide punctuation" bind:checked={store.style.text.removePunctuation} />
      </Section>

      <Section title="Outline" bind:enabled={store.style.outline.enabled}>
        <Color label="Colour" bind:value={store.style.outline.color} />
        <Slider label="Width" bind:value={store.style.outline.width} min={0} max={24} step={0.5} />
      </Section>

      <Section title="Shadow" bind:enabled={store.style.shadow.enabled}>
        <Color label="Colour" bind:value={store.style.shadow.color} />
        <Slider label="Opacity" bind:value={store.style.shadow.opacity} min={0} max={1} step={0.01} />
        <Slider label="Blur" bind:value={store.style.shadow.blur} min={0} max={60} />
        <Slider label="Offset X" bind:value={store.style.shadow.x} min={-30} max={30} />
        <Slider label="Offset Y" bind:value={store.style.shadow.y} min={-30} max={30} />
      </Section>

      <Section title="Background box" bind:enabled={store.style.box.enabled}>
        <Seg label="Shape" bind:value={store.style.box.mode} options={[{ value: 'line', label: 'Per line' }, { value: 'caption', label: 'Whole caption' }]} />
        <Color label="Colour" bind:value={store.style.box.color} />
        <Slider label="Opacity" bind:value={store.style.box.opacity} min={0} max={1} step={0.01} />
        <Slider label="Padding X" bind:value={store.style.box.paddingX} min={0} max={80} />
        <Slider label="Padding Y" bind:value={store.style.box.paddingY} min={0} max={60} />
        <Slider label="Corner radius" bind:value={store.style.box.radius} min={0} max={60} />
      </Section>

      <Section title="Spoken word highlight">
        <Seg label="Mode" bind:value={store.style.highlight.mode} options={[{ value: 'none', label: 'None' }, { value: 'color', label: 'Colour' }, { value: 'box', label: 'Box' }, { value: 'underline', label: 'Line' }]} />
        {#if s.highlight.mode === 'color' || s.highlight.mode === 'underline'}
          <Color label="Colour" bind:value={store.style.highlight.color} />
        {/if}
        {#if s.highlight.mode === 'box'}
          <Color label="Box colour" bind:value={store.style.highlight.boxColor} />
          <Color label="Text colour" bind:value={store.style.highlight.textColor} />
          <Slider label="Box padding" bind:value={store.style.highlight.boxPadding} min={0} max={40} />
          <Slider label="Box radius" bind:value={store.style.highlight.boxRadius} min={0} max={40} />
          <Select label="Box animation" bind:value={store.style.highlight.boxAnim} options={boxAnims} />
        {/if}
        <Slider label="Scale" bind:value={store.style.highlight.scale} min={0.8} max={1.5} step={0.01} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>

      <Section title="Words">
        <Seg label="Appear" bind:value={store.style.words.reveal} options={[{ value: 'all', label: 'All at once' }, { value: 'progressive', label: 'As spoken' }]} />
        <Slider label="Upcoming opacity" bind:value={store.style.words.upcomingOpacity} min={0} max={1} step={0.01} hint="Dim words that haven't been spoken yet" />
        <div class="row" style="gap:6px">
          <input type="checkbox" id="pc" checked={!!s.words.pastColor} onchange={(e) => (store.style.words.pastColor = (e.target as HTMLInputElement).checked ? '#B8B8B8' : null)} />
          <label for="pc" class="faint small">Different colour for already-spoken words</label>
        </div>
        {#if s.words.pastColor}<Color label="Spoken colour" bind:value={store.style.words.pastColor as string} />{/if}
      </Section>

      <Section title="Animation">
        <Select label="Caption in" bind:value={store.style.animation.caption} options={[{ value: 'none', label: 'None' }, { value: 'pop', label: 'Pop' }, { value: 'fade', label: 'Fade' }, { value: 'slide', label: 'Slide up' }, { value: 'zoom', label: 'Zoom in' }]} />
        {#if s.animation.caption !== 'none'}<Slider label="Duration" bind:value={store.style.animation.captionDuration} min={0.03} max={0.6} step={0.01} unit="s" />{/if}
        <Select label="Word in" bind:value={store.style.animation.word} options={[{ value: 'none', label: 'None' }, { value: 'pop', label: 'Pop' }, { value: 'fade', label: 'Fade' }, { value: 'rise', label: 'Rise' }]} />
        {#if s.animation.word !== 'none'}<Slider label="Duration" bind:value={store.style.animation.wordDuration} min={0.03} max={0.6} step={0.01} unit="s" />{/if}
        <Slider label="Fade out" bind:value={store.style.animation.exitFrames} min={0} max={6} format={fadeLabel} hint={fadeHint} />
      </Section>

      <Section title="Position">
        <Slider label="Horizontal" bind:value={store.style.position.x} min={0.05} max={0.95} step={0.005} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Vertical" bind:value={store.style.position.y} min={0.03} max={0.97} step={0.005} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Max width" bind:value={store.style.position.maxWidth} min={0.2} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} hint="Lines wider than this are shrunk to fit" />
        <div class="faint small">Tip: drag the captions directly in the player.</div>
      </Section>
    {/if}
  </div>
</div>

<style>
  .panel { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .head { height: 40px; display: flex; align-items: center; gap: 6px; padding: 0 10px 0 14px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .scroll { flex: 1; overflow-y: auto; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 7px; }
  .prow { margin-top: 6px; }
  .small { font-size: 11px; }
  .naming { display: flex; gap: 6px; padding: 10px 12px; background: var(--accent-soft); border-bottom: 1px solid var(--line); }
  .adv-hint { padding: 14px; }
  .link { background: none; border: none; color: var(--accent-2); padding: 0; text-decoration: underline; }
  .seg-align { display: grid; grid-template-columns: 96px 1fr; align-items: center; gap: 8px; min-height: 30px; }
  .lbl { color: var(--text-2); font-size: 12px; }
</style>
