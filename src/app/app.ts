import type { Bitmap, DocInfo, EditResult, PageContent, TextStyle } from '../core/engine';
import type { RGB } from '../core/content';
import { site, toast } from './dom';
import { api } from './rpc';

export type Sel = { page: number; items: number[]; annots: number[] };
/** A line to place things along, on the page: 0 for one with the same x everywhere, 1 for the same y. */
export type Guide = { axis: 0 | 1; at: number };
export type Tab = { info: DocInfo; name: string; handle?: FileSystemFileHandle; /** The password it was opened with. */ pw?: string; /** How large the file was when it was opened or last saved. */ size?: number; /** By page id. They help with placing things and aren't saved. */ guides?: Map<number, Guide[]>; zoom: number; sx: number; sy: number; page: number; /** The page last jumped to or clicked, and how far the view was scrolled then. */ aim?: { page: number; top: number }; content: Map<number, PageContent>; sel: Sel; psel: Set<number> };
export type Tool = 'select' | 'read' | 'text' | 'hand' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'ink' | 'highlight' | 'underline' | 'strike' | 'note' | 'freetext' | 'callout' | 'stamp' | 'redact' | 'sign' | 'crop';
type Ev = 'doc' | 'sel' | 'tool' | 'page' | 'zoom' | 'text' | 'tabs' | 'content' | /** Something was typed in a field or box that isn't part of the document yet. */ 'typed';
const subs: [Ev[], () => void][] = [];
export const on = (evs: Ev[], f: () => void) => { subs.push([evs, f]); };
let queued: Set<Ev> | null = null, pressed = 0;
const flush = () => { const q = queued; if (!q || pressed) return; queued = null; for (const [e, f] of subs) if (e.some((x) => q.has(x))) f(); };
export const emit = (...evs: Ev[]) => {
  if (!queued) { queued = new Set(); queueMicrotask(flush); }
  evs.forEach((e) => queued!.add(e));
};
// A control that is drawn again while the mouse button is down on it never gets its click, so what changes meanwhile is shown right after.
const release = () => { clearTimeout(pressed); pressed = 0; queueMicrotask(flush); };
window.addEventListener('pointerdown', (e) => { release(); if (e.button === 0 && (e.target as Element).closest?.('button,label,[role=option]')) pressed = window.setTimeout(release, 1000); }, true);
for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, () => { const x = pressed; if (x) setTimeout(() => { if (pressed === x) release(); }); }, true);
export const noSel = (page = 0): Sel => ({ page, items: [], annots: [] });
/** The number a page has now, or -1 if it's gone. Commands go by id, as the edits before them can move pages. */
export const pageNo = (t: Tab, id: number) => t.info.pages.findIndex((p) => p.id === id);
export const app = {
  tabs: [] as Tab[], cur: null as Tab | null, tool: 'select' as Tool, singleLines: false, /** Whether taps add to what is selected, for lack of a Shift key. */ more: false,
  opts: { color: [0.86, 0.15, 0.15] as RGB, fill: null as RGB | null, width: 2, alpha: 1, dash: false, comment: false, mark: [1, 0.85, 0.1] as RGB, line: [0.86, 0.15, 0.15] as RGB, redact: [0, 0, 0] as RGB | null },
  /** How text boxes and callouts are made. */
  box: { family: 'arimo', bold: false, italic: false, size: 12, ink: [0, 0, 0] as RGB, align: 0 as 0 | 1 | 2, color: [0.86, 0.15, 0.15] as RGB, fill: [1, 1, 1] as RGB | null, width: 1, alpha: 1 },
  text: { family: 'arimo', bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } as TextStyle,
  fonts: [] as { key: string; label: string }[],
  author: (() => { try { return localStorage.getItem('author') ?? ''; } catch { return ''; } })(),
};
export const store = (k: string, v?: string): string | null => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* storage is optional */ } return null; };

/** Apply an edit's result to the document it is for. That needn't be the one asked for: files open in their own time and then come to the front. */
export const settle = (at: Tab, r: EditResult, keep = false) => {
  const t = at.info.id === r.info.id ? at : app.tabs.find((x) => x.info.id === r.info.id);
  if (!t) return;
  // Pages picked in the list stay picked, wherever the edit put them.
  const picked = new Set([...t.psel].map((i) => t.info.pages[i]?.id));
  t.info = r.info;
  t.psel = new Set(picked.size ? t.info.pages.flatMap((p, i) => (picked.has(p.id) ? [i] : [])) : []);
  t.page = Math.min(t.page, r.info.pages.length - 1);
  if (r.sel) t.sel = { page: r.sel.page, items: r.sel.items, annots: keep ? t.sel.annots : r.annot ? [r.annot] : [] };
  else if (r.annot && !keep) t.sel = { page: t.sel.page, items: [], annots: [r.annot] };
  else if (!keep) t.sel = noSel(t.page);
  emit('doc', 'sel');
  // After what the command itself has to say.
  if (r.lost) setTimeout(() => toast(`None of the fonts here has these letters, so they show as question marks: ${r.lost}`, 'error'), 60);
};
let chain: Promise<unknown> = Promise.resolve(), waiting = 0;
/** The edits still to be done, if any. They are meant for what is selected now and their results select it again, so selecting something else has to wait for them. */
export const busy = () => (waiting ? chain : null);
/** Run one edit at a time; later edits see the results of earlier ones. It is for the file in view unless another is given, as after a dialog or a wait it can be another one. */
export const edit = (f: (t: Tab) => Promise<EditResult | null>, keep = false, t = app.cur): Promise<EditResult | null> => {
  waiting++;
  const p = chain.then(async () => {
    if (!t) return null;
    try { const r = await f(t); if (r) settle(t, r, keep); return r; } catch (e) { toast((e as Error).message, 'error'); emit('doc'); return null; }
  }).finally(() => { waiting--; });
  chain = p;
  return p;
};
const loading = new Map<string, Promise<PageContent | null>>();
export const getContent = async (t: Tab, page: number): Promise<PageContent | null> => {
  const p = t.info.pages[page];
  if (!p) return null;
  const c = cached(t, page);
  if (c) return c;
  // Scrolling and moving the mouse ask for the same page over and over until it arrives.
  const key = `${t.info.id}:${p.id}:${p.rev}`;
  let w = loading.get(key);
  if (!w) {
    w = api.pageContent(t.info.id, p.id).then((n) => {
      t.content.set(p.id, n);
      if (t.content.size > 30) t.content.delete(t.content.keys().next().value!);
      emit('content');
      return n;
    }, () => null).finally(() => loading.delete(key));
    loading.set(key, w);
  }
  return w;
};
/** What is on a page once no edit is left that could still change it. `at` tells which page that is by then. */
export const settled = async (t: Tab, at: () => number): Promise<PageContent | null> => { for (;;) { await busy(); const c = await getContent(t, at()); if (!busy()) return c; } };
export const cached = (t: Tab, page: number): PageContent | null => { const p = t.info.pages[page], c = p && t.content.get(p.id); return c && c.rev === p.rev ? c : null; };

const tried = new Set<string>();
/** Something was drawn before all of its fonts had come. Waits for them, not in the way of anything else, and has it drawn `again`. */
export const whenFonts = (b: Bitmap, again: () => void) => {
  const ks = b.late?.filter((k) => !tried.has(k));
  if (ks?.length) void Promise.all(ks.map(async (k) => { const r = await fetch(site(`fonts/${k}.ttf`)); if (!r.ok) throw new Error(); await r.arrayBuffer(); })).then(() => api.retryFonts(ks)).then(() => { again(); for (const k of ks) tried.add(k); }).catch(() => { /* no connection */ });
};
