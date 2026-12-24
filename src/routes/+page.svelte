<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { getCurrentWebview } from '@tauri-apps/api/webview';
  import { store } from '$lib/store.svelte';
  import Home from '$lib/components/Home.svelte';
  import Editor from '$lib/components/Editor.svelte';
  import TopBar from '$lib/components/TopBar.svelte';
  import TabBar from '$lib/components/TabBar.svelte';
  import StatusBar from '$lib/components/StatusBar.svelte';
  import Toasts from '$lib/components/Toasts.svelte';
  import TranscribeDialog from '$lib/components/TranscribeDialog.svelte';
  import ExportDialog from '$lib/components/ExportDialog.svelte';
  import SettingsDialog from '$lib/components/SettingsDialog.svelte';
  import FindReplace from '$lib/components/FindReplace.svelte';
  import ContextMenu from '$lib/components/ContextMenu.svelte';

  let dragging = $state(false);

  onMount(() => {
    if (!('__TAURI_INTERNALS__' in window) || (window as any).__CAPSMITH_MOCK__) {
      // plain browser tab during development: fake backend
      (window as any).__CAPSMITH_MOCK__ = true;
      import('$lib/devmock').then(async (m) => {
        await m.installDevMock();
        await store.init();
        await store.openPaths(['C:/mock/en_vertical.mp4']);
      });
      return;
    }
    store.init();
    let un: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        if (e.payload.type === 'over' || e.payload.type === 'enter') dragging = true;
        else if (e.payload.type === 'leave') dragging = false;
        else if (e.payload.type === 'drop') {
          dragging = false;
          if (e.payload.paths?.length) store.openPaths(e.payload.paths);
        }
      })
      .then((f) => (un = f));
    return () => un?.();
  });

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    const textInput = t?.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color', 'button'].includes((t as HTMLInputElement).type);
    const typing = !!t && (textInput || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      store.saveProject(e.shiftKey);
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      store.pickMedia();
      return;
    }
    if (mod && !store.dialog) {
      if (e.key === 'Tab') {
        e.preventDefault();
        store.cycleTabs(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        store.activate(null);
        return;
      }
      if (e.key.toLowerCase() === 'w') {
        e.preventDefault();
        store.closeProject();
        return;
      }
    }
    if (typing || store.view !== 'editor') return;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      store.undo();
    } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      store.redo();
    } else if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      store.dialog = 'find';
    } else if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      store.dialog = 'export';
    } else if (e.key === ' ' && !store.dialog) {
      e.preventDefault();
      store.togglePlay();
    } else if (!store.selected && !store.dialog && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) store.seek(store.time + dir);
      else store.stepFrames(dir);
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="app">
  <TopBar />
  {#if store.docs.length}<TabBar />{/if}
  <main>
    {#if store.view === 'home' || !store.project}
      <Home />
    {:else}
      <Editor />
    {/if}
  </main>
  <StatusBar />
</div>

{#if store.dialog === 'transcribe'}<TranscribeDialog />{/if}
{#if store.dialog === 'export'}<ExportDialog />{/if}
{#if store.dialog === 'settings'}<SettingsDialog />{/if}
{#if store.dialog === 'find'}<FindReplace />{/if}
<ContextMenu />
<Toasts />

{#if dragging}
  <div class="drop">
    <div class="drop-inner">Drop to open</div>
  </div>
{/if}

<style>
  .app { display: flex; flex-direction: column; height: 100vh; }
  main { flex: 1; min-height: 0; display: flex; }
  .drop { position: fixed; inset: 0; background: rgba(15, 16, 18, 0.7); display: grid; place-items: center; z-index: 100; backdrop-filter: blur(2px); }
  .drop-inner { padding: 40px 70px; border: 2px dashed var(--accent); border-radius: 20px; font-size: 20px; font-weight: 600; color: var(--accent-2); background: var(--accent-soft); }
</style>
