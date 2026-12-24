import type { Preset, Style } from './types';

export function defaultStyle(): Style {
  return {
    layout: {
      maxCharsPerLine: 14,
      maxLines: 2,
      maxWordsPerCaption: 3,
      pauseSplit: 0.4,
      maxDuration: 4,
      minDuration: 0.3,
      breakOnSentence: true,
      breakOnComma: true,
      gapFill: 0.3,
      closeGaps: false,
      balanceLines: true,
    },
    text: {
      font: 'Montserrat',
      weight: 900,
      italic: false,
      size: 86,
      uppercase: true,
      sharpS: 'keep',
      removePunctuation: true,
      letterSpacing: -0.005,
      lineHeight: 1.08,
      color: '#FFFFFF',
      align: 'center',
    },
    outline: { enabled: true, color: '#000000', width: 8 },
    shadow: { enabled: true, color: '#000000', opacity: 0.5, blur: 12, x: 0, y: 6 },
    box: { enabled: false, color: '#000000', opacity: 0.6, paddingX: 22, paddingY: 10, radius: 14, mode: 'line' },
    // 0.76 keeps a centred caption clear of the right-hand button column on TikTok/Reels/Shorts
    position: { x: 0.5, y: 0.68, maxWidth: 0.76 },
    highlight: {
      mode: 'color',
      color: '#FFE14D',
      textColor: '#FFFFFF',
      boxColor: '#7C5CFF',
      boxRadius: 14,
      boxPadding: 10,
      scale: 1.1,
      boxAnim: 'slide',
    },
    words: { reveal: 'all', upcomingOpacity: 1, pastColor: null },
    animation: { caption: 'pop', captionDuration: 0.16, word: 'none', wordDuration: 0.12, exitFrames: 0 },
  };
}

function preset(id: string, name: string, description: string, patch: (s: Style) => void): Preset {
  const s = defaultStyle();
  patch(s);
  return { id, name, description, builtin: true, style: s };
}

export const BUILTIN_PRESETS: Preset[] = [
  preset('bold-pop', 'Bold Pop', 'Chunky uppercase, the spoken word turns yellow and pops.', () => {}),
  preset('highlight-box', 'Highlight Box', 'A coloured box slides behind the word being spoken.', (s) => {
    s.text.font = 'Poppins';
    s.text.weight = 800;
    s.text.size = 78;
    s.text.uppercase = false;
    s.text.lineHeight = 1.3;
    s.layout.maxWordsPerCaption = 4;
    s.layout.maxCharsPerLine = 18;
    s.outline.enabled = false;
    s.shadow = { enabled: true, color: '#000000', opacity: 0.6, blur: 18, x: 0, y: 6 };
    s.highlight = { ...s.highlight, mode: 'box', boxColor: '#7C5CFF', textColor: '#FFFFFF', boxRadius: 14, boxPadding: 12, scale: 1.0, boxAnim: 'slide' };
    s.animation = { caption: 'pop', captionDuration: 0.14, word: 'none', wordDuration: 0.12, exitFrames: 0 };
  }),
  preset('one-word', 'One Word', 'A single big word at a time, punchy pop-in.', (s) => {
    s.text.font = 'Anton';
    s.text.weight = 400;
    s.text.size = 140;
    s.text.letterSpacing = 0.01;
    s.text.lineHeight = 1.0;
    s.layout.maxWordsPerCaption = 1;
    // single words never wrap; very long ones are shrunk to fit the width automatically
    s.layout.maxCharsPerLine = 24;
    s.layout.maxLines = 1;
    s.layout.gapFill = 0.15;
    s.outline.width = 9;
    s.position.y = 0.55;
    s.highlight = { ...s.highlight, mode: 'none', scale: 1 };
    s.animation = { caption: 'pop', captionDuration: 0.13, word: 'none', wordDuration: 0.12, exitFrames: 0 };
  }),
  preset('karaoke-reveal', 'Word Reveal', 'Words appear one by one as they are spoken.', (s) => {
    s.text.weight = 800;
    s.text.size = 76;
    s.text.lineHeight = 1.12;
    s.layout.maxWordsPerCaption = 6;
    s.layout.maxCharsPerLine = 16;
    s.highlight = { ...s.highlight, mode: 'color', color: '#4DFFB4', scale: 1.0 };
    s.words.reveal = 'progressive';
    s.animation = { caption: 'none', captionDuration: 0.12, word: 'rise', wordDuration: 0.14, exitFrames: 0 };
  }),
  preset('clean-minimal', 'Clean Minimal', 'Sentence case, soft shadow, upcoming words dimmed.', (s) => {
    s.text.font = 'Inter';
    s.text.weight = 700;
    s.text.size = 60;
    s.text.uppercase = false;
    s.text.removePunctuation = false;
    s.text.lineHeight = 1.22;
    s.position.y = 0.74;
    s.layout.maxWordsPerCaption = 0;
    s.layout.maxCharsPerLine = 26;
    s.layout.pauseSplit = 0.6;
    s.outline.enabled = false;
    s.shadow = { enabled: true, color: '#000000', opacity: 0.7, blur: 16, x: 0, y: 3 };
    s.highlight = { ...s.highlight, mode: 'none', scale: 1 };
    s.words.upcomingOpacity = 0.45;
    s.animation = { caption: 'fade', captionDuration: 0.15, word: 'none', wordDuration: 0.12, exitFrames: 0 };
  }),
  preset('boxed', 'Boxed', 'Dark text on white rounded boxes, like native app captions.', (s) => {
    s.text.font = 'Poppins';
    s.text.weight = 600;
    s.text.size = 58;
    s.text.uppercase = false;
    s.text.removePunctuation = false;
    s.text.color = '#111111';
    s.text.lineHeight = 1.24;
    s.text.letterSpacing = 0;
    s.position.y = 0.72;
    s.layout.maxWordsPerCaption = 0;
    s.layout.maxCharsPerLine = 24;
    s.layout.pauseSplit = 0.6;
    s.outline.enabled = false;
    s.shadow.enabled = false;
    s.box = { enabled: true, color: '#FFFFFF', opacity: 1, paddingX: 22, paddingY: 11, radius: 14, mode: 'line' };
    s.highlight = { ...s.highlight, mode: 'none', scale: 1 };
    s.animation = { caption: 'fade', captionDuration: 0.12, word: 'none', wordDuration: 0.12, exitFrames: 0 };
  }),
  preset('classic', 'Classic Subtitles', 'Proper long-form subtitles: 2 lines, 42 characters, no effects.', (s) => {
    s.text.font = 'Inter';
    s.text.weight = 600;
    s.text.size = 46;
    s.text.uppercase = false;
    s.text.removePunctuation = false;
    s.text.letterSpacing = 0;
    s.text.lineHeight = 1.32;
    s.layout = {
      maxCharsPerLine: 42,
      maxLines: 2,
      maxWordsPerCaption: 0,
      pauseSplit: 0.9,
      maxDuration: 7,
      minDuration: 1.0,
      breakOnSentence: true,
      breakOnComma: false,
      gapFill: 0.7,
      closeGaps: false,
      balanceLines: true,
    };
    s.outline = { enabled: true, color: '#000000', width: 3 };
    s.shadow = { enabled: true, color: '#000000', opacity: 0.6, blur: 6, x: 0, y: 2 };
    s.position = { x: 0.5, y: 0.88, maxWidth: 0.9 };
    s.highlight = { ...s.highlight, mode: 'none', scale: 1 };
    s.animation = { caption: 'none', captionDuration: 0.1, word: 'none', wordDuration: 0.1, exitFrames: 0 };
  }),
  preset('classic-box', 'Classic Boxed', 'Long-form subtitles on a translucent black band.', (s) => {
    s.text.font = 'Inter';
    s.text.weight = 500;
    s.text.size = 44;
    s.text.uppercase = false;
    s.text.removePunctuation = false;
    s.text.letterSpacing = 0;
    s.text.lineHeight = 1.42;
    s.layout = {
      maxCharsPerLine: 42,
      maxLines: 2,
      maxWordsPerCaption: 0,
      pauseSplit: 0.9,
      maxDuration: 7,
      minDuration: 1.0,
      breakOnSentence: true,
      breakOnComma: false,
      gapFill: 0.7,
      closeGaps: false,
      balanceLines: true,
    };
    s.outline.enabled = false;
    s.shadow.enabled = false;
    s.box = { enabled: true, color: '#000000', opacity: 0.62, paddingX: 14, paddingY: 9, radius: 4, mode: 'line' };
    s.position = { x: 0.5, y: 0.88, maxWidth: 0.9 };
    s.highlight = { ...s.highlight, mode: 'none', scale: 1 };
    s.animation = { caption: 'none', captionDuration: 0.1, word: 'none', wordDuration: 0.1, exitFrames: 0 };
  }),
];

export const BUNDLED_FONTS = ['Montserrat', 'Poppins', 'Inter', 'Anton', 'Bebas Neue'];

/** Deep-merge a possibly older/partial style over the defaults so new fields always exist. */
export function normalizeStyle(s: Partial<Style> | undefined | null): Style {
  const d = defaultStyle();
  if (!s) return d;
  const out: any = structuredClone(d);
  for (const k of Object.keys(d) as (keyof Style)[]) {
    const v = (s as any)[k];
    if (v && typeof v === 'object') out[k] = { ...(d as any)[k], ...v };
  }
  // older styles had a slide on/off toggle instead of the box animation choice
  const hl = (s as any).highlight;
  if (hl && hl.boxAnim == null && typeof hl.slide === 'boolean') out.highlight.boxAnim = hl.slide ? 'slide' : 'none';
  delete out.highlight.slide;
  return out as Style;
}

export function cloneStyle(s: Style): Style {
  // works for Svelte state proxies too
  return JSON.parse(JSON.stringify(s));
}
