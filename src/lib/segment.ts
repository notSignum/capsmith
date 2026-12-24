import type { Caption, SharpS, Style, Word } from './types';

let idCounter = 0;
export function newId(): string {
  idCounter = (idCounter + 1) % 1e9;
  return Math.random().toString(36).slice(2, 8) + idCounter.toString(36);
}

// Punctuation that "remove punctuation" strips. Apostrophes inside words (don't, geht's) and
// hyphens inside compounds are kept; numbers like 3.5 / 1,000 keep their separators.
const PUNCT_RE = /[.,!?;:…"“”„‚‘’«»()\[\]{}¿¡]/g;

export function isPunctChar(ch: string, prev: string, next: string): boolean {
  if (ch === "'" || ch === '’') {
    // keep in-word apostrophes
    return !(/\p{L}/u.test(prev) && /\p{L}/u.test(next));
  }
  if (ch === '-' || ch === '–' || ch === '—') {
    // strip dangling dashes but keep compound hyphens (and trailing hyphens of split words)
    return ch !== '-' && !(/\p{L}/u.test(prev) && /\p{L}/u.test(next));
  }
  if ((ch === '.' || ch === ',') && /\d/.test(prev) && /\d/.test(next)) return false;
  PUNCT_RE.lastIndex = 0;
  return PUNCT_RE.test(ch);
}

/** Splits text into [segment, isPunct] runs, used by the editor to colour punctuation. */
export function punctRuns(text: string): { t: string; p: boolean }[] {
  const chars = [...text];
  const runs: { t: string; p: boolean }[] = [];
  chars.forEach((c, i) => {
    const p = isPunctChar(c, chars[i - 1] ?? '', chars[i + 1] ?? '');
    const last = runs[runs.length - 1];
    if (last && last.p === p) last.t += c;
    else runs.push({ t: c, p });
  });
  return runs;
}

export function stripPunct(text: string): string {
  return punctRuns(text)
    .filter((r) => !r.p)
    .map((r) => r.t)
    .join('');
}

/**
 * Uppercase for captions. JavaScript turns ß into "SS"; most fonts have no real capital ẞ and
 * German doesn't need one, so ß stays as it is unless the style asks for something else.
 */
export function upperText(text: string, sharpS: SharpS = 'keep'): string {
  const sub = sharpS === 'capital' ? 'ẞ' : sharpS === 'ss' ? 'SS' : 'ß';
  return text.replace(/[^ßẞ]+/g, (t) => t.toLocaleUpperCase()).replace(/[ßẞ]/g, sub);
}

export function displayText(w: Word, style: Style): string {
  let t = w.text;
  if (style.text.removePunctuation && !w.keepPunct) t = stripPunct(t);
  if (style.text.uppercase) t = upperText(t, style.text.sharpS);
  return t;
}

function endsSentence(text: string) {
  return /[.!?…]["”»’)]*$/.test(text);
}
function endsClause(text: string) {
  return /[,;:–—]["”»’)]*$/.test(text);
}

/** Visible length of a word for the character limit (uses the text as displayed). */
function wlen(w: Word, style: Style) {
  return [...displayText(w, style)].length;
}

/** Split words of one caption into lines given the char limit. */
export function layoutLines(words: Word[], style: Style): Word[][] {
  const max = Math.max(1, style.layout.maxCharsPerLine);
  if (words.length === 0) return [];
  const lens = words.map((w) => wlen(w, style));
  const total = lens.reduce((a, b) => a + b, 0) + (words.length - 1);

  // forced line breaks first
  const groups: Word[][] = [[]];
  words.forEach((w, i) => {
    if (i > 0 && w.forceLine) groups.push([]);
    groups[groups.length - 1].push(w);
  });
  if (groups.length > 1) return groups.flatMap((g) => greedy(g, lens, words, max));

  if (total <= max) return [words];
  if (style.layout.balanceLines && style.layout.maxLines >= 2) {
    // try the best 2-line split if it fits
    let best = -1;
    let bestScore = Infinity;
    let left = 0;
    for (let i = 0; i < words.length - 1; i++) {
      left += lens[i] + (i > 0 ? 1 : 0);
      const right = total - left - 1;
      if (left > max || right > max) continue;
      let score = Math.abs(left - right);
      if (endsClause(words[i].text) || endsSentence(words[i].text)) score -= 6; // prefer breaking at punctuation
      if (left > right) score += 1; // subtitle convention: when uneven, the bottom line is the longer one
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0) return [words.slice(0, best + 1), words.slice(best + 1)];
  }
  return greedy(words, lens, words, max);
}

function greedy(group: Word[], lens: number[], all: Word[], max: number): Word[][] {
  const lines: Word[][] = [];
  let cur: Word[] = [];
  let curLen = 0;
  for (const w of group) {
    const l = lens[all.indexOf(w)];
    if (cur.length && curLen + 1 + l > max) {
      lines.push(cur);
      cur = [];
      curLen = 0;
    }
    curLen += (cur.length ? 1 : 0) + l;
    cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

/**
 * Re-flows the transcript into captions using the style's layout rules.
 * Breaks the user forced (forceCue/forceLine) are kept.
 */
export function autoSegment(words: Word[], style: Style): Word[] {
  const L = style.layout;
  const out = words.map((w) => ({ ...w, cueBreak: false, lineBreak: false }));
  let cap: Word[] = [];
  const visible = (w: Word) => !w.hidden;

  const fits = (candidate: Word[]) => {
    const vis = candidate.filter(visible);
    if (L.maxWordsPerCaption > 0 && vis.length > L.maxWordsPerCaption) return false;
    const lines = layoutLines(vis, style);
    if (lines.length > Math.max(1, L.maxLines)) {
      // a single over-long word is allowed to stand alone (it'll be flagged/shrunk)
      return vis.length <= 1;
    }
    return true;
  };

  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    let brk = cap.length === 0;
    if (!brk) {
      const prev = cap[cap.length - 1];
      const capVis = cap.filter(visible);
      const gap = w.start - prev.end;
      if (w.forceCue) brk = true;
      else if (w.forceJoin) brk = false;
      else if (L.pauseSplit > 0 && gap >= L.pauseSplit) brk = true;
      else if (L.breakOnSentence && endsSentence(prev.text) && capVis.length > 0) brk = true;
      else if (cap.length && w.end - cap[0].start > L.maxDuration) brk = true;
      else if (!fits([...cap, w])) brk = true;
      else if (L.breakOnComma && endsClause(prev.text)) {
        // break at a comma if the caption is already reasonably full
        const chars = capVis.reduce((a, x) => a + wlen(x, style) + 1, 0);
        const cap1 = L.maxCharsPerLine * Math.max(1, L.maxLines);
        const wordsFull = L.maxWordsPerCaption > 0 && capVis.length >= Math.ceil(L.maxWordsPerCaption / 2);
        if (chars >= cap1 * 0.45 || wordsFull) brk = true;
      }
    }
    if (brk) {
      if (cap.length) markLines(cap, style);
      cap = [];
      w.cueBreak = true;
    }
    cap.push(w);
  }
  if (cap.length) markLines(cap, style);
  return out;
}

function markLines(cap: Word[], style: Style) {
  const vis = cap.filter((w) => !w.hidden);
  const lines = layoutLines(vis, style);
  for (let i = 1; i < lines.length; i++) lines[i][0].lineBreak = true;
}

/** Recompute line breaks for every caption without moving caption boundaries. */
export function reflowLines(words: Word[], style: Style): Word[] {
  const out = words.map((w) => ({ ...w, lineBreak: false }));
  let cap: Word[] = [];
  out.forEach((w, i) => {
    if ((w.cueBreak || i === 0) && cap.length) {
      markLines(cap, style);
      cap = [];
    }
    cap.push(w);
  });
  if (cap.length) markLines(cap, style);
  return out;
}

export function deriveCaptions(words: Word[], style: Style): Caption[] {
  const caps: Caption[] = [];
  let cur: { words: Word[]; first: number; last: number } | null = null;
  const flush = () => {
    if (!cur) return;
    const vis = cur.words.filter((w) => !w.hidden);
    if (vis.length) {
      const lines: Word[][] = [[]];
      vis.forEach((w, i) => {
        if (i > 0 && w.lineBreak) lines.push([]);
        lines[lines.length - 1].push(w);
      });
      caps.push({
        id: cur.words[0].id,
        index: caps.length,
        words: vis,
        lines,
        start: vis[0].start,
        end: vis[vis.length - 1].end,
        firstIndex: cur.first,
        lastIndex: cur.last,
      });
    }
  };
  words.forEach((w, i) => {
    if (i === 0 || w.cueBreak) {
      flush();
      cur = { words: [], first: i, last: i };
    }
    cur!.words.push(w);
    cur!.last = i;
  });
  flush();
  // timing polish: fill short gaps, enforce minimum duration
  const L = style.layout;
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    const next = caps[i + 1];
    if (next) {
      const gap = next.start - c.end;
      if (gap > 0 && (L.closeGaps || gap < L.gapFill)) c.end = next.start;
      if (c.end - c.start < L.minDuration) c.end = Math.min(c.start + L.minDuration, Math.max(c.end, next.start));
      if (c.end > next.start) c.end = next.start;
    } else if (c.end - c.start < L.minDuration) {
      c.end = c.start + L.minDuration;
    }
  }
  return caps;
}

export interface Issue {
  wordId: string;
  kind: 'long-word';
  message: string;
}

export function findIssues(words: Word[], style: Style): Issue[] {
  const issues: Issue[] = [];
  for (const w of words) {
    if (w.hidden || w.overflow) continue;
    const l = wlen(w, style);
    if (l > style.layout.maxCharsPerLine) {
      issues.push({
        wordId: w.id,
        kind: 'long-word',
        message: `“${w.text}” has ${l} characters (line limit ${style.layout.maxCharsPerLine})`,
      });
    }
  }
  return issues;
}

/** Split one word into several, distributing its time by character count. */
export function splitWordTiming(w: Word, parts: string[]): Word[] {
  const total = parts.reduce((a, p) => a + Math.max(1, p.length), 0);
  const dur = w.end - w.start;
  let t = w.start;
  return parts.map((p, i) => {
    const d = (dur * Math.max(1, p.length)) / total;
    const nw: Word = {
      ...w,
      id: i === 0 ? w.id : newId(),
      text: p,
      start: t,
      end: i === parts.length - 1 ? w.end : t + d,
      cueBreak: i === 0 ? w.cueBreak : false,
      lineBreak: i === 0 ? w.lineBreak : false,
      forceCue: i === 0 ? w.forceCue : false,
      forceJoin: i === 0 ? w.forceJoin : false,
      forceLine: i === 0 ? w.forceLine : false,
      overflow: null,
    };
    t += d;
    return nw;
  });
}

/** Binary search: index of caption visible at time t, or -1. */
export function captionAt(caps: Caption[], t: number): number {
  let lo = 0;
  let hi = caps.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = caps[mid];
    if (t < c.start) hi = mid - 1;
    else if (t >= c.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Index of the word being spoken at t (last word with start <= t), or -1. */
export function wordAt(words: Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * Snap word starts (and optionally caption ends) to nearby scene cuts.
 * Returns the new words and how many timings changed.
 */
export function snapToCuts(
  words: Word[],
  cuts: number[],
  tolerance: number,
  captionEnds: boolean,
): { words: Word[]; changed: number } {
  if (!cuts.length) return { words, changed: 0 };
  const sorted = [...cuts].sort((a, b) => a - b);
  const nearest = (t: number) => {
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    let best = sorted[lo];
    if (lo > 0 && Math.abs(sorted[lo - 1] - t) < Math.abs(best - t)) best = sorted[lo - 1];
    return best;
  };
  const out = words.map((w) => ({ ...w }));
  let changed = 0;
  const eps = 1e-4;
  for (let i = 0; i < out.length; i++) {
    const w = out[i];
    const c = nearest(w.start);
    if (Math.abs(c - w.start) > eps && Math.abs(c - w.start) <= tolerance) {
      w.start = c;
      if (w.end < c + 0.04) w.end = c + 0.04;
      const prev = out[i - 1];
      if (prev && prev.end > c) prev.end = Math.max(prev.start + 0.02, c);
      changed++;
    }
  }
  if (captionEnds) {
    for (let i = 0; i < out.length; i++) {
      const isLastOfCap = i === out.length - 1 || out[i + 1].cueBreak;
      if (!isLastOfCap) continue;
      const w = out[i];
      const c = nearest(w.end);
      const nextStart = out[i + 1]?.start ?? Infinity;
      if (Math.abs(c - w.end) > eps && Math.abs(c - w.end) <= tolerance && c > w.start + 0.04 && c <= nextStart) {
        w.end = c;
        changed++;
      }
    }
  }
  return { words: out, changed };
}

export function fromRaw(raw: { text: string; start: number; end: number; conf?: number | null }[]): Word[] {
  return raw.map((r) => ({ id: newId(), text: r.text, start: r.start, end: r.end, conf: r.conf ?? null }));
}
