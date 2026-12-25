// The middle of the status bar: what is known of the open file, and how much
// memory all of it takes.
import { IDENT } from '../core/geom';
import { app, cached, on } from './app';
import { h } from './dom';
import { weigh } from './files';
import { idleApi } from './rpc';
import { pageSize, selFrame, text } from './view';

/** Files are measured in inches where paper is. */
const INCH = /-(US|CA|MX|PH|CL|CO|VE)\b/.test(navigator.language) || navigator.language === 'en';
const len = (v: number) => String(+(INCH ? v / 72 : (v / 72) * 25.4).toFixed(INCH ? 2 : 0));
const KIND: Record<string, string> = { text: 'Text', image: 'Image', path: 'Shape', form: 'Group' };
let mem: { engine: number; files: number; fonts: number } | null = null;
/** The pictures of pages on the screen are kept outside of the app's own memory, but they are often the largest part. */
const pictures = () => { let n = 0; for (const c of document.querySelectorAll('canvas')) n += c.width * c.height * 4; return n; };
const used = () => {
  if (!mem) return null;
  // Only some browsers say how much the window itself uses.
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0, pics = pictures();
  return { all: mem.engine + mem.files + mem.fonts + pics + heap, tip: ['Memory PDFed uses:', `PDF engine ${weigh(mem.engine)}`, `Open files ${weigh(mem.files)}`, ...(mem.fonts ? [`Fonts ${weigh(mem.fonts)}`] : []), `Page pictures ${weigh(pics)}`, heap ? `App ${weigh(heap)}` : 'This browser doesn’t tell what the app itself uses.'].join('\n') };
};
const picked = (): string | null => {
  const t = app.cur, c = t && cached(t, t.sel.page), n = t ? t.sel.items.length + t.sel.annots.length : 0;
  if (!t || !c || !n || text) return null;
  const f = selFrame(t, c), side = f?.F === IDENT && t.info.pages[t.sel.page].rot % 180;
  if (!f) return null;
  const [w, q] = [f.b[2] - f.b[0], f.b[3] - f.b[1]].map(Math.round), what = n > 1 ? `${n} objects` : t.sel.annots.length ? 'Comment' : KIND[c.items[t.sel.items[0]]?.kind] ?? 'Object';
  return `${what} ${side ? `${q} × ${w}` : `${w} × ${q}`} pt`;
};
export const stats = h('div', { class: 'stats' });
const item = (cls: string, label: string, v: string, tip: string) => h('span', { class: cls, title: tip }, label ? h('b', null, label) : null, v);
/** The same in a few words, for a menu. */
export const statsText = (): string => { const t = app.cur, m = used(); if (!t) return ''; const i = Math.min(t.page, t.info.pages.length - 1), [w, q] = pageSize(t, i).map((v) => v * t.info.pages[i].unit); return [t.size ? weigh(t.size) : 'Not saved yet', `${len(w)} × ${len(q)} ${INCH ? 'in' : 'mm'}`, ...(m ? [`${weigh(m.all)} memory`] : []), ...(t.info.dirty && t.size ? ['unsaved'] : [])].join(' · '); };
export const drawStats = () => {
  const t = app.cur;
  if (!t) { stats.replaceChildren(); return; }
  const m = used(), i = Math.min(t.page, t.info.pages.length - 1), [w, q] = pageSize(t, i).map((v) => v * t.info.pages[i].unit), sel = picked();
  stats.replaceChildren(
    item('s1', 'File:', t.size ? weigh(t.size) : 'not saved yet', t.size ? `Size of ${t.name}${t.info.dirty ? ' when it was last saved' : ''}` : 'This document has no file yet'),
    ...(m ? [item('s2', 'Mem:', weigh(m.all), m.tip)] : []),
    item('s3', 'Page:', `${len(w)} × ${len(q)} ${INCH ? 'in' : 'mm'}`, 'Size of this page'),
    ...(sel ? [item('s4', '', sel, 'What is selected')] : []),
    ...(t.info.dirty ? [item('s1 new', '', 'Unsaved', 'There are changes that aren’t saved yet')] : []));
};
let asking = false;
const measure = async () => {
  if (asking || document.hidden || !app.cur) return;
  asking = true;
  try { mem = await idleApi.memory(); drawStats(); } catch { /* next time */ } finally { asking = false; }
};
on(['page', 'tabs', 'doc', 'sel', 'text', 'content'], drawStats);
on(['doc', 'tabs'], () => void measure());
setInterval(() => void measure(), 4000);
