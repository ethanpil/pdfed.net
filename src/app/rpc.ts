import type { Engine } from '../core/engine';

const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
type Reply = { id: number; r?: unknown; e?: string; pw?: { kind: 'user' | 'owner'; wrong: boolean } };
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
let seq = 0;
export class PasswordError extends Error { constructor(readonly kind: 'user' | 'owner', readonly wrong: boolean) { super('password'); } }
worker.onmessage = (ev: MessageEvent<Reply>) => {
  const { id, r, e, pw } = ev.data, w = waiting.get(id);
  waiting.delete(id);
  if (!w) return;
  if (e === undefined) w.ok(r);
  else w.no(pw ? new PasswordError(pw.kind, pw.wrong) : new Error(e));
};
worker.onerror = (e) => { for (const w of waiting.values()) w.no(new Error(e.message || 'The PDF engine stopped working. Please reload.')); waiting.clear(); };

type Fn = (...a: never[]) => unknown;
type Api = { [K in keyof Engine]: Engine[K] extends Fn ? (...a: Parameters<Engine[K]>) => Promise<Awaited<ReturnType<Engine[K]>>> & { cancel: () => void } : never };
const make = (pr: number) => new Proxy({} as Api, {
  get: (_, m: string) => (...a: unknown[]) => {
    const id = ++seq;
    const p = new Promise((ok, no) => {
      waiting.set(id, { ok, no });
      const tr = m === 'open' || m === 'insertFile' ? a.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => x.buffer as ArrayBuffer) : [];
      worker.postMessage({ id, m, a, pr }, tr);
    });
    return Object.assign(p, { cancel: () => worker.postMessage({ cancel: id }) });
  },
});
/** Edits run first, then page renders, then background work. */
export const api = make(0), renderApi = make(1), idleApi = make(2);
