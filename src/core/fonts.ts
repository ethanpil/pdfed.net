import { dict, hexStr, isDict, latin1, Lexer, EOF, N, Name, Op, PStr, Ref, Stream, toLatin1, type Dict, type Doc, type Obj } from './cos';
import { faceKey, familyOf, likeName } from './families';
import glyphs from './glyphlist.json';
import std from './std14.json';

let agl: Map<string, string> | null = null;
export const glyphToUni = (n: string): string => {
  if (!agl) {
    agl = new Map();
    const a = (glyphs as string).split(' ');
    for (let i = 0; i < a.length; i += 2) agl.set(a[i], String.fromCodePoint(parseInt(a[i + 1], 16)));
  }
  const g = agl.get(n);
  if (g) return g;
  const base = n.split('.')[0];
  if (base !== n && base) return glyphToUni(base);
  let m = /^uni([0-9A-F]{4})+$/.exec(n);
  if (m) return n.slice(3).match(/.{4}/g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join('');
  m = /^u([0-9A-F]{4,6})$/.exec(n);
  if (m) { const c = parseInt(m[1], 16); return c < 0x110000 ? String.fromCodePoint(c) : ''; }
  if (n.includes('_')) return n.split('_').map(glyphToUni).join('');
  return '';
};
const decTable = (label: string) => {
  const d = new TextDecoder(label);
  return Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : d.decode(Uint8Array.of(i))));
};
let win: string[], mac: string[];
const winAnsi = () => (win ??= decTable('windows-1252').map((c, i) => (i === 0xad ? '-' : i === 0xa0 ? ' ' : i === 127 ? '' : c)));
const macRoman = () => (mac ??= decTable('macintosh').map((c, i) => (i === 0xca ? ' ' : c)));
const STD_EXTRA: Record<number, number> = {
  0x27: 0x2019, 0x60: 0x2018, 0xa1: 0xa1, 0xa2: 0xa2, 0xa3: 0xa3, 0xa4: 0x2044, 0xa5: 0xa5, 0xa6: 0x192, 0xa7: 0xa7, 0xa8: 0xa4,
  0xa9: 0x27, 0xaa: 0x201c, 0xab: 0xab, 0xac: 0x2039, 0xad: 0x203a, 0xae: 0xfb01, 0xaf: 0xfb02, 0xb1: 0x2013, 0xb2: 0x2020, 0xb3: 0x2021,
  0xb4: 0xb7, 0xb6: 0xb6, 0xb7: 0x2022, 0xb8: 0x201a, 0xb9: 0x201e, 0xba: 0x201d, 0xbb: 0xbb, 0xbc: 0x2026, 0xbd: 0x2030, 0xbf: 0xbf,
  0xc1: 0x60, 0xc2: 0xb4, 0xc3: 0x2c6, 0xc4: 0x2dc, 0xc5: 0xaf, 0xc6: 0x2d8, 0xc7: 0x2d9, 0xc8: 0xa8, 0xca: 0x2da, 0xcb: 0xb8, 0xcd: 0x2dd,
  0xce: 0x2db, 0xcf: 0x2c7, 0xd0: 0x2014, 0xe1: 0xc6, 0xe3: 0xaa, 0xe8: 0x141, 0xe9: 0xd8, 0xea: 0x152, 0xeb: 0xba, 0xf1: 0xe6, 0xf5: 0x131,
  0xf8: 0x142, 0xf9: 0xf8, 0xfa: 0x153, 0xfb: 0xdf,
};
const standard = () => Array.from({ length: 256 }, (_, i) => (STD_EXTRA[i] ? String.fromCharCode(STD_EXTRA[i]) : i >= 32 && i < 127 ? String.fromCharCode(i) : ''));

type CMap = { vertical: boolean; spaces: [number, number, number][]; cid: Map<number, number>; ranges: [number, number, number][]; uni: Map<number, string> };
const be = (b: Uint8Array) => b.reduce((a, x) => a * 256 + x, 0);
const u16 = (b: Uint8Array) => {
  if (b.length === 1) return String.fromCharCode(b[0]);
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] * 256 + b[i + 1]);
  return s;
};
export const parseCMap = (data: Uint8Array): CMap => {
  const m: CMap = { vertical: false, spaces: [], cid: new Map(), ranges: [], uni: new Map() };
  const lx = new Lexer(data);
  let st: Obj[] = [];
  for (;;) {
    const o = lx.next();
    if (o === EOF) break;
    if (!(o instanceof Op)) { st.push(o); continue; }
    const s = (i: number) => (st[i] instanceof PStr ? (st[i] as PStr).b : new Uint8Array());
    if (o.op === 'endcodespacerange') for (let i = 0; i + 1 < st.length; i += 2) m.spaces.push([s(i).length, be(s(i)), be(s(i + 1))]);
    else if (o.op === 'def') { if (st[0] instanceof Name && st[0].name === 'WMode' && st[1] === 1) m.vertical = true; }
    else if (o.op === 'endbfchar') for (let i = 0; i + 1 < st.length; i += 2) m.uni.set(be(s(i)), u16(s(i + 1)));
    else if (o.op === 'endbfrange') for (let i = 0; i + 2 < st.length; i += 3) {
      const a = be(s(i)), b = Math.min(be(s(i + 1)), a + 65535), t = st[i + 2];
      if (Array.isArray(t)) t.forEach((x, k) => x instanceof PStr && m.uni.set(a + k, u16(x.b)));
      else if (t instanceof PStr) {
        const base = u16(t.b), last = base.charCodeAt(base.length - 1);
        for (let c = a; c <= b; c++) m.uni.set(c, base.slice(0, -1) + String.fromCharCode(last + c - a));
      }
    } else if (o.op === 'endcidchar') for (let i = 0; i + 1 < st.length; i += 2) m.cid.set(be(s(i)), st[i + 1] as number);
    else if (o.op === 'endcidrange') for (let i = 0; i + 2 < st.length; i += 3) m.ranges.push([be(s(i)), be(s(i + 1)), st[i + 2] as number]);
    st = [];
  }
  return m;
};

type Known = { /** How to read the codes. */ label: string; /** Whether a code has two bytes, going by the first. */ two: (b: number) => boolean; /** What to add to get to the encoding that `label` means. */ add: number; /** Codes of one letter each, from the first to the last, with the number of the first one's glyph. */ runs: [number, number, number][] };
/** Glyphs of half the usual width. Files list those whether they use them or not, and they have no codes of two bytes. */
const HALF = [[231, 632], [814, 939], [8094, 8190], [13648, 13742]];
/** Encodings for Chinese, Japanese and Korean that files use by name alone, as far as is needed to tell the letters apart. */
export const knownCMap = (name: string): Known | null => {
  const m = /^(.*?)-?[HV]$/.exec(name), n = m?.[1] ?? '', all = () => true, high = (b: number) => b > 0x80;
  const u = /^Uni(GB|CNS|JIS|JISX0213|JIS2004|KS)-(UCS2|UTF16)(-HW)?$/.exec(n);
  if (u) return { label: 'utf-16be', two: all, add: 0, runs: [[32, 126, u[3] ? (u[1] === 'KS' ? 8094 : 231) : 1]] };
  if (!m) return null;
  const at = ({ '90ms-RKSJ': 231, '90msp-RKSJ': 1, '90pv-RKSJ': 1, '83pv-RKSJ': 1, 'Add-RKSJ': 231, 'Ext-RKSJ': 231, 'GBK-EUC': 814, 'GBKp-EUC': 1, 'GBpc-EUC': 1, 'GB-EUC': 814, GBK2K: 1, B5pc: 1, 'ETen-B5': 13648, 'ETenms-B5': 1, 'HKscs-B5': 1, 'KSC-EUC': 8094, 'KSCms-UHC': 1, 'KSCms-UHC-HW': 8094, 'KSCpc-EUC': 1, EUC: 231 } as Record<string, number>)[n];
  const runs: Known['runs'] = at ? [[32, 126, at]] : [];
  if (/RKSJ$/.test(n) && at) return { label: 'shift_jis', two: (b) => (b > 0x80 && b < 0xa0) || (b > 0xdf && b < 0xfd), add: 0, runs: [...runs, [0xa0, 0xdf, 326]] };
  if (/^GB.*(EUC|2K)$/.test(n) && at) return { label: 'gb18030', two: high, add: 0, runs };
  if (/B5|B5pc/.test(n) && at) return { label: 'big5', two: high, add: 0, runs };
  if (/^KSC.*(EUC|UHC)/.test(n) && at) return { label: 'euc-kr', two: high, add: 0, runs };
  if (n === 'EUC') return { label: 'euc-jp', two: high, add: 0, runs: [...runs, [0x8ea0, 0x8edf, 326]] };
  const old = ({ '': 'euc-jp', GB: 'gbk', KSC: 'euc-kr' } as Record<string, string>)[n];
  return old ? { label: old, two: all, add: 0x8080, runs: [] } : null;
};

/** A character map of a TrueType font, read from offset `o`. */
const readMap = (dv: DataView, o: number): Map<number, number> => {
  const m = new Map<number, number>(), f = dv.getUint16(o), put = (c: number, g: number) => { if (g) m.set(c, g); };
  if (f === 0) for (let c = 0; c < 256; c++) put(c, dv.getUint8(o + 6 + c));
  else if (f === 6) for (let i = 0, a = dv.getUint16(o + 6), n = dv.getUint16(o + 8); i < n; i++) put(a + i, dv.getUint16(o + 10 + i * 2));
  else if (f === 12) for (let i = 0, n = dv.getUint32(o + 12); i < n; i++) {
    const q = o + 16 + i * 12, a = dv.getUint32(q), z = dv.getUint32(q + 4), g = dv.getUint32(q + 8);
    for (let c = a; c <= z && c - a < 70000; c++) put(c, g + c - a);
  } else if (f === 4) {
    const sc = dv.getUint16(o + 6) / 2, e = o + 14, s = e + sc * 2 + 2, d = s + sc * 2, r = d + sc * 2;
    for (let i = 0; i < sc; i++) {
      const a = dv.getUint16(s + i * 2), z = dv.getUint16(e + i * 2), dl = dv.getUint16(d + i * 2), ro = dv.getUint16(r + i * 2);
      for (let c = a; c <= z && c < 0xffff; c++) {
        let g = ro ? dv.getUint16(r + i * 2 + ro + (c - a) * 2) : c;
        if (g || !ro) g = (g + dl) & 0xffff;
        put(c, g);
      }
    }
  }
  return m;
};
/**
 * Tells whether an embedded TrueType font has a shape for a character. Fonts cut
 * down to the letters in use often keep the widths of all the others.
 */
const shapes = (b: Uint8Array, symbolic: boolean, toGid: ((code: number) => number) | null) => {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), tab = new Map<string, number>();
  for (let i = 0, n = dv.getUint16(4); i < n; i++) tab.set(toLatin1(b.subarray(12 + i * 16, 16 + i * 16)), dv.getUint32(20 + i * 16));
  const [loca, head, maxp, glyf, cm] = ['loca', 'head', 'maxp', 'glyf', 'cmap'].map((n) => { const p = tab.get(n); if (p === undefined && !(toGid && n === 'cmap')) throw new Error(`no ${n} table`); return p ?? 0; });
  const long = dv.getInt16(head + 50) === 1, count = dv.getUint16(maxp + 4);
  const at = (g: number) => (long ? dv.getUint32(loca + g * 4) : dv.getUint16(loca + g * 2) * 2);
  const drawn = (g = 0) => g > 0 && g < count && at(g + 1) > at(g) && dv.getInt16(glyf + at(g)) !== 0;
  if (toGid) return (code: number) => drawn(toGid(code));
  const maps = Array.from({ length: dv.getUint16(cm + 2) }, (_, i) => ({ pl: dv.getUint16(cm + 4 + i * 8), en: dv.getUint16(cm + 6 + i * 8), m: readMap(dv, cm + dv.getUint32(cm + 8 + i * 8)) }));
  return (code: number, u: string) => maps.some(({ pl, en, m }) => pl === 1 ? drawn(m.get(symbolic ? code : macRoman().indexOf(u))) : pl === 3 && en === 0 ? drawn(m.get(0xf000 + code) ?? m.get(code)) : drawn(m.get(u.codePointAt(0)!)));
};

export type Glyph = { code: number; len: number; u: string; w: number };

export class PdfFont {
  name = '';
  type = '';
  bold = false; italic = false; serif = false; mono = false;
  asc = 0.75; desc = -0.25;
  vertical = false;
  composite = false;
  private widths = new Map<number, number>();
  private dw = 0;
  private uni = new Map<number, string>();
  private cmap: CMap | null = null;
  private known: Known | null = null;
  /** Whether it can't be told for sure which code stands for which letter, or how wide those are. */
  unsure = false;
  private rev: Map<string, Glyph> | null = null;
  private allowed: Set<string> | null = null;
  /** Reads the embedded font to tell which characters it can show. */
  private gids: Uint8Array | null = null;
  private look: (() => (code: number, u: string) => boolean) | null = null;

  constructor(doc: Doc, d: Dict) {
    const type = (this.type = doc.name(d.get('Subtype')));
    const raw = doc.name(d.get('BaseFont')) || 'Font';
    this.name = raw.replace(/^[A-Z]{6}\+/, '');
    const enc = doc.get(d.get('Encoding'));
    let desc = doc.dict(d.get('FontDescriptor'));
    const tu = doc.get(d.get('ToUnicode'));
    if (type === 'Type0') {
      this.composite = true;
      const df = doc.dict(doc.arr(d.get('DescendantFonts'))[0]) ?? new Map<string, Obj>();
      desc = doc.dict(df.get('FontDescriptor'));
      this.dw = doc.num(df.get('DW'), 1000);
      const w = doc.arr(df.get('W'));
      for (let i = 0; i < w.length;) {
        const c = doc.num(w[i]), n = doc.get(w[i + 1]);
        if (Array.isArray(n)) { n.forEach((x, k) => this.widths.set(c + k, doc.num(x))); i += 2; }
        else { const v = doc.num(w[i + 2]); for (let k = c; k <= Math.min(n as number, c + 65535); k++) this.widths.set(k, v); i += 3; }
      }
      if (enc instanceof Stream) this.cmap = parseCMap(doc.data(enc));
      this.vertical = enc instanceof Name ? /-V$|^V$/.test(enc.name) : enc instanceof Stream && (doc.num(enc.dict.get('WMode')) === 1 || !!this.cmap?.vertical);
      const base = enc instanceof Stream ? doc.get(enc.dict.get('UseCMap')) : enc;
      if (enc instanceof Name && !/^Identity-/.test(enc.name)) {
        this.known = knownCMap(enc.name);
        const { known } = this;
        this.unsure = !known || [...this.widths].some(([c, w]) => w !== this.dw && ![...known.runs.map(([a, b, v]) => [v, v + b - a]), ...HALF].some(([a, b]) => c >= a && c <= b));
      } else if (enc instanceof Stream) this.unsure = base instanceof Stream || (base instanceof Name && !/^Identity-/.test(base.name));
    } else {
      let base: string[] | null = null;
      const bn = enc instanceof Name ? enc.name : isDict(enc) ? doc.name(enc.get('BaseEncoding')) : '';
      if (bn === 'WinAnsiEncoding') base = winAnsi();
      else if (bn === 'MacRomanEncoding') base = macRoman();
      const s14 = std14Name(this.name);
      const symbolic = s14 === 'Symbol' || s14 === 'ZapfDingbats';
      if (symbolic) {
        const e = (s14 === 'Symbol' ? std.symbol : std.zapf) as Record<string, string>;
        for (const c in e) this.uni.set(+c, s14 === 'Symbol' ? glyphToUni(e[c]) : String.fromCodePoint((std.zapfUni as Record<string, number>)[e[c]] ?? 0xfffd));
      } else (base ?? (type === 'TrueType' ? winAnsi() : standard())).forEach((c, i) => c && this.uni.set(i, c));
      const diffNames = new Map<number, string>();
      if (isDict(enc)) {
        let c = 0;
        for (const x of doc.arr(enc.get('Differences'))) {
          const v = doc.get(x);
          if (typeof v === 'number') c = v;
          else if (v instanceof Name) { diffNames.set(c, v.name); const g = glyphToUni(v.name); if (g) this.uni.set(c, g); else this.uni.delete(c); c++; }
        }
      }
      const fm = type === 'Type3' ? doc.nums(d.get('FontMatrix')) : null, k = fm ? (fm[0] || 0.001) * 1000 : 1;
      const fb = fm ? doc.nums(d.get('FontBBox')) : [], hi = Math.max(fb[1] * fm?.[3]!, fb[3] * fm?.[3]!), lo = Math.min(fb[1] * fm?.[3]!, fb[3] * fm?.[3]!);
      if (hi > 0.05 && hi < 5) { this.asc = hi; this.desc = Math.min(0, lo); } else if (k > 5) { this.asc *= Math.abs(fm?.[3] || 0.001) * 1000; this.desc *= Math.abs(fm?.[3] || 0.001) * 1000; }
      const fc = doc.num(d.get('FirstChar')), ws = doc.nums(d.get('Widths'));
      if (ws.length) {
        ws.forEach((w, i) => this.widths.set(fc + i, w * k));
        this.dw = desc ? doc.num(desc.get('MissingWidth')) : 0;
      } else {
        const t = (std.widths as Record<string, Record<string, number>>)[s14];
        const rev = new Map<string, number>();
        if (t) for (const n in t) rev.set(symbolic ? n : glyphToUni(n), t[n]);
        const e = (s14 === 'Symbol' ? std.symbol : std.zapf) as Record<string, string>;
        for (const [c, u] of this.uni) this.widths.set(c, t ? rev.get(symbolic ? e[c] : u) ?? 0 : 600);
        this.dw = t ? 0 : 600;
      }
      const cs = desc && doc.get(desc.get('CharSet'));
      if (cs instanceof PStr) this.allowed = new Set(toLatin1(cs.b).split('/').filter(Boolean).map((n) => glyphToUni(n.trim())));
      if (type === 'Type3') {
        const cp = doc.dict(d.get('CharProcs'));
        this.allowed = new Set([...diffNames].filter(([, n]) => cp?.has(n)).map(([c]) => this.uni.get(c) ?? ''));
      }
    }
    // What the encoding says, which is what the glyphs of the font are found by.
    const plain = new Map(this.composite ? [] : this.uni);
    if (tu instanceof Stream) for (const [c, u] of parseCMap(doc.data(tu)).uni) if (u && u !== '\0') this.uni.set(c, u);
    const fl = desc ? doc.num(desc.get('Flags')) : 0, n = this.name, file = doc.get(desc?.get('FontFile2'));
    const map = this.composite ? doc.get(doc.dict(doc.arr(d.get('DescendantFonts'))[0])?.get('CIDToGIDMap')) : null;
    if (map instanceof Stream) this.gids = doc.data(map);
    if (file instanceof Stream && !(this.composite && enc instanceof Name && !/^Identity/.test(enc.name))) this.look = () => {
      const f = shapes(doc.data(file), !!(fl & 4), this.composite ? (c) => this.gid(c) : null);
      return (c, u) => f(c, plain.get(c) ?? u);
    };
    this.bold = /bold|black|heavy|semibold|demi/i.test(n) || !!(desc && doc.num(desc.get('StemV')) > 140) || !!(fl & 0x40000);
    this.italic = /ital|obliq/i.test(n) || !!(fl & 64);
    this.mono = !!(fl & 1) || /cour|mono|consol|menlo|cousine/i.test(n);
    this.serif = !/sans|arial|helvet/i.test(n) && (!!(fl & 2) || /times|serif|roman|georgia|garamond|cambria|palat|tinos|^cm[rbt]|minion/i.test(n));
    if (desc) {
      const a = doc.num(desc.get('Ascent')) / 1000, b = doc.num(desc.get('Descent')) / 1000;
      if (a > 0.4 && a < 1.3) this.asc = a;
      if (b < -0.05 && b > -0.6) this.desc = b;
    }
  }
  private cid(code: number) {
    if (this.known) { for (const [a, b, v] of this.known.runs) if (code >= a && code <= b) return v + code - a; return -1; }
    if (!this.cmap) return code;
    const c = this.cmap.cid.get(code);
    if (c !== undefined) return c;
    for (const [a, b, v] of this.cmap.ranges) if (code >= a && code <= b) return v + code - a;
    return code;
  }
  /** The number of the shape for a code of a composite font. */
  gid(code: number): number { const c = this.cid(code); return this.gids ? be(this.gids.subarray(c * 2, c * 2 + 2)) : c; }
  /** The codes that the file has widths for, with their letters. */
  listed(): [number, string, number][] { return [...this.widths].flatMap(([c, w]): [number, string, number][] => { const u = this.uni.get(c); return w > 0 && u ? [[c, u, w]] : []; }); }
  private glyph(code: number, len: number): Glyph {
    return { code, len, u: this.uni.get(code) ?? this.read(code, len) ?? '\ufffd', w: this.widths.get(this.composite ? this.cid(code) : code) ?? this.dw };
  }
  /** The letter for a code of an encoding that's known by its name. */
  private read(code: number, len: number): string | null {
    if (!this.known) return null;
    const c = code + (len > 1 ? this.known.add : 0), u = new TextDecoder(this.known.label).decode(len > 1 ? Uint8Array.of(c >> 8, c & 255) : Uint8Array.of(c));
    this.uni.set(code, u);
    return u;
  }
  decode(b: Uint8Array): Glyph[] {
    const out: Glyph[] = [];
    if (!this.composite) { for (const c of b) out.push(this.glyph(c, 1)); return out; }
    const sp = this.cmap?.spaces;
    for (let i = 0; i < b.length;) {
      let len = Math.min(this.known && !this.known.two(b[i]) ? 1 : 2, b.length - i);
      if (sp?.length) {
        for (let l = 1; l <= 4 && i + l <= b.length; l++) {
          const v = be(b.subarray(i, i + l));
          if (sp.some(([n, lo, hi]) => n === l && v >= lo && v <= hi)) { len = l; break; }
        }
      }
      out.push(this.glyph(be(b.subarray(i, i + len)), len));
      i += len;
    }
    return out;
  }
  /** Code for a character, or null when the embedded font can't show it. */
  encode(u: string): Glyph | null {
    if (!this.rev) {
      const len = this.composite ? this.cmap?.spaces[0]?.[0] ?? 2 : 1, all: [string, Glyph][] = [];
      for (const [c, x] of this.uni) {
        const g = this.glyph(c, this.known && c < 256 && !this.known.two(c) ? 1 : len);
        if (g.w === 0 && !/\p{M}/u.test(x)) continue;
        if (!this.composite && !this.widths.has(c)) continue;
        if (this.allowed && !this.allowed.has(x)) continue;
        all.push([x, g]);
      }
      let there = all;
      // A font that can't be read, or seems to have nothing at all, is taken at its word.
      try { if (this.look) { const f = this.look(); there = all.filter(([x, g]) => /^\s$/.test(x) || f(g.code, x)); } } catch { /* as above */ }
      if (!there.some(([x]) => !/^\s$/.test(x))) there = all;
      this.rev = new Map(there.reverse());
    }
    return this.rev.get(u) ?? null;
  }
}

export const std14Name = (n: string): string => {
  const b = /bold/i.test(n), i = /ital|obliq/i.test(n);
  if (/^symbol/i.test(n)) return 'Symbol';
  if (/zapf|dingbat/i.test(n)) return 'ZapfDingbats';
  if (/^(helvetica|arial)/i.test(n)) return b ? 'Helvetica-Bold' : 'Helvetica';
  if (/^times/i.test(n)) return b ? (i ? 'Times-BoldItalic' : 'Times-Bold') : i ? 'Times-Italic' : 'Times-Roman';
  return '';
};

// ---- Bundled and user fonts -----------------------------------------------
export { faceKey };
export const familyFor = (f: PdfFont): string => likeName(f.name) ?? (f.mono ? 'cousine' : f.serif ? 'tinos' : 'arimo');
export class TTF {
  private dv: DataView;
  private tab = new Map<string, [number, number]>();
  private map = new Map<number, number>();
  upm: number; numGlyphs: number; private nhm: number; private longLoca: boolean;
  asc: number; desc: number; bbox: number[]; psName = 'Font'; family = 'Font'; bold = false; italic = false; angle = 0;
  constructor(readonly b: Uint8Array) {
    const dv = (this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength));
    const tag = dv.getUint32(0);
    if (tag === 0x4f54544f) throw new Error('OpenType fonts with PostScript outlines (.otf) aren’t supported. Please use a TrueType (.ttf) font.');
    if (tag !== 0x00010000 && tag !== 0x74727565) throw new Error('This isn’t a TrueType (.ttf) font file.');
    for (let i = 0, n = dv.getUint16(4); i < n; i++) {
      const p = 12 + i * 16;
      this.tab.set(toLatin1(b.subarray(p, p + 4)), [dv.getUint32(p + 8), dv.getUint32(p + 12)]);
    }
    const t = (n: string) => { const x = this.tab.get(n); if (!x) throw new Error(`This font is missing its “${n}” table.`); return x[0]; };
    t('glyf');
    const head = t('head'), hhea = t('hhea');
    this.upm = dv.getUint16(head + 18);
    this.bbox = [36, 38, 40, 42].map((o) => this.k(dv.getInt16(head + o)));
    this.longLoca = dv.getInt16(head + 50) === 1;
    const ms = dv.getUint16(head + 44);
    this.bold = !!(ms & 1); this.italic = !!(ms & 2);
    this.asc = this.k(dv.getInt16(hhea + 4)); this.desc = this.k(dv.getInt16(hhea + 6));
    this.nhm = dv.getUint16(hhea + 34);
    this.numGlyphs = dv.getUint16(t('maxp') + 4);
    if (this.tab.has('post')) this.angle = dv.getInt32(t('post') + 4) / 65536;
    this.readCmap(t('cmap'));
    if (this.tab.has('name')) {
      const p = t('name'), so = p + dv.getUint16(p + 4);
      for (let i = 0, n = dv.getUint16(p + 2); i < n; i++) {
        const r = p + 6 + i * 12, id = dv.getUint16(r + 6), pl = dv.getUint16(r);
        if (id !== 1 && id !== 6) continue;
        const s = b.subarray(so + dv.getUint16(r + 10), so + dv.getUint16(r + 10) + dv.getUint16(r + 8));
        const v = pl === 1 ? toLatin1(s) : u16(s);
        if (id === 1) this.family = v; else this.psName = v.replace(/[^\x21-\x7e]|[()<>[\]{}/%]/g, '');
      }
    }
  }
  private k(v: number) { return (v * 1000) / this.upm; }
  private readCmap(p: number) {
    const dv = this.dv;
    let best = -1, score = -1;
    for (let i = 0, n = dv.getUint16(p + 2); i < n; i++) {
      const pl = dv.getUint16(p + 4 + i * 8), en = dv.getUint16(p + 6 + i * 8), o = p + dv.getUint32(p + 8 + i * 8), f = dv.getUint16(o);
      const s = f === 12 ? 3 : f === 4 && (pl === 0 || (pl === 3 && en === 1)) ? 2 : f === 4 ? 1 : -1;
      if (s > score) { score = s; best = o; }
    }
    if (best < 0) throw new Error('This font has no Unicode character map.');
    this.map = readMap(dv, best);
  }
  gid(cp: number) { return this.map.get(cp) ?? 0; }
  adv(g: number) { return this.k(this.dv.getUint16(this.tab.get('hmtx')![0] + Math.min(g, this.nhm - 1) * 4)); }
  chars() { return this.map; }
  private loca(g: number) {
    const p = this.tab.get('loca')![0];
    return this.longLoca ? this.dv.getUint32(p + g * 4) : this.dv.getUint16(p + g * 2) * 2;
  }
  /** Keep glyph ids stable but drop the outlines of glyphs that aren't used. */
  subset(used: Iterable<number>): Uint8Array {
    const { dv, b } = this, keep = new Set<number>([0]), glyf = this.tab.get('glyf')![0];
    const add = (g: number) => {
      if (keep.has(g) && g) return;
      keep.add(g);
      const o = glyf + this.loca(g);
      if (this.loca(g + 1) <= this.loca(g) || dv.getInt16(o) >= 0) return;
      for (let p = o + 10, fl = 32; fl & 32;) {
        fl = dv.getUint16(p); add(dv.getUint16(p + 2));
        p += 4 + (fl & 1 ? 4 : 2) + (fl & 8 ? 2 : fl & 64 ? 4 : fl & 128 ? 8 : 0);
      }
    };
    for (const g of used) if (g < this.numGlyphs) add(g);
    const max = Math.max(...keep) + 1, loca = new DataView(new ArrayBuffer((this.numGlyphs + 1) * 4));
    const parts: Uint8Array[] = [];
    let off = 0;
    for (let g = 0; g < this.numGlyphs; g++) {
      loca.setUint32(g * 4, off);
      if (g < max && keep.has(g)) {
        const s = b.subarray(glyf + this.loca(g), glyf + this.loca(g + 1)), pad = (4 - (s.length & 3)) & 3;
        parts.push(s, new Uint8Array(pad)); off += s.length + pad;
      }
    }
    loca.setUint32(this.numGlyphs * 4, off);
    const gl = new Uint8Array(off);
    let q = 0;
    for (const p of parts) { gl.set(p, q); q += p.length; }
    const out: [string, Uint8Array][] = [];
    for (const n of ['OS/2', 'cmap', 'cvt ', 'fpgm', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post', 'prep']) {
      const x = this.tab.get(n);
      if (n === 'glyf') out.push([n, gl]);
      else if (n === 'loca') out.push([n, new Uint8Array(loca.buffer)]);
      else if (x && n !== 'post' && n !== 'name') {
        const c = b.slice(x[0], x[0] + x[1]);
        if (n === 'head') { new DataView(c.buffer).setInt16(50, 1); new DataView(c.buffer).setUint32(8, 0); }
        out.push([n, c]);
      }
    }
    return sfnt(out);
  }
}
/** The parts of a TrueType font. */
export const tables = (b: Uint8Array): Map<string, Uint8Array> => {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), m = new Map<string, Uint8Array>();
  for (let i = 0, n = dv.getUint16(4); i < n; i++) { const p = 12 + i * 16, o = dv.getUint32(p + 8); m.set(toLatin1(b.subarray(p, p + 4)), b.subarray(o, o + dv.getUint32(p + 12))); }
  return m;
};
/** Puts a TrueType font together. */
export const sfnt = (out: [string, Uint8Array][]): Uint8Array => {
    out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const size = out.reduce((a, [, d]) => a + ((d.length + 3) & ~3), 12 + out.length * 16);
    const r = new Uint8Array(size), rv = new DataView(r.buffer), lg = Math.floor(Math.log2(out.length));
    rv.setUint32(0, 0x00010000); rv.setUint16(4, out.length);
    rv.setUint16(6, 16 << lg); rv.setUint16(8, lg); rv.setUint16(10, (out.length - (1 << lg)) * 16);
    let p = 12 + out.length * 16;
    out.forEach(([n, d], i) => {
      r.set(latin1(n), 12 + i * 16);
      r.set(d, p);
      let sum = 0;
      for (let k = 0; k < d.length; k += 4) sum = (sum + (((d[k] << 24) | ((d[k + 1] ?? 0) << 16) | ((d[k + 2] ?? 0) << 8) | (d[k + 3] ?? 0)) >>> 0)) >>> 0;
      rv.setUint32(16 + i * 16, sum); rv.setUint32(20 + i * 16, p); rv.setUint32(24 + i * 16, d.length);
      p += (d.length + 3) & ~3;
    });
    return r;
};

const toUnicodeMap = (pairs: [number, number][]) => {
  let s = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  for (let i = 0; i < pairs.length; i += 100) {
    const c = pairs.slice(i, i + 100);
    s += `${c.length} beginbfchar\n`;
    for (const [g, u] of c) {
      const t = String.fromCodePoint(u);
      s += `${hexStr([g >> 8, g & 255])} ${hexStr(Array.from(t).flatMap((_, k) => (k ? [] : Array.from({ length: t.length }, (_, j) => [t.charCodeAt(j) >> 8, t.charCodeAt(j) & 255]).flat())))}\n`;
    }
    s += 'endbfchar\n';
  }
  return latin1(s + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n');
};
const wArray = (t: TTF, gids: number[]): Obj[] => {
  const w: Obj[] = [];
  let run: number[] = [], start = -2;
  for (const g of gids) {
    if (g !== start + run.length) { if (run.length) w.push(start, run); start = g; run = []; }
    run.push(Math.round(t.adv(g) * 10) / 10);
  }
  if (run.length) w.push(start, run);
  return w;
};
/** Embedded copy of a bundled/user font, tracked so it can be subset on save. */
export type Embedded = { key: string; ttf: TTF; font: Ref; cid: Ref; desc: Ref; file: Ref; uni: Ref; used: Set<number> };
const uniPairs = (t: TTF, only?: Set<number>) => {
  const seen = new Map<number, number>();
  for (const [c, g] of [...t.chars()].sort((a, b) => a[0] - b[0])) if (!seen.has(g) && (!only || only.has(g))) seen.set(g, c);
  return [...seen].sort((a, b) => a[0] - b[0]);
};
export const embedFont = (doc: Doc, key: string, t: TTF): Embedded => {
  const [font, cid, desc, file, uni] = [0, 0, 0, 0, 0].map(() => doc.alloc());
  const e: Embedded = { key, ttf: t, font, cid, desc, file, uni, used: new Set() };
  for (const [r, o] of fontObjects(e, false)) doc.put(r, o);
  return e;
};
const fontObjects = (e: Embedded, sub: boolean): [Ref, Obj][] => {
  const t = e.ttf;
  let name = t.psName;
  if (sub) name = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + ((e.font.num * 7 + i * 11 + e.used.size * (i + 3)) % 26))).join('') + '+' + name;
  const { group } = familyOf(e.key) ?? {}, serif = group === 'Serif', mono = group === 'Fixed width';
  const gids = sub ? [...e.used].sort((a, b) => a - b) : Array.from({ length: t.numGlyphs }, (_, i) => i);
  const file = sub ? t.subset(e.used) : t.b;
  return [
    [e.font, dict({ Type: N('Font'), Subtype: N('Type0'), BaseFont: N(name), Encoding: N('Identity-H'), DescendantFonts: [e.cid], ToUnicode: e.uni })],
    [e.cid, dict({ Type: N('Font'), Subtype: N('CIDFontType2'), BaseFont: N(name), CIDSystemInfo: dict({ Registry: new PStr(latin1('Adobe')), Ordering: new PStr(latin1('Identity')), Supplement: 0 }), FontDescriptor: e.desc, DW: 0, W: wArray(t, gids), CIDToGIDMap: N('Identity') })],
    [e.desc, dict({ Type: N('FontDescriptor'), FontName: N(name), Flags: 4 | (serif ? 2 : 0) | (mono ? 1 : 0) | (t.italic ? 64 : 0), FontBBox: t.bbox, ItalicAngle: t.angle, Ascent: t.asc, Descent: t.desc, CapHeight: 700, StemV: t.bold ? 150 : 80, FontFile2: e.file })],
    [e.file, new Stream(dict({ Length1: file.length }), file)],
    [e.uni, new Stream(dict({}), toUnicodeMap(uniPairs(t, sub ? e.used : undefined)))],
  ];
};
export const subsetObjects = (e: Embedded): [Ref, Obj][] => fontObjects(e, true);
