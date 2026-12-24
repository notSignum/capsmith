<script lang="ts">
  import { revealItemInDir } from '@tauri-apps/plugin-opener';
  import { store } from '$lib/store.svelte';
  import { api, errMsg } from '$lib/api';
  import Modal from './Modal.svelte';
  import Slider from './ui/Slider.svelte';
  import Toggle from './ui/Toggle.svelte';
  import { ACCENTS } from '$lib/theme';
  import { Download, Trash2, Star, CircleCheck, X, FolderOpen, Cpu, Gauge, Clapperboard, SlidersHorizontal } from '@lucide/svelte';

  const fmtSize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);
  let busy = $state<Record<string, boolean>>({});
  let appDir = $state('');
  api.appDir().then((d) => (appDir = d));
  let cacheBytes = $state<number | null>(null);
  api.cacheSize().then((b) => (cacheBytes = b)).catch(() => {});
  async function clearCache() {
    const freed = await api.clearCache();
    cacheBytes = await api.cacheSize();
    store.toast('success', `Freed ${fmtSize(freed)}`);
  }

  async function download(id: string) {
    busy[id] = true;
    store.downloads[id] = { id, file: '', downloaded: 0, total: 1, done: false, error: null };
    try {
      await api.downloadModel(id);
      await store.refreshModels();
      const m = store.models.find((x) => x.id === id);
      if (m && !store.settings.modelId) {
        store.settings.modelId = id;
        store.saveSettings();
      }
      store.toast('success', `${m?.name ?? id} is ready`);
    } catch (e) {
      const msg = errMsg(e);
      if (msg !== 'cancelled') store.toast('error', `Download failed: ${msg}`);
    } finally {
      busy[id] = false;
      delete store.downloads[id];
    }
  }

  async function remove(id: string, name: string) {
    if (!confirm(`Delete ${name} from this computer? You can download it again later.`)) return;
    await api.deleteModel(id);
    await store.refreshModels();
  }

  async function installFfmpeg() {
    busy.ffmpeg = true;
    store.downloads.ffmpeg = { id: 'ffmpeg', file: '', downloaded: 0, total: 1, done: false, error: null };
    try {
      store.ffmpeg = await api.ffmpegInstall();
      store.toast('success', 'FFmpeg installed');
    } catch (e) {
      const msg = errMsg(e);
      if (msg !== 'cancelled') store.toast('error', `FFmpeg install failed: ${msg}`);
    } finally {
      busy.ffmpeg = false;
      delete store.downloads.ffmpeg;
    }
  }

  function pct(id: string) {
    const d = store.downloads[id];
    return d && d.total > 0 ? d.downloaded / d.total : 0;
  }

  const set = () => store.saveSettings();
</script>

<Modal title="Settings" width={720}>
  <div class="layout">
    <nav>
      <button class:on={store.settingsTab === 'models'} onclick={() => (store.settingsTab = 'models')}><Cpu size={15} /> Speech models</button>
      <button class:on={store.settingsTab === 'performance'} onclick={() => (store.settingsTab = 'performance')}><Gauge size={15} /> Performance</button>
      <button class:on={store.settingsTab === 'ffmpeg'} onclick={() => (store.settingsTab = 'ffmpeg')}><Clapperboard size={15} /> FFmpeg</button>
      <button class:on={store.settingsTab === 'general'} onclick={() => (store.settingsTab = 'general')}><SlidersHorizontal size={15} /> General</button>
    </nav>
    <div class="content">
      {#if store.settingsTab === 'models'}
        <p class="muted intro">Models are downloaded once and then run entirely on this computer. No audio ever leaves your machine.</p>
        {#each store.models as m (m.id)}
          <div class="model" class:installed={m.installed}>
            <div class="mtop">
              <b>{m.name}</b>
              {#if m.recommended}<span class="tag accent"><Star size={10} /> Recommended</span>{/if}
              <span class="tag">{m.engine === 'parakeet' ? 'Parakeet · ONNX' : 'Whisper · whisper.cpp'}</span>
              <div class="grow"></div>
              <span class="faint">{fmtSize(m.size_bytes)}</span>
            </div>
            <div class="muted desc">{m.description}</div>
            <div class="faint small">{m.languages}</div>
            <div class="mact">
              {#if m.installed}
                <span class="ok"><CircleCheck size={14} /> Installed</span>
                <div class="grow"></div>
                <button class="btn sm ghost danger" onclick={() => remove(m.id, m.name)}><Trash2 size={13} /> Delete</button>
              {:else if busy[m.id]}
                <div class="progress grow"><div style:width="{pct(m.id) * 100}%"></div></div>
                <span class="faint small pc">{Math.round(pct(m.id) * 100)}%</span>
                <button class="btn sm ghost" onclick={() => api.cancelDownload(m.id)}><X size={13} /> Cancel</button>
              {:else}
                <div class="grow"></div>
                <button class="btn sm primary" onclick={() => download(m.id)}><Download size={13} /> Download</button>
              {/if}
            </div>
          </div>
        {/each}
        <p class="faint small">
          Which one? <b>Parakeet</b> gives the most precise word timing and is very fast, ideal for word-by-word social captions in English and German.
          <b>Whisper</b> copes better with heavy music/noise, understands 99 languages and accepts vocabulary hints for names and jargon.
          Both get an extra timing pass that snaps words to the real speech pauses in your audio.
        </p>
      {:else if store.settingsTab === 'performance'}
        <p class="muted intro">Limit how hard transcription and exports push your computer, e.g. when you're working on something else at the same time.</p>
        <Slider
          label="CPU threads"
          bind:value={store.settings.maxThreads}
          min={0}
          max={store.cores}
          format={(v) => (v === 0 ? `All (${store.cores})` : `${v} of ${store.cores}`)}
        />
        <Toggle label="Run in the background (low priority)" bind:checked={store.settings.lowPriority} hint="Other apps get CPU time first" />
        <Toggle label="Use GPU for Parakeet (DirectML)" bind:checked={store.settings.useGpu} hint="Experimental. Parakeet is already very fast on CPU." />
        <Toggle label="Show hardware monitor" bind:checked={store.settings.showHw} />
        <div class="faint small">Video export encoder (CPU vs. NVIDIA) is chosen in the Export dialog. The thread limit applies there too.</div>
        <div class="row" style="margin-top:8px"><button class="btn sm" onclick={set}>Save</button><button class="btn sm ghost" onclick={() => api.unloadModel()}>Free model memory</button></div>
      {:else if store.settingsTab === 'ffmpeg'}
        <p class="muted intro">FFmpeg reads your media and encodes exports. Capsmith uses its own copy if installed, otherwise one on your system PATH.</p>
        {#if store.ffmpeg?.found}
          <div class="model installed">
            <div class="mtop"><CircleCheck size={15} class="okc" /> <b>FFmpeg found</b> <span class="tag">{store.ffmpeg.source === 'bundled' ? 'installed by Capsmith' : 'system'}</span></div>
            <div class="faint small mono">{store.ffmpeg.version}</div>
            <div class="faint small mono">{store.ffmpeg.ffmpeg}</div>
            <div class="small">{store.ffmpeg.has_nvenc ? 'NVIDIA hardware encoding available' : 'No NVIDIA hardware encoder in this build'}</div>
          </div>
        {:else}
          <div class="model"><b>FFmpeg is not installed.</b><div class="muted desc">Click below and Capsmith downloads a standard build (about 120 MB) into its own folder. Nothing is changed on your system.</div></div>
        {/if}
        <div class="row" style="margin-top:10px">
          {#if busy.ffmpeg}
            <div class="progress grow"><div style:width="{pct('ffmpeg') * 100}%"></div></div>
            <button class="btn sm ghost" onclick={() => api.cancelDownload('ffmpeg')}>Cancel</button>
          {:else}
            <button class="btn sm" class:primary={!store.ffmpeg?.found} onclick={installFfmpeg}><Download size={13} /> {store.ffmpeg?.source === 'bundled' ? 'Re-install / update' : store.ffmpeg?.found ? 'Install Capsmith’s own copy' : 'Install FFmpeg'}</button>
            <button class="btn sm ghost" onclick={() => store.refreshFfmpeg()}>Check again</button>
          {/if}
        </div>
      {:else}
        <div class="accent-row">
          <span class="muted small">Interface colour</span>
          <div class="swatches">
            {#each ACCENTS as a}
              <button
                class="swatch"
                class:on={store.settings.accent.toLowerCase() === a.hex}
                style:background={a.hex}
                title={a.name}
                aria-label={a.name}
                onclick={() => { store.settings.accent = a.hex; store.saveSettings(); }}
              ></button>
            {/each}
            <label class="swatch custom" class:on={!ACCENTS.some((a) => a.hex === store.settings.accent.toLowerCase())} title="Custom colour" style:background={ACCENTS.some((a) => a.hex === store.settings.accent.toLowerCase()) ? null : store.settings.accent}>
              <input type="color" value={store.settings.accent} onchange={(e) => { store.settings.accent = (e.target as HTMLInputElement).value; store.saveSettings(); }} />
            </label>
          </div>
        </div>
        <Toggle label="Follow the playhead in transcript/timeline" bind:checked={store.settings.followPlayhead} />
        <Toggle label="Snapping also moves caption ends to cuts" bind:checked={store.settings.snapCaptionEnds} />
        <Slider label="Cut sensitivity" bind:value={store.settings.sceneThreshold} min={0.1} max={0.6} step={0.01} hint="Lower finds more (softer) cuts; higher only hard cuts" />
        {#if store.project && !store.project.media?.has_video}
          <div class="row" style="margin-top:6px">
            <span class="muted small">Canvas for audio-only projects</span>
            <select class="input" style="height:26px" onchange={(e) => { const [w, h] = (e.target as HTMLSelectElement).value.split('x').map(Number); store.project!.canvas = { width: w, height: h }; }}>
              <option value="1080x1920">1080×1920 (9:16)</option>
              <option value="1920x1080">1920×1080 (16:9)</option>
              <option value="1080x1080">1080×1080 (1:1)</option>
              <option value="1080x1350">1080×1350 (4:5)</option>
            </select>
          </div>
        {/if}
        <div class="row" style="margin-top:12px">
          <span class="muted small grow" title="Projects only store the path to your video. Capsmith keeps temporary previews here only for codecs the player can't show directly (e.g. ProRes, DNxHD); they're deleted automatically after 7 days unused.">
            Temporary preview files: {cacheBytes == null ? '…' : fmtSize(cacheBytes)}
          </span>
          <button class="btn sm" disabled={!cacheBytes} onclick={clearCache}><Trash2 size={13} /> Clear</button>
        </div>
        <div class="row" style="margin-top:4px">
          <span class="faint small grow mono">{appDir}</span>
          <button class="btn sm" onclick={() => revealItemInDir(appDir + '\\models')}><FolderOpen size={13} /> Open data folder</button>
        </div>
        <div class="row" style="margin-top:8px"><button class="btn sm" onclick={set}>Save</button></div>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .accent-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 0 10px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
  .swatches { display: flex; gap: 6px; }
  .swatch { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; padding: 0; cursor: pointer; position: relative; outline: none; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12); }
  .swatch.on { border-color: var(--text); }
  .swatch.custom { background: conic-gradient(#e5484d, #e8a317, #22b55f, #0fb5c9, #3b82f6, #7c5cff, #e2458f, #e5484d); overflow: hidden; }
  .swatch.custom input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; }
  .layout { display: grid; grid-template-columns: 170px 1fr; gap: 18px; min-height: 380px; }
  nav { display: flex; flex-direction: column; gap: 2px; }
  nav button { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; border: none; background: none; color: var(--text-2); text-align: left; }
  nav button.on { background: var(--panel-3); color: var(--text); }
  .content { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .intro { margin: 0 0 6px; }
  .model { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); background: var(--bg-2); display: flex; flex-direction: column; gap: 5px; }
  .model.installed { border-color: rgba(61, 220, 151, 0.3); }
  .mtop { display: flex; align-items: center; gap: 7px; }
  .desc { font-size: 12px; line-height: 1.45; }
  .small { font-size: 11px; }
  .mono { font-family: var(--mono); word-break: break-all; }
  .mact { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .ok { display: flex; align-items: center; gap: 5px; color: var(--ok); font-size: 12px; }
  .pc { width: 36px; text-align: right; }
  :global(.okc) { color: var(--ok); }
</style>
