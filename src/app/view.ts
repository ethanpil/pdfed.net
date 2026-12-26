import type { AnnotSpec } from '../core/annots';
import type { Bitmap, ItemInfo, PageContent, Region, TextOp, TextState, TextStyle } from '../core/engine';
import { apply, boxMat, fromView, graphemes, IDENT, inv, mul, quads, toView, turn, union, viewPt, within, type Box, type Mat } from '../core/geom';
import { app, busy, cached, edit, emit, getContent, noSel, on, pageNo, settle, settled, whenFonts, type Tab, type Tool, type Guide } from './app';
import { $, btn, h, hex, s, toast } from './dom';
import { api, renderApi } from './rpc';

const PT = 96 / 72, MAXPX = 14e6;
/** The room around pages. */
const gap = () => (document.body.classList.contains('phone') ? 8 : 18);
const scroll = $('#scroll'), content = $('#content'), float = $('#float');
const dpr = () => Math.min(3, devicePixelRatio || 1);

export type PageEl = {
  i: number; id: number; div: HTMLDivElement; base: HTMLCanvasElement; detail: HTMLCanvasElement; lift: HTMLDivElement; ov: SVGSVGElement; g: SVGGElement;
  shown: string; asked: string; dshown: string; dasked: string; job?: { cancel: () => void }; djob?: { cancel: () => void }; hold: number;
};
export const live = new Map<number, PageEl>();
let tops: number[] = [], heights: number[] = [], widths: number[] = [], total = 0, wide = 0;

export const pageSize = (t: Tab, i: number): [number, number] => {
  const { box: b, rot } = t.info.pages[i], w = b[2] - b[0], q = b[3] - b[1];
  return rot % 180 ? [q, w] : [w, q];
};
export const k = () => (app.cur?.zoom ?? 1) * PT; // CSS pixels per point
/** User space to view space (points, top-left origin). */
const viewMat = (t: Tab, i: number): Mat => {
  const { box, rot } = t.info.pages[i], o = viewPt(box, rot, 0, 0), x = viewPt(box, rot, 1, 0), y = viewPt(box, rot, 0, 1);
  return [x[0] - o[0], x[1] - o[1], y[0] - o[0], y[1] - o[1], o[0], o[1]];
};
/** View space back to user space. */
export const viewToPage = (t: Tab, i: number): Mat => inv(viewMat(t, i));
export const paint = (c: HTMLCanvasElement, b: Bitmap) => {
  c.width = b.w; c.height = b.h;
  c.getContext('2d')!.putImageData(new ImageData(b.data as Uint8ClampedArray<ArrayBuffer>, b.w, b.h), 0, 0);
};

// ---- layout and rendering
export const relayout = () => {
  const t = app.cur;
  tops = []; heights = []; widths = []; total = gap(); wide = 0;
  if (!t) { for (const e of live.values()) e.div.remove(); live.clear(); return; }
  const z = k();
  t.info.pages.forEach((_, i) => {
    const [w, q] = pageSize(t, i);
    tops.push(total); widths.push(Math.round(w * z)); heights.push(Math.round(q * z));
    total += heights[i] + gap(); wide = Math.max(wide, widths[i]);
  });
  content.style.width = Math.max(scroll.clientWidth, wide + gap() * 2) + 'px';
  content.style.height = Math.max(scroll.clientHeight, total) + 'px';
  update();
};
const at = (y: number) => { let a = 0, b = tops.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; };
/**
 * The page that commands act on: the one last jumped to or clicked, while the view isn't scrolled or still shows all of it, else the one a third of the way down the window.
 * Near the end of the file that line sinks to the bottom, as short last pages never get up to it.
 */
const current = (t: Tab) => {
  const y = scroll.scrollTop, H = scroll.clientHeight, g = t.aim, a = g ? tops[g.page] - y : NaN, b = g ? a + heights[g.page] : NaN;
  if (g && a < H && b > 0 && (Math.abs(g.top - y) < 1 || (a >= 0 && b <= H))) return g.page;
  const end = total - H, run = Math.min(end, H / 1.5);
  return at(y + H / 3 + (run > 0 ? Math.max(0, 1 - (end - y) / run) * (H / 1.5) : 0));
};
/** A single page picked in the list stands for the one in view. It is let go once that is another page, or page commands would change a page that was left long ago. */
const unpick = (t: Tab) => { if (t.psel.size === 1 && !t.psel.has(t.page)) { t.psel = new Set(); emit('page'); } };
/** Makes page `i` the current one where it is. */
const touch = (i: number) => { const t = app.cur!; t.aim = { page: i, top: scroll.scrollTop }; if (t.page !== i) { t.page = i; emit('page'); } unpick(t); };
const left = (i: number) => Math.round((Math.max(scroll.clientWidth, wide + gap() * 2) - widths[i]) / 2);
const makePage = (i: number, id: number): PageEl => {
  const base = h('canvas', { class: 'base' }), detail = h('canvas'), lift = h('div', { class: 'lift' }), g = s('g'), ov = s('svg', { class: 'ov' }, g);
  const div = h('div', { class: 'page' }, base, detail, lift, ov);
  content.append(div);
  return { i, id, div, base, detail, lift, ov, g, shown: '', asked: '', dshown: '', dasked: '', hold: -1 };
};
export const update = () => {
  const t = app.cur;
  if (!t || !tops.length) return;
  // Keep the page being edited alive off screen, and follow it when pages move.
  const held = text?.t === t ? t.info.pages.findIndex((p) => p.id === text!.el.id) : -1;
  if (text?.t === t) { if (held < 0) void endText(); else text.page = held; }
  const y = scroll.scrollTop, H = scroll.clientHeight, a = Math.max(0, at(y) - 1), b = Math.min(tops.length - 1, at(y + H) + 1);
  const shown = Array.from({ length: b - a + 1 }, (_, i) => a + i);
  if (held >= 0 && (held < a || held > b)) shown.push(held);
  const want = new Set(shown.map((i) => t.info.pages[i].id));
  for (const [id, e] of live) if (!want.has(id)) { if (e.div.contains(document.activeElement)) for (const f of enders) f(); e.job?.cancel(); e.djob?.cancel(); e.div.remove(); live.delete(id); }
  for (const i of shown) {
    const { id } = t.info.pages[i];
    let e = live.get(id);
    if (!e) live.set(id, (e = makePage(i, id)));
    e.i = i;
    Object.assign(e.div.style, { left: left(i) + 'px', top: tops[i] + 'px', width: widths[i] + 'px', height: heights[i] + 'px' });
    const [w, q] = pageSize(t, i);
    e.ov.setAttribute('viewBox', `0 0 ${w} ${q}`);
    e.g.setAttribute('transform', `matrix(${viewMat(t, i).join(' ')})`);
    render(t, e);
  }
  const now = current(t);
  if (t.page !== now) { t.page = now; emit('page'); }
  void getContent(t, now);
  overlay();
};
const render = (t: Tab, e: PageEl) => {
  if (t.info.pages[e.i]?.id !== e.id) return; // the page is gone
  const p = t.info.pages[e.i], [w, q] = pageSize(t, e.i), want = k() * dpr(), sc = Math.min(want, Math.sqrt(MAXPX / (w * q)));
  const key = `${p.rev}:${sc.toFixed(4)}`;
  if (e.shown !== key && e.asked !== key) {
    e.job?.cancel();
    e.asked = key;
    const job = renderApi.renderPage(t.info.id, e.id, { scale: sc, x: 0, y: 0, w: w * sc, h: q * sc });
    e.job = job;
    job.then((b) => {
      if (e.asked !== key) return;
      e.shown = key; e.asked = '';
      whenFonts(b, () => { if (live.get(e.id) === e && app.cur === t) { e.shown = e.dshown = ''; render(t, e); } });
      if (e.hold >= p.rev) return; // a live edit is showing instead
      paint(e.base, b);
      e.hold = -1;
      if (!text || text.el !== e) { e.lift.replaceChildren(); e.lift.style.transform = ''; }
    }, (x: Error) => { if (e.asked === key) e.asked = ''; if (x.message !== 'cancelled') toast(x.message, 'error'); });
  }
  if (want <= sc * 1.05) { e.djob?.cancel(); e.detail.style.display = 'none'; e.dshown = e.dasked = ''; return; }
  // Too large for one canvas: sharpen just the part in view.
  const x0 = Math.max(0, scroll.scrollLeft - left(e.i)), y0 = Math.max(0, scroll.scrollTop - tops[e.i]);
  const x1 = Math.min(widths[e.i], scroll.scrollLeft + scroll.clientWidth - left(e.i)), y1 = Math.min(heights[e.i], scroll.scrollTop + scroll.clientHeight - tops[e.i]);
  if (x1 <= x0 || y1 <= y0) return;
  const r: Region = { scale: want, x: Math.round(x0 * dpr()), y: Math.round(y0 * dpr()), w: Math.round((x1 - x0) * dpr()), h: Math.round((y1 - y0) * dpr()) };
  const dk = `${p.rev}:${want}:${r.x}:${r.y}:${r.w}:${r.h}`;
  if (e.dshown === dk || e.dasked === dk) return;
  if (!e.dshown.startsWith(`${p.rev}:${want}:`)) e.detail.style.display = 'none';
  e.djob?.cancel(); e.dasked = dk;
  const job = renderApi.renderPage(t.info.id, e.id, r);
  e.djob = job;
  job.then((b) => {
    if (e.dasked !== dk) return;
    e.dshown = dk; e.dasked = '';
    if (e.hold >= p.rev) return;
    paint(e.detail, b);
    Object.assign(e.detail.style, { display: 'block', left: r.x / dpr() + 'px', top: r.y / dpr() + 'px', width: r.w / dpr() + 'px', height: r.h / dpr() + 'px' });
  }, () => { if (e.dasked === dk) e.dasked = ''; });
};
let raf = 0;
scroll.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; const t = app.cur, was = t?.page; if (t) { t.sx = scroll.scrollLeft; t.sy = scroll.scrollTop; } update(); if (t && t.page !== was) unpick(t); }); });
new ResizeObserver(() => relayout()).observe(scroll);

/** Brings page `i` to the top, or as close to it as the end of the file allows. */
export const goPage = (i: number, keepPicked = false) => {
  const t = app.cur;
  if (!t || tops[i] === undefined) return;
  scroll.scrollTop = tops[i] - gap() / 2;
  t.aim = { page: i, top: scroll.scrollTop };
  update();
  if (!keepPicked) unpick(t);
};
export const showTab = () => {
  for (const e of live.values()) { e.job?.cancel(); e.djob?.cancel(); e.div.remove(); }
  live.clear(); hover = null;
  relayout();
  if (app.cur) { scroll.scrollLeft = app.cur.sx; scroll.scrollTop = app.cur.sy; update(); }
};
export const setZoom = (z: number, cx?: number, cy?: number) => {
  const t = app.cur;
  if (!t) return;
  z = Math.max(0.05, Math.min(64, z));
  const r = scroll.getBoundingClientRect(), px = (cx ?? r.left + r.width / 2) - r.left, py = (cy ?? r.top + r.height / 2) - r.top;
  const i = at(scroll.scrollTop + py), fx = (scroll.scrollLeft + px - left(i)) / (widths[i] || 1), fy = (scroll.scrollTop + py - tops[i]) / (heights[i] || 1);
  t.zoom = z;
  relayout();
  scroll.scrollLeft = left(i) + fx * widths[i] - px;
  scroll.scrollTop = tops[i] + fy * heights[i] - py;
  update(); emit('zoom');
  if (text) void textSend({ t: 'none' });
};
/** The zoom at which a page fills this many pixels across. */
export const wholeWidth = (t: Tab, page: number, n: number) => (n - gap() * 2) / (pageSize(t, page)[0] * PT);
export const fit = (how: 'width' | 'page') => {
  const t = app.cur;
  if (!t) return;
  const q = pageSize(t, t.page)[1], a = wholeWidth(t, t.page, scroll.clientWidth), p = t.page;
  setZoom(how === 'width' ? a : Math.min(a, (scroll.clientHeight - gap()) / (q * PT)));
  goPage(p, true);
};
scroll.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  setZoom((app.cur?.zoom ?? 1) * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.deltaMode ? 0.05 : 0.008)), e.clientX, e.clientY);
}, { passive: false });
let gz = 1;
scroll.addEventListener('gesturestart', (e) => { e.preventDefault(); gz = app.cur?.zoom ?? 1; });
scroll.addEventListener('gesturechange', (e) => { e.preventDefault(); const g = e as unknown as { scale: number; clientX: number; clientY: number }; setZoom(gz * g.scale, g.clientX, g.clientY); });

// ---- overlay
type Pt = [number, number];
let hover: { page: number; item: number } | null = null;
let marquee: { page: number; a: Pt; b: Pt } | null = null;
/** Told about the page and its guides by the rulers. */
export const guideDown: { on: ((ev: PointerEvent, pid: number, g: Guide) => boolean) | null } = { on: null };
export const overlays: (() => void)[] = [];
let guides: { page: number; l: [number, number, number, number][] } | null = null;
export let draft: { page: number; el: SVGElement[] } | null = null;
let ghost: { page: number; T: Mat } | null = null;
export let crop: { page: number; id: number; rev: number; item: number | null; box: Box; full: Box; /** Axes the boxes are measured along. */ F: Mat } | null = null;
export let finds: { page: number; quads: number[][][] }[] = [];
let findCur = '';
export const setDraft = (d: typeof draft) => { draft = d; overlay(); };
export const setFinds = (f: typeof finds, cur: string) => { finds = f; findCur = cur; overlay(); };
const poly = (p: number[][], cls: string) => s('polygon', { points: p.map((q) => q.join(',')).join(' '), class: cls });
export const qpoly = (q: number[], cls: string, p: Record<string, unknown> = {}) => { const e = poly([[q[0], q[1]], [q[2], q[3]], [q[6], q[7]], [q[4], q[5]]], cls); for (const x in p) e.setAttribute(x, String(p[x])); return e; };
const boxPts = (b: Box, T: Mat = IDENT) => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => apply(T, x, y));
export const selBox = (t: Tab, c: PageContent | null = cached(t, t.sel.page)): Box | null => {
  if (!c) return null;
  const bs = [...t.sel.items.map((i) => c.items[i]?.box), ...t.sel.annots.map((a) => c.annots.find((x) => x.id === a)?.box)].filter((b): b is Box => !!b);
  return bs.length ? union(bs) : null;
};
/** The selection's box along its own axes, which are turned for a single object that sits at an angle. */
export const selFrame = (t: Tab, c: PageContent | null = cached(t, t.sel.page)): { F: Mat; b: Box } | null => {
  const o = c && single(t, c), b = selBox(t, c);
  return o?.F && o.fb ? { F: o.F, b: o.fb } : b && { F: IDENT, b };
};
/** Whether the last thing that touched the page was a finger. */
export const fingers = () => document.body.classList.contains('touch');
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
/** Handle positions in user space, named as they look on screen. The one for turning sits above the box, or where the page ends there, below or inside it. */
const handlePts = (t: Tab, page: number, b: Box, F: Mat = IDENT): Record<string, Pt> => {
  const d = (fingers() ? 46 : 22) / k(), onPage = (...ps: Pt[]) => ps.find((p) => inBox(t.info.pages[page].box, p, 0)) ?? ps[0];
  if (F !== IDENT) {
    const at: Record<string, Pt> = {}, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    for (const n of HANDLES) at[n] = apply(F, n.includes('w') ? b[0] : n.includes('e') ? b[2] : cx, n.includes('n') ? b[3] : n.includes('s') ? b[1] : cy);
    at.rot = onPage(apply(F, cx, b[3] + d), apply(F, cx, b[1] - d), apply(F, cx, b[3] - Math.min(d, (b[3] - b[1]) / 4)));
    return at;
  }
  const { box, rot } = t.info.pages[page], v = toView(box, rot, b), mx = (v[0] + v[2]) / 2, my = (v[1] + v[3]) / 2, out: Record<string, Pt> = {};
  for (const n of HANDLES) out[n] = fromView(box, rot, n.includes('w') ? v[0] : n.includes('e') ? v[2] : mx, n.includes('n') ? v[1] : n.includes('s') ? v[3] : my);
  out.rot = onPage(fromView(box, rot, mx, v[1] - d), fromView(box, rot, mx, v[3] + d), fromView(box, rot, mx, v[1] + Math.min(d, (v[3] - v[1]) / 4)));
  return out;
};
const CUR: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rot: 'grab' };
const cursorFor = (t: Tab, page: number, n: string, F: Mat) => {
  const i = (HANDLES as readonly string[]).indexOf(n);
  if (F === IDENT || i < 0) return CUR[n];
  const deg = t.info.pages[page].rot - (Math.atan2(F[1], F[0]) * 180) / Math.PI;
  return CUR[HANDLES[(((i + Math.round(deg / 45)) % 8) + 8) % 8]];
};
const drawHandles = (t: Tab, page: number, b: Box, names: readonly string[], F: Mat = IDENT, moves = true) => {
  const p = handlePts(t, page, b, F), r = (fingers() ? 6 : 4) / k(), out: SVGElement[] = [], mx = (p.nw[0] + p.se[0]) / 2, my = (p.nw[1] + p.se[1]) / 2;
  if (fingers()) {
    // Fingers need more room than what is drawn: around each handle, mostly on the outside, and what's left in the middle moves the object.
    const len = (a: string, z: string) => Math.hypot(p[a][0] - p[z][0], p[a][1] - p[z][1]) * k(), tight = (n: string) => (/^[ns]$/.test(n) && len('nw', 'ne') < 90) || (/^[ew]$/.test(n) && len('nw', 'sw') < 90);
    names = names.filter((n) => !tight(n));
    for (const n of names) {
      const [x, y] = p[n], d = Math.hypot(x - mx, y - my) || 1, o = n === 'rot' ? 0 : 9 / k();
      out.push(s('circle', { cx: x + ((x - mx) / d) * o, cy: y + ((y - my) / d) * o, r: 22 / k(), class: 'ht', 'data-h': n }));
    }
    if (moves) { const room = (n: number) => (n * k() < 24 ? (n - 24 / k()) / 2 : Math.min(12 / k(), n / 5)), ix = room(b[2] - b[0]), iy = room(b[3] - b[1]); out.push(poly(boxPts([b[0] + ix, b[1] + iy, b[2] - ix, b[3] - iy], F), 'ht')); out[out.length - 1].setAttribute('data-mv', ''); }
    // Without room outside, the handle for turning is inside the box, and has to be above what moves it.
    if (names.includes('rot') && inBox(b, apply(inv(F), ...p.rot), 0)) out.push(...out.filter((x) => x.getAttribute('data-h') === 'rot'));
  }
  for (const n of names) {
    const [x, y] = p[n];
    out.push(n === 'rot' ? s('circle', { cx: x, cy: y, r: r * 1.15, class: 'hd', 'data-h': n, style: `cursor:${CUR[n]}` }) : s('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, class: 'hd', 'data-h': n, style: `cursor:${cursorFor(t, page, n, F)}` }));
  }
  return out;
};
const single = (t: Tab, c: PageContent) => (t.sel.items.length === 1 && !t.sel.annots.length ? c.items[t.sel.items[0]] : undefined);
const handlesFor = (t: Tab, c: PageContent): readonly string[] => {
  if (t.sel.annots.length) {
    const a = t.sel.annots.map((i) => c.annots.find((x) => x.id === i));
    return t.sel.items.length || a.some((x) => !x || /^(Highlight|Underline|StrikeOut|Text)$/.test(x.type) || !(x.editable || x.type === 'Stamp')) ? [] : HANDLES;
  }
  const o = single(t, c);
  // A perfectly flat line can only stretch along its length.
  const { b, F } = selFrame(t, c)!;
  if (o?.kind === 'text') return ['nw', 'ne', 'se', 'sw', ...(o.m && (F !== IDENT || (Math.abs(o.m[1]) < 1e-3 && o.m[0] > 0 && !t.info.pages[t.sel.page].rot)) ? ['w', 'e'] : []), 'rot'];
  return b[2] - b[0] < 0.01 || b[3] - b[1] < 0.01 ? [...HANDLES] : [...HANDLES, 'rot'];
};
/** What other parts of the app draw on a page, and what their tools do when the button goes down. */
export const extras: ((t: Tab, e: PageEl) => SVGElement[])[] = [];
/** What they keep over a page besides that, and what they finish before a file is saved, closed or edited in another way. */
export const toolPanels: Partial<Record<Tool, () => Node[]>> = {};
export const pageLayers: ((t: Tab, e: PageEl) => void)[] = [];
export const enders: (() => void)[] = [];
export const toolDown: Partial<Record<Tool, (ev: PointerEvent) => void>> = {};
export const overlay = () => {
  const t = app.cur;
  for (const f of overlays) f();
  if (!t) return;
  for (const e of live.values()) {
    const out: SVGElement[] = [], c = cached(t, e.i);
    for (const f of pageLayers) f(t, e);
    e.div.style.zIndex = (crop ? crop.page : t.sel.page) === e.i ? '1' : ''; // handles can reach over the next page
    for (const [i, g] of (t.guides?.get(e.id) ?? []).entries()) { const b = t.info.pages[e.i].box, p = g.axis ? { x1: b[0], x2: b[2], y1: g.at, y2: g.at } : { x1: g.at, x2: g.at, y1: b[1], y2: b[3] }; out.push(s('line', { ...p, class: 'gl' }), s('line', { ...p, class: `gl hit g${(g.axis === 1) !== (t.info.pages[e.i].rot % 180 !== 0) ? 'h' : 'v'}`, 'data-g': i })); }
    for (const f of finds) if (f.page === e.i) f.quads.forEach((m, j) => { for (const q of m) out.push(qpoly(q, `find${findCur === `${e.i}:${j}` ? ' cur' : ''}`)); });
    if (text && text.el === e) out.push(...textOverlay());
    else if (crop?.page === e.i) {
      const b = crop.box, f = crop.full, { F } = crop, ring = (x: Box) => `M${boxPts(x, F).map((q) => q.join(' ')).join('L')}Z`;
      out.push(s('path', { class: 'shade', 'fill-rule': 'evenodd', d: ring(f) + ring(b) }), poly(boxPts(b, F), 'bx'), ...drawHandles(t, e.i, b, HANDLES, F, false));
    } else {
      if (hover?.page === e.i && c && app.tool !== 'hand') {
        const o = c.items[hover.item];
        if (o && !(t.sel.page === e.i && t.sel.items.includes(hover.item))) out.push(o.kind === 'path' && o.d ? s('path', { d: o.d, class: 'hov' }) : poly(boxPts(o.fb ?? o.box, o.F), 'hov'));
      }
      if (t.sel.page === e.i && c && (t.sel.items.length || t.sel.annots.length)) {
        const T = ghost?.page === e.i ? ghost.T : IDENT, fr = selFrame(t, c);
        if (fr) {
          const { b, F } = fr;
          if (t.sel.items.length > 1 && t.sel.items.length < 300) for (const i of t.sel.items) { const o = c.items[i]; if (o) out.push(poly(boxPts(o.fb ?? o.box, mul(o.F ?? IDENT, T)), 'bx each')); }
          out.push(poly(boxPts(b, mul(F, T)), 'bx'));
          if (!ghost && app.tool !== 'crop') out.push(...drawHandles(t, e.i, b, handlesFor(t, c), F));
        }
      }
    }
    for (const f of extras) out.push(...f(t, e));
    if (guides?.page === e.i) for (const l of guides.l) out.push(s('line', { x1: l[0], y1: l[1], x2: l[2], y2: l[3], class: 'guide' }));
    if (marquee?.page === e.i) out.push(poly(boxPts([...marquee.a, ...marquee.b] as Box), 'mq'));
    if (draft?.page === e.i) out.push(...draft.el);
    e.g.replaceChildren(...out);
  }
};

// ---- pointer helpers
export const pageAt = (ev: { clientX: number; clientY: number; target?: EventTarget | null }, strict = false): { e: PageEl; p: Pt } | null => {
  const t = app.cur, hd = (ev.target as Element | null | undefined)?.closest?.('[data-h],[data-mv],[data-tc]');
  if (!t) return null;
  let best: PageEl | null = null, bd = Infinity;
  for (const e of live.values()) {
    if (hd && e.div.contains(hd)) return { e, p: ptIn(e, ev) }; // a handle belongs to its object's page, wherever it is
    const r = e.div.getBoundingClientRect(), d = Math.max(r.left - ev.clientX, ev.clientX - r.right, r.top - ev.clientY, ev.clientY - r.bottom, 0);
    if (d < bd) { bd = d; best = e; }
  }
  return best && (!strict || bd <= 0) ? { e: best, p: ptIn(best, ev) } : null;
};
export const ptIn = (e: PageEl, ev: { clientX: number; clientY: number }): Pt => {
  const t = app.cur!, r = e.div.getBoundingClientRect(), { box, rot } = t.info.pages[e.i];
  return fromView(box, rot, (ev.clientX - r.left) / k(), (ev.clientY - r.top) / k());
};
const probe = document.createElement('canvas').getContext('2d')!;
const paths = new WeakMap<ItemInfo, Path2D>();
const inBox = (b: Box, p: Pt, m: number) => p[0] >= b[0] - m && p[0] <= b[2] + m && p[1] >= b[1] - m && p[1] <= b[3] + m;
/** An object's box and a point, both measured along the object's own axes. */
const own = (o: ItemInfo, p: Pt): [Box, Pt] => (o.F && o.fb ? [o.fb, apply(inv(o.F), ...p)] : [o.box, p]);
/** Something behind everything else: a click selects it, but dragging over it selects what's on top. */
const covers = (o: ItemInfo, f: Box, b = o.F && o.fb ? o.fb : o.box) => (b[2] - b[0]) * (b[3] - b[1]) > (o.kind === 'path' && !o.stroke ? 0.4 : 0.9) * (f[2] - f[0]) * (f[3] - f[1]);
const hit = (c: PageContent, p: Pt, px = 3): number => {
  const m = px / k();
  for (let i = c.items.length - 1; i >= 0; i--) {
    const o = c.items[i];
    if (o.hidden || !inBox(...own(o, p), m)) continue;
    if (o.kind === 'path' && o.d) {
      let q = paths.get(o);
      if (!q) paths.set(o, (q = new Path2D(o.d)));
      probe.lineWidth = Math.max(o.lw ?? 0, m * 2.4);
      if (!(o.fill && probe.isPointInPath(q, p[0], p[1])) && !probe.isPointInStroke(q, p[0], p[1])) continue;
    }
    return i;
  }
  return -1;
};
/** Whether a point is within `m` of a quad: its corners are top left, top right, bottom left and bottom right along the text, which can run in any direction. */
const inQuad = (q: number[], p: Pt, m: number) => [2, 4].every((i) => { const x = q[i] - q[0], y = q[i + 1] - q[1], L = Math.hypot(x, y) || 1, d = ((p[0] - q[0]) * x + (p[1] - q[1]) * y) / L; return d >= -m && d <= L + m; });
const hitAnnot = (c: PageContent, p: Pt, px = 3): number | null => {
  const m = px / k();
  for (let i = c.annots.length - 1; i >= 0; i--) {
    const a = c.annots[i];
    if (!inBox(a.box, p, m)) continue;
    if (/^(Highlight|Underline|StrikeOut|Redact)$/.test(a.type) && !a.geo.some((q) => inQuad(q, p, m))) continue;
    if ((a.type === 'Square' || a.type === 'Circle') && !a.fill) { const w = m + a.width; if (p[0] > a.box[0] + w && p[0] < a.box[2] - w && p[1] > a.box[1] + w && p[1] < a.box[3] - w) continue; }
    if (a.type === 'Line') { const [x0, y0, x1, y1] = a.geo[0], L = Math.hypot(x1 - x0, y1 - y0) || 1; if (Math.abs((x1 - x0) * (y0 - p[1]) - (x0 - p[0]) * (y1 - y0)) / L > m + a.width * 2) continue; }
    return a.id;
  }
  return null;
};
/** The comment or object at a point. Fingers aren't that exact, so without one there what is close by counts too. */
const under = (t: Tab, page: number, c: PageContent, p: Pt): { an: number | null; i: number } => {
  let r = { an: null as number | null, i: -1 };
  for (const px of fingers() ? [3, 12] : [3]) {
    const an = hitAnnot(c, p, px), i = an === null ? hit(c, p, px) : -1;
    if (r.i < 0 && r.an === null) r = { an, i };
    if (an !== null || (i >= 0 && !covers(c.items[i], t.info.pages[page].box))) return { an, i };
  }
  return r;
};
/** Closest caret index to a point within a text block. */
export const caretAt = (b: { m?: Mat; lines?: TextState['lines'] }, p: Pt): number => {
  const [u, v] = apply(inv(b.m!), p[0], p[1]);
  let best = b.lines![0], bd = Infinity;
  for (const l of b.lines!) { const d = v > l.v + l.asc ? v - l.v - l.asc : v < l.v + l.desc ? l.v + l.desc - v : 0; if (d < bd) { bd = d; best = l; } }
  let i = 0;
  while (i < best.xs.length - 1 && u > (best.xs[i] + best.xs[i + 1]) / 2) i++;
  // The position after a line's final break belongs to the next line.
  const last = b.lines![b.lines!.length - 1] === best;
  return Math.min(best.s + i, last ? best.e : Math.max(best.s, best.e - 1));
};

// ---- selection tool
/** Whether a page was taken off the screen, because it's no longer in the file or too far away. */
export const gone = (e: PageEl) => live.get(e.id) !== e;
/**
 * Follows the pointer over page `on` until it is released. If it already was, while the page was still busy, `past` is where, and all of it is done at once.
 * It counts as cancelled when another file comes to the front or the page goes away.
 */
export const drag = (ev: PointerEvent, on: PageEl | null, move: (e: PointerEvent) => void, up: (e: PointerEvent, cancelled: boolean) => void, past?: PointerEvent | null) => {
  const el = scroll, t = app.cur, over = () => app.cur !== t || (!!on && gone(on));
  let at = ev;
  const to = (e: PointerEvent) => { if (!over() && (e.clientX !== at.clientX || e.clientY !== at.clientY)) { at = e; move(e); } };
  if (past) { to(past); up(past, over()); return; }
  try { el.setPointerCapture(ev.pointerId); } catch { /* synthetic pointer */ }
  // Moves can have come before this was listening, so where it ends counts as one.
  const done = (e: PointerEvent, c: boolean) => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', u); el.removeEventListener('pointercancel', x); if (!c) to(e); up(e, c || over()); };
  const mine = (f: (e: PointerEvent) => void) => (e: PointerEvent) => { if (e.pointerId === ev.pointerId) f(e); }, mv = mine(to), u = mine((e) => done(e, false)), x = mine((e) => done(e, true)); // a hand can rest next to a pen
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', u); el.addEventListener('pointercancel', x);
};
/** Listens for the end of what `ev` began while something else is waited for: where it was released, and whether it was called off. */
const ending = (ev: PointerEvent) => {
  const r = { up: null as PointerEvent | null, off: false, stop: () => { for (const n of ['pointerup', 'pointercancel'] as const) removeEventListener(n, on, true); return r; } };
  const on = (e: PointerEvent) => { if (e.pointerId !== ev.pointerId) return; if (e.type === 'pointerup') r.up ??= e; else r.off = true; };
  for (const n of ['pointerup', 'pointercancel'] as const) addEventListener(n, on, true);
  return r;
};
/** Swap in a page without the dragged objects, plus those objects floating above it. */
const startLift = (t: Tab, e: PageEl) => {
  const c = cached(t, e.i), b = c && selBox(t, c);
  if (!b) return null;
  const [w, q] = pageSize(t, e.i), sc = Math.min(k() * dpr(), Math.sqrt(MAXPX / (w * q))), p = t.info.pages[e.i], v = toView(p.box, p.rot, [b[0] - 4, b[1] - 4, b[2] + 4, b[3] + 4]);
  const fg: Region = { scale: sc, x: Math.floor(Math.max(0, v[0]) * sc), y: Math.floor(Math.max(0, v[1]) * sc), w: 0, h: 0 };
  fg.w = Math.ceil(Math.min(w, v[2]) * sc) - fg.x; fg.h = Math.ceil(Math.min(q, v[3]) * sc) - fg.y;
  const st = { live: true, on: false, T: IDENT as Mat };
  const place = () => {
    if (!st.on) return; // the preview of an earlier drag can still be up
    const V = mul(viewMat(t, e.i), [k(), 0, 0, k(), 0, 0]);
    e.lift.style.transform = `matrix(${mul(mul(inv(V), st.T), V).join(',')})`;
  };
  api.lift(t.info.id, e.i, t.sel.items, t.sel.annots, { scale: sc, x: 0, y: 0, w: w * sc, h: q * sc }, fg.w > 0 && fg.h > 0 ? fg : null).then((r) => {
    if (!st.live || app.cur !== t) return;
    st.on = true;
    e.hold = p.rev; // keep renders of the unedited page from replacing the preview
    paint(e.base, r.bg); e.detail.style.display = 'none'; e.dshown = '';
    if (r.fg) { const cv = h('canvas', { style: `left:${(fg.x / sc) * k()}px;top:${(fg.y / sc) * k()}px;width:${(fg.w / sc) * k()}px;height:${(fg.h / sc) * k()}px` }); paint(cv, r.fg); e.lift.replaceChildren(cv); }
    place();
  }, () => {});
  return { set: (T: Mat) => { st.T = T; place(); }, drop: () => { st.live = false; unhold(e); } };
};
const unhold = (e: PageEl) => { e.hold = -1; e.shown = ''; e.asked = ''; e.dshown = ''; e.lift.style.transform = ''; e.lift.replaceChildren(); if (app.cur) render(app.cur, e); };
/** After a commit, leave the preview up until the real render replaces it. */
const release = (e: PageEl) => { e.hold = -1; };

const snapMove = (t: Tab, page: number, c: PageContent, b: Box, dx: number, dy: number): Pt => {
  const tol = 5 / k(), f = t.info.pages[page].box, S = new Set(t.sel.items), xs = [f[0], (f[0] + f[2]) / 2, f[2]], ys = [f[1], (f[1] + f[3]) / 2, f[3]];
  if (c.items.length < 400) c.items.forEach((o, i) => { if (!S.has(i) && !o.hidden) { xs.push(o.box[0], (o.box[0] + o.box[2]) / 2, o.box[2]); ys.push(o.box[1], (o.box[1] + o.box[3]) / 2, o.box[3]); } });
  for (const g of t.guides?.get(t.info.pages[page].id) ?? []) (g.axis ? ys : xs).push(g.at);
  const best = (own: number[], all: number[]) => { let d = tol, at: number | null = null; for (const o of own) for (const a of all) if (Math.abs(a - o) < Math.abs(d)) { d = a - o; at = a; } return at === null ? null : { d, at }; };
  const x = best([b[0] + dx, (b[0] + b[2]) / 2 + dx, b[2] + dx], xs), y = best([b[1] + dy, (b[1] + b[3]) / 2 + dy, b[3] + dy], ys);
  guides = { page, l: [...(x ? [[x.at, f[1], x.at, f[3]] as [number, number, number, number]] : []), ...(y ? [[f[0], y.at, f[2], y.at] as [number, number, number, number]] : [])] };
  return [dx + (x?.d ?? 0), dy + (y?.d ?? 0)];
};
/** A point on the guides it is close to. Ctrl leaves it where it is. */
const toGuides = (t: Tab, e: PageEl, p: Pt, m: PointerEvent): Pt => {
  const q: Pt = [...p], d = [6 / k(), 6 / k()];
  if (!m.ctrlKey && !m.metaKey) for (const g of t.guides?.get(e.id) ?? []) { const x = Math.abs(g.at - p[g.axis]); if (x < d[g.axis]) { d[g.axis] = x; q[g.axis] = g.at; } }
  return q;
};
/** Change the selection by T, or by what a function makes of it once the edits before this one are done. */
export const applyT = (by: Mat | ((t: Tab, c: PageContent) => Mat | null)): Promise<unknown> => edit(async (t) => {
  const { page, items, annots } = t.sel;
  if (!items.length && !annots.length) return null;
  let T: Mat | null, r = null;
  if (typeof by === 'function') { const c = await getContent(t, page); T = c && by(t, c); } else T = by;
  if (!T) return null;
  if (annots.length) { r = await api.updateAnnots(t.info.id, page, annots, { T }); settle(t, r, true); }
  if (items.length) r = await api.transform(t.info.id, page, items, T);
  return r;
}, true);
/** Turn the selection about its centre, in radians counterclockwise on the page. */
export const rotateBy = (r: number) => void applyT((t, c) => { const fr = selFrame(t, c); return fr && turn(r, ...apply(fr.F, (fr.b[0] + fr.b[2]) / 2, (fr.b[1] + fr.b[3]) / 2)); });
const moveSel = (ev: PointerEvent, t: Tab, e: PageEl, c: PageContent, p0: Pt, past: PointerEvent | null) => {
  const b = selBox(t, c)!;
  let moved = false, T: Mat = IDENT, lift: ReturnType<typeof startLift> = null;
  drag(ev, e, (m) => {
    if (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 4) return;
    if (!moved) { moved = true; lift = startLift(t, e); }
    let [dx, dy] = ptIn(e, m);
    dx -= p0[0]; dy -= p0[1];
    guides = null;
    if (m.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } else if (!m.ctrlKey && !m.metaKey) [dx, dy] = snapMove(t, e.i, c, b, dx, dy);
    T = [1, 0, 0, 1, dx, dy]; ghost = { page: e.i, T };
    lift?.set(T); overlay();
  }, (u, cancelled) => {
    guides = null; ghost = null;
    if (!moved || cancelled) { lift?.drop(); overlay(); return; }
    if (u.altKey && t.sel.items.length) {
      lift?.drop();
      void edit(async () => { const { page, items } = t.sel; await api.copy(t.info.id, page, items); return api.paste(t.info.id, page, [(b[0] + b[2]) / 2 + T[4], (b[1] + b[3]) / 2 + T[5]]); });
    } else void applyT(T).then((r) => (r ? release(e) : lift?.drop()));
    overlay();
  }, past);
};
/** Drags what is selected, wherever in it that starts. */
export const grab = async (ev: PointerEvent) => {
  const t = app.cur, a = pageAt(ev);
  if (!t || !a) return;
  // An edit before this can still be being stored.
  const end = ending(ev), c = (!busy() && cached(t, a.e.i)) || (await settled(t, () => pageNo(t, a.e.id))), { up, off } = end.stop();
  if (!off && c && app.cur === t && !gone(a.e) && t.sel.page === a.e.i && selBox(t, c)) moveSel(ev, t, a.e, c, a.p, up);
};
const anchorOf: Record<string, string> = { nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e' };
/** Where a handle goes as the pointer that has it moves. A finger or pen can start some way off it, and keeps that distance. */
export const handleTo = (ev: PointerEvent, e: PageEl, h: Pt | undefined) => {
  const p = ptIn(e, ev), d: Pt = h && ev.pointerType !== 'mouse' ? [h[0] - p[0], h[1] - p[1]] : [0, 0];
  return (m: PointerEvent): Pt => { const q = ptIn(e, m); return [q[0] + d[0], q[1] + d[1]]; };
};
const resizeSel = (ev: PointerEvent, t: Tab, e: PageEl, c: PageContent, name: string, past: PointerEvent | null, again: boolean) => {
  const { b, F } = selFrame(t, c)!, I = inv(F), pts = handlePts(t, e.i, b, F), o = single(t, c), mid: Pt = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], rot = name === 'rot';
  // Turning is worked out on the page, resizing along the object's own axes.
  let T: Mat = IDENT, L: Mat = IDENT, moved = false;
  const reflow = o?.kind === 'text' && (name === 'e' || name === 'w'), lift = reflow ? null : startLift(t, e);
  const a = rot ? apply(F, ...mid) : apply(I, ...pts[anchorOf[name]]), g = rot ? pts[name] : apply(I, ...pts[name]), from = o?.ang ?? 0, to = handleTo(ev, e, pts[name]);
  drag(ev, e, (m) => {
    if (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 3) return;
    const p = rot ? to(m) : apply(I, ...toGuides(t, e, to(m), m));
    moved = true;
    if (rot) {
      // Snap to the angle the object ends up at, not to how far it turned.
      let r = from + Math.atan2(p[1] - a[1], p[0] - a[0]) - Math.atan2(g[1] - a[1], g[0] - a[0]);
      if (m.shiftKey) r = (Math.round(r / (Math.PI / 12)) * Math.PI) / 12;
      const q = Math.round(r / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(r - q) < 0.035) r = q;
      T = turn(r - from, ...a);
    } else {
      const wx = g[0] - a[0], wy = g[1] - a[1];
      let sx = Math.abs(wx) > 0.01 && Math.abs(g[0] - mid[0]) > 0.01 ? (p[0] - a[0]) / wx : 1, sy = Math.abs(wy) > 0.01 && Math.abs(g[1] - mid[1]) > 0.01 ? (p[1] - a[1]) / wy : 1;
      const corner = name.length === 2, keep = corner && ((o ? o.kind !== 'path' : t.sel.items.some((i) => c.items[i].kind !== 'path') || c.annots.some((x) => x.type === 'Stamp' && t.sel.annots.includes(x.id))) !== m.shiftKey);
      if (keep) { const f = ev.pointerType !== 'mouse' ? ((p[0] - a[0]) * wx + (p[1] - a[1]) * wy) / (wx * wx + wy * wy) : Math.abs(sx) > Math.abs(sy) ? sx : sy; sx = sy = Math.max(0.01, f); }
      if (Math.abs(sx) < 0.01) sx = 0.01;
      if (Math.abs(sy) < 0.01) sy = 0.01;
      L = [sx, 0, 0, sy, a[0] - sx * a[0], a[1] - sy * a[1]];
      T = F === IDENT ? L : within(F, L);
    }
    ghost = { page: e.i, T }; lift?.set(T); overlay();
  }, (_, cancelled) => {
    ghost = null;
    if (!moved || cancelled) { lift?.drop(); overlay(); if (again && !cancelled) void openAt(ev); return; }
    if (reflow) {
      const w = (b[2] - b[0]) * L[0];
      void edit(async () => {
        const { page } = t.sel, c = await getContent(t, page);
        if (!c || single(t, c)?.kind !== 'text') return null;
        let r = await api.formatBlocks(t.info.id, page, t.sel.items, [{ t: 'para', width: w }]);
        if (name === 'w' && r.sel) r = await api.transform(t.info.id, page, r.sel.items, within(F, [1, 0, 0, 1, b[2] - w - b[0], 0]));
        return r;
      });
    } else void applyT(T).then((r) => (r ? release(e) : lift?.drop()));
    overlay();
  }, past);
};
const selectDown = async (ev: PointerEvent) => {
  const at0 = pageAt(ev), t = app.cur!, again = twice;
  if (!at0) return;
  const { e, p } = at0, name = (ev.target as Element).getAttribute?.('data-h');
  const end = ending(ev), c = (!busy() && cached(t, e.i)) || (await settled(t, () => pageNo(t, e.id))), { up, off } = end.stop();
  if (off || !c || app.cur !== t || gone(e)) return;
  if (name) { if (t.sel.page === e.i && selFrame(t, c)) resizeSel(ev, t, e, c, name, up, again); return; }
  if (c.error) toast(c.error, 'error');
  const { an, i } = under(t, e.i, c, p), same = t.sel.page === e.i, add = ev.shiftKey;
  const had = an !== null ? same && t.sel.annots.includes(an) : i >= 0 && same && t.sel.items.includes(i);
  const inside = same && !add && !up && (t.sel.items.length + t.sel.annots.length > 1) && selBox(t, c) && inBox(selBox(t, c)!, p, 0) && had;
  const full = i >= 0 && covers(c.items[i], t.info.pages[e.i].box);
  if ((an !== null || i >= 0) && !(full && !had)) {
    if (!had) {
      if (!add || !same) t.sel = noSel(e.i);
      t.sel = an !== null ? { ...t.sel, annots: [...t.sel.annots, an] } : { ...t.sel, items: [...t.sel.items, i] };
    } else if (add) t.sel = an !== null ? { ...t.sel, annots: t.sel.annots.filter((x) => x !== an) } : { ...t.sel, items: t.sel.items.filter((x) => x !== i) };
    hover = null;
    emit('sel'); overlay();
    void inside;
    if (t.sel.items.length || t.sel.annots.length) moveSel(ev, t, e, c, p, up);
    return;
  }
  const base = add && same ? t.sel : noSel(e.i);
  let moved = false;
  drag(ev, e, (m) => {
    if (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 4) return;
    moved = true;
    const q = ptIn(e, m), b: Box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    marquee = { page: e.i, a: [b[0], b[1]], b: [b[2], b[3]] };
    const over = (x: Box, y = b) => x[0] <= y[2] && x[2] >= y[0] && x[1] <= y[3] && x[3] >= y[1];
    const touches = (o: ItemInfo) => over(o.box) && (!o.F || !o.fb || over(o.fb, boxMat(b, inv(o.F))));
    t.sel = {
      page: e.i, items: [...new Set([...base.items, ...c.items.flatMap((o, j) => (!o.hidden && touches(o) && !(covers(o, t.info.pages[e.i].box) && !(o.box[0] >= b[0] && o.box[2] <= b[2])) ? [j] : []))])],
      annots: [...new Set([...base.annots, ...c.annots.filter((a) => over(a.box)).map((a) => a.id)])],
    };
    overlay();
  }, (_, cancelled) => { marquee = null; if (!moved && !cancelled) t.sel = full ? { ...base, items: [...base.items, i] } : base; emit('sel'); overlay(); }, up);
};

// ---- drawing tools
const drawDown = (ev: PointerEvent) => {
  const a = pageAt(ev), t = app.cur!, { tool, opts: o } = app;
  if (!a) return;
  const { e } = a, p = tool === 'ink' ? a.p : toGuides(t, e, a.p, ev), pts: number[] = [...p];
  let q = p;
  const col = hex(o.color), sty = `fill:none;stroke:${col};stroke-width:${o.width * k()}px;opacity:${o.alpha};stroke-linejoin:round;stroke-linecap:${tool === 'ink' ? 'round' : 'butt'}${o.dash ? `;stroke-dasharray:${o.width * 3 * k()} ${o.width * 2 * k()}` : ''}`;
  drag(ev, e, (m) => {
    q = tool === 'ink' ? ptIn(e, m) : toGuides(t, e, ptIn(e, m), m);
    const dx = q[0] - p[0], dy = q[1] - p[1];
    if (m.shiftKey && tool !== 'ink') {
      if (tool === 'line' || tool === 'arrow') { const r = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), L = Math.hypot(dx, dy); q = [p[0] + Math.cos(r) * L, p[1] + Math.sin(r) * L]; }
      else { const d = Math.max(Math.abs(dx), Math.abs(dy)); q = [p[0] + d * Math.sign(dx || 1), p[1] + d * Math.sign(dy || 1)]; }
    }
    let el: SVGElement;
    if (tool === 'ink') {
      for (const x of m.getCoalescedEvents?.() ?? [m]) { const z = ptIn(e, x), n = pts.length; if (Math.hypot(z[0] - pts[n - 2], z[1] - pts[n - 1]) * k() > 2) pts.push(...z); }
      el = s('polyline', { points: pts.join(' '), style: sty });
    } else if (tool === 'line' || tool === 'arrow') el = s('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], style: sty });
    else {
      const b = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])], f = o.fill ? sty.replace('fill:none', `fill:${hex(o.fill)}`) : sty;
      el = tool === 'rect' ? s('rect', { x: b[0], y: b[1], width: b[2], height: b[3], style: f }) : s('ellipse', { cx: b[0] + b[2] / 2, cy: b[1] + b[3] / 2, rx: b[2] / 2, ry: b[3] / 2, style: f });
    }
    draft = { page: e.i, el: [el] };
    overlay();
  }, (_, cancelled) => {
    const big = Math.hypot(q[0] - p[0], q[1] - p[1]) * k() > 4 || pts.length > 4;
    if (cancelled || !big) { draft = null; overlay(); return; }
    const st = { color: o.color, fill: o.fill, width: o.width, alpha: o.alpha, dash: o.dash }, heads: [boolean, boolean] = [false, tool === 'arrow'];
    void edit(async () => {
      const page = pageNo(t, e.id);
      if (page < 0) return null;
      t.sel = noSel(page);
      if (o.comment) {
        const box = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
        const type = ({ rect: 'Square', ellipse: 'Circle', line: 'Line', arrow: 'Line', ink: 'Ink' } as Record<string, AnnotSpec['type']>)[tool];
        return api.addAnnot(t.info.id, page, { ...st, type, geo: [tool === 'ink' ? pts : type === 'Line' ? [...p, ...q] : box], heads, author: app.author });
      }
      return api.addShape(t.info.id, page, { ...st, kind: tool === 'arrow' ? 'line' : (tool as 'rect'), geo: tool === 'ink' ? pts : [...p, ...q], heads });
    }).then(() => { draft = null; if (tool !== 'ink') setTool('select'); overlay(); });
  });
};
// ---- cropping
export const endCrop = () => { const was = crop; crop = null; float.querySelector('.cropbar')?.remove(); overlay(); if (was) emit('tool'); };
const applyCrop = (all: boolean) => {
  const c = crop, t = app.cur;
  if (!c || !t) return;
  endCrop(); setTool('select');
  void edit(async () => {
    const page = pageNo(t, c.id);
    if (page < 0 || (c.item !== null && t.info.pages[page].rev !== c.rev)) return null;
    return c.item !== null ? api.cropItem(t.info.id, page, c.item, c.box, c.F) : api.cropPages(t.info.id, all ? t.info.pages.map((_, i) => i) : [page], c.box);
  })
    .then((r) => { if (r) toast(c.item !== null ? 'Image cropped. The hidden part stays in the file and can be brought back with “Reset crop”.' : 'Page cropped. The hidden part stays in the file; use Page > Reset crop to bring it back.'); });
};
export const startCrop = (page: number, item: number | null, full: Box, box = full, F: Mat = IDENT) => {
  endCrop();
  const pg = app.cur!.info.pages[page];
  crop = { page, id: pg.id, rev: pg.rev, item, full, box: [...box] as Box, F };
  float.append(h('div', { class: 'bar cropbar' }, h('span', null, item !== null ? 'Drag the handles to crop the image' : 'Drag the handles to crop the page'),
    h('button', { class: 'b', type: 'button', onclick: () => { endCrop(); setTool('select'); } }, 'Cancel'),
    item === null && app.cur!.info.pages.length > 1 ? h('button', { class: 'b', type: 'button', onclick: () => applyCrop(true) }, 'Crop all pages') : null,
    h('button', { class: 'b pri', type: 'button', onclick: () => applyCrop(false) }, 'Crop')));
  emit('tool'); overlay();
};
export const confirmCrop = () => applyCrop(false);
export const cropSelected = async () => {
  const t = app.cur, was = crop, { tool } = app;
  if (!t) return;
  await endText(); // storing open text changes its page, and that ends a crop
  const c = await settled(t, () => (t.sel.items.length ? t.sel.page : t.page)), i = t.sel.items[0];
  if (app.cur !== t || app.tool !== tool || crop !== was) return;
  if (t.sel.items.length === 1 && c?.items[i]?.kind === 'image') { showSel(); const o = c.items[i], b = o.fb ?? o.box; startCrop(t.sel.page, i, b, b, o.F); }
  else startCrop(t.page, null, t.info.pages[t.page].box);
};
const cropDown = (ev: PointerEvent) => {
  const a = pageAt(ev), t = app.cur!;
  if (!a) return;
  if (!crop || crop.page !== a.e.i) { if (crop?.item === null || !crop) startCrop(a.e.i, null, t.info.pages[a.e.i].box); else return; }
  const c = crop!, b0 = [...c.box] as Box, name = (ev.target as Element).getAttribute?.('data-h'), f = c.full, { e } = a, I = inv(c.F), p = apply(I, ...a.p);
  const pts = handlePts(t, e.i, b0, c.F), whole = b0.every((v, i) => Math.abs(v - f[i]) < 0.01), cl = (v: number, i: 0 | 1) => Math.max(f[i], Math.min(f[i + 2], v)), to = handleTo(ev, e, name ? pts[name] : undefined);
  drag(ev, e, (m) => {
    const q = apply(I, ...to(m));
    if (name) {
      const o = apply(I, ...pts[anchorOf[name]]), g = apply(I, ...pts[name]), mx = Math.abs(g[0] - (b0[0] + b0[2]) / 2) > 0.01, my = Math.abs(g[1] - (b0[1] + b0[3]) / 2) > 0.01;
      const x = mx ? [o[0], cl(q[0], 0)] : [b0[0], b0[2]], y = my ? [o[1], cl(q[1], 1)] : [b0[1], b0[3]];
      c.box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
    } else if (whole || !inBox(b0, p, 0)) c.box = [cl(Math.min(p[0], q[0]), 0), cl(Math.min(p[1], q[1]), 1), cl(Math.max(p[0], q[0]), 0), cl(Math.max(p[1], q[1]), 1)];
    else { const dx = Math.max(f[0] - b0[0], Math.min(f[2] - b0[2], q[0] - p[0])), dy = Math.max(f[1] - b0[1], Math.min(f[3] - b0[3], q[1] - p[1])); c.box = [b0[0] + dx, b0[1] + dy, b0[2] + dx, b0[3] + dy]; }
    overlay();
  }, (_, cancelled) => { if (cancelled || c.box[2] - c.box[0] < 4 || c.box[3] - c.box[1] < 4) { c.box = b0; overlay(); } });
};

// ---- text editing
type TextSess = { t: Tab; el: PageEl; page: number; st: TextState; a: number; b: number; ta: HTMLTextAreaElement; pend: number; /** Length once every pending edit has been applied. */ len: number; cv: HTMLCanvasElement; goal: number | null; isNew: boolean;
  /** The characters with every edit so far, which the field that has the keyboard holds as well. Keyboards on the screen look at what is around the caret, and change it as they like. */
  mir: string[]; /** A word is being put together, and the field mustn't be touched. */ comp: boolean };
export let text: TextSess | null = null;
let starting = false;
const lineOf = (st: TextState, i: number) => { for (let j = st.lines.length - 1; j >= 0; j--) if (i >= st.lines[j].s) return j; return 0; };
/** The box around the text being edited, along its lines. */
const textBox = ({ lines: ls, width: w }: TextState): Box => [w ? 0 : Math.min(0, ...ls.map((l) => l.xs[0])), ls[ls.length - 1].v + ls[ls.length - 1].desc, w || Math.max(...ls.map((l) => l.xs[l.xs.length - 1]), 4), ls[0].v + ls[0].asc];
const textOverlay = (): SVGElement[] => {
  const { st, a, b } = text!, out: SVGElement[] = [];
  out.push(poly(boxPts(textBox(st), st.m), 'bx each'));
  if (a !== b) for (const q of quads(st, Math.min(a, b), Math.max(a, b))) out.push(qpoly(q, 'tsel'));
  else {
    const l = caretLine(st, b);
    if (l) out.push(s('line', { x1: l[0][0], y1: l[0][1], x2: l[1][0], y2: l[1][1], class: 'caret' }));
  }
  if (fingers()) for (const n of a === b ? ['b'] : ['a', 'b']) {
    // Below the line, where the finger doesn't cover the words.
    const l = caretLine(st, n === 'a' ? Math.min(a, b) : Math.max(a, b));
    if (!l) continue;
    const d = Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) || 1, at = (r: number) => [l[0][0] + ((l[0][0] - l[1][0]) / d) * (r / k()), l[0][1] + ((l[0][1] - l[1][1]) / d) * (r / k())], [c, h] = [at(9), at(15)];
    out.push(s('circle', { cx: h[0], cy: h[1], r: 20 / k(), class: 'ht', 'data-tc': n }), s('circle', { cx: c[0], cy: c[1], r: 7 / k(), class: 'grip' }));
  }
  return out;
};
/** The characters as a field holds them. It turns every kind of line break into the same one, and some fonts have such a letter. */
const inField = (st: TextState) => st.chars.map((c) => c.replace(/\r\n?/g, '\n'));
const showText = (st: TextState) => {
  const x = text!;
  x.st = st;
  if (st.img && st.region) {
    paint(x.cv, st.img);
    const f = k() / st.region.scale;
    x.cv.style.cssText = `left:${st.region.x * f}px;top:${st.region.y * f}px;width:${st.region.w * f}px;height:${st.region.h * f}px`;
    x.el.lift.style.transform = '';
    if (x.cv.parentNode !== x.el.lift) x.el.lift.replaceChildren(x.cv);
  } else x.cv.remove();
  if (!x.pend) { x.mir = inField(st); x.len = st.chars.length; x.a = Math.min(x.a, st.chars.length); x.b = Math.min(x.b, st.chars.length); }
  if (st.subs) toast(`${st.subs === 1 ? 'One character isn’t' : `${st.subs} characters aren’t`} in this PDF’s embedded font, so a close match is used.`);
  placeTa(); emit('text'); overlay();
};
const placeTa = () => {
  const x = text;
  if (!x) return;
  const l = x.st.lines[lineOf(x.st, x.b)], p = l && viewPt(x.t.info.pages[x.page].box, x.t.info.pages[x.page].rot, ...apply(x.st.m, l.xs[Math.min(x.b - l.s, l.xs.length - 1)] ?? 0, l.v));
  if (p) { x.ta.style.left = left(x.page) + p[0] * k() + 'px'; x.ta.style.top = tops[x.page] + p[1] * k() - 14 + 'px'; }
  tell(x);
};
/** Puts the text and what is picked of it into the field that has the keyboard. */
const tell = (x: TextSess) => {
  if (x.comp) return;
  const v = x.mir.join(''), at = (i: number) => x.mir.slice(0, i).join('').length, a = at(Math.min(x.a, x.b)), b = at(Math.max(x.a, x.b));
  if (x.ta.value !== v) x.ta.value = v;
  if (x.ta.selectionStart !== a || x.ta.selectionEnd !== b) x.ta.setSelectionRange(a, b);
};
/** The caret as a line on the page, from the bottom up. */
const caretLine = (st: TextState, i: number): [Pt, Pt] | null => { const l = st.lines[lineOf(st, i)]; if (!l) return null; const u = l.xs[Math.min(i - l.s, l.xs.length - 1)]; return [apply(st.m, u, l.v + l.desc), apply(st.m, u, l.v + l.asc)]; };
/** How much of the view is behind the bar for what is selected, which lies on top of it on tablets. */
const covered = () => { const f = document.querySelector<HTMLElement>('#stage>.pfoot'); return f?.childElementCount ? f.offsetHeight + 14 : 0; };
/** Scrolls no further than it takes to see the caret. */
export const keepCaret = () => {
  const x = text, l = x && caretLine(x.st, x.b);
  if (!x || !l) return;
  const { box, rot } = x.t.info.pages[x.page], b = toView(box, rot, [Math.min(l[0][0], l[1][0]), Math.min(l[0][1], l[1][1]), Math.max(l[0][0], l[1][0]), Math.max(l[0][1], l[1][1])]), room = 28;
  const go = (lo: number, hi: number, from: number, size: number) => (hi + room > from + size ? Math.min(lo - room, hi + room - size) : lo - room < from ? lo - room : from);
  const y = go(tops[x.page] + b[1] * k(), tops[x.page] + b[3] * k(), scroll.scrollTop, scroll.clientHeight - covered()), z = go(left(x.page) + b[0] * k(), left(x.page) + b[2] * k(), scroll.scrollLeft, scroll.clientWidth);
  if (y !== scroll.scrollTop) scroll.scrollTop = y;
  if (z !== scroll.scrollLeft) scroll.scrollLeft = z;
};
export const textSend = async (op: TextOp) => {
  const x = text;
  if (!x) return;
  if (op.t === 'undo' || op.t === 'redo') endWord(x);
  x.pend++;
  try { const st = await api.textOp(op, k() * dpr()); x.pend--; if (text === x) { showText(st); if (op.t !== 'none' && op.t !== 'fmt') keepCaret(); } return st; } catch (e) {
    x.pend--; toast((e as Error).message, 'error');
    // What didn't make it into the text mustn't stay in the field either.
    if (text === x && !x.pend) { const n = x.st.chars.length; x.mir = inField(x.st); x.len = n; x.a = Math.min(x.a, n); x.b = Math.min(x.b, n); x.comp = false; placeTa(); emit('text'); overlay(); }
  }
};
/** Put text at the caret, in place of anything selected. */
export const insert = async (str: string): Promise<void> => {
  const x = text;
  if (!x) return;
  endWord(x);
  const done = enter(x, str);
  // The next key changes what the field holds, so that has to be up to date by then.
  tell(x);
  return done;
};
/** The same for what came from the field, which has it already. */
const enter = async (x: TextSess, str: string): Promise<void> => {
  const a = Math.min(x.a, x.b), z = Math.max(x.a, x.b), clean = str.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC');
  const put = graphemes(clean), n = put.length;
  x.mir = [...x.mir.slice(0, a), ...put, ...x.mir.slice(z)]; // long texts are too much for one call
  x.a = x.b = a + n; x.len += n - (z - a);
  x.goal = null;
  // A letter with marks takes several characters if no font has it in one piece, and the caret goes behind them all.
  const st = await textSend({ t: 'ins', at: a, del: z - a, text: str });
  if (!st && text === x && !x.pend) { x.a = a; x.b = Math.min(z, x.len); placeTa(); emit('text'); overlay(); }
  const more = (st?.added ?? n) - n;
  if (!more || text !== x) return;
  for (const c of ['a', 'b'] as const) if (x[c] >= a + n) x[c] += more;
  if (x.pend) {
    x.len += more;
    // The places of what is typed next are counted in these.
    if (put.every((c, i) => x.mir[a + i] === c)) x.mir = [...x.mir.slice(0, a), ...inField(st!).slice(a, a + n + more), ...x.mir.slice(a + n)];
  }
  placeTa(); emit('text'); overlay();
};
/** The words picked in the text being edited. */
export const pickedText = () => (text ? text.st.chars.slice(Math.min(text.a, text.b), Math.max(text.a, text.b)).join('') : '');
/** Hands the keyboard back to the text being edited, if there is any. */
export const toText = () => { if (!keyboard.away) text?.ta.focus({ preventScroll: true }); };
/** Whether something else is in the place of the keyboard on the screen. */
export const keyboard = { away: false };
// Buttons and empty spots around the page don't take it away in the first place.
window.addEventListener('mousedown', (e) => { if (text && !(e.target as Element).closest?.('#scroll,input,select,textarea,label,dialog,[draggable]')) e.preventDefault(); }, true);
export const formatText = (patch: Partial<TextStyle>) => { const x = text; if (x) { void textSend({ t: 'fmt', a: Math.min(x.a, x.b), b: Math.max(x.a, x.b), patch }); toText(); } };
export const textStyleNow = (): TextStyle | null => {
  const x = text;
  if (!x) return null;
  if (x.st.pending) return x.st.pending;
  const i = x.a === x.b ? Math.max(0, x.b - 1) : Math.min(x.a, x.b);
  return x.st.styles[x.st.cs[i] ?? 0];
};
const move = (dir: 'l' | 'r' | 'u' | 'd' | 'home' | 'end' | 'top' | 'bot', shift: boolean, word: boolean) => {
  const x = text!;
  endWord(x);
  const { st } = x, n = st.chars.length;
  let p = x.b;
  if (dir === 'l' || dir === 'r') {
    if (!shift && x.a !== x.b) p = dir === 'l' ? Math.min(x.a, x.b) : Math.max(x.a, x.b);
    else if (!word) p += dir === 'l' ? -1 : 1;
    else { const sp = (i: number) => (i < n ? /\s/.test(st.chars[i]) : !x.pend); if (dir === 'l') { while (p > 0 && sp(p - 1)) p--; while (p > 0 && !sp(p - 1)) p--; } else { while (p < n && !sp(p)) p++; while (p < n && sp(p)) p++; } }
  } else if (dir === 'top') p = 0;
  else if (dir === 'bot') p = n;
  else {
    const j = lineOf(st, p), l = st.lines[j];
    if (dir === 'home') p = l.s;
    else if (dir === 'end') p = j === st.lines.length - 1 ? l.e : Math.max(l.s, l.e - 1);
    else {
      x.goal ??= l.xs[p - l.s];
      const q = st.lines[j + (dir === 'u' ? -1 : 1)];
      if (!q) p = dir === 'u' ? 0 : n;
      else { let i = 0; while (i < q.xs.length - 1 && x.goal > (q.xs[i] + q.xs[i + 1]) / 2) i++; p = Math.min(q.s + i, q === st.lines[st.lines.length - 1] ? q.e : Math.max(q.s, q.e - 1)); }
    }
  }
  if (dir !== 'u' && dir !== 'd') x.goal = null;
  // The caret can be ahead of the last reply while typing fast.
  x.b = Math.max(0, Math.min(x.pend ? x.len : n, p));
  if (!shift) x.a = x.b;
  placeTa(); emit('text'); overlay(); keepCaret();
};
export const selectAllText = () => { const x = text; if (x) { endWord(x); x.a = 0; x.b = x.pend ? x.len : x.st.chars.length; placeTa(); emit('text'); overlay(); } };
/** On a phone, sliding along the space bar moves the caret. On a Mac, some keys that only fields know do. */
const slid = () => {
  const x = text;
  if (!x || x.comp || x.pend || document.activeElement !== x.ta || x.ta.value !== x.mir.join('')) return;
  const at = (o: number) => { let i = 0; for (let n = 0; i < x.mir.length && n < o; i++) n += x.mir[i].length; return i; }, a = at(x.ta.selectionStart), b = at(x.ta.selectionEnd);
  if (a === Math.min(x.a, x.b) && b === Math.max(x.a, x.b)) return;
  x.a = a; x.b = b; x.goal = null;
  placeTa(); emit('text'); overlay(); keepCaret();
};
document.addEventListener('selectionchange', slid);
/** Phones only bring up the keyboard for a field that gets it right when the page is touched, but the one for the text comes a moment later. This one keeps it open until then, and what is typed meanwhile, which would be shortcuts otherwise. */
const kb = h('textarea', { id: 'kb', tabindex: '-1', 'aria-hidden': 'true' });
document.body.append(kb);
/** Keys pressed there that do something else than type, such as moving the caret, each with what was typed before it. */
let early: [string, KeyboardEvent][] = [];
kb.addEventListener('keydown', (e) => {
  if (e.isComposing || !(/^(Arrow|Home|End|Backspace|Delete|Escape|Tab)/.test(e.key) || ((e.ctrlKey || e.metaKey) && !e.altKey && /^([abiu]|enter)$/i.test(e.key)))) return;
  e.preventDefault(); early.push([kb.value, e]); kb.value = '';
});
export const holdKeys = () => { if (document.activeElement === kb) return; early = []; kb.value = ''; kb.focus({ preventScroll: true }); };
const letKeys = () => { if (document.activeElement === kb) scroll.focus({ preventScroll: true }); };
/** Whether the keyboard on the screen takes its part of the window. */
export const keysUp = () => { const w = window.visualViewport; return !!w && w.scale < 1.05 && document.documentElement.clientHeight - w.height > 120; };
/** Whatever changed in the field, by a key, a suggestion, a correction or by voice, changes in the text. */
const read = (x: TextSess) => {
  const { mir, ta } = x, v = ta.value, c = ta.selectionEnd;
  let i = 0, o = 0, j = mir.length, e = v.length;
  // What follows the caret wasn't typed.
  while (j > 0 && e - mir[j - 1].length >= c && v.endsWith(mir[j - 1], e)) e -= mir[--j].length;
  while (i < j && o + mir[i].length <= e && v.startsWith(mir[i], o)) o += mir[i++].length;
  // An accent belongs to the letter before it.
  if (i && /^\p{M}/u.test(v.slice(o, e))) o -= mir[--i].length;
  const put = v.slice(o, e);
  // Words in these are spelled out in other signs first.
  if ((i === j && !put) || (x.comp && /[\u1100-\u11ff\u3040-\u318f\u3400-\u9fff\uac00-\ud7af]/.test(put))) return;
  x.a = i; x.b = j;
  void enter(x, put);
};
/** Ends the word being put together and keeps it, so that the caret can go elsewhere and the field can be changed. */
const endWord = (x: TextSess) => { if (x.comp) { x.comp = false; read(x); } };
const makeTa = () => {
  const ta = h('textarea', { id: 'ta', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Edit text' });
  const mac = /Mac|iP/.test(navigator.platform);
  if (fingers()) ta.autocapitalize = 'sentences';
  const typed = () => { if (text?.ta === ta) read(text); };
  ta.addEventListener('compositionstart', () => { if (text) text.comp = true; });
  ta.addEventListener('input', (e) => { if (text) text.comp = (e as InputEvent).isComposing; typed(); });
  ta.addEventListener('compositionend', () => { if (text) text.comp = false; typed(); placeTa(); });
  ta.addEventListener('beforeinput', (e) => { if (/^history/.test(e.inputType)) { e.preventDefault(); void textSend({ t: e.inputType === 'historyUndo' ? 'undo' : 'redo' }); } });
  const del = (d: number, word: boolean) => {
    const x = text!;
    if (x.a === x.b) { const o = x.b; move(d < 0 ? 'l' : 'r', true, word); x.a = o; }
    if (x.a !== x.b) void insert('');
  };
  ta.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const ctl = e.ctrlKey || e.metaKey, word = mac ? e.altKey : e.ctrlKey, sh = e.shiftKey, x = text!, st = textStyleNow();
    const nav: Record<string, Parameters<typeof move>[0]> = { ArrowLeft: 'l', ArrowRight: 'r', ArrowUp: 'u', ArrowDown: 'd', Home: 'home', End: 'end' };
    if (nav[e.key]) { let d = nav[e.key]; if (ctl && (d === 'home' || d === 'u')) d = 'top'; else if (ctl && (d === 'end' || d === 'd')) d = 'bot'; else if (mac && e.metaKey && (d === 'l' || d === 'r')) d = d === 'l' ? 'home' : 'end'; move(d, sh, word); }
    else if (e.key === 'Backspace') del(-1, word);
    else if (e.key === 'Delete') del(1, word);
    else if (e.key === 'Escape') void finishText();
    else if (e.key === 'Tab') void insert('    ');
    else if (ctl && !e.altKey && e.key.toLowerCase() === 'a') selectAllText();
    else if (ctl && e.key.toLowerCase() === 'z') void textSend({ t: sh ? 'redo' : 'undo' });
    else if (ctl && e.key.toLowerCase() === 'y') void textSend({ t: 'redo' });
    else if (ctl && e.key.toLowerCase() === 'b') formatText({ bold: !st?.bold });
    else if (ctl && e.key.toLowerCase() === 'i') formatText({ italic: !st?.italic });
    else if (ctl && e.key.toLowerCase() === 'u') formatText({ under: !st?.under });
    else if (ctl && e.key === 'Enter') void finishText();
    else { if (!ctl) e.stopPropagation(); return; }
    e.preventDefault(); e.stopPropagation();
  });
  ta.addEventListener('copy', (e) => { e.clipboardData!.setData('text/plain', pickedText()); e.preventDefault(); });
  ta.addEventListener('cut', (e) => { e.clipboardData!.setData('text/plain', pickedText()); e.preventDefault(); if (text!.a !== text!.b) void insert(''); });
  ta.addEventListener('paste', (e) => { e.preventDefault(); e.stopPropagation(); const v = e.clipboardData!.getData('text/plain'); if (v) void insert(v); });
  return ta;
};
/** The zoom from before words were brought closer, and after. */
let nearer: { t: Tab; from: number; to: number; left: number; top: number; at: () => [number, number] } | null = null;
/** Words too small to read are no good to type in. `high` is how high a line is on the screen, and `at` where it is, in the window. */
export const closeUp = (high: number, at: () => [number, number]) => {
  const t = app.cur, to = t ? Math.min(6, (t.zoom * 19) / Math.max(1, high)) : 0;
  if (!t || !(fingers() || document.body.classList.contains('phone'))) return;
  // Going back is about what was typed last, even if it needed no closer look.
  if (nearer?.t === t && nearer.to === t.zoom) nearer.at = at;
  if (high > 15) return;
  nearer = { ...(nearer?.t === t && nearer.to === t.zoom ? nearer : { t, from: t.zoom, left: scroll.scrollLeft, top: scroll.scrollTop }), to, at };
  setZoom(to, ...at());
};
/** Back to how it was before, unless the zoom was changed since. */
export const stepBack = () => {
  const n = nearer; nearer = null;
  if (!n || app.cur !== n.t || n.t.zoom !== n.to) return;
  const r = scroll.getBoundingClientRect(), seen = (y: number) => y > r.top && y < r.bottom - 20, was = n.at();
  // Whoever has scrolled on to something else stays there.
  if (!seen(was[1])) { setZoom(n.from); return; }
  setZoom(n.from, ...was);
  // Unless that would put what was typed out of sight.
  if (seen(n.at()[1] + scroll.scrollTop - n.top)) { scroll.scrollLeft = n.left; scroll.scrollTop = n.top; }
};
/** Puts what was typed on the page and is done with it. */
export const finishText = () => endText().then(stepBack);
export const beginText = async (on: number, item: number | null, at1: Pt | null, fresh?: { m: Mat; width: number }) => {
  const t = app.cur!, { id, rev } = t.info.pages[on];
  holdKeys();
  await endText();
  if (starting) return;
  starting = true;
  try {
    // Queue behind any edit still in flight. After one that changed this page, its texts can have other numbers.
    await edit(async () => null, true);
    const el = live.get(id), page = pageNo(t, id);
    if (!el || page < 0 || (item !== null && t.info.pages[page].rev !== rev)) return;
    const [w, q] = pageSize(t, page), sc = Math.min(k() * dpr(), Math.sqrt(MAXPX / (w * q)));
    const bg = item !== null ? api.lift(t.info.id, page, [item], [], { scale: sc, x: 0, y: 0, w: w * sc, h: q * sc }, null) : null;
    const st = await api.textBegin(t.info.id, page, item, k() * dpr(), fresh && { ...fresh, style: { ...app.text, family: app.text.family.startsWith('doc:') ? 'arimo' : app.text.family } });
    const under = await bg;
    if (app.cur !== t) { void api.textCancel(); return; }
    const ta = makeTa();
    content.append(ta);
    const c = at1 && st.lines.length ? caretAt(st, at1) : st.chars.length;
    const x = (text = { t, el, page, st, a: c, b: c, ta, pend: 0, len: st.chars.length, cv: h('canvas'), goal: null, isNew: item === null, mir: inField(st), comp: false });
    if (under) { el.hold = t.info.pages[page].rev; el.detail.style.display = 'none'; el.dshown = ''; paint(el.base, under.bg); }
    t.sel = noSel(page); hover = null;
    showText(st); emit('sel');
    while (early.length && text === x) {
      const [s, e] = early.shift()!;
      if (s) void insert(s);
      // To move along the lines, they have to be known with what was just typed.
      await textSend({ t: 'none' });
      if (text === x) ta.dispatchEvent(new KeyboardEvent('keydown', e));
    }
    if (text !== x) return;
    ta.focus({ preventScroll: true });
    const l = caretLine(st, c);
    // Asked again in the end, the caret is somewhere else, and the page can be too far away to be there.
    if (l) closeUp(Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) * k(), () => { const r = scroll.getBoundingClientRect(), i = pageNo(t, id), p = t.info.pages[i], [u, v] = p ? viewPt(p.box, p.rot, ...(caretLine(x.st, x.b) ?? l)[0]) : [NaN, NaN]; return [r.left - scroll.scrollLeft + left(i) + u * k(), r.top - scroll.scrollTop + tops[i] + v * k()]; });
    keepCaret();
    if (kb.value) void insert(kb.value);
  } catch (e) { toast((e as Error).message, 'error'); } finally { starting = false; early = []; kb.value = ''; letKeys(); }
};
/** Finish text editing and write the result to the page. */
export const endText = async (cancel = false): Promise<void> => {
  // A field that still has focus hasn't reported its value yet.
  const f = document.activeElement as HTMLElement | null;
  if (f?.closest('#props')) f.blur();
  for (const e of enders) e();
  const x = text;
  if (!x) { await edit(async () => null, true); if (text) await endText(cancel); return; } // it can just have been opened
  text = null;
  x.ta.remove();
  if (cancel) { await api.textCancel(); unhold(x.el); emit('text', 'sel'); overlay(); return; }
  const r = await edit(async () => api.textCommit());
  if (r) release(x.el); else unhold(x.el);
  emit('text', 'sel'); overlay();
};
const wordAt = (st: TextState, c: number): [number, number] => { const w = (i: number) => /[^\s.,;:!?()"“”]/.test(st.chars[i] ?? ' '); let i = c, j = c; while (i > 0 && w(i - 1)) i--; while (j < st.chars.length && w(j)) j++; return [i, j]; };
/** Before a menu for the text being edited: picks the word there, if there is one, unless there is a selection. */
export const pickWord = (ev: MouseEvent) => {
  const x = text, a = x && pageAt(ev);
  if (x) endWord(x);
  if (!x || !a || a.e !== x.el || x.a !== x.b || x.pend || !inText(x, a.p)) return;
  [x.a, x.b] = wordAt(x.st, caretAt(x.st, a.p));
  placeTa(); emit('text'); overlay();
};
/** Whether a spot on the page is in the text being edited. */
const inText = ({ st }: TextSess, p: Pt) => {
  const b = textBox(st);
  // Words can stick out of the box, and an empty one needs some room to click in.
  for (const l of st.lines) { b[0] = Math.min(b[0], l.xs[0]); b[2] = Math.max(b[2], l.xs[l.xs.length - 1], 20); }
  return inBox(b, apply(inv(st.m), ...p), 6 / k());
};
/** Puts the caret there, or picks the word or the paragraph for two or three clicks. */
const pickAt = (x: TextSess, p: Pt, n: number, shift: boolean) => {
  const { st } = x, c = caretAt(st, p);
  x.b = c; if (!shift) x.a = c;
  x.goal = null;
  if (n === 2) [x.a, x.b] = wordAt(st, c);
  else if (n >= 3) { const l = st.chars, i = c ? l.lastIndexOf('\n', c - 1) + 1 : 0; let j = l.indexOf('\n', c); if (j < 0) j = l.length; x.a = i; x.b = j; }
  if (x.pend) {
    // What was just typed isn't on the page yet, and moves what comes after it.
    const now = inField(st), more = x.mir.length - now.length; let i = 0;
    while (i < now.length && x.mir[i] === now[i]) i++;
    for (const c of ['a', 'b'] as const) if (x[c] >= i) x[c] = Math.max(i, x[c] + more);
  }
  placeTa(); emit('text'); overlay();
};
const textDown = async (ev: PointerEvent) => {
  const a = pageAt(ev), t = app.cur!;
  if (!a) return;
  const { e, p } = a, grip = (ev.target as Element).getAttribute?.('data-tc');
  if (text) endWord(text);
  if (text && grip) {
    const x = text, n = clicks, [lo, hi] = [Math.min(x.a, x.b), Math.max(x.a, x.b)], l = caretLine(x.st, grip === 'a' ? lo : hi);
    if (!l) return;
    // The finger is below what it moves.
    const off = [(l[0][0] + l[1][0]) / 2 - p[0], (l[0][1] + l[1][1]) / 2 - p[1]], one = lo === hi;
    let moved = false;
    if (!one) { x.a = grip === 'a' ? hi : lo; x.b = grip === 'a' ? lo : hi; }
    drag(ev, e, (m) => {
      // A tap is never quite still.
      if (text !== x || (!moved && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 4)) return;
      moved = true;
      const q = ptIn(e, m), c = caretAt(x.st, [q[0] + off[0], q[1] + off[1]]);
      if (!one && c === x.a) return; // one letter at least
      x.b = c; if (one) x.a = c;
      x.goal = null;
      placeTa(); emit('text'); overlay();
    }, (_, cancelled) => { if (text === x) { if (!moved && !cancelled && inText(x, p)) pickAt(x, p, n, false); x.ta.focus({ preventScroll: true }); keepCaret(); } });
    return;
  }
  if (text && text.page === e.i) {
    const x = text;
    if (inText(x, p)) {
      pickAt(x, p, clicks, ev.shiftKey);
      // The keyboard may have been put away, and only comes back for a field that didn't have it.
      if (fingers() && ev.pointerType === 'touch' && !keysUp()) x.ta.blur();
      if (fingers()) x.ta.focus({ preventScroll: true });
      const multi = clicks > 1;
      drag(ev, e, (m) => { if (!multi && text === x) { x.b = caretAt(x.st, ptIn(e, m)); placeTa(); emit('text'); overlay(); } }, () => x.ta.focus({ preventScroll: true }));
      return;
    }
  }
  const was = !!text, now = cached(t, e.i);
  if (app.tool === 'text' || (now && hitText(now, p) >= 0)) holdKeys();
  // The button can be released while the previous edit is still being written.
  const end = ending(ev);
  let c: PageContent | null;
  try { await endText(); c = await settled(t, () => pageNo(t, e.id)); } finally { end.stop(); }
  if (!c || end.off || app.cur !== t || gone(e)) { letKeys(); return; }
  const i = hitText(c, p);
  if (i >= 0) { void beginText(e.i, i, p); return; }
  if (was && app.tool !== 'text') { letKeys(); stepBack(); return; }
  let q = p;
  const place = () => {
    marquee = null; overlay();
    const { rot } = t.info.pages[e.i], r = (rot * Math.PI) / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r));
    const v = toView(t.info.pages[e.i].box, rot, [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]), area = (v[2] - v[0]) * k() > 12;
    const o = fromView(t.info.pages[e.i].box, rot, v[0], v[1] + app.text.size * (area ? 0.9 : 0.35));
    void beginText(e.i, null, null, { m: [co, si, -si, co, o[0], o[1]], width: area ? v[2] - v[0] : 0 });
  };
  if (end.up) { q = ptIn(e, end.up); place(); return; }
  drag(ev, e, (m) => { q = ptIn(e, m); marquee = { page: e.i, a: p, b: q }; overlay(); }, (_, cancelled) => { if (cancelled) { marquee = null; overlay(); letKeys(); } else place(); });
};
/** Where text without a place of its own starts on a page: near the corner that is at the top left on screen, upright and as wide as the page allows. */
export const textSpot = (t: Tab, page: number): { m: Mat; width: number } => {
  const { box, rot } = t.info.pages[page], [w, q] = pageSize(t, page), x = Math.min(72, w / 8), o = fromView(box, rot, x, Math.min(90, q / 8 + app.text.size));
  const r = (rot * Math.PI) / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r));
  return { m: [co, si, -si, co, o[0], o[1]], width: w - 2 * x };
};
const hitText = (c: PageContent, p: Pt) => { for (let i = c.items.length - 1; i >= 0; i--) { const o = c.items[i]; if (o.kind === 'text' && !o.hidden && o.lines?.length && inBox(...own(o, p), 2 / k())) return i; } return -1; };

// ---- dispatch
export const setTool = (n: typeof app.tool) => {
  if (n !== app.tool) { if (crop && n !== 'crop') endCrop(); if (n !== 'text') void (text ? finishText() : endText()); }
  app.tool = n; hover = null;
  const t = app.cur, wait = busy(), clear = () => { if (t) { t.sel = noSel(t.page); emit('sel'); } };
  if (/^(rect|ellipse|line|arrow|ink|highlight|underline|strike|note|freetext|callout|stamp|text|read|sign|redact)$/.test(n)) { if (wait) void wait.then(clear); else clear(); }
  scroll.className = `scroll ${n === 'hand' ? 't-hand' : n === 'text' || n === 'read' ? 't-text' : n === 'select' ? 't-select' : 't-draw'}`;
  if (n === 'crop' && !crop) void cropSelected();
  emit('tool'); overlay();
};
export let space = false;
window.addEventListener('keydown', (e) => { if (e.key === ' ' && !(e.target as Element).closest?.('input,textarea,select,button,dialog') && app.cur) { e.preventDefault(); if (!space) { space = true; scroll.classList.add('t-hand'); } } });
window.addEventListener('keyup', (e) => { if (e.key === ' ' && space) { space = false; if (app.tool !== 'hand') scroll.classList.remove('t-hand', 'grab'); } });
const pan = (ev: PointerEvent) => {
  const x = scroll.scrollLeft, y = scroll.scrollTop;
  scroll.classList.add('grab');
  drag(ev, null, (m) => { scroll.scrollLeft = x - (m.clientX - ev.clientX); scroll.scrollTop = y - (m.clientY - ev.clientY); }, () => scroll.classList.remove('grab'));
};
const noted: ((id: number) => void)[] = [], noteAdded = (id: number) => noted.forEach((f) => f(id));
export const onNote = (f: (id: number) => void) => { noted.push(f); };
/** Whether the button went down twice in quick succession at the same spot. */
export let twice = false;
/** How often in a row the button went down at the same spot. The browser only counts that for clicks. */
export let clicks = 1;
let last = { at: 0, x: 0, y: 0 };
scroll.addEventListener('pointerdown', (ev) => {
  twice = ev.timeStamp - last.at < 500 && Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < (ev.pointerType === 'touch' ? 24 : 5);
  clicks = twice ? clicks + 1 : 1;
  last = { at: ev.timeStamp, x: ev.clientX, y: ev.clientY };
  if (!app.cur || ev.target === scroll && (ev.offsetX > scroll.clientWidth || ev.offsetY > scroll.clientHeight)) return;
  if (ev.button === 1) { ev.preventDefault(); pan(ev); return; }
  if (ev.button !== 0) return;
  if (!text) scroll.focus({ preventScroll: true });
  ev.preventDefault();
  (document.activeElement as HTMLElement | null)?.closest?.('#props,#panel') && (document.activeElement as HTMLElement).blur();
  if (space || app.tool === 'hand') return pan(ev);
  const near = pageAt(ev);
  if (near) touch(near.e.i);
  if (crop) return cropDown(ev);
  const gi = app.tool === 'select' && !text ? (ev.target as Element).getAttribute?.('data-g') : null, gd = gi && near ? app.cur.guides?.get(near.e.id)?.[+gi] : null;
  if (gd && guideDown.on?.(ev, near!.e.id, gd)) return;
  if (text) { void textDown(ev); return; }
  if (toolDown[app.tool]) return toolDown[app.tool]!(ev);
  switch (app.tool) {
    case 'select': void selectDown(ev); break;
    case 'text': void textDown(ev); break;
    case 'crop': cropDown(ev); break;
    case 'note': {
      const a = pageAt(ev), t = app.cur;
      if (!a) break;
      const { e, p } = a;
      void edit(async () => { const page = pageNo(t, e.id); if (page < 0) return null; t.sel = noSel(page); return api.addAnnot(t.info.id, page, { type: 'Text', geo: [[p[0], p[1] - 20, p[0] + 20, p[1]]], color: app.opts.mark, fill: null, width: 1, alpha: 1, author: app.author, text: '' }); }).then((r) => { setTool('select'); if (r?.annot) { t.sel = { page: e.i, items: [], annots: [r.annot] }; emit('sel'); noteAdded(r.annot); } });
      break;
    }
    default: drawDown(ev);
  }
});
let opened = -1000;
/** What a double-click does. The first click can bring up a handle under the pointer. There is no event for the second one then, so releasing the handle comes here too. */
export const openAt = async (ev: MouseEvent) => {
  const t = app.cur, a = pageAt(ev, true), free = () => app.cur === t && !text && !crop && app.tool === 'select';
  if (!t || !a || !free() || performance.now() - opened < 300) return;
  opened = performance.now();
  const now = cached(t, a.e.i), it = now && under(t, a.e.i, now, a.p);
  if (it && it.an === null && now.items[it.i]?.kind === 'text') holdKeys();
  const c = await settled(t, () => pageNo(t, a.e.id));
  if (!c || !free() || gone(a.e)) { letKeys(); return; }
  const { an, i } = under(t, a.e.i, c, a.p);
  const o = an === null ? c.items[i] : undefined;
  if (o?.kind !== 'text') letKeys();
  if (an !== null) { noteAdded(an); return; }
  if (o?.kind === 'text') void beginText(a.e.i, i, a.p);
  else if (o?.kind === 'image') { t.sel = { page: a.e.i, items: [i], annots: [] }; emit('sel'); void cropSelected(); }
  else if (o?.kind === 'form') void edit(() => api.ungroup(t.info.id, a.e.i, i)).then((r) => r && toast('Group split so you can edit its parts.'));
};
scroll.addEventListener('dblclick', (ev) => void openAt(ev));
scroll.addEventListener('pointermove', (ev) => {
  const t = app.cur;
  if (!t || ev.buttons || text || crop || (app.tool !== 'select' && app.tool !== 'text')) return;
  const a = pageAt(ev, true), c = a && cached(t, a.e.i);
  if (a && !c) void getContent(t, a.e.i);
  let n: typeof hover = null;
  if (a && c && !(ev.target as Element).hasAttribute?.('data-h')) { const i = app.tool === 'text' ? hitText(c, a.p) : hitAnnot(c, a.p) !== null ? -1 : hit(c, a.p); if (i >= 0 && !(app.tool === 'select' && covers(c.items[i], t.info.pages[a.e.i].box))) n = { page: a.e.i, item: i }; }
  if (n?.page !== hover?.page || n?.item !== hover?.item) { hover = n; overlay(); }
});
scroll.addEventListener('pointerleave', () => { if (hover) { hover = null; overlay(); } });
/** Page coordinates under the pointer, for paste and drop. */
export const spot = (ev: { clientX: number; clientY: number }) => { const a = pageAt(ev, true); return a ? { page: a.e.i, p: a.p } : null; };
/** Select what is under the pointer, for its menu. */
export const selectAt = async (ev: MouseEvent) => {
  const t = app.cur, a = pageAt(ev, true);
  if (!a || !t) return;
  touch(a.e.i);
  const c = await settled(t, () => pageNo(t, a.e.id));
  if (!c || app.cur !== t || gone(a.e)) return;
  const { an, i } = under(t, a.e.i, c, a.p);
  if (an !== null) { if (!t.sel.annots.includes(an)) t.sel = { page: a.e.i, items: [], annots: [an] }; } else if (i >= 0) { if (t.sel.page !== a.e.i || !t.sel.items.includes(i)) t.sel = { page: a.e.i, items: [i], annots: [] }; } else t.sel = noSel(a.e.i);
  emit('sel'); overlay();
};
/** Bring the selection into view. */
export const reveal = (page: number, b: Box) => {
  const t = app.cur;
  if (!t) return;
  const { box, rot } = t.info.pages[page], v = toView(box, rot, b), y = tops[page] + v[1] * k(), y2 = tops[page] + v[3] * k(), x = left(page) + v[0] * k();
  if (y < scroll.scrollTop || y2 > scroll.scrollTop + scroll.clientHeight - covered()) scroll.scrollTop = Math.max(0, y - scroll.clientHeight / 3);
  if (x < scroll.scrollLeft || x > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = Math.max(0, x - 60);
  touch(page); update();
};
/** Goes back to the selection if it was scrolled away, so that a command never changes something out of sight. */
export const showSel = () => {
  const t = app.cur;
  if (!t || !(t.sel.items.length || t.sel.annots.length)) return;
  const { page } = t.sel, b = selBox(t), p = t.info.pages[page];
  if (!b) { if (!live.has(p.id)) goPage(page); return; }
  const v = toView(p.box, p.rot, b), y = tops[page] - scroll.scrollTop;
  if (y + v[3] * k() < 0 || y + v[1] * k() > scroll.clientHeight) reveal(page, b);
};
// A crop refers to one object by position, so it ends when that page changes.
on(['doc'], () => { const p = crop && app.cur?.info.pages[crop.page]; if (crop && (p?.id !== crop.id || p.rev !== crop.rev)) { endCrop(); if (app.tool === 'crop') setTool('select'); } });
on(['doc'], relayout);
on(['sel', 'content'], overlay);
