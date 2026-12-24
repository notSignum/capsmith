<script lang="ts">
  import { untrack } from 'svelte';
  import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
  import { revealItemInDir, openPath } from '@tauri-apps/plugin-opener';
  import { store } from '$lib/store.svelte';
  import type { Doc } from '$lib/doc.svelte';
  import { api, errMsg } from '$lib/api';
  import { planBulk, type BulkItem, type ExportKind } from '$lib/bulk';
  import { runVideoExport, type ExportHandle, type VideoExportOptions } from '$lib/exporter';
  import { toAss, toJson, toSrt, toTxt, toVtt, toWordSrt } from '$lib/subtitles';
  import Modal from './Modal.svelte';
  import Seg from './ui/Seg.svelte';
  import { Film, Layers, SquareDashed, FileText, CircleCheck, CircleAlert, CircleMinus, Circle, LoaderCircle, FolderOpen, Play, TriangleAlert } from '@lucide/svelte';

  const doc = store.doc;
  const media = doc.project!.media!;
  let scope = $state<'one' | 'all'>('one');
  const bulk = $derived(scope === 'all');
  const hasVideo = $derived(bulk ? store.docs.some((d) => d.project?.media?.has_video) : media.has_video);
  let tab = $state<ExportKind>(media.has_video ? 'burn' : 'file');

  // video
  let codec = $state('match');
  let encoder = $state<'cpu' | 'nvenc'>(store.settings.encoder === 'nvenc' && store.ffmpeg?.has_nvenc ? 'nvenc' : 'cpu');
  let quality = $state('visually_lossless');
  let crf = $state(16);
  // overlay-only
  let alphaFormat = $state('prores4444');
  let includeAudio = $state(false);
  let matteColor = $state('#00FF00');
  // files
  let fileFormat = $state<'srt' | 'vtt' | 'ass' | 'wordsrt' | 'json' | 'txt'>('srt');
  let styled = $state(true);

  let running = $state<ExportHandle | null>(null);
  /** true from the click until everything is finished (covers the gaps between bulk items) */
  let busy = $state(false);
  let stage = $state('');
  let progress = $state(0);
  let result = $state<string | null>(null);
  let error = $state<string | null>(null);
  let startedAt = 0;
  let elapsed = $state(0);

  const stripExt = (p: string) => p.replace(/\.[^.\\/]+$/, '');
  const extOf = (p: string) => (p.split('.').pop() ?? 'mp4').toLowerCase();
  const fmtBitrate = (b: number | null) => (b ? (b >= 1e6 ? `${(b / 1e6).toFixed(1)} Mb/s` : `${Math.round(b / 1e3)} kb/s`) : 'unknown');
  const codecName = (c: string | null) => ({ h264: 'H.264', hevc: 'HEVC (H.265)', prores: 'ProRes', vp9: 'VP9', av1: 'AV1' } as Record<string, string>)[c ?? ''] ?? (c ?? '?').toUpperCase();
  const matchTarget = $derived(['h264', 'hevc', 'prores', 'vp9', 'av1'].includes(media.video_codec ?? '') ? codecName(media.video_codec) : 'H.264');

  function outExt(d: Doc): string {
    const p = d.project!;
    const srcExt = extOf(p.mediaPath);
    if (tab === 'file') return fileFormat === 'wordsrt' ? 'srt' : fileFormat;
    if (tab === 'burn') {
      const c = codec === 'match' ? p.media?.video_codec : codec;
      if (c === 'prores') return 'mov';
      if (c === 'vp9' && codec === 'match') return srcExt === 'webm' ? 'webm' : 'mkv';
      return ['mp4', 'mov', 'mkv', 'm4v'].includes(srcExt) ? srcExt : 'mp4';
    }
    if (tab === 'alpha') return alphaFormat === 'vp9' ? 'webm' : 'mov';
    return 'mp4';
  }

  /** Renders one project into `output` with the settings chosen above. */
  async function exportVideo(d: Doc, output: string, onProgress: (stage: string, p: number) => void): Promise<string> {
    // the source may have been re-rendered since it was opened
    await store.refreshMedia(d);
    await store.loadFont(d.style);
    const p = d.project!;
    const m = p.media!;
    const mode = tab as VideoExportOptions['mode'];
    let frameTimes = d.frameTimes;
    if (mode === 'burn' && !frameTimes) frameTimes = await api.frameTimes(p.mediaPath, m.start_time).catch(() => null);
    if (cancelled) throw new Error('cancelled');
    running = runVideoExport(
      d.captions,
      $state.snapshot(d.style),
      d.styleKey,
      {
        mode,
        output,
        source: p.mediaPath,
        codec: mode === 'alpha' ? alphaFormat : codec,
        encoder,
        quality,
        crf: quality === 'crf' ? crf : null,
        includeAudio,
        matteColor,
        width: d.frameW,
        height: d.frameH,
        fpsNum: m.fps_num > 0 ? m.fps_num : 30,
        fpsDen: m.fps_den > 0 ? m.fps_den : 1,
        duration: m.duration,
        frameTimes,
        maxThreads: store.settings.maxThreads,
        lowPriority: store.settings.lowPriority,
      },
      onProgress,
    );
    try {
      return await running.done;
    } finally {
      running = null;
    }
  }

  function fileContents(d: Doc): string {
    const st = d.style;
    if (fileFormat === 'srt') return toSrt(d.captions, st, { styled });
    if (fileFormat === 'vtt') return toVtt(d.captions, st, { styled });
    if (fileFormat === 'wordsrt') return toWordSrt(d.words, st, { styled });
    if (fileFormat === 'ass') return toAss(d.captions, st, d.frameW, d.frameH);
    if (fileFormat === 'json') return toJson(d.words, d.captions, st);
    return toTxt(d.words, d.captions);
  }

  let cancelled = false;
  function cancel() {
    cancelled = true;
    running?.cancel();
  }

  /** Locks the dialog from the click on, so a double-click can't start two exports. */
  async function once(fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    stage = 'Preparing';
    progress = 0;
    try {
      await fn();
    } catch (e) {
      error = errMsg(e);
    } finally {
      busy = false;
    }
  }

  /** Common start/finish for single and bulk exports. */
  async function session(fn: () => Promise<void>) {
    store.settings.encoder = encoder;
    store.saveSettings();
    error = null;
    result = null;
    cancelled = false;
    progress = 0;
    stage = 'Preparing';
    startedAt = performance.now();
    elapsed = 0;
    const timer = setInterval(() => (elapsed = (performance.now() - startedAt) / 1000), 250);
    try {
      await fn();
    } catch (e) {
      const m = errMsg(e);
      error = m === 'cancelled' ? null : m;
    } finally {
      clearInterval(timer);
    }
  }

  async function startVideo() {
    if (!(await store.ensureFfmpeg())) return;
    const src = doc.project!.mediaPath;
    const ext = outExt(doc);
    const suffix = tab === 'burn' ? '_captioned' : tab === 'alpha' ? '_subtitles_alpha' : '_subtitles_matte';
    const output = await saveDialog({ defaultPath: `${stripExt(src)}${suffix}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!output) return;
    if (output.toLowerCase() === src.toLowerCase()) {
      error = 'Choose a different file name; the source video cannot be overwritten.';
      return;
    }
    await session(async () => {
      result = await exportVideo(doc, output, (s, p) => {
        stage = s;
        progress = p;
      });
      store.toast('success', 'Export finished');
    });
  }

  async function saveFile() {
    const ext = outExt(doc);
    const f = await saveDialog({ defaultPath: `${stripExt(doc.project!.mediaPath)}${fileFormat === 'wordsrt' ? '.words' : ''}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!f) return;
    try {
      await api.writeText(f, fileContents(doc));
      result = f;
      store.toast('success', `Saved ${f.split(/[\\/]/).pop()}`);
    } catch (e) {
      error = errMsg(e);
    }
  }

  // ---------------------------------------------------------------- bulk
  type Status = { state: 'waiting' | 'running' | 'done' | 'failed'; message?: string };
  const plan = $derived(bulk ? planBulk(store.docs, tab, store.settings.bulkSuffix, store.settings.bulkFolder, outExt) : { items: [], problem: null });
  const todo = $derived(plan.items.filter((i) => !i.skip));
  const stillTranscribing = $derived(store.docs.filter((d) => d.tasks.transcribe).length);
  /** per tab id; empty until a bulk export has been started */
  let status = $state<Record<string, Status>>({});
  /** files that would be overwritten: set after the first click, confirmed by the second */
  let existing = $state<string[]>([]);
  // any change to what would be written needs a fresh look at existing files
  const planKey = $derived(todo.map((i) => i.output).join('|'));
  $effect(() => {
    void planKey;
    existing = [];
    untrack(() => {
      if (!busy) status = {};
    });
  });

  async function pickFolder() {
    const f = await openDialog({ directory: true, title: 'Export all videos to…', defaultPath: store.settings.bulkFolder ?? undefined });
    if (typeof f === 'string') store.settings.bulkFolder = f;
  }

  async function startBulk() {
    if (!(await store.ensureFfmpeg())) return;
    const jobs: BulkItem[] = todo.map((i) => ({ ...i }));
    if (!existing.length) {
      const found: string[] = [];
      for (const j of jobs) if (await api.fileExists(j.output)) found.push(j.output);
      if (found.length) {
        existing = found;
        return;
      }
    }
    existing = [];
    const noun = tab === 'file' ? 'file' : 'video';
    await session(async () => {
      status = Object.fromEntries(jobs.map((j) => [j.doc.id, { state: 'waiting' } as Status]));
      let ok = 0;
      for (const [n, j] of jobs.entries()) {
        if (cancelled) break;
        status[j.doc.id] = { state: 'running' };
        const report = (s: string, p: number) => {
          stage = `${n + 1} of ${jobs.length}: ${s}`;
          // rendering the overlay is quick compared to encoding
          const part = s.startsWith('Encoding') ? 0.1 + 0.9 * p : s.startsWith('Rendering') ? 0.1 * p : 0;
          progress = (n + part) / jobs.length;
        };
        report(noun === 'file' ? 'Writing' : 'Preparing', 0);
        try {
          if (tab === 'file') await api.writeText(j.output, fileContents(j.doc));
          else await exportVideo(j.doc, j.output, report);
          status[j.doc.id] = { state: 'done' };
          result = j.output;
          ok++;
        } catch (e) {
          // one broken video must not stop the others
          const m = errMsg(e);
          status[j.doc.id] = m === 'cancelled' || cancelled ? { state: 'waiting' } : { state: 'failed', message: m };
        }
      }
      progress = 1;
      const failed = Object.values(status).filter((x) => x.state === 'failed').length;
      if (cancelled) store.toast('info', `Export cancelled. ${ok} of ${jobs.length} ${noun}s were finished.`);
      else if (failed) store.toast('error', `${ok} of ${jobs.length} ${noun}s exported, ${failed} failed.`);
      else store.toast('success', `Exported ${ok} ${noun}${ok === 1 ? '' : 's'}`);
    });
  }

  const eta = $derived(progress > 0.02 && (bulk || stage.startsWith('Encoding')) ? `${Math.max(0, Math.round((elapsed / progress) * (1 - progress)))}s left` : '');
</script>

<Modal title="Export" width={640} onclose={() => { if (!busy) store.dialog = null; }}>
  {#if store.docs.length > 1}
    <fieldset class="scope" disabled={busy}>
      <Seg bind:value={scope} options={[{ value: 'one', label: `This video (${doc.project!.name})` }, { value: 'all', label: `All ${store.docs.length} open tabs` }]} />
    </fieldset>
  {/if}
  <div class="tabs">
    <button class:on={tab === 'burn'} disabled={!hasVideo || busy} onclick={() => (tab = 'burn')}><Film size={15} /> Video + subtitles</button>
    <button class:on={tab === 'alpha'} disabled={busy} onclick={() => (tab = 'alpha')}><Layers size={15} /> Transparent</button>
    <button class:on={tab === 'matte'} disabled={busy} onclick={() => (tab = 'matte')}><SquareDashed size={15} /> Green screen</button>
    <button class:on={tab === 'file'} disabled={busy} onclick={() => (tab = 'file')}><FileText size={15} /> Subtitle file</button>
  </div>

  {#if tab === 'burn'}
    {#if !bulk}<div class="src">
      <div><span class="faint">Source</span> {media.width}×{media.height} · {media.fps.toFixed(media.fps % 1 ? 3 : 0)} fps · {codecName(media.video_codec)} · {media.pix_fmt} · {fmtBitrate(media.video_bitrate)}</div>
      {#if media.audio_codec}<div class="faint">Audio ({media.audio_codec}) is copied untouched.</div>{/if}
    </div>{/if}
    {#if bulk ? todo.some((i) => i.doc.project?.media?.is_hdr) : media.is_hdr}
      <div class="warn"><TriangleAlert size={14} /> {bulk ? 'At least one of these is' : 'This is'} an HDR video. Colour metadata is preserved, but subtitle colours are rendered in SDR and may look brighter/dimmer.</div>
    {/if}
    <div class="grid">
      <span>Codec</span>
      <select class="input" bind:value={codec}>
        <option value="match">Match source{bulk ? ' (each video keeps its own codec)' : ` (${matchTarget})`}</option>
        <option value="h264">H.264</option>
        <option value="hevc">HEVC (H.265)</option>
        <option value="prores">ProRes (.mov)</option>
      </select>
      <span>Encoder</span>
      <select class="input" bind:value={encoder}>
        <option value="cpu">CPU (best quality per bit)</option>
        <option value="nvenc" disabled={!store.ffmpeg?.has_nvenc}>NVIDIA GPU (much faster){store.ffmpeg?.has_nvenc ? '' : ' (not available)'}</option>
      </select>
      <span>Quality</span>
      <select class="input" bind:value={quality}>
        <option value="visually_lossless">Visually lossless (recommended)</option>
        <option value="match_bitrate">Match source bitrate{bulk ? '' : ` (${fmtBitrate(media.video_bitrate)})`}</option>
        <option value="lossless">Mathematically lossless (huge files)</option>
        <option value="crf">Custom quality (CRF/CQ)</option>
      </select>
      {#if quality === 'crf'}
        <span>CRF</span>
        <div class="row"><input type="range" min="0" max="35" bind:value={crf} style="flex:1;accent-color:var(--accent)" /><span class="kbd">{crf}</span><span class="faint small">lower = better</span></div>
      {/if}
    </div>
    <p class="faint small">
      Resolution, frame rate, frame timing, pixel format and colour tags are kept identical to the source. Only the pixels under the subtitles change; the rest is re-encoded at {quality === 'lossless' ? 'lossless' : 'visually transparent'} quality.
    </p>
  {:else if tab === 'alpha'}
    <p class="muted">Only the subtitles on a transparent background, at {bulk ? "each video's own size" : `${store.frameW}×${store.frameH}`}, ready to drop on top of your edit.</p>
    <div class="grid">
      <span>Format</span>
      <select class="input" bind:value={alphaFormat}>
        <option value="prores4444">ProRes 4444 with alpha (.mov), best for NLEs</option>
        <option value="png">PNG in QuickTime (.mov), lossless</option>
        <option value="vp9">WebM VP9 with alpha (.webm), small</option>
      </select>
      <span>Audio</span>
      <label class="row"><input type="checkbox" bind:checked={includeAudio} /> Include the original audio</label>
    </div>
  {:else if tab === 'matte'}
    <p class="muted">The subtitles on a solid colour background (H.264 .mp4), for keying.</p>
    <div class="grid">
      <span>Background</span>
      <div class="row">
        {#each ['#00FF00', '#0000FF', '#FF00FF', '#000000'] as c}
          <button class="sw" class:on={matteColor === c} style:background={c} title={c} onclick={() => (matteColor = c)}></button>
        {/each}
        <input type="color" bind:value={matteColor} />
      </div>
      <span>Audio</span>
      <label class="row"><input type="checkbox" bind:checked={includeAudio} /> Include the original audio</label>
    </div>
  {:else}
    <div class="formats">
      {#each [
        ['srt', 'SRT', 'Standard captions; works everywhere (Premiere, DaVinci, YouTube…)'],
        ['wordsrt', 'SRT, one word per cue', 'For word-by-word caption plugins/templates in DaVinci, Premiere, After Effects'],
        ['vtt', 'WebVTT', 'For the web and YouTube'],
        ['ass', 'ASS (styled)', 'Keeps font, colours, outline and word highlights; plays in VLC/mpv/Aegisub'],
        ['json', 'JSON (word timings)', 'Every word with start/end times, for scripts and other tools'],
        ['txt', 'Plain text', 'Just the transcript, with paragraphs'],
      ] as [id, name, desc]}
        <label class="fmt" class:on={fileFormat === id}>
          <input type="radio" name="fmt" value={id} bind:group={fileFormat} />
          <div><b>{name}</b><div class="faint small">{desc}</div></div>
        </label>
      {/each}
    </div>
    {#if ['srt', 'wordsrt', 'vtt'].includes(fileFormat)}
      <label class="row chk"><input type="checkbox" bind:checked={styled} /> Apply caption text settings (uppercase, hidden punctuation)</label>
    {/if}
  {/if}

  {#if bulk}
    <div class="grid bulk">
      <span>File names</span>
      <div class="row"><span class="faint">original name +</span><input class="input grow" bind:value={store.settings.bulkSuffix} disabled={busy} placeholder="suffix, e.g. _captioned" spellcheck="false" /></div>
      <span>Save to</span>
      <div class="row">
        <select class="input grow" disabled={busy} value={store.settings.bulkFolder ? 'folder' : 'next'} onchange={async (e) => {
          const el = e.currentTarget;
          if (el.value === 'next') store.settings.bulkFolder = null;
          else await pickFolder();
          el.value = store.settings.bulkFolder ? 'folder' : 'next';
        }}>
          <option value="next">Next to each original video</option>
          <option value="folder">{store.settings.bulkFolder ?? 'One folder for all…'}</option>
        </select>
        {#if store.settings.bulkFolder}<button class="btn sm" disabled={busy} onclick={pickFolder}><FolderOpen size={13} /> Change…</button>{/if}
      </div>
    </div>
    <div class="list">
      {#each plan.items as i (i.doc.id)}
        {@const st = status[i.doc.id]}
        <div class="it" class:off={i.skip} title={i.skip ? '' : i.output}>
          {#if i.skip}<CircleMinus size={14} />
          {:else if st?.state === 'done'}<span class="ok"><CircleCheck size={14} /></span>
          {:else if st?.state === 'failed'}<span class="bad"><CircleAlert size={14} /></span>
          {:else if st?.state === 'running'}<span class="turn"><LoaderCircle size={14} /></span>
          {:else}<Circle size={14} />{/if}
          <span class="nm">{i.skip ? i.name : i.output.split('\\').pop()}</span>
          {#if i.skip}<span class="faint small">skipped: {i.skip}</span>
          {:else if existing.includes(i.output)}<span class="exists small">already exists</span>
          {:else if st?.message}<span class="bad small msg" title={st.message}>{st.message}</span>{/if}
        </div>
      {/each}
    </div>
    {#if stillTranscribing}<div class="warn"><TriangleAlert size={14} /> {stillTranscribing === 1 ? 'One tab is' : `${stillTranscribing} tabs are`} still being transcribed.</div>
    {:else if plan.problem}<div class="warn"><TriangleAlert size={14} /> {plan.problem}</div>
    {:else if existing.length}<div class="warn"><TriangleAlert size={14} /> {existing.length === 1 ? 'One file already exists and will be replaced.' : `${existing.length} files already exist and will be replaced.`}</div>{/if}
  {/if}

  {#if busy}
    <div class="run">
      <div class="row"><b>{stage}</b><div class="grow"></div><span class="faint">{Math.round(progress * 100)}% {eta ? '· ' + eta : ''}</span></div>
      <div class="progress"><div style:width="{progress * 100}%"></div></div>
    </div>
  {/if}
  {#if error}<div class="err">{error}</div>{/if}
  {#if result && !busy}
    <div class="done">
      <CircleCheck size={16} />
      <span class="grow path">{bulk ? `${Object.values(status).filter((x) => x.state === 'done').length} exported` : result}</span>
      <button class="btn sm" onclick={() => revealItemInDir(result!)}><FolderOpen size={13} /> Show</button>
      {#if tab !== 'file' && !bulk}<button class="btn sm" onclick={() => openPath(result!)}><Play size={13} /> Open</button>{/if}
    </div>
  {/if}

  {#snippet footer()}
    {#if busy}
      <button class="btn" onclick={cancel}>Cancel export</button>
    {:else}
      <button class="btn ghost" onclick={() => (store.dialog = null)}>Close</button>
      {#if bulk}
        <button class="btn primary" onclick={() => once(startBulk)} disabled={!!plan.problem || stillTranscribing > 0}>
          {existing.length ? 'Replace and export' : 'Export'} {todo.length} {tab === 'file' ? 'file' : 'video'}{todo.length === 1 ? '' : 's'}
        </button>
      {:else if tab === 'file'}
        <button class="btn primary" onclick={() => once(saveFile)} disabled={!store.words.length}>Save file…</button>
      {:else}
        <button class="btn primary" onclick={() => once(startVideo)} disabled={!store.words.length}>Export video…</button>
      {/if}
    {/if}
  {/snippet}
</Modal>

<style>
  .scope { border: none; padding: 0; margin: 0 0 12px; min-width: 0; }
  .scope:disabled { opacity: 0.5; pointer-events: none; }
  .bulk { margin: 14px 0 10px; padding-top: 14px; border-top: 1px solid var(--line); }
  .list { display: flex; flex-direction: column; max-height: 190px; overflow-y: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--bg-2); margin-bottom: 12px; }
  .it { display: flex; align-items: center; gap: 8px; padding: 6px 10px; font-size: 12px; color: var(--text-3); }
  .it + .it { border-top: 1px solid var(--line); }
  .it :global(svg) { flex-shrink: 0; }
  .it .nm { flex: 1; min-width: 0; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .it.off .nm { color: var(--text-3); }
  .ok, .bad, .turn { display: inline-flex; }
  .ok { color: var(--ok); }
  .bad { color: var(--danger); }
  .msg { max-width: 55%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: inline-block; }
  .exists { color: var(--warn); }
  .turn { color: var(--accent-2); animation: turn 1s linear infinite; }
  @keyframes turn { to { transform: rotate(360deg); } }
  .tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 14px; }
  .tabs button { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 6px; border-radius: 10px; background: var(--bg-2); border: 1px solid var(--line); color: var(--text-2); font-size: 12px; }
  .tabs button.on { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
  .tabs button:disabled { opacity: 0.4; cursor: default; }
  .src { padding: 10px 12px; background: var(--bg-2); border-radius: 8px; font-size: 12px; margin-bottom: 12px; display: flex; flex-direction: column; gap: 3px; }
  .grid { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 10px; align-items: center; }
  .grid > span { color: var(--text-2); }
  .small { font-size: 11px; }
  .warn { display: flex; gap: 8px; align-items: center; color: var(--warn); background: rgba(255, 184, 77, 0.1); padding: 8px 10px; border-radius: 8px; margin-bottom: 12px; font-size: 12px; }
  .sw { width: 26px; height: 26px; border-radius: 6px; border: 1px solid var(--line-2); }
  .sw.on { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .formats { display: flex; flex-direction: column; gap: 6px; }
  .fmt { display: flex; gap: 10px; align-items: flex-start; padding: 9px 12px; border-radius: 9px; border: 1px solid var(--line); background: var(--bg-2); cursor: pointer; }
  .fmt.on { border-color: var(--accent); background: var(--accent-soft); }
  .fmt input { margin-top: 3px; accent-color: var(--accent); }
  .chk { margin-top: 10px; cursor: pointer; }
  .run { margin-top: 16px; display: flex; flex-direction: column; gap: 8px; }
  .err { margin-top: 14px; padding: 10px 12px; border-radius: 8px; background: var(--danger-soft); color: #ffb3bb; white-space: pre-wrap; font-family: var(--mono); font-size: 11px; max-height: 180px; overflow: auto; user-select: text; }
  .done { margin-top: 14px; display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 8px; background: rgba(61, 220, 151, 0.1); color: var(--ok); }
  .path { color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
</style>
