import { init } from '@embedpdf/pdfium';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { Engine, NeedPassword } from './core/engine';

declare const self: DedicatedWorkerGlobalScope;
const base = new URL(import.meta.env.BASE_URL === './' ? '../' : import.meta.env.BASE_URL, import.meta.url);
const ready = (async () => {
  const r = await fetch(wasmUrl);
  if (!r.ok) throw new Error('The PDF engine couldn’t be loaded. Check your connection and reload.');
  const p = await init({ wasmBinary: await r.arrayBuffer() });
  return new Engine(p, async (key, quick) => {
    // Nothing else can be done meanwhile, so a connection that hangs must not hold it up for long.
    const get = async () => { const stop = new AbortController(), tm = setTimeout(() => stop.abort(), 15000);
    try {
      const f = await fetch(new URL(`fonts/${key}.ttf`, base), { signal: stop.signal });
      if (!f.ok) throw new Error();
      return new Uint8Array(await f.arrayBuffer());
    } catch { throw new Error('This font isn’t on your device yet. Connect to the internet once to get it.'); } finally { clearTimeout(tm); } };
    // Where another font can do for now, this one goes on loading for the next time.
    const f = get();
    return quick ? Promise.race([f, new Promise<never>((_, no) => setTimeout(() => no(new Error()), 2500))]) : f;
  }, async (rgb, w, h, quality) => {
    if (typeof OffscreenCanvas === 'undefined') return null;
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    if (!g) return null;
    const d = g.createImageData(w, h), o = d.data;
    for (let i = 0, k = 0; k < rgb.length; i += 4, k += 3) { o[i] = rgb[k]; o[i + 1] = rgb[k + 1]; o[i + 2] = rgb[k + 2]; o[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  });
})();
ready.catch(() => {});

type Msg = { id: number; m: string; a: unknown[]; pr: number };
const queue: Msg[] = [];
let busy = false, due = false;
const ch = new MessageChannel();
/** Start the next job once every message that has already arrived is in the queue, so that priorities and cancellations count. */
const wake = () => { if (!busy && !due && queue.length) { due = true; ch.port2.postMessage(0); } };
const buffers = (o: unknown, out: Transferable[] = []): Transferable[] => {
  if (o instanceof Uint8Array || o instanceof Uint8ClampedArray) { if (o.byteLength === o.buffer.byteLength) out.push(o.buffer as ArrayBuffer); }
  else if (o && typeof o === 'object' && !Array.isArray(o)) for (const v of Object.values(o)) if (v && typeof v === 'object') buffers(v, out);
  return out;
};
const pump = async () => {
  due = false;
  if (!queue.length) return;
  busy = true;
  // Edits (0) always run in order and before renders (1) and thumbnails (2).
  let i = 0;
  for (let k = 1; k < queue.length; k++) if (queue[k].pr < queue[i].pr) i = k;
  const { id, m, a } = queue.splice(i, 1)[0];
  try {
    const e = (await ready) as unknown as Record<string, (...x: unknown[]) => unknown>;
    const r = m === 'ready' ? true : m === 'hasClip' ? e.hasClip : await e[m](...a);
    self.postMessage({ id, r }, buffers(r));
  } catch (x) {
    const e = x as Error;
    self.postMessage({ id, e: e.message || String(e), pw: x instanceof NeedPassword ? { kind: x.kind, wrong: x.wrong } : undefined });
  }
  busy = false;
  wake();
};
ch.port1.onmessage = () => void pump();
self.onmessage = (ev: MessageEvent) => {
  const d = ev.data as Msg & { cancel?: number };
  if (d.cancel !== undefined) {
    const i = queue.findIndex((q) => q.id === d.cancel);
    if (i >= 0) { queue.splice(i, 1); self.postMessage({ id: d.cancel, e: 'cancelled' }); }
    return;
  }
  queue.push(d);
  wake();
};
