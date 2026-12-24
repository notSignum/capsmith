// One open project (= one tab). Everything that belongs to a single project lives here, so several
// can be open at once and background work (transcription, waveform, proxies...) always reports to
// the project it was started for, no matter which tab is in front.

import { cloneStyle, defaultStyle } from './presets';
import { autoSegment, deriveCaptions, findIssues, newId, wordAt } from './segment';
import type { Project, Style, Word } from './types';

interface Snapshot {
  words: Word[];
  style: string;
  label: string;
}

export interface Task {
  label: string;
  progress: number;
  message: string;
  cancel?: () => void;
}

/** Bumped when a font finishes loading: cached text measurements are stale then. */
export const fonts = $state({ epoch: 0 });

const AUTOSAVE_DELAY = 2500;

export class Doc {
  /** tab id (not the project id: that one is stored in the file) */
  readonly id = newId();
  /** called when there is something to autosave */
  private readonly onSave: (d: Doc) => void;

  project = $state<Project | null>(null);
  words = $state.raw<Word[]>([]);
  style = $state<Style>(defaultStyle());
  time = $state(0);
  selected = $state<string | null>(null);
  editing = $state<string | null>(null);
  peaks = $state.raw<{ data: number[]; perSec: number } | null>(null);
  frameTimes = $state.raw<number[] | null>(null);
  tasks = $state<Record<string, Task>>({});

  /** changes that are not in the user's own .capsmith file yet */
  dirty = $state(false);
  /** changes that are not autosaved yet */
  unsaved = false;
  /** counts changes, to notice edits made while a save was running */
  rev = 0;
  /** autosave file this project currently occupies */
  slot: string | null = null;
  saveFailed = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  /** bumped to make the player re-open the media file */
  mediaReload = $state(0);
  /** the media file could not be played even after retrying */
  mediaFailed = $state(false);
  mediaRetries = 0;
  /** times of recent automatic player recoveries */
  recoveries: number[] = [];
  /** continue playing once the media has been re-opened */
  resumePlay = false;

  /** view state kept while the tab is in the background */
  view: { pps: number; scroll: number; transcriptTop: number; fitted: boolean } = { pps: 80, scroll: 0, transcriptTop: 0, fitted: false };

  // ---------------------------------------------------------------- derived
  styleKey = $derived(JSON.stringify(this.style) + '#' + fonts.epoch);
  captions = $derived(deriveCaptions(this.words, this.style));
  issues = $derived(findIssues(this.words, this.style));
  frameW = $derived(this.project?.media?.has_video ? this.project.media.width : (this.project?.canvas.width ?? 1080));
  frameH = $derived(this.project?.media?.has_video ? this.project.media.height : (this.project?.canvas.height ?? 1920));
  fps = $derived(this.project?.media?.fps && this.project.media.fps > 0 ? this.project.media.fps : 30);
  duration = $derived(this.project?.media?.duration ?? 0);
  activeWordId = $derived.by(() => {
    const w = this.words[wordAt(this.words, this.time)];
    return w && this.time <= w.end + 0.3 ? w.id : null;
  });

  constructor(project: Project | null, words: Word[], style: Style, onSave: (d: Doc) => void) {
    this.onSave = onSave;
    this.project = project;
    this.words = words;
    this.style = style;
    this.stableStyle = JSON.stringify(style);
    this.lastLayoutKey = this.layoutKey();
  }

  // ---------------------------------------------------------------- history
  private history: Snapshot[] = [];
  private future: Snapshot[] = [];
  canUndo = $state(false);
  canRedo = $state(false);
  private styleTimer: ReturnType<typeof setTimeout> | null = null;
  private stableStyle: string;
  private lastLayoutKey: string;

  get undoDepth() {
    return this.history.length;
  }

  private push(words: Word[], label: string) {
    this.history.push({ words, style: this.stableStyle, label });
    if (this.history.length > 300) this.history.shift();
    this.future = [];
  }

  /** Apply an edit to the words with undo support. */
  edit(label: string, fn: (w: Word[]) => Word[]) {
    this.flushStyle();
    this.push(this.words, label);
    this.words = fn(this.words);
    this.afterChange();
  }

  private afterChange() {
    this.canUndo = this.history.length > 0;
    this.canRedo = this.future.length > 0;
    this.touch();
  }

  /** Called whenever the style may have changed: groups undo steps, re-flows on new line rules. */
  onStyleChanged(key: string) {
    if (key === this.stableStyle) return;
    if (!this.styleTimer) this.push(this.words, 'Style'); // start of a group: remember the state before it
    else clearTimeout(this.styleTimer);
    this.styleTimer = setTimeout(() => this.flushStyle(), 600);
    const lk = this.layoutKey();
    if (lk !== this.lastLayoutKey) {
      this.lastLayoutKey = lk;
      if (this.words.length) this.words = autoSegment(this.words, this.style);
    }
    this.afterChange();
  }

  /** End the current group of style changes (they become one undo step). */
  flushStyle() {
    if (this.styleTimer) {
      clearTimeout(this.styleTimer);
      this.styleTimer = null;
    }
    this.stableStyle = JSON.stringify(this.style);
  }

  private layoutKey() {
    const s = this.style;
    return JSON.stringify([s.layout, s.text.uppercase, s.text.sharpS, s.text.removePunctuation]);
  }

  private restore(snap: Snapshot) {
    this.words = snap.words;
    if (snap.style !== this.stableStyle) this.style = JSON.parse(snap.style);
    this.stableStyle = snap.style;
    this.lastLayoutKey = this.layoutKey();
  }

  undo() {
    this.flushStyle();
    const s = this.history.pop();
    if (!s) return;
    this.future.push({ words: this.words, style: this.stableStyle, label: s.label });
    this.restore(s);
    this.afterChange();
  }

  redo() {
    this.flushStyle();
    const s = this.future.pop();
    if (!s) return;
    this.history.push({ words: this.words, style: this.stableStyle, label: s.label });
    this.restore(s);
    this.afterChange();
  }

  // live (no history) changes while dragging in the timeline; commitDrag() makes one undo step
  private dragBase: Word[] | null = null;
  beginDrag() {
    this.flushStyle();
    this.dragBase = this.words;
  }
  dragWords(fn: (w: Word[]) => Word[]) {
    if (this.dragBase) this.words = fn(this.dragBase);
  }
  commitDrag(label: string) {
    const base = this.dragBase;
    this.dragBase = null;
    if (!base || base === this.words) return;
    this.push(base, label);
    this.afterChange();
  }

  // ---------------------------------------------------------------- saving
  /** Something worth saving changed. */
  touch() {
    this.dirty = true;
    this.unsaved = true;
    this.rev++;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.onSave(this), AUTOSAVE_DELAY);
  }

  stopSaveTimer() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  serialize(): string {
    const p = $state.snapshot(this.project!) as Project;
    const out: Project = { ...p, previewPath: null, words: this.words, style: cloneStyle(this.style), updatedAt: Date.now() };
    return JSON.stringify(out);
  }
}
