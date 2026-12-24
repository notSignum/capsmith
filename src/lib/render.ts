// The one and only subtitle renderer. The live preview and the video export both call
// computeState() + drawState(), so what you see in the player is exactly what gets burned in.

import type { Caption, Style, Word } from './types';
import { captionAt, displayText, wordAt } from './segment';

// ---------------------------------------------------------------- helpers

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);
const easeOutBack = (p: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};
const q = (x: number) => Math.round(x * 1000) / 1000;

export function hexToRgba(hex: string, alpha = 1): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

let measureCtx: OffscreenCanvasRenderingContext2D | null = null;
function mctx(): OffscreenCanvasRenderingContext2D {
  if (!measureCtx) measureCtx = new OffscreenCanvas(8, 8).getContext('2d')!;
  return measureCtx;
}

export function fontString(style: Style, px: number) {
  return `${style.text.italic ? 'italic ' : ''}${style.text.weight} ${px}px "${style.text.font}", "Segoe UI", sans-serif`;
}

// ---------------------------------------------------------------- layout

export interface WordBox {
  x: number; // left edge (frame px)
  base: number; // baseline y
  w: number; // drawn width
  gs: number; // glyph scale (word scale * line fit)
  text: string;
  line: number;
  cx: number;
  cy: number;
  top: number;
  bottom: number;
}

export interface Layout {
  font: string;
  px: number;
  k: number;
  asc: number;
  desc: number;
  letterSpacing: number;
  words: WordBox[];
  lines: { x: number; y: number; w: number; h: number; first: number; last: number }[];
  bounds: { x: number; y: number; w: number; h: number };
  cx: number;
  cy: number;
}

const layoutCache = new Map<string, Layout>();

function capKey(cap: Caption) {
  let s = cap.id;
  for (const w of cap.words) s += `|${w.text}${w.lineBreak ? '/' : ''}${w.scale ?? ''}${w.keepPunct ? '!' : ''}`;
  return s;
}

export function layoutCaption(cap: Caption, style: Style, styleKey: string, W: number, H: number): Layout {
  const key = `${styleKey}#${W}x${H}#${capKey(cap)}`;
  const hit = layoutCache.get(key);
  if (hit) return hit;
  if (layoutCache.size > 3000) layoutCache.clear();

  const ctx = mctx();
  const k = Math.min(W, H) / 1080;
  const px = Math.max(4, style.text.size * k);
  const font = fontString(style, px);
  ctx.font = font;
  const ls = style.text.letterSpacing * px;
  (ctx as any).letterSpacing = `${ls}px`;
  // Visual metrics: cap height and descender depth of the actual glyphs. The font's own
  // ascent/descent box is far too tall for many fonts (Poppins, Inter...), which made boxes look
  // bloated and text sit off-centre.
  const capM = ctx.measureText('HXE');
  const capH = capM.actualBoundingBoxAscent || px * 0.72;
  const descM = ctx.measureText('gjpqy');
  const descender = descM.actualBoundingBoxDescent || px * 0.2;
  const anyLower = !style.text.uppercase && cap.words.some((w) => /\p{Ll}/u.test(displayText(w, style)));
  const asc = capH;
  const desc = anyLower ? descender * 0.6 : px * 0.04;
  // a highlight box needs room on both sides, or it collides with the neighbouring words
  const space = ctx.measureText(' ').width + (style.highlight.mode === 'box' ? style.highlight.boxPadding * k * 1.1 : 0);
  const maxW = style.position.maxWidth * W;

  const lineDefs = cap.lines;
  type L = { words: { w: Word; text: string; mw: number; s: number }[]; width: number; fit: number };
  const lines: L[] = lineDefs.map((lw) => {
    const ws = lw.map((w) => {
      const text = displayText(w, style);
      const s = w.scale && w.scale > 0 ? w.scale : 1;
      return { w, text, mw: ctx.measureText(text).width, s };
    });
    const width = ws.reduce((a, x) => a + x.mw * x.s, 0) + space * Math.max(0, ws.length - 1);
    const fit = width > maxW ? maxW / width : 1;
    return { words: ws, width, fit };
  });

  const lineHeights = lines.map((l) => px * style.text.lineHeight * Math.min(1, l.fit) * Math.max(...l.words.map((x) => Math.min(1, x.s)), 0.5));
  const blockH = lineHeights.reduce((a, b) => a + b, 0);
  const blockW = Math.max(...lines.map((l) => l.width * l.fit), 0);
  const cx = style.position.x * W;
  let cy = style.position.y * H;
  // keep fully on screen
  const margin = H * 0.02;
  if (cy - blockH / 2 < margin) cy = margin + blockH / 2;
  if (cy + blockH / 2 > H - margin) cy = H - margin - blockH / 2;

  const boxes: WordBox[] = [];
  const outLines: Layout['lines'] = [];
  let y = cy - blockH / 2;
  lines.forEach((l, li) => {
    const lh = lineHeights[li];
    const lw = l.width * l.fit;
    let x =
      style.text.align === 'left' ? cx - blockW / 2 : style.text.align === 'right' ? cx + blockW / 2 - lw : cx - lw / 2;
    const textH = (asc + desc) * l.fit;
    const base = y + (lh - textH) / 2 + asc * l.fit;
    const first = boxes.length;
    l.words.forEach((ww, wi) => {
      const gs = ww.s * l.fit;
      const w = ww.mw * gs;
      const top = base - asc * gs;
      const bottom = base + desc * gs;
      boxes.push({ x, base, w, gs, text: ww.text, line: li, cx: x + w / 2, cy: (top + bottom) / 2, top, bottom });
      x += w + (wi < l.words.length - 1 ? space * l.fit : 0);
    });
    outLines.push({ x: x - lw, y, w: lw, h: lh, first, last: boxes.length - 1 });
    y += lh;
  });

  const lay: Layout = {
    font,
    px,
    k,
    asc,
    desc,
    letterSpacing: ls,
    words: boxes,
    lines: outLines,
    bounds: { x: cx - blockW / 2, y: cy - blockH / 2, w: blockW, h: blockH },
    cx,
    cy,
  };
  layoutCache.set(key, lay);
  return lay;
}

// ---------------------------------------------------------------- state

export interface WordState {
  show: boolean;
  alpha: number;
  scale: number;
  dy: number;
  kind: 0 | 1 | 2; // 0 past, 1 active, 2 upcoming
}

export interface RenderState {
  cap: number;
  capId: string;
  alpha: number;
  scale: number;
  dy: number;
  active: number;
  words: WordState[];
  box: { from: number; to: number; p: number } | null;
  /** highlight box pop-in: scale and opacity of the box (1/1 = settled) */
  boxPop: { s: number; a: number } | null;
}

/** index of the last caption that ended at or before t, or -1 */
function captionEndedBefore(caps: Caption[], t: number): number {
  let lo = 0;
  let hi = caps.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (caps[mid].end <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function computeState(t: number, caps: Caption[], style: Style, H: number, fps = 30): RenderState | null {
  const A = style.animation;
  let ci = captionAt(caps, t);
  // fade-out: a caption that isn't followed right away stays a few frames longer while fading
  let exit = 1;
  if (ci < 0) {
    const frames = A.exitFrames ?? 0;
    if (frames <= 0) return null;
    ci = captionEndedBefore(caps, t);
    if (ci < 0) return null;
    const c = caps[ci];
    const next = caps[ci + 1];
    const k = (t - c.end) * fps; // frames since the caption ended
    if (k >= frames || (next && t >= next.start)) return null;
    exit = clamp01(1 - (k + 1) / (frames + 1));
  }
  const cap = caps[ci];
  const ct = t - cap.start;
  let alpha = exit;
  let scale = 1;
  let dy = 0;
  if (A.caption !== 'none' && A.captionDuration > 0) {
    const p = clamp01(ct / A.captionDuration);
    if (p < 1) {
      if (A.caption === 'pop') {
        scale = lerp(0.72, 1, easeOutBack(p));
        alpha *= clamp01(p * 3);
      } else if (A.caption === 'fade') {
        alpha *= easeOutCubic(p);
      } else if (A.caption === 'slide') {
        dy = (1 - easeOutCubic(p)) * H * 0.03;
        alpha *= easeOutCubic(p);
      } else if (A.caption === 'zoom') {
        scale = lerp(1.18, 1, easeOutCubic(p));
        alpha *= easeOutCubic(p);
      }
    }
  }
  const active = Math.max(0, wordAt(cap.words, t));
  const hl = style.highlight;
  const words: WordState[] = cap.words.map((w, j) => {
    const kind: 0 | 1 | 2 = j < active ? 0 : j === active ? 1 : 2;
    const show = style.words.reveal === 'all' || j <= active;
    let a = kind === 2 ? style.words.upcomingOpacity : 1;
    let s = 1;
    let wdy = 0;
    if (show && kind !== 2 && A.word !== 'none' && A.wordDuration > 0) {
      const p = clamp01((t - w.start) / A.wordDuration);
      if (p < 1) {
        if (A.word === 'pop') {
          s = lerp(0.55, 1, easeOutBack(p));
          a *= clamp01(p * 2.5);
        } else if (A.word === 'fade') {
          a *= easeOutCubic(p);
        } else if (A.word === 'rise') {
          wdy = (1 - easeOutCubic(p)) * style.text.size * 0.35;
          a *= easeOutCubic(p);
        }
      }
    }
    if (kind === 1 && hl.scale !== 1) {
      const p = easeOutCubic(clamp01((t - w.start) / 0.07));
      s *= 1 + (hl.scale - 1) * p;
    }
    return { show, alpha: q(a), scale: q(s), dy: q(wdy), kind };
  });
  let box: RenderState['box'] = null;
  let boxPop: RenderState['boxPop'] = null;
  const boxAnim = hl.boxAnim ?? (hl.slide === false ? 'none' : 'slide');
  if (hl.mode === 'box') {
    const cur = cap.words[active];
    if (boxAnim === 'slide' && active > 0) {
      const p = clamp01((t - cur.start) / 0.09);
      if (p < 1 && sameLine(cap, active - 1, active)) box = { from: active - 1, to: active, p: q(easeOutCubic(p)) };
    } else if (boxAnim === 'pop' && cur) {
      // the box springs up behind each new word: grows from ~half size with a small overshoot
      const p = clamp01((t - cur.start) / 0.16);
      if (p < 1) boxPop = { s: q(lerp(0.45, 1, easeOutBack(p))), a: q(clamp01(p * 4)) };
    }
  }
  return { cap: ci, capId: cap.id, alpha: q(alpha), scale: q(scale), dy: q(dy), active, words, box, boxPop };
}

function sameLine(cap: Caption, a: number, b: number) {
  let idx = 0;
  for (const line of cap.lines) {
    const end = idx + line.length;
    if (a >= idx && a < end) return b >= idx && b < end;
    idx = end;
  }
  return false;
}

export function stateKey(s: RenderState | null): string {
  return s ? JSON.stringify(s) : '';
}

// ---------------------------------------------------------------- drawing

/**
 * Draws a state. `ds` = device scale applied by the current transform (preview zoom), needed
 * because canvas shadows ignore the transform.
 * Returns a conservative bounding box (frame px) of everything drawn.
 */
export function drawState(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  state: RenderState,
  caps: Caption[],
  style: Style,
  styleKey: string,
  W: number,
  H: number,
  ds = 1,
  tight = false,
): { x: number; y: number; w: number; h: number } {
  const cap = caps[state.cap];
  const L = layoutCaption(cap, style, styleKey, W, H);
  const k = L.k;
  const hl = style.highlight;
  const c = ctx as CanvasRenderingContext2D;

  c.save();
  c.globalAlpha = state.alpha;
  if (state.scale !== 1 || state.dy !== 0) {
    c.translate(L.cx, L.cy + state.dy);
    c.scale(state.scale, state.scale);
    c.translate(-L.cx, -L.cy);
  }
  c.font = L.font;
  (c as any).letterSpacing = `${L.letterSpacing}px`;
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.lineJoin = 'round';
  c.miterLimit = 2;

  // 1) background boxes
  if (style.box.enabled) {
    const px = style.box.paddingX * k;
    const py = style.box.paddingY * k;
    c.fillStyle = hexToRgba(style.box.color, style.box.opacity);
    const visibleRange = (first: number, last: number) => {
      let a = -1;
      let b = -1;
      for (let i = first; i <= last; i++) {
        if (state.words[i]?.show) {
          if (a < 0) a = i;
          b = i;
        }
      }
      return [a, b];
    };
    if (style.box.mode === 'line') {
      for (const line of L.lines) {
        const [a, b] = visibleRange(line.first, line.last);
        if (a < 0) continue;
        const wa = L.words[a];
        const wb = L.words[b];
        const top = Math.min(...L.words.slice(line.first, line.last + 1).map((w) => w.top));
        const bottom = Math.max(...L.words.slice(line.first, line.last + 1).map((w) => w.bottom));
        roundRect(c, wa.x - px, top - py, wb.x + wb.w - wa.x + px * 2, bottom - top + py * 2, style.box.radius * k);
        c.fill();
      }
    } else {
      const [a] = visibleRange(0, L.words.length - 1);
      if (a >= 0) {
        const b = L.bounds;
        roundRect(c, b.x - px, b.y - py, b.w + px * 2, b.h + py * 2, style.box.radius * k);
        c.fill();
      }
    }
  }

  // 2) highlight box behind the active word
  if (hl.mode === 'box' && state.active >= 0 && state.words[state.active]?.show) {
    const pad = hl.boxPadding * k;
    const rectOf = (i: number) => {
      const w = L.words[i];
      const ws = state.words[i];
      const s = ws.scale;
      const hw = (w.w * s) / 2 + pad;
      const hh = ((w.bottom - w.top) * s) / 2 + pad * 0.8;
      return { x: w.cx - hw, y: w.cy + ws.dy - hh, w: hw * 2, h: hh * 2 };
    };
    let r = rectOf(state.active);
    if (state.box) {
      const a = rectOf(state.box.from);
      const p = state.box.p;
      r = { x: lerp(a.x, r.x, p), y: lerp(a.y, r.y, p), w: lerp(a.w, r.w, p), h: lerp(a.h, r.h, p) };
    }
    if (state.boxPop) {
      const s = state.boxPop.s;
      r = { x: r.x + (r.w * (1 - s)) / 2, y: r.y + (r.h * (1 - s)) / 2, w: r.w * s, h: r.h * s };
    }
    c.save();
    c.globalAlpha = state.alpha * state.words[state.active].alpha * (state.boxPop ? state.boxPop.a : 1);
    c.fillStyle = hl.boxColor;
    roundRect(c, r.x, r.y, r.w, r.h, hl.boxRadius * k);
    c.fill();
    c.restore();
  }

  // 3) words
  const shadowOn = style.shadow.enabled && style.shadow.opacity > 0;
  const shadowColor = hexToRgba(style.shadow.color, style.shadow.opacity);
  for (let i = 0; i < L.words.length; i++) {
    const ws = state.words[i];
    if (!ws || !ws.show || ws.alpha <= 0) continue;
    const wb = L.words[i];
    const word = cap.words[i];
    let color = word.color || style.text.color;
    if (ws.kind === 1) {
      if (hl.mode === 'color' || hl.mode === 'underline') color = hl.mode === 'color' ? hl.color : color;
      else if (hl.mode === 'box') color = hl.textColor;
    } else if (ws.kind === 0 && style.words.pastColor && !word.color) {
      color = style.words.pastColor;
    }
    const totalScale = ws.scale * wb.gs * state.scale;
    c.save();
    c.globalAlpha = state.alpha * ws.alpha;
    if (ws.scale !== 1 || ws.dy !== 0) {
      c.translate(wb.cx, wb.cy + ws.dy);
      c.scale(ws.scale, ws.scale);
      c.translate(-wb.cx, -wb.cy);
    }
    c.translate(wb.x, wb.base);
    if (wb.gs !== 1) c.scale(wb.gs, wb.gs);

    if (ws.kind === 1 && hl.mode === 'underline') {
      const uh = Math.max(3 * k, L.px * 0.09) / wb.gs;
      c.fillStyle = hl.color;
      roundRect(c, 0, L.px * 0.12, wb.w / wb.gs, uh, uh / 2);
      c.fill();
    }

    const setShadow = (on: boolean) => {
      if (on && shadowOn) {
        c.shadowColor = shadowColor;
        c.shadowBlur = style.shadow.blur * k * ds * totalScale;
        c.shadowOffsetX = style.shadow.x * k * ds * totalScale;
        c.shadowOffsetY = style.shadow.y * k * ds * totalScale;
      } else {
        c.shadowColor = 'rgba(0,0,0,0)';
        c.shadowBlur = 0;
        c.shadowOffsetX = 0;
        c.shadowOffsetY = 0;
      }
    };
    if (style.outline.enabled && style.outline.width > 0) {
      setShadow(true);
      c.strokeStyle = style.outline.color;
      c.lineWidth = style.outline.width * k * 2;
      c.strokeText(wb.text, 0, 0);
      setShadow(false);
      c.fillStyle = color;
      c.fillText(wb.text, 0, 0);
    } else {
      setShadow(true);
      c.fillStyle = color;
      c.fillText(wb.text, 0, 0);
      setShadow(false);
    }
    c.restore();
  }
  c.restore();

  const b = L.bounds;
  if (tight) {
    // what is visibly covered: text block + outline + background-box padding (for hit-testing
    // and safe-zone checks)
    const gx = (style.outline.enabled ? style.outline.width * k : 0) + (style.box.enabled ? style.box.paddingX * k : 0);
    const gy = (style.outline.enabled ? style.outline.width * k : 0) + (style.box.enabled ? style.box.paddingY * k : 0);
    const sc = state.scale;
    const hw = (b.w / 2) * sc + gx;
    const hh = (b.h / 2) * sc + gy;
    return { x: L.cx - hw, y: L.cy + state.dy - hh, w: hw * 2, h: hh * 2 };
  }
  // conservative bounds for export cropping
  const grow =
    (style.outline.enabled ? style.outline.width * k : 0) +
    (style.shadow.enabled ? style.shadow.blur * k * 2.5 + Math.max(Math.abs(style.shadow.x), Math.abs(style.shadow.y)) * k : 0) +
    (style.box.enabled ? Math.max(style.box.paddingX, style.box.paddingY) * k : 0) +
    (hl.mode === 'box' ? hl.boxPadding * k : 0) +
    L.px * 0.35;
  const s = Math.max(1.3, hl.scale * 1.2) * Math.max(1, state.scale);
  const hw = (b.w / 2) * s + grow;
  const hh = (b.h / 2) * s + grow + Math.abs(state.dy) + L.px * 0.4;
  const x0 = Math.max(0, Math.floor(L.cx - hw));
  const y0 = Math.max(0, Math.floor(L.cy - hh));
  const x1 = Math.min(W, Math.ceil(L.cx + hw));
  const y1 = Math.min(H, Math.ceil(L.cy + hh));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** Convenience: render time t into a context (clears first). */
export function renderAt(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  t: number,
  caps: Caption[],
  style: Style,
  styleKey: string,
  W: number,
  H: number,
  ds = 1,
) {
  const st = computeState(t, caps, style, H);
  if (!st) return null;
  return drawState(ctx, st, caps, style, styleKey, W, H, ds);
}

export function clearLayoutCache() {
  layoutCache.clear();
}
