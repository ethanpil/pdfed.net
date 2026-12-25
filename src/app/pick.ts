// Selecting text to copy or mark, without editing it.
import type { AnnotSpec } from '../core/annots';
import type { Pos, ReadBlock, ReadPage } from '../core/engine';
import { apply, inv, quads, type Box } from '../core/geom';
import { app, edit, emit, noSel, on, pageNo, type Tab } from './app';
import { hex, s } from './dom';
import { redactSpec } from './redact';
import { api, idleApi } from './rpc';
import { caretAt, clicks, drag, extras, live, overlay, pageAt, ptIn, qpoly, setDraft, setTool, toolDown } from './view';

type Pt = [number, number];
const MARKS = { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', redact: 'Redact' } as const;
export type Mark = keyof typeof MARKS;

// ---- the words on each page
const known = new WeakMap<Tab, Map<number, ReadPage>>(), asked = new Map<string, Promise<ReadPage | null>>();
/** What is on a page, as far as it was read already. It can be from before the last edit. */
const words = (t: Tab, pid: number) => known.get(t)?.get(pid);
export const readPage = async (t: Tab, pid: number): Promise<ReadPage | null> => {
  const i = pageNo(t, pid), rev = t.info.pages[i]?.rev, hit = words(t, pid);
  if (i < 0 || hit?.rev === rev) return hit ?? null;
  const key = `${t.info.id}:${pid}:${rev}`;
  let w = asked.get(key);
  if (!w) {
    w = api.read(t.info.id, pid).then((r) => {
      const m = known.get(t) ?? new Map<number, ReadPage>();
      known.set(t, m); m.delete(pid); m.set(pid, r);
      if (m.size > 40) m.delete(m.keys().next().value!);
      return r;
    }).catch(() => null).finally(() => asked.delete(key));
    asked.set(key, w);
  }
  return w;
};
/** Where the words of a block are, along its own axes. */
const extent = (b: ReadBlock): Box => {
  const r: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of b.lines) { r[0] = Math.min(r[0], l.xs[0]); r[2] = Math.max(r[2], l.xs[l.xs.length - 1]); r[1] = Math.min(r[1], l.v + l.desc); r[3] = Math.max(r[3], l.v + l.asc); }
  return r;
};
/** The place in the text that is closest to a point, and how far away the text there is. */
const nearest = (blocks: ReadBlock[], p: Pt): { b: number; c: number; d: number; /** Without counting other lines as farther than the rest of the same one. */ r: number } | null => {
  let b = -1, d = Infinity, r = 0;
  blocks.forEach((x, i) => {
    const [u, v] = apply(inv(x.m), ...p), e = extent(x), k = Math.hypot(x.m[0], x.m[1]), dx = Math.max(e[0] - u, 0, u - e[2]), dy = Math.max(e[1] - v, 0, v - e[3]), z = (dx + 2 * dy) * k;
    if (z < d) { d = z; b = i; r = Math.hypot(dx, dy) * k; }
  });
  return b < 0 ? null : { b, c: caretAt(blocks[b], p), d, r };
};
const quadsOf = (blocks: ReadBlock[], a: { b: number; c: number }, z: { b: number; c: number }) => blocks.flatMap((x, i) => (i < a.b || i > z.b ? [] : quads(x, i === a.b ? a.c : 0, i === z.b ? z.c : Infinity)));

// ---- the selection
/** Both ends in the order of the text. `text` is what it says, once that's known, so that copying doesn't have to wait for it. */
export let picked: { t: Tab; a: Pos; b: Pos; text: string | null } | null = null;
const before = (t: Tab, a: Pos, b: Pos) => { const i = pageNo(t, a.pid) - pageNo(t, b.pid); return i ? i < 0 : a.b !== b.b ? a.b < b.b : a.c <= b.c; };
export const unpickText = () => { if (picked) { picked = null; emit('sel'); overlay(); } };
const fetchWords = (x: NonNullable<typeof picked>) => {
  const revs = x.t.info.pages.map((p) => `${p.id}:${p.rev}`).join();
  x.text = null;
  void idleApi.textBetween(x.t.info.id, x.a, x.b).then((s) => { if (revs === x.t.info.pages.map((p) => `${p.id}:${p.rev}`).join()) x.text = s; }, () => {});
};
const settlePick = () => {
  const x = picked;
  emit('sel');
  if (x) fetchWords(x);
};
extras.push((t, e) => {
  const x = picked;
  if (x?.t !== t) return [];
  const i = pageNo(t, x.a.pid), j = pageNo(t, x.b.pid);
  if (i < 0 || e.i < i || e.i > j) return [];
  const pg = words(t, e.id);
  if (pg?.rev !== t.info.pages[e.i].rev) void readPage(t, e.id).then((r) => { if (r && picked === x) overlay(); });
  return pg ? quadsOf(pg.blocks, e.i === i ? x.a : { b: 0, c: 0 }, e.i === j ? x.b : { b: Infinity, c: 0 }).map((q) => qpoly(q, 'tsel')) : [];
});
/** The word, or the whole block, around a place in the text. */
const around = (chars: string[], c: number, unit: 'word' | 'block'): [number, number] => {
  if (unit === 'block') return [0, chars.length];
  const w = (i: number) => /[\p{L}\p{M}\p{N}_'’-]/u.test(chars[i] ?? '');
  let i = c, j = c;
  if (!w(c) && !w(c - 1)) return [c, Math.min(chars.length, c + 1)];
  while (i > 0 && w(i - 1)) i--;
  while (j < chars.length && w(j)) j++;
  return [i, j];
};
toolDown.read = (ev) => {
  const t = app.cur!, at0 = pageAt(ev);
  if (!at0) return;
  const unit = clicks >= 3 ? 'block' : clicks === 2 ? 'word' : null, was = picked, old = ev.shiftKey && was?.t === t ? was : null;
  /** Both ends of what the pointer started on. They stay in the selection. */
  let from: [Pos, Pos] | null = null, over = true, tick = 0, last: { clientX: number; clientY: number } = ev;
  const find = async (e: { clientX: number; clientY: number }): Promise<[Pos, Pos] | null> => {
    const a = pageAt(e);
    if (!a) return null;
    const pg = words(t, a.e.id)?.rev === t.info.pages[a.e.i]?.rev ? words(t, a.e.id) : await readPage(t, a.e.id), n = pg && nearest(pg.blocks, a.p);
    if (!n) return null;
    const [x, y] = unit ? around(pg.blocks[n.b].chars, n.c, unit) : [n.c, n.c];
    return [{ pid: a.e.id, b: n.b, c: x }, { pid: a.e.id, b: n.b, c: y }];
  };
  const to = (h: [Pos, Pos] | null) => {
    if (!from || !h || app.cur !== t) return;
    const a = before(t, from[0], h[0]) ? from[0] : h[0], b = before(t, from[1], h[1]) ? h[1] : from[1];
    picked = a.pid === b.pid && a.b === b.b && a.c === b.c ? null : { t, a, b, text: null };
    overlay();
  };
  let step: Promise<unknown> = find(ev).then((h) => {
    if (old) { from = h && before(t, h[0], old.a) ? [old.b, old.b] : [old.a, old.a]; to(h); } else { from = h; picked = null; if (unit) to(h); overlay(); }
  });
  const follow = () => { const e = last; step = step.then(() => find(e)).then(to); };
  // Goes on to what is above or below the window while the pointer is held there.
  const sc = document.querySelector('#scroll')!, roll = () => {
    if (!over) return;
    const r = sc.getBoundingClientRect(), d = last.clientY < r.top + 20 ? last.clientY - r.top - 20 : last.clientY > r.bottom - 20 ? last.clientY - r.bottom + 20 : 0;
    if (d) { sc.scrollTop += Math.max(-40, Math.min(40, d / 2)); follow(); }
    tick = requestAnimationFrame(roll);
  };
  drag(ev, null, (m) => { if (!tick) tick = requestAnimationFrame(roll); last = m; follow(); }, (_, cancelled) => { over = false; cancelAnimationFrame(tick); void step.then(() => { if (cancelled && app.cur === t && app.tool === 'read') { picked = was; overlay(); } settlePick(); }); });
};
export const pickAll = async () => {
  const t = app.cur;
  if (!t) return;
  const ps = t.info.pages;
  picked = { t, a: { pid: ps[0].id, b: 0, c: 0 }, b: { pid: ps[ps.length - 1].id, b: 1e9, c: 0 }, text: null };
  overlay(); settlePick();
};
export const pickedWords = async (): Promise<string> => { const x = picked; return x ? (x.text ??= await api.textBetween(x.t.info.id, x.a, x.b)) : ''; };
const spec = (m: Mark): Omit<AnnotSpec, 'geo'> => m === 'redact' ? redactSpec() : ({ type: MARKS[m], color: m === 'highlight' ? app.opts.mark : app.opts.line, fill: null, width: 1, alpha: 1, author: app.author });
/** Highlights, underlines or strikes out what is selected. */
export const markPicked = (m: Mark) => { const x = picked; if (x && x.t === app.cur) void edit((d) => api.markText(d.info.id, x.a, x.b, spec(m)), true); };
on(['tool'], () => {
  if (!picked) return;
  if (app.tool in MARKS) { markPicked(app.tool as Mark); if (app.tool === 'redact') unpickText(); else setTool('read'); } else if (app.tool !== 'read') unpickText();
});
on(['doc', 'tabs'], () => {
  const x = picked;
  if (!x) return;
  if (x.t !== app.cur || pageNo(x.t, x.a.pid) < 0 || pageNo(x.t, x.b.pid) < 0 || !before(x.t, x.a, x.b)) { unpickText(); return; }
  fetchWords(x);
  // Marks leave the words as they are, other edits may not.
  for (const p of [x.a, x.b]) {
    const was = words(x.t, p.pid)?.blocks[p.b]?.chars.join('');
    void readPage(x.t, p.pid).then((r) => { if (picked === x && p.b < 1e9 && r?.blocks[p.b]?.chars.join('') !== was) unpickText(); });
  }
});

// ---- marking text by dragging across it
const markDown = (tool: Mark) => (ev: PointerEvent) => {
  const a = pageAt(ev), t = app.cur!;
  if (!a) return;
  const { e, p } = a, type = MARKS[tool], colr = tool === 'highlight' ? app.opts.mark : app.opts.line;
  let q = p, geo: number[][] = [], blocks = words(t, e.id)?.blocks ?? [];
  const calc = () => {
    geo = [];
    const A = nearest(blocks, p), B = nearest(blocks, q);
    if (A && B && A.r <= 8 && B.r <= 40) { const [x, y] = A.b < B.b || (A.b === B.b && A.c <= B.c) ? [A, B] : [B, A]; geo = quadsOf(blocks, x, y); }
    else if (type === 'Highlight' || type === 'Redact') {
      const b = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      if (b[2] - b[0] > 2 && b[3] - b[1] > 2) geo = [[b[0], b[3], b[2], b[3], b[0], b[1], b[2], b[1]]];
    }
    setDraft({ page: e.i, el: geo.map((g) => type === 'Redact' ? qpoly(g, '', { style: 'fill:#d91a1a40;stroke:#d91a1a;stroke-width:1.5px' }) : type === 'Highlight' ? qpoly(g, '', { style: `fill:${hex(colr)};mix-blend-mode:multiply` }) : s('line', type === 'Underline' ? { x1: g[4], y1: g[5], x2: g[6], y2: g[7], style: `stroke:${hex(colr)};stroke-width:2px` } : { x1: (g[0] + g[4]) / 2, y1: (g[1] + g[5]) / 2, x2: (g[2] + g[6]) / 2, y2: (g[3] + g[7]) / 2, style: `stroke:${hex(colr)};stroke-width:2px` })) });
  };
  const read = readPage(t, e.id).then((r) => { if (r) blocks = r.blocks; });
  drag(ev, e, (m) => { q = ptIn(e, m); calc(); }, (_, cancelled) => {
    if (cancelled) { setDraft(null); return; }
    void read.then(() => {
      if (q !== p) calc();
      if (!geo.length) { setDraft(null); return; }
      void edit(async () => { const page = pageNo(t, e.id); if (page < 0) return null; if (tool !== 'redact') t.sel = noSel(page); return api.addAnnot(t.info.id, page, { ...spec(tool), geo }); }, tool === 'redact').then(() => setDraft(null));
    });
  });
};
for (const m of Object.keys(MARKS) as Mark[]) toolDown[m] = markDown(m);
/** Read the pages in view ahead of time, so that the first drag finds its words. */
on(['tool', 'page', 'doc'], () => { const t = app.cur; if (t && (app.tool === 'read' || app.tool in MARKS)) for (const e of live.values()) void readPage(t, e.id); });
