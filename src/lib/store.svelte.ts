import { untrack } from 'svelte';
import { diag, installDiagnostics, videoState } from './diag';
import { applyAccent, DEFAULT_ACCENT } from './theme';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { api, errMsg } from './api';
import { closeMenu } from './components/menu.svelte';
import { Doc, fonts, type Task } from './doc.svelte';
import { BUILTIN_PRESETS, BUNDLED_FONTS, cloneStyle, defaultStyle, normalizeStyle } from './presets';
import { clearLayoutCache, fontString } from './render';
import { autoSegment, fromRaw, newId, reflowLines, snapToCuts, splitWordTiming } from './segment';
import type {
  DownloadProgress,
  FfmpegStatus,
  MediaInfo,
  ModelStatus,
  Preset,
  Project,
  RecentProject,
  Settings,
  Style,
  Word,
} from './types';

export const MEDIA_EXTS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mxf', 'mts', 'm2ts', 'wmv', 'flv', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'aiff', 'aif'];
const PLAYABLE_VIDEO = ['h264', 'vp8', 'vp9', 'av1', 'hevc'];
/** codecs the WebView can't decode get a disposable preview proxy */
const needsProxy = (m: MediaInfo | null | undefined) => !!m?.has_video && !!m.video_codec && !PLAYABLE_VIDEO.includes(m.video_codec);

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
export const samePath = (a: string, b: string) => normPath(a) === normPath(b);
const normPath = (p: string) => p.replace(/\//g, '\\').toLowerCase();

/** Stable id for a file path (cyrb53). Unsaved projects are autosaved under their video's id, so
 *  there is never more than one autosave per video. */
function pathKey(path: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const ch of normPath(path)) {
    const c = ch.codePointAt(0)!;
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 'v' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
const AUTO = 'autosave:';
const slotFile = (key: string) => `autosave-${key}.capsmith`;
const slotEntry = (file: string) => AUTO + file.replace(/^autosave-/, '').replace(/\.capsmith$/, '');
export const isAutosave = (r: RecentProject) => r.path.startsWith(AUTO);

function defaultSettings(): Settings {
  return {
    mode: 'simple',
    language: 'auto',
    modelId: null,
    maxThreads: 0,
    lowPriority: false,
    useGpu: false,
    encoder: 'cpu',
    showHw: true,
    hwExpanded: false,
    snapFrames: 2,
    snapCaptionEnds: true,
    sceneThreshold: 0.3,
    vocabulary: '',
    followPlayhead: true,
    accent: DEFAULT_ACCENT,
    volume: 1,
    muted: false,
    safeArea: 'none',
    leftWidth: 400,
    rightWidth: 340,
    timelineHeight: 170,
    bulkSuffix: '_captioned',
    bulkFolder: null,
  };
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
  action?: { label: string; run: () => void };
}

export interface TranscribeOptions {
  modelId: string;
  language: string;
  prompt: string;
  range?: [number, number] | null;
}

class Store {
  settings = $state<Settings>(defaultSettings());

  // ---------------------------------------------------------------- open projects (tabs)
  docs = $state.raw<Doc[]>([]);
  /** the tab in front; null = home screen */
  active = $state.raw<Doc | null>(null);
  /** stands in while no project is open, so the accessors below always have something to read */
  private blank = new Doc(null, [], defaultStyle(), () => {});
  get doc(): Doc {
    return this.active ?? this.blank;
  }
  get view(): 'home' | 'editor' {
    return this.active ? 'editor' : 'home';
  }

  // The rest of the app works on "the current project" through these.
  get project() { return this.doc.project; }
  get words() { return this.doc.words; }
  get style() { return this.doc.style; }
  set style(s: Style) { this.doc.style = s; }
  get time() { return this.doc.time; }
  set time(t: number) { this.doc.time = t; }
  get selected() { return this.doc.selected; }
  set selected(id: string | null) { this.doc.selected = id; }
  get editing() { return this.doc.editing; }
  set editing(id: string | null) { this.doc.editing = id; }
  get peaks() { return this.doc.peaks; }
  get frameTimes() { return this.doc.frameTimes; }
  get tasks() { return this.doc.tasks; }
  get dirty() { return this.doc.dirty; }
  get styleKey() { return this.doc.styleKey; }
  get captions() { return this.doc.captions; }
  get issues() { return this.doc.issues; }
  get frameW() { return this.doc.frameW; }
  get frameH() { return this.doc.frameH; }
  get fps() { return this.doc.fps; }
  get duration() { return this.doc.duration; }
  get activeWordId() { return this.doc.activeWordId; }
  get mediaReload() { return this.doc.mediaReload; }
  get mediaFailed() { return this.doc.mediaFailed; }
  get canUndo() { return this.doc.canUndo; }
  get canRedo() { return this.doc.canRedo; }
  get undoDepth() { return this.doc.undoDepth; }
  get fontEpoch() { return fonts.epoch; }

  edit(label: string, fn: (w: Word[]) => Word[]) { this.doc.edit(label, fn); }
  undo() { this.doc.undo(); }
  redo() { this.doc.redo(); }
  beginDrag() { this.doc.beginDrag(); }
  dragWords(fn: (w: Word[]) => Word[]) { this.doc.dragWords(fn); }
  commitDrag(label: string) { this.doc.commitDrag(label); }

  // playback (only the tab in front plays)
  playing = $state(false);
  video: HTMLVideoElement | null = null;

  // ---------------------------------------------------------------- app-wide state
  models = $state<ModelStatus[]>([]);
  ffmpeg = $state<FfmpegStatus | null>(null);
  downloads = $state<Record<string, DownloadProgress>>({});
  userPresets = $state<Preset[]>([]);
  systemFonts = $state<string[]>([]);
  recent = $state<RecentProject[]>([]);
  cores = $state(8);
  /** tasks that don't belong to an open project (yet) */
  appTasks = $state<Record<string, Task>>({});
  toasts = $state<Toast[]>([]);
  dialog = $state<null | 'transcribe' | 'export' | 'settings' | 'presets' | 'find'>(null);
  /** projects the transcribe dialog applies to; empty = the current one */
  transcribeTargets = $state.raw<Doc[]>([]);
  settingsTab = $state<'models' | 'performance' | 'ffmpeg' | 'general'>('models');

  allPresets = $derived([...BUILTIN_PRESETS, ...this.userPresets]);
  fontList = $derived([...new Set([...BUNDLED_FONTS, ...this.systemFonts])]);
  installedModels = $derived(this.models.filter((m) => m.installed));
  private toastId = 0;

  // ---------------------------------------------------------------- init
  async init() {
    installDiagnostics();
    try {
      const s = await api.dataRead('settings.json');
      if (s) this.settings = { ...defaultSettings(), ...JSON.parse(s) };
    } catch {}
    try {
      const p = await api.dataRead('presets.json');
      if (p) this.userPresets = (JSON.parse(p) as Preset[]).map((x) => ({ ...x, builtin: false, style: normalizeStyle(x.style) }));
    } catch {}
    try {
      const r = await api.dataRead('recent.json');
      if (r) this.recent = JSON.parse(r);
    } catch {}
    this.refreshModels();
    this.refreshFfmpeg();
    api.logicalCores().then((c) => (this.cores = c));
    api.listFonts().then((f) => (this.systemFonts = f.map((x) => x.family)));

    listen<DownloadProgress>('download-progress', (e) => {
      this.downloads[e.payload.id] = e.payload;
    });
    listen<{ stage: string; progress: number; message: string }>('transcribe-progress', (e) => {
      const t = this.running.transcribe?.tasks.transcribe;
      if (t) {
        t.progress = e.payload.stage === 'loading' ? -1 : e.payload.progress;
        t.message = e.payload.message;
      }
    });
    listen<{ task: string; progress: number; message: string }>('task-progress', (e) => {
      const t = this.running[e.payload.task]?.tasks[e.payload.task];
      if (t) {
        t.progress = e.payload.progress;
        t.message = e.payload.message;
      }
    });

    $effect.root(() => {
      $effect(() => applyAccent(this.settings.accent));
      // undo grouping and re-flow for style changes in the current project
      $effect(() => {
        const d = this.doc;
        const key = JSON.stringify(d.style);
        if (d.project) untrack(() => d.onStyleChanged(key));
      });
      $effect(() => {
        this.loadFont(this.style);
      });
    });
    window.addEventListener('beforeunload', () => {
      for (const d of this.docs) this.saveDoc(d);
    });
    await this.tidyAutosaves().catch((e) => diag(`tidyAutosaves: ${errMsg(e)}`));
  }

  private loadedFonts = new Set<string>();
  /** Makes sure a style's font is ready to be measured and drawn. */
  async loadFont(style: Style) {
    const f = fontString(style, 64);
    if (this.loadedFonts.has(f)) return;
    await document.fonts.load(f).catch(() => {});
    if (this.loadedFonts.has(f)) return;
    this.loadedFonts.add(f);
    clearLayoutCache();
    fonts.epoch++;
  }

  saveSettings() {
    api.dataWrite('settings.json', JSON.stringify(this.settings, null, 2)).catch(() => {});
  }

  async refreshModels() {
    try {
      this.models = await api.listModels();
    } catch (e) {
      this.toast('error', errMsg(e));
    }
  }

  async refreshFfmpeg() {
    try {
      this.ffmpeg = await api.ffmpegStatus();
    } catch {}
  }

  // ---------------------------------------------------------------- toasts / tasks
  toast(kind: Toast['kind'], text: string, action?: Toast['action'], ms = 4500) {
    const id = ++this.toastId;
    this.toasts = [...this.toasts, { id, kind, text, action }];
    setTimeout(() => (this.toasts = this.toasts.filter((t) => t.id !== id)), kind === 'error' ? ms * 2 : ms);
  }

  /** The backend handles one job of a kind at a time: later ones wait for their turn. */
  private lanes: Record<string, Promise<unknown>> = {};
  private running: Record<string, Doc | null> = {};
  private inLane<T>(kind: string, d: Doc, fn: () => Promise<T>): Promise<T> {
    const p = (this.lanes[kind] ?? Promise.resolve()).then(() => {
      this.running[kind] = d;
      return fn();
    });
    this.lanes[kind] = p.then(
      () => (this.running[kind] = null),
      () => (this.running[kind] = null),
    );
    return p;
  }

  isOpen(d: Doc) {
    return this.docs.includes(d);
  }

  // ---------------------------------------------------------------- tabs
  /** Bring a tab to the front (null = home screen). */
  activate(d: Doc | null) {
    const old = this.active;
    if (old === d) return;
    this.pause();
    closeMenu();
    this.pendingSeek = null;
    this.playing = false;
    if (old) {
      old.flushStyle();
      this.saveDoc(old);
    }
    this.active = d;
  }

  /** A tab the user switches to may have been re-rendered in the meantime. */
  switchTo(d: Doc) {
    if (this.active === d) return;
    this.activate(d);
    this.refreshMedia(d)
      .then((changed) => changed && this.toast('info', `The file of “${d.project?.name}” changed. Using the current version.`))
      .catch(() => {});
  }

  cycleTabs(dir: 1 | -1) {
    const n = this.docs.length;
    if (!n) return;
    const i = this.active ? this.docs.indexOf(this.active) : dir > 0 ? -1 : 0;
    this.switchTo(this.docs[(i + dir + n) % n]);
  }

  closeDoc(d: Doc) {
    const i = this.docs.indexOf(d);
    if (i < 0) return;
    d.flushStyle();
    this.saveDoc(d);
    d.tasks.transcribe?.cancel?.();
    const rest = this.docs.filter((x) => x !== d);
    if (this.active === d) this.activate(rest[Math.min(i, rest.length - 1)] ?? null);
    this.docs = rest;
    if (d.project && !d.project.filePath && d.words.length) {
      this.toast('info', `Closed “${d.project.name}”. It isn't saved as a project file, but an autosave is in Recent.`, {
        label: 'Reopen',
        run: () => {
          const same = this.findOpen(d.project!.mediaPath, null);
          if (!same) this.docs = [...this.docs, d];
          this.activate(same ?? d);
        },
      }, 6000);
    }
  }

  closeProject() {
    if (this.active) this.closeDoc(this.active);
  }

  renameProject(name: string) {
    const p = this.project;
    if (!p || !name.trim() || name === p.name) return;
    p.name = name.trim();
    this.doc.touch();
  }

  /** An open tab for this project file, or (without a file) for an unsaved project of this video. */
  private findOpen(mediaPath: string, filePath: string | null): Doc | undefined {
    return this.docs.find((d) => {
      const p = d.project!;
      return filePath ? !!p.filePath && samePath(p.filePath, filePath) : !p.filePath && samePath(p.mediaPath, mediaPath);
    });
  }

  // ---------------------------------------------------------------- opening
  async pickMedia() {
    const f = await openDialog({
      multiple: true,
      filters: [
        { name: 'Video, audio or Capsmith project', extensions: [...MEDIA_EXTS, 'capsmith'] },
        { name: 'Capsmith project', extensions: ['capsmith'] },
      ],
    });
    if (f) await this.openPaths(Array.isArray(f) ? f : [f]);
  }

  /** Opens each file in its own tab and offers to transcribe the new videos. */
  async openPaths(paths: string[]) {
    let first: Doc | null = null;
    const fresh: Doc[] = [];
    let unsupported = 0;
    for (const path of paths) {
      const ext = path.split('.').pop()?.toLowerCase() ?? '';
      let d: Doc | null = null;
      if (ext === 'capsmith') d = await this.openProject(path);
      else if (MEDIA_EXTS.includes(ext)) {
        if (!(await this.ensureFfmpeg())) return;
        const open = this.docs.find((x) => samePath(x.project!.mediaPath, path));
        if (open) {
          this.toast('info', `“${open.project!.name}” is already open. Close its tab first if you want to start over.`);
          d = open;
        } else {
          d = await this.openMedia(path);
          if (d) fresh.push(d);
        }
      } else unsupported++;
      first ??= d;
    }
    if (unsupported) this.toast('error', unsupported === 1 ? 'That file type is not supported.' : `${unsupported} files have an unsupported type.`);
    if (first) this.activate(first);
    if (fresh.length) {
      // suggest transcription right away
      this.transcribeTargets = fresh;
      this.dialog = 'transcribe';
    }
  }

  async ensureFfmpeg(): Promise<boolean> {
    if (!this.ffmpeg) await this.refreshFfmpeg();
    if (this.ffmpeg?.found) return true;
    this.settingsTab = 'ffmpeg';
    this.dialog = 'settings';
    this.toast('info', 'Capsmith needs FFmpeg to read media. Install it with one click below.');
    return false;
  }

  /** New project for a video, in a new background tab. */
  private async openMedia(path: string): Promise<Doc | null> {
    this.appTasks.open = { label: `Opening ${baseName(path)}`, progress: -1, message: '' };
    try {
      const media = await api.probe(path);
      const preset = BUILTIN_PRESETS[0];
      const vertical = !media.has_video || media.height >= media.width;
      const style = cloneStyle(vertical ? preset.style : BUILTIN_PRESETS.find((p) => p.id === 'classic')!.style);
      const d = this.addDoc(
        {
          version: 1,
          id: newId(),
          name: baseName(path).replace(/\.[^.]+$/, ''),
          filePath: null,
          mediaPath: path,
          previewPath: null,
          media,
          canvas: { width: 1080, height: 1920 },
          words: [],
          style,
          presetId: vertical ? preset.id : 'classic',
          cuts: null,
          language: null,
          modelId: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        [],
        style,
      );
      this.loadMedia(d);
      this.offerAutosave(d);
      return d;
    } catch (e) {
      this.toast('error', `Could not open ${baseName(path)}: ${errMsg(e)}`);
      return null;
    } finally {
      delete this.appTasks.open;
    }
  }

  private addDoc(project: Project, words: Word[], style: Style): Doc {
    const d = new Doc({ ...project, words: [], previewPath: null }, words, style, (x) => this.saveDoc(x));
    this.docs = [...this.docs, d];
    return d;
  }

  /** Starting over with a video replaces its old autosave at the next edit: offer it once first. */
  private async offerAutosave(d: Doc) {
    const file = slotFile(pathKey(d.project!.mediaPath));
    const txt = await api.dataRead(file).catch(() => null);
    if (!txt) return;
    try {
      const old = JSON.parse(txt) as Project;
      if (!old.words?.length) return;
      const when = new Date(old.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      this.toast('info', `There is an unsaved version of “${old.name}” from ${when}. Starting over replaces it.`, {
        label: 'Open it instead',
        run: async () => {
          if (!this.isOpen(d)) return;
          this.dialog = null;
          d.tasks.transcribe?.cancel?.();
          d.stopSaveTimer();
          d.unsaved = false;
          const wasActive = this.active === d;
          this.docs = this.docs.filter((x) => x !== d);
          if (wasActive) this.activate(null);
          const o = await this.openProjectData(old, null, file);
          if (o) {
            this.activate(o);
            // the slot may have been overwritten meanwhile: write the restored version back
            o.touch();
          }
        },
      }, 15000);
    } catch {}
  }

  async openProject(path: string): Promise<Doc | null> {
    try {
      return await this.openProjectData(JSON.parse(await api.readText(path)) as Project, path, null);
    } catch (e) {
      this.toast('error', `Could not open ${baseName(path)}: ${errMsg(e)}`);
      return null;
    }
  }

  /** `slot`: the autosave file the data came from, if it isn't a project file of the user's. */
  private async openProjectData(proj: Project, filePath: string | null, slot: string | null): Promise<Doc | null> {
    const open = this.findOpen(proj.mediaPath, filePath);
    if (open) return open;
    if (!(await this.ensureFfmpeg())) return null;
    let relinked = false;
    if (!(await api.fileExists(proj.mediaPath))) {
      this.toast('error', `The media file for this project is missing:\n${proj.mediaPath}`);
      const f = await openDialog({ title: `Locate ${baseName(proj.mediaPath)}`, filters: [{ name: 'Media', extensions: MEDIA_EXTS }] });
      if (typeof f !== 'string') return null;
      proj.mediaPath = f;
      proj.media = await api.probe(f);
      relinked = true;
    }
    const style = normalizeStyle(proj.style);
    const knewVersion = !!proj.media?.mtime_ms;
    const d = this.addDoc({ ...proj, filePath }, proj.words ?? [], style);
    d.slot = slot;
    let changed = false;
    try {
      changed = await this.refreshMedia(d);
    } catch (e) {
      this.toast('error', 'Could not read the media file: ' + errMsg(e));
    }
    if (!changed) this.loadMedia(d);
    else if (knewVersion) this.toast('info', 'The video file changed since this project was last saved. Using the current version.');
    if (relinked) d.touch();
    this.touchRecent(d);
    return d;
  }

  // ---------------------------------------------------------------- media
  /** Loads everything derived from the media file: waveform, frame times, proxy if needed. */
  private loadMedia(d: Doc) {
    const p = d.project!;
    const m = p.media;
    if (!m) return;
    const path = p.mediaPath;
    const current = () => p.mediaPath === path && p.media?.mtime_ms === m.mtime_ms;
    if (m.has_audio) {
      api
        .loadAudio(path)
        .then((a) => {
          if (current()) d.peaks = { data: a.peaks, perSec: a.peaksPerSec };
        })
        .catch((e) => this.toast('error', 'Could not read audio: ' + errMsg(e)));
    }
    if (m.has_video) {
      api
        .frameTimes(path, m.start_time)
        .then((t) => {
          if (current()) d.frameTimes = t;
        })
        .catch(() => {});
    }
    if (needsProxy(m)) this.createProxy(d);
  }

  private async createProxy(d: Doc) {
    const p = d.project;
    if (!p?.media || d.tasks.proxy) return;
    const path = p.mediaPath;
    const media = $state.snapshot(p.media) as MediaInfo;
    d.tasks.proxy = { label: 'Creating preview proxy', progress: -1, message: '' };
    try {
      const proxy = await this.inLane('proxy', d, async () => (this.isOpen(d) ? api.makeProxy(media) : null));
      if (proxy && p.mediaPath === path) p.previewPath = proxy;
    } catch (e) {
      this.toast('error', 'Preview proxy failed: ' + errMsg(e));
    } finally {
      delete d.tasks.proxy;
    }
  }

  /**
   * Re-reads the media file's details. Projects only store a path; if the file at that path was
   * re-rendered, everything derived from it (waveform, frame times, cuts, proxy) is refreshed.
   * Returns true if the file changed.
   */
  async refreshMedia(d: Doc): Promise<boolean> {
    const p = d.project;
    if (!p) return false;
    const path = p.mediaPath;
    const fresh = await api.probe(path);
    if (p.mediaPath !== path) return false;
    const old = p.media;
    const changed =
      !old || old.size_bytes !== fresh.size_bytes || (old.mtime_ms ?? 0) !== fresh.mtime_ms || Math.abs(old.duration - fresh.duration) > 0.001;
    if (changed) this.setMedia(d, path, fresh, null);
    return changed;
  }

  private setMedia(d: Doc, path: string, media: MediaInfo | null, cuts: number[] | null) {
    const p = d.project!;
    p.mediaPath = path;
    p.media = media;
    p.previewPath = null;
    p.cuts = cuts;
    d.peaks = null;
    d.frameTimes = null;
    d.mediaFailed = false;
    d.mediaRetries = 0;
    d.mediaReload++;
    this.loadMedia(d);
    if (d.time > d.duration) d.time = 0;
    d.touch();
  }

  /**
   * The player lost the media. Scrubbing fast can make the WebView's reader fail
   * (PIPELINE_ERROR_READ), and the video element is dead from then on: it still flips to "playing"
   * but never moves. Re-opening the file at the same spot fixes that within a few ms. If the file
   * can't be opened at all it may be mid-write (just rendering), so re-read it before giving up.
   */
  async onMediaError(d: Doc, code: number, wasPlaying: boolean) {
    const p = d.project;
    if (!p?.media) return;
    diag(`media error ${code} (retry ${d.mediaRetries}, recent recoveries ${d.recoveries.length}) ${p.previewPath ? 'proxy' : 'source'}=${p.previewPath ?? p.mediaPath}`);
    if (!p.previewPath && needsProxy(p.media)) {
      this.createProxy(d);
      return;
    }
    if (wasPlaying) d.resumePlay = true;
    const now = Date.now();
    d.recoveries = d.recoveries.filter((t) => now - t < 15000);
    if ((code === 2 || code === 3) && d.recoveries.length < 5) {
      d.recoveries.push(now);
      d.mediaReload++;
      return;
    }
    if (d.mediaRetries < 2) {
      d.mediaRetries++;
      const path = p.mediaPath;
      await new Promise((r) => setTimeout(r, 1200 * d.mediaRetries));
      if (p.mediaPath !== path) return;
      const changed = await this.refreshMedia(d).catch(() => false);
      if (!changed) d.mediaReload++;
      return;
    }
    d.resumePlay = false;
    d.mediaFailed = true;
  }

  onMediaLoaded(d: Doc) {
    d.mediaFailed = false;
    d.mediaRetries = 0;
  }

  async retryMedia() {
    const d = this.doc;
    d.mediaFailed = false;
    d.mediaRetries = 0;
    d.recoveries = [];
    let changed = false;
    try {
      changed = await this.refreshMedia(d);
    } catch (e) {
      this.toast('error', errMsg(e));
    }
    if (!changed) d.mediaReload++;
  }

  /** Point the project at a different video/audio file and keep all captions and styling. */
  async replaceMedia() {
    const d = this.doc;
    const p = d.project;
    if (!p) return;
    const f = await openDialog({
      title: 'Replace video (captions are kept)',
      multiple: false,
      defaultPath: dirName(p.mediaPath) || undefined,
      filters: [{ name: 'Video or audio', extensions: MEDIA_EXTS }],
    });
    if (typeof f !== 'string') return;
    await this.replaceMediaWith(d, f);
  }

  async replaceMediaWith(d: Doc, f: string) {
    const p = d.project;
    if (!p || !(await this.ensureFfmpeg())) return;
    if (this.docs.some((x) => x !== d && samePath(x.project!.mediaPath, f))) {
      this.toast('error', `${baseName(f)} is already open in another tab.`);
      return;
    }
    this.appTasks.open = { label: 'Replacing media', progress: -1, message: '' };
    try {
      const media = await api.probe(f);
      if (!this.isOpen(d)) return;
      const prev = { mediaPath: p.mediaPath, media: p.media, cuts: p.cuts };
      if (this.active === d) this.pause();
      this.setMedia(d, f, media, null);
      const parts: string[] = ['Video replaced, captions unchanged.'];
      if (prev.media) {
        const dt = media.duration - prev.media.duration;
        if (Math.abs(dt) >= 0.04) parts.push(`The new file is ${Math.abs(dt).toFixed(2)} s ${dt > 0 ? 'longer' : 'shorter'}.`);
        if (prev.media.has_video && media.has_video && (prev.media.width !== media.width || prev.media.height !== media.height))
          parts.push(`Frame size changed from ${prev.media.width}×${prev.media.height} to ${media.width}×${media.height}.`);
      }
      const past = d.words.filter((w) => !w.hidden && w.start >= media.duration).length;
      if (past) parts.push(`${past} word(s) now start after the end of the video.`);
      this.toast('success', parts.join(' '), {
        label: 'Undo',
        run: () => {
          if (this.isOpen(d)) this.setMedia(d, prev.mediaPath, prev.media, prev.cuts);
        },
      }, 9000);
    } catch (e) {
      this.toast('error', 'Could not use that file: ' + errMsg(e));
    } finally {
      delete this.appTasks.open;
    }
  }

  // ---------------------------------------------------------------- saving
  async saveProject(as = false) {
    const d = this.doc;
    const p = d.project;
    if (!p) return;
    const before = p.filePath;
    let path = before;
    if (!path || as) {
      const f = await saveDialog({
        defaultPath: before ?? `${dirName(p.mediaPath)}\\${p.name}.capsmith`,
        filters: [{ name: 'Capsmith project', extensions: ['capsmith'] }],
      });
      if (!f) return;
      path = f;
    }
    await this.saveProjectTo(d, path);
  }

  async saveProjectTo(d: Doc, path: string) {
    const p = d.project;
    if (!p) return;
    if (this.docs.some((x) => x !== d && x.project!.filePath && samePath(x.project!.filePath, path))) {
      this.toast('error', `${baseName(path)} is open in another tab. Choose a different name.`);
      return;
    }
    const before = p.filePath;
    d.flushStyle();
    d.stopSaveTimer();
    p.filePath = path;
    const rev = d.rev;
    try {
      await api.writeText(path, d.serialize());
    } catch (e) {
      p.filePath = before;
      this.toast('error', 'Save failed: ' + errMsg(e));
      return;
    }
    d.saveFailed = false;
    if (d.rev === rev) {
      d.dirty = false;
      d.unsaved = false;
    }
    // The project file replaces the autosave: from here on changes are saved into it directly.
    if (!before) this.dropAutosave(slotFile(pathKey(p.mediaPath)));
    if (d.slot) this.dropAutosave(d.slot);
    d.slot = null;
    this.touchRecent(d);
    this.toast('success', 'Project saved');
  }

  private dropAutosave(file: string) {
    api.autosaveRemove(file).catch(() => {});
    this.dropRecent(slotEntry(file));
  }

  /** Autosave: into the project file if there is one, otherwise into the video's autosave slot. */
  async saveDoc(d: Doc) {
    d.stopSaveTimer();
    const p = d.project;
    if (!p || !d.unsaved) return;
    d.unsaved = false;
    const rev = d.rev;
    const data = d.serialize();
    if (p.filePath) {
      try {
        await api.writeText(p.filePath, data);
        if (d.rev === rev) d.dirty = false;
        d.saveFailed = false;
        if (d.slot) this.dropAutosave(d.slot);
        d.slot = null;
        this.touchRecent(d);
        return;
      } catch (e) {
        if (!d.saveFailed) this.toast('error', `Could not save to ${baseName(p.filePath)} (${errMsg(e)}). Keeping an autosave instead; it's in Recent.`);
        d.saveFailed = true;
      }
    }
    const slot = slotFile(pathKey(p.filePath ?? p.mediaPath));
    try {
      await api.dataWrite(slot, data);
    } catch (e) {
      diag(`autosave failed: ${errMsg(e)}`);
      d.unsaved = true;
      return;
    }
    // saved as a project file while this was being written
    if (p.filePath && !d.saveFailed) {
      this.dropAutosave(slot);
      return;
    }
    if (d.slot && d.slot !== slot) this.dropAutosave(d.slot);
    d.slot = slot;
    this.touchRecent(d);
  }

  // ---------------------------------------------------------------- recent projects
  private setRecent(list: RecentProject[]) {
    this.recent = list.slice(0, 15);
    api.dataWrite('recent.json', JSON.stringify(this.recent)).catch(() => {});
  }

  private touchRecent(d: Doc) {
    const p = d.project;
    if (!p) return;
    const path = p.filePath && !d.saveFailed ? p.filePath : d.slot ? slotEntry(d.slot) : null;
    if (!path) return;
    this.setRecent([{ path, name: p.name, mediaPath: p.mediaPath, updatedAt: Date.now() }, ...this.recent.filter((r) => !samePath(r.path, path))]);
  }

  dropRecent(path: string) {
    if (this.recent.some((r) => samePath(r.path, path))) this.setRecent(this.recent.filter((r) => !samePath(r.path, path)));
  }

  /** Empties the list only: project files and autosaves stay where they are. */
  clearRecent() {
    const before = $state.snapshot(this.recent) as RecentProject[];
    this.setRecent([]);
    this.toast('info', 'Recent list cleared. Your files were not touched.', { label: 'Undo', run: () => this.setRecent(before) }, 7000);
  }

  async openRecent(r: RecentProject) {
    if (!isAutosave(r)) {
      if (!(await api.fileExists(r.path))) {
        this.toast('error', 'That project file was moved or deleted.');
        this.dropRecent(r.path);
        return;
      }
      const d = await this.openProject(r.path);
      if (d) this.switchTo(d);
      return;
    }
    const file = slotFile(r.path.slice(AUTO.length));
    const txt = await api.dataRead(file).catch(() => null);
    if (!txt) {
      this.toast('error', 'That autosave no longer exists.');
      this.dropRecent(r.path);
      return;
    }
    try {
      const d = await this.openProjectData(JSON.parse(txt) as Project, null, file);
      if (d) this.switchTo(d);
    } catch (e) {
      this.toast('error', 'Could not open the autosave: ' + errMsg(e));
    }
  }

  /**
   * Older versions kept a separate autosave for every session. Keep the newest one per video, and
   * none for videos whose work was saved as a project file. The rest moves to data\old-autosaves.
   */
  private async tidyAutosaves() {
    const old = ((await api.autosaveList()) ?? []).filter((f) => !/^autosave-v[0-9a-f]{14}\.capsmith$/.test(f.name));
    const renamed = new Map<string, string>();
    if (old.length) {
      const found: { name: string; proj: Project }[] = [];
      for (const f of old) {
        try {
          const proj = JSON.parse((await api.dataRead(f.name)) ?? '') as Project;
          if (proj.mediaPath) found.push({ name: f.name, proj });
        } catch {
          /* unreadable: leave it alone */
        }
      }
      found.sort((a, b) => b.proj.updatedAt - a.proj.updatedAt);
      for (const { name, proj } of found) {
        const slot = slotFile(pathKey(proj.mediaPath));
        let superseded = !!(await api.dataRead(slot).catch(() => null));
        const files = this.recent.filter((r) => !isAutosave(r) && !/[\\/]data[\\/]autosave-/i.test(r.path) && samePath(r.mediaPath, proj.mediaPath) && r.updatedAt >= proj.updatedAt).map((r) => r.path);
        if (proj.filePath) files.push(proj.filePath);
        for (const f of files) superseded ||= await api.fileExists(f);
        if (!superseded) {
          await api.dataWrite(slot, JSON.stringify({ ...proj, filePath: null }));
          renamed.set(slotEntry(name), slotEntry(slot));
        }
        await api.autosaveRemove(name, superseded);
      }
      diag(`autosaves tidied: ${renamed.size} kept, ${found.length - renamed.size} archived`);
    }
    // entries for autosaves that moved, were archived, or are the internal files themselves
    const seen = new Set<string>();
    const list = this.recent
      .map((r) => ({ ...r, path: renamed.get(r.path) ?? r.path }))
      .filter((r) => {
        if (/[\\/]data[\\/]autosave-/i.test(r.path)) return false;
        if (isAutosave(r) && !/^autosave:v[0-9a-f]{14}$/.test(r.path)) return false;
        const k = normPath(r.path);
        return !seen.has(k) && !!seen.add(k);
      });
    if (list.length !== this.recent.length || renamed.size) this.setRecent(list);
  }

  // ---------------------------------------------------------------- transcription
  /** Transcribes one or more open projects, one after the other. */
  transcribe(opts: TranscribeOptions, targets: Doc[] = [this.doc]): Promise<unknown> {
    this.dialog = null;
    return Promise.all(targets.filter((d) => d.project && !d.tasks.transcribe).map((d) => this.transcribeDoc(d, opts)));
  }

  private async transcribeDoc(d: Doc, opts: TranscribeOptions) {
    const p = d.project!;
    const job = { cancelled: false, started: false };
    d.tasks.transcribe = {
      label: 'Transcribing',
      progress: -1,
      message: this.docs.some((x) => x.tasks.transcribe) ? 'Waiting for the transcription before this one…' : 'Preparing…',
      cancel: () => {
        job.cancelled = true;
        if (job.started) api.cancelTranscribe();
        else delete d.tasks.transcribe;
      },
    };
    if (this.unloadTimer) clearTimeout(this.unloadTimer);
    try {
      const res = await this.inLane('transcribe', d, async () => {
        if (job.cancelled) return null;
        job.started = true;
        if (d.tasks.transcribe) d.tasks.transcribe.message = 'Preparing…';
        return api.transcribe(p.mediaPath, {
          modelId: opts.modelId,
          language: opts.language,
          prompt: opts.prompt || null,
          maxThreads: this.settings.maxThreads,
          lowPriority: this.settings.lowPriority,
          useGpu: this.settings.useGpu,
          rangeStart: opts.range ? opts.range[0] : null,
          rangeEnd: opts.range ? opts.range[1] : null,
        });
      });
      if (!res || job.cancelled) return;
      const fresh = fromRaw(res.words);
      p.language = res.language ?? opts.language;
      p.modelId = res.modelId;
      d.edit('Transcribe', (old) => {
        let merged: Word[];
        if (opts.range) {
          const [a, b] = opts.range;
          merged = [...old.filter((w) => w.end <= a), ...fresh, ...old.filter((w) => w.start >= b)];
        } else merged = fresh;
        return autoSegment(merged, d.style);
      });
      const speed = res.audioSecs / Math.max(0.01, res.elapsedSecs);
      this.toast('success', `${this.docs.length > 1 ? `${p.name}: transcribed` : 'Transcribed'} ${res.words.length} words in ${res.elapsedSecs.toFixed(1)}s (${speed.toFixed(0)}× realtime)`);
    } catch (e) {
      const m = errMsg(e);
      if (m !== 'cancelled') this.toast('error', this.docs.length > 1 ? `${p.name}: ${m}` : m);
    } finally {
      // a cancelled job that never started may already have been replaced by a new one
      if (job.started) delete d.tasks.transcribe;
      // the speech model takes ~1 GB of RAM: release it once it hasn't been used for a while
      if (this.unloadTimer) clearTimeout(this.unloadTimer);
      this.unloadTimer = setTimeout(() => {
        if (!this.running.transcribe) api.unloadModel().catch(() => {});
      }, 5 * 60_000);
    }
  }
  private unloadTimer: ReturnType<typeof setTimeout> | null = null;

  // ---------------------------------------------------------------- word editing
  idx(id: string) {
    return this.words.findIndex((w) => w.id === id);
  }

  setWordText(id: string, text: string) {
    const parts = text.trim().split(/\s+/).filter(Boolean);
    this.edit('Edit word', (ws) => {
      const i = ws.findIndex((w) => w.id === id);
      if (i < 0) return ws;
      if (parts.length === 0) return this.removeAt(ws, i);
      const repl = parts.length === 1 ? [{ ...ws[i], text: parts[0], overflow: null }] : splitWordTiming(ws[i], parts);
      const out = [...ws.slice(0, i), ...repl, ...ws.slice(i + 1)];
      return reflowLines(out, this.style);
    });
  }

  private removeAt(ws: Word[], i: number): Word[] {
    const w = ws[i];
    const out = [...ws.slice(0, i), ...ws.slice(i + 1)];
    // keep caption boundary on the following word
    if (w.cueBreak && out[i] && !out[i].cueBreak) out[i] = { ...out[i], cueBreak: true, lineBreak: false };
    return reflowLines(out, this.style);
  }

  deleteWords(ids: string[]) {
    this.edit('Delete word', (ws) => {
      let out = ws;
      for (const id of ids) {
        const i = out.findIndex((w) => w.id === id);
        if (i >= 0) out = this.removeAt(out, i);
      }
      return out;
    });
  }

  insertWordAfter(id: string, text = '…') {
    let newIdv = '';
    this.edit('Insert word', (ws) => {
      const i = ws.findIndex((w) => w.id === id);
      if (i < 0) return ws;
      const w = ws[i];
      const next = ws[i + 1];
      const gapEnd = next ? next.start : w.end + 0.4;
      let start = w.end;
      let end = Math.min(gapEnd, w.end + 0.3);
      if (end - start < 0.06) {
        // no gap: share the word's time
        const mid = (w.start + w.end) / 2;
        start = mid;
        end = w.end;
        const left = { ...w, end: mid };
        const nw: Word = { id: (newIdv = newId()), text, start, end };
        return reflowLines([...ws.slice(0, i), left, nw, ...ws.slice(i + 1)], this.style);
      }
      const nw: Word = { id: (newIdv = newId()), text, start, end };
      return reflowLines([...ws.slice(0, i + 1), nw, ...ws.slice(i + 1)], this.style);
    });
    if (newIdv) {
      this.selected = newIdv;
      this.editing = newIdv;
    }
  }

  mergeWithNext(id: string) {
    this.edit('Merge words', (ws) => {
      const i = ws.findIndex((w) => w.id === id);
      if (i < 0 || i >= ws.length - 1) return ws;
      const a = ws[i];
      const b = ws[i + 1];
      const joined = a.text.endsWith('-') ? a.text.slice(0, -1) + b.text : a.text + b.text;
      const m: Word = { ...a, text: joined, end: b.end, overflow: null };
      return reflowLines([...ws.slice(0, i), m, ...ws.slice(i + 2)], this.style);
    });
  }

  /** Start a new caption at this word (user-forced, survives re-flow). */
  splitCaptionAt(id: string) {
    this.edit('Split caption', (ws) =>
      reflowLines(
        ws.map((w) => (w.id === id ? { ...w, cueBreak: true, forceCue: true, forceJoin: false, lineBreak: false, forceLine: false } : w)),
        this.style,
      ),
    );
  }

  /** Merge the caption that starts at `firstId` into the previous one. */
  mergeCaptionUp(firstId: string) {
    this.edit('Merge captions', (ws) =>
      reflowLines(
        ws.map((w) => (w.id === firstId ? { ...w, cueBreak: false, forceCue: false, forceJoin: true } : w)),
        this.style,
      ),
    );
  }

  toggleLineBreak(id: string) {
    this.edit('Line break', (ws) => {
      const out = ws.map((w) => (w.id === id ? { ...w, forceLine: !w.forceLine } : w));
      return reflowLines(out, this.style);
    });
  }

  toggleHidden(ids: string[]) {
    const set = new Set(ids);
    const anyVisible = this.words.some((w) => set.has(w.id) && !w.hidden);
    this.edit(anyVisible ? 'Hide words' : 'Show words', (ws) =>
      reflowLines(
        ws.map((w) => (set.has(w.id) ? { ...w, hidden: anyVisible } : w)),
        this.style,
      ),
    );
  }

  setWordColor(id: string, color: string | null) {
    this.edit('Word colour', (ws) => ws.map((w) => (w.id === id ? { ...w, color } : w)));
  }

  setWordProps(id: string, props: Partial<Word>, label = 'Edit word') {
    this.edit(label, (ws) => reflowLines(ws.map((w) => (w.id === id ? { ...w, ...props } : w)), this.style));
  }

  /** Long-word handling. */
  resolveLongWord(id: string, how: 'shrink' | 'allow') {
    const w = this.words.find((x) => x.id === id);
    if (!w) return;
    if (how === 'shrink') {
      const len = [...w.text].length;
      const scale = Math.max(0.45, Math.min(1, this.style.layout.maxCharsPerLine / len));
      this.setWordProps(id, { overflow: 'shrink', scale: +scale.toFixed(2) }, 'Shrink word');
    } else this.setWordProps(id, { overflow: 'allow' }, 'Allow long word');
  }

  /** Split a word at character position into "first-" + "second" on a new line or new caption. */
  hyphenateWord(id: string, pos: number, into: 'line' | 'caption') {
    this.edit('Split word', (ws) => {
      const i = ws.findIndex((w) => w.id === id);
      if (i < 0) return ws;
      const w = ws[i];
      const chars = [...w.text];
      if (pos <= 0 || pos >= chars.length) return ws;
      const a = chars.slice(0, pos).join('') + '-';
      const b = chars.slice(pos).join('');
      const [wa, wb] = splitWordTiming(w, [a, b]);
      wa.overflow = null;
      wb.overflow = null;
      wa.scale = null;
      wb.scale = null;
      if (into === 'caption') {
        wb.cueBreak = true;
        wb.forceCue = true;
      } else {
        wb.forceLine = true;
      }
      return reflowLines([...ws.slice(0, i), wa, wb, ...ws.slice(i + 1)], this.style);
    });
  }

  setWordTiming(id: string, start: number, end: number, label = 'Retime word') {
    this.edit(label, (ws) => {
      const i = ws.findIndex((w) => w.id === id);
      if (i < 0) return ws;
      const prev = ws[i - 1];
      const next = ws[i + 1];
      let s = Math.max(prev ? prev.start + 0.01 : 0, start);
      let e = Math.max(s + 0.02, end);
      if (next) e = Math.min(e, next.end - 0.01);
      const out = [...ws];
      out[i] = { ...ws[i], start: s, end: e };
      if (prev && prev.end > s) out[i - 1] = { ...prev, end: s };
      if (next && next.start < e) out[i + 1] = { ...next, start: e };
      return out;
    });
  }

  resegment() {
    this.edit('Re-flow captions', (ws) => autoSegment(ws, this.style));
    this.toast('info', 'Captions re-flowed using the current line rules.');
  }

  resetManualBreaks() {
    this.edit('Reset manual breaks', (ws) =>
      autoSegment(
        ws.map((w) => ({ ...w, forceCue: false, forceJoin: false, forceLine: false })),
        this.style,
      ),
    );
  }

  findReplace(find: string, replace: string, opts: { caseSensitive: boolean; wholeWord: boolean; regex?: boolean }): number {
    if (!find) return 0;
    const esc = opts.regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // "whole word" = not inside a longer word; punctuation around it (Sonoslautsprecher,) is fine
    let re: RegExp;
    try {
      re = new RegExp(opts.wholeWord ? `(?<![\\p{L}\\p{N}])(?:${esc})(?![\\p{L}\\p{N}])` : esc, (opts.caseSensitive ? 'g' : 'gi') + 'u');
    } catch (e) {
      this.toast('error', 'Invalid pattern: ' + errMsg(e));
      return 0;
    }
    let count = 0;
    const next = this.words.map((w) => {
      re.lastIndex = 0;
      if (!re.test(w.text)) return w;
      re.lastIndex = 0;
      count++;
      return { ...w, text: w.text.replace(re, replace) };
    });
    if (count) {
      this.edit('Find & replace', () => {
        // replacements may contain spaces -> split into words
        const out: Word[] = [];
        for (const w of next) {
          const parts = w.text.trim().split(/\s+/).filter(Boolean);
          if (parts.length === 0) continue;
          if (parts.length === 1) out.push(w);
          else out.push(...splitWordTiming(w, parts));
        }
        return reflowLines(out, this.style);
      });
    }
    return count;
  }

  // ---------------------------------------------------------------- cuts
  async detectCuts(d: Doc = this.doc): Promise<number[] | null> {
    const p = d.project;
    if (!p?.media?.has_video) {
      this.toast('info', 'Scene detection needs a video.');
      return null;
    }
    if (d.tasks.scenes) return null;
    d.tasks.scenes = { label: 'Detecting cuts', progress: -1, message: '' };
    try {
      const path = p.mediaPath;
      const duration = p.media.duration;
      const cuts = await this.inLane('scenes', d, () => api.detectScenes(path, duration, this.settings.sceneThreshold, this.settings.lowPriority));
      if (p.mediaPath !== path) return null;
      p.cuts = cuts;
      d.touch();
      return cuts;
    } catch (e) {
      this.toast('error', errMsg(e));
      return null;
    } finally {
      delete d.tasks.scenes;
    }
  }

  async snapToCuts() {
    const d = this.doc;
    const p = d.project;
    if (!p) return;
    const cuts = p.cuts ?? (await this.detectCuts(d));
    if (!cuts) return;
    if (!cuts.length) {
      this.toast('info', 'No cuts were found in this video.');
      return;
    }
    const tol = this.settings.snapFrames / d.fps + 1e-4;
    const res = snapToCuts(d.words, cuts, tol, this.settings.snapCaptionEnds);
    if (!res.changed) {
      this.toast('info', `Found ${cuts.length} cuts. No word was within ${this.settings.snapFrames} frame(s) of one.`);
      return;
    }
    d.edit('Snap to cuts', () => res.words);
    this.toast('success', `Snapped ${res.changed} timing(s) to ${cuts.length} detected cuts.`, { label: 'Undo', run: () => d.undo() });
  }

  // ---------------------------------------------------------------- presets
  applyPreset(p: Preset) {
    this.style = cloneStyle(p.style);
    if (this.project) this.project.presetId = p.id;
  }

  private persistPresets() {
    api.dataWrite('presets.json', JSON.stringify(this.userPresets, null, 2)).catch((e) => this.toast('error', errMsg(e)));
  }

  savePresetAs(name: string) {
    const p: Preset = { id: newId(), name: name.trim() || 'My preset', style: cloneStyle(this.style) };
    this.userPresets = [...this.userPresets, p];
    if (this.project) this.project.presetId = p.id;
    this.persistPresets();
    this.toast('success', `Saved preset “${p.name}”`);
  }

  updatePreset(id: string) {
    this.userPresets = this.userPresets.map((p) => (p.id === id ? { ...p, style: cloneStyle(this.style) } : p));
    this.persistPresets();
    this.toast('success', 'Preset updated');
  }

  renamePreset(id: string, name: string) {
    this.userPresets = this.userPresets.map((p) => (p.id === id ? { ...p, name } : p));
    this.persistPresets();
  }

  deletePreset(id: string) {
    this.userPresets = this.userPresets.filter((p) => p.id !== id);
    for (const d of this.docs) if (d.project?.presetId === id) d.project.presetId = null;
    this.persistPresets();
  }

  async exportPreset(id: string) {
    const p = this.allPresets.find((x) => x.id === id);
    if (!p) return;
    const f = await saveDialog({ defaultPath: `${p.name}.capsmith-preset.json`, filters: [{ name: 'Capsmith preset', extensions: ['json'] }] });
    if (!f) return;
    await api.writeText(f, JSON.stringify({ capsmithPreset: 1, name: p.name, style: p.style }, null, 2));
    this.toast('success', 'Preset exported');
  }

  async importPreset() {
    const f = await openDialog({ filters: [{ name: 'Capsmith preset', extensions: ['json'] }] });
    if (typeof f !== 'string') return;
    try {
      const j = JSON.parse(await api.readText(f));
      if (!j.style) throw new Error('not a Capsmith preset');
      const p: Preset = { id: newId(), name: j.name ?? 'Imported preset', style: normalizeStyle(j.style) };
      this.userPresets = [...this.userPresets, p];
      this.persistPresets();
      this.toast('success', `Imported “${p.name}”`);
    } catch (e) {
      this.toast('error', 'Import failed: ' + errMsg(e));
    }
  }

  presetModified = $derived.by(() => {
    const id = this.project?.presetId;
    const p = this.allPresets.find((x) => x.id === id);
    if (!p) return false;
    return JSON.stringify(p.style) !== JSON.stringify(this.style);
  });

  // ---------------------------------------------------------------- playback
  /** target of a seek that has to wait for the running one */
  pendingSeek: number | null = null;

  seek(t: number) {
    const d = this.duration || Infinity;
    const tt = Math.max(0, Math.min(d, t));
    if (!Number.isFinite(tt)) return;
    this.time = tt;
    const v = this.liveVideo();
    // being (re-)opened: the player jumps to doc.time once the file is ready
    if (!v || v.error || v.readyState === 0) return;
    // One seek at a time. Dragging the playhead asks for a new position on every mouse move;
    // piling those up is what used to break the WebView's file reader.
    if (v.seeking) this.pendingSeek = tt;
    else v.currentTime = tt;
  }
  /** Called by the player when a seek has finished: jump to where the playhead is by now. */
  flushSeek() {
    const t = this.pendingSeek;
    this.pendingSeek = null;
    const v = this.liveVideo();
    if (t !== null && v && !v.error && v.readyState > 0 && Math.abs(v.currentTime - t) > 1e-4) v.currentTime = t;
  }
  /** the visible player's video element (guards against a stale reference) */
  private liveVideo(): HTMLVideoElement | null {
    const v = this.video;
    if (v && v.isConnected) return v;
    const d = document.querySelector('video');
    if (d) this.video = d;
    return d;
  }
  togglePlay() {
    const v = this.liveVideo();
    diag(`togglePlay (${v ? videoState(v) : 'no video element'})`);
    if (!v) return;
    if (v.error) {
      // the player is being re-opened: start as soon as it's back
      this.doc.resumePlay = true;
      return;
    }
    if (v.paused) {
      if (v.ended) v.currentTime = 0;
      v.play().catch((e) => diag(`play() rejected: ${e?.name ?? ''} ${e?.message ?? e} readyState=${v.readyState}`));
    } else v.pause();
  }
  pause() {
    const v = this.liveVideo();
    if (v && !v.paused) v.pause();
  }
  stepFrames(n: number) {
    this.video?.pause();
    this.seek(this.time + n / this.fps);
  }
}

export const store = new Store();
