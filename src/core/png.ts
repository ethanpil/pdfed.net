// Writes pictures as PNG files.
import { zlibSync } from 'fflate';

const TABLE = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
const crc = (b: Uint8Array) => { let c = -1; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const part = (type: string, data: Uint8Array) => {
  const b = new Uint8Array(data.length + 12), v = new DataView(b.buffer);
  v.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
  b.set(data, 8); v.setUint32(8 + data.length, crc(b.subarray(4, 8 + data.length)));
  return b;
};
/** The browser's own is several times as fast. */
const pack = async (b: Uint8Array) => (typeof CompressionStream === 'undefined' ? zlibSync(b, { level: 6 }) : new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()));

/** `px` has four bytes for each pixel, of which colors and transparency are only written if there are any. */
export const png = async (px: Uint8Array, w: number, h: number): Promise<Uint8Array> => {
  let gray = true, solid = true;
  for (let i = 0; i < px.length && (gray || solid); i += 4) { if (px[i] !== px[i + 1] || px[i] !== px[i + 2]) gray = false; if (px[i + 3] !== 255) solid = false; }
  const use = [...(gray ? [0] : [0, 1, 2]), ...(solid ? [] : [3])], n = use.length, len = w * n, out = new Uint8Array((len + 1) * h);
  let was = new Uint8Array(len), row = new Uint8Array(len);
  const tries = [0, 1, 2, 4].map((f) => ({ f, d: new Uint8Array(len) }));
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w * 4, o = 0; x < w; x++, i += 4) for (const k of use) row[o++] = px[i + k];
    let best = tries[0], low = Infinity;
    for (const t of tries) {
      const { f, d } = t;
      let sum = 0;
      for (let i = 0; i < len && sum < low; i++) {
        const a = i < n ? 0 : row[i - n], b = was[i];
        let p = 0;
        if (f === 1) p = a; else if (f === 2) p = b;
        else if (f === 4) { const c = i < n ? 0 : was[i - n], q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const v = (d[i] = row[i] - p); sum += v < 128 ? v : 256 - v;
      }
      if (sum < low) { low = sum; best = t; }
    }
    out[y * (len + 1)] = best.f; out.set(best.d, y * (len + 1) + 1);
    [was, row] = [row, was];
  }
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, w); v.setUint32(4, h); head[8] = 8; head[9] = (gray ? 0 : 2) + (solid ? 0 : 4);
  const all = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), part('IHDR', head), part('IDAT', await pack(out)), part('IEND', new Uint8Array())];
  const b = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let at = 0;
  for (const x of all) { b.set(x, at); at += x.length; }
  return b;
};
