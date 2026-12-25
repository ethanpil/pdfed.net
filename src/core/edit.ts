// Page editing: builds a new content stream from the old one plus a set of
// changes, touching only the objects involved.
import { dict, EOF, isDict, latin1, Lexer, N, Name, nameStr, num, Op, Ref, regular, ser, Stream, toLatin1, concat, type Dict, type Doc, type Obj } from './cos';
import { artAt, idsAt, layersAt, leave, parseContent, penFix, reenter, replay, segPts, type Content, type Mark, type PObj, type Range, type RGB } from './content';
import { embedFont, type Embedded, type TTF } from './fonts';
import { apply, bboxOf, IDENT, intersect, inv, mul, quads, turn, union, within, type Box, type Mat } from './geom';
import { buildBlocks, tagOf, writeBlock, type Block, type Style } from './text';

export type Over = { fill?: RGB | null; stroke?: RGB | null; lw?: number; alpha?: number; dash?: number[] };
export type Place = 'same' | 'front' | 'back' | { before: number };
/** One selectable thing on a page: a text block or a single paint object. */
/** `at` is the object whose place in the paint order an item takes when it's written again. Items are listed in that order. */
export type Item = { objs: number[]; block: Block | null; at: number };

export const pageBoxOf = (doc: Doc, page: Dict): Box => {
  const norm = (a: number[]): Box | null => (a.length === 4 && a[0] !== a[2] && a[1] !== a[3] ? [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])] : null);
  const mb = norm(doc.nums(inherited(doc, page, 'MediaBox'))) ?? [0, 0, 612, 792];
  const cb = norm(doc.nums(inherited(doc, page, 'CropBox')));
  if (!cb) return mb;
  const r = intersect(mb, cb);
  return r[2] - r[0] > 1 && r[3] - r[1] > 1 ? r : mb;
};
export const inherited = (doc: Doc, page: Dict, key: string): Obj | undefined => {
  let p: Dict | null = page;
  for (let i = 0; p && i < 40; i++) { if (p.has(key)) return p.get(key); p = doc.dict(p.get('Parent')); }
  return undefined;
};
export const pageData = (doc: Doc, page: Dict): Uint8Array => {
  const c = doc.get(page.get('Contents'));
  const ss = (Array.isArray(c) ? c.map(doc.get) : [c]).filter((x): x is Stream => x instanceof Stream);
  if (ss.length === 1) return doc.data(ss[0]);
  return concat(ss.flatMap((s) => [doc.data(s), latin1('\n')]));
};

/** A copy of a pattern moved by `T`. Patterns are fixed to the page, so they don't follow the objects they fill. */
const movePattern = (doc: Doc, p: Obj, T: Mat): Obj => {
  const v = doc.get(p), d = doc.dict(v);
  if (!d) return p;
  const m = doc.nums(d.get('Matrix')), n: Dict = new Map(d);
  n.set('Matrix', [...mul(m.length === 6 ? (m as unknown as Mat) : IDENT, T)]);
  return doc.add(v instanceof Stream ? new Stream(n, v.raw) : n);
};

/** Mutable view of one page inside the current transaction. */
/** What content refers to by name: fonts, images and so on, on a page or in a picture of its own. */
export class ResEdit {
  constructor(readonly doc: Doc, readonly embeds: Map<string, Embedded>, public res: Dict) {}
  private cat(k: string): Dict {
    const d: Dict = new Map(this.doc.dict(this.res.get(k)) ?? []);
    this.res.set(k, d);
    return d;
  }
  /** Add a resource, reusing an existing name for the same object. */
  add(category: string, prefix: string, o: Obj): string {
    const d = this.cat(category);
    const id = ser(o);
    for (const [k, v] of d) if (ser(v) === id) return k;
    let i = 1;
    while (d.has(prefix + i)) i++;
    d.set(prefix + i, o);
    return prefix + i;
  }
  alpha(a: number) { return this.add('ExtGState', 'PEg', this.doc.add(dict({ Type: N('ExtGState'), ca: a, CA: a }))); }
  face(key: string, faces: (k: string) => TTF | undefined, gids: number[]): string {
    let e = this.embeds.get(key);
    if (!e || !this.doc.has(e.font.num)) {
      const used = e?.used;
      e = embedFont(this.doc, key, faces(key)!);
      used?.forEach((g) => e!.used.add(g));
      this.embeds.set(key, e);
    }
    for (const g of gids) e.used.add(g);
    return this.add('Font', 'PE', e.font);
  }
  /** Name of the font for text of a style that is about to show the glyphs `codes`. */
  font(st: Style, faces: (k: string) => TTF | undefined, codes: number[]): string {
    if (st.face) return this.face(st.face, faces, codes);
    // The page's own font may be one that was embedded here. Saving cuts those down to the glyphs in use.
    const r = this.doc.dict(this.res.get('Font'))?.get(st.res);
    for (const e of this.embeds.values()) if (r instanceof Ref && r.num === e.font.num) for (const g of codes) e.used.add(g);
    return st.res;
  }
}

export class PageEdit extends ResEdit {
  page: Dict;
  private moved = new Map<string, string>();
  constructor(doc: Doc, readonly ref: Ref, embeds: Map<string, Embedded>) {
    const page: Dict = new Map(doc.dict(ref)!);
    super(doc, embeds, new Map(doc.dict(inherited(doc, page, 'Resources')) ?? []));
    this.page = page;
    page.set('Resources', this.res);
    doc.put(ref, page);
  }
  /** Name of a pattern once it has been moved by `T`. */
  movedPattern(name: string, T: Mat): string {
    const key = `${name} ${T}`, v = this.doc.dict(this.res.get('Pattern'))?.get(name);
    if (v !== undefined && !this.moved.has(key)) this.moved.set(key, this.add('Pattern', 'PEp', movePattern(this.doc, v, T)));
    return this.moved.get(key) ?? name;
  }
  setData(b: Uint8Array) {
    this.page.set('Contents', this.doc.add(new Stream(new Map(), b)));
    // The thumbnail and other apps' private copies of the page would still show what it looked like before.
    this.page.delete('Thumb'); this.page.delete('PieceInfo');
  }
}

/** Make sure every operator sits inside q/Q so the base state is pristine. */
export const cleaned = (doc: Doc, c: Content, res: Dict | null, box: Box): Content => {
  if (c.clean) return c;
  let d = c.data;
  if (c.badQ.length) { d = d.slice(); for (const p of c.badQ) d[p] = 32; }
  const r = parseContent(doc, concat([latin1('q\n'), d, latin1('\n' + 'Q '.repeat(c.open + 1) + '\n')]), res, box);
  if (r.objs.length !== c.objs.length) throw new Error('This page has a structure that can’t be edited safely.');
  return r;
};

const rgb = (c: RGB, op: string) => `${c.map((v) => num(Math.round(v * 1e4) / 1e4)).join(' ')} ${op}\n`;
const overOps = (o: Over, pe: PageEdit | null, special: PObj) => {
  let s = '';
  if (o.fill) s += rgb(o.fill, 'rg');
  if (o.stroke) s += rgb(o.stroke, 'RG');
  if (o.lw !== undefined) {
    const c = special.st.ctm, k = Math.sqrt(Math.abs(c[0] * c[3] - c[1] * c[2])) || 1;
    s += `${num(o.lw / k)} w\n`;
  }
  if (o.dash) s += `[${o.dash.map(num).join(' ')}] 0 d\n`;
  if (o.alpha !== undefined && pe) s += `/${pe.alpha(o.alpha)} gs\n`;
  return s;
};
export const paintOp = (op: string, o: Over) => {
  const eo = op.endsWith('*'), close = op === 's' || op[0] === 'b';
  let fill = /^[fFBb]/.test(op), stroke = /^[SsBb]/.test(op);
  if (o.fill !== undefined) fill = !!o.fill;
  if (o.stroke !== undefined) stroke = !!o.stroke;
  if (!fill && !stroke) return 'n';
  return (close && stroke ? 'h ' : '') + (fill && stroke ? 'B' : fill ? 'f' : 'S') + (eo && fill ? '*' : '');
};
/** Rewrite path operators with every point moved by `X`, or null if something unexpected is among them. */
const movePath = (src: string, X: Mat): string | null => {
  const lx = new Lexer(latin1(src)), out: string[] = [], P = (x: number, y: number) => apply(X, x, y).map(num).join(' ');
  let a: number[] = [];
  for (;;) {
    const o = lx.next();
    if (o === EOF) return a.length ? null : out.join('\n');
    if (typeof o === 'number') { a.push(o); continue; }
    if (!(o instanceof Op)) return null;
    const need = ({ m: 2, l: 2, c: 6, v: 4, y: 4, h: 0, re: 4 } as Record<string, number>)[o.op];
    if (need === undefined || a.length !== need) return null;
    if (o.op === 're') {
      const [x, y, w, h] = a;
      if (Math.abs(X[1]) + Math.abs(X[2]) < 1e-9) out.push(`${P(x, y)} ${num(w * X[0])} ${num(h * X[3])} re`);
      else out.push(`${P(x, y)} m ${P(x + w, y)} l ${P(x + w, y + h)} l ${P(x, y + h)} l h`);
    } else {
      const ps: string[] = [];
      for (let i = 0; i < need; i += 2) ps.push(P(a[i], a[i + 1]));
      out.push([...ps, o.op].join(' '));
    }
    a = [];
  }
};
/** The angle an item sits at, in radians counterclockwise. 0 for anything skewed. */
export const angleOf = (c: Content, it: Item): number => {
  const o = c.objs[it.objs[0]], m = it.block ? it.block.m : o.st.ctm, p = Math.hypot(m[0], m[1]), q = Math.hypot(m[2], m[3]);
  if ((!it.block && (it.objs.length > 1 || o.type === 'shading')) || !p || !q || Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-3 * p * q) return 0;
  return Math.atan2(m[1], m[0]);
};
/** For an item that isn't upright: axes turned to match it, and its box along them. */
export const frameOf = (c: Content, it: Item): { F: Mat; b: Box } | null => {
  const r = angleOf(c, it), q = Math.PI / 2, o = c.objs[it.objs[0]];
  if (Math.abs(r - Math.round(r / q) * q) < 1e-4) return null;
  const F = turn(r), I = inv(F), local = (p: number[][]) => bboxOf(p.map(([x, y]) => apply(I, x, y)));
  const pts = it.block ? quads(it.block, 0, it.block.chars.length).flatMap((k) => [[k[0], k[1]], [k[2], k[3]], [k[4], k[5]], [k[6], k[7]]]) : o.quad ?? segPts(o.segs ?? []);
  if (!pts.length) return null;
  let b = local(pts);
  if (o.type === 'path' && /^[SsBb]/.test(o.paint!)) { const w = lineWidth(o) / 2; b = [b[0] - w, b[1] - w, b[2] + w, b[3] + w]; }
  if (!it.block) for (const k of o.st.cp) b = intersect(b, local(k));
  return { F, b };
};
const lineWidth = (o: PObj) => o.st.lw * Math.sqrt(Math.abs(o.st.ctm[0] * o.st.ctm[3] - o.st.ctm[1] * o.st.ctm[2]));
/** Stretch an outlined shape by `T` with its line kept at the same width, so the visible edges land where `T` puts them. */
const stretch = (o: PObj, src: string, T: Mat, F: Mat): { cm: Mat; src: string } | null => {
  const M = o.st.ctm, det = M[0] * M[3] - M[1] * M[2], I = inv(F), L = within(I, T);
  if (!/^[SsBb]/.test(o.paint!) || Math.abs(L[1]) + Math.abs(L[2]) > 1e-6 || Math.abs(L[0]) < 1e-9 || Math.abs(L[3]) < 1e-9 || Math.abs(det) < 1e-9 || (Math.abs(L[0] - 1) < 1e-7 && Math.abs(L[3] - 1) < 1e-7)) return null;
  const b = bboxOf(segPts(o.segs!).map(([x, y]) => apply(I, x, y))), w = lineWidth(o) / 2;
  const axis = (lo: number, hi: number, s: number, t: number): [number, number] => {
    const size = hi - lo, mid = ((lo + hi) / 2) * s + t;
    const k = size < 1e-6 ? Math.sign(s) : (Math.sign(s) * Math.max((size + 2 * w) * Math.abs(s) - 2 * w, 0.01)) / size;
    return [k, mid - ((lo + hi) / 2) * k];
  };
  const [sx, tx] = axis(b[0], b[2], L[0], L[4]), [sy, ty] = axis(b[1], b[3], L[3], L[5]);
  const moved = movePath(src, mul(mul(M, within(F, [sx, 0, 0, sy, tx, ty])), inv(M)));
  // The clip around the shape still follows T, so step back out of it before drawing.
  return moved === null ? null : { cm: mul(mul(M, inv(T)), inv(M)), src: moved };
};

/** Whether an object uses the current fill and line colors. */
export const inks = (o: PObj): [boolean, boolean] => {
  const p = o.paint ?? '', t = o.st.tr % 4;
  return o.type === 'path' ? [/^[fFBb]/.test(p), /^[SsBb]/.test(p)] : o.type === 'text' ? [t === 0 || t === 2, t === 1 || t === 2] : [o.type !== 'shading', o.type === 'form'];
};
export const emitObj = (c: Content, o: PObj, T: Mat, over: Over = {}, pe: PageEdit | null = null, clipped = true, keepLine: Mat | null = null): string => {
  let body: string;
  if (o.type === 'text') body = `BT ${o.tm!.map(num).join(' ')} Tm ${o.run!.body} ET`;
  else if (o.type === 'path') {
    const src = o.geo ?? toLatin1(c.data.subarray(o.s, o.e)).trimEnd().slice(0, -o.paint!.length);
    const st = keepLine ? stretch(o, src, T, keepLine) : null;
    body = `${st ? `${st.cm.map(num).join(' ')} cm\n${st.src}` : src} ${paintOp(o.paint!, over)}`;
  } else body = o.put ?? toLatin1(c.data.subarray(o.s, o.e));
  const t = T === IDENT || T.every((v, i) => Math.abs(v - IDENT[i]) < 1e-7) ? '' : `${T.map(num).join(' ')} cm\n`, { fp, sp } = o.st, [fill, line] = inks(o);
  let pat = '';
  if (t && pe && fp && fill) pat += `${fp.tint} ${nameStr(pe.movedPattern(fp.name, T))} scn\n`;
  if (t && pe && sp && line) pat += `${sp.tint} ${nameStr(pe.movedPattern(sp.name, T))} SCN\n`;
  return `q\n${t}${replay(c, o.snap, o.type === 'text', true, clipped)}${pat}${overOps(over, pe, o)}${body}\nQ\n`;
};

type Patch = { s: number; e: number; t: string };
const patch = (d: Uint8Array, ps: Patch[]) => {
  ps.sort((a, b) => a.s - b.s || a.e - b.e);
  const out: Uint8Array[] = [];
  let p = 0, last = 32;
  const add = (b: Uint8Array) => {
    if (!b.length) return;
    // What's removed or written can be all that stood between two operators, as in `12 Tf(Text)Tj`.
    if (regular(last) && regular(b[0])) out.push(latin1(' '));
    out.push(b);
    last = b[b.length - 1];
  };
  for (const x of ps) { add(d.subarray(p, x.s)); add(latin1(x.t)); p = Math.max(p, x.e); }
  add(d.subarray(p));
  return concat(out);
};

/**
 * Remove `items` from the page and, unless `emit` is null, write them again at
 * `place`. Returns the new data and the paint indices of the rewritten objects.
 * `anew` says that they no longer show what they did before. `said` is the tagged content
 * they were part of then, and `left` what other objects are part of. In the same place, `to`
 * changes the layers they are on, which are named outermost first, and `plain` takes them out of a
 * header, footer or watermark.
 */
export const rewrite = (c: Content, items: Item[], emit: ((it: Item) => string) | null, place: Place, countOf: (it: Item) => number = (i) => i.objs.length, anew = !emit, to?: (ls: string[]) => string[], plain = false): { data: Uint8Array; sel: number[]; said: Set<number>; left: Set<number> } => {
  const S = new Set(items.flatMap((i) => i.objs)), total = c.objs.length;
  // Units (whole q..Q or tagged spans) that consist only of removed objects can go entirely.
  const miss = new Uint32Array(total + 1);
  for (let i = 0; i < total; i++) miss[i + 1] = miss[i] + (S.has(i) ? 0 : 1);
  const owner = new Array<{ u: Range; p: Patch } | undefined>(total);
  const patches: Patch[] = [];
  for (const u of c.units.filter((r) => r.o1 > r.o0 && miss[r.o1] === miss[r.o0]).sort((a, b) => a.s - b.s || b.e - a.e)) {
    if (owner[u.o0]) continue; // nested in a larger unit
    const p: Patch = { s: u.s, e: u.e, t: '' };
    patches.push(p);
    for (let i = u.o0; i < u.o1; i++) owner[i] = { u, p };
  }
  /** Put `s` on the given layers, outermost first. */
  const onLayers = (s: string, ls: string[]) => (s ? ls.map((n) => `/OC ${nameStr(n)} BDC\n`).join('') + s + 'EMC\n'.repeat(ls.length) : s);
  const lay = (it: Item) => layersAt(c.objs[it.objs[0]].mk), same = (a: string[], b: string[]) => a.join('\n') === b.join('\n');
  const around = (i: number) => { const { mk } = c.objs[i]; return [...layersAt(mk), '', artAt(mk), ...idsAt(mk).map(String)]; };
  const leaves = (m: Mark) => !!m.oc || (plain && !!m.art);
  /** The marks around `mk` that are outside of all layers. */
  const outer = (mk: Mark | null) => { let r = mk; for (let m = mk; m; m = m.up) if (leaves(m)) r = m.up; return r; };
  /** Leave the layers around `mk`, write `s` and go back to them. */
  const outside = (mk: Mark | null, s: string) => {
    const open: Mark[] = [];
    for (let m = mk; m; m = m.up) open.unshift(m);
    const from = open.findIndex(leaves), inner = from < 0 ? [] : open.slice(from);
    return `${'EMC '.repeat(inner.length)}\n${s}${inner.map((m) => (m.bare ?? toLatin1(c.data.subarray(m.s, m.e))) + '\n').join('')}`;
  };
  const sorted = items.slice().sort((a, b) => a.at - b.at), said = new Set<number>(), left = new Set<number>(), stale = new Set<Mark>();
  /** Text that other programs read in place of what's drawn is out of date, or gives it away, when that is no longer inside. */
  const unsay = (i: number, here?: Set<Mark>) => { for (let m = c.objs[i].mk; m; m = m.up) if (m.bare && !here?.has(m) && !(owner[i] && m.s >= owner[i]!.u.s)) stale.add(m); };
  if (anew) for (const i of S) { unsay(i); for (const n of idsAt(c.objs[i].mk)) said.add(n); }
  if (said.size) {
    const seen = new Set<Mark>();
    c.objs.forEach((o, i) => { if (!S.has(i)) for (let m = o.mk; m && !seen.has(m); m = m.up) { seen.add(m); for (const n of m.ids) left.add(n); } });
  }
  /** An item written inside the marks around `mk`. If its tags aren't among them, it says which ones it came from. */
  const put = (it: Item, mk: Mark | null) => {
    const s = emit!(it), ids = new Set(idsAt(mk)), here = new Set<Mark>(), from = new Set<number>();
    for (let m = mk; m; m = m.up) here.add(m);
    if (!anew) for (const i of it.objs) { unsay(i, here); for (const n of idsAt(c.objs[i].mk)) if (!ids.has(n)) from.add(n); }
    // What says that it is a header, footer or watermark goes along.
    let art = '';
    if (!plain && it.objs.every((i) => artAt(c.objs[i].mk))) for (let m = c.objs[it.objs[0]].mk; m && !here.has(m); m = m.up) art ||= m.art;
    if (s && art) return `/Artifact <</Type/Pagination/Subtype${nameStr(art)}>> BDC\n${s}EMC\n`;
    return s && from.size ? `/PEdM <</M[${[...from].join(' ')}]>> BDC\n${s}EMC\n` : s;
  };
  const at = new Map<number, { t: string; n: number }>(); // object index -> what to insert before it
  const sel: number[] = [];
  if (emit && place === 'same') {
    // Neighbours in paint order are written together so they need only one detour.
    let host = -1;
    for (const it of sorted) {
      // Objects on different layers or in different tags can't share a detour, or they'd all land on the first one's.
      if (host < 0 || miss[it.at] !== miss[host] || !same(around(it.at), around(host))) host = it.at;
      const hu = owner[host]?.u, mk = hu ? hu.mk : c.objs[host].mk, h = at.get(host) ?? { t: '', n: 0 };
      // Replacing a whole unit also drops any layer that was set inside it.
      h.t += onLayers(put(it, to ? outer(mk) : mk), to ? to(lay(it)) : hu ? lay(it).slice(layersAt(mk).length) : []);
      h.n += countOf(it);
      at.set(host, h);
    }
    if (to) for (const [i, h] of at) h.t = outside(owner[i] ? owner[i]!.u.mk : c.objs[i].mk, h.t);
    let k = 0;
    for (let i = 0; i < total; i++) {
      for (let n = at.get(i)?.n ?? 0; n > 0; n--) sel.push(k++);
      if (!S.has(i)) k++;
    }
  }
  for (const i of [...S].sort((a, b) => a - b)) {
    const o = c.objs[i], own = owner[i], ins = at.get(i)?.t;
    if (own) { if (ins) own.p.t += ins; continue; }
    const stay = o.clipOp ? `${o.geo} ${o.clipOp} n` : o.gap ?? '';
    patches.push({ s: o.s, e: o.e, t: ins ? `${leave(o.snap)}\n${ins}${reenter(c, o.snap)}${penFix(o)}${stay} ` : `${o.pre ?? ''}${stay} ` });
  }
  if (emit && place !== 'same') {
    /** Everything, for a point that is inside the marks around `mk`. */
    const parts = (mk: Mark | null) => sorted.map((it) => onLayers(put(it, mk), lay(it).slice(layersAt(mk).length))).join(''), n = sorted.reduce((a, it) => a + countOf(it), 0);
    let first: number;
    if (place === 'front') { patches.push({ s: c.data.length, e: c.data.length, t: '\n' + parts(null) }); first = c.objs.length - S.size; }
    else if (place === 'back') { patches.push({ s: 0, e: 0, t: parts(null) }); first = 0; }
    else {
      const j = place.before, o = c.objs[j];
      const cover = c.units.filter((u) => j >= u.o0 && j < u.o1).sort((a, b) => b.e - b.s - (a.e - a.s)).find((u) => u.o0 === j);
      // Before the tagged content that starts there, so as not to become a part of it.
      let { mk } = cover ?? o, tag: Mark | null = null;
      for (let m = mk; m; m = m.up) if (m.ids.length && m.first === j) tag = m;
      // Nor of a header, footer or watermark, wherever in it that is.
      const within = (i: number, m: Mark) => { for (let x = c.objs[i].mk; x; x = x.up) if (x === m) return true; return false; };
      for (let m = mk; m; m = m.up) if (m.art && !sorted.every((it) => it.objs.every((i) => within(i, m!)))) tag = m;
      if (tag) mk = tag.up;
      const here = layersAt(mk);
      // The spot can be in the middle of another layer.
      const t = sorted.every((it) => same(lay(it), here)) ? parts(mk) : outside(mk, parts(outer(mk)));
      if (tag) patches.push({ s: tag.s, e: tag.s, t: `${leave(tag.snap)}\n${t}${reenter(c, tag.snap)}${penFix(tag)}` });
      else if (cover) patches.push({ s: cover.s, e: cover.s, t });
      else {
        // The ' and " operators start a new line first, which re-entering has already done.
        const line = o.pre && !S.has(j) ? o.run!.body : '';
        patches.push({ s: o.s, e: line ? o.e : o.s, t: `${leave(o.snap)}\n${t}${reenter(c, o.snap)}${penFix(o)}${line}` });
      }
      first = tag ? tag.first : j;
      for (const i of S) if (i < (tag ? tag.first : j)) first--;
    }
    for (let i = 0; i < n; i++) sel.push(first + i);
  }
  for (const m of stale) patches.push({ s: m.s, e: m.e, t: m.bare! });
  return { data: patch(c.data, patches), sel, said, left };
};

/**
 * Where the lines of a block go when they're written together: in place of the
 * first one, or of the first one after everything that lies behind a later line.
 * Rows and shaded lines have their background drawn right before their words.
 */
const spotOf = (c: Content, runs: number[]): number => {
  const meet = (a: Box, b: Box) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.1;
  let all: Box | null = null;
  for (let k = runs.length - 1; k > 0; k--) {
    const b = c.objs[runs[k]].box;
    all = all ? union([all, b]) : b;
    for (let j = runs[k] - 1; j > runs[k - 1]; j--) {
      const o = c.objs[j];
      if (o.type !== 'text' && meet(o.box, all) && runs.some((r, i) => i >= k && meet(o.box, c.objs[r].box))) return runs[k];
    }
  }
  return runs[0];
};
export const itemsOf = (c: Content, singleLines: boolean): Item[] => {
  const blocks = buildBlocks(c, singleLines), used = new Set(blocks.flatMap((b) => b.runs));
  const items: Item[] = blocks.map((b) => ({ objs: b.runs, block: b, at: spotOf(c, b.runs) }));
  for (const o of c.objs) if (!used.has(o.i) && !(o.type === 'text')) items.push({ objs: [o.i], block: null, at: o.i });
  return items.sort((a, b) => a.at - b.at);
};

/** Write an item again, moved by `T`. With `own`, text stays a block of its own even when it ends up close to other text. */
export const emitItem = (c: Content, it: Item, T: Mat, over: Over = {}, pe: PageEdit | null = null, keepLine = false, own = T !== IDENT): string => {
  const F = keepLine && !it.block ? frameOf(c, it)?.F ?? IDENT : null;
  const s = it.objs.map((i) => emitObj(c, c.objs[i], T, over, pe, true, F)).join('');
  const { tag } = c.objs[it.objs[0]];
  if (!it.block?.chars.length || !(tag || own)) return s;
  if (!tag || tag.raw) return `/PEdB <<>> BDC\n${s}EMC\n`;
  // The tag of a block we laid out has to follow it when it's stretched along or across its lines.
  const [u, v] = it.block.m, kx = Math.hypot(T[0] * u + T[2] * v, T[1] * u + T[3] * v);
  return tagOf(it.block, kx, Math.abs(T[0] * T[3] - T[1] * T[2]) / (kx || 1)) + s + 'EMC\n';
};
export const itemBox = (c: Content, it: Item): Box => it.block?.box ?? union(it.objs.map((i) => c.objs[i].box));
export { writeBlock, bboxOf };

/** Copy operators from another resource context, renaming resources as needed and moving patterns by `T`. */
export const inlineContent = (data: Uint8Array, src: Dict | null, srcDoc: Doc, pe: PageEdit, take: (o: Obj) => Obj, T: Mat | null = null): string => {
  const lx = new Lexer(data), map = new Map<string, string>(), out: string[] = [];
  let args: { o: Obj; s: number; e: number }[] = [], p = 0;
  const cat: Record<string, string> = { Tf: 'Font', gs: 'ExtGState', cs: 'ColorSpace', CS: 'ColorSpace', scn: 'Pattern', SCN: 'Pattern', sh: 'Shading', Do: 'XObject', BDC: 'Properties', DP: 'Properties' };
  for (;;) {
    const o = lx.next();
    if (o === EOF) break;
    if (!(o instanceof Op)) { args.push({ o, s: lx.start, e: lx.p }); continue; }
    const c = cat[o.op], a = o.op === 'Tf' ? args[args.length - 2] : args[args.length - 1];
    if (c && a?.o instanceof Name) {
      const v = srcDoc.dict(src?.get(c))?.get(a.o.name);
      if (v !== undefined) {
        const k = c + '/' + a.o.name;
        if (!map.has(k)) map.set(k, pe.add(c, 'PEr', T && c === 'Pattern' ? movePattern(pe.doc, take(v), T) : take(v)));
        out.push(toLatin1(data.subarray(p, a.s)), nameStr(map.get(k)!));
        p = a.e;
      }
    }
    if (o.op === 'BI') {
      // Skip binary image data so it isn't mistaken for operators.
      for (;;) { const t = lx.next(); if (t === EOF || (t instanceof Op && t.op === 'ID')) break; }
      let q = lx.p + 1;
      while (q < data.length && !(data[q] === 69 && data[q + 1] === 73 && data[q - 1] <= 32 && (data[q + 2] ?? 32) <= 32)) q++;
      lx.p = q + 2;
    }
    args = [];
  }
  out.push(toLatin1(data.subarray(p)));
  return out.join('');
};

/** Deep-copy an object graph into another document. */
export const importer = (src: Doc, dst: Doc) => {
  if (src === dst) return (o: Obj): Obj => o;
  const seen = new Map<number, Ref>();
  const copy = (o: Obj): Obj => {
    if (o instanceof Ref) {
      const hit = seen.get(o.num);
      if (hit) return hit;
      const v = src.get(o);
      if (isDict(v) && /^(Page|Pages|Catalog)$/.test(src.name(v.get('Type')))) return null;
      const r = dst.alloc();
      seen.set(o.num, r);
      dst.put(r, copy(v));
      return r;
    }
    if (Array.isArray(o)) return o.map(copy);
    if (isDict(o)) return new Map([...o].map(([k, v]) => [k, copy(v)] as [string, Obj]));
    if (o instanceof Stream) return new Stream(new Map([...o.dict].filter(([k]) => k !== 'Length').map(([k, v]) => [k, copy(v)] as [string, Obj])), o.raw.slice());
    return o;
  };
  return copy;
};
