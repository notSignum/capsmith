<script lang="ts">
  import { isAutosave, store } from '$lib/store.svelte';
  import type { RecentProject } from '$lib/types';
  import { FileVideo, FolderOpen, FileText, History, CircleCheck, CircleAlert, Cpu, ListX, X } from '@lucide/svelte';
  import Logo from './Logo.svelte';

  const ago = (t: number) => {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString();
  };
  const file = (p: string) => p.split(/[\\/]/).pop() ?? p;
  const folder = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
  const title = (r: RecentProject) => (isAutosave(r) ? r.name : file(r.path).replace(/\.capsmith$/i, ''));
  const hasModel = $derived(store.models.some((m) => m.installed));
</script>

<div class="home">
  <div class="hero">
    <Logo size={56} />
    <h1>Capsmith</h1>
    <p class="muted">Local, word-accurate transcription and subtitles. Nothing leaves your machine.</p>
  </div>

  <button class="dropzone" onclick={() => store.pickMedia()}>
    <FileVideo size={34} strokeWidth={1.5} />
    <div class="dz-title">Drop one or more videos or audio files here</div>
    <div class="faint">or click to browse · each opens in its own tab · MP4, MOV, MKV, WebM, MP3, WAV, M4A…</div>
  </button>

  <div class="setup">
    <div class="check" class:ok={store.ffmpeg?.found}>
      {#if store.ffmpeg?.found}<CircleCheck size={16} />{:else}<CircleAlert size={16} />{/if}
      <span>FFmpeg {store.ffmpeg?.found ? `ready (${store.ffmpeg.source === 'bundled' ? 'installed by Capsmith' : 'found on your system'})` : 'not installed'}</span>
      {#if !store.ffmpeg?.found}
        <button
          class="btn sm"
          onclick={() => {
            store.settingsTab = 'ffmpeg';
            store.dialog = 'settings';
          }}>Install</button
        >
      {/if}
    </div>
    <div class="check" class:ok={hasModel}>
      {#if hasModel}<CircleCheck size={16} />{:else}<Cpu size={16} />{/if}
      <span>
        {#if hasModel}
          Speech model ready: {store.models.filter((m) => m.installed).map((m) => m.name).join(', ')}
        {:else}
          No speech model downloaded yet
        {/if}
      </span>
      <button
        class="btn sm"
        onclick={() => {
          store.settingsTab = 'models';
          store.dialog = 'settings';
        }}>{hasModel ? 'Manage' : 'Get a model'}</button
      >
    </div>
  </div>

  {#if store.recent.length}
    <div class="recent">
      <div class="row head">
        <span class="section-title">Recent</span>
        <div class="grow"></div>
        <button class="btn ghost sm" onclick={() => store.pickMedia()}><FolderOpen size={14} /> Open project…</button>
        <button class="btn ghost sm" title="Empty this list. Project files and autosaves are not deleted." onclick={() => store.clearRecent()}><ListX size={14} /> Clear list</button>
      </div>
      {#each store.recent as r (r.path)}
        {@const auto = isAutosave(r)}
        <div class="item">
          <button class="go" title={auto ? `Autosave, never saved as a project file\nVideo: ${r.mediaPath}` : `${r.path}\nVideo: ${r.mediaPath}`} onclick={() => store.openRecent(r)}>
            {#if auto}<History size={14} class="faint" />{:else}<FileText size={14} class="faint" />{/if}
            <span class="nm">{title(r)}</span>
            {#if auto}<span class="tag">Autosave</span>{/if}
            <span class="faint path">{folder(auto ? r.mediaPath : r.path)}</span>
            <span class="faint">{ago(r.updatedAt)}</span>
          </button>
          <button class="rm" title="Remove from this list" aria-label="Remove {title(r)} from the list" onclick={() => store.dropRecent(r.path)}><X size={13} /></button>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .home { flex: 1; overflow: auto; display: flex; flex-direction: column; align-items: center; padding: 48px 24px; gap: 22px; }
  .hero { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; }
  h1 { margin: 8px 0 0; font-size: 28px; letter-spacing: -0.02em; }
  .hero p { margin: 0; }
  .dropzone {
    width: min(640px, 100%); padding: 44px 20px; border-radius: 18px; border: 2px dashed var(--line-2);
    background: var(--bg-2); display: flex; flex-direction: column; align-items: center; gap: 10px; color: var(--text-2);
    transition: border-color 0.15s, background 0.15s, color 0.15s;
  }
  .dropzone:hover { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
  .dz-title { font-size: 16px; font-weight: 600; color: var(--text); }
  .setup { width: min(640px, 100%); display: flex; flex-direction: column; gap: 6px; }
  .check { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 10px; background: var(--panel); border: 1px solid var(--line); color: var(--warn); }
  .check span { flex: 1; color: var(--text-2); }
  .check.ok { color: var(--ok); }
  .recent { width: min(640px, 100%); display: flex; flex-direction: column; gap: 2px; }
  .head { margin-bottom: 6px; }
  .item { display: flex; align-items: center; border-radius: 8px; }
  .item:hover { background: var(--panel-2); }
  .go { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 8px 4px 8px 10px; background: none; border: none; text-align: left; }
  .rm { width: 24px; height: 24px; margin-right: 6px; display: inline-flex; align-items: center; justify-content: center; background: none; border: none; border-radius: 6px; padding: 0; color: var(--text-3); opacity: 0; }
  .item:hover .rm, .rm:focus-visible { opacity: 1; }
  .rm:hover { background: var(--panel-3); color: var(--text); }
  .nm { font-weight: 500; white-space: nowrap; }
  .path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
</style>
