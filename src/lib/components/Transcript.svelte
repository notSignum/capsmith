<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { store } from '$lib/store.svelte';
  import { punctRuns } from '$lib/segment';
  import { tcShort } from '$lib/subtitles';
  import type { Word } from '$lib/types';
  import { openMenu } from './menu.svelte';
  import { AudioLines, CornerDownLeft, ArrowUpToLine, TriangleAlert, WrapText, Play, ChevronDown, Scissors } from '@lucide/svelte';

  let list: HTMLDivElement;
  let editValue = $state('');
  let issueCursor = 0;

  const groups = $derived.by(() => {
    const out: { id: string; words: Word[]; start: number; end: number; idx: number }[] = [];
    const ws = store.words;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (i === 0 || w.cueBreak) out.push({ id: w.id, words: [], start: w.start, end: w.end, idx: out.length });
      const g = out[out.length - 1];
      g.words.push(w);
      g.end = w.end;
    }
    return out;
  });
  const issueIds = $derived(new Set(store.issues.map((i) => i.wordId)));
  const issueMsg = $derived(new Map(store.issues.map((i) => [i.wordId, i.message])));
  const activeGroupId = $derived.by(() => {
    const id = store.activeWordId;
    if (!id) return null;
    const g = groups.find((g) => g.words.some((w) => w.id === id));
    return g?.id ?? null;
  });
  const removePunct = $derived(store.style.text.removePunctuation);

  onMount(() => {
    const view = store.doc.view;
    list.scrollTop = view.transcriptTop;
    const keep = () => (view.transcriptTop = list.scrollTop);
    list.addEventListener('scroll', keep, { passive: true });
    return () => list?.removeEventListener('scroll', keep);
  });

  // follow playback
  $effect(() => {
    const g = activeGroupId;
    if (!g || !store.playing || !store.settings.followPlayhead || !list) return;
    const el = list.querySelector(`[data-cap="${g}"]`) as HTMLElement | null;
    if (el) {
      const lr = list.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (er.top < lr.top + 40 || er.bottom > lr.bottom - 40) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });

  function select(w: Word, seek = true) {
    store.selected = w.id;
    if (seek) {
      store.video?.pause();
      store.seek(w.start + 0.001);
    }
  }

  async function startEdit(w: Word) {
    store.selected = w.id;
    store.editing = w.id;
    editValue = w.text;
    await tick();
    const inp = list.querySelector('input.wedit') as HTMLInputElement | null;
    inp?.focus();
    inp?.select();
  }

  $effect(() => {
    // editing requested from elsewhere (context menu / insert)
    const id = store.editing;
    if (id) {
      const w = store.words.find((x) => x.id === id);
      if (w && editValue === '' ) {
        editValue = w.text;
        tick().then(() => {
          const inp = list?.querySelector('input.wedit') as HTMLInputElement | null;
          inp?.focus();
          inp?.select();
        });
      }
    }
  });

  function commitEdit(next: 'none' | 'next' | 'prev' = 'none') {
    const id = store.editing;
    if (!id) return;
    const w = store.words.find((x) => x.id === id);
    const val = editValue;
    store.editing = null;
    editValue = '';
    if (w && val !== w.text) store.setWordText(id, val);
    if (next !== 'none') {
      const i = store.idx(id);
      const t = store.words[next === 'next' ? i + 1 : i - 1];
      if (t) startEdit(t);
    }
    list?.focus();
  }

  function cancelEdit() {
    store.editing = null;
    editValue = '';
    list?.focus();
  }

  function scrollToSelected() {
    tick().then(() => {
      const el = list?.querySelector('.word.sel') as HTMLElement | null;
      el?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onKey(e: KeyboardEvent) {
    if (store.editing) return;
    const id = store.selected;
    if (!id) return;
    const i = store.idx(id);
    if (i < 0) return;
    const ws = store.words;
    const w = ws[i];
    const isFirstOfCap = i === 0 || w.cueBreak;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowRight' && !mod) {
      e.preventDefault();
      e.stopPropagation();
      if (ws[i + 1]) select(ws[i + 1], !e.shiftKey);
      scrollToSelected();
    } else if (e.key === 'ArrowLeft' && !mod) {
      e.preventDefault();
      e.stopPropagation();
      if (ws[i - 1]) select(ws[i - 1], !e.shiftKey);
      scrollToSelected();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const gi = groups.findIndex((g) => g.words.some((x) => x.id === id));
      const g = groups[gi + (e.key === 'ArrowDown' ? 1 : -1)];
      if (g) select(g.words[0]);
      scrollToSelected();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (!isFirstOfCap) store.toggleLineBreak(id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!isFirstOfCap) store.splitCaptionAt(id);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      if (isFirstOfCap && i > 0) store.mergeCaptionUp(id);
      else if (w.forceLine || w.lineBreak) store.toggleLineBreak(id);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      const nextSel = ws[i + 1] ?? ws[i - 1];
      store.deleteWords([id]);
      store.selected = nextSel?.id ?? null;
    } else if (e.key === 'F2') {
      e.preventDefault();
      startEdit(w);
    } else if (e.key.toLowerCase() === 'h' && !mod) {
      e.preventDefault();
      store.toggleHidden([id]);
    } else if (e.key === 'Escape') {
      store.selected = null;
    } else if (e.key.length === 1 && !mod && /\S/.test(e.key) && e.key.toLowerCase() !== 'h') {
      // start typing to replace the word
      e.preventDefault();
      store.selected = w.id;
      store.editing = w.id;
      editValue = e.key;
      tick().then(() => {
        const inp = list.querySelector('input.wedit') as HTMLInputElement | null;
        inp?.focus();
        if (inp) inp.selectionStart = inp.selectionEnd = inp.value.length;
      });
    }
  }

  function nextIssue() {
    const is = store.issues;
    if (!is.length) return;
    issueCursor = issueCursor % is.length;
    const id = is[issueCursor++].wordId;
    const w = store.words.find((x) => x.id === id);
    if (w) {
      select(w);
      scrollToSelected();
    }
  }
</script>

<div class="tr">
  <div class="head">
    <span class="section-title">Transcript</span>
    {#if store.words.length}<span class="faint count">{store.words.length} words · {store.captions.length} captions</span>{/if}
    <div class="grow"></div>
    {#if store.issues.length}
      <button class="btn sm issue" title="Words longer than the line limit. Click to jump; right-click a word to resolve." onclick={nextIssue}>
        <TriangleAlert size={13} />
        {store.issues.length}
      </button>
    {/if}
    <button
      class="btn sm"
      class:active={removePunct}
      title="Hide punctuation in the subtitles (it stays in the transcript, shown in red)"
      onclick={() => (store.style.text.removePunctuation = !removePunct)}>.,?</button
    >
    <button class="btn sm ghost" title="Re-flow all captions using the current line rules (keeps your manual splits)" onclick={() => store.resegment()}>
      <WrapText size={14} />
    </button>
  </div>

  {#if store.tasks.transcribe}
    {@const t = store.tasks.transcribe}
    <div class="busy">
      <div class="row"><AudioLines size={15} /> <span>{t.message || 'Preparing…'}</span></div>
      <div class="progress" class:indeterminate={t.progress < 0}><div style:width="{Math.max(0, t.progress) * 100}%"></div></div>
      <button class="btn sm" onclick={() => t.cancel?.()}>Cancel</button>
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="list" bind:this={list} tabindex="0" onkeydown={onKey} role="listbox" aria-label="Transcript">
    {#if !store.words.length && !store.tasks.transcribe}
      <div class="empty">
        <AudioLines size={28} strokeWidth={1.4} />
        <p>No transcript yet.</p>
        <button class="btn primary" onclick={() => (store.dialog = 'transcribe')}>Transcribe</button>
      </div>
    {/if}
    {#each groups as g (g.id)}
      <div class="cap" class:active={g.id === activeGroupId} data-cap={g.id}>
        {#if g.idx > 0}
          <button class="join" title="Merge with the caption above" aria-label="Merge with the caption above" onclick={() => store.mergeCaptionUp(g.id)}>
            <span class="join-pill"><ArrowUpToLine size={11} /> Merge</span>
          </button>
        {/if}
        <div class="cap-head">
          <button class="time" onclick={() => select(g.words[0])} title="Jump to caption">{tcShort(g.start)}</button>
          <span class="faint dur">{(g.end - g.start).toFixed(1)}s</span>
          <div class="grow"></div>
          <div class="cap-actions">
            <button
              class="btn ghost sm icon"
              title="Play this caption"
              onclick={() => {
                store.seek(g.start);
                store.video?.play();
              }}><Play size={12} /></button
            >
            {#if g.idx > 0}
              <button class="btn ghost sm icon" title="Merge with previous caption (Backspace on first word)" onclick={() => store.mergeCaptionUp(g.id)}><ArrowUpToLine size={13} /></button>
            {/if}
          </div>
        </div>
        <div class="words">
          {#each g.words as w, wi (w.id)}
            {#if wi > 0}
              <button
                class="cut"
                tabindex="-1"
                title="Click: new caption here · Shift+click: line break here"
                aria-label="Split caption before “{w.text}”"
                onclick={(e) => {
                  if (e.shiftKey) store.toggleLineBreak(w.id);
                  else store.splitCaptionAt(w.id);
                  list?.focus();
                }}><span class="cut-line"></span><Scissors size={10} /></button
              >
            {/if}
            {#if wi > 0 && w.lineBreak && !w.hidden}<span class="lb" title="Line break{w.forceLine ? ' (manual)' : ''}" class:manual={w.forceLine}><CornerDownLeft size={11} /></span>{/if}
            {#if store.editing === w.id}
              <input
                class="wedit"
                bind:value={editValue}
                size={Math.max(2, editValue.length + 1)}
                onkeydown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitEdit();
                  else if (e.key === 'Escape') cancelEdit();
                  else if (e.key === 'Tab') {
                    e.preventDefault();
                    commitEdit(e.shiftKey ? 'prev' : 'next');
                  }
                }}
                onblur={() => commitEdit()}
              />
            {:else}
              <span
                class="word"
                class:sel={store.selected === w.id}
                class:playing={store.activeWordId === w.id}
                class:hidden={w.hidden}
                class:issue={issueIds.has(w.id)}
                class:lowconf={w.conf != null && w.conf < 0.45}
                class:colored={!!w.color}
                style:--wc={w.color ?? undefined}
                title={issueMsg.get(w.id) ?? `${w.start.toFixed(2)}s – ${w.end.toFixed(2)}s${w.conf != null ? ` · confidence ${(w.conf * 100).toFixed(0)}%` : ''}`}
                role="option"
                aria-selected={store.selected === w.id}
                tabindex="-1"
                onclick={() => select(w)}
                ondblclick={() => startEdit(w)}
                oncontextmenu={(e) => {
                  e.preventDefault();
                  select(w, false);
                  openMenu(e.clientX, e.clientY, w.id);
                }}
                onkeydown={() => {}}
              >
                {#if removePunct}
                  {#each punctRuns(w.text) as r}{#if r.p}<span class="punct" class:kept={w.keepPunct} title={w.keepPunct ? 'Punctuation kept on this word' : undefined}>{r.t}</span>{:else}{r.t}{/if}{/each}
                {:else}
                  {w.text}
                {/if}
              </span>
            {/if}
          {/each}
        </div>
      </div>
    {/each}
    {#if store.words.length}
      <div class="hint faint">
        Click a word to jump · double-click to edit · click between words to split (<span class="kbd">Shift</span> for a line break) · hover between captions to merge ·
        <span class="kbd">Enter</span> new caption · <span class="kbd">Shift+Enter</span> line break ·
        <span class="kbd">Backspace</span> merge · <span class="kbd">Del</span> delete · <span class="kbd">H</span> hide · right-click for more
        <ChevronDown size={11} />
      </div>
    {/if}
  </div>
</div>

<style>
  .tr { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .head { height: 40px; display: flex; align-items: center; gap: 6px; padding: 0 10px 0 14px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .count { font-size: 11px; margin-left: 4px; }
  .issue { color: var(--danger); border-color: rgba(255, 90, 106, 0.4); background: var(--danger-soft); }
  .busy { margin: 10px; padding: 10px 12px; border-radius: 10px; background: var(--accent-soft); border: 1px solid rgba(var(--accent-rgb), 0.35); display: flex; flex-direction: column; gap: 8px; }
  .busy .btn { align-self: flex-start; }
  .list { flex: 1; overflow-y: auto; padding: 8px 8px 30px; outline: none; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 50px 10px; color: var(--text-3); }
  .empty p { margin: 0 0 8px; }
  .cap { position: relative; padding: 6px 8px 8px; border-radius: 8px; border: 1px solid transparent; margin-bottom: 2px; }
  .cap:hover { background: var(--panel-2); }
  .cap.active { background: rgba(var(--accent-rgb), 0.08); border-color: rgba(var(--accent-rgb), 0.25); }
  .cap-head { display: flex; align-items: center; gap: 6px; height: 20px; }
  .time { background: none; border: none; padding: 0; font-family: var(--mono); font-size: 11px; color: var(--accent-2); }
  .time:hover { text-decoration: underline; }
  .dur { font-size: 11px; }
  .cap-actions { display: flex; gap: 2px; opacity: 0; transition: opacity 0.1s; }
  .cap:hover .cap-actions { opacity: 1; }
  .cap-actions .btn { height: 20px; width: 22px; }
  .words { display: flex; flex-wrap: wrap; align-items: center; row-gap: 3px; line-height: 1.6; font-size: 14px; user-select: none; }
  .word { padding: 2px 3px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
  .word:hover { background: var(--panel-3); }
  .word.playing { background: rgba(255, 225, 77, 0.16); color: #ffe98a; }
  .word.sel { background: var(--accent); color: #fff; }
  .word.hidden { color: var(--text-3); text-decoration: line-through; }
  .word.colored { color: var(--wc); }
  .word.sel.colored { color: #fff; box-shadow: inset 0 -3px 0 var(--wc); }
  .word.issue { text-decoration: underline wavy var(--danger); text-underline-offset: 4px; background: var(--danger-soft); }
  .word.lowconf { text-decoration: underline dotted var(--warn); text-underline-offset: 4px; }
  .punct { color: var(--danger); font-weight: 700; }
  .punct.kept { color: #4ade80; }
  .word.sel .punct { color: #ffd0d5; }
  .lb { display: inline-flex; color: var(--text-3); margin: 0 2px 0 0; }
  .lb.manual { color: var(--accent-2); }

  /* split handle between two words: a thin gap that turns into a cut line on hover */
  .cut {
    position: relative; width: 7px; align-self: stretch; min-height: 22px; padding: 0; margin: 0;
    background: none; border: none; cursor: col-resize; color: transparent; flex-shrink: 0;
  }
  .cut :global(svg) { position: absolute; left: 50%; top: -9px; transform: translateX(-50%); pointer-events: none; }
  .cut-line { position: absolute; left: 50%; top: 2px; bottom: 2px; width: 2px; margin-left: -1px; border-radius: 1px; background: transparent; }
  .cut:hover { color: var(--accent-2); z-index: 1; }
  .cut:hover .cut-line { background: var(--accent); box-shadow: 0 0 6px rgba(var(--accent-rgb), 0.6); }

  /* merge bar on the boundary between two captions */
  .join {
    position: absolute; left: 8px; right: 8px; top: -6px; height: 10px; padding: 0; z-index: 2;
    background: none; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center;
  }
  .join::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 2px dashed transparent; }
  .join-pill {
    position: relative; display: inline-flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 600; line-height: 1;
    padding: 2px 7px; border-radius: 9px; background: var(--accent); color: #fff; opacity: 0; transition: opacity 0.08s;
  }
  .join:hover::before { border-top-color: var(--accent); }
  .join:hover .join-pill { opacity: 1; }
  .wedit { font: inherit; font-size: 14px; background: var(--bg); border: 1px solid var(--accent); border-radius: 4px; color: var(--text); padding: 1px 4px; outline: none; user-select: text; }
  .hint { font-size: 11px; line-height: 1.8; padding: 14px 8px; }
</style>
