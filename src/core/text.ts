// Turns loose text runs into paragraphs, lays edited paragraphs out again and
// writes them back as compact text objects.
import { hexStr, num } from './cos';
import { artAt, layersAt, replay, segPts, type Content, type PObj, type RGB, type Tag } from './content';
import { faceKey, familyFor, type PdfFont, type TTF } from './fonts';
import { apply, bboxOf, graphemes, inv, mul, type Box, type Mat } from './geom';

export type Style = {
  res: string; font: PdfFont | null; face: string; size: number; hs: number; skew: number; rise: number;
  /** Letter spacing: extra room after every character. */
  ls: number;
  state: string; rgb: RGB; tr: number; base: number; under: boolean;
};
type Indent = { a: number; b: number };
export type Ch = {
  /** `ex` is the room after it on top of what its width and letter spacing give, on a line that isn't stretched. */
  u: string; code: number; len: number; s: number; gw: number; ex: number;
  /** Its place among the characters as they were read, for as long as it looks the same, and its position back then. */
  n?: number; ox: number;
  /** The distance to the line above that a line starting here had, and whether that was the start of a paragraph. */
  dv?: number; first?: boolean;
  pi: Indent;
  /** Whether a line ended here. */
  br?: boolean;
  /** The room that was left at the end of a line that wrapped, if the next word had been on it. Below 0 if that didn't fit. */
  over?: number;
  /** Where the line after a wrap started. */
  at?: number;
};
export type Line = { s: number; e: number; v: number; xs: number[]; asc: number; desc: number };
export type Align = 0 | 1 | 2 | 3; // left, center, right, justify
export type Block = {
  runs: number[]; m: Mat; chars: Ch[]; styles: Style[]; width: number; align: Align; leading: number;
  lines: Line[]; box: Box; hidden: boolean; oc: string;
  /** The usual room between words on top of a space, in parts of the text's size. */
  gap?: number;
  /** The first and last characters of its lines as they were read. */
  rows?: Map<number, number>;
  /** The text goes on elsewhere, so its last line is stretched as well. */
  full?: boolean;
  /** Distances to the line above within a paragraph and at the start of one, where they aren't `leading`. */
  leads?: (number | undefined)[];
};

type Run = { o: PObj; ang: number; u0: number; u1: number; v: number; size: number; hs: number; skew: number; k: number };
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
  return { ang, flip, run: { o, ang, u0: U + glyphs[0].x * k, u1: U + adv * k, v: V, size, hs: (Math.abs(fs * tz) * h) / size, skew: ((a * c + b * d) / Math.abs(det)) * Math.sign(fs), k } };
};

export const buildBlocks = (c: Content, singleLines: boolean): Block[] => {
  const groups = new Map<string, { flip: number; runs: Run[]; tag: Tag | null }>();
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
    const key = `${Math.round(m.ang * 200)}:${m.flip}:${layersAt(o.mk).join()}:${artAt(o.mk)}:${o.st.tr === 3}:${o.tag ? tagIds.get(o.tag) : ''}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { flip: m.flip, runs: [], tag: o.tag }));
    g.runs.push(m.run);
  }
  for (const g of groups.values()) {
    const tag = g.tag?.raw ? null : g.tag;
    let rows = toRows(g.runs, !!tag);
    // Lines holding only spaces are layout filler, not text.
    if (!tag) rows = rows.filter((r) => r.runs.some((x) => x.o.run!.glyphs.some((q) => !SPACE.test(q.u))));
    // Text at nearly the same angle is grouped, but each block sits at exactly the angle of its first line.
    const block = (rs: Row[]) => {
      const { ang } = rs[0].runs[0], co = Math.cos(ang), si = Math.sin(ang);
      return makeBlock(c, rs.map((r) => turned(r, r.runs[0].ang - ang, g.flip)), [co, si, -si * g.flip, co * g.flip, 0, 0], tag);
    };
    if (tag) {
      const b = block(rows);
      adoptUnderlines(c, b, tag);
      out.push(b);
      continue;
    }
    for (const rs of singleLines ? rows.map((r) => [r]) : g.tag ? (rows.length ? [rows] : []) : toParagraphs(rows)) out.push(block(rs));
  }
  return out.sort((a, b) => a.runs[0] - b.runs[0]);
};

/** A row measured along a line that is at an angle of `d` to the one it's needed for. */
const turned = (r: Row, d: number, flip: number): Row => {
  if (Math.abs(d) < 1e-7) return r;
  const co = Math.cos(d), si = Math.sin(d) * flip, du = r.u0 * co - r.v * si - r.u0, dv = r.u0 * si + r.v * co - r.v;
  const to = <T extends { u0: number; u1: number; v: number }>(x: T): T => ({ ...x, u0: x.u0 + du, u1: x.u1 + du, v: x.v + dv });
  return { ...to(r), runs: r.runs.map(to) };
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
      const some = (f: (r: Run, x: Run) => boolean) => h.runs.some((r) => s.runs.some((x) => f(r, x)));
      if (!some((r, x) => Math.abs(x.u0 - r.u1) < 0.25 * h.size || Math.abs(r.u0 - x.u1) < 0.25 * h.size)) continue;
      // A line can have several, so each of them has to fit between its words.
      if (some((r, x) => x.u0 < r.u1 - 0.1 * h.size && x.u1 > r.u0 + 0.1 * h.size)) continue;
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

const mainRun = (r: Row) => r.runs.reduce((a, b) => (b.u1 - b.u0 > a.u1 - a.u0 ? b : a));
const shown = (r: Row) => r.runs.filter((x) => x.o.run!.glyphs.some((g) => !SPACE.test(g.u)));
/** Whether two pieces of text look clearly different: by their weight, or by size and color together. Sizes alone vary in scanned text. */
const unlike = (a: Run, b: Run) => a.o.run!.font.bold !== b.o.run!.font.bold || (Math.abs(a.size - b.size) > 0.02 * a.size && String(a.o.st.fill) !== String(b.o.st.fill));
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
      const f = mainRun(p), g = mainRun(r);
      // A line that wrapped may continue in another look, but hardly right at its end. There it's a heading or a label.
      if (unlike(f, g) && unlike(shown(p).at(-1)!, shown(r)[0])) return false;
      return f.o.st.font === g.o.st.font || f.o.run!.font.bold === g.o.run!.font.bold || p.u1 > b.u1 - 2 * sz;
    });
    if (hit) {
      if (!hit.lead) hit.lead = hit.rows[hit.rows.length - 1].v - r.v;
      hit.rows.push(r); hit.u0 = Math.min(hit.u0, r.u0); hit.u1 = Math.max(hit.u1, r.u1);
    } else { const b = { rows: [r], lead: 0, u0: r.u0, u1: r.u1 }; open.push(b); done.push(b.rows); }
  }
  return done;
};

const style = (c: Content, o: PObj, r: Run): Style => {
  const { st } = o, { ctm: m } = st, k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), lined = st.tr % 4 === 1 || st.tr % 4 === 2;
  return {
    res: st.font, font: o.run!.font, face: '', size: r.size, hs: Math.abs(r.hs - 1) < 0.002 ? 1 : r.hs, skew: Math.abs(r.skew) < 0.002 ? 0 : r.skew, rise: 0, ls: st.tc * Math.abs(r.k),
    // The text is written back at the page's own scale, so the width of its outline has to be too.
    state: replay(c, o.snap, false, false) + (lined && Math.abs(k - 1) > 1e-3 ? `${num(st.lw * k)} w\n` : ''), rgb: (st.tr === 1 ? st.stroke : st.fill) ?? [0, 0, 0], tr: st.tr, base: -1, under: false,
  };
};
const sameStyle = (a: Style, b: Style) =>
  a.res === b.res && a.face === b.face && Math.abs(a.size - b.size) < 0.01 && a.hs === b.hs && a.skew === b.skew && Math.abs(a.rise - b.rise) < 0.05 && Math.abs(a.ls - b.ls) < 0.005 * a.size && a.state === b.state && a.tr === b.tr && a.under === b.under;
export const addStyle = (b: Block, s: Style): number => {
  const i = b.styles.findIndex((x) => sameStyle(x, s) && x.base === s.base);
  return i >= 0 ? i : b.styles.push(s) - 1;
};

/** Where a row's last word ends. */
const wordEnd = (r: Row): number => {
  for (let i = r.runs.length - 1; i >= 0; i--) {
    const { o, u0, size, hs, k } = r.runs[i], gs = o.run!.glyphs;
    for (let j = gs.length - 1; j >= 0; j--) if (!SPACE.test(gs[j].u)) return u0 + (gs[j].x - gs[0].x) * k + (gs[j].w / 1000) * size * hs;
  }
  return r.u0;
};

/** The room between a row's words, in parts of its size. Lines stretched to the same width differ in it. */
const wordGaps = (r: Row): number[] => {
  const out: number[] = [];
  let end = r.u0, sp = false;
  for (const { o, u0, size, hs, k } of r.runs) for (const g of o.run!.glyphs) {
    if (SPACE.test(g.u)) { sp = true; continue; }
    const x = u0 + (g.x - o.run!.glyphs[0].x) * k;
    if (sp || x - end > 0.17 * size) out.push((x - end) / size);
    end = x + (g.w / 1000) * size * hs; sp = false;
  }
  return out;
};

/**
 * Reduce the room after each character to what stays when its line breaks elsewhere: tabs, the
 * gap after a bullet and the text's own word spacing do. Stretching lines to make them equally
 * wide doesn't. Tells whether the last line was stretched.
 */
const relax = (b: Block): boolean => {
  const { chars, styles } = b, even = b.align === 3, em = (q: Ch) => q.ex / styles[q.s].size, lines: Ch[][] = [], ends: Ch[] = [];
  for (let i = 0; i < chars.length;) {
    const l: Ch[] = [];
    let e = i, z = i;
    while (e < chars.length - 1 && !chars[e].br) e++;
    for (let k = i; k <= e; k++) if (chars[k].u !== ' ') z = k;
    for (let k = i; k < e; k++) {
      const q = chars[k], sp = chars[k + 1];
      // It makes no difference whether there's room before or after a space.
      if (q.u !== ' ' && sp.u === ' ') { sp.ex += q.ex; q.ex = 0; }
      if (k < z && q.u === ' ') l.push(q); else if (even && em(q) > 0.3) q.ex = 0;
    }
    ends.push(...chars.slice(z + 1, e + 1));
    lines.push(l);
    i = e + 1;
  }
  // The least room between two words of a line is what it was stretched by. A single gap says nothing, unless all lines are stretched.
  const least = lines.map((l) => { const g = even ? l : l.filter((q) => em(q) <= 0.3); return g.length > (even ? 0 : 1) ? Math.min(...g.map(em)) : null; });
  const gap = least.reduce((a: number | null, v) => (v !== null && (a === null || Math.abs(v) < Math.abs(a)) ? v : a), null) ?? 0;
  lines.forEach((l, i) => {
    const v = least[i] ?? gap, by = v < gap || (!even && v - gap < 0.05) ? 0 : v - gap;
    for (const q of l) q.ex = (even && em(q) - v < 0.25 ? v - by : em(q) - by) * styles[q.s].size;
  });
  for (const q of ends) q.ex = gap * styles[q.s].size;
  b.gap = gap;
  return even && (least[least.length - 1] ?? gap) - gap > 0.02;
};

/** For the end of each row but the last, whether the text breaks there on purpose (1) or merely wraps (0). */
const lineBreaks = (b: Block, rows: Row[], firstWord: number[], left: number, right: number, size: number): number[] => {
  const text = rows.map(() => ''), { align } = b;
  let k = 0;
  for (const q of b.chars) { text[k] += q.u; if (q.br) k++; }
  // In a narrow paragraph, long words can fill lines of their own. In a column, all lines are like that.
  const column = text.every(cell);
  const out = rows.slice(1).map((_, i) => {
    const row = rows[i], room = align === 1 ? 2 * (right - row.u1) : align === 2 ? row.u0 - left : right - row.u1;
    if (/^[•◦▪‣·●○■–]/.test(text[i + 1])) return 1;
    // Cells of a table column: single words or plain numbers under each other. Some scripts don't put spaces between words at all.
    if (align !== 3 && !midway.test(text[i]) && (column || !/\p{L}/u.test(text[i] + text[i + 1])) && cell(text[i]) && cell(text[i + 1])) return 1;
    return (align === 3 ? room > 0.5 * size : room > firstWord[i + 1] + 0.3 * size) ? 1 : 0;
  });
  // In a list, the longest line has no room to spare, but that alone doesn't mean it wrapped. Lines ending in a full stop are sentences, not a list.
  const soft = out.indexOf(0);
  if (align !== 3 && out.length > 1 && soft >= 0 && soft === out.lastIndexOf(0) && !midway.test(text[soft]) && !text.some((t) => /[.!?]\s*$/.test(t)) && /^[\p{Lu}\p{N}$€£(]/u.test(text[soft + 1])) out[soft] = 1;
  return out;
};
/** Ends in the middle of something: a word split by a dash, or a comma. A dash of its own is an empty cell. */
const midway = /(\S[-\u2010\u2013\u2014]|[,;])\s*$/;
const cell = (t: string) => { t = t.trim(); return t.length < 32 && !noSpaces.test(t) && (!t.includes(' ') || !/\p{L}/u.test(t)); };
const noSpaces = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

const makeBlock = (c: Content, rows: Row[], frame: Mat, tag: Tag | null): Block => {
  // Spaces left at the end of a wrapped line take no part in its alignment.
  rows = rows.map((r) => ({ ...r, u1: wordEnd(r) }));
  const o0 = rows[0].runs[0].o;
  const left = Math.min(...rows.map((r) => r.u0)), right = Math.max(...rows.map((r) => r.u1)), size = med(rows.map((r) => r.size));
  const dvs = rows.slice(1).map((r, i) => rows[i].v - r.v);
  const near = (f: (r: Row) => number, t: number, rs = rows) => rs.every((r) => Math.abs(f(r) - t) < t0);
  const t0 = 0.12 * size;
  let align: Align = 0;
  if (tag) align = tag.A as Align;
  else if (rows.length > 1) {
    const lefts = (rs: Row[]) => near((r) => r.u0, Math.min(...rs.map((r) => r.u0)), rs), ends = (rs: Row[]) => near((r) => r.u1, right, rs);
    // Ordinary text shares a left edge, apart from a first line that may be set in or out. Two lines can't show that,
    // so there it takes a large step to be something else, or ending at the same point without being stretched to it.
    const [p, q] = rows, gaps = wordGaps(p), more = med(gaps) - med(wordGaps(q)), even = Math.abs(p.u1 - q.u1) < 0.03 * size && !(Math.abs(more) > 0.005);
    const body = rows.length > 2 || lefts(rows) ? lefts(rows.slice(1)) : Math.abs(p.u0 - q.u0) < 4 * size && !even;
    if (!lefts(rows) && near((r) => (r.u0 + r.u1) / 2, (left + right) / 2)) align = 1;
    else if (!body) align = ends(rows) ? 2 : 0;
    // A single full line shows that it was stretched by having more room between its words than the last one.
    else if (rows.length > 2 ? ends(rows.slice(0, -1)) : gaps.length > 2 && p.u1 > q.u1 && more > 0.02) align = 3;
  }
  const b: Block = { runs: rows.flatMap((r) => r.runs.map((x) => x.o.i)).sort((x, y) => x - y), m: frame, chars: [], styles: [], width: 0, align, leading: tag?.L || (dvs.length ? med(dvs) : size * 1.2), lines: [], box: [0, 0, 0, 0], hidden: o0.st.tr === 3, oc: o0.oc };
  let org = left;
  if (tag?.W) {
    b.width = tag.W;
    org = align === 2 ? right - tag.W : align === 1 ? (rows[0].u0 + rows[0].u1) / 2 - tag.W / 2 : rows[0].u0 - tag.I;
  } else if (tag && (align === 0 || align === 3)) org = Math.min(left, rows[0].u0 - tag.I);
  const v0 = rows[0].v;
  b.m = mul([1, 0, 0, 1, org, v0], frame);
  const firstWord: number[] = [];
  rows.forEach((row, ri) => {
    const start = b.chars.length, chs: { ch: Ch; end: number }[] = [];
    for (const r of row.runs) {
      const st = style(c, r.o, r);
      if (Math.abs(r.v - row.v) > 0.02 * row.size) st.rise = r.v - row.v;
      const si = addStyle(b, st), base = r.u0 - r.o.run!.glyphs[0].x * r.k;
      for (const g of r.o.run!.glyphs) {
        const x = base + g.x * r.k - org, p = chs[chs.length - 1], gw = g.w / 1000, w = gw * r.size * r.hs;
        if (p && x - p.end > 0.17 * r.size && !SPACE.test(p.ch.u) && !SPACE.test(g.u)) {
          const sp = st.font!.encode(' ');
          const cw = (sp?.w ?? 250) / 1000;
          chs.push({ ch: { u: ' ', code: sp?.code ?? -1, len: sp?.len ?? 0, s: si, gw: cw, ex: 0, ox: p.end, pi: null! }, end: x });
        }
        const u = g.u === '\u00a0' || g.u === '\t' ? ' ' : g.u;
        // Trailing spaces from the source are kept, leading ones become an indent.
        if (u === ' ' && !chs.length && !tag) continue;
        chs.push({ ch: { u, code: g.code, len: g.len, s: si, gw, ex: 0, ox: x, pi: null! }, end: x + w + st.ls });
      }
    }
    chs.forEach((q, i) => {
      const nx = chs[i + 1]?.ch.ox, s = b.styles[q.ch.s];
      if (nx !== undefined) q.ch.ex = nx - q.ch.ox - q.ch.gw * s.size * s.hs - s.ls;
      b.chars.push(q.ch);
    });
    if (ri && b.chars[start]) b.chars[start].dv = dvs[ri - 1];
    // Chinese and Japanese have no spaces. There it's what can't be parted from the first character.
    const all = chs.map((q) => q.ch), sp = all.findIndex((q, i) => q.u === ' ' || (cjk.test(q.u) && !hangul.test(q.u) && canEnd(all, i)));
    firstWord.push(((sp < 0 ? chs[chs.length - 1]?.end : all[sp].u === ' ' ? all[sp].ox : chs[sp].end) ?? 0) - (chs[0]?.ch.ox ?? 0));
    // Decide whether this line ends the paragraph or merely wraps.
    if (ri < rows.length - 1 && b.chars.length) b.chars[b.chars.length - 1].br = true;
  });
  b.full = relax(b) && right - rows[rows.length - 1].u1 < t0;
  // Second pass: turn line ends into spaces (soft) or newlines (hard).
  const breaks = tag ? tag.B : lineBreaks(b, rows, firstWord, left, right, size);
  const out: Ch[] = [], leads: number[][] = [[], []];
  let ri = 0, start = 0;
  b.chars.forEach((ch, i) => {
    out.push(ch);
    if (!ch.br) return;
    const next = b.chars[i + 1], hard = breaks[ri] ?? 0;
    const end = ch.ox + ch.gw * b.styles[ch.s].size, dv = dvs[ri++] / Math.max(1, hard);
    leads[hard > 0 ? 1 : 0].push(dv);
    if (hard > 0) {
      ch.br = false;
      // Blank lines share the distance to the next line of text evenly.
      for (let k = 0; k < hard; k++) out.push({ u: '\n', code: -1, len: 0, s: ch.s, gw: 0, ex: 0, br: true, ox: end, pi: null!, dv: k ? dv : undefined, first: true });
      if (next) { next.dv = dv; next.first = true; }
      return;
    }
    if (next) next.at = next.ox;
    if (!hard && !SPACE.test(ch.u) && !(dash.test(ch.u) && !SPACE.test(b.chars[i - 1]?.u ?? '')) && !(cjk.test(ch.u) && cjk.test(next?.u ?? ''))) {
      // The line broke between words. A dash stuck to a word breaks without a space, and so does Chinese or Japanese.
      ch.br = false;
      const sp = b.styles[ch.s].font!.encode(' ');
      out.push({ u: ' ', code: sp?.code ?? -1, len: sp?.len ?? 0, s: ch.s, gw: (sp?.w ?? 250) / 1000, ex: b.gap! * b.styles[ch.s].size, br: true, ox: end, pi: null! });
    }
  });
  b.chars = out;
  // A paragraph's end that wasn't recognized shouldn't count, but positions are often rounded.
  b.leads = leads.map((l) => { const m = med(l), near = l.filter((x) => Math.abs(x - m) < 0.06 * m); return near.length ? near.reduce((x, y) => x + y) / near.length : undefined; });
  b.rows = new Map();
  out.forEach((ch, i) => { ch.n = i; if (!i || out[i - 1].br) start = i; if (ch.br || i === out.length - 1) b.rows!.set(start, i); });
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
  if (!tag?.W) {
    // Lines that wrapped need a box to wrap in, with a little slack to keep rounding from wrapping the longest one. Others can grow.
    const w = right - left;
    if (!tag && out.some((x) => x.br && x.u !== '\n')) b.width = w + 0.05;
    // Centered lines are placed from the middle of the box and right-aligned ones from its end, or from that point itself when there is no box.
    const d = align === 1 ? (w - b.width) / 2 : align === 2 ? w - b.width : 0;
    b.m = mul([1, 0, 0, 1, d, 0], b.m);
    for (const x of out) x.ox -= d;
  }
  layout(b, Infinity);
  return b;
};

/** Underlines are drawn as thin shapes inside our own block tag; fold them back into styles. */
const adoptUnderlines = (c: Content, b: Block, tag: Tag) => {
  const lines = c.objs.filter((o) => o.tag === tag && o.type === 'path'), I = inv(b.m);
  if (!lines.length) return;
  b.runs.push(...lines.map((o) => o.i));
  b.runs.sort((x, y) => x - y);
  // Measured along the text, which may be at an angle.
  const rules = lines.map((o) => bboxOf(segPts(o.segs!).map(([x, y]) => apply(I, x, y))));
  for (const l of b.lines) for (let i = l.s; i < l.e; i++) {
    const ch = b.chars[i], st = b.styles[ch.s], mid = (l.xs[i - l.s] + l.xs[i - l.s + 1]) / 2;
    const y = l.v + st.rise - 0.147 * st.size, t = 0.1 * st.size;
    if (rules.some((r) => mid > r[0] - t && mid < r[2] + t && y > r[1] - t && y < r[3] + t)) ch.s = addStyle(b, { ...st, under: true });
  }
};

const cjk = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/, hangul = /[\uac00-\ud7af]/, dash = /^[-\u2010\u2013\u2014]$/;
/** What can't start a line, and what can't end one. */
const closing = /^[!%),.:;?\]}’”…、。々〉》」』】〕〗ー・！％），．：；？］｝]/, opening = /[([{‘“〈《「『【〔〖（［｛]$/;
/** Whether a line can end after character `k`: at a space, after a dash inside a word, and around Chinese, Japanese and Korean characters. */
const canEnd = (c: Ch[], k: number): boolean => {
  const { u } = c[k], next = c[k + 1]?.u ?? ' ';
  if (u === ' ') return true;
  if (closing.test(next) || (dash.test(u) && dash.test(next))) return false;
  return dash.test(u) ? k > 0 && !SPACE.test(c[k - 1].u) && !opening.test(c[k - 1].u) && !(u === '-' && /^\d/.test(next)) : cjk.test(u) && !opening.test(u);
};
const isRtl = /[\u0590-\u08ff]/;
/** Position every character. Only lines that changed are laid out, the others stay as they were read. `limit` caps blocks that grow with their text. */
export const layout = (b: Block, limit: number) => {
  const { chars, styles } = b, W = b.width || limit;
  const own = (c: Ch) => { const s = styles[c.s]; return c.gw * s.size * s.hs; }, cw = (c: Ch) => (c.u === '\n' ? 0 : own(c) + styles[c.s].ls + c.ex);
  const indent = (s: number, para: boolean) => { const c = chars[s]; return !c || b.align === 1 || b.align === 2 ? 0 : para ? c.pi.a : c.at ?? c.pi.b; };
  /** The room left on a line that has come to `x` once the next word, starting at `e`, is on it too. */
  const spare = (e: number, x: number) => {
    if (SPACE.test(chars[e].u)) return Infinity;
    let w = 0, most = 0;
    for (let k = e; k < chars.length && !SPACE.test(chars[k].u); k++) {
      most = Math.max(most, w + Math.min(cw(chars[k]), own(chars[k])));
      w += cw(chars[k]);
      if (canEnd(chars, k) || !canEnd(chars, e - 1)) break;
    }
    return W - x - most;
  };
  /** Whether a line that used to end before `e` goes on there: only if there's more room than there was. */
  const goesOn = (e: number, x: number) => spare(e, x) > Math.max(-0.01, (chars[e - 1].over ?? -1) + 0.01);
  /** The end of the line that starts at `s`, if it's exactly as it was read. */
  const asRead = (s: number): number => {
    const a = chars[s]?.n ?? -1, z = b.rows?.get(a) ?? -1, e = s + z - a;
    if (z < 0 || !chars[e]) return -1;
    for (let k = s; k <= e; k++) if (chars[k].n !== a + k - s) return -1;
    // What follows it has to do so in the same way.
    return chars[e].u === '\n' || b.rows!.has(z + 1) === (e + 1 < chars.length) ? e : -1;
  };
  const lines: Line[] = [];
  let v = 0, i = 0;
  const auto = !b.width;
  const emit = (s: number, e: number, kept: boolean, para: boolean) => {
    const xs: number[] = [];
    let asc = 0, desc = 0, big = 0;
    for (let k = s; k < e; k++) {
      const st = styles[chars[k].s], f = st.font;
      asc = Math.max(asc, st.size * (f?.asc ?? 0.9) + st.rise); desc = Math.min(desc, st.size * (f?.desc ?? -0.22) + st.rise);
      if (chars[k].u !== '\n') big = Math.max(big, st.size);
    }
    if (!asc) { const st = styles[chars[Math.max(0, s - 1)]?.s ?? 0]; asc = st.size * 0.8; desc = -0.2 * st.size; big = st.size; }
    const q = chars[s];
    if (lines.length) v -= q?.dv && !!q.first === para ? q.dv : Math.max(b.leads?.[para ? 1 : 0] ?? b.leading, big > 1.05 * styles[0].size ? big * 1.2 : 0);
    if (kept) {
      for (let k = s; k < e; k++) xs.push(chars[k].ox);
      const l = chars[e - 1];
      xs.push(l ? l.ox + (l.u === '\n' ? 0 : own(l)) : 0);
    } else {
      let z = e;
      while (z > s && SPACE.test(chars[z - 1].u)) z--;
      let w = 0, sp = 0;
      for (let k = s; k < z; k++) { w += k < z - 1 ? cw(chars[k]) : own(chars[k]); if (chars[k].u === ' ') sp++; }
      const ind = indent(s, para);
      const end = e >= chars.length, last = (end && !b.full) || chars[e - 1]?.u === '\n';
      const width = auto ? 0 : b.width;
      let x = b.align === 1 ? (width - w) / 2 : b.align === 2 ? width - w : ind;
      let add = b.align === 3 && !last && sp && !auto ? Math.max(0, (width - ind - w) / sp) : 0;
      // Nothing comes up from where the text goes on, so that line may get short.
      if (end && add > 0.5 * styles[chars[s].s].size) add = 0;
      for (let k = s; k < e; k++) { xs.push(x); x += (k < e - 1 ? cw : own)(chars[k]) + (chars[k].u === ' ' && k < z ? add : 0); }
      xs.push(x);
    }
    lines.push({ s, e, v, xs, asc, desc });
  };
  while (i < chars.length) {
    let para = true;
    // one hard paragraph
    for (;;) {
      const s = i, e = asRead(s);
      let x = indent(s, para), kept = e >= 0;
      if (kept && e + 1 < chars.length && chars[e].u !== '\n') {
        // It wrapped here. Where the next line has changed, its first word may fit on this one now.
        let to = x;
        for (let k = s; k <= e; k++) to += cw(chars[k]);
        if (asRead(e + 1) < 0) kept = !goesOn(e + 1, to);
        else if (W < Infinity) chars[e].over ??= spare(e + 1, to);
      }
      if (kept) {
        i = e + 1;
        emit(s, i, true, para);
      } else {
        let brk = -1, k = s;
        for (; k < chars.length; k++) {
          const c = chars[k];
          // Lines end where they did unless something has to move, so that those after them can stay as they were.
          if (k > s && chars[k - 1].over !== undefined && !goesOn(k, x)) { brk = k; break; }
          if (c.u === '\n') { k++; brk = -2; break; }
          const w = cw(c);
          if (c.u !== ' ' && x + Math.min(w, own(c)) > W * 1.002 + 0.01 && k > s) { if (brk < 0) brk = k; break; }
          x += w;
          if (canEnd(chars, k)) brk = k + 1;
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
    if (n) v -= b.leads?.[1] ?? b.leading;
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

/** Lay all lines out anew. For a new width, where they ended doesn't count any more. */
export const loosen = (b: Block, rewrap = false) => {
  for (const q of b.chars) { q.n = q.at = undefined; if (rewrap) q.over = undefined; }
};

export type Faces = (key: string) => TTF | undefined;
export const fallbackFace = (s: Style) => s.face || faceKey(s.font ? familyFor(s.font) : 'arimo', s.font?.bold ?? false, s.font?.italic ?? false);
/** Bundled faces for letters that `want` doesn't have. A loaded font only says in its name whether it is bold or italic. */
export const standIns = (want: string) => ['arimo', 'opensans', 'tinos'].map((f) => faceKey(f, /bold/i.test(want), /ital|obliq/i.test(want)));
/** Pick a glyph for a character, switching to a bundled font if necessary. */
export const makeChar = (b: Block, u: string, si: number, faces: Faces, pi: Indent): Ch & { sub?: boolean; /** No font here has it. */ none?: boolean } => {
  const at = (s: number, code: number, len: number, gw: number) => ({ u, code, len, s, gw, ex: u === ' ' ? (b.gap ?? 0) * b.styles[s].size : 0, ox: 0, pi });
  if (u === '\n') return at(si, -1, 0, 0);
  if (b.styles[si].base >= 0) si = b.styles[si].base;
  const st = b.styles[si];
  if (st.font) { const g = st.font.encode(u); if (g) return at(si, g.code, g.len, g.w / 1000); if (u === ' ') return at(si, -1, 0, 0.25); }
  const want = fallbackFace(st), cp = u.codePointAt(0)!;
  for (const key of [want, ...standIns(want)]) {
    const t = faces(key), g = t?.gid(cp);
    if (!t || !g) continue;
    const s = key === st.face ? si : addStyle(b, { ...st, font: null, res: '', face: key, base: si });
    return { ...at(s, g, 2, t.adv(g) / 1000), sub: key !== st.face };
  }
  const got = [want, ...standIns(want)].find((k) => faces(k)) ?? want, t = faces(got);
  const q = t?.gid(63) ?? 0;
  return { ...at(got === st.face ? si : addStyle(b, { ...st, font: null, res: '', face: got, base: si }), q, 2, (t?.adv(q) ?? 500) / 1000), sub: true, none: true };
};

/**
 * The tag that lets a block be read back the way it was laid out. `kx` and `ky` are how far it
 * has been stretched along and across its lines. `B` says what follows each line: a number of
 * line breaks, 0 for a wrap between words or -1 for a wrap with nothing to put back.
 */
/** Letters that were set as question marks for lack of a font that has them, since somebody last looked. */
export const lost = new Set<string>();
/** A new piece of text, laid out and ready to write. Without a width it is one line that starts, is centered or ends at `m`. */
export const setText = (text: string, o: { face?: string; size: number; rgb?: RGB; faces?: Faces; m: Mat; width?: number; align?: Align; leading?: number; under?: boolean }): Block => {
  const rgb = o.rgb ?? [0, 0, 0], b: Block = { runs: [], m: o.m, chars: [], styles: [{ res: '', font: null, face: o.face ?? 'arimo-regular', size: o.size, hs: 1, skew: 0, rise: 0, ls: 0, state: `${rgb.map((v) => +v.toFixed(4)).join(' ')} rg\n`, rgb, tr: 0, base: -1, under: o.under ?? false }], width: o.width ?? 0, align: o.align ?? 0, leading: o.leading ?? o.size * 1.2, lines: [], box: [0, 0, 0, 0], hidden: false, oc: '' };
  const pi = { a: 0, b: 0 };
  b.chars = graphemes(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC')).flatMap((u) => [...u]).map((u) => { const c = makeChar(b, u, 0, o.faces ?? (() => undefined), pi); if (c.none && /[^\p{C}\p{M}\s]/u.test(u)) lost.add(u); delete c.sub; delete c.none; return c as Ch; });
  layout(b, Infinity);
  return b;
};
/** How wide a line is for a size of 1. */
export const textWidth = (text: string, face: string, faces: Faces) => { const { lines } = setText(text, { face, size: 1, faces, m: [1, 0, 0, 1, 0, 0] }); return Math.max(0, ...lines.map((l) => l.xs[l.xs.length - 1] - l.xs[0])); };
/** All faces that setting `text` in `face` can take. */
export const facesFor = (text: string, face: string) => [face, ...(/[^\x20-\x7e\n\r\t]/.test(text) || face.startsWith('user:') ? standIns(face) : [])];
export const tagOf = (b: Block, kx = 1, ky = 1): string => {
  const breaks: number[] = [];
  let I: number | null = null;
  for (const l of b.lines) {
    if (l.e <= l.s) continue;
    const cs = b.chars.slice(l.s, l.e), z = cs[cs.length - 1];
    // Nothing is written for a blank line, so it counts as one more break after the line above.
    if (cs.every((c) => c.code < 0)) { if (breaks.length && z.u === '\n') breaks[breaks.length - 1]++; continue; }
    I ??= l.xs[0];
    breaks.push(z.u === '\n' ? 1 : z.code < 0 || SPACE.test(z.u) ? 0 : -1);
  }
  return `/PEdB <</W ${num(b.width * kx)}/L ${num(b.leading * ky)}/A ${b.align}/I ${num((I ?? 0) * kx)}/B[${breaks.join(' ')}]>> BDC\n`;
};
/** Write a block. `name` maps a bundled face to its resource name on the page. */
export const writeBlock = (b: Block, name: (st: Style, codes: number[]) => string): string => {
  if (!b.chars.some((c) => c.u.trim())) return '';
  let s = tagOf(b);
  let state: string | null = null, font = '', tr = 0, tc = 0;
  let rules = '';
  for (const l of b.lines) {
    for (let i = l.s; i < l.e;) {
      const si = b.chars[i].s, st = b.styles[si];
      let j = i;
      while (j < l.e && b.chars[j].s === si) j++;
      const cs = b.chars.slice(i, j), x0 = l.xs[i - l.s];
      if (cs.every((c) => c.code < 0)) { i = j; continue; }
      if (st.state !== state) {
        // Every change starts from a clean state, or what only the last words had, such as a color, would carry on.
        s += `${state === null ? '' : 'ET\nQ\n'}q\n${st.state}BT\n`;
        state = st.state; font = ''; tr = 0; tc = 0;
      }
      if (st.tr !== tr) { s += `${st.tr} Tr\n`; tr = st.tr; }
      // Letter spacing has to be recognizable as such when this is read again, or wide spacing would turn into spaces.
      if (st.ls / st.hs !== tc) { tc = st.ls / st.hs; s += `${num(tc)} Tc\n`; }
      const f = `/${name(st, cs.flatMap((c) => (c.code < 0 ? [] : [c.code])))} ${num(st.size)} Tf\n`;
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
        pen += c.gw * st.size * st.hs + st.ls;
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
  return `${s}${state === null ? '' : 'ET\nQ\n'}${rules}EMC\n`;
};
export { isRtl };
export const plain = (b: Block) => b.chars.map((c) => c.u).join('');
