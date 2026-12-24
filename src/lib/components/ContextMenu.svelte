<script lang="ts">
  import { store } from '$lib/store.svelte';
  import { menu, closeMenu } from './menu.svelte';
  import {
    Pencil, Plus, Combine, SplitSquareHorizontal, CornerDownLeft, ArrowUpToLine, EyeOff, Eye, Play, Trash2, Minimize2, Check, Scissors, Pilcrow,
  } from '@lucide/svelte';
  import { stripPunct } from '$lib/segment';

  let el: HTMLDivElement | undefined = $state();
  let pos = $state({ x: 0, y: 0 });
  let splitMode = $state(false);
  let splitAt = $state(1);

  const word = $derived(menu.wordId ? store.words.find((w) => w.id === menu.wordId) : undefined);
  const index = $derived(word ? store.idx(word.id) : -1);
  const firstOfCap = $derived(index === 0 || !!word?.cueBreak);
  const isIssue = $derived(!!word && store.issues.some((i) => i.wordId === word.id));
  const chars = $derived(word ? [...word.text] : []);
  const hasPunct = $derived(!!word && stripPunct(word.text) !== word.text);

  $effect(() => {
    if (menu.open) {
      splitMode = false;
      splitAt = Math.max(1, Math.floor(chars.length / 2));
      pos = { x: menu.x, y: menu.y };
      requestAnimationFrame(() => {
        if (!el) return;
        const r = el.getBoundingClientRect();
        pos = {
          x: Math.min(menu.x, window.innerWidth - r.width - 8),
          y: Math.min(menu.y, window.innerHeight - r.height - 8),
        };
      });
    }
  });

  function run(fn: () => void) {
    fn();
    closeMenu();
  }

  const swatches = $derived([null, store.style.highlight.color, '#FF4D5E', '#4DFFB4', '#4DB8FF', '#FFE14D', '#FF9F43', '#C77DFF']);
</script>

{#if menu.open && word}
  <div class="backdrop" role="presentation" onpointerdown={closeMenu} oncontextmenu={(e) => { e.preventDefault(); closeMenu(); }}></div>
  <div class="menu" bind:this={el} style:left="{pos.x}px" style:top="{pos.y}px" role="menu">
    <div class="title">“{word.text}” <span class="faint">{word.start.toFixed(2)}s</span></div>
    {#if splitMode}
      <div class="split">
        <div class="faint small">Choose where to split (a hyphen is added):</div>
        <div class="preview">
          <span>{chars.slice(0, splitAt).join('')}-</span><span class="faint">|</span><span>{chars.slice(splitAt).join('')}</span>
        </div>
        <input type="range" min="1" max={Math.max(1, chars.length - 1)} bind:value={splitAt} />
        <div class="row">
          <button class="btn sm" onclick={() => run(() => store.hyphenateWord(word.id, splitAt, 'line'))}>Onto next line</button>
          <button class="btn sm primary" onclick={() => run(() => store.hyphenateWord(word.id, splitAt, 'caption'))}>Into next caption</button>
        </div>
      </div>
    {:else}
      {#if isIssue}
        <div class="group warn">
          <div class="small">Longer than the line limit</div>
          <button class="item" onclick={() => run(() => store.resolveLongWord(word.id, 'shrink'))}><Minimize2 size={14} /> Shrink this word to fit</button>
          <button class="item" onclick={() => (splitMode = true)}><Scissors size={14} /> Split with hyphen…</button>
          <button class="item" onclick={() => run(() => store.resolveLongWord(word.id, 'allow'))}><Check size={14} /> Allow (ignore)</button>
        </div>
      {/if}
      <button class="item" onclick={() => run(() => { store.selected = word.id; store.editing = word.id; })}><Pencil size={14} /> Edit text <span class="kbd">F2</span></button>
      <button class="item" onclick={() => run(() => store.insertWordAfter(word.id))}><Plus size={14} /> Insert word after</button>
      <button class="item" disabled={index >= store.words.length - 1} onclick={() => run(() => store.mergeWithNext(word.id))}><Combine size={14} /> Merge with next word</button>
      {#if !isIssue && chars.length > 3}
        <button class="item" onclick={() => (splitMode = true)}><Scissors size={14} /> Split word with hyphen…</button>
      {/if}
      <div class="sep"></div>
      <button class="item" disabled={firstOfCap} onclick={() => run(() => store.splitCaptionAt(word.id))}><SplitSquareHorizontal size={14} /> New caption from here <span class="kbd">Enter</span></button>
      <button class="item" disabled={firstOfCap} onclick={() => run(() => store.toggleLineBreak(word.id))}><CornerDownLeft size={14} /> {word.forceLine ? 'Remove line break' : 'Line break before'} <span class="kbd">⇧Enter</span></button>
      <button class="item" disabled={!firstOfCap || index === 0} onclick={() => run(() => store.mergeCaptionUp(word.id))}><ArrowUpToLine size={14} /> Merge with previous caption</button>
      <div class="sep"></div>
      <div class="swatches">
        <span class="small faint">Colour</span>
        {#each swatches as c}
          <button
            class="sw"
            class:on={(word.color ?? null) === c}
            style:background={c ?? 'transparent'}
            title={c ? c : 'Default colour'}
            onclick={() => run(() => store.setWordColor(word.id, c))}
          >{#if !c}<span class="none">⦸</span>{/if}</button>
        {/each}
        <input type="color" class="custom" title="Custom colour" value={word.color ?? '#ffffff'} onchange={(e) => run(() => store.setWordColor(word.id, (e.target as HTMLInputElement).value))} />
      </div>
      <div class="swatches">
        <span class="small faint">Size</span>
        {#each [1.25, 1.1, 1, 0.9, 0.8, 0.7] as s}
          <button class="szb" class:on={(word.scale ?? 1) === s} onclick={() => run(() => store.setWordProps(word.id, { scale: s === 1 ? null : s }, 'Word size'))}>{Math.round(s * 100)}%</button>
        {/each}
      </div>
      <div class="sep"></div>
      {#if hasPunct || word.keepPunct}
        <button
          class="item"
          title={store.style.text.removePunctuation ? 'This word ignores the "Hide punctuation" setting' : 'Only matters while "Hide punctuation" is on'}
          onclick={() => run(() => store.setWordProps(word.id, { keepPunct: word.keepPunct ? undefined : true }, word.keepPunct ? 'Hide punctuation' : 'Keep punctuation'))}
        >
          <Pilcrow size={14} />
          {word.keepPunct ? 'Hide its punctuation again' : 'Keep punctuation on this word'}
        </button>
      {/if}
      <button class="item" onclick={() => run(() => store.toggleHidden([word.id]))}>
        {#if word.hidden}<Eye size={14} /> Show in subtitles{:else}<EyeOff size={14} /> Hide from subtitles{/if} <span class="kbd">H</span>
      </button>
      <button class="item" onclick={() => run(() => { store.seek(word.start); store.video?.play(); })}><Play size={14} /> Play from here</button>
      <button class="item danger" onclick={() => run(() => store.deleteWords([word.id]))}><Trash2 size={14} /> Delete word <span class="kbd">Del</span></button>
    {/if}
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; z-index: 60; }
  .menu { position: fixed; z-index: 61; min-width: 250px; max-width: 320px; background: var(--panel-2); border: 1px solid var(--line-2); border-radius: 10px; padding: 5px; box-shadow: var(--shadow); }
  .title { padding: 6px 9px 7px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .item { display: flex; width: 100%; align-items: center; gap: 9px; padding: 6px 9px; border: none; background: none; border-radius: 6px; text-align: left; color: var(--text); }
  .item:hover:not(:disabled) { background: var(--panel-3); }
  .item:disabled { opacity: 0.35; cursor: default; }
  .item .kbd { margin-left: auto; }
  .item.danger { color: var(--danger); }
  .sep { height: 1px; background: var(--line); margin: 4px 2px; }
  .group.warn { background: var(--danger-soft); border-radius: 8px; padding: 4px; margin-bottom: 4px; }
  .group.warn .small { color: var(--danger); padding: 2px 6px 4px; }
  .small { font-size: 11px; }
  .swatches { display: flex; align-items: center; gap: 5px; padding: 5px 9px; flex-wrap: wrap; }
  .swatches .small { width: 40px; }
  .sw { width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--line-2); padding: 0; display: grid; place-items: center; }
  .sw.on { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .none { font-size: 12px; color: var(--text-3); line-height: 1; }
  .custom { width: 22px; height: 20px; border: none; padding: 0; background: none; cursor: pointer; }
  .szb { border: 1px solid var(--line-2); background: var(--panel-3); border-radius: 5px; font-size: 11px; padding: 2px 5px; }
  .szb.on { border-color: var(--accent); color: var(--accent-2); }
  .split { padding: 6px 9px; display: flex; flex-direction: column; gap: 8px; }
  .preview { font-size: 15px; font-weight: 600; word-break: break-all; }
  .split input[type='range'] { accent-color: var(--accent); }
</style>
