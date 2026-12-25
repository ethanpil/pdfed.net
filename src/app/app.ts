import type { DocInfo, EditResult, PageContent, TextStyle } from '../core/engine';
import type { RGB } from '../core/content';
import { toast } from './dom';
import { api } from './rpc';

export type Sel = { page: number; items: number[]; annots: number[] };
export type Tab = { info: DocInfo; name: string; handle?: FileSystemFileHandle; zoom: number; sx: number; sy: number; page: number; content: Map<number, PageContent>; sel: Sel; psel: Set<number> };
export type Tool = 'select' | 'text' | 'hand' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'ink' | 'highlight' | 'underline' | 'strike' | 'note' | 'crop';
type Ev = 'doc' | 'sel' | 'tool' | 'page' | 'zoom' | 'text' | 'tabs' | 'content';
const subs: [Ev[], () => void][] = [];
export const on = (evs: Ev[], f: () => void) => { subs.push([evs, f]); };
let queued: Set<Ev> | null = null;
export const emit = (...evs: Ev[]) => {
  if (!queued) {
    queued = new Set();
    queueMicrotask(() => { const q = queued!; queued = null; for (const [e, f] of subs) if (e.some((x) => q.has(x))) f(); });
  }
  evs.forEach((e) => queued!.add(e));
};
export const noSel = (page = 0): Sel => ({ page, items: [], annots: [] });
export const app = {
  tabs: [] as Tab[], cur: null as Tab | null, tool: 'select' as Tool, singleLines: false,
  opts: { color: [0.86, 0.15, 0.15] as RGB, fill: null as RGB | null, width: 2, alpha: 1, dash: false, comment: false, mark: [1, 0.85, 0.1] as RGB, line: [0.86, 0.15, 0.15] as RGB },
  text: { family: 'arimo', bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } as TextStyle,
  fonts: [] as { key: string; label: string }[],
  author: (() => { try { return localStorage.getItem('author') ?? ''; } catch { return ''; } })(),
};
export const store = (k: string, v?: string): string | null => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* storage is optional */ } return null; };

/** Apply an edit's result to the open document. */
export const settle = (t: Tab, r: EditResult, keep = false) => {
  t.info = r.info;
  t.page = Math.min(t.page, r.info.pages.length - 1);
  if (r.sel) t.sel = { page: r.sel.page, items: r.sel.items, annots: keep ? t.sel.annots : r.annot ? [r.annot] : [] };
  else if (r.annot) t.sel = { page: t.sel.page, items: [], annots: [r.annot] };
  else if (!keep) t.sel = noSel(t.page);
  emit('doc', 'sel');
};
let chain: Promise<unknown> = Promise.resolve();
/** Run one edit at a time; later edits see the results of earlier ones. */
export const edit = (f: (t: Tab) => Promise<EditResult | null>, keep = false): Promise<EditResult | null> => {
  const t = app.cur;
  const p = chain.then(async () => {
    if (!t) return null;
    try { const r = await f(t); if (r) settle(t, r, keep); return r; } catch (e) { toast((e as Error).message, 'error'); emit('doc'); return null; }
  });
  chain = p;
  return p;
};
export const getContent = async (t: Tab, page: number): Promise<PageContent | null> => {
  const p = t.info.pages[page];
  if (!p) return null;
  const c = t.content.get(p.id);
  if (c && c.rev === p.rev) return c;
  try {
    const n = await api.content(t.info.id, page);
    t.content.set(p.id, n);
    if (t.content.size > 30) t.content.delete(t.content.keys().next().value!);
    emit('content');
    return n;
  } catch { return null; }
};
export const cached = (t: Tab, page: number): PageContent | null => { const p = t.info.pages[page], c = p && t.content.get(p.id); return c && c.rev === p.rev ? c : null; };
