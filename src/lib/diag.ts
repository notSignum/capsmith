// Lightweight diagnostics log: JS errors, media errors, player recovery actions and a periodic
// health line are kept in a ring buffer and written to %LOCALAPPDATA%\Capsmith\data\diagnostics.log
// (debounced). The same buffer is mirrored to localStorage, which the WebView persists on its own,
// so the trail survives even if calls to the Rust side stop working.
import { api } from './api';

const MAX = 600;
const LS_KEY = 'capsmith.diag';
const lines: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;
let writeFailures = 0;

function persist() {
  timer = null;
  const text = lines.join('\n') + '\n';
  try {
    localStorage.setItem(LS_KEY, text);
  } catch {
    /* quota: ignore */
  }
  const started = performance.now();
  api
    .dataWrite('diagnostics.log', text)
    .then(() => {
      const ms = performance.now() - started;
      if (ms > 2000) note(`slow diagnostics write: ${ms.toFixed(0)} ms`);
    })
    .catch((e) => {
      writeFailures++;
      if (writeFailures <= 5) note(`diagnostics write failed: ${e}`);
    });
}

/** add a line without scheduling a disk write (used for write problems themselves) */
function note(msg: string) {
  lines.push(`${stamp()}  ${msg}`);
  try {
    localStorage.setItem(LS_KEY, lines.join('\n') + '\n');
  } catch {
    /* ignore */
  }
}

function stamp() {
  // local time, so lines match what the user sees on the clock
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export function diag(msg: string) {
  lines.push(`${stamp()}  ${msg}`);
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  if (!timer) timer = setTimeout(persist, 1500);
}

export function installDiagnostics() {
  if (installed || (window as any).__CAPSMITH_MOCK__) return;
  installed = true;
  // keep the tail of the previous session (it may have ended in a freeze or a forced close)
  try {
    const prev = localStorage.getItem(LS_KEY);
    if (prev) {
      const tail = prev.trimEnd().split('\n').slice(-200);
      lines.push('---- previous session (tail) ----', ...tail, '---- end of previous session ----');
    }
  } catch {
    /* ignore */
  }
  diag(`session start · ${navigator.userAgent}`);
  window.addEventListener('error', (e) => diag(`error: ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r: any = e.reason;
    diag(`unhandled rejection: ${r?.stack ?? r?.message ?? String(r)}`.slice(0, 1500));
  });
  const ce = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    diag('console.error: ' + a.map((x: any) => x?.stack ?? x?.message ?? String(x)).join(' ').slice(0, 1500));
    ce(...a);
  };
}

/** resolves with the elapsed ms, or 'timeout'/'error: …' */
export async function timed<T>(p: Promise<T>, ms: number): Promise<string> {
  const t0 = performance.now();
  let to: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([p.then(() => 'ok'), new Promise<string>((res) => (to = setTimeout(() => res('timeout'), ms)))]);
    return r === 'ok' ? `${(performance.now() - t0).toFixed(0)}ms` : `TIMEOUT>${ms}ms`;
  } catch (e) {
    return `error(${String(e).slice(0, 120)})`;
  } finally {
    clearTimeout(to);
  }
}

/** one-line summary of a media element's state */
export function videoState(v: HTMLVideoElement | null | undefined): string {
  if (!v) return 'video=none';
  const b = v.buffered;
  const ranges: string[] = [];
  for (let i = 0; i < b.length; i++) ranges.push(`${b.start(i).toFixed(1)}-${b.end(i).toFixed(1)}`);
  const q = (v as any).getVideoPlaybackQuality?.();
  return (
    `t=${v.currentTime.toFixed(3)} paused=${v.paused} ended=${v.ended} seeking=${v.seeking} ` +
    `ready=${v.readyState} net=${v.networkState} buf=[${ranges.join(',')}] rate=${v.playbackRate} ` +
    `err=${v.error ? v.error.code : '-'} connected=${v.isConnected} videos=${document.querySelectorAll('video').length}` +
    (q ? ` frames=${q.totalVideoFrames}/dropped=${q.droppedVideoFrames}` : '')
  );
}
