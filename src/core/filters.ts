import { Inflate, unzlibSync } from 'fflate';
import { isDict, Name, type Dict, type Obj, type Stream } from './cos';

type Get = (o: Obj | undefined) => Obj;

const inflate = (b: Uint8Array): Uint8Array => {
  try { return unzlibSync(b); } catch { /* fall through to a tolerant pass */ }
  const out: Uint8Array[] = [];
  let n = 0;
  try {
    const inf = new Inflate((c) => { out.push(c); n += c.length; });
    // Never marked as the last piece: some programs leave out the end of the data, and then nothing of that piece would come out.
    for (let i = 2; i < b.length; i += 512) inf.push(b.subarray(i, i + 512));
  } catch { /* keep what was decoded */ }
  const r = new Uint8Array(n);
  n = 0;
  for (const c of out) { r.set(c, n); n += c.length; }
  return r;
};

const lzw = (b: Uint8Array, early: number): Uint8Array => {
  const out: number[] = [];
  let table: number[][] = [], bits = 9, acc = 0, nb = 0, prev: number[] | null = null;
  const reset = () => { table = []; for (let i = 0; i < 256; i++) table.push([i]); table.push([], []); bits = 9; prev = null; };
  reset();
  for (const c of b) {
    acc = ((acc << 8) | c) & 0xffffff; nb += 8;
    if (nb < bits) continue;
    const code = (acc >> (nb - bits)) & ((1 << bits) - 1);
    nb -= bits;
    if (code === 256) { reset(); continue; }
    if (code === 257) break;
    let e: number[] | undefined = table[code];
    if (!e) { if (!prev) break; e = [...prev, (prev as number[])[0]]; }
    for (const x of e) out.push(x);
    if (prev) table.push([...(prev as number[]), e[0]]);
    prev = e;
    const s = table.length + early;
    bits = s >= 2048 ? 12 : s >= 1024 ? 11 : s >= 512 ? 10 : 9;
  }
  return Uint8Array.from(out);
};

const a85 = (b: Uint8Array): Uint8Array => {
  const out: number[] = [];
  let t: number[] = [];
  for (const c of b) {
    if (c === 0x7e) break;
    if (c === 0x7a && !t.length) { out.push(0, 0, 0, 0); continue; }
    if (c < 33 || c > 117) continue;
    t.push(c - 33);
    if (t.length === 5) {
      const v = t.reduce((a, x) => a * 85 + x, 0);
      out.push((v / 16777216) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
      t = [];
    }
  }
  if (t.length > 1) {
    const n = t.length;
    while (t.length < 5) t.push(84);
    const v = t.reduce((a, x) => a * 85 + x, 0);
    out.push(...[(v / 16777216) & 255, (v >> 16) & 255, (v >> 8) & 255].slice(0, n - 1));
  }
  return Uint8Array.from(out);
};

const ahex = (b: Uint8Array): Uint8Array => {
  let s = '';
  for (const c of b) { if (c === 0x3e) break; const h = String.fromCharCode(c); if (/[0-9a-f]/i.test(h)) s += h; }
  if (s.length & 1) s += '0';
  return Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.substr(i * 2, 2), 16));
};

const rle = (b: Uint8Array): Uint8Array => {
  const out: number[] = [];
  for (let i = 0; i < b.length;) {
    const n = b[i++];
    if (n === 128) break;
    if (n < 128) { for (let k = 0; k <= n; k++) out.push(b[i++]); }
    else { const v = b[i++]; for (let k = 0; k < 257 - n; k++) out.push(v); }
  }
  return Uint8Array.from(out);
};

const predictor = (d: Uint8Array, p: Dict, get: Get): Uint8Array => {
  const n = (k: string, v: number) => { const x = get(p.get(k)); return typeof x === 'number' ? x : v; };
  const pr = n('Predictor', 1);
  if (pr < 2) return d;
  const colors = n('Colors', 1), bpc = n('BitsPerComponent', 8), cols = n('Columns', 1);
  const bpp = Math.max(1, (colors * bpc) >> 3), row = (colors * bpc * cols + 7) >> 3;
  if (pr === 2) {
    const o = d.slice();
    if (bpc === 8) for (let i = 0; i < o.length; i++) if (i % row >= bpp) o[i] += o[i - bpp];
    return o;
  }
  const rows = Math.ceil(d.length / (row + 1)), o = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const ft = d[r * (row + 1)], src = r * (row + 1) + 1, dst = r * row;
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? o[dst + i - bpp] : 0, b = r ? o[dst + i - row] : 0, c = r && i >= bpp ? o[dst + i - row - bpp] : 0;
      let v = d[src + i] ?? 0;
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      o[dst + i] = v;
    }
  }
  return o;
};

export const decodeStream = (s: Stream, get: Get): Uint8Array => {
  const f = get(s.dict.get('Filter') ?? s.dict.get('F')), dp = get(s.dict.get('DecodeParms') ?? s.dict.get('DP'));
  const fs = Array.isArray(f) ? f.map(get) : f ? [f] : [], ps = Array.isArray(dp) ? dp.map(get) : [dp];
  let d = s.raw;
  fs.forEach((x, i) => {
    const n = x instanceof Name ? x.name : '', p = ps[i];
    if (n === 'FlateDecode' || n === 'Fl') d = inflate(d);
    else if (n === 'LZWDecode' || n === 'LZW') { const e = isDict(p) ? get(p.get('EarlyChange')) : 1; d = lzw(d, e === 0 ? 0 : 1); }
    else if (n === 'ASCII85Decode' || n === 'A85') d = a85(d);
    else if (n === 'ASCIIHexDecode' || n === 'AHx') d = ahex(d);
    else if (n === 'RunLengthDecode' || n === 'RL') d = rle(d);
    else return;
    if (isDict(p) && /^(Fl|LZW)/.test(n)) d = predictor(d, p, get);
  });
  return d;
};
