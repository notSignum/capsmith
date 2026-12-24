// UI accent colour (interface only; never used for subtitles)
export const ACCENTS: { name: string; hex: string }[] = [
  { name: 'Violet', hex: '#7c5cff' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Cyan', hex: '#0fb5c9' },
  { name: 'Green', hex: '#22b55f' },
  { name: 'Amber', hex: '#e8a317' },
  { name: 'Orange', hex: '#f26b1d' },
  { name: 'Red', hex: '#e5484d' },
  { name: 'Pink', hex: '#e2458f' },
];
export const DEFAULT_ACCENT = '#7c5cff';

function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [124, 92, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hex([r, g, b]: number[]) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}
/** mix a into b by amount t (0 = b, 1 = a) */
export function mix(a: string, b: string, t: number) {
  const x = rgb(a);
  const y = rgb(b);
  return hex(x.map((v, i) => v * t + y[i] * (1 - t)));
}

const BG = '#15161a';
/** colours the timeline canvas needs, derived from the accent */
export function timelinePalette(accent: string) {
  return {
    accent,
    light: mix(accent, '#ffffff', 0.22),
    capFill: mix(accent, BG, 0.2),
    capFillSel: mix(accent, BG, 0.5),
    capStroke: mix(accent, BG, 0.42),
    capStrokeSel: mix(accent, '#ffffff', 0.8),
    capText: mix(accent, '#ffffff', 0.78),
    wave: mix(accent, BG, 0.32),
  };
}

export function applyAccent(accent: string) {
  const a = /^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_ACCENT;
  const root = document.documentElement.style;
  root.setProperty('--accent', a);
  root.setProperty('--accent-2', mix(a, '#ffffff', 0.78));
  root.setProperty('--accent-deep', mix(a, '#000000', 0.72));
  const [r, g, b] = rgb(a);
  root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.16)`);
  root.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
}
