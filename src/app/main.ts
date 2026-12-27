import '../style.css';
import type { DocInfo, EditResult, TextOp } from '../core/engine';
import { allFaces } from '../core/families';
import { matches } from '../core/read';
import type { Mat } from '../core/geom';
import { app, busy, cached, edit, emit, getContent, noSel, on, pageNo, settle, settled, store, type Tab, type Tool } from './app';
import { cmd, register } from './commands';
import { $, btn, closeMenu, dialog, field, forFingers, h, icon, menuOpen, pickFiles, redraw, s, showMenu, site, toast, type MenuItem } from './dom';
import { firstField, typing } from './fields';
import './headers';
import { boxOpen, toBox } from './notes';
import { download, fromImages, organize, organizing, sizeFields, sizeOf, startFiles } from './files';
import { IMG, readImage } from './images';
import { keeping, letGo, recentDialog, recoverDialog, remember, setKeeping, startKeep, wasSaved } from './keep';
import { pageKeys, pickedPages, toolKeys } from './panels';
import { markPicked, pickAll, picked, pickedWords, unpickText } from './pick';
import { checkMarks, redactSpec } from './redact';
import { api, idleApi, PasswordError } from './rpc';
import { phone, setSide, sideOpen, startPhone } from './compact';
import { drawStats, stats } from './stats';
import { clearGuides, hasGuides, locked, lockGuides, rulers, setRulers } from './rulers';
import './touch';
import { GITHUB, REPO } from '../repo';
import { applyT, beginText, confirmCrop, crop, cropSelected, endCrop, endText, finishText, fit, goPage, insert, overlay, pageSize, pickedText, pickWord, reveal, rotateBy, selBox, selectAllText, selectAt, setFinds, setTool, setZoom, showSel, showTab, spot, startCrop, text, textSpot, toText } from './view';

const mac = /Mac|iP/.test(navigator.platform), C = mac ? '⌘' : 'Ctrl+', S = mac ? '⇧' : 'Shift+', A = mac ? '⌥' : 'Alt+';
const id = () => app.cur!.info.id;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : w.endsWith('ch') ? 'es' : 's'}`;

// ---- opening and saving
const withPassword = async <T>(name: string, f: (pw: string) => Promise<T>): Promise<T | null> => {
  for (let pw = '', asked = ''; ;) {
    try { return await f(pw); } catch (e) {
      if (!(e instanceof PasswordError)) throw e;
      // The password that opens a file can be right and still not allow editing it.
      const wrong = e.wrong && !(asked === 'user' && e.kind === 'owner');
      asked = e.kind;
      const r = await dialog(e.kind === 'user' ? 'This PDF is locked' : 'Editing is restricted', [
        h('p', null, wrong ? 'That password didn’t work. Try again.' : e.kind === 'user' ? `Enter the password for ${name}.` : `The author of ${name} has restricted editing. Enter the permissions password to edit it.`),
        field('Password', h('input', { type: 'password', name: 'pw', autocomplete: 'off', required: true }))], 'Open');
      if (!r) return null;
      pw = r.data.pw;
    }
  }
};
const newTab = (info: DocInfo, name: string, handle?: FileSystemFileHandle, pw?: string, size?: number): Tab => ({ info, name, handle, pw, size, zoom: 1, sx: 0, sy: 0, page: 0, content: new Map(), sel: noSel(), psel: new Set() });
const show = (t: Tab | null) => { endCrop(); app.cur = t; showTab(); emit('tabs', 'doc', 'sel', 'page', 'zoom', 'tool'); };
const addTab = async (t: Tab) => {
  if (app.singleLines) t.info = await api.setSingleLines(t.info.id, true);
  await endText(); // the file in front may have been worked on while this one was loading
  app.tabs.push(t);
  if (app.tool !== 'select') setTool('select');
  show(t);
  fit(innerWidth < 900 ? 'width' : 'page');
  if (app.cur!.zoom < 0.6) fit('width');
  if (t.zoom > 1.5) setZoom(1.5);
  goPage(0);
};
/** What a guide is about is ready to use on the first file opened there. */
let starting = $('#welcome').dataset.start as keyof typeof starts | undefined;
const starts = { text: () => setTool('text'), find: () => find(true), redact: () => setTool('redact'), sign: () => setTool('sign'), organize: () => organize(true) };
/** After everything that was opened together, as each file that is added goes back to the Select tool and closes the find bar. */
const begin = () => { const s = starting; starting = undefined; if (s) void starts[s](); };
const openOne = async (f: File, handle?: FileSystemFileHandle, recent = true): Promise<boolean> => {
  await endText();
  toast(`Opening ${f.name}…`);
  try {
    let used = '';
    const info = await withPassword(f.name, async (pw) => { const r = await api.open(new Uint8Array(await f.arrayBuffer()), pw); used = pw; return r; });
    if (!info) { toast('Not opened.'); return false; }
    await addTab(newTab(info, f.name, handle, used, f.size));
    if (recent) void remember(f.name, async () => new Uint8Array(await f.arrayBuffer()), f.size, handle);
    toast(info.signed ? 'This PDF is digitally signed. Saving changes will invalidate the signature.' : info.wasEncrypted ? 'Unlocked. The copy you save won’t be password protected.' : info.form ? forFingers('This PDF is a form. Click a field to fill it in.') : `Opened ${f.name}`);
    return true;
  } catch (e) { toast((e as Error).message, 'error'); return false; }
};
export const openFile = async (...a: Parameters<typeof openOne>): Promise<boolean> => { const ok = await openOne(...a); if (ok) begin(); return ok; };
const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
type Picker = { showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]>; showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> };
const TYPES = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];
const open = async () => {
  const w = window as unknown as Picker;
  let any = false;
  if (w.showOpenFilePicker) {
    try { for (const x of await w.showOpenFilePicker({ types: TYPES, multiple: true })) any = await openOne(await x.getFile(), x) || any; if (any) begin(); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  for (const f of await pickFiles('.pdf,application/pdf', true)) any = await openOne(f) || any;
  if (any) begin();
};
/** Finishes what is still being typed. False if that didn't work, such as when a font can't be fetched: what was typed is still there then, and mustn't get lost. */
const done = async () => { await finishText(); await busy(); return !boxOpen() && !typing(); };
const save = async (as = false) => {
  const t = app.cur;
  if (!t) return;
  if (!(await done())) { if (app.cur === t) toast('Not saved. What you typed last couldn’t be put on the page.', 'error'); return; }
  if (!(await checkMarks()) || app.cur !== t) return;
  const w = window as unknown as Picker;
  try {
    let hd = as ? undefined : t.handle;
    if (!hd && w.showSaveFilePicker) { try { hd = await w.showSaveFilePicker({ suggestedName: t.name, types: TYPES }); } catch (e) { if ((e as Error).name === 'AbortError') return; } }
    // Edits made while the file is being written must still count as unsaved.
    const [vi, bytes] = await edit(async () => null, true).then(() => Promise.all([api.version(t.info.id), api.save(t.info.id)])), blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
    if (hd) {
      try { const o = await hd.createWritable(); await o.write(blob); await o.close(); t.handle = hd; t.name = hd.name; } catch (e) { if ((e as Error).name === 'NotAllowedError') { toast('Not saved. Your browser needs permission to write to this file.', 'error'); return; } throw e; }
    } else download(blob, t.name);
    t.info = await api.markSaved(t.info.id, vi);
    t.size = blob.size;
    wasSaved(t, blob);
    emit('tabs', 'doc'); toast(hd ? `Saved ${t.name}` : `Downloaded ${t.name}`);
  } catch (e) { toast(`Couldn’t save: ${(e as Error).message}`, 'error'); }
};
/** Whether the system can hand files to other apps, as phones do. */
const shares = (() => { try { return !!navigator.canShare?.({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
/** Hands the file as it is now to another app, chosen by the user in a dialog of the system. */
const share = async () => {
  const t = app.cur;
  if (!t) return;
  if (!(await done())) { if (app.cur === t) toast('What you typed last couldn’t be put on the page.', 'error'); return; }
  if (!(await checkMarks()) || app.cur !== t) return;
  try {
    const bytes = await edit(async () => null, true).then(() => api.save(t.info.id));
    // Browsers refuse names without an ending they know.
    await navigator.share({ files: [new File([bytes as BlobPart], /\.pdf$/i.test(t.name) ? t.name : `${t.name}.pdf`, { type: 'application/pdf' })] });
  } catch (e) { const n = (e as Error).name; if (n !== 'AbortError') toast(n === 'NotAllowedError' ? 'That took too long for your browser. Please try again.' : `Couldn’t share: ${(e as Error).message}`, 'error'); }
};
/** Saves the selected image as a file of its own. */
const exportImage = async () => {
  const t = app.cur, w = window as unknown as Picker;
  if (!t || !(await settled(t, () => t.sel.page)) || app.cur !== t) return;
  const one = oneItem('image'), { page, items: [i] } = t.sel, { id } = t.info;
  if (!one) return;
  try {
    const at = await api.version(id), type = await api.pictureType(id, page, i), mime = type === 'jpg' ? 'image/jpeg' : 'image/png', name = `${t.name.replace(/\.pdf$/i, '')} image.${type}`;
    let hd: FileSystemFileHandle | undefined;
    // The dialog comes first, as browsers only allow it right after a click.
    if (w.showSaveFilePicker) { try { hd = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: type === 'jpg' ? 'JPEG image' : 'PNG image', accept: { [mime]: type === 'jpg' ? ['.jpg', '.jpeg'] : ['.png'] } }] }); } catch (e) { if ((e as Error).name === 'AbortError') return; } }
    toast('Exporting…');
    if ((await api.version(id)) !== at) throw new Error('the page has changed meanwhile. Please try again.');
    const { bytes, less } = await api.pictureFile(id, page, i), blob = new Blob([bytes as BlobPart], { type: mime });
    if (hd) { const o = await hd.createWritable(); await o.write(blob); await o.close(); } else download(blob, name);
    toast(`${hd ? 'Saved' : 'Downloaded'} ${hd?.name ?? name}${one.clipped || less ? '.' : ''}${one.clipped ? ' It includes the parts that were cropped away.' : ''}${less ? ' It was too large to keep every pixel, so it has fewer.' : ''}`);
  } catch (e) { toast(`Couldn’t export the image: ${(e as Error).message}`, 'error'); }
};
const closing = new Set<Tab>();
const closeTab = async (t: Tab) => {
  // Closing can wait on edits or a dialog; a second click meanwhile must not close another tab.
  if (closing.has(t) || !app.tabs.includes(t)) return;
  closing.add(t);
  try { await finishClose(t); } finally { closing.delete(t); }
};
const finishClose = async (t: Tab) => {
  // Finishes open text and fields, and waits for queued edits, so unsaved work is noticed.
  if (!(await done()) && app.cur === t && !(await dialog('Close without what you typed?', [h('p', null, 'The last words you typed couldn’t be put on the page. They will be lost.')], 'Close anyway', { danger: true }))) return;
  if (t.info.dirty) {
    const r = await dialog(`Save changes to ${t.name}?`, [h('p', null, 'If you close without saving, your changes will be lost.')], 'Save', { alt: 'Close without saving' });
    if (!r) return;
    if (r.action === 'ok') { show(t); await save(); if (t.info.dirty) return; }
  }
  void api.close(t.info.id);
  void letGo(t).catch(() => {});
  const i = app.tabs.indexOf(t);
  app.tabs.splice(i, 1);
  if (app.cur === t) show(app.tabs[Math.min(i, app.tabs.length - 1)] ?? null); else emit('tabs');
};
const newDoc = async () => { const r = await dialog('New document', sizeFields(), 'Create'); if (r) await addTab(newTab(await api.create(...sizeOf(r.data)), 'Untitled.pdf')); };

// ---- images
const placeImage = async (f: Blob, at?: { page: number; p: [number, number] } | null) => {
  const t = app.cur;
  if (!t || (at && behind())) return;
  await organize(false);
  try {
    const on = t.info.pages[at?.page ?? t.page].id, im = await readImage(f);
    await busy();
    const n = pageNo(t, on), page = n < 0 ? t.page : n, { box, rot } = t.info.pages[page], [w, q] = pageSize(t, page);
    const s = Math.min(0.75, (w * 0.6) / im.w, (q * 0.6) / im.h), W = im.w * s, H = im.h * s, cx = at?.p[0] ?? (box[0] + box[2]) / 2, cy = at?.p[1] ?? (box[1] + box[3]) / 2;
    const r = (rot * Math.PI) / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r));
    const m: Mat = [W * co, W * si, -H * si, H * co, cx - (W * co - H * si) / 2, cy - (W * si + H * co) / 2];
    setTool('select');
    await edit(() => api.addImage(t.info.id, page, im, m), false, t);
  } catch (e) { toast((e as Error).message, 'error'); }
};
const loadFont = async () => {
  const [f] = await pickFiles('.ttf,font/ttf');
  if (!f) return;
  try { const r = await api.addUserFont(new Uint8Array(await f.arrayBuffer())); if (!app.fonts.some((x) => x.key === r.key)) app.fonts.push(r); toast(`${r.label} added. Pick it from the font list.`); emit('tool', 'text', 'sel'); toText(); } catch (e) { toast((e as Error).message, 'error'); }
};

// ---- selection commands
const sel = () => { const t = app.cur; return t && (t.sel.items.length || t.sel.annots.length) ? t : null; };
const arrange = (how: 'front' | 'back' | 'forward' | 'backward') => { const t = app.cur; showSel(); if (t?.sel.items.length) void edit((d) => api.arrange(d.info.id, t.sel.page, t.sel.items, how)); };
const rot = (d: number) => { showSel(); if (sel()) rotateBy((-d * Math.PI) / 2); };
const del = () => { const t = sel(); showSel(); if (t) void edit((d) => api.remove(d.info.id, t.sel.page, t.sel.items, t.sel.annots)); };
let clipText = '';
/** The browser didn't let us put what was copied on the clipboard, so what is there is older. Until something may have been copied elsewhere. */
let stale = false;
window.addEventListener('blur', () => { stale = false; });
for (const n of ['copy', 'cut']) document.addEventListener(n, () => { if (typingNow()) stale = false; });
const copy = async () => { const t = app.cur; await busy(); if (!t?.sel.items.length) return false; clipText = (await api.copy(t.info.id, t.sel.page, t.sel.items)) || 'PDFed object'; try { await navigator.clipboard.writeText(clipText); stale = false; } catch { stale = true; /* internal clipboard still works */ } return true; };
/** Comments can't be copied, so cutting leaves them where they are. */
const cut = async () => { const t = app.cur; showSel(); if (t && (await copy())) void edit((d) => api.remove(d.info.id, t.sel.page, t.sel.items, [])); };
/** The pages are shown side by side, so nobody could see where something would go. */
const behind = () => { if (organizing()) toast('Choose Done to get back to the page first.'); return organizing(); };
/** Onto the page in view, also when what was copied is still selected on another one. */
const paste = () => { const t = app.cur; if (!t || behind()) return; const on = t.info.pages[t.page].id; if (app.tool !== 'select') setTool('select'); void edit((d) => { const p = pageNo(d, on); return api.paste(d.info.id, p < 0 ? d.page : p); }); };
/** Copies the text that is selected for reading. */
const copyText = async () => {
  const v = await pickedWords();
  if (!v) { toast('There is no text to copy here. If this is a scan, its words are part of the picture.'); return; }
  try { await navigator.clipboard.writeText(v); stale = false; toast('Copied.'); } catch { toast(`Your browser didn’t allow that. Press ${C}C instead.`, 'error'); }
};
/** Cut or copy from the toolbar and the Edit menu, which also work on the words picked while editing text. */
const clip = async (away: boolean) => {
  if (picked && !text) return copyText();
  if (!text) return void (await (away ? cut() : copy()));
  const v = pickedText();
  if (!v) return;
  try { await navigator.clipboard.writeText(v); stale = false; } catch { return toast(`Your browser didn’t allow that. Press ${C}${away ? 'X' : 'C'} instead.`, 'error'); }
  if (away && pickedText() === v) await insert('');
};
const erase = () => { if (organizing()) cmd('pageDelete'); else if (text) { if (pickedText()) void insert(''); } else del(); };
/** What was pasted, by any means: a picture, one of our own objects, or words. */
const put = (f: File | undefined, s: string) => {
  const t = app.cur;
  if (!t || behind()) return;
  if (text) { if (s) void insert(s); else toast('There is no text to paste.'); }
  else if (stale) paste();
  else if (f) void placeImage(f);
  else if (clipText && (!s || s === clipText)) paste();
  else if (s) { setTool('text'); void beginText(t.page, null, null, textSpot(t, t.page)).then(() => insert(s)); }
};
/** Paste from a button. Browsers may ask first, or refuse. */
const pasteAny = async () => {
  if (stale && !text) return paste();
  const t = app.cur;
  let f: File | undefined, s = '';
  try {
    for (const i of await navigator.clipboard.read()) {
      const im = i.types.find((x) => x.startsWith('image/'));
      if (im) f ??= new File([await i.getType(im)], 'Pasted image', { type: im });
      if (i.types.includes('text/plain')) s ||= (await (await i.getType('text/plain')).text()).replace(/\r\n/g, '\n');
    }
  } catch { if (text || !clipText) return toast(`Your browser didn’t allow that. Press ${C}V to paste.`, 'error'); }
  if (app.cur !== t) return; // it was meant for the file in view back then
  if (f || s || clipText) put(f, s); else toast('Nothing to paste.');
};
let told = false;
/** Hide or show what is selected. What's hidden can't stay selected, as there is nothing to see. */
const setShown = (show: boolean) => {
  if (!show) showSel();
  void edit(async (d) => { const { page, items } = d.sel; return items.length ? api.setHidden(d.info.id, page, items, !show, show ? items : []) : null; }).then((r) => {
    if (r && !show && !told) { told = true; toast(forFingers('Hidden, but still in the file when you save. Click the eye in the Objects list to show it again.')); }
  });
};
const showAll = async () => { await endText(); void edit(async (d) => {
  const page = d.sel.items.length ? d.sel.page : d.page, off = (await getContent(d, page))?.items.flatMap((o, i) => (o.off ? [i] : [])) ?? [];
  if (!off.length) { toast('No hidden objects on this page.'); return null; }
  return api.setHidden(d.info.id, page, off, false, off);
}); };
const allOff = () => { const t = app.cur, c = t && cached(t, t.sel.page); return !!t?.sel.items.length && !!c && t.sel.items.every((i) => c.items[i]?.off); };
const selectAll = async () => { const t = app.cur; if (!t) return; if (text) return selectAllText(); if (organizing()) { t.psel = new Set(t.info.pages.keys()); emit('page'); return; } if (app.tool === 'read') return pickAll(); await endText(); if (app.tool !== 'select') setTool('select'); const c = await settled(t, () => t.page); if (c) { t.sel = { page: t.page, items: c.items.flatMap((o, i) => (o.hidden ? [] : [i])), annots: c.annots.map((a) => a.id) }; emit('sel'); } };
const oneItem = (kind?: string) => { const t = app.cur; if (!t || t.sel.items.length !== 1 || t.sel.annots.length) return null; const o = cached(t, t.sel.page)?.items[t.sel.items[0]]; return o && (!kind || o.kind === kind) ? o : null; };
/** The same once the page has been read again after an edit. */
const ready = async (t: Tab, kind?: string) => (await getContent(t, t.sel.page)) && app.cur === t && oneItem(kind);
const history = async (k: 'undo' | 'redo') => { if (text) { const x = await import('./view'); void x.textSend({ t: k } as TextOp); return; } endCrop(); void edit((t) => (k === 'undo' ? t.info.canUndo : t.info.canRedo) ? api[k](t.info.id) : Promise.resolve(null)); };

// ---- page commands
const pages = () => pickedPages(app.cur!);
/** Runs a page command on the pages picked now, wherever the edits before it have put them. */
const onPages = (f: (d: Tab, p: number[]) => Promise<EditResult> | null, keep = false) => {
  const t = app.cur!, ids = new Set(pages().map((i) => t.info.pages[i].id));
  return edit(async (d) => { const p = d.info.pages.flatMap((x, i) => (ids.has(x.id) ? [i] : [])); return p.length ? f(d, p) : null; }, keep);
};
/** The same for a command that also says which page to show next. */
const goPages = (f: (d: Tab, p: number[]) => [number, Promise<EditResult>] | null, pick = true) => {
  const t = app.cur;
  let n = 0;
  void onPages((d, p) => { const x = f(d, p); n = x?.[0] ?? 0; return x && x[1]; }).then((r) => { if (r && t && app.cur === t) { if (pick) t.psel = new Set([n]); goPage(n); emit('page'); } });
};
const insertFile = async () => {
  const t = app.cur;
  if (!t) return;
  const fs = await pickFiles('.pdf,application/pdf', true);
  await busy();
  let at = Math.max(...pickedPages(t)) + 1;
  const first = at;
  for (const f of fs) {
    try {
      const r = await withPassword(f.name, async (pw) => api.insertFile(t.info.id, at, new Uint8Array(await f.arrayBuffer()), pw));
      if (r) { at += r.info.pages.length - t.info.pages.length; settle(t, r); }
    } catch (e) { toast(`${f.name}: ${(e as Error).message}`, 'error'); }
  }
  if (at > first) { if (app.cur === t) goPage(first); toast(`Added ${plural(at - first, 'page')}.`); }
};
const exportPng = async () => {
  const t = app.cur!;
  await endText();
  const i = pickedPages(t)[0], [w, q] = pageSize(t, i), s = Math.min(200 / 72, Math.sqrt((/^(iP|Mac)/.test(navigator.platform) && navigator.maxTouchPoints > 1 ? 1.6e7 : 4e7) / (w * q)));
  const b = await api.render(t.info.id, i, { scale: s, x: 0, y: 0, w: w * s, h: q * s }), c = h('canvas');
  (await import('./view')).paint(c, b);
  c.toBlob((x) => x && download(x, t.name.replace(/\.pdf$/i, '') + `-page-${i + 1}.png`), 'image/png');
};
const print = async () => {
  const t = app.cur!;
  await endText();
  const u = URL.createObjectURL(new Blob([(await api.save(t.info.id)) as BlobPart], { type: 'application/pdf' }));
  document.getElementById('printer')?.remove();
  const f = h('iframe', { id: 'printer', src: u, title: 'Print', style: 'position:fixed;width:1px;height:1px;right:0;bottom:0;border:0;opacity:0' });
  f.onload = () => { try { f.contentWindow!.focus(); f.contentWindow!.print(); } catch { window.open(u); } };
  document.body.append(f);
};
const properties = async () => {
  const t = app.cur!, m = await api.meta(t.info.id), f = (n: string) => field(n, h('input', { name: n, value: m[n] }));
  const r = await dialog('Document properties', [f('Title'), f('Author'), f('Subject'), f('Keywords')], 'Save');
  if (r) void edit((d) => api.setMeta(d.info.id, { ...m, ...r.data }), true, t);
};
const pageItems = (): MenuItem[] => { const n = app.cur ? pages().length : 0, off = !app.cur, w = n > 1 ? `${n} pages` : 'page'; return [
  { label: `Duplicate ${w}`, run: () => cmd('pageDuplicate'), off }, { label: `Rotate ${w} right`, run: () => cmd('pageRotR'), off }, { label: `Rotate ${w} left`, run: () => cmd('pageRotL'), off }, { label: 'Crop page…', run: () => cmd('pageCrop'), off }, { label: 'Reset crop', run: () => void onPages((d, p) => api.cropPages(d.info.id, p, null)), off }, '-',
  { label: 'Move up', run: () => goPages((d, p) => (p[0] > 0 ? [p[0] - 1, api.movePages(d.info.id, p, p[0] - 1)] : null), false), off }, { label: 'Move down', run: () => goPages((d, p) => { const z = p[p.length - 1]; return z < d.info.pages.length - 1 ? [z + 2 - p.length, api.movePages(d.info.id, p, z + 2)] : null; }, false), off }, '-',
  { label: `Save ${w} as new PDF`, run: () => cmd('extract'), off }, { label: 'Export page as image', run: exportPng, off }, '-', { label: `Delete ${w}`, run: () => cmd('pageDelete'), off }]; };
const insertItems = (): MenuItem[] => [{ label: 'Blank page', run: () => cmd('insertBlank'), off: !app.cur }, { label: 'Pages from another PDF…', run: insertFile, off: !app.cur }, { label: 'Pages from images…', run: () => cmd('imagePages'), off: !app.cur }];

register({
  front: () => arrange('front'), back: () => arrange('back'), forward: () => arrange('forward'), backward: () => arrange('backward'),
  delete: del, rotL: () => rot(-1), rotR: () => rot(1), addImage: async () => { if (!app.cur) return; for (const f of await pickFiles(IMG, true)) await placeImage(f); }, loadFont,
  undo: () => history('undo'), redo: () => history('redo'),
  fillForm: async () => { await organize(false); setTool('select'); void firstField(); },
  clearForm: async () => { const t = app.cur; if (await dialog('Clear this form?', [h('p', null, 'Everything filled in so far goes back to how the form started out. You can undo this.')], 'Clear form')) void edit((d) => api.clearForm(d.info.id), true, t); },
  flattenForm: async () => { const t = app.cur; await endText(); if (await dialog('Make the form permanent?', [h('p', null, 'What is filled in becomes part of the page, and the fields go away. Nobody can change it as a form any more. You can undo this until you close the file.')], 'Make permanent')) void edit((d) => api.flattenForm(d.info.id), false, t); },
  copyText,
  hide: () => setShown(false), show: () => setShown(true), showAll,
  duplicate: () => { const t = app.cur; showSel(); if (t?.sel.items.length) void edit(async (d) => { await api.copy(d.info.id, t.sel.page, t.sel.items); return api.paste(d.info.id, t.sel.page); }); },
  cropImage: () => void cropSelected(), replaceImage: async () => { const t = app.cur; if (!t?.sel.items.length) return; const [f] = await pickFiles(IMG); if (f) try { const im = await readImage(f); void edit(async () => { const { page, items: [i] } = t.sel; return i === undefined ? null : api.addImage(t.info.id, page, im, [1, 0, 0, 1, 0, 0], i); }, false, t); } catch (e) { toast((e as Error).message, 'error'); } },
  exportImage: () => void exportImage(),
  resetCrop: () => void edit(async (d) => ((await ready(d)) ? api.cropItem(d.info.id, d.sel.page, d.sel.items[0], null) : null)),
  group: () => void edit(async (d) => (d.sel.items.length > 1 ? api.group(d.info.id, d.sel.page, d.sel.items) : null)),
  ungroup: () => void edit(async (d) => ((await ready(d, 'form')) ? api.ungroup(d.info.id, d.sel.page, d.sel.items[0]) : null)),
  editText: async () => { const t = app.cur; showSel(); if (t && (await settled(t, () => t.sel.page)) && app.cur === t && oneItem('text')) void beginText(t.sel.page, t.sel.items[0], null); },
  pageDelete: () => { const p = pages(); if (p.length >= app.cur!.info.pages.length) { toast('A PDF needs at least one page.', 'error'); return; } void onPages((d, q) => api.deletePages(d.info.id, q)).then((r) => r && toast(`Deleted ${plural(p.length, 'page')}. Undo to bring ${p.length > 1 ? 'them' : 'it'} back.`)); app.cur!.psel = new Set(); },
  pageRotR: () => void onPages((d, p) => api.rotatePages(d.info.id, p, 90), true), pageRotL: () => void onPages((d, p) => api.rotatePages(d.info.id, p, -90), true),
  pageDuplicate: () => goPages((d, p) => [p[p.length - 1] + 1, api.duplicatePages(d.info.id, p)]),
  pageCrop: async () => {
    await organize(false);
    await endText(); // storing open text changes its page, and that ends a crop
    const t = app.cur;
    if (!t) return;
    const p = pages(), i = p.includes(t.page) ? t.page : p[0];
    if (i !== t.page) goPage(i);
    t.sel = noSel(i); emit('sel'); startCrop(i, null, t.info.pages[i].box); setTool('crop');
  },
  insertBlank: () => goPages((d, p) => { const at = p[p.length - 1] + 1, [w, q] = pageSize(d, at - 1); return [at, api.insertBlank(d.info.id, at, w, q)]; }),
  insertMenu: (e) => showMenu(insertItems(), e!.clientX, e!.clientY), pageMenu: (e) => showMenu([...insertItems().map((x) => (x === '-' ? x : { ...x, label: `Insert ${x.label.toLowerCase().replace('pdf', 'PDF')}` })), '-', ...pageItems()], e!.clientX, e!.clientY),
  context: (e) => { if (app.cur) showMenu(objectMenu(), e!.clientX, e!.clientY); },
});

// ---- find and replace
let findBar: { /** The file it searches. */ of: Tab; inp: HTMLInputElement; close: () => void; again: () => void; swap: () => void } | null = null;
const find = (swap = false) => {
  if (!app.cur) return;
  void organize(false);
  if (findBar) { if (swap) findBar.swap(); findBar.inp.select(); findBar.inp.focus(); return; }
  const count = h('span', { role: 'status' }, ''), inp = h('input', { type: 'search', placeholder: 'Find text', 'aria-label': 'Find text' }), to = h('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with' });
  let hits: { page: number; quads: number[][][] }[] = [], flat: [number, number][] = [], cur = -1, run = 0, asked = '', exact = false, whole = false, doing = false;
  /** The match to go on with when the pages are searched again: its page and number. */
  let next: { pid: number; n: number } | null = null, moving = false;
  /** What `asked` was found in, by page id. Good for as long as the page doesn't change. */
  const seen = new Map<number, { rev: number; quads: number[][][] }>();
  const query = () => ({ text: inp.value.trim(), exact, whole });
  /** Numbered from the start of the document, wherever the search began. */
  const tell = () => { const [p, i] = flat[cur]; count.textContent = `${hits.reduce((n, x) => n + (x.page < p ? x.quads.length : 0), i + 1)} of ${flat.length}`; };
  const jump = (d: number, stay = false) => { if (!flat.length) return; cur = (cur + d + flat.length) % flat.length; const [p, i] = flat[cur], q = hits.find((x) => x.page === p)!.quads[i][0]; tell(); next = { pid: app.cur!.info.pages[p]?.id ?? 0, n: i }; setFinds(hits, `${p}:${i}`); if (!stay && q) reveal(p, [Math.min(q[0], q[4]), Math.min(q[1], q[5]), Math.max(q[2], q[6]), Math.max(q[1], q[5])]); };
  /** `stay` searches again after an edit, without moving to a match. */
  const go = async (stay = false) => {
    const q = query(), key = JSON.stringify(q), t = app.cur, me = ++run, goal = stay ? next : null, moved = moving, from = goal && t ? pageNo(t, goal.pid) : -1, at = from < 0 ? t?.page ?? 0 : from;
    hits = []; flat = []; cur = -1;
    if (key !== asked) { seen.clear(); asked = key; }
    if (!stay) { next = null; moving = false; setFinds([], ''); count.textContent = ''; }
    if (!q.text || !t) { setFinds([], ''); count.textContent = ''; return; }
    /** Which match to show first. */
    let start = from < 0 ? 0 : goal!.n;
    for (let k = 0; k < t.info.pages.length; k++) {
      const p = (at + k) % t.info.pages.length, { id: pid, rev } = t.info.pages[p];
      if (seen.get(pid)?.rev !== rev) {
        const quads = await idleApi.find(t.info.id, p, q).catch(() => []);
        if (me !== run || app.cur !== t) return;
        seen.set(pid, { rev, quads });
      }
      const { quads } = seen.get(pid)!;
      if (k === 0) start = Math.min(start, quads.length);
      if (quads.length) { hits.push({ page: p, quads }); flat.push(...quads.map((_, i): [number, number] => [p, i])); if (cur < 0 && flat.length > start) { cur = start; jump(0, stay && !moved); } else { if (cur >= 0) tell(); overlay(); } }
    }
    if (cur < 0 && flat.length) { cur = 0; jump(0, stay && !moved); }
    moving = false;
    if (!flat.length) { setFinds([], ''); count.textContent = 'No matches'; }
  };
  let tm = 0, search: Promise<void> = Promise.resolve();
  const start = (stay = false) => { clearTimeout(tm); tm = 0; search = go(stay); };
  const later = () => { clearTimeout(tm); tm = window.setTimeout(start, 220); };
  /** Until every page has been searched. */
  const all = async () => { if (tm) start(); for (let s; s !== search;) { s = search; await s; } };
  inp.addEventListener('input', later);
  const close = () => { run++; clearTimeout(tm); el.remove(); findBar = null; setFinds([], ''); toText(); };
  const work = (f: () => Promise<void>) => async () => { if (doing || !query().text) return; doing = true; try { await f(); } finally { doing = false; } };
  const missedMsg = (n: number) => (n ? ` ${plural(n, 'match')} couldn’t be changed.` : '');
  const one = work(async () => {
    if (tm) start();
    const was = app.cur;
    await endText(); await busy();
    // The first match shows up before all pages are searched.
    while (cur < 0) { const s = search; await s; if (s === search) break; }
    const t = app.cur, hit = flat[cur];
    if (!t || !hit || t !== was) return;
    const { id: pid } = t.info.pages[hit[0]], q = query();
    // What is put in can hold the word itself, which shouldn't be replaced again.
    const own = matches([...to.value], q).length;
    const after = { pid, n: hit[1] + own };
    const r = await edit(() => api.replace(t.info.id, pid, q, to.value, hit[1]), false, t) as (EditResult & { missed: number }) | null;
    if (!r || r.missed) { toast('This match couldn’t be changed.', 'error'); after.n = hit[1] + 1; }
    // Not left to the update that follows, as that waits while a button is held down.
    if (findBar?.inp === inp) { next = after; moving = true; start(true); }
  });
  const every = work(async () => {
    if (tm) start();
    const t = app.cur, q = query(), put = to.value;
    await endText();
    if (!t || app.cur !== t) return;
    let done = 0, missed = 0, ok = false, lost = '';
    await edit(async () => {
      const { id } = t.info, vi = await api.version(id);
      try {
        for (const [i, p] of [...t.info.pages].entries()) {
          const r = await api.replace(id, p.id, q, put);
          done += r.done; missed += r.missed; if (r.lost) lost = [...new Set([...lost.split(' '), ...r.lost.split(' ')].filter(Boolean))].slice(0, 12).join(' ');
          if (i % 10 === 9) toast(`Replacing… page ${i + 1} of ${t.info.pages.length}`);
        }
        ok = true;
      } finally { if (app.tabs.includes(t)) settle(t, { ...(await api.joinFrom(id, vi)), ...(lost && { lost }) }); }
      return null;
    }, false, t);
    // Otherwise it says what went wrong already.
    if (ok) toast(done || missed ? `Replaced ${plural(done, 'match')}.${missedMsg(missed)}` : 'No matches', missed ? 'error' : 'info');
  });
  /** Marks every match in the file, also those that can't be seen, as whoever marks a word wants it gone. */
  const mark = work(async () => {
    const t = app.cur, q = query();
    await endText();
    if (!t || app.cur !== t) return;
    let n = 0, notes = 0, ok = false;
    const bad: number[] = [];
    await edit(async () => {
      const at: { pid: number; geo: number[][] }[] = [], ps = [...t.info.pages];
      for (const [i, p] of ps.entries()) {
        try { const r = await api.findAll(t.info.id, p.id, q); at.push(...r.at.map((geo) => ({ pid: p.id, geo }))); notes += r.notes; } catch { bad.push(i + 1); }
        if (i % 10 === 9) toast(`Searching… page ${i + 1} of ${ps.length}`);
      }
      n = at.length; ok = true;
      return n ? api.markAll(t.info.id, at, redactSpec()) : null;
    }, true, t);
    if (!ok) return;
    const also = `${notes ? ` ${plural(notes, 'comment')} also ${notes === 1 ? 'has' : 'have'} it and ${notes === 1 ? 'isn’t' : 'aren’t'} marked.` : ''}${bad.length ? ` Page ${bad.join(', ')} couldn’t be searched.` : ''}`;
    if (n && app.cur === t) setTool('redact');
    toast((n ? `Marked ${plural(n, 'match')}. Nothing is removed until you apply it.` : 'No matches to mark.') + also, also ? 'error' : 'info');
  });
  const keys = (go: (e: KeyboardEvent) => void) => (e: KeyboardEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(e); } else if (e.key === 'Escape') close(); };
  inp.addEventListener('keydown', keys((e) => jump(e.shiftKey ? -1 : 1)));
  to.addEventListener('keydown', keys(() => void one()));
  const flip = (label: string, name: string, f: (v: boolean) => void) => { const b = h('button', { type: 'button', class: 'ib tx', title: name, 'aria-label': name, 'aria-pressed': 'false', onclick: () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(v)); f(v); start(); } }, label); return b; };
  const more = h('div', { class: 'more' }, to, h('button', { type: 'button', class: 'b', onclick: one }, 'Replace'), h('button', { type: 'button', class: 'b', onclick: every }, 'Replace all'), btn('redact', 'Mark all matches for redaction', mark));
  const open = btn('down', 'Show replace options', () => show(!!more.hidden), { 'aria-expanded': 'false' });
  const show = (v: boolean) => { more.hidden = !v; open.setAttribute('aria-expanded', String(v)); open.classList.toggle('up', v); };
  const of = app.cur, el = h('div', { class: 'bar find', role: 'search' }, h('div', null, open, inp, flip('Aa', 'Match capitals', (v) => { exact = v; }), flip('W', 'Whole words only', (v) => { whole = v; }), count, btn('up', 'Previous match', () => jump(-1)), btn('down', 'Next match', () => jump(1)), btn('close', 'Close find', close)), more);
  show(swap);
  findBar = { of, inp, close, again: () => start(true), swap: () => show(true) };
  $('#float').append(el); inp.focus();
  // On small screens, what was found at the top of a page would be behind the bar, so the view begins below it there.
  new ResizeObserver(() => requestAnimationFrame(() => { const s = $('#stage'); s.classList.toggle('finding', !!findBar); if (el.offsetHeight) s.style.setProperty('--bar', `${$('#float').offsetTop + el.offsetHeight + 10}px`); })).observe(el);
};
on(['tabs'], () => { if (findBar && findBar.of !== app.cur) findBar.close(); });
on(['doc'], () => findBar?.again());

// ---- menus
const objectMenu = (): MenuItem[] => { const t = app.cur, off = !t?.sel.items.length, any = !sel(), k = oneItem()?.kind; return [
  ...(k === 'text' ? [{ label: 'Edit text', run: () => cmd('editText') }, '-' as const] : []), ...(k === 'image' ? [{ label: 'Crop image', run: cropSelected }, { label: 'Replace image…', run: () => cmd('replaceImage') }, { label: 'Export this image…', run: () => cmd('exportImage') }, { label: 'Reset crop', run: () => cmd('resetCrop'), off: !oneItem()?.clipped }, '-' as const] : []), ...((t?.sel.items.length ?? 0) > 1 ? [{ label: 'Group', key: `${C}G`, run: () => cmd('group') }, '-' as const] : k === 'form' ? [{ label: 'Split group', key: `${C}${S}G`, run: () => cmd('ungroup') }, '-' as const] : []),
  { label: 'Bring to front', key: `${S}${C}]`, run: () => arrange('front'), off }, { label: 'Bring forward', key: `${C}]`, run: () => arrange('forward'), off }, { label: 'Send backward', key: `${C}[`, run: () => arrange('backward'), off }, { label: 'Send to back', key: `${S}${C}[`, run: () => arrange('back'), off }, '-',
  { label: 'Rotate right 90°', run: () => rot(1), off: any }, { label: 'Rotate left 90°', run: () => rot(-1), off: any }, '-',
  allOff() ? { label: 'Show', run: () => setShown(true) } : { label: 'Hide', key: `${C}3`, run: () => setShown(false), off }, { label: 'Show all on this page', key: `${C}${A}3`, run: showAll, off: !t }, '-',
  { label: 'Cut', key: `${C}X`, run: () => clip(true), off: off && !text }, { label: 'Copy', key: `${C}C`, run: () => clip(false), off: off && !text && !picked }, { label: 'Paste', key: `${C}V`, run: pasteAny, off: !t }, { label: 'Duplicate', key: `${C}D`, run: () => cmd('duplicate'), off }, { label: 'Delete', key: 'Del', run: erase, off: any && !text && !organizing() }]; };
const editMenu = (): MenuItem[] => { const none = !pickedText(); return [{ label: 'Cut', key: `${C}X`, run: () => clip(true), off: none }, { label: 'Copy', key: `${C}C`, run: () => clip(false), off: none }, { label: 'Paste', key: `${C}V`, run: pasteAny }, '-', { label: 'Select all', key: `${C}A`, run: selectAllText }, { label: 'Finish editing', key: 'Esc', run: () => void finishText() }]; };
const textMenu = (): MenuItem[] => [{ label: 'Copy', key: `${C}C`, run: copyText, off: !picked }, '-', { label: 'Highlight', run: () => markPicked('highlight'), off: !picked }, { label: 'Underline', run: () => markPicked('underline'), off: !picked }, { label: 'Strike out', run: () => markPicked('strike'), off: !picked }, '-', { label: 'Select all text', key: `${C}A`, run: pickAll }];
const keysDialog = () => dialog('Keyboard shortcuts', [h('div', { class: 'keys' }, ...([['Select', 'V'], ['Text', 'T'], ['Select text to copy', 'X'], ['Hand (or hold Space)', 'H'], ['Rectangle', 'R'], ['Ellipse', 'O'], ['Line', 'L'], ['Arrow', 'A'], ['Pen', 'P'], ['Highlight', 'K'], ['Underline', 'U'], ['Strikethrough', 'S'], ['Sticky note', 'N'], ['Text box comment', 'B'], ['Callout', 'Q'], ['Stamp', 'D'], ['Signature', 'G'], ['Mark for redaction', 'M'], ['Add image', 'I'], ['Crop', 'C'], ['Undo', `${C}Z`], ['Redo', `${C}${S}Z`], ['Save', `${C}S`], ['Find', `${C}F`], ['Bring forward', `${C}]`], ['Send backward', `${C}[`], ['Group', `${C}G`], ['Split group', `${C}${S}G`], ['Hide', `${C}3`], ['Show all on this page', `${C}${A}3`], ['Nudge', 'Arrow keys'], ['Nudge 10 points', 'Shift+arrows'], ['Duplicate while moving', 'Alt+drag'], ['Move in a straight line', 'Shift+drag'], ['Turn off snapping', `${C}drag`], ['Zoom', `${C}scroll`]] as const).map(([a, b]) => h('div', null, a, h('kbd', null, b))))], 'Close', { wide: true, only: true });
/** The less common fonts are only fetched when they are used, which takes a connection. */
const getFonts = async () => {
  const all = allFaces();
  let n = 0;
  toast('Getting fonts…');
  try { for (let i = 0; i < all.length; i += 6) { await Promise.all(all.slice(i, i + 6).map(async (k) => { const u = site(`fonts/${k}.ttf`); if (await caches.match(u)) return; const r = await fetch(u); if (!r.ok) throw new Error(); await (await caches.open('pdfed-fonts')).put(u, r); })); n = Math.min(all.length, i + 6); toast(`Getting fonts… ${n} of ${all.length}`); } toast('All fonts are ready to use offline.'); } catch { toast(`Got ${n} of ${all.length} fonts. Check your connection, and that your browser may store data, then try again.`, 'error'); }
};
const outside = (href: string, ...label: (Node | string)[]) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...label);
const about = () => dialog('About PDFed', [h('p', null, 'PDFed edits PDFs entirely inside your browser. Files are never uploaded: there is no server, no account and no tracking, and it keeps working offline after your first visit.'), h('p', null, 'Built with PDFium, the PDF engine used in Chrome, and open fonts under the SIL Open Font License.'), h('p', { class: 'links' }, outside(REPO, s('svg', { viewBox: '0 0 16 16', class: 'ic', 'aria-hidden': 'true' }, s('path', { d: GITHUB })), 'PDFed on GitHub'), outside(`${REPO}/blob/main/LICENSE`, 'MIT License'))], 'Close', { only: true });
const markFields = (v: boolean) => { document.body.classList.toggle('plain', !v); store('fields', v ? '1' : '0'); };
if (store('fields') === '0') markFields(false);
const toolbar = (hide: boolean) => { $('#actions').hidden = hide; store('toolbar', hide ? '0' : '1'); };
const theme = (v?: string) => { const l = v ? v === 'light' : !document.documentElement.classList.contains('light'); document.documentElement.classList.toggle('light', l); store('theme', l ? 'light' : 'dark'); drawActions(); };
const MENUS: Record<string, () => MenuItem[]> = {
  File: () => { const off = !app.cur; return [{ label: 'New…', run: newDoc }, { label: 'Open…', key: `${C}O`, run: open }, { label: 'New from images…', run: () => fromImages() }, { label: 'Open recent…', run: recentDialog }, { label: 'Recover unsaved work…', run: recoverDialog }, '-', { label: 'Save', key: `${C}S`, run: () => save(), off }, { label: 'Save as…', key: `${C}${S}S`, run: () => save(true), off }, { label: 'Save a smaller copy…', run: () => cmd('smaller'), off }, { label: 'Export page as image', run: exportPng, off }, ...(shares ? [{ label: 'Share…', run: share, off: !app.cur }] : []), { label: 'Print…', key: `${C}P`, run: print, off }, '-', { label: 'Document properties…', run: properties, off }, { label: 'Remember files in this browser', on: keeping(), run: () => setKeeping(!keeping()) }, { label: 'Close', run: () => closeTab(app.cur!), off }]; },
  Edit: () => { const t = app.cur, off = !t; return [{ label: 'Undo', key: `${C}Z`, run: () => history('undo'), off: !t?.info.canUndo && !text }, { label: 'Redo', key: `${C}${S}Z`, run: () => history('redo'), off: !t?.info.canRedo && !text }, '-', ...objectMenu().slice(-5), '-', { label: 'Select all', key: `${C}A`, run: selectAll, off }, { label: 'Find…', key: `${C}F`, run: () => find(), off }, { label: 'Find and replace…', key: mac ? '⌥⌘F' : 'Ctrl+H', run: () => find(true), off }, '-', { label: 'Comment author name…', run: async () => { const r = await dialog('Comment author name', [h('p', null, 'Shown on comments you add. It’s stored only in this browser and in PDFs you save.'), field('Name', h('input', { name: 'n', value: app.author }))], 'Save'); if (r) { app.author = r.data.n.trim(); store('author', app.author); } } }]; },
  Object: () => [{ label: 'Add image…', key: 'I', run: () => cmd('addImage'), off: !app.cur }, '-', ...objectMenu().slice(0, -6)],
  Page: () => [{ label: 'Organize pages', run: () => organize(), off: !app.cur, on: organizing() }, ...([['Move pages…', 'movePagesTo'], ['Rotate pages…', 'rotatePages'], ['Extract pages…', 'extractPages'], ['Split into several files…', 'split']] as const).map(([label, c]) => ({ label, run: () => cmd(c), off: !app.cur })), '-', ...insertItems().map((x) => (x === '-' ? x : { ...x, label: `Insert ${x.label.toLowerCase().replace('pdf', 'PDF')}` })), '-', ...([['Page numbers…', 'pageNumbers'], ['Header and footer…', 'headers'], ['Bates numbers…', 'bates'], ['Remove headers and footers', 'noHeaders'], ['Watermark…', 'watermark'], ['Remove watermarks', 'noWatermark']] as const).map(([label, c]) => ({ label, run: () => cmd(c), off: !app.cur })), '-', ...pageItems()],
  Tools: () => { const off = !app.cur?.info.form; return [{ label: 'Sign…', key: 'G', run: () => setTool('sign'), off: !app.cur }, { label: 'Mark for redaction', key: 'M', run: () => setTool('redact'), off: !app.cur }, { label: 'Apply redactions…', run: () => cmd('redact'), off: !app.cur?.info.marks }, '-', { label: 'Fill in form', run: () => cmd('fillForm'), off }, { label: 'Clear form…', run: () => cmd('clearForm'), off }, { label: 'Make form permanent…', run: () => cmd('flattenForm'), off }, { label: 'Highlight form fields', on: !document.body.classList.contains('plain'), run: () => markFields(document.body.classList.contains('plain')) }]; },
  View: () => { const off = !app.cur; return [{ label: 'Zoom in', key: `${C}+`, run: () => setZoom(app.cur!.zoom * 1.25), off }, { label: 'Zoom out', key: `${C}−`, run: () => setZoom(app.cur!.zoom / 1.25), off }, { label: 'Actual size', key: `${C}1`, run: () => setZoom(1), off }, { label: 'Fit page', key: `${C}0`, run: () => fit('page'), off }, { label: 'Fit width', key: `${C}2`, run: () => fit('width'), off }, '-', { label: 'Toolbar', run: () => toolbar(!$('#actions').hidden), on: !$('#actions').hidden }, ...(phone() ? [] : [{ label: 'Pages panel', run: () => setSide('pages'), on: sideOpen('pages') }, { label: 'Properties panel', run: () => setSide('dock'), on: sideOpen('dock') }]), '-', { label: 'Rulers', on: rulers(), run: () => setRulers(!rulers()) }, { label: 'Lock guides', on: locked(), run: () => lockGuides(!locked()) }, { label: 'Clear guides', run: clearGuides, off: !hasGuides() }, '-', { label: 'Group text into paragraphs', on: !app.singleLines, run: async () => { await endText(); app.singleLines = !app.singleLines; for (const t of app.tabs) { t.info = await api.setSingleLines(t.info.id, app.singleLines); t.sel = noSel(t.page); } emit('doc', 'sel'); toast(app.singleLines ? 'Text is now edited one line at a time.' : 'Lines are now grouped into paragraphs.'); } }, { label: 'Light theme', on: document.documentElement.classList.contains('light'), run: () => theme() }]; },
  Help: () => [{ label: 'Get all fonts for offline use', run: getFonts }, { label: 'Keyboard shortcuts', run: keysDialog }, '-', { label: 'Report a Bug', run: () => { window.open(`${REPO}/issues`, '_blank', 'noopener,noreferrer'); } }, { label: 'About PDFed', run: about }],
};
const bar = $('.menubar');
bar.append(h('span', { class: 'logo' }, h('img', { src: site('icon.svg'), alt: '' }), h('span', null, 'PDFed')));
const names = Object.keys(MENUS);
const openMenu = (n: string) => { const b = bar.querySelector<HTMLElement>(`[data-m="${n}"]`)!, r = b.getBoundingClientRect(); showMenu(MENUS[n](), r.left, r.bottom + 2, (d) => openMenu(names[(names.indexOf(n) + d + names.length) % names.length])); b.classList.add('open'); };
for (const n of names) bar.append(h('button', { type: 'button', 'data-m': n, 'aria-haspopup': 'menu', onclick: (e: MouseEvent) => { if ((e.currentTarget as Element).classList.contains('open')) closeMenu(); else openMenu(n); }, onpointerenter: (e: PointerEvent) => { if (e.pointerType !== 'touch' && menuOpen()) openMenu(n); } }, n)); // a finger that gets there taps as well, and the tap would close it again

const zoomItems = (): MenuItem[] => { const z = app.cur!.zoom; return [...[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((v) => ({ label: `${v * 100}%`, on: Math.abs(z - v) < 0.005, run: () => setZoom(v) })), '-', { label: 'Fit width', key: `${C}2`, run: () => fit('width') }, { label: 'Fit page', key: `${C}0`, run: () => fit('page') }]; };
const drawActions = () => {
  const t = app.cur, off = { disabled: !t }, none = { disabled: !text && !t?.sel.items.length }, some = { disabled: none.disabled && !picked }, bar = $('#actions');
  const named = (ic: string, name: string, key: string, on: () => unknown, p = {}) => h('button', { type: 'button', class: 'tx', title: key ? `${name} (${key})` : name, 'aria-label': name, onclick: () => void on(), ...p }, icon(ic), h('span', null, name));
  const x = bar.scrollLeft;
  redraw(bar,
    named('new', 'New', '', newDoc), named('open', 'Open', `${C}O`, open), named('save', 'Save', `${C}S`, () => save(), off), named('print', 'Print', `${C}P`, print, off), h('hr'),
    btn('rotl', `Undo (${C}Z)`, () => history('undo'), { disabled: !t?.info.canUndo && !text }), btn('rotr', `Redo (${C}${S}Z)`, () => history('redo'), { disabled: !t?.info.canRedo && !text }), h('hr'),
    btn('cut', `Cut (${C}X)`, () => clip(true), { ...none, class: 'ib opt' }), btn('copy', `Copy (${C}C)`, () => clip(false), { ...some, class: 'ib opt' }), btn('paste', `Paste (${C}V)`, pasteAny, off), btn('trash', 'Delete (Del)', erase, { disabled: !text && !sel() && !organizing() }), h('hr'),
    btn('zoomout', `Zoom out (${C}−)`, () => setZoom(app.cur!.zoom / 1.25), { ...off, class: 'ib opt' }),
    h('button', { type: 'button', class: 'tx pc', title: 'Zoom level', 'aria-label': 'Zoom level', 'aria-haspopup': 'menu', disabled: !t, onclick: (e: MouseEvent) => { const r = (e.currentTarget as Element).getBoundingClientRect(); showMenu(zoomItems(), r.left, r.bottom + 2); } }, t ? `${Math.round(t.zoom * 100)}%` : '100%'),
    btn('zoomin', `Zoom in (${C}+)`, () => setZoom(app.cur!.zoom * 1.25), { ...off, class: 'ib opt' }), btn('fitw', `Fit width (${C}2)`, () => fit('width'), off), btn('fitp', `Fit page (${C}0)`, () => fit('page'), off), h('hr'),
    btn('search', `Find (${C}F)`, () => find(), off), h('span', { class: 'grow' }), btn('sidel', 'Pages panel', () => setSide('pages'), { 'aria-pressed': String(sideOpen('pages')) }), btn('sider', 'Properties panel', () => setSide('dock'), { 'aria-pressed': String(sideOpen('dock')) }), btn('sun', 'Switch light or dark theme', () => theme()));
  bar.scrollLeft = x;
};
const TITLE = document.title;
const drawChrome = () => {
  const t = app.cur;
  drawActions();
  const w = $('#welcome');
  w.hidden = !!t;
  if (!t && document.activeElement === document.body) w.focus({ preventScroll: true }); // so that the keyboard scrolls it
  document.title = t ? `${t.info.dirty ? '• ' : ''}${t.name} - PDFed` : TITLE;
  $('#title').textContent = t ? `${t.name}${t.info.dirty ? ' (edited)' : ''}` : '';
  $('#tabs').replaceChildren(...app.tabs.map((x) => h('div', { class: `tab${x === t ? ' on' : ''}` }, h('button', { type: 'button', role: 'tab', 'aria-selected': String(x === t), title: x.name, onclick: async () => { if (x !== app.cur) { await endText(); show(x); } } }, (x.info.dirty ? '• ' : '') + x.name), btn('close', `Close ${x.name}`, () => closeTab(x)))));
};
on(['doc', 'tabs'], drawChrome);
on(['text', 'sel', 'zoom', 'page', 'tool'], drawActions);
const drawStatus = () => {
  const t = app.cur, st = $('#status');
  if (st.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT' && (document.activeElement as HTMLInputElement).type === 'range') { const z = st.querySelector('.z') as HTMLInputElement | null; if (z && t) z.value = Math.round(t.zoom * 100) + '%'; return; }
  if (!t) { st.replaceChildren(h('span', { class: 'grow' }, 'Your files stay on this computer.')); return; }
  const n = t.info.pages.length, pg = h('input', { value: String(t.page + 1), 'aria-label': 'Page number', inputmode: 'numeric', onchange: () => goPage(Math.max(0, Math.min(n - 1, (parseInt(pg.value, 10) || 1) - 1))) }), z = h('input', { class: 'z', value: Math.round(t.zoom * 100) + '%', 'aria-label': 'Zoom', onchange: () => setZoom((parseFloat(z.value) || 100) / 100) });
  for (const i of [pg, z]) i.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); i.blur(); toText(); } });
  drawStats();
  redraw(st, h('div', { class: 'side' }, btn('up', 'Previous page', () => goPage(Math.max(0, t.page - 1))), btn('down', 'Next page', () => goPage(Math.min(n - 1, t.page + 1))), h('span', null, 'Page'), pg, h('span', null, `of ${n}`), h('span', { class: 'hint', title: forFingers(HINT[app.tool]) }, forFingers(HINT[app.tool]))), stats, h('div', { class: 'side end' },
    h('input', { type: 'range', min: '-3', max: '4', step: '0.05', value: String(Math.log2(t.zoom)), 'aria-label': 'Zoom slider', oninput: (e: Event) => setZoom(2 ** +(e.target as HTMLInputElement).value), onchange: toText }), z));
};
const HINT: Record<Tool, string> = { freetext: 'Click or drag where the text box should go, then type.', callout: 'Press on what you want to point at, drag to where the text should be, then type.', stamp: 'Pick a stamp on the right, then click where it should go.', redact: 'Drag across what should be removed. Nothing is removed until you apply it.', sign: 'Pick a signature on the right, then click where it should go.', read: 'Drag across text to select it, then copy or mark it.', select: 'Click to select. Drag to move. Double-click text to edit it, or an image to crop it.', text: 'Click text to edit it, or click an empty spot to add text.', hand: 'Drag to move around the page.', rect: 'Drag to draw a box. Hold Shift for a square.', ellipse: 'Drag to draw. Hold Shift for a circle.', line: 'Drag to draw. Hold Shift for straight angles.', arrow: 'Drag from the tail to the tip.', ink: 'Drag to draw freehand.', highlight: 'Drag across text to highlight it.', underline: 'Drag across text to underline it.', strike: 'Drag across text to strike it out.', note: 'Click where the note should go.', crop: 'Drag the handles, then choose Crop.' };
on(['page', 'zoom', 'tabs', 'tool', 'doc'], drawStatus);

// The words are in the page already, for those who read it without running this. See site/.
const DO: Record<string, () => unknown> = { open, images: () => fromImages(), blank: newDoc, sample: async () => { try { const r = await fetch(site('sample.pdf')); if (!r.ok) throw new Error(); await openFile(new File([await r.blob()], 'Sample.pdf', { type: 'application/pdf' }), undefined, false); } catch { toast('The sample couldn’t be loaded.', 'error'); } } };
for (const b of $('#welcome').querySelectorAll<HTMLElement>('[data-do]')) b.onclick = () => void DO[b.dataset.do!]();
$('#welcome .wel').append(startKeep({ file: openFile, draft: async (b, d, pw) => {
    await endText();
    const { id } = await api.open(b);
    // Counts as changed until it is saved.
    const t = newTab(await api.markSaved(id, -1), d.name, d.handle, pw, d.size);
    await addTab(t);
    toast(`Recovered ${d.name}. Save it to keep the changes.`);
    return t;
  } }));

// ---- keyboard, clipboard and drag and drop
window.addEventListener('keydown', (e) => {
  const tg = e.target as HTMLElement, typing = !!tg.closest?.('input,textarea,select,dialog'), ctl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), t = app.cur;
  if (tg.closest?.('dialog') || menuOpen()) return;
  const run = (f: () => unknown) => { e.preventDefault(); void f(); };
  // The page behind can't be seen then, so nothing on it should change.
  if (organizing() && !typing && !(ctl && /^[ospzy]$/.test(key))) { pageKeys(e); return; }
  if (ctl && e.altKey && e.code === 'Digit3' && t && !typing) return run(showAll);
  if (e.metaKey && e.altKey && e.code === 'KeyF' && t) return run(() => find(true));
  if (ctl && !e.altKey) {
    if (key === 'o') return run(open);
    if (!t) return;
    if (key === 's') return run(() => save(e.shiftKey));
    if (key === 'p') return run(print);
    if (key === 'f') return run(() => find());
    if (key === 'h' && !mac) return run(() => find(true));
    if (key === '=' || key === '+') return run(() => setZoom(t.zoom * 1.25));
    if (key === '-') return run(() => setZoom(t.zoom / 1.25));
    if (key === '0') return run(() => fit('page'));
    if (key === '1') return run(() => setZoom(1));
    if (key === '2') return run(() => fit('width'));
    if (typing) return;
    if (key === 'z') return run(() => history(e.shiftKey ? 'redo' : 'undo'));
    if (key === 'y') return run(() => history('redo'));
    if (key === 'a') return run(selectAll);
    if (key === 'd') return run(() => cmd('duplicate'));
    if (key === 'g') return run(() => cmd(e.shiftKey ? 'ungroup' : 'group'));
    if (e.code === 'Digit3') return run(() => setShown(allOff()));
    if (e.code === 'BracketRight') return run(() => arrange(e.shiftKey ? 'front' : 'forward'));
    if (e.code === 'BracketLeft') return run(() => arrange(e.shiftKey ? 'back' : 'backward'));
    return;
  }
  if (typing || !t || e.altKey) return;
  if (text && !tg.closest('button')) { if (e.key === 'Escape') void finishText(); else toText(); return; }
  if (!(tg.closest('button') && /^(Enter| |Tab|Escape)$/.test(e.key)) && toBox()) return;
  if (e.key === 'Escape') { if (picked) unpickText(); else if (crop) { endCrop(); setTool('select'); } else if (app.tool !== 'select') setTool('select'); else void Promise.resolve(busy()).then(() => { t.sel = noSel(t.page); emit('sel'); }); return; }
  if (e.key === 'Enter' && crop && !tg.closest('button')) return run(confirmCrop);
  if (e.key === 'Enter' && oneItem('text') && !tg.closest('button')) return run(() => cmd('editText'));
  if ((e.key === 'Delete' || e.key === 'Backspace') && sel()) return run(del);
  if (e.key === 'PageDown') return run(() => goPage(Math.min(t.info.pages.length - 1, t.page + 1)));
  if (e.key === 'PageUp') return run(() => goPage(Math.max(0, t.page - 1)));
  if (/^Arrow/.test(e.key) && sel() && !crop) {
    const d = e.shiftKey ? 10 : 1, r = (t.info.pages[t.sel.page].rot * Math.PI) / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r)), x = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, y = e.key === 'ArrowUp' ? d : e.key === 'ArrowDown' ? -d : 0;
    return run(() => { showSel(); return applyT([1, 0, 0, 1, x * co - y * si, x * si + y * co]); });
  }
  if (key === 'i') return run(() => cmd('addImage'));
  const tool = toolKeys.get(key);
  if (tool && !e.shiftKey) run(() => setTool(tool));
});
const typingNow = () => !!document.activeElement?.closest('input,textarea,select,dialog');
document.addEventListener('copy', (e) => {
  if (typingNow() || !picked) return;
  e.preventDefault();
  if (picked.text) { e.clipboardData!.setData('text/plain', picked.text); stale = false; } else void copyText();
});
document.addEventListener('copy', (e) => { if (!typingNow() && app.cur?.sel.items.length) { e.preventDefault(); void copy(); } });
document.addEventListener('cut', (e) => { if (!typingNow() && app.cur?.sel.items.length) { e.preventDefault(); void cut(); } });
document.addEventListener('paste', (e) => {
  if (typingNow() || !app.cur) return;
  e.preventDefault();
  put([...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/')), (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n/g, '\n')); // Windows changes line breaks
});
let depth = 0;
const files = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (files(e)) { depth++; $('#drop').classList.add('show'); } });
window.addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; $('#drop').classList.remove('show'); } });
window.addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  depth = 0; $('#drop').classList.remove('show');
  if (!files(e)) return;
  e.preventDefault();
  const at = spot(e), hs = [...e.dataTransfer!.items].filter((i) => i.kind === 'file').map((i) => ({ f: i.getAsFile(), h: (i as unknown as { getAsFileSystemHandle?: () => Promise<FileSystemFileHandle> }).getAsFileSystemHandle?.() }));
  // Without a document to put them on, images become one.
  if (!app.cur && hs.length && hs.every(({ f }) => f?.type.startsWith('image/'))) { void fromImages(hs.map((x) => x.f!)); return; }
  let any = false;
  for (const { f, h: hp } of hs) {
    if (!f) continue;
    if (isPdf(f)) any = await openOne(f, await hp?.catch(() => undefined)) || any;
    else if (f.type.startsWith('image/') && app.cur) await placeImage(f, at);
    else toast(app.cur ? `${f.name} isn’t a PDF or an image.` : 'Drop a PDF to open it.', 'error');
  }
  if (any) begin();
});
$('#scroll').addEventListener('contextmenu', (e) => { if (!app.cur) return; e.preventDefault(); if (text) { toText(); pickWord(e); showMenu(editMenu(), e.clientX, e.clientY); return; } if (app.tool === 'read') { showMenu(textMenu(), e.clientX, e.clientY); return; } void selectAt(e).then(() => setTimeout(() => cmd('context', e))); });
window.addEventListener('beforeunload', (e) => { if (app.tabs.some((t) => t.info.dirty) || text || boxOpen() || typing()) { e.preventDefault(); e.returnValue = true; } });
(window as unknown as { launchQueue?: { setConsumer: (f: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue?.setConsumer(async (p) => { let any = false; for (const f of p.files) any = await openOne(await f.getFile(), f) || any; if (any) begin(); });

startPhone({ menus: MENUS, objectMenu, clip: (away) => void clip(away), paste: () => void pasteAny(), copyText: () => void copyText(), open: () => void open(), save: () => void save(), show, close: (t) => void closeTab(t), undo: () => void history('undo'), redo: () => void history('redo'), find: () => find() });
startFiles(async (info, name) => addTab(newTab(info, name)));
toolbar(store('toolbar') === '0');
theme(store('theme') ?? 'dark');
drawChrome(); drawStatus();
document.body.classList.add('up');
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register(site('sw.js')).catch(() => {});
