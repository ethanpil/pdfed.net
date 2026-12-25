// Low-level PDF ("COS") object layer: lexer, parser, serializer and an
// append-only document. Every edit is appended as an incremental update, which
// makes undo a truncation and leaves untouched bytes exactly as they were.
import { zlibSync } from 'fflate';
import { decodeStream } from './filters';

export class Name { constructor(readonly name: string) {} }
export class Ref { constructor(readonly num: number, readonly gen = 0) {} }
export class PStr { constructor(readonly b: Uint8Array, readonly hex = false) {} }
export class Op { constructor(readonly op: string) {} }
export type Dict = Map<string, Obj>;
export class Stream {
  constructor(readonly dict: Dict, readonly raw: Uint8Array) {}
}
export type Obj = null | boolean | number | Name | Ref | PStr | Obj[] | Dict | Stream;

const names = new Map<string, Name>();
export const N = (s: string): Name => {
  let n = names.get(s);
  if (!n) names.set(s, (n = new Name(s)));
  return n;
};
export const dict = (o: Record<string, Obj | undefined>): Dict => {
  const m: Dict = new Map();
  for (const k in o) if (o[k] !== undefined) m.set(k, o[k]!);
  return m;
};
export const isDict = (o: unknown): o is Dict => o instanceof Map;
export const latin1 = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
export const toLatin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const PDFDOC: Record<number, number> = {
  0x18: 0x2d8, 0x19: 0x2c7, 0x1a: 0x2c6, 0x1b: 0x2d9, 0x1c: 0x2dd, 0x1d: 0x2db, 0x1e: 0x2da, 0x1f: 0x2dc,
  0x80: 0x2022, 0x81: 0x2020, 0x82: 0x2021, 0x83: 0x2026, 0x84: 0x2014, 0x85: 0x2013, 0x86: 0x192, 0x87: 0x2044,
  0x88: 0x2039, 0x89: 0x203a, 0x8a: 0x2212, 0x8b: 0x2030, 0x8c: 0x201e, 0x8d: 0x201c, 0x8e: 0x201d, 0x8f: 0x2018,
  0x90: 0x2019, 0x91: 0x201a, 0x92: 0x2122, 0x93: 0xfb01, 0x94: 0xfb02, 0x95: 0x141, 0x96: 0x152, 0x97: 0x160,
  0x98: 0x178, 0x99: 0x17d, 0x9a: 0x131, 0x9b: 0x142, 0x9c: 0x153, 0x9d: 0x161, 0x9e: 0x17e, 0xa0: 0x20ac,
};
export const strText = (o: Obj | undefined): string => {
  if (!(o instanceof PStr)) return o instanceof Name ? o.name : '';
  const b = o.b;
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3));
  return Array.from(b, (c) => String.fromCharCode(PDFDOC[c] ?? c)).join('');
};
export const textStr = (s: string): PStr => {
  if (/^[\x20-\x7e\n\r\t]*$/.test(s)) return new PStr(latin1(s));
  const b = new Uint8Array(2 + s.length * 2);
  b[0] = 0xfe; b[1] = 0xff;
  for (let i = 0; i < s.length; i++) { b[2 + i * 2] = s.charCodeAt(i) >> 8; b[3 + i * 2] = s.charCodeAt(i) & 255; }
  return new PStr(b, true);
};

// ---- Lexer -----------------------------------------------------------------
// 1 = whitespace, 2 = delimiter
const CT = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) CT[c] = 1;
for (const c of '()<>[]{}/%') CT[c.charCodeAt(0)] = 2;
/** Whether a byte can be a part of a number, a name or an operator, so that it needs a space next to another one. */
export const regular = (c: number) => !CT[c];
const HEX = new Int8Array(256).fill(-1);
for (let i = 0; i < 10; i++) HEX[48 + i] = i;
for (let i = 0; i < 6; i++) HEX[65 + i] = HEX[97 + i] = 10 + i;
export const EOF = Symbol('eof');
const ARR_END = new Op(']'), DICT_END = new Op('>>');
const ops = new Map<string, Op>();

export class Lexer {
  start = 0;
  constructor(public b: Uint8Array, public p = 0, public end = b.length) {}
  skip() {
    const { b, end } = this;
    for (;;) {
      while (this.p < end && CT[b[this.p]] === 1) this.p++;
      if (b[this.p] !== 0x25 || this.p >= end) return;
      while (this.p < end && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
    }
  }
  /** Next object or operator. Never throws on malformed input. */
  next(): Obj | Op | typeof EOF {
    this.skip();
    const { b, end } = this;
    if (this.p >= end) return EOF;
    this.start = this.p;
    const c = b[this.p];
    if ((c >= 48 && c <= 57) || c === 45 || c === 46 || c === 43) return this.number();
    if (c === 0x2f) return this.nameTok();
    if (c === 0x28) return this.string();
    if (c === 0x3c) {
      if (b[this.p + 1] === 0x3c) { this.p += 2; return this.dictBody(); }
      return this.hexString();
    }
    if (c === 0x5b) {
      this.p++;
      const start = this.start, a: Obj[] = [];
      for (;;) {
        const o = this.next();
        if (o === EOF || o === ARR_END) break;
        if (o instanceof Op) {
          if (o.op === 'R' && a.length > 1 && typeof a[a.length - 2] === 'number') {
            const g = a.pop() as number, n = a.pop() as number;
            a.push(new Ref(n, g));
          } else if (o === DICT_END) { this.p -= 2; break; }
          continue;
        }
        a.push(o);
      }
      this.start = start;
      return a;
    }
    if (c === 0x5d) { this.p++; return ARR_END; }
    if (c === 0x3e && b[this.p + 1] === 0x3e) { this.p += 2; return DICT_END; }
    if (CT[c] === 2) { this.p++; return new Op(String.fromCharCode(c)); }
    let s = '';
    while (this.p < end && !CT[b[this.p]]) s += String.fromCharCode(b[this.p++]);
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null') return null;
    let o = ops.get(s);
    if (!o) { o = new Op(s); if (ops.size < 500) ops.set(s, o); }
    return o;
  }
  private number(): number {
    const { b, end } = this;
    let neg = false, v = 0, p = this.p;
    while (b[p] === 45 || b[p] === 43) { if (b[p] === 45) neg = true; p++; }
    while (p < end && b[p] >= 48 && b[p] <= 57) v = v * 10 + b[p++] - 48;
    if (b[p] === 46 && p < end) {
      p++;
      let frac = 0, n = 0;
      while (p < end && ((b[p] >= 48 && b[p] <= 57) || b[p] === 45)) {
        if (b[p] !== 45 && n < 15) { frac = frac * 10 + b[p] - 48; n++; }
        p++;
      }
      if (n) v += frac / 10 ** n;
    }
    // Swallow garbage such as "1.2e5" or "12-3" so it doesn't become an operator.
    while (p < end && (b[p] === 45 || b[p] === 46 || (b[p] >= 48 && b[p] <= 57))) p++;
    this.p = p === this.p ? p + 1 : p;
    return neg ? -v : v;
  }
  private nameTok(): Name {
    const { b, end } = this;
    let s = '';
    this.p++;
    while (this.p < end && !CT[b[this.p]]) {
      let c = b[this.p++];
      if (c === 0x23 && HEX[b[this.p]] >= 0 && HEX[b[this.p + 1]] >= 0) {
        c = HEX[b[this.p]] * 16 + HEX[b[this.p + 1]];
        this.p += 2;
      }
      s += String.fromCharCode(c);
    }
    return N(s);
  }
  private string(): PStr {
    const { b, end } = this;
    const out: number[] = [];
    let depth = 1;
    this.p++;
    while (this.p < end) {
      let c = b[this.p++];
      if (c === 0x28) depth++;
      else if (c === 0x29) { if (!--depth) break; }
      else if (c === 0x5c) {
        c = b[this.p++];
        if (c === 0x6e) c = 10;
        else if (c === 0x72) c = 13;
        else if (c === 0x74) c = 9;
        else if (c === 0x62) c = 8;
        else if (c === 0x66) c = 12;
        else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let i = 0; i < 2 && b[this.p] >= 48 && b[this.p] <= 55; i++) v = v * 8 + b[this.p++] - 48;
          c = v & 255;
        } else if (c === 13) { if (b[this.p] === 10) this.p++; continue; }
        else if (c === 10) continue;
      } else if (c === 13) { if (b[this.p] === 10) this.p++; c = 10; }
      out.push(c);
    }
    return new PStr(Uint8Array.from(out));
  }
  private hexString(): PStr {
    const { b, end } = this;
    const out: number[] = [];
    let hi = -1;
    this.p++;
    while (this.p < end) {
      const c = b[this.p++];
      if (c === 0x3e) break;
      const h = HEX[c];
      if (h < 0) continue;
      if (hi < 0) hi = h; else { out.push(hi * 16 + h); hi = -1; }
    }
    if (hi >= 0) out.push(hi * 16);
    return new PStr(Uint8Array.from(out), true);
  }
  private dictBody(): Dict {
    const start = this.start, m: Dict = new Map();
    let key: string | null = null, st: Obj[] = [];
    const flush = () => { if (key !== null && st.length) m.set(key, st[st.length - 1]); st = []; };
    for (;;) {
      const o = this.next();
      if (o === EOF || o === DICT_END) break;
      if (o instanceof Op) {
        if (o.op === 'R' && st.length > 1) { const g = st.pop() as number; st.push(new Ref(st.pop() as number, g)); }
        else if (o.op === 'endobj' || o.op === 'stream') { this.p = this.start; break; }
        continue;
      }
      if (o instanceof Name && (key === null || st.length)) { flush(); key = o.name; }
      else st.push(o);
    }
    flush();
    this.start = start;
    return m;
  }
}

// ---- Serializer ------------------------------------------------------------
export const num = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return String(n);
  const s = n.toFixed(Math.abs(n) < 1 ? 9 : 5).replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
};
export const nameStr = (s: string) => {
  let r = '/';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i) & 255;
    r += c < 33 || c > 126 || c === 0x23 || CT[c] ? '#' + c.toString(16).padStart(2, '0') : s[i];
  }
  return r;
};
export const hexStr = (b: Uint8Array | number[]) => {
  let r = '<';
  for (const c of b) r += (c < 16 ? '0' : '') + c.toString(16);
  return r + '>';
};
export const ser = (o: Obj | undefined, map?: (r: Ref) => string): string => {
  if (o === null || o === undefined) return 'null';
  if (typeof o === 'number') return num(o);
  if (typeof o === 'boolean') return String(o);
  if (o instanceof Name) return nameStr(o.name);
  if (o instanceof Ref) return map ? map(o) : `${o.num} ${o.gen} R`;
  if (o instanceof PStr) {
    if (o.hex) return hexStr(o.b);
    let s = '(';
    for (const c of o.b) {
      if (c === 0x28 || c === 0x29 || c === 0x5c) s += '\\' + String.fromCharCode(c);
      else if (c < 32 || c > 126) s += '\\' + c.toString(8).padStart(3, '0');
      else s += String.fromCharCode(c);
    }
    return s + ')';
  }
  if (Array.isArray(o)) return '[' + o.map((x) => ser(x, map)).join(' ') + ']';
  if (o instanceof Stream) return ser(o.dict, map);
  let s = '<<';
  for (const [k, v] of o) s += nameStr(k) + ' ' + ser(v, map);
  return s + '>>';
};

export const concat = (parts: Uint8Array[]) => {
  let n = 0;
  for (const p of parts) n += p.length;
  const r = new Uint8Array(n);
  n = 0;
  for (const p of parts) { r.set(p, n); n += p.length; }
  return r;
};

// ---- Document --------------------------------------------------------------
type Entry = { off: number; gen: number; stm?: number; idx?: number; free?: boolean };
type Version = { len: number; xref: number; size: number; root: Ref; info: Obj; prev: [number, Entry | undefined][]; next: [number, Entry | undefined][]; tag: unknown };

export class Doc {
  buf: Uint8Array;
  len: number;
  /** Lowest offset changed since the renderer last synced. */
  dirtyFrom = 0;
  private xref = new Map<number, Entry>();
  private cache = new Map<number, Obj>();
  private objStm = new Map<number, { nums: number[]; offs: number[]; data: Uint8Array; first: number }>();
  private pending = new Map<number, Obj>();
  private versions: Version[] = [];
  vi = 0;
  size = 1;
  private startxref = 0;
  private streamXref = false;
  root = new Ref(0);
  info: Obj = null;
  encrypted = false;

  constructor(bytes: Uint8Array) {
    this.buf = bytes;
    this.len = bytes.length;
    this.readXref();
    if (!isDict(this.get(this.root))) throw new Error('No document catalog');
    this.versions = [{ len: this.len, xref: this.startxref, size: this.size, root: this.root, info: this.info, prev: [], next: [], tag: null }];
  }

  private readXref() {
    const tail = toLatin1(this.buf.subarray(Math.max(0, this.len - 2048), this.len));
    const i = tail.lastIndexOf('startxref');
    if (i < 0) throw new Error('No startxref');
    let off: number | undefined = parseInt(tail.slice(i + 9).trim(), 10);
    this.startxref = off;
    const seen = new Set<number>();
    let first = true;
    const queue: number[] = [off];
    while (queue.length) {
      off = queue.shift()!;
      if (seen.has(off) || !(off >= 0 && off < this.len)) {
        if (first) throw new Error('Bad xref');
        continue;
      }
      seen.add(off);
      const lx = new Lexer(this.buf, off, this.len);
      const t = lx.next();
      let tr: Dict;
      if (t instanceof Op && t.op === 'xref') {
        for (;;) {
          const a = lx.next();
          if (a instanceof Op && a.op === 'trailer') break;
          const n = lx.next();
          if (typeof a !== 'number' || typeof n !== 'number') throw new Error('Bad xref table');
          for (let k = 0; k < n; k++) {
            const o = lx.next(), g = lx.next(), f = lx.next();
            if (typeof o !== 'number' || typeof g !== 'number' || !(f instanceof Op)) throw new Error('Bad xref entry');
            if (!this.xref.has(a + k)) this.xref.set(a + k, { off: o, gen: g, free: f.op !== 'n' });
          }
        }
        const d = lx.next();
        if (!isDict(d)) throw new Error('Bad trailer');
        tr = d;
        const xs = tr.get('XRefStm');
        if (typeof xs === 'number') queue.unshift(xs);
      } else {
        if (first) this.streamXref = true;
        const s = this.parseAt(off)?.obj;
        if (!(s instanceof Stream)) throw new Error('Bad xref stream');
        tr = s.dict;
        const d = decodeStream(s, (o) => (o instanceof Ref ? null : o ?? null));
        const w = tr.get('W') as number[];
        const idx = (tr.get('Index') as number[]) ?? [0, tr.get('Size') as number];
        let p = 0;
        const rd = (n: number) => { let v = 0; while (n--) v = v * 256 + (d[p++] ?? 0); return v; };
        for (let q = 0; q + 1 < idx.length; q += 2)
          for (let k = 0; k < idx[q + 1] && p < d.length; k++) {
            const ty = w[0] ? rd(w[0]) : 1, a = rd(w[1]), b = rd(w[2]);
            if (this.xref.has(idx[q] + k)) continue;
            this.xref.set(idx[q] + k, ty === 2 ? { off: 0, gen: 0, stm: a, idx: b } : { off: a, gen: b, free: ty === 0 });
          }
      }
      if (first) {
        first = false;
        const r = tr.get('Root');
        if (!(r instanceof Ref)) throw new Error('No Root');
        this.root = r;
        this.info = tr.get('Info') ?? null;
        this.size = (tr.get('Size') as number) || 1;
        this.encrypted = !!tr.get('Encrypt');
      }
      const pv = tr.get('Prev');
      if (typeof pv === 'number') queue.push(pv);
    }
    for (const k of this.xref.keys()) if (k >= this.size) this.size = k + 1;
  }

  private parseAt(off: number): { num: number; obj: Obj } | null {
    const lx = new Lexer(this.buf, off, this.len);
    const n = lx.next(), g = lx.next(), k = lx.next();
    if (typeof n !== 'number' || typeof g !== 'number' || !(k instanceof Op) || k.op !== 'obj') return null;
    const o = lx.next();
    if (o === EOF || o instanceof Op) return { num: n, obj: null };
    if (isDict(o)) {
      const save = lx.p, s = lx.next();
      if (s instanceof Op && s.op === 'stream') {
        let p = lx.p;
        if (this.buf[p] === 13) p++;
        if (this.buf[p] === 10) p++;
        let L = o.get('Length');
        if (L instanceof Ref) L = this.get(L);
        let end = p + (typeof L === 'number' ? L : -1);
        const ok = (e: number) => {
          if (e < p || e > this.len) return false;
          const x = new Lexer(this.buf, e, Math.min(this.len, e + 40)).next();
          return x instanceof Op && x.op.startsWith('endstream');
        };
        if (!ok(end)) {
          end = this.find('endstream', p);
          if (end < 0) end = this.len;
          if (this.buf[end - 1] === 10) end--;
          if (this.buf[end - 1] === 13) end--;
        }
        return { num: n, obj: new Stream(o, this.buf.subarray(p, end)) };
      }
      lx.p = save;
    }
    // "5 0 R" as an entire object body
    if (typeof o === 'number') {
      const a = lx.next(), b = lx.next();
      if (typeof a === 'number' && b instanceof Op && b.op === 'R') return { num: n, obj: new Ref(o, a) };
    }
    return { num: n, obj: o };
  }
  private find(s: string, from: number) {
    const pat = latin1(s);
    outer: for (let i = this.buf.indexOf(pat[0], from); i >= 0 && i < this.len; i = this.buf.indexOf(pat[0], i + 1)) {
      for (let k = 1; k < pat.length; k++) if (this.buf[i + k] !== pat[k]) continue outer;
      return i;
    }
    return -1;
  }

  has(n: number) { return this.pending.has(n) || (this.xref.has(n) && !this.xref.get(n)!.free); }
  /** Resolve references until a direct object is reached. */
  get = (o: Obj | undefined): Obj => {
    for (let hop = 0; o instanceof Ref && hop < 20; hop++) o = this.load(o.num);
    return o instanceof Ref || o === undefined ? null : o;
  };
  private load(n: number): Obj {
    if (this.pending.has(n)) return this.pending.get(n)!;
    if (this.cache.has(n)) return this.cache.get(n)!;
    const e = this.xref.get(n);
    let r: Obj = null;
    if (e && !e.free) {
      if (e.stm !== undefined) {
        const s = this.openObjStm(e.stm);
        if (s) {
          let i = e.idx!;
          if (s.nums[i] !== n) i = s.nums.indexOf(n);
          if (i >= 0) {
            const v = new Lexer(s.data, s.first + s.offs[i]).next();
            r = v === EOF || v instanceof Op ? null : v;
          }
        }
      } else {
        this.cache.set(n, null); // guards against /Length loops
        const v = this.parseAt(e.off);
        if (v && v.num !== n) throw new Error(`Object ${n} is misplaced`);
        if (!v) throw new Error(`Object ${n} is unreadable`);
        r = v.obj;
      }
    }
    this.cache.set(n, r);
    return r;
  }
  private openObjStm(n: number) {
    let s = this.objStm.get(n);
    if (!s) {
      const o = this.load(n);
      if (!(o instanceof Stream)) return null;
      const data = decodeStream(o, this.get);
      const lx = new Lexer(data), cnt = this.get(o.dict.get('N')) as number;
      s = { nums: [], offs: [], data, first: this.get(o.dict.get('First')) as number };
      for (let i = 0; i < cnt; i++) { s.nums.push(lx.next() as number); s.offs.push(lx.next() as number); }
      this.objStm.set(n, s);
    }
    return s;
  }
  /** Throw if any cross-reference entry points at the wrong place. */
  verify() {
    for (const [n, e] of this.xref) {
      if (e.free || e.stm !== undefined || n === 0) continue;
      if (e.off === 0) { e.free = true; continue; }
      if (new Lexer(this.buf, e.off, Math.min(this.len, e.off + 40)).next() !== n) throw new Error(`Object ${n} is misplaced`);
    }
  }
  dict(o: Obj | undefined): Dict | null {
    const d = this.get(o);
    return isDict(d) ? d : d instanceof Stream ? d.dict : null;
  }
  arr(o: Obj | undefined): Obj[] { const a = this.get(o); return Array.isArray(a) ? a : []; }
  nums(o: Obj | undefined): number[] { return this.arr(o).map((x) => { const v = this.get(x); return typeof v === 'number' ? v : 0; }); }
  num(o: Obj | undefined, d = 0): number { const v = this.get(o); return typeof v === 'number' ? v : d; }
  name(o: Obj | undefined): string { const v = this.get(o); return v instanceof Name ? v.name : ''; }
  data(s: Stream) { return decodeStream(s, this.get); }

  // ---- editing
  alloc(): Ref { return new Ref(this.size++); }
  add(o: Obj): Ref { const r = this.alloc(); this.pending.set(r.num, o); return r; }
  put(r: Ref, o: Obj) { this.pending.set(r.num, o); }
  get changed() { return this.pending.size > 0; }
  rollback() { this.pending.clear(); this.size = this.versions[this.vi].size; }

  private reserve(n: number) {
    if (this.len + n <= this.buf.length) return;
    const nb = new Uint8Array(Math.max(this.len + n, Math.ceil(this.buf.length * 1.25)) + (1 << 20));
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
    this.cache.clear(); // cached streams point into the old buffer
  }
  private write(b: Uint8Array) { this.reserve(b.length); this.buf.set(b, this.len); this.len += b.length; }

  /** An incremental update with these objects, to go at the end of the file. */
  private update(objs: Map<number, Obj>, before: number): { parts: Uint8Array[]; at: [number, number][]; xref: number; size: number } {
    const parts: Uint8Array[] = [], at: [number, number][] = [];
    let p = this.len, { size } = this;
    const w = (x: string | Uint8Array) => { const b = typeof x === 'string' ? latin1(x) : x; parts.push(b); p += b.length; };
    w('\n');
    for (const [n, o] of objs) {
      at.push([n, p]);
      if (o instanceof Stream) { o.dict.set('Length', o.raw.length); w(`${n} 0 obj\n${ser(o.dict)}\nstream\n`); w(o.raw); w('\nendstream\nendobj\n'); }
      else w(`${n} 0 obj\n${ser(o)}\nendobj\n`);
    }
    const xref = p, tr = dict({ Size: size, Root: this.root, Info: this.info ?? undefined, Prev: before });
    if (this.streamXref) {
      const self = size++;
      at.push([self, xref]);
      tr.set('Size', size);
      const es = [...at].sort((a, b) => a[0] - b[0]), body = new Uint8Array(es.length * 7), dv = new DataView(body.buffer);
      es.forEach(([, off], i) => { body[i * 7] = 1; dv.setUint32(i * 7 + 1, off); });
      tr.set('Type', N('XRef')); tr.set('W', [1, 4, 2]); tr.set('Index', es.flatMap(([n]) => [n, 1])); tr.set('Length', body.length);
      w(`${self} 0 obj\n${ser(tr)}\nstream\n`); w(body); w('\nendstream\nendobj\n');
    } else w(`xref\n${[...at].sort((a, b) => a[0] - b[0]).map(([n, off]) => `${n} 1\n${String(off).padStart(10, '0')} 00000 n \n`).join('')}trailer\n${ser(tr)}\n`);
    w(`startxref\n${xref}\n%%EOF\n`);
    return { parts, at, xref, size };
  }
  /** What the file would need at its end to have these objects as well, for a copy of it. `make` can ask for numbers of new ones. */
  tail(make: (add: (o: Obj) => Ref) => [number, Obj][]): Uint8Array {
    const { size } = this, objs = new Map<number, Obj>();
    try {
      for (const [n, o] of make((o) => { const r = new Ref(this.size++); objs.set(r.num, o); return r; })) objs.set(n, o);
      return objs.size ? concat(this.update(objs, this.versions[this.vi].xref).parts) : new Uint8Array(0);
    } finally { this.size = size; }
  }
  /** Append pending objects as one incremental update and record an undo step. */
  commit(tag: unknown = null) {
    if (!this.pending.size) return;
    const cur = this.versions[this.vi];
    this.versions.length = this.vi + 1;
    this.dirtyFrom = Math.min(this.dirtyFrom, this.len);
    const { parts, at, xref, size } = this.update(this.pending, cur.xref), prev: Version['prev'] = [], next: Version['next'] = [];
    this.pending.clear();
    for (const [n, off] of at) { const e = { off, gen: 0 }; prev.push([n, this.xref.get(n)]); next.push([n, e]); this.xref.set(n, e); this.cache.delete(n); }
    for (const p of parts) this.write(p);
    this.size = size;
    this.versions.push({ len: this.len, xref, size: this.size, root: this.root, info: this.info, prev, next, tag });
    this.vi++;
  }
  private restore() {
    const v = this.versions[this.vi];
    this.dirtyFrom = Math.min(this.dirtyFrom, this.len, v.len);
    this.len = v.len; this.size = v.size; this.root = v.root; this.info = v.info;
  }
  private apply(list: Version['prev']) {
    for (const [n, e] of list) { if (e) this.xref.set(n, e); else this.xref.delete(n); this.cache.delete(n); }
  }
  get canUndo() { return this.vi > 0; }
  get canRedo() { return this.vi < this.versions.length - 1; }
  undo() { const v = this.versions[this.vi]; this.apply(v.prev); this.vi--; this.restore(); return v.tag; }
  redo() { const v = this.versions[++this.vi]; this.apply(v.next); this.restore(); return v.tag; }

  /** Forgets what was undone. */
  dropRedo() { this.versions.length = this.vi + 1; }

  /** Make a single undo step of all that came after version `vi`. `tag` makes one tag of theirs. */
  join(vi: number, tag: (tags: unknown[]) => unknown) {
    const all = this.versions.slice(vi + 1, this.vi + 1), last = all[all.length - 1];
    if (all.length < 2) return;
    this.versions.splice(vi + 1, all.length, { ...last, tag: tag(all.map((v) => v.tag)), next: all.flatMap((v) => v.next), prev: all.reverse().flatMap((v) => v.prev) });
    this.vi = vi + 1;
  }

  /**
   * Write a clean, compact file containing only reachable objects, so deleted
   * content is really gone. `pages` lists page objects that are still in use;
   * any other page reached through bookmarks or tags is dropped.
   */
  save(pages: Set<number>, replace?: { get(n: number): Obj | undefined }): Uint8Array {
    const ids = new Map<number, number>(), order: number[] = [];
    const isLostPage = (r: Ref) => {
      if (pages.has(r.num)) return false;
      const o = this.get(r);
      return isDict(o) && this.name(o.get('Type')) === 'Page';
    };
    const visit = (o: Obj | undefined, stack: Obj[]) => {
      if (o instanceof Ref) {
        if (ids.has(o.num) || !this.has(o.num) || isLostPage(o)) return;
        const v = replace?.get(o.num) ?? this.load(o.num);
        if (v === null) return; // the same as no object
        ids.set(o.num, order.length + 1);
        order.push(o.num);
        stack.push(v);
      } else if (Array.isArray(o)) for (const x of o) visit(x, stack);
      else if (isDict(o)) {
        // Tags tell where an image, group or comment is, but don't keep it in the file once nothing shows it.
        const tag = /^(MCR|OBJR)$/.test(this.name(o.get('Type')));
        for (const [k, x] of o) if (!tag || !/^(Obj|Stm|StmOwn)$/.test(k)) visit(x, stack);
      }
      else if (o instanceof Stream) for (const [k, x] of o.dict) if (k !== 'Length') visit(x, stack);
    };
    const stack: Obj[] = [];
    visit(this.root, stack);
    visit(this.info, stack);
    while (stack.length) visit(stack.pop()!, stack);
    const map = (r: Ref) => { const n = ids.get(r.num); return n ? `${n} 0 R` : 'null'; };
    const parts: Uint8Array[] = [];
    let off = 0;
    const w = (b: Uint8Array | string) => { const x = typeof b === 'string' ? latin1(b) : b; parts.push(x); off += x.length; };
    w('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
    let total = order.length + 1;
    const ent: [number, number, number][] = [[0, 0, 65535]];
    let batch: [number, string][] = [];
    const flush = () => {
      if (!batch.length) return;
      const n = total++;
      let head = '', body = '';
      batch.forEach(([id, s], i) => { head += `${id} ${body.length} `; body += s + '\n'; ent[id] = [2, n, i]; });
      const z = zlibSync(latin1(head + body), { level: 6 });
      ent[n] = [1, off, 0];
      w(`${n} 0 obj\n<</Type/ObjStm/N ${batch.length}/First ${head.length}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`);
      w(z); w('\nendstream\nendobj\n');
      batch = [];
    };
    for (const n of order) {
      const id = ids.get(n)!, o = replace?.get(n) ?? this.load(n);
      if (o instanceof Stream) {
        let raw = o.raw;
        const d = new Map(o.dict);
        if (!d.has('Filter') && raw.length > 64) {
          const z = zlibSync(raw, { level: 6 });
          if (z.length < raw.length) { raw = z; d.set('Filter', N('FlateDecode')); d.delete('DecodeParms'); }
        }
        d.set('Length', raw.length);
        ent[id] = [1, off, 0];
        w(`${id} 0 obj\n${ser(d, map)}\nstream\n`); w(raw); w('\nendstream\nendobj\n');
      } else {
        batch.push([id, ser(o, map)]);
        if (batch.length >= 200) flush();
      }
    }
    flush();
    const self = total++;
    ent[self] = [1, off, 0];
    const body = new Uint8Array(total * 7), dv = new DataView(body.buffer);
    for (let i = 0; i < total; i++) { const e = ent[i] ?? [0, 0, 0]; body[i * 7] = e[0]; dv.setUint32(i * 7 + 1, e[1]); dv.setUint16(i * 7 + 5, e[2]); }
    const z = zlibSync(body);
    const id = crypto.getRandomValues(new Uint8Array(16));
    const tr = dict({ Type: N('XRef'), Size: total, W: [1, 4, 2], Filter: N('FlateDecode'), Length: z.length, ID: [new PStr(id, true), new PStr(id, true)] });
    const x = off;
    w(`${self} 0 obj\n${ser(tr).slice(0, -2)}/Root ${map(this.root)}${this.info instanceof Ref ? '/Info ' + map(this.info) : ''}>>\nstream\n`);
    w(z); w(`\nendstream\nendobj\nstartxref\n${x}\n%%EOF\n`);
    return concat(parts);
  }
}
