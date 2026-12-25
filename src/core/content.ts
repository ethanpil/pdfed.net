// Interprets a page content stream into a flat list of paint objects, each
// knowing its byte range and the exact graphics state it was painted in.
import { EOF, isDict, Lexer, Name, nameStr, num, Op, PStr, ser, Stream, toLatin1, type Dict, type Doc, type Obj } from './cos';
import { PdfFont, type Glyph } from './fonts';
import { apply, bboxOf, IDENT, intersect, inv, mul, type Box, type Mat } from './geom';

type Entry = { k: string; s: number; e: number; t?: string; m?: Mat; /** Takes hold of the matrix in force where it is set. */ here?: boolean };
export type Level = { parent: Level | null; pn: number; depth: number; log: Entry[] };
/** Position in the stream, with enough context to leave and re-enter it. */
export type Snap = { lv: Level; n: number; tlm: Mat | null; adv: number };
export type RGB = [number, number, number];
/** A marked-content span: where its opening operator is, the first object in it, and the layer it puts things on, if any. */
export type Mark = { up: Mark | null; s: number; e: number; snap: Snap; st: GState; first: number; oc: string; /** For what isn't part of the text: Header, Footer or Watermark, if it says so. */ art: string; /** The numbers its content has on the page, for the document's tags. */ ids: number[]; /** The operator without the text it gives other programs to read, if it has any. */ bare?: string };
/** A pattern used as a color, with the components that tint it. */
export type Pat = { name: string; tint: string };
/** What a graphics state cuts everything out by: the group is drawn with `ctm`, wherever that was set. */
export type Soft = { name: string; ctm: Mat };
export type GState = {
  ctm: Mat; fill: RGB | null; stroke: RGB | null; lw: number; ca: number; CA: number;
  font: string; fs: number; tc: number; tw: number; tz: number; tl: number; ts: number; tr: number; clip: Box | null;
  /** Corners of the innermost clip paths, for objects that sit at an angle. */
  cp: number[][][];
  fcs: string; scs: string; dash: boolean; fp: Pat | null; sp: Pat | null; sm: Soft | null;
};
export type TextRun = { font: PdfFont; glyphs: (Glyph & { x: number })[]; adv: number; trm: Mat; body: string };
export type PObj = {
  i: number; type: 'text' | 'path' | 'image' | 'form' | 'shading';
  s: number; e: number; snap: Snap; st: GState; box: Box; oc: string; mk: Mark | null; tag: Tag | null;
  run?: TextRun; tm?: Mat; quad?: number[][]; segs?: number[]; paint?: string; name?: string;
  /** Path source and clip operator, when the same path also sets the clip. */
  geo?: string; clipOp?: string;
  /** What must stay behind to keep later text in place when this is removed. */
  gap?: string; pre?: string;
  /** What to write in place of the operator that draws an image or group. */
  put?: string;
};
/** A text block we wrote. `raw` only says that the text belongs together, and nothing about how it's laid out. */
export type Tag = { W: number; L: number; A: number; B: number[]; I: number; raw: boolean };
/** `mk` is the marked content around the range, not counting its own. */
export type Range = { s: number; e: number; o0: number; o1: number; kind: 'q' | 'tag' | 'oc'; mk: Mark | null };
export type Content = { data: Uint8Array; objs: PObj[]; clean: boolean; units: Range[]; badQ: number[]; open: number; end: Snap; fonts: Map<string, PdfFont>; /** Text that cuts out what follows, whether or not it's seen itself, and where its text object ends. */ cuts: (PObj & { et?: number })[]; /** Where patterns and soft masks are chosen, and the paths that things are cut out by. */ pats: { p: Pat; s: number; e: number }[]; softs: { m: Soft; s: number; e: number }[]; clips: { s: number; e: number; segs: number[]; ctm: Mat; src: string; op: string; paint: string }[]; /** Marks with words for other programs to read around nothing at all, and what to write instead. */ hollow: { s: number; e: number; t: string }[]; /** Whether there is text in a font that isn't there, or whose letters can't be told apart. */ blind: '' | 'gone' | 'odd' };

const g2 = (v: number): RGB => { const x = Math.max(0, Math.min(1, v)); return [x, x, x]; };
const cmyk = (c: number, m: number, y: number, k: number): RGB => [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];

/** The layers a mark sits on, outermost first. */
export const layersAt = (m: Mark | null): string[] => { const r: string[] = []; for (; m; m = m.up) if (m.oc) r.unshift(m.oc); return r; };
/** The header, footer or watermark a mark is part of. */
export const artAt = (m: Mark | null): string => { let a = ''; for (; m; m = m.up) a ||= m.art; return a; };
/** The numbers by which the document's tags know what's inside a mark. */
export const idsAt = (m: Mark | null): number[] => { const r: number[] = []; for (; m; m = m.up) r.push(...m.ids); return r; };
/** Every point of a parsed path. */
export const segPts = (g: number[]): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < g.length;) { const k = g[i++]; for (let n = k === 2 ? 3 : k === 3 ? 0 : 1; n; n--, i += 2) out.push([g[i], g[i + 1]]); }
  return out;
};
const framed = (quad: number[][]) => ({ quad, box: bboxOf(quad) });

const fontCache = new WeakMap<Dict, PdfFont>();
export const getFont = (doc: Doc, res: Dict | null, name: string): PdfFont | null => {
  const d = doc.dict(doc.dict(res?.get('Font'))?.get(name));
  if (!d) return null;
  let f = fontCache.get(d);
  if (!f) fontCache.set(d, (f = new PdfFont(doc, d)));
  return f;
};

export const parseContent = (doc: Doc, data: Uint8Array, res: Dict | null, pageBox: Box): Content => {
  const lx = new Lexer(data);
  const objs: PObj[] = [], units: Range[] = [], fonts = new Map<string, PdfFont>();
  let lv: Level = { parent: null, pn: 0, depth: 0, log: [] };
  let st: GState = {
    ctm: IDENT, fill: [0, 0, 0], stroke: [0, 0, 0], lw: 1, ca: 1, CA: 1, font: '', fs: 1, tc: 0, tw: 0, tz: 1, tl: 0, ts: 0, tr: 0,
    clip: pageBox, cp: [], fcs: '', scs: '', dash: false, fp: null, sp: null, sm: null,
  };
  const stack: { st: GState; s: number; o0: number; mc: number; mcMin: number }[] = [];
  const mcs: { mk: Mark; pe: Tag | null; depth: number; kind: Range['kind'] | '' }[] = [];
  const badQ: number[] = [], cuts: Content['cuts'] = [], pats: Content['pats'] = [], softs: Content['softs'] = [], clips: Content['clips'] = [], hollow: Content['hollow'] = [];
  let blind: Content['blind'] = '';
  let clean = true, args: Obj[] = [], argStart = -1;
  let tlm: Mat | null = null, tm: Mat = IDENT, adv = 0;
  let segs: number[] = [], pathStart = -1, cx = 0, cy = 0, clipPending = '';
  const xobj = doc.dict(res?.get('XObject')), gsd = doc.dict(res?.get('ExtGState')), csd = doc.dict(res?.get('ColorSpace')), props = doc.dict(res?.get('Properties'));
  const n = (i: number) => (typeof args[i] === 'number' ? (args[i] as number) : 0);
  const nm = (i: number) => (args[i] instanceof Name ? (args[i] as Name).name : '');
  const log = (k: string, t?: string, m?: Mat, here?: boolean) => { lv.log.push({ k, s: argStart, e: lx.p, t, m, here }); if (!lv.depth) clean = false; };
  const snap = (): Snap => ({ lv, n: lv.log.length, tlm, adv });
  const mark = () => mcs[mcs.length - 1]?.mk ?? null;
  const pe = () => { for (let i = mcs.length - 1; i >= 0; i--) if (mcs[i].pe) return mcs[i].pe; return null; };
  const made = (o: Omit<PObj, 'i' | 'st' | 'oc' | 'mk' | 'tag'>): PObj => { const mk = mark(); return { ...o, i: objs.length, st, oc: layersAt(mk).join('\n'), mk, tag: pe() }; };
  const push = (o: Omit<PObj, 'i' | 'st' | 'oc' | 'mk' | 'tag'>) => {
    if (!lv.depth) clean = false;
    if (st.clip) o.box = intersect(o.box, st.clip);
    objs.push(made(o));
  };
  const pt = (x: number, y: number) => { const c = st.ctm; segs.push(c[0] * x + c[2] * y + c[4], c[1] * x + c[3] * y + c[5]); cx = x; cy = y; };
  const segBox = (): Box => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i < segs.length;) {
      const k = segs[i++], m = k === 2 ? 3 : k === 3 ? 0 : 1;
      for (let j = 0; j < m; j++) { const x = segs[i++], y = segs[i++]; if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
    }
    return a === Infinity ? [0, 0, 0, 0] : [a, b, c, d];
  };
  const paint = (op: string) => {
    const s = pathStart < 0 ? argStart : pathStart;
    const src = () => toLatin1(data.subarray(s, clipPending ? clipAt : opStart));
    if (op !== 'n' && segs.length) {
      const b = segBox();
      if (/^(S|s|B|b)/.test(op)) { const w = (st.lw * Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2]))) / 2; b[0] -= w; b[1] -= w; b[2] += w; b[3] += w; }
      push({ type: 'path', s, e: lx.p, snap: snap(), box: b, segs, paint: op, geo: clipPending ? src() : undefined, clipOp: clipPending || undefined });
    }
    // Without a path there is nothing to clip to, and nothing is clipped.
    if (clipPending && segs.length) {
      const t = `${src()} ${clipPending} n`;
      clips.push({ s, e: lx.p, segs, ctm: st.ctm, src: src(), op: clipPending, paint: op });
      lv.log.push({ k: 'clip', s, e: lx.p, t });
      if (!lv.depth) clean = false;
      st = { ...st, clip: st.clip ? intersect(st.clip, segBox()) : segBox(), cp: segs.length < 600 ? [...st.cp.slice(-7), segPts(segs)] : st.cp };
    }
    segs = []; pathStart = -1; clipPending = '';
  };
  let opStart = 0, clipAt = 0, btAt = 0, btState = st, clipText = false;
  let painted: { s: number; e: number; t: string }[] = []; // text in this BT that doesn't clip
  const color = (stroke: boolean, c: RGB | null, p: Pat | null = null) => {
    st = stroke ? { ...st, stroke: c, sp: p } : { ...st, fill: c, fp: p };
    if (p) pats.push({ p, s: argStart, e: lx.p });
  };
  const pattern = (): Pat | null => { const a = args[args.length - 1]; return a instanceof Name ? { name: a.name, tint: args.slice(0, -1).map((x) => ser(x)).join(' ') } : null; };
  const csColor = (stroke: boolean): RGB | null => {
    const v = args.filter((x) => typeof x === 'number') as number[];
    const cs = stroke ? st.scs : st.fcs;
    let kind = cs;
    const d = doc.get(csd?.get(cs));
    if (Array.isArray(d)) {
      kind = doc.name(d[0]);
      if (kind === 'Indexed' || kind === 'Pattern') return null;
      if (kind === 'Separation' || kind === 'DeviceN') return v.length === 4 ? cmyk(v[0], v[1], v[2], v[3]) : g2(1 - Math.max(0, ...v));
    }
    if (kind === 'Pattern' || args[args.length - 1] instanceof Name) return null;
    return v.length === 1 ? g2(v[0]) : v.length === 3 ? [v[0], v[1], v[2]] : v.length === 4 ? cmyk(v[0], v[1], v[2], v[3]) : null;
  };
  const cs = (stroke: boolean) => {
    const c = nm(0);
    st = stroke ? { ...st, scs: c, stroke: [0, 0, 0], sp: null } : { ...st, fcs: c, fill: [0, 0, 0], fp: null };
  };
  const show = (parts: Obj[], s: number, before = '') => {
    let font = fonts.get(st.font);
    if (!font) { const f = getFont(doc, res, st.font); if (f) fonts.set(st.font, (font = f)); }
    if (!font) { if (parts.some((p) => p instanceof PStr && p.b.length)) blind = 'gone'; return; }
    if (font.unsure && !blind && parts.some((p) => p instanceof PStr && p.b.length)) blind = 'odd';
    const { fs, tz, tc, tw, ts } = st, glyphs: TextRun['glyphs'] = [];
    let x = 0;
    for (const p of parts) {
      if (typeof p === 'number') x -= (p / 1000) * fs * tz;
      else if (p instanceof PStr) for (const g of font.decode(p.b)) {
        glyphs.push({ ...g, x });
        x += ((g.w / 1000) * fs + tc + (g.len === 1 && g.code === 32 ? tw : 0)) * tz;
      }
    }
    const trm = mul([1, 0, 0, 1, 0, ts], mul(tm, st.ctm));
    const lo = font.desc * fs, hi = font.asc * fs;
    const first = glyphs.length ? glyphs[0].x : 0;
    const gap = fs && tz ? `[${num(+((-x * 1000) / (fs * tz)).toFixed(3))}]TJ` : '';
    if (st.tr >= 4) clipText = true;
    else painted.push({ s, e: lx.p, t: `${before}${gap} ` });
    if (glyphs.length) {
      const o = {
        type: 'text' as const, s, e: lx.p, snap: snap(), box: bboxOf([[first, lo], [x, lo], [first, hi], [x, hi]].map(([a, b]) => apply(trm, a, b))),
        run: { font, glyphs, adv: x, trm, body: `[${parts.map((p) => ser(p)).join('')}]TJ` }, tm, gap, pre: before,
      };
      if (st.tr >= 4) cuts.push(made(o));
      if (st.tr !== 7) push(o);
    }
    adv += x;
    tm = mul([1, 0, 0, 1, x, 0], tm);
  };
  const setLine = (m: Mat) => { tlm = m; tm = m; adv = 0; };
  const nl = (x: number, y: number) => setLine(mul([1, 0, 0, 1, x, y], tlm ?? IDENT));

  for (;;) {
    const o = lx.next();
    if (o === EOF) break;
    if (argStart < 0) argStart = lx.start;
    if (!(o instanceof Op)) { args.push(o); if (args.length > 64) args.shift(); continue; }
    opStart = lx.start;
    switch (o.op) {
      case 'q':
        stack.push({ st, s: argStart, o0: objs.length, mc: mcs.length, mcMin: mcs.length });
        lv = { parent: lv, pn: lv.log.length, depth: lv.depth + 1, log: [] };
        break;
      case 'Q': {
        const x = stack.pop();
        if (!x) { clean = false; badQ.push(opStart); break; }
        st = x.st; lv = lv.parent!;
        const bal = x.mc === mcs.length && x.mcMin === x.mc;
        if (!lv.depth && bal) units.push({ s: x.s, e: lx.p, o0: x.o0, o1: objs.length, kind: 'q', mk: mark() });
        const up = stack[stack.length - 1];
        if (up) up.mcMin = Math.min(up.mcMin, x.mcMin);
        break;
      }
      case 'cm': {
        const m = args.slice(-6).map(Number) as unknown as Mat;
        if (m.length < 6) break;
        st = { ...st, ctm: mul(m, st.ctm) }; log('cm', undefined, m);
        break;
      }
      case 'w': st = { ...st, lw: n(0) }; log('w'); break;
      case 'd': st = { ...st, dash: Array.isArray(args[0]) && args[0].length > 0 }; log('d'); break;
      case 'J': case 'j': case 'M': case 'ri': case 'i': log(o.op); break;
      case 'gs': {
        const d = doc.dict(gsd?.get(nm(0))), soft = doc.get(d?.get('SMask'));
        if (d) {
          const s2 = { ...st };
          if (d.has('ca')) s2.ca = doc.num(d.get('ca'), 1);
          if (d.has('CA')) s2.CA = doc.num(d.get('CA'), 1);
          if (d.has('LW')) s2.lw = doc.num(d.get('LW'), 1);
          if (isDict(soft)) { s2.sm = { name: nm(0), ctm: st.ctm }; softs.push({ m: s2.sm, s: argStart, e: lx.p }); } else if (soft instanceof Name) s2.sm = null;
          st = s2;
        }
        // A soft mask stays where the matrix put it, so later changes to the matrix can't be merged with earlier ones.
        log('gs:' + nm(0), undefined, undefined, isDict(soft));
        break;
      }
      case 'g': st = { ...st, fcs: '' }; color(false, g2(n(0))); log('fill!'); break;
      case 'rg': st = { ...st, fcs: '' }; color(false, [n(0), n(1), n(2)]); log('fill!'); break;
      case 'k': st = { ...st, fcs: '' }; color(false, cmyk(n(0), n(1), n(2), n(3))); log('fill!'); break;
      case 'G': st = { ...st, scs: '' }; color(true, g2(n(0))); log('stroke!'); break;
      case 'RG': st = { ...st, scs: '' }; color(true, [n(0), n(1), n(2)]); log('stroke!'); break;
      case 'K': st = { ...st, scs: '' }; color(true, cmyk(n(0), n(1), n(2), n(3))); log('stroke!'); break;
      case 'cs': cs(false); log('fcs'); break;
      case 'CS': cs(true); log('scs'); break;
      case 'sc': case 'scn': color(false, csColor(false), pattern()); log('fill'); break;
      case 'SC': case 'SCN': color(true, csColor(true), pattern()); log('stroke'); break;
      case 'm': if (pathStart < 0) pathStart = argStart; segs.push(0); pt(n(0), n(1)); break;
      case 'l': if (pathStart < 0) pathStart = argStart; segs.push(segs.length ? 1 : 0); pt(n(0), n(1)); break;
      case 'c': if (pathStart < 0) pathStart = argStart; segs.push(2); pt(n(0), n(1)); pt(n(2), n(3)); pt(n(4), n(5)); break;
      case 'v': if (pathStart < 0) pathStart = argStart; segs.push(2); pt(cx, cy); pt(n(0), n(1)); pt(n(2), n(3)); break;
      case 'y': if (pathStart < 0) pathStart = argStart; segs.push(2); pt(n(0), n(1)); pt(n(2), n(3)); pt(n(2), n(3)); break;
      case 'h': segs.push(3); break;
      case 're': {
        if (pathStart < 0) pathStart = argStart;
        const [x, y, w, h] = [n(0), n(1), n(2), n(3)];
        segs.push(0); pt(x, y); segs.push(1); pt(x + w, y); segs.push(1); pt(x + w, y + h); segs.push(1); pt(x, y + h); segs.push(3); cx = x; cy = y;
        break;
      }
      case 'W': case 'W*': clipPending = o.op; clipAt = opStart; break;
      case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n': paint(o.op); break;
      case 'BT': setLine(IDENT); btAt = argStart; btState = st; clipText = false; painted = []; break;
      case 'ET': {
        tlm = null;
        if (!clipText) break;
        for (const x of cuts) if (x.s >= btAt) x.et ??= lx.p;
        // Text drawn in modes 4 to 7 becomes the clip for whatever follows. Mode 7 replays it without painting it again;
        // text in other modes only moves the pen.
        const b = btState;
        let src = '', at = btAt;
        for (const x of painted) { src += toLatin1(data.subarray(at, x.s)) + x.t; at = x.e; }
        src = (src + toLatin1(data.subarray(at, lx.p))).replace(/\b[4-6](\s+Tr)\b/g, '7$1');
        lv.log.push({ k: 'clip', s: btAt, e: lx.p, t: `${num(b.tc)} Tc ${num(b.tw)} Tw ${num(b.tz * 100)} Tz ${num(b.tl)} TL ${num(b.ts)} Ts ${b.tr >= 4 ? 7 : b.tr} Tr ${b.font ? `/${b.font} ${num(b.fs)} Tf ` : ''}${src}` });
        if (!lv.depth) clean = false;
        break;
      }
      case 'Tc': st = { ...st, tc: n(0) }; log('Tc'); break;
      case 'Tw': st = { ...st, tw: n(0) }; log('Tw'); break;
      case 'Tz': st = { ...st, tz: n(0) / 100 }; log('Tz'); break;
      case 'TL': st = { ...st, tl: n(0) }; log('TL'); break;
      case 'Ts': st = { ...st, ts: n(0) }; log('Ts'); break;
      case 'Tr': st = { ...st, tr: n(0) }; log('Tr'); break;
      case 'Tf': st = { ...st, font: nm(0), fs: n(1) }; log('Tf'); break;
      case 'Td': nl(n(0), n(1)); break;
      case 'TD': st = { ...st, tl: -n(1) }; log('TL', `${num(-n(1))} TL`); nl(n(0), n(1)); break;
      case 'Tm': { const m = args.slice(-6).map(Number) as unknown as Mat; if (m.length === 6) setLine(m); break; }
      case 'T*': nl(0, -st.tl); break;
      case 'Tj': show([args[0]], argStart); break;
      case 'TJ': show(Array.isArray(args[0]) ? args[0] : [], argStart); break;
      case "'": nl(0, -st.tl); show([args[0]], argStart, 'T* '); break;
      case '"': {
        const [aw, ac] = [n(0), n(1)], str = args[2];
        st = { ...st, tw: aw, tc: ac };
        log('Tw', `${num(aw)} Tw`); log('Tc', `${num(ac)} Tc`);
        nl(0, -st.tl); show([str], argStart, `${num(aw)} Tw ${num(ac)} Tc T* `);
        break;
      }
      case 'Do': {
        const x = doc.get(xobj?.get(nm(0)));
        if (!(x instanceof Stream)) break;
        const form = doc.name(x.dict.get('Subtype')) === 'Form';
        let b: Box = [0, 0, 1, 1], m = st.ctm;
        if (form) {
          const bb = doc.nums(x.dict.get('BBox')), fm = doc.nums(x.dict.get('Matrix'));
          // Our own groups leave some room for letters that stick out, and say how large they look.
          const own = doc.nums(x.dict.get('PEdBox'));
          if (own.length === 4) b = own as Box; else if (bb.length === 4) b = bb as Box;
          if (fm.length === 6) m = mul(fm as unknown as Mat, m);
        }
        push({ type: form ? 'form' : 'image', name: nm(0), s: argStart, e: lx.p, snap: snap(), ...framed([[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([p, q]) => apply(m, p, q))) });
        break;
      }
      case 'sh': push({ type: 'shading', name: nm(0), s: argStart, e: lx.p, snap: snap(), box: st.clip ?? pageBox }); break;
      case 'BI': {
        const s = argStart;
        for (;;) { const t = lx.next(); if (t === EOF || (t instanceof Op && t.op === 'ID')) break; }
        let p = lx.p + 1;
        const ws = (c: number | undefined) => c === undefined || c === 32 || c === 10 || c === 13 || c === 9 || c === 0;
        for (; p < data.length; p++) {
          if (data[p] !== 69 || data[p + 1] !== 73 || !ws(data[p - 1]) || !ws(data[p + 2])) continue;
          let ok = true;
          for (let k = p + 2; k < Math.min(p + 12, data.length); k++) if (data[k] > 126 || (data[k] < 32 && !ws(data[k]))) ok = false;
          if (ok) break;
        }
        lx.p = Math.min(p + 2, data.length);
        push({ type: 'image', s, e: lx.p, snap: snap(), ...framed([[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => apply(st.ctm, a, b))) });
        break;
      }
      case 'BMC': case 'BDC': {
        const tag = nm(0);
        const d = isDict(args[1]) ? args[1] : null, all = d ?? (tag !== 'OC' && nm(1) ? doc.dict(props?.get(nm(1))) : null), rest = [...(all ?? [])].filter(([k]) => !/^(ActualText|Alt|E)$/.test(k));
        const bare = rest.length < (all?.size ?? 0) ? `${nameStr(tag)} ${d ? `${ser(new Map(rest))} BDC` : 'BMC'}` : undefined;
        let t: Tag | null = null;
        if (tag === 'PEdB' && d) t = { W: doc.num(d.get('W')), L: doc.num(d.get('L')), A: doc.num(d.get('A')), I: doc.num(d.get('I')), B: doc.nums(d.get('B')), raw: !d.has('W') };
        // What we moved out of its tag still says which one that was.
        const oc = tag === 'OC' && props?.has(nm(1)) ? nm(1) : '', from = tag === 'PEdM', ids = from ? doc.nums(d?.get('M')) : all?.has('MCID') ? [doc.num(all.get('MCID'), -1)] : [];
        mcs.push({ mk: { up: mark(), s: argStart, e: lx.p, snap: snap(), st, first: objs.length, oc, art: tag === 'Artifact' ? doc.name(all?.get('Subtype')) : '', ids, bare }, pe: t, depth: lv.depth, kind: t ? 'tag' : oc || from ? 'oc' : '' });
        break;
      }
      case 'EMC': {
        const m = mcs.pop();
        if (m?.mk.bare && m.mk.first === objs.length) hollow.push({ s: m.mk.s, e: m.mk.e, t: m.mk.bare });
        if (stack.length) stack[stack.length - 1].mcMin = Math.min(stack[stack.length - 1].mcMin, mcs.length);
        if (m?.kind && !m.depth && !lv.depth) units.push({ s: m.mk.s, e: lx.p, o0: m.mk.first, o1: objs.length, kind: m.kind, mk: m.mk.up });
        break;
      }
      case 'DP': { const d = isDict(args[1]) ? args[1] : doc.dict(props?.get(nm(1))); if (d && ['ActualText', 'Alt', 'E'].some((k) => d.has(k))) hollow.push({ s: argStart, e: lx.p, t: '' }); break; }
      default: break;
    }
    args = []; argStart = -1;
  }
  if (stack.length || lv.depth) clean = false;
  return { data, objs, clean, units, badQ, open: stack.length, end: { lv, n: lv.log.length, tlm: null, adv: 0 }, fonts, cuts, pats, softs, clips, hollow, blind };
};

// State operators collapse to the shortest equivalent sequence. Logs only ever
// grow, so each level keeps its folded state and extends it on demand.
type Fold = { n: number; out: Map<string, Entry | Mat>; last: string; uid: number };
const nested = new WeakMap<Level, Fold>(), alone = new WeakMap<Level, Fold>();
const fold = (lv: Level, n: number, own: boolean): Fold => {
  const cache = own ? alone : nested;
  let f = cache.get(lv);
  if (!f || f.n > n) {
    const p = !own && lv.parent ? fold(lv.parent, lv.pn, false) : null;
    f = p ? { n: 0, out: new Map(p.out), last: p.last, uid: p.uid } : { n: 0, out: new Map(), last: '', uid: 0 };
    cache.set(lv, f);
  }
  const { out } = f;
  for (; f.n < n; f.n++) {
    const e = lv.log[f.n];
    let k = e.k;
    if (k === 'cm') {
      if (f.last.startsWith('cm#')) { out.set(f.last, mul(e.m!, out.get(f.last) as Mat)); continue; }
      f.last = 'cm#' + f.uid++; out.set(f.last, e.m!); continue;
    }
    if (k === 'clip') { f.last = 'clip#' + f.uid++; out.set(f.last, e); continue; }
    if (k === 'fill!') { out.delete('fcs'); k = 'fill'; }
    else if (k === 'stroke!') { out.delete('scs'); k = 'stroke'; }
    out.delete(k); out.set(k, e);
    if (e.here) f.last = k;
  }
  return f;
};
const write = (data: Uint8Array, f: Fold, skip?: (k: string) => boolean) => {
  let s = '', left = IDENT; // `left` is the matrix left out so far
  const cm = (m: Mat) => `${m.map(num).join(' ')} cm\n`;
  for (const [k, v] of f.out) {
    const e = 'k' in v ? v : null;
    if (skip?.(k)) { if (!e) left = mul(v as Mat, left); continue; }
    const t = e ? `${e.t ?? toLatin1(data.subarray(e.s, e.e))}\n` : cm(v as Mat);
    s += e?.here && left !== IDENT ? cm(left) + t + cm(inv(left)) : t;
  }
  return s;
};
const TEXTKEYS = /^(Tc|Tw|Tz|TL|Tf|Tr|Ts)$/;
/** All state in force at a snapshot, as one operator sequence from a clean state. */
export const replay = (c: Content, sn: Snap, text: boolean, positioned = true, clipped = true) =>
  write(c.data, fold(sn.lv, sn.n, false), (k) => (!text && TEXTKEYS.test(k)) || (!positioned && /^(cm|clip)#/.test(k)) || (!clipped && k.startsWith('clip#')));
export const isClipped = (sn: Snap) => { for (const k of fold(sn.lv, sn.n, false).out.keys()) if (k.startsWith('clip#')) return true; return false; };

export const leave = (sn: Snap) => (sn.tlm ? 'ET ' : '') + 'Q '.repeat(sn.lv.depth);
export const reenter = (c: Content, sn: Snap) => {
  let s = '';
  for (let l = sn.lv, n = sn.n; l.parent; n = l.pn, l = l.parent) s = 'q\n' + write(c.data, fold(l, n, true)) + s;
  if (sn.tlm) s += `BT ${sn.tlm.map(num).join(' ')} Tm `;
  return s;
};
/** After re-entering a text object, move from the line start to the old pen position. */
export const penFix = (o: { snap: Snap; st: GState }) =>
  o.snap.tlm && o.snap.adv && o.st.fs && o.st.tz ? `[${num((-o.snap.adv * 1000) / (o.st.fs * o.st.tz))}]TJ ` : '';
