<script lang="ts">
  import { store } from '$lib/store.svelte';
  import { Undo2, Redo2, Settings, Download, AudioLines, FolderOpen, Save, X, Search, FileVideo } from '@lucide/svelte';
  import Logo from './Logo.svelte';

  let editingName = $state(false);
</script>

<header class="top">
  <div class="brand" title="Capsmith">
    <Logo size={22} />
    <span>Capsmith</span>
  </div>

  {#if store.project && store.view === 'editor'}
    <div class="proj">
      {#if editingName}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="input name-input"
          autofocus
          value={store.project.name}
          onblur={(e) => {
            store.renameProject((e.target as HTMLInputElement).value);
            editingName = false;
          }}
          onkeydown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      {:else}
        <button class="name" ondblclick={() => (editingName = true)} title="Double-click to rename">
          {store.project.name}{store.dirty ? ' •' : ''}
        </button>
      {/if}
    </div>
    <div class="group">
      <button class="btn ghost icon" title="Undo (Ctrl+Z)" disabled={!store.canUndo} onclick={() => store.undo()}><Undo2 size={16} /></button>
      <button class="btn ghost icon" title="Redo (Ctrl+Y)" disabled={!store.canRedo} onclick={() => store.redo()}><Redo2 size={16} /></button>
      <button class="btn ghost icon" title="Find & replace (Ctrl+F)" onclick={() => (store.dialog = 'find')}><Search size={16} /></button>
      <button
        class="btn ghost icon"
        title={`Replace video, keep captions
Current: ${store.project.mediaPath}`}
        disabled={!!store.appTasks.open}
        onclick={() => store.replaceMedia()}><FileVideo size={16} /></button
      >
    </div>
  {/if}

  <div class="spacer"></div>

  {#if store.project && store.view === 'editor'}
    <div class="mode" role="tablist" aria-label="Interface mode">
      <button
        class:on={store.settings.mode === 'simple'}
        onclick={() => {
          store.settings.mode = 'simple';
          store.saveSettings();
        }}>Simple</button
      >
      <button
        class:on={store.settings.mode === 'advanced'}
        onclick={() => {
          store.settings.mode = 'advanced';
          store.saveSettings();
        }}>Advanced</button
      >
    </div>
    <button class="btn" onclick={() => (store.dialog = 'transcribe')} disabled={!!store.tasks.transcribe}>
      <AudioLines size={15} /> Transcribe
    </button>
    <button class="btn primary" onclick={() => (store.dialog = 'export')} disabled={!store.words.length}>
      <Download size={15} /> Export
    </button>
    <div class="sep"></div>
    <button class="btn ghost icon" title="Open in a new tab (Ctrl+O)" onclick={() => store.pickMedia()}><FolderOpen size={16} /></button>
    <button class="btn ghost icon" title="Save project (Ctrl+S)" onclick={() => store.saveProject()}><Save size={16} /></button>
    <button class="btn ghost icon" title="Close this tab (Ctrl+W)" onclick={() => store.closeProject()}><X size={16} /></button>
  {/if}
  <button
    class="btn ghost icon"
    title="Settings & models"
    onclick={() => {
      store.settingsTab = 'models';
      store.dialog = 'settings';
    }}><Settings size={16} /></button
  >
</header>

<style>
  .top { height: 48px; display: flex; align-items: center; gap: 8px; padding: 0 10px 0 14px; border-bottom: 1px solid var(--line); background: var(--bg-2); flex-shrink: 0; }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px; letter-spacing: 0.01em; padding-right: 8px; }
  .proj { display: flex; align-items: center; padding-left: 10px; border-left: 1px solid var(--line); }
  .name { background: none; border: none; padding: 4px 6px; border-radius: 6px; color: var(--text-2); max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name:hover { background: var(--panel-3); color: var(--text); }
  .name-input { width: 260px; height: 28px; }
  .group { display: flex; gap: 2px; margin-left: 4px; }
  .spacer { flex: 1; }
  .sep { width: 1px; height: 22px; background: var(--line); margin: 0 4px; }
  .mode { display: flex; background: var(--panel); border: 1px solid var(--line-2); border-radius: 8px; padding: 2px; margin-right: 6px; }
  .mode button { border: none; background: none; padding: 4px 12px; border-radius: 6px; color: var(--text-2); font-weight: 500; }
  .mode button.on { background: var(--panel-3); color: var(--text); }
</style>
