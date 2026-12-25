import type { ImageData2 } from '../core/engine';

/** Read what we need from a JPEG header, so ordinary photos can be embedded as they are. */
const jpegInfo = (b: Uint8Array) => {
  const dv = new DataView(b.buffer, b.byteOffset, b.length);
  let p = 2, orient = 1;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1], len = dv.getUint16(p + 2);
    if (m === 0xe1 && dv.getUint32(p + 4) === 0x45786966) {
      const t = p + 10, le = dv.getUint16(t) === 0x4949, ifd = t + dv.getUint32(t + 4, le);
      for (let i = 0, n = dv.getUint16(ifd, le); i < n && ifd + 14 + i * 12 < b.length; i++) if (dv.getUint16(ifd + 2 + i * 12, le) === 0x112) orient = dv.getUint16(ifd + 10 + i * 12, le);
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: dv.getUint16(p + 5), w: dv.getUint16(p + 7), n: b[p + 9], bits: b[p + 4], orient };
    p += 2 + len;
  }
  return null;
};
export const readImage = async (f: Blob): Promise<ImageData2> => {
  const b = new Uint8Array(await f.arrayBuffer()), isJpeg = b[0] === 0xff && b[1] === 0xd8;
  if (isJpeg) {
    let j = null;
    try { j = jpegInfo(b); } catch { /* decode below */ }
    if (j && j.orient === 1 && j.bits === 8 && (j.n === 1 || j.n === 3)) return { w: j.w, h: j.h, jpeg: b, gray: j.n === 1 };
  }
  const url = URL.createObjectURL(f.type ? f : new Blob([b as BlobPart], { type: 'image/png' })), img = new Image();
  try { img.src = url; await img.decode(); } catch { throw new Error('This image format isn’t supported by your browser.'); } finally { URL.revokeObjectURL(url); }
  let w = img.naturalWidth || 600, h = img.naturalHeight || 600;
  const k = Math.min(1, Math.sqrt(24e6 / (w * h)));
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  if (isJpeg) {
    const o = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
    if (o) return { w, h, jpeg: new Uint8Array(await o.arrayBuffer()) };
  }
  const d = g.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3), alpha = new Uint8Array(w * h);
  let clear = false;
  for (let i = 0, p = 0; i < d.length; i += 4) { rgb[p++] = d[i]; rgb[p++] = d[i + 1]; rgb[p++] = d[i + 2]; alpha[i >> 2] = d[i + 3]; if (d[i + 3] !== 255) clear = true; }
  return { w, h, rgb, alpha: clear ? alpha : undefined };
};
export const IMG = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,image/avif';
