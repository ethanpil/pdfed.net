// Redaction: takes out what lies under an area for good. Letters go one by one,
// lines and shapes are cut off at its edge, and the pixels of pictures are
// painted over in the picture itself.
import { concat, EOF, isDict, latin1, Lexer, Name, nameStr, num, Op, Ref, Stream, type Dict, type Doc, type Obj } from './cos';
import { parseContent, segPts, type Content, type PObj } from './content';
import { cleaned, emitObj, rewrite, ResEdit, type Item } from './edit';
import { apply, bboxOf, IDENT, inv, mul, type Box, type Mat } from './geom';
import { dropWording, namesIn } from './pages';

/** A convex area, with its corners counterclockwise. */
export type Area = number[][];
export const areaOf = (pts: number[][]): Area => {
  let s = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; });
  return s < 0 ? pts.slice().reverse() : pts;
};
const size = (p: number[][]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
const moved = (a: Area, m: Mat): Area => areaOf(a.map(([x, y]) => apply(m, x, y)));
/** How far to the left of the side from `a` to `b` a point is. Inside an area that is positive for every side. */
const side = (a: number[], b: number[], p: number[]) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
/** The part of a polygon on one side of a line. */
const half = (p: number[][], a: number[], b: number[], left: boolean): number[][] => {
  const out: number[][] = [], k = left ? 1 : -1;
  for (let i = 0; i < p.length; i++) {
    const u = p[i], v = p[(i + 1) % p.length], du = side(a, b, u) * k, dv = side(a, b, v) * k;
    if (du >= 0) out.push(u);
    if ((du > 0 && dv < 0) || (du < 0 && dv > 0)) { const t = du / (du - dv); out.push([u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t]); }
  }
  return out;
};
export const common = (p: number[][], a: Area): number[][] => a.reduce((r, c, i) => (r.length ? half(r, c, a[(i + 1) % a.length], true) : r), p);
const apart = (a: Box, b: Box) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
/** An area with its sides moved out by `d`. */
export const grown = (a: Area, d: number): Area => a.map((c, i) => {
  const p = a[(i + a.length - 1) % a.length], n = a[(i + 1) % a.length], u = [c[0] - p[0], c[1] - p[1]], v = [n[0] - c[0], n[1] - c[1]], lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1;
  const n1 = [u[1] / lu, -u[0] / lu], n2 = [v[1] / lv, -v[0] / lv], k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
  return k < 0.05 ? [c[0] + n1[0] * d, c[1] + n1[1] * d] : [c[0] + ((n1[0] + n2[0]) * d) / k, c[1] + ((n1[1] + n2[1]) * d) / k];
});

// ---- letters
/**
 * The middle of a letter, which has to be covered for the letter to go. The full height of a
 * line reaches into its neighbours, so an area drawn around one line would take letters from others.
 */
const core = (o: PObj, i: number): number[][] => {
  const { font, glyphs, trm, adv } = o.run!, { fs, tz } = o.st, g = glyphs[i];
  if (font.vertical) return [[-0.5 * fs, -Math.max(1, glyphs.length) * 1.2 * fs], [0.5 * fs, -glyphs.length * 1.2 * fs], [0.5 * fs, fs], [-0.5 * fs, fs]].map(([x, y]) => apply(trm, x, y));
  let w = (g.w / 1000) * fs * tz;
  // Letters without a width of their own sit on the one before.
  if (Math.abs(w) < 0.02 * Math.abs(fs)) w = Math.max(0.1 * Math.abs(fs), Math.abs(adv) / glyphs.length / 4);
  const hi = font.asc > 0 ? font.asc * fs * 0.6 : fs * 0.5, x0 = g.x + w * 0.1, x1 = g.x + w * 0.9;
  return [[x0, 0], [x1, 0], [x1, hi], [x0, hi]].map(([x, y]) => apply(trm, x, y));
};
const covered = (p: number[][], areas: Area[]) => { const b = bboxOf(p); return areas.some((a) => !apart(b, bboxOf(a)) && size(common(p, a)) > 1e-3 * size(p)); };
/** Which letters of a piece of text to take out. */
export const lettersUnder = (o: PObj, areas: Area[]): boolean[] => {
  const { glyphs, font } = o.run!;
  if (font.vertical) { const all = glyphs.length > 0 && covered(core(o, 0), areas); return glyphs.map(() => all); }
  return glyphs.map((_, i) => covered(core(o, i), areas));
};
/** The text operator without some of its letters. The others stay where they were. */
const without = (o: PObj, gone: boolean[]): string => {
  const { glyphs, adv } = o.run!, { fs, tz, tc, tw } = o.st;
  let s = '', hex = '', x = 0;
  const flush = () => { if (hex) { s += `<${hex}>`; hex = ''; } };
  const to = (at: number) => { const d = ((x - at) * 1000) / (fs * tz || 1); if (Math.abs(d) > 0.01) { flush(); s += `${num(+d.toFixed(3))} `; } x = at; };
  glyphs.forEach((g, i) => {
    if (gone[i]) return;
    to(g.x);
    hex += g.code.toString(16).padStart(g.len * 2, '0');
    x += ((g.w / 1000) * fs + tc + (g.len === 1 && g.code === 32 ? tw : 0)) * tz;
  });
  to(adv); flush();
  return `[${s}]TJ`;
};

// ---- lines and shapes
type Sub = { raw: string; pts: number[][]; closed: boolean };
/** Each part of a path as points, along with the operators that draw it as it was. */
const subs = (g: number[], I: Mat): Sub[] => {
  const out: Sub[] = [], P = (i: number) => apply(I, g[i], g[i + 1]).map(num).join(' ');
  let c: Sub | null = null;
  for (let i = 0; i < g.length;) {
    const k = g[i++];
    if (k === 0 || !c) out.push((c = { raw: '', pts: [], closed: false }));
    // What follows a closed part without a move starts where that part did.
    else if (c.closed && k !== 3) { const p: number[] = c.pts[0]; out.push((c = { raw: `${apply(I, p[0], p[1]).map(num).join(' ')} m `, pts: [p], closed: false })); }
    if (k === 3) { c.closed = true; c.raw += 'h '; continue; }
    if (k === 2) {
      const a = c.pts[c.pts.length - 1] ?? [g[i], g[i + 1]], n = Math.max(4, Math.min(48, Math.ceil(Math.sqrt(Math.hypot(g[i + 4] - a[0], g[i + 5] - a[1]) + Math.hypot(g[i] - a[0], g[i + 1] - a[1]) + Math.hypot(g[i + 2] - a[0], g[i + 3] - a[1])) * 2.5)));
      for (let j = 1; j <= n; j++) { const t = j / n, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; c.pts.push([0, 1].map((d) => w[0] * a[d] + w[1] * g[i + d] + w[2] * g[i + 2 + d] + w[3] * g[i + 4 + d])); }
      c.raw += `${P(i)} ${P(i + 2)} ${P(i + 4)} c `; i += 6;
    } else { c.pts.push([g[i], g[i + 1]]); c.raw += `${P(i)} ${k ? 'l' : 'm'} `; i += 2; }
  }
  return out;
};
/** The stretch of a line from `u` to `v` that is within an area, from 0 to 1. */
const inside = (u: number[], v: number[], a: Area): [number, number] | null => {
  let t0 = 0, t1 = 1;
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length], du = side(p, q, u), dv = side(p, q, v);
    if (du <= 0 && dv <= 0) return null;
    if (du < 0) t0 = Math.max(t0, du / (du - dv)); else if (dv < 0) t1 = Math.min(t1, du / (du - dv));
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
};
const ring = (x: Sub, closed = x.closed) => (closed && x.pts.length > 1 ? [...x.pts, x.pts[0]] : x.pts);
const crosses = (x: Sub, a: Area, closed?: boolean) => { const p = ring(x, closed); return !apart(bboxOf(p), bboxOf(a)) && p.some((v, i) => i > 0 && inside(p[i - 1], v, a) !== null); };
const poly = (pts: number[][], I: Mat, closed: boolean) => pts.map(([x, y], i) => `${apply(I, x, y).map(num).join(' ')} ${i ? 'l' : 'm'} `).join('') + (closed ? 'h ' : '');
/** A filled path without what lies in the areas, or null if no edge of it does. */
const cutFill = (all: Sub[], areas: Area[], I: Mat): string | null => {
  let cur = all, hit = false;
  for (const a of areas) {
    if (!cur.some((x) => crosses(x, a, true))) continue;
    hit = true;
    const next: Sub[] = [], box = bboxOf(a);
    for (const x of cur) {
      if (x.pts.length < 3) continue;
      if (apart(bboxOf(x.pts), box)) { next.push(x); continue; }
      // What is outside of an area is what's beyond its first side, then beyond the second but not the first, and so on.
      let rest = x.pts;
      for (let i = 0; i < a.length && rest.length; i++) {
        const p = a[i], q = a[(i + 1) % a.length], out = half(rest, p, q, false);
        if (out.length > 2) next.push({ raw: poly(out, I, true), pts: out, closed: true });
        rest = half(rest, p, q, true);
      }
    }
    cur = next;
  }
  return hit ? cur.map((x) => x.raw).join('') : null;
};
const cutLine = (all: Sub[], areas: Area[], I: Mat): string | null => {
  let cur = all, hit = false;
  for (const a of areas) {
    const next: Sub[] = [];
    for (const x of cur) {
      if (!crosses(x, a)) {
        // A dot has no length.
        const p = x.pts[0];
        if (p && x.pts.every((v) => v[0] === p[0] && v[1] === p[1]) && a.every((c, i) => side(c, a[(i + 1) % a.length], p) >= 0)) hit = true; else next.push(x);
        continue;
      }
      hit = true;
      const pts = ring(x);
      let run: number[][] = [pts[0]];
      const end = () => { if (run.length > 1) next.push({ raw: poly(run, I, false), pts: run, closed: false }); };
      for (let i = 1; i < pts.length; i++) {
        const u = pts[i - 1], v = pts[i], t = inside(u, v, a), at = (k: number) => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k];
        if (!t) { run.push(v); continue; }
        if (t[0] > 1e-9) run.push(at(t[0]));
        end();
        run = t[1] < 1 - 1e-9 ? [at(t[1]), v] : [v];
      }
      end();
    }
    cur = next;
  }
  return hit ? cur.map((x) => x.raw).join('') : null;
};

// ---- pictures
/** What an image written straight into the page says about itself. */
export const inlineDict = (body: Uint8Array): Dict | null => {
  const lx = new Lexer(body), a: Obj[] = [];
  for (;;) { const o = lx.next(); if (o === EOF) return null; if (!(o instanceof Op)) a.push(o); else if (o.op === 'ID') break; }
  return new Map(Array.from({ length: a.length >> 1 }, (_, i) => [a[i * 2] instanceof Name ? (a[i * 2] as Name).name : '', a[i * 2 + 1]]));
};
/** Calls `f` for each row of a `w` by `h` picture with the pixels from `x0` up to `x1` that an area touches. The area is in pixels from the top left. */
export const rowsUnder = (a: Area, w: number, h: number, f: (y: number, x0: number, x1: number) => void) => {
  const b = bboxOf(a);
  for (let y = Math.max(0, Math.floor(b[1])); y < Math.min(h, Math.ceil(b[3])); y++) {
    const s = half(half(a, [0, y], [1, y], true), [0, y + 1], [1, y + 1], false);
    if (!s.length) continue;
    const r = bboxOf(s), x0 = Math.max(0, Math.floor(r[0])), x1 = Math.min(w, Math.ceil(r[2]));
    if (x1 > x0) f(y, x0, x1);
  }
};

// ---- a page or a group
export type Picture = { dict: Dict; data: Uint8Array; mask?: { dict: Dict; data: Uint8Array } };
/** What happens to an object: a group is rewritten, a picture replaced, and null takes it away. */
type Plan = { /** Whether something is gone from `c` already. */ cut: boolean; c: Content; res: Dict | null; areas: Area[]; at: Map<number, { group: Plan; form: Stream } | { pic: Picture; box?: Box } | null> };
/** Paints over a picture or, with `box`, over anything else, which is turned into a picture of that part of the page. */
export type Paint = (o: PObj, res: Dict | null, areas: Area[], body: Uint8Array, box?: Box) => Promise<Picture | null>;
const whole = (q: number[][], areas: Area[]) => areas.some((a) => q.every((p) => a.every((c, i) => side(c, a[(i + 1) % a.length], p) >= -1e-6)));
const quadOf = (o: PObj) => areaOf([o.quad![0], o.quad![1], o.quad![3], o.quad![2]]);
const WIDE: Box = [-1e7, -1e7, 1e7, 1e7];

/** Works out what has to go. Pictures are painted over by `paint`, which can take a while, so nothing is changed yet. */
export const plan = async (doc: Doc, c: Content, res: Dict | null, areas: Area[], paint: Paint, depth = 0): Promise<Plan> => {
  if (c.blind) throw new Error('has text in a font that’s missing from the file, which can’t be removed safely');
  // Letters that cut out what follows them are repeated wherever that is written again, so they go before anything else.
  const cut = c.cuts.map((o) => ({ o, gone: lettersUnder(o, areas) })).filter((x) => x.gone.some(Boolean));
  if (cut.length) {
    const parts: Uint8Array[] = [];
    let at = 0;
    for (const { o, gone } of cut) { parts.push(c.data.subarray(at, o.s), latin1(` ${o.pre ?? ''}${without(o, gone)} `)); at = o.e; }
    const d = concat([...parts, c.data.subarray(at)]);
    c = cleaned(doc, parseContent(doc, d, res, WIDE), res, WIDE);
  }
  const out: Plan = { cut: cut.length > 0, c, res, areas, at: new Map() };
  for (const o of c.objs) {
    if (o.type === 'image') {
      const q = quadOf(o);
      if (whole(q, areas)) out.at.set(o.i, null);
      else if (covered(q, areas) || areas.some((a) => !apart(bboxOf(q), bboxOf(a)) && size(common(q, a)) > 0)) { const pic = await paint(o, res, areas, c.data.subarray(o.s, o.e)); out.at.set(o.i, pic && { pic }); }
    } else if (o.type === 'form') {
      const f = doc.get(doc.dict(res?.get('XObject'))?.get(o.name!));
      if (!(f instanceof Stream)) continue;
      const q = quadOf(o), m = doc.nums(f.dict.get('Matrix')), M = mul(m.length === 6 ? (m as unknown as Mat) : IDENT, o.st.ctm);
      if (whole(q, areas)) { out.at.set(o.i, null); continue; }
      if (depth > 12 || Math.abs(M[0] * M[3] - M[1] * M[2]) < 1e-12) continue;
      const own = doc.dict(f.dict.get('Resources')) ?? res, I = inv(M), inner = await plan(doc, cleaned(doc, parseContent(doc, doc.data(f), own, WIDE), own, WIDE), own, areas.map((a) => moved(a, I)), paint, depth + 1);
      if (touches(inner)) out.at.set(o.i, { group: inner, form: f });
    } else if (o.type === 'path') {
      // Tiles can hold pictures and words, which would still be there for the rest of the shape.
      const tiled = [/^[fFBb]/.test(o.paint!) && o.st.fp, /^[SsBb]/.test(o.paint!) && o.st.sp].some((p) => p && doc.num(doc.dict(doc.dict(res?.get('Pattern'))?.get(p.name))?.get('PatternType')) === 1);
      if (!tiled || !areas.some((a) => !apart(o.box, bboxOf(a)))) continue;
      const pic = o.box[2] - o.box[0] > 0 && o.box[3] - o.box[1] > 0 ? await paint(o, res, areas, latin1(emitObj(c, o, IDENT)), o.box) : null;
      out.at.set(o.i, pic && { pic, box: o.box });
    } else if (o.type === 'shading' && o.st.clip && whole([[o.st.clip[0], o.st.clip[1]], [o.st.clip[2], o.st.clip[1]], [o.st.clip[2], o.st.clip[3]], [o.st.clip[0], o.st.clip[3]]], areas)) out.at.set(o.i, null);
  }
  return out;
};
const pathAfter = (o: PObj, areas: Area[]): { geo: string; paint: string }[] | null => {
  const lw = o.st.lw * Math.hypot(...o.st.ctm.slice(0, 4)), b = bboxOf(segPts(o.segs!)), wide: Box = [b[0] - lw, b[1] - lw, b[2] + lw, b[3] + lw];
  if (areas.every((a) => apart(wide, bboxOf(a)))) return null;
  const M = o.st.ctm, det = Math.abs(M[0] * M[3] - M[1] * M[2]);
  if (det < 1e-12) return null;
  const I = inv(M), all = subs(o.segs!, I), p = o.paint!, close = /^[sb]/.test(p), w = (o.st.lw * Math.sqrt(det)) / 2, out: { geo: string; paint: string }[] = [];
  if (close) for (const x of all.slice(-1)) if (!x.closed) { x.closed = true; x.raw += 'h '; }
  const fills = /^[fFBb]/.test(p), lines = /^[SsBb]/.test(p), f = fills ? cutFill(all, areas, I) : null, l = lines ? cutLine(all, areas.map((a) => grown(a, w)), I) : null;
  if (f === null && l === null) return null;
  const raw = () => all.map((x) => x.raw).join('');
  if (fills) out.push({ geo: f ?? raw(), paint: p.includes('*') ? 'f*' : 'f' });
  if (lines) out.push({ geo: l ?? raw(), paint: 'S' });
  return out.filter((x) => x.geo);
};
const touches = (p: Plan) => p.at.size > 0 || p.cut || p.c.objs.some((o) => (o.type === 'text' ? lettersUnder(o, p.areas).some(Boolean) : o.type === 'path' && pathAfter(o, p.areas) !== null));

/** Writes a page or group again without what `p` says has to go. */
export const carryOut = (p: Plan, re: ResEdit): { data: Uint8Array; said: Set<number>; left: Set<number> } => {
  const { c, areas } = p, { doc } = re, now = new Map<number, string>();
  const swap = (o: PObj, name: string) => emitObj(c, o, IDENT).replace(/(\/\S+\s+Do|BI\s[\s\S]*EI)\s*\nQ\n$/, () => `${nameStr(name)} Do\nQ\n`);
  for (const o of c.objs) {
    const w = p.at.get(o.i);
    if (o.type === 'text') { const gone = lettersUnder(o, areas); if (gone.some(Boolean)) now.set(o.i, gone.every(Boolean) ? '' : emitObj(c, { ...o, run: { ...o.run!, body: without(o, gone) } }, IDENT)); }
    else if (o.type === 'path' && w === undefined) { const r = pathAfter(o, areas); if (r) now.set(o.i, r.map((x) => emitObj(c, { ...o, ...x }, IDENT)).join('')); }
    else if (w === null) now.set(o.i, '');
    else if (w && 'pic' in w) {
      const { dict: d, data, mask } = w.pic, b = w.box;
      if (mask) d.set('SMask', doc.add(new Stream(mask.dict, mask.data)));
      const name = re.add('XObject', 'PEi', doc.add(new Stream(d, data)));
      now.set(o.i, b ? `q\n${[b[2] - b[0], 0, 0, b[3] - b[1], b[0], b[1]].map(num).join(' ')} cm\n${nameStr(name)} Do\nQ\n` : swap(o, name));
    } else if (w) {
      const sub = new ResEdit(doc, re.embeds, new Map(w.group.res ?? [])), r = carryOut(w.group, sub), d: Dict = new Map(w.form.dict);
      for (const k of ['Filter', 'DecodeParms', 'Length', 'DL', 'PieceInfo', 'Metadata', 'LastModified', 'OPI', 'Ref', 'AF']) d.delete(k);
      d.set('Resources', trimmed(doc, sub.res, r.data));
      const ref = doc.add(new Stream(d, r.data));
      dropWording(doc, ref, r.said, r.left);
      now.set(o.i, swap(o, re.add('XObject', 'PEf', ref)));
    }
  }
  // Text we laid out says how its lines were broken, which no longer holds for what's left of it.
  const tags = new Set([...now.keys()].map((i) => c.objs[i].tag).filter(Boolean)), items: Item[] = c.objs.filter((o) => now.has(o.i) || (o.tag && tags.has(o.tag))).map((o) => ({ objs: [o.i], block: null, at: o.i }));
  if (!items.length) return { data: c.data, said: new Set(), left: new Set() };
  return rewrite(c, items, (it) => now.get(it.objs[0]) ?? emitObj(c, c.objs[it.objs[0]], IDENT), 'same', undefined, true);
};
/** Resources without the entries that `data` has no use for. A group that has none of its own may get at names in these. */
export const trimmed = (doc: Doc, res: Dict, data: Uint8Array): Dict => {
  const used = namesIn(data), out: Dict = new Map(res);
  const groups = (r: Dict, depth = 0) => { for (const [k, v] of doc.dict(r.get('XObject')) ?? []) { const f = doc.get(v); if (used.has(k) && f instanceof Stream && doc.name(f.dict.get('Subtype')) === 'Form' && !doc.dict(f.dict.get('Resources')) && depth < 5) { const n = used.size; for (const x of namesIn(doc.data(f))) used.add(x); if (used.size > n) groups(r, depth + 1); } } };
  groups(res);
  for (const k of ['XObject', 'Pattern', 'Properties', 'Font', 'Shading', 'ExtGState']) { const all = doc.dict(res.get(k)); if (all) out.set(k, new Map([...all].filter(([n]) => used.has(n)))); }
  return out;
};
/** Whether any letter is still there under the areas. */
export const leftUnder = (doc: Doc, data: Uint8Array, res: Dict | null, areas: Area[], depth = 0): boolean => {
  const c = parseContent(doc, data, res, WIDE);
  return c.cuts.some((o) => lettersUnder(o, areas).some(Boolean)) || c.objs.some((o) => {
    if (o.type === 'text') return lettersUnder(o, areas).some(Boolean);
    const f = o.type === 'form' ? doc.get(doc.dict(res?.get('XObject'))?.get(o.name!)) : null;
    if (!(f instanceof Stream) || depth > 12) return false;
    const m = doc.nums(f.dict.get('Matrix')), M = mul(m.length === 6 ? (m as unknown as Mat) : IDENT, o.st.ctm);
    if (Math.abs(M[0] * M[3] - M[1] * M[2]) < 1e-12) return false;
    return leftUnder(doc, doc.data(f), doc.dict(f.dict.get('Resources')) ?? res, areas.map((a) => moved(a, inv(M))), depth + 1);
  });
};

// ---- comments and form fields
/** The comments, links and fields of a page that reach into the areas, along with replies to them. */
export const annotsUnder = (doc: Doc, page: Dict, areas: Area[]): Set<number> => {
  const out = new Set<number>(), all = doc.arr(page.get('Annots')).filter((a): a is Ref => a instanceof Ref);
  for (const r of all) {
    const d = doc.dict(r), type = doc.name(d?.get('Subtype'));
    if (!d || type === 'Popup') continue;
    const q = doc.nums(d.get('QuadPoints')), b = doc.nums(d.get('Rect'));
    if (b.length !== 4) continue;
    const dx = Math.min(1, Math.abs(b[2] - b[0]) * 0.1), dy = Math.min(1, Math.abs(b[3] - b[1]) * 0.1), x0 = Math.min(b[0], b[2]) + dx, x1 = Math.max(b[0], b[2]) - dx, y0 = Math.min(b[1], b[3]) + dy, y1 = Math.max(b[1], b[3]) - dy;
    const at: number[][][] = /^(Highlight|Underline|StrikeOut|Squiggly|Link)$/.test(type) && q.length >= 8 ? Array.from({ length: q.length >> 3 }, (_, i) => { const z = bboxOf([0, 2, 4, 6].map((k) => [q[i * 8 + k], q[i * 8 + k + 1]])), h = (z[3] - z[1]) * 0.2; return [[z[0], z[1] + h], [z[2], z[1] + h], [z[2], z[3] - h], [z[0], z[3] - h]]; }) : [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
    if (at.some((p) => covered(p, areas) || areas.some((a) => p.some((v) => a.every((c, i) => side(c, a[(i + 1) % a.length], v) > 0))))) out.add(r.num);
  }
  for (let n = -1; n !== out.size;) { n = out.size; for (const r of all) { const i = doc.dict(r)?.get('IRT'); if (i instanceof Ref && out.has(i.num)) out.add(r.num); } }
  return out;
};
/** Takes form fields without a place on any page out of the form, with what was filled in. */
export const dropFields = (doc: Doc) => {
  const root = doc.dict(doc.root)!, af = doc.dict(root.get('AcroForm'));
  if (!af) return;
  const keep = (o: Obj, depth: number): boolean => {
    const d = doc.dict(o);
    if (!d) return false;
    const kids = doc.arr(d.get('Kids'));
    if (!kids.length || depth > 50) return true;
    const left = kids.filter((k) => keep(k, depth + 1));
    if (left.length === kids.length) return true;
    if (o instanceof Ref) { const c: Dict = new Map(d); c.set('Kids', left); doc.put(o, left.length ? c : null); }
    return left.length > 0;
  };
  const c: Dict = new Map(af), all = doc.arr(af.get('Fields'));
  c.set('Fields', all.filter((f) => keep(f, 0)));
  if (af.has('CO')) c.set('CO', doc.arr(af.get('CO')).filter((f) => isDict(doc.get(f))));
  // The other description of the form has the same answers in it.
  c.delete('XFA');
  const at = root.get('AcroForm');
  if (at instanceof Ref) doc.put(at, c); else { const r: Dict = new Map(root); r.set('AcroForm', c); doc.put(doc.root, r); }
};
