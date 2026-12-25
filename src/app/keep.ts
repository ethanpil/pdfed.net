// What stays in this browser between visits: copies of unsaved work, and the files opened last.
import { app, busy, emit, on, store, type Tab } from './app';
import { btn, dialog, field, h, icon, redraw, toast } from './dom';
import { typing } from './fields';
import { boxDraft } from './notes';
import { idleApi } from './rpc';
import { enders, text } from './view';

type Entry = { id: string; name: string; time: number; size: number; handle?: FileSystemFileHandle };
type Draft = Entry & { /** The window it is open in. */ win: string; /** For files that had a password: what it takes to read the copy with it. */ lock?: { salt: Uint8Array; iv: Uint8Array } };
type Stores = 'drafts' | 'recent' | 'files';
type Open = { file: (f: File, handle?: FileSystemFileHandle) => Promise<boolean>; draft: (bytes: Uint8Array, d: Draft, pw?: string) => Promise<Tab> };
const MOST = 10, COPY = 50e6, COPIES = 200e6;

let db: Promise<IDBDatabase> | null = null;
const base = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('pdfed', 1);
  r.onupgradeneeded = () => { for (const s of ['drafts', 'recent']) r.result.createObjectStore(s, { keyPath: 'id' }); r.result.createObjectStore('files'); };
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); db = null; }; d.onclose = () => { db = null; }; ok(d); };
  r.onerror = () => no(r.error);
}).catch((e) => { db = null; throw e; }));
/** Runs requests in one go: all of them count, or none. */
const run = async <T>(names: Stores[], mode: IDBTransactionMode, f: (s: (n: Stores) => IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
  const x = (await base()).transaction(names, mode), r = f((n) => x.objectStore(n));
  return new Promise((ok, no) => { x.oncomplete = () => ok(r ? r.result : undefined); x.onabort = x.onerror = () => no(x.error ?? new Error('Storage failed')); });
};
const all = async <T>(n: Stores): Promise<T[]> => (await run<T[]>([n], 'readonly', (s) => s(n).getAll() as IDBRequest<T[]>)) ?? [];
const bytesOf = (id: string) => run<Uint8Array>(['files'], 'readonly', (s) => s('files').get(id) as IDBRequest<Uint8Array>);
const put = (n: 'drafts' | 'recent', e: Entry, bytes?: Uint8Array | null) => run([n, 'files'], 'readwrite', (s) => { s(n).put(e); if (bytes) s('files').put(bytes, e.id); else if (bytes === null) s('files').delete(e.id); });
const drop = (n: 'drafts' | 'recent', ids: string[]) => run([n, 'files'], 'readwrite', (s) => { for (const i of ids) { s(n).delete(i); s('files').delete(i); } });

export const keeping = () => store('remember') !== '0';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---- unsaved work
const keyOf = async (pw: string, salt: Uint8Array) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 300000 }, await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
/** What had a password is only kept in a form that takes the same password to read. */
const locked = async (b: Uint8Array, pw: string) => {
  const lock = { salt: crypto.getRandomValues(new Uint8Array(16)), iv: crypto.getRandomValues(new Uint8Array(12)) };
  return { lock, bytes: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: lock.iv }, await keyOf(pw, lock.salt), b as BufferSource)) };
};
const unlocked = async (b: Uint8Array, d: Draft): Promise<{ bytes: Uint8Array; pw?: string } | null> => {
  for (let again = false; d.lock; again = true) {
    const r = await dialog('This PDF is locked', [h('p', null, again ? 'That password didn’t work. Try again.' : `Enter the password that ${d.name} was opened with.`), field('Password', h('input', { type: 'password', name: 'pw', autocomplete: 'off', required: true }))], 'Open'), { pw } = r?.data ?? {};
    if (!pw) return null;
    try { return { bytes: new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.lock.iv as BufferSource }, await keyOf(pw, d.lock.salt), b as BufferSource)), pw }; } catch { /* wrong password */ }
  }
  return { bytes: b };
};
const win = newId();
// The browser lets go of this when the window is closed or crashes, so others can tell whose work was left behind.
if (navigator.locks) void navigator.locks.request(`pdfed-${win}`, () => new Promise(() => {})).catch(() => {});
const alive = async (): Promise<Set<string>> => new Set([win, ...((await navigator.locks?.query())?.held ?? []).map((l) => (l.name ?? '').replace(/^pdfed-/, ''))]);
/** Work that no open window has any more. */
const left = async (): Promise<Draft[]> => { const [d, a] = await Promise.all([all<Draft>('drafts'), alive()]); return d.filter((x) => !a.has(x.win)).sort((x, y) => y.time - x.time); };

/** What was last kept of each open file. */
const kept = new Map<Tab, { id: string; info: unknown; st: unknown }>();
let timer = 0, due = Infinity, going: Promise<void> | null = null, rest = 0, warned = false;
/** What is still being typed: the text on the page, or the words in a comment. */
const half = (t: Tab): unknown => (text?.t === t ? text.st : boxDraft(t)?.spec.text ?? null);
const stale = (t: Tab) => { const k = kept.get(t), st = half(t); return (t === app.cur && typing()) || ((t.info.dirty || st) && (!k || k.info !== t.info || k.st !== st)); };
const keepOne = async (t: Tab) => {
  // What is typed in a form goes into it first.
  if (t === app.cur && typing()) { for (const f of enders) f(); await busy(); }
  const { info } = t, st = half(t), box = boxDraft(t), was = kept.get(t), id = was?.id ?? newId(), t0 = performance.now();
  const bytes = await idleApi.draft(info.id, box);
  rest = Math.max(rest, performance.now() + (performance.now() - t0) * 15);
  if (!app.tabs.includes(t) || !keeping()) return;
  if (!bytes) { if (was && !t.info.dirty) await letGo(t); else kept.set(t, { id, info, st }); return; }
  const x = t.pw ? await locked(bytes, t.pw) : { bytes, lock: undefined };
  kept.set(t, { id, info, st });
  await put('drafts', { id, win, name: t.name, time: Date.now(), size: bytes.length, handle: t.handle, lock: x.lock } as Draft, x.bytes);
  // Saved or closed meanwhile
  if (!app.tabs.includes(t) || (!t.info.dirty && half(t) === null) || !keeping()) { kept.delete(t); await drop('drafts', [id]); }
};
const sweep = async () => {
  timer = 0; due = Infinity;
  if (going) { await going; return plan(); }
  going = (async () => {
    for (const t of [...app.tabs]) if (stale(t)) {
      try { await keepOne(t); } catch (e) {
        if (!app.tabs.includes(t)) continue;
        kept.set(t, { id: kept.get(t)?.id ?? newId(), info: t.info, st: half(t) });
        if (!warned) { warned = true; console.warn(e); toast('Your browser couldn’t keep a recovery copy of this file. Save it often.', 'error'); }
      }
    } else if (kept.has(t) && !t.info.dirty && half(t) === null) await letGo(t).catch(() => {});
  })();
  try { await going; } finally { going = null; }
};
/** Waits for a pause in the work, but not for long. Large files take a while to write, so they get longer breaks. */
const plan = () => {
  if (!keeping() || !app.tabs.some((t) => stale(t) || (kept.has(t) && !t.info.dirty))) return;
  const now = performance.now();
  due = Math.min(due, Math.max(now + 15000, rest));
  clearTimeout(timer);
  timer = window.setTimeout(() => void sweep(), Math.max(0, Math.min(due, Math.max(now + 1500, rest)) - now));
};
on(['doc', 'text', 'tabs', 'typed'], plan);
// Another window was told to stop keeping things, which goes for the copies of this one too.
window.addEventListener('storage', (e) => { if (e.key === 'remember' && !keeping()) for (const t of [...kept.keys()]) void letGo(t).catch(() => {}); });
document.addEventListener('visibilitychange', () => { if (document.hidden && timer) { clearTimeout(timer); void sweep(); } });
/** Forgets the copy of a file that was saved or closed. */
export const letGo = async (t: Tab) => { const k = kept.get(t); kept.delete(t); if (k) await drop('drafts', [k.id]); };

// ---- files opened last
export const remember = async (name: string, bytes: () => Promise<Uint8Array>, size: number, handle?: FileSystemFileHandle) => {
  if (!keeping()) return;
  try {
    const list = (await all<Entry>('recent')).sort((a, b) => b.time - a.time), old: Entry[] = [];
    // Without a way back to the file on disk, a copy is kept instead.
    for (const e of list) if (handle && e.handle ? await handle.isSameEntry(e.handle) : !handle && !e.handle && e.name === name) old.push(e);
    const rest = list.filter((e) => !old.includes(e));
    if (!handle && size > COPY) { await drop('recent', old.map((e) => e.id)); return; }
    let sum = handle ? 0 : size;
    const gone = [...rest.splice(MOST - 1), ...rest.filter((e) => !e.handle && (sum += e.size) > COPIES), ...old];
    const e: Entry = { id: newId(), name, time: Date.now(), size, handle };
    const b = handle ? null : await bytes();
    if (!keeping()) return;
    // In one go, so that nothing is forgotten if there is no room for the new one.
    await run(['recent', 'files'], 'readwrite', (s) => { for (const { id } of gone) { s('recent').delete(id); s('files').delete(id); } s('recent').put(e); if (b) s('files').put(b, e.id); });
  } catch { /* the list is only a convenience */ }
  void draw();
};

// ---- the lists
let open: Open;
const when = (t: number) => { const d = new Date(t), today = d.toDateString() === new Date().toDateString(); return d.toLocaleString([], today ? { hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
let acting = false;
const act = (f: () => Promise<unknown>) => async (e: Event) => { if (acting) return; acting = true; const d = (e.currentTarget as Element).closest('dialog'); try { await f(); } catch (x) { toast((x as Error).message, 'error'); } finally { acting = false; } d?.close(); void draw(); };
/** Hands a copy to a window, if it may have it. */
const claim = async (id: string, may: (d: Draft) => boolean, to: string) => {
  let got = false;
  await run(['drafts'], 'readwrite', (s) => { const o = s('drafts'), q = o.get(id) as IDBRequest<Draft | undefined>; q.onsuccess = () => { if (q.result && may(q.result)) { got = true; o.put({ ...q.result, win: to }); } }; });
  return got;
};
const restore = async (d: Draft) => {
  // Taken over first and in one step, so that it can't be opened twice.
  const others = await alive(), own = await claim(d.id, (x) => !others.has(x.win), win);
  if (!own) throw new Error('This file is already open, or its copy is gone.');
  let t: Tab | null = null;
  try {
    const b = await bytesOf(d.id), x = b && (await unlocked(b, d));
    if (!b) { await drop('drafts', [d.id]); throw new Error('This copy is gone.'); }
    if (x) { t = await open.draft(x.bytes, d, x.pw); kept.set(t, { id: d.id, info: t.info, st: null }); }
  } finally { if (!t) await claim(d.id, () => true, d.win); }
};
const reopen = async (e: Entry) => {
  if (!e.handle) { const b = await bytesOf(e.id); if (!b) { await drop('recent', [e.id]); throw new Error('This copy is gone.'); } await open.file(new File([b as BlobPart], e.name, { type: 'application/pdf' })); return; }
  const x = e.handle as FileSystemFileHandle & { requestPermission?: (o: { mode: string }) => Promise<string> };
  if (x.requestPermission && (await x.requestPermission({ mode: 'read' })) !== 'granted') { toast('Not opened. Your browser needs permission to read this file.', 'error'); return; }
  let f: File;
  try { f = await x.getFile(); } catch (err) { if ((err as Error).name !== 'NotFoundError') throw err; await drop('recent', [e.id]); throw new Error(`${e.name} was moved or deleted.`); }
  await open.file(f, e.handle);
};
const row = (e: Entry, what: string, run: () => Promise<unknown>, off: string, forget: () => Promise<unknown>, again: () => void) => h('div', { class: 'kf' },
  h('button', { type: 'button', title: what, onclick: act(run) }, icon('new'), h('span', null, e.name), h('small', null, when(e.time))),
  btn('trash', `${off} ${e.name}`, async () => { await forget().catch((x: Error) => toast(x.message, 'error')); again(); }));
const unsaved = (l: Draft[], again: () => void) => [h('p', { class: 'hint' }, 'These changes weren’t saved when PDFed was last closed.'),
  ...l.map((d) => row(d, `Recover ${d.name}`, () => restore(d), 'Discard', async () => { const r = await dialog(`Discard changes to ${d.name}?`, [h('p', null, 'This can’t be undone.')], 'Discard', { danger: true }); if (r) await drop('drafts', [d.id]); }, again))];
const recents = (l: Entry[], again: () => void) => [...l.map((e) => row(e, `Open ${e.name}`, () => reopen(e), 'Forget', () => drop('recent', [e.id]), again)),
  h('p', { class: 'hint' }, l.some((e) => !e.handle) ? 'This list and copies of these files are kept in this browser only. ' : 'This list is kept in this browser only. ', h('button', { type: 'button', class: 'link', onclick: async () => { await drop('recent', l.map((e) => e.id)).catch(() => {}); again(); } }, 'Clear the list'))];

const spot = h('div', { class: 'kept' });
let turn = 0, seen = '';
const draw = async () => {
  const n = ++turn;
  let d: Draft[] = [], r: Entry[] = [];
  try { d = await left(); if (keeping()) r = (await all<Entry>('recent')).sort((a, b) => b.time - a.time); } catch { /* no storage, no lists */ }
  if (n !== turn) return d.length;
  // The same list isn't drawn again, as someone may just be pressing on it.
  const now = JSON.stringify([d, r].map((l) => l.map((e) => [e.id, e.name, e.time])));
  if (now === seen) return d.length;
  seen = now;
  redraw(spot, ...(d.length ? [h('h2', null, 'Recover unsaved work'), ...unsaved(d, draw)] : []), ...(r.length ? [h('h2', null, 'Recent files'), ...recents(r, draw)] : []));
  return d.length;
};
/** Shows one of the lists in a window of its own. */
const listDialog = async (title: string, make: (again: () => void) => Promise<(Node | string)[]>, none: string) => {
  const el = h('div', { class: 'kept' }), again = async () => { const l = await make(again); redraw(el, ...(l.length ? l : [h('p', { class: 'hint' }, none)])); void draw(); };
  try { await again(); } catch { toast('Your browser doesn’t allow this page to store anything.', 'error'); return; }
  await dialog(title, [el], 'Close', { only: true });
};
export const recentDialog = () => listDialog('Recent files', async (again) => { const l = (await all<Entry>('recent')).sort((a, b) => b.time - a.time); return l.length ? recents(l, again) : []; }, keeping() ? 'Files you open show up here.' : 'Files aren’t being remembered. You can turn this on in the File menu.');
export const recoverDialog = () => listDialog('Recover unsaved work', async (again) => { const l = await left(); return l.length ? unsaved(l, again) : []; }, 'There’s no unsaved work from earlier.');
/** Turns keeping things in the browser on or off. Off also forgets what is there. */
export const setKeeping = async (v: boolean) => {
  try {
    const l = v ? [] : await left();
    if (l.length && !(await dialog('Discard unsaved work?', [h('p', null, `Unsaved changes to ${l.map((d) => d.name).join(', ')} are still waiting to be recovered. They’ll be discarded too.`)], 'Discard', { danger: true }))) return;
    store('remember', v ? '1' : '0');
    if (!v) { kept.clear(); await going; const a = await alive(); a.delete(win); await drop('drafts', (await all<Draft>('drafts')).filter((d) => !a.has(d.win)).map((d) => d.id)); await drop('recent', (await all<Entry>('recent')).map((e) => e.id)); }
    toast(v ? 'Recent files and unsaved work are now kept in this browser.' : 'Nothing is kept in this browser any more. Save your work often.');
    emit('doc');
  } catch { toast('Your browser doesn’t allow this page to store anything.', 'error'); }
  void draw();
};
/** Puts the lists on the start screen. */
export const startKeep = (o: Open) => {
  open = o;
  void draw().then((n) => { if (n && app.cur) toast('There’s unsaved work from earlier. Find it in the File menu.'); });
  on(['tabs'], () => { if (!app.cur) void draw(); });
  window.addEventListener('focus', () => { if (!app.cur) void draw(); });
  return spot;
};
/** After a file was written in full. */
export const wasSaved = (t: Tab, blob: Blob) => { if (!t.info.dirty) void letGo(t).catch(() => {}); if (!t.pw || t.handle) void remember(t.name, async () => new Uint8Array(await blob.arrayBuffer()), blob.size, t.handle); };
