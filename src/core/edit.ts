// Page editing: builds a new content stream from the old one plus a set of
// changes, touching only the objects involved.
import { dict, EOF, isDict, latin1, Lexer, N, Name, nameStr, num, Op, Ref, Stream, toLatin1, concat, type Dict, type Doc, type Obj } from './cos';
import { leave, parseContent, penFix, reenter, replay, segPts, type Content, type PObj, type Range, type RGB } from './content';
import { embedFont, type Embedded, type TTF } from './fonts';
import { apply, bboxOf, IDENT, intersect, inv, mul, quads, turn, union, within, type Box, type Mat } from './geom';
import { buildBlocks, writeBlock, type Block } from './text';

export type Over = { fill?: RGB | null; stroke?: RGB | null; lw?: number; alpha?: number; dash?: number[] };
export type Place = 'same' | 'front' | 'back' | { before: number };
/** One selectable thing on a page: a text block or a single paint object. */
export type Item = { objs: number[]; block: Block | null };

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

/** Mutable view of one page inside the current transaction. */
export class PageEdit {
  page: Dict;
  res: Dict;
  constructor(readonly doc: Doc, readonly ref: Ref, readonly embeds: Map<string, Embedded>) {
    this.page = new Map(doc.dict(ref)!);
    this.res = new Map(doc.dict(inherited(doc, this.page, 'Resources')) ?? []);
    this.page.set('Resources', this.res);
    doc.put(ref, this.page);
  }
  private cat(k: string): Dict {
    const d: Dict = new Map(this.doc.dict(this.res.get(k)) ?? []);
    this.res.set(k, d);
    return d;
  }
  /** Add a resource, reusing an existing name for the same object. */
  add(category: string, prefix: string, o: Obj): string {
    const d = this.cat(category);
    if (o instanceof Ref) for (const [k, v] of d) if (v instanceof Ref && v.num === o.num) return k;
    let i = 1;
    while (d.has(prefix + i)) i++;
    d.set(prefix + i, o);
    return prefix + i;
  }
  alpha(a: number) { return this.add('ExtGState', 'PEg', this.doc.add(dict({ Type: N('ExtGState'), ca: a, CA: a }))); }
  setData(b: Uint8Array) { this.page.set('Contents', this.doc.add(new Stream(new Map(), b))); }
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

export const emitObj = (c: Content, o: PObj, T: Mat, over: Over = {}, pe: PageEdit | null = null, clipped = true, keepLine: Mat | null = null): string => {
  let body: string;
  if (o.type === 'text') body = `BT ${o.tm!.map(num).join(' ')} Tm ${o.run!.body} ET`;
  else if (o.type === 'path') {
    const src = o.geo ?? toLatin1(c.data.subarray(o.s, o.e)).trimEnd().slice(0, -o.paint!.length);
    const st = keepLine ? stretch(o, src, T, keepLine) : null;
    body = `${st ? `${st.cm.map(num).join(' ')} cm\n${st.src}` : src} ${paintOp(o.paint!, over)}`;
  } else body = toLatin1(c.data.subarray(o.s, o.e));
  const t = T === IDENT || T.every((v, i) => Math.abs(v - IDENT[i]) < 1e-7) ? '' : `${T.map(num).join(' ')} cm\n`;
  return `q\n${t}${replay(c, o.snap, o.type === 'text', true, clipped)}${overOps(over, pe, o)}${body}\nQ\n`;
};

const tagOps = (b: Block, k: number) => {
  // Only blocks we wrote carry a tag; it has to follow them when they're scaled.
  const breaks: number[] = [];
  for (const l of b.lines) if (l.e > l.s && !b.chars.slice(l.s, l.e).every((c) => c.u === '\n')) breaks.push(b.chars[l.e - 1].u === '\n' ? 1 : 0);
  return `/PEdB <</W ${num(b.width * k)}/L ${num(b.leading * k)}/A ${b.align}/I ${num((b.lines[0]?.xs[0] ?? 0) * k)}/B[${breaks.join(' ')}]>> BDC\n`;
};

type Patch = { s: number; e: number; t: string };
const patch = (d: Uint8Array, ps: Patch[]) => {
  ps.sort((a, b) => a.s - b.s || a.e - b.e);
  const out: Uint8Array[] = [];
  let p = 0;
  for (const x of ps) { out.push(d.subarray(p, x.s), latin1(x.t)); p = Math.max(p, x.e); }
  out.push(d.subarray(p));
  return concat(out);
};

/**
 * Remove `items` from the page and, unless `emit` is null, write them again at
 * `place`. Returns the new data and the paint indices of the rewritten objects.
 */
export const rewrite = (c: Content, items: Item[], emit: ((it: Item) => string) | null, place: Place, countOf: (it: Item) => number = (i) => i.objs.length): { data: Uint8Array; sel: number[] } => {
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
  const wrapOc = (s: string, oc: string) => (oc && s ? `/OC ${nameStr(oc)} BDC\n${s}EMC\n` : s);
  const sorted = items.slice().sort((a, b) => a.objs[0] - b.objs[0]);
  const at = new Map<number, { t: string; n: number }>(); // object index -> what to insert before it
  const sel: number[] = [];
  if (emit && place === 'same') {
    // Neighbours in paint order are written together so they need only one detour.
    let host = -1, prevEnd = -2;
    for (const it of sorted) {
      const o = c.objs[it.objs[0]];
      // Objects on different layers can't share a detour, or they'd all land on the first one's layer.
      if (it.objs[0] !== prevEnd + 1 || host < 0 || o.oc !== c.objs[host].oc) host = o.i;
      prevEnd = it.objs[it.objs.length - 1];
      const hu = owner[host]?.u, h = at.get(host) ?? { t: '', n: 0 };
      h.t += hu && (hu.kind !== 'q' || !c.objs[host].oc) ? wrapOc(emit(it), o.oc) : emit(it);
      h.n += countOf(it);
      at.set(host, h);
    }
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
    const parts = sorted.map((it) => wrapOc(emit(it), c.objs[it.objs[0]].oc)).join(''), n = sorted.reduce((a, it) => a + countOf(it), 0);
    let first: number;
    if (place === 'front') { patches.push({ s: c.data.length, e: c.data.length, t: '\n' + parts }); first = c.objs.length - S.size; }
    else if (place === 'back') { patches.push({ s: 0, e: 0, t: parts }); first = 0; }
    else {
      const j = place.before, o = c.objs[j];
      const cover = c.units.filter((u) => j >= u.o0 && j < u.o1).sort((a, b) => b.e - b.s - (a.e - a.s)).find((u) => u.o0 === j);
      if (cover) patches.push({ s: cover.s, e: cover.s, t: parts });
      else patches.push({ s: o.s, e: o.s, t: `${leave(o.snap)}\n${parts}${reenter(c, o.snap)}${penFix(o)}` });
      first = j;
      for (const i of S) if (i < j) first--;
    }
    for (let i = 0; i < n; i++) sel.push(first + i);
  }
  return { data: patch(c.data, patches), sel };
};

export const itemsOf = (c: Content, singleLines: boolean): Item[] => {
  const blocks = buildBlocks(c, singleLines), used = new Set(blocks.flatMap((b) => b.runs));
  const items: Item[] = blocks.map((b) => ({ objs: b.runs, block: b }));
  for (const o of c.objs) if (!used.has(o.i) && !(o.type === 'text')) items.push({ objs: [o.i], block: null });
  return items.sort((a, b) => a.objs[0] - b.objs[0]);
};

export const emitItem = (c: Content, it: Item, T: Mat, over: Over = {}, pe: PageEdit | null = null, keepLine = false): string => {
  const F = keepLine && !it.block ? frameOf(c, it)?.F ?? IDENT : null;
  const s = it.objs.map((i) => emitObj(c, c.objs[i], T, over, pe, true, F)).join('');
  const tagged = it.block && c.objs[it.objs[0]].tag;
  return tagged ? tagOps(it.block!, Math.hypot(T[0], T[1])) + s + 'EMC\n' : s;
};
export const itemBox = (c: Content, it: Item): Box => it.block?.box ?? union(it.objs.map((i) => c.objs[i].box));
export { writeBlock, bboxOf };

/** Copy operators from another resource context, renaming resources as needed. */
export const inlineContent = (data: Uint8Array, src: Dict | null, srcDoc: Doc, pe: PageEdit, take: (o: Obj) => Obj): string => {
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
        if (!map.has(k)) map.set(k, pe.add(c, 'PEr', take(v)));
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
