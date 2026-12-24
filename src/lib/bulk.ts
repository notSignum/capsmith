// Bulk export: works out one output file per open tab. Pure logic, no UI and no file access.

import type { Doc } from './doc.svelte';

export type ExportKind = 'burn' | 'alpha' | 'matte' | 'file';

export interface BulkItem {
  doc: Doc;
  name: string;
  output: string;
  /** why this tab is left out, or null if it will be exported */
  skip: string | null;
}

export interface BulkPlan {
  items: BulkItem[];
  /** something the user has to fix before anything can be exported */
  problem: string | null;
}

const key = (p: string) => p.replace(/\//g, '\\').toLowerCase();

export function planBulk(docs: Doc[], kind: ExportKind, suffix: string, folder: string | null, ext: (d: Doc) => string): BulkPlan {
  const sources = new Set(docs.map((d) => key(d.project!.mediaPath)));
  const used = new Set<string>();
  let problem: string | null = null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(suffix)) problem = 'The suffix can\'t contain any of these characters: < > : " / \\ | ? *';

  const items = docs.map((doc): BulkItem => {
    const p = doc.project!;
    const file = p.mediaPath.split(/[\\/]/).pop()!;
    const base = file.replace(/\.[^.]+$/, '');
    const dir = (folder ?? p.mediaPath.replace(/[\\/][^\\/]*$/, '')).replace(/[\\/]+$/, '');
    let skip: string | null = null;
    if (kind === 'burn' && !p.media?.has_video) skip = 'audio only, no picture to export';
    else if (!doc.words.length) skip = 'no subtitles yet';
    const make = (n: number) => `${dir}\\${base}${suffix}${n > 1 ? ` (${n})` : ''}.${ext(doc)}`;
    let output = make(1);
    if (!skip) {
      // videos with the same name from different folders must not overwrite each other
      for (let n = 2; used.has(key(output)); n++) output = make(n);
      used.add(key(output));
      if (sources.has(key(output))) problem ??= 'Add a suffix (or choose another folder), otherwise the original videos would be overwritten.';
    }
    return { doc, name: p.name, output, skip };
  });
  if (!problem && !items.some((i) => !i.skip)) problem = 'None of the open tabs can be exported like this.';
  return { items, problem };
}
