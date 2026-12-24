// ---------------------------------------------------------------- backend types

export interface MediaInfo {
  path: string;
  container: string;
  duration: number;
  start_time: number;
  size_bytes: number;
  /** last-modified time (ms since epoch); older projects lack it */
  mtime_ms?: number;
  has_video: boolean;
  has_audio: boolean;
  width: number;
  height: number;
  rotation: number;
  fps: number;
  fps_num: number;
  fps_den: number;
  video_codec: string | null;
  video_profile: string | null;
  pix_fmt: string | null;
  video_bitrate: number | null;
  color_primaries: string | null;
  color_transfer: string | null;
  color_space: string | null;
  color_range: string | null;
  audio_codec: string | null;
  audio_bitrate: number | null;
  audio_channels: number | null;
  audio_sample_rate: number | null;
  overall_bitrate: number | null;
  is_hdr: boolean;
}

export interface FfmpegStatus {
  found: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  version: string | null;
  source: 'bundled' | 'system' | null;
  has_nvenc: boolean;
}

export interface ModelStatus {
  id: string;
  name: string;
  engine: 'parakeet' | 'whisper';
  description: string;
  strengths: string[];
  languages: string;
  recommended: boolean;
  size_bytes: number;
  installed: boolean;
  path: string;
}

export interface DownloadProgress {
  id: string;
  file: string;
  downloaded: number;
  total: number;
  done: boolean;
  error: string | null;
}

export interface HwStats {
  cpu: number;
  cores: number;
  ramUsed: number;
  ramTotal: number;
  appRam: number;
  gpu: { name: string; util: number; vramUsed: number; vramTotal: number; temp: number | null } | null;
}

export interface RawWord {
  text: string;
  start: number;
  end: number;
  conf: number | null;
}

export interface TranscribeResult {
  words: RawWord[];
  language: string | null;
  modelId: string;
  engine: string;
  elapsedSecs: number;
  audioSecs: number;
}

export interface FontFamily {
  family: string;
  weights: number[];
  italic: boolean;
}

// ---------------------------------------------------------------- transcript model

export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
  conf?: number | null;
  /** a caption starts at this word */
  cueBreak?: boolean;
  /** a new line starts at this word (inside a caption) */
  lineBreak?: boolean;
  /** user forced the caption break here: kept when captions are re-flowed */
  forceCue?: boolean;
  /** user merged this word into the previous caption: no automatic caption break here */
  forceJoin?: boolean;
  /** user forced the line break here */
  forceLine?: boolean;
  /** not shown in subtitles (still in the transcript) */
  hidden?: boolean;
  /** keep this word's punctuation even when "Hide punctuation" is on */
  keepPunct?: boolean;
  /** per-word colour override */
  color?: string | null;
  /** per-word size multiplier (e.g. to shrink a long compound word) */
  scale?: number | null;
  /** long-word handling chosen by the user: 'shrink' | 'allow' */
  overflow?: 'shrink' | 'allow' | null;
}

export interface Caption {
  id: string;
  index: number;
  words: Word[]; // visible words only
  lines: Word[][];
  start: number;
  end: number;
  /** index of first word of this caption in the full words array */
  firstIndex: number;
  lastIndex: number;
}

// ---------------------------------------------------------------- style

export type HighlightMode = 'none' | 'color' | 'box' | 'underline';
export type CaptionAnim = 'none' | 'pop' | 'fade' | 'slide' | 'zoom';
export type WordAnim = 'none' | 'pop' | 'fade' | 'rise';
/** how the highlight box behind the spoken word moves */
export type BoxAnim = 'none' | 'slide' | 'pop';
export type SharpS = 'keep' | 'capital' | 'ss';

export interface Style {
  layout: {
    maxCharsPerLine: number;
    maxLines: number;
    /** 0 = no limit */
    maxWordsPerCaption: number;
    /** start a new caption after a pause this long (s). 0 = off */
    pauseSplit: number;
    maxDuration: number;
    minDuration: number;
    breakOnSentence: boolean;
    breakOnComma: boolean;
    /** keep a caption on screen until the next one if the gap is shorter than this (s) */
    gapFill: number;
    /** keep every caption on screen until the next one starts (no gaps at all) */
    closeGaps: boolean;
    balanceLines: boolean;
  };
  text: {
    font: string;
    weight: number;
    italic: boolean;
    /** px on a 1080 px reference (shorter frame side) */
    size: number;
    uppercase: boolean;
    /** what UPPERCASE does with ß: keep it (default), the capital letter ẞ, or SS */
    sharpS: SharpS;
    removePunctuation: boolean;
    letterSpacing: number; // em
    lineHeight: number;
    color: string;
    align: 'left' | 'center' | 'right';
  };
  outline: { enabled: boolean; color: string; width: number };
  shadow: { enabled: boolean; color: string; opacity: number; blur: number; x: number; y: number };
  box: {
    enabled: boolean;
    color: string;
    opacity: number;
    paddingX: number;
    paddingY: number;
    radius: number;
    mode: 'caption' | 'line';
  };
  position: { x: number; y: number; maxWidth: number };
  highlight: {
    mode: HighlightMode;
    color: string;
    textColor: string;
    boxColor: string;
    boxRadius: number;
    boxPadding: number;
    scale: number;
    boxAnim: BoxAnim;
    /** @deprecated replaced by boxAnim; still read from older projects/presets */
    slide?: boolean;
  };
  words: {
    reveal: 'all' | 'progressive';
    upcomingOpacity: number;
    pastColor: string | null;
  };
  animation: {
    caption: CaptionAnim;
    captionDuration: number;
    word: WordAnim;
    wordDuration: number;
    /** fade a caption out over this many frames when nothing follows it right away (0 = cut) */
    exitFrames: number;
  };
}

export interface Preset {
  id: string;
  name: string;
  builtin?: boolean;
  description?: string;
  style: Style;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  filePath: string | null;
  mediaPath: string;
  previewPath: string | null;
  media: MediaInfo | null;
  canvas: { width: number; height: number };
  words: Word[];
  style: Style;
  presetId: string | null;
  cuts: number[] | null;
  language: string | null;
  modelId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Settings {
  mode: 'simple' | 'advanced';
  language: string;
  modelId: string | null;
  maxThreads: number; // 0 = all
  lowPriority: boolean;
  useGpu: boolean;
  encoder: 'cpu' | 'nvenc';
  showHw: boolean;
  hwExpanded: boolean;
  snapFrames: number;
  snapCaptionEnds: boolean;
  sceneThreshold: number;
  vocabulary: string;
  followPlayhead: boolean;
  /** interface accent colour (not used for subtitles) */
  accent: string;
  /** player volume 0..1 and mute, remembered between sessions */
  volume: number;
  muted: boolean;
  safeArea: 'none' | 'tiktok' | 'reels' | 'shorts' | 'all';
  leftWidth: number;
  rightWidth: number;
  timelineHeight: number;
  /** bulk export: added to each video's file name */
  bulkSuffix: string;
  /** bulk export: target folder; null = next to each original video */
  bulkFolder: string | null;
}

export interface RecentProject {
  path: string;
  name: string;
  mediaPath: string;
  updatedAt: number;
}
