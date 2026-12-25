// Turns loose text runs into paragraphs, lays edited paragraphs out again and
// writes them back as compact text objects.
import { hexStr, num } from './cos';
import { replay, type Content, type PObj, type RGB, type Tag } from './content';
import { faceKey, familyFor, type PdfFont, type TTF } from './fonts';
import { apply, bboxOf, mul, type Box, type Mat } from './geom';

export type Style = {
  res: string; font: PdfFont | null; face: string; size: number; hs: number; skew: number; rise: number;
  state: string; rgb: RGB; tr: number; base: number; under: boolean;
};
type Indent = { a: number; b: number };
export type Ch = {
  u: string; code: number; len: number; s: number; gw: number; ex: number;
  /** Original position; still valid while `fix` is set. */
  fix: boolean; br: boolean; ox: number; dv?: number; pi: Indent;
};
export type Line = { s: number; e: number; v: number; xs: number[]; asc: number; desc: number };
export type Align = 0 | 1 | 2 | 3; // left, center, right, justify
export type Block = {
  runs: number[]; m: Mat; chars: Ch[]; styles: Style[]; width: number; align: Align; leading: number;
  lines: Line[]; box: Box; hidden: boolean; oc: string;
};

type Run = { o: PObj; u0: number; u1: number; v: number; size: number; hs: number; skew: number; k: number };
type Row = { runs: Run[]; u0: number; u1: number; v: number; size: number };

const SPACE = /^\s$/;
const med = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];

const measure = (o: PObj): { ang: number; flip: number; run: Run } | null => {
  const { trm, glyphs, adv } = o.run!, { fs, tz } = o.st;
  const [a, b, c, d] = trm, h = Math.hypot(a, b), det = a * d - b * c, sg = Math.sign(fs * tz) || 1;
  if (!h || !det || !fs || o.run!.font.vertical) return null;
  const ang = Math.atan2(b * sg, a * sg), flip = Math.sign(det);
  const co = Math.cos(ang), si = Math.sin(ang), size = (Math.abs(fs) * Math.abs(det)) / h, k = h * sg;
  const U = trm[4] * co + trm[5] * si, V = (-trm[4] * si + trm[5] * co) * flip;
  return { ang, flip, run: { o, u0: U + glyphs[0].x * k, u1: U + adv * k, v: V, size, hs: (Math.abs(fs * tz) * h) / size, skew: ((a * c + b * d) / Math.abs(det)) * Math.sign(fs), k } };
};

export const buildBlocks = (c: Content, singleLines: boolean): Block[] => {
  const groups = new Map<string, { ang: number; flip: number; runs: Run[]; tag: Tag | null }>();
  const tagIds = new Map<Tag, number>();
  const out: Block[] = [];
  for (const o of c.objs) {
    if (o.type !== 'text') continue;
    const m = measure(o);
    if (!m) {
      const st = style(c, o, { size: Math.abs(o.st.fs) || 1, hs: 1, skew: 0 } as Run);
      out.push({ runs: [o.i], m: o.run!.trm, chars: [], styles: [st], width: 0, align: 0, leading: 0, lines: [], box: o.box, hidden: o.st.tr === 3, oc: o.oc });
      continue;
    }
    if (o.tag && !tagIds.has(o.tag)) tagIds.set(o.tag, tagIds.size);
    const key = `${Math.round(m.ang * 200)}:${m.flip}:${o.oc}:${o.st.tr === 3}:${o.tag ? tagIds.get(o.tag) : ''}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { ang: m.ang, flip: m.flip, runs: [], tag: o.tag }));
    g.runs.push(m.run);
  }
  for (const g of groups.values()) {
    let rows = toRows(g.runs, !!g.tag);
    // Lines holding only spaces are layout filler, not text.
    if (!g.tag) rows = rows.filter((r) => r.runs.some((x) => x.o.run!.glyphs.some((q) => !SPACE.test(q.u))));
    const co = Math.cos(g.ang), si = Math.sin(g.ang);
    const frame: Mat = [co, si, -si * g.flip, co * g.flip, 0, 0];
    if (g.tag) {
      const b = makeBlock(c, rows, frame, g.tag);
      adoptUnderlines(c, b, g.tag);
      out.push(b);
      continue;
    }
    for (const rs of singleLines ? rows.map((r) => [r]) : toParagraphs(rows)) {
      out.push(makeBlock(c, rs, frame, null));
    }
  }
  return out.sort((a, b) => a.runs[0] - b.runs[0]);
};

const toRows = (runs: Run[], tagged: boolean): Row[] => {
  runs = runs.slice().sort((a, b) => b.v - a.v || a.u0 - b.u0);
  const bands: Run[][] = [];
  for (const r of runs) {
    const last = bands[bands.length - 1];
    if (last && Math.abs(last[0].v - r.v) <= 0.12 * Math.max(last[0].size, r.size)) last.push(r);
    else bands.push([r]);
  }
  const rows: Row[] = [];
  for (const b of bands) {
    b.sort((x, y) => x.u0 - y.u0 || x.o.i - y.o.i);
    let cur: Row | null = null;
    for (const r of b) {
      const sz = Math.max(r.size, cur?.size ?? 0);
      if (cur && (tagged || (r.u0 - cur.u1 < 1.2 * sz && r.u0 - cur.u1 > -0.4 * sz))) { cur.runs.push(r); cur.u1 = Math.max(cur.u1, r.u1); cur.size = sz; }
      else rows.push((cur = { runs: [r], u0: r.u0, u1: r.u1, v: r.v, size: r.size }));
    }
  }
  // Fold superscripts and subscripts into the line they sit on.
  for (let i = 0; i < rows.length; i++) {
    const s = rows[i];
    for (let j = Math.max(0, i - 12); j < Math.min(rows.length, i + 13); j++) {
      const h = rows[j];
      if (h === s || s.size > 0.82 * h.size || Math.abs(h.v - s.v) > 0.6 * h.size) continue;
      const touch = h.runs.some((r) => Math.abs(s.u0 - r.u1) < 0.25 * h.size || Math.abs(r.u0 - s.u1) < 0.25 * h.size);
      if (!touch || h.runs.some((r) => s.u0 < r.u1 - 0.1 * h.size && s.u1 > r.u0 + 0.1 * h.size)) continue;
      h.runs.push(...s.runs);
      h.runs.sort((x, y) => x.u0 - y.u0);
      h.u0 = Math.min(h.u0, s.u0); h.u1 = Math.max(h.u1, s.u1);
      rows.splice(i--, 1);
      break;
    }
  }
  // A superscript can bridge two halves of what is really one line.
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i], b = rows[i + 1];
    if (a.v === b.v && b.u0 - a.u1 < 0.6 * a.size && b.u0 - a.u1 > -0.4 * a.size) {
      a.runs.push(...b.runs); a.u1 = Math.max(a.u1, b.u1); a.size = Math.max(a.size, b.size); rows.splice(i + 1, 1); i--;
    }
  }
  return rows;
};

const mainFont = (r: Row) => r.runs.reduce((a, b) => (b.u1 - b.u0 > a.u1 - a.u0 ? b : a)).o;
const toParagraphs = (rows: Row[]): Row[][] => {
  const done: Row[][] = [];
  let open: { rows: Row[]; lead: number; u0: number; u1: number }[] = [];
  for (const r of rows) {
    open = open.filter((b) => b.rows[b.rows.length - 1].v - r.v < 2.2 * b.rows[0].size);
    const hit = open.find((b) => {
      const p = b.rows[b.rows.length - 1], dv = p.v - r.v, sz = Math.max(p.size, r.size);
      if (Math.min(p.size, r.size) / sz < 0.9 || dv < 0.75 * sz || dv > 1.9 * sz) return false;
      if (b.lead && Math.abs(dv - b.lead) > 0.12 * b.lead) return false;
      if (Math.min(b.u1, r.u1) - Math.max(b.u0, r.u0) < 0.3 * Math.min(b.u1 - b.u0, r.u1 - r.u0)) return false;
      const pl = b.rows.length > 1 ? b.rows[b.rows.length - 1].u0 : p.u0;
      const left = Math.abs(r.u0 - pl) < 0.3 * sz || (Math.abs(r.u0 - b.u0) < 3.2 * sz && dv < 1.5 * sz);
      const mid = Math.abs((r.u0 + r.u1) / 2 - (p.u0 + p.u1) / 2) < 0.4 * sz, right = Math.abs(r.u1 - p.u1) < 0.2 * sz;
      if (!left && !mid && !right) return false;
      const f = mainFont(p), g = mainFont(r);
      return f.st.font === g.st.font || f.run!.font.bold === g.run!.font.bold || p.u1 > b.u1 - 2 * sz;
    });
    if (hit) {
      if (!hit.lead) hit.lead = hit.rows[hit.rows.length - 1].v - r.v;
      hit.rows.push(r); hit.u0 = Math.min(hit.u0, r.u0); hit.u1 = Math.max(hit.u1, r.u1);
    } else { const b = { rows: [r], lead: 0, u0: r.u0, u1: r.u1 }; open.push(b); done.push(b.rows); }
  }
  return done;
};

const style = (c: Content, o: PObj, r: Run): Style => ({
  res: o.st.font, font: o.run!.font, face: '', size: r.size, hs: Math.abs(r.hs - 1) < 0.002 ? 1 : r.hs, skew: Math.abs(r.skew) < 0.002 ? 0 : r.skew, rise: 0,
  state: replay(c, o.snap, false, false), rgb: (o.st.tr === 1 ? o.st.stroke : o.st.fill) ?? [0, 0, 0], tr: o.st.tr, base: -1, under: false,
});
const sameStyle = (a: Style, b: Style) =>
  a.res === b.res && a.face === b.face && Math.abs(a.size - b.size) < 0.01 && a.hs === b.hs && a.skew === b.skew && Math.abs(a.rise - b.rise) < 0.05 && a.state === b.state && a.tr === b.tr && a.under === b.under;
export const addStyle = (b: Block, s: Style): number => {
  const i = b.styles.findIndex((x) => sameStyle(x, s) && x.base === s.base);
  return i >= 0 ? i : b.styles.push(s) - 1;
};

const makeBlock = (c: Content, rows: Row[], frame: Mat, tag: Tag | null): Block => {
  const o0 = rows[0].runs[0].o;
  const left = Math.min(...rows.map((r) => r.u0)), right = Math.max(...rows.map((r) => r.u1)), size = med(rows.map((r) => r.size));
  const dvs = rows.slice(1).map((r, i) => rows[i].v - r.v);
  const near = (f: (r: Row) => number, t: number, rs = rows) => rs.every((r) => Math.abs(f(r) - t) < t0);
  const t0 = 0.12 * size;
  let align: Align = 0;
  if (tag) align = tag.A as Align;
  else if (rows.length > 1) {
    const L = near((r) => r.u0, left, rows.slice(1)), R = near((r) => r.u1, right), Rj = rows.length > 2 && near((r) => r.u1, right, rows.slice(0, -1));
    if (L && Rj) align = 3;
    else if (L || near((r) => r.u0, left, rows.slice(0, 1))) align = 0;
    else if (R) align = 2;
    else if (near((r) => (r.u0 + r.u1) / 2, (left + right) / 2)) align = 1;
  }
  const b: Block = { runs: rows.flatMap((r) => r.runs.map((x) => x.o.i)).sort((x, y) => x - y), m: frame, chars: [], styles: [], width: 0, align, leading: tag?.L || (dvs.length ? med(dvs) : size * 1.2), lines: [], box: [0, 0, 0, 0], hidden: o0.st.tr === 3, oc: o0.oc };
  let org = left;
  if (tag) {
    b.width = tag.W;
    if (tag.W) org = align === 2 ? right - tag.W : align === 1 ? (rows[0].u0 + rows[0].u1) / 2 - tag.W / 2 : rows[0].u0 - tag.I;
    else if (align === 0) org = Math.min(left, rows[0].u0 - tag.I);
  }
  const v0 = rows[0].v;
  b.m = mul([1, 0, 0, 1, org, v0], frame);
  const firstWord: number[] = [];
  rows.forEach((row, ri) => {
    const start = b.chars.length, chs: { ch: Ch; end: number }[] = [];
    for (const r of row.runs) {
      const st = style(c, r.o, r);
      if (Math.abs(r.v - row.v) > 0.02 * row.size) st.rise = r.v - row.v;
      const si = addStyle(b, st), base = r.u0 - r.o.run!.glyphs[0].x * r.k;
      const track = Math.max(0, r.o.st.tc * Math.abs(r.k));
      for (const g of r.o.run!.glyphs) {
        const x = base + g.x * r.k - org, p = chs[chs.length - 1], gw = g.w / 1000, w = gw * r.size * r.hs;
        if (p && x - p.end > 0.17 * r.size + track && !SPACE.test(p.ch.u) && !SPACE.test(g.u)) {
          const sp = st.font!.encode(' ');
          const cw = (sp?.w ?? 250) / 1000;
          chs.push({ ch: { u: ' ', code: sp?.code ?? -1, len: sp?.len ?? 0, s: si, gw: cw, ex: 0, fix: true, br: false, ox: p.end, pi: null! }, end: x });
        }
        const u = g.u === '\u00a0' || g.u === '\t' ? ' ' : g.u;
        // Trailing spaces from the source are kept, leading ones become an indent.
        if (u === ' ' && !chs.length && !tag) continue;
        chs.push({ ch: { u, code: g.code, len: g.len, s: si, gw, ex: 0, fix: true, br: false, ox: x, pi: null! }, end: x + w });
      }
    }
    chs.forEach((q, i) => {
      const nx = chs[i + 1]?.ch.ox, s = b.styles[q.ch.s];
      if (nx !== undefined) q.ch.ex = nx - q.ch.ox - q.ch.gw * s.size * s.hs;
      b.chars.push(q.ch);
    });
    if (ri && b.chars[start]) b.chars[start].dv = dvs[ri - 1];
    const sp = chs.findIndex((q) => q.ch.u === ' ');
    firstWord.push(((sp < 0 ? chs[chs.length - 1]?.end : chs[sp].ch.ox) ?? 0) - (chs[0]?.ch.ox ?? 0));
    // Decide whether this line ends the paragraph or merely wraps.
    if (ri < rows.length - 1 && b.chars.length) b.chars[b.chars.length - 1].br = true;
  });
  // Second pass: turn line ends into spaces (soft) or newlines (hard).
  const out: Ch[] = [];
  let ri = 0;
  for (const ch of b.chars) {
    out.push(ch);
    if (!ch.br) continue;
    const row = rows[ri], room = right - row.u1, need = firstWord[ri + 1] + 0.3 * size;
    let hard = tag ? tag.B[ri] ?? 0 : align === 3 ? (room > 0.5 * size ? 1 : 0) : (align === 1 ? room * 2 : room) > need ? 1 : 0;
    if (/^[•◦▪‣·●○■–]$/.test(b.chars.find((x) => x.dv !== undefined && x.ox + org === rows[ri + 1].u0 && x.dv === dvs[ri])?.u ?? '')) hard = Math.max(1, hard);
    ri++;
    const end = ch.ox + ch.gw * b.styles[ch.s].size;
    if (hard) {
      ch.br = false;
      for (let k = 0; k < hard; k++) out.push({ u: '\n', code: -1, len: 0, s: ch.s, gw: 0, ex: 0, fix: true, br: true, ox: end, pi: null!, dv: k ? 0 : undefined });
    } else if (!/[\s\-\u2010\u2014]/.test(ch.u)) {
      ch.br = false;
      const sp = b.styles[ch.s].font!.encode(' ');
      out.push({ u: ' ', code: sp?.code ?? -1, len: sp?.len ?? 0, s: ch.s, gw: (sp?.w ?? 250) / 1000, ex: 0, fix: true, br: true, ox: end, pi: null! });
    }
  }
  b.chars = out;
  // Indents per hard paragraph.
  for (let i = 0; i < out.length;) {
    let e = i;
    while (e < out.length && out[e].u !== '\n') e++;
    const a = out[i].ox;
    let k = i;
    while (k < e && !out[k].br) k++;
    const pi = align === 0 || align === 3 ? { a: Math.max(0, a), b: k + 1 < e ? Math.max(0, out[k + 1].ox) : Math.max(0, a) } : { a: 0, b: 0 };
    for (let q = i; q <= Math.min(e, out.length - 1); q++) out[q].pi = pi;
    i = e + 1;
  }
  if (!tag) {
    const allHard = rows.length === 1 || !out.some((x) => x.br && x.u !== '\n');
    b.width = allHard ? 0 : (right - org) * 1.004 + 0.05;
  }
  layout(b, Infinity);
  return b;
};

/** Underlines are drawn as thin shapes inside our own block tag; fold them back into styles. */
const adoptUnderlines = (c: Content, b: Block, tag: Tag) => {
  const rules = c.objs.filter((o) => o.tag === tag && o.type === 'path');
  if (!rules.length) return;
  b.runs.push(...rules.map((o) => o.i));
  b.runs.sort((x, y) => x - y);
  for (const l of b.lines) for (let i = l.s; i < l.e; i++) {
    const ch = b.chars[i], st = b.styles[ch.s], mid = (l.xs[i - l.s] + l.xs[i - l.s + 1]) / 2;
    const [x, y] = apply(b.m, mid, l.v + st.rise - 0.147 * st.size);
    const t = 0.1 * st.size;
    if (rules.some((o) => x > o.box[0] - t && x < o.box[2] + t && y > o.box[1] - t && y < o.box[3] + t)) ch.s = addStyle(b, { ...st, under: true });
  }
};

const cjk = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const isRtl = /[\u0590-\u08ff]/;
/** Position every character. `limit` caps blocks that grow with their text. */
export const layout = (b: Block, limit: number) => {
  const { chars, styles } = b, W = b.width || limit;
  const cw = (c: Ch) => { const s = styles[c.s]; return c.gw * s.size * s.hs + c.ex; };
  const lines: Line[] = [];
  let v = 0, i = 0;
  const auto = !b.width;
  const emit = (s: number, e: number, fixed: boolean, para: boolean) => {
    const xs: number[] = [];
    let asc = 0, desc = 0, big = 0;
    for (let k = s; k < e; k++) {
      const st = styles[chars[k].s], f = st.font;
      asc = Math.max(asc, st.size * (f?.asc ?? 0.9) + st.rise); desc = Math.min(desc, st.size * (f?.desc ?? -0.22) + st.rise);
      if (chars[k].u !== '\n') big = Math.max(big, st.size);
    }
    if (!asc) { const st = styles[chars[Math.max(0, s - 1)]?.s ?? 0]; asc = st.size * 0.8; desc = -0.2 * st.size; big = st.size; }
    if (lines.length) v -= chars[s]?.dv ?? Math.max(b.leading, big > 1.05 * styles[0].size ? big * 1.2 : 0);
    if (fixed) {
      for (let k = s; k < e; k++) xs.push(chars[k].ox);
      const l = chars[e - 1];
      xs.push(l ? l.ox + (l.u === '\n' ? 0 : cw(l) - l.ex) : 0);
    } else {
      let end = e;
      while (end > s && /[\s]/.test(chars[end - 1].u)) end--;
      let w = 0, sp = 0;
      for (let k = s; k < end; k++) { w += cw(chars[k]); if (chars[k].u === ' ') sp++; }
      const pi = chars[s]?.pi ?? { a: 0, b: 0 }, ind = para ? pi.a : pi.b;
      const last = e >= chars.length || chars[e - 1]?.u === '\n';
      const width = auto ? 0 : b.width;
      let x = b.align === 1 ? (width - w) / 2 : b.align === 2 ? width - w : ind;
      const add = b.align === 3 && !last && sp && !auto ? Math.max(0, (width - ind - w) / sp) : 0;
      for (let k = s; k < e; k++) { xs.push(x); x += cw(chars[k]) + (chars[k].u === ' ' && k < end ? add : 0); }
      xs.push(x);
    }
    lines.push({ s, e, v, xs, asc, desc });
  };
  while (i < chars.length) {
    let para = true;
    // one hard paragraph
    for (;;) {
      const s = i;
      let k = i;
      while (k < chars.length && chars[k].fix && !chars[k].br) k++;
      if (k >= chars.length ? s < k : chars[k].fix) {
        i = Math.min(k + 1, chars.length);
        emit(s, i, true, para);
      } else {
        const pi = chars[s].pi ?? { a: 0, b: 0 };
        let x = b.align === 0 || b.align === 3 ? (para ? pi.a : pi.b) : 0, brk = -1;
        for (k = s; k < chars.length; k++) {
          const c = chars[k];
          if (c.u === '\n') { k++; brk = -2; break; }
          const w = cw(c);
          if (c.u !== ' ' && x + w - Math.max(0, c.ex) > W + 0.01 && k > s) { if (brk < 0) brk = k; break; }
          x += w;
          if (c.u === ' ' || c.u === '-' || c.u === '\u2014' || c.u === '\u2013' || cjk.test(c.u)) brk = k + 1;
        }
        i = brk === -2 || k >= chars.length ? k : brk;
        emit(s, i, false, para);
      }
      para = false;
      if (i >= chars.length || chars[i - 1].u === '\n') break;
    }
  }
  if (!chars.length || chars[chars.length - 1].u === '\n') {
    // An empty last line still needs somewhere for the caret to stand.
    const n = chars.length;
    if (n) v -= b.leading;
    const st = styles[chars[n - 1]?.s ?? 0], w = b.width;
    const x = b.align === 1 ? w / 2 : b.align === 2 ? w : chars[n - 1]?.pi.a ?? 0;
    lines.push({ s: n, e: n, v, xs: [x], asc: st.size * 0.8, desc: -0.2 * st.size });
  }
  b.lines = lines;
  const pts: number[][] = [];
  for (const l of lines) {
    const a = l.xs[0], z = l.xs[l.xs.length - 1];
    pts.push(apply(b.m, a, l.v + l.desc), apply(b.m, z, l.v + l.desc), apply(b.m, a, l.v + l.asc), apply(b.m, z, l.v + l.asc));
  }
  b.box = bboxOf(pts);
};

/** Release the paragraph around [from, to] from its original line breaks. */
export const loosen = (b: Block, from: number, to = from) => {
  const c = b.chars;
  let s = Math.min(from, c.length - 1);
  if (s < 0) return;
  let ln = 0;
  while (s > 0 && c[s - 1].u !== '\n') { if (c[s - 1].br && ++ln > 1) break; s--; }
  let e = Math.min(to, c.length);
  while (e < c.length && c[e].u !== '\n') e++;
  if (e < c.length) e++;
  // Keep the wrapped lines' spacing, but not their individual positions.
  for (let i = s; i < e; i++) {
    const q = c[i];
    if (!q.fix) continue;
    q.fix = false; q.br = false;
    const st = b.styles[q.s];
    if (q.u === ' ' || Math.abs(q.ex) > 0.3 * st.size) q.ex = 0;
    if (i > s && c[i - 1].u !== '\n') q.dv = undefined;
  }
};

export const loosenAll = (b: Block) => {
  b.chars.forEach((q, i) => {
    if (!q.fix) return;
    q.fix = false; q.br = false;
    if (q.u === ' ' || Math.abs(q.ex) > 0.3 * b.styles[q.s].size) q.ex = 0;
    if (i && b.chars[i - 1].u !== '\n') q.dv = undefined;
  });
};

export type Faces = (key: string) => TTF | undefined;
export const fallbackFace = (s: Style) => s.face || faceKey(s.font ? familyFor(s.font) : 'arimo', s.font?.bold ?? false, s.font?.italic ?? false);
/** Pick a glyph for a character, switching to a bundled font if necessary. */
export const makeChar = (b: Block, u: string, si: number, faces: Faces, pi: Indent): Ch & { sub?: boolean } => {
  const at = (s: number, code: number, len: number, gw: number) => ({ u, code, len, s, gw, ex: 0, fix: false, br: false, ox: 0, pi });
  if (u === '\n') return at(si, -1, 0, 0);
  if (b.styles[si].base >= 0) si = b.styles[si].base;
  const st = b.styles[si];
  if (st.font) { const g = st.font.encode(u); if (g) return at(si, g.code, g.len, g.w / 1000); if (u === ' ') return at(si, -1, 0, 0.25); }
  const want = fallbackFace(st), cp = u.codePointAt(0)!;
  const suffix = want.includes('-') ? want.slice(want.indexOf('-')) : '-regular';
  for (const key of [want, 'arimo' + suffix, 'opensans' + suffix, 'tinos' + suffix]) {
    const t = faces(key), g = t?.gid(cp);
    if (!t || !g) continue;
    const s = key === st.face ? si : addStyle(b, { ...st, font: null, res: '', face: key, base: si });
    return { ...at(s, g, 2, t.adv(g) / 1000), sub: key !== st.face };
  }
  const t = faces(want);
  const q = t?.gid(63) ?? 0;
  return { ...at(st.face ? si : addStyle(b, { ...st, font: null, res: '', face: want, base: si }), q, 2, (t?.adv(q) ?? 500) / 1000), sub: true };
};

/** Write a block. `name` maps a bundled face to its resource name on the page. */
export const writeBlock = (b: Block, name: (face: string, gids: number[]) => string): string => {
  const shown = b.lines.filter((l) => l.e > l.s);
  if (!b.chars.some((c) => c.u.trim())) return '';
  const breaks: number[] = [];
  let first = true, I = 0;
  for (const l of shown) {
    const blank = b.chars.slice(l.s, l.e).every((c) => c.u === '\n');
    if (blank) { if (breaks.length) breaks[breaks.length - 1]++; continue; }
    if (first) { I = l.xs[0]; first = false; }
    breaks.push(b.chars[l.e - 1].u === '\n' ? 1 : 0);
  }
  let s = `/PEdB <</W ${num(b.width)}/L ${num(b.leading)}/A ${b.align}/I ${num(I)}/B[${breaks.join(' ')}]>> BDC\nq\nBT\n`;
  let state = '', font = '', tr = 0;
  let rules = '';
  for (const l of b.lines) {
    for (let i = l.s; i < l.e;) {
      const si = b.chars[i].s, st = b.styles[si];
      let j = i;
      while (j < l.e && b.chars[j].s === si) j++;
      const cs = b.chars.slice(i, j), x0 = l.xs[i - l.s];
      if (cs.every((c) => c.code < 0)) { i = j; continue; }
      if (st.state !== state) { s += st.state; state = st.state; }
      if (st.tr !== tr) { s += `${st.tr} Tr\n`; tr = st.tr; }
      const res = st.face ? name(st.face, cs.map((c) => c.code)) : st.res, f = `/${res} ${num(st.size)} Tf\n`;
      if (f !== font) { s += f; font = f; }
      s += mul([st.hs, 0, st.skew, 1, x0, l.v + st.rise], b.m).map(num).join(' ') + ' Tm\n[';
      let pen = x0, buf: number[] = [];
      cs.forEach((c, k) => {
        if (c.code < 0) return;
        const want = l.xs[i + k - l.s], d = ((pen - want) * 1000) / (st.size * st.hs);
        if (Math.abs(d) > 0.5) {
          if (buf.length) s += hexStr(buf);
          buf = [];
          s += num(Math.round(d * 100) / 100);
          pen = want;
        }
        for (let q = c.len - 1; q >= 0; q--) buf.push((c.code >> (8 * q)) & 255);
        pen += c.gw * st.size * st.hs;
      });
      if (buf.length) s += hexStr(buf);
      s += ']TJ\n';
      if (st.under) {
        const x1 = l.xs[j - l.s], y = l.v + st.rise - 0.12 * st.size, p = [[x0, y], [x1, y], [x1, y - 0.055 * st.size], [x0, y - 0.055 * st.size]].map(([a, c]) => apply(b.m, a, c).map(num).join(' '));
        rules += `q\n${st.state}${p[0]} m ${p[1]} l ${p[2]} l ${p[3]} l f\nQ\n`;
      }
      i = j;
    }
  }
  return s + 'ET\nQ\n' + rules + 'EMC\n';
};
export { isRtl };
export const plain = (b: Block) => b.chars.map((c) => c.u).join('');
