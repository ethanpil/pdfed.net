import fs from 'node:fs';
import { init } from '@embedpdf/pdfium';
import { Engine } from '../src/core/engine';
export const makeEngine = async (has: (face: string) => boolean = () => true) => {
  const w = fs.readFileSync('node_modules/@embedpdf/pdfium/dist/pdfium.wasm');
  const p = await init({ wasmBinary: w.buffer.slice(w.byteOffset, w.byteOffset + w.length) as ArrayBuffer });
  return new Engine(p, async (k) => { if (!has(k)) throw new Error('offline'); return new Uint8Array(fs.readFileSync(`public/fonts/${k}.ttf`)); });
};
/** Share of pixels that visibly differ, and the largest difference. */
export const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) n++;
  return n / (a.length / 4);
};
