// Making files out of files: a smaller copy, several parts, single pages, or a PDF of pictures.
import { zipSync } from 'fflate';
import type { DocInfo, ImageData2 } from '../core/engine';
import { app, busy, edit, emit, noSel, on, pageNo, type Tab } from './app';
import { register } from './commands';
import { btn, dialog, field, h, pickFiles, toast } from './dom';
import { IMG, readImage } from './images';
import { pickedPages } from './panels';
import { pageField, parseRange } from './ranges';
import { checkMarks } from './redact';
import { api } from './rpc';
import { fingers, endText, goPage } from './view';

export const download = (b: Blob, name: string) => { const u = URL.createObjectURL(b), a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
const SIZES: Record<string, [string, number, number]> = { letter: ['Letter (8.5 × 11 in)', 612, 792], a4: ['A4 (210 × 297 mm)', 595.28, 841.89], legal: ['Legal (8.5 × 14 in)', 612, 1008], a3: ['A3 (297 × 420 mm)', 841.89, 1190.55], a5: ['A5 (148 × 210 mm)', 419.53, 595.28], tabloid: ['Tabloid (11 × 17 in)', 792, 1224] };
const us = () => /^en-(US|CA)|^es-MX/.test(navigator.language);
const sizes = (is: string) => Object.entries(SIZES).map(([k, v]) => h('option', { value: k, selected: k === is }, v[0]));
export const sizeFields = () => [field('Size', h('select', { name: 'size' }, ...sizes(us() ? 'letter' : 'a4'))), field('Direction', h('select', { name: 'o' }, h('option', { value: 'p' }, 'Portrait'), h('option', { value: 'l' }, 'Landscape')))];
export const sizeOf = (d: Record<string, string>): [number, number] => { const [, w, q] = SIZES[d.size]; return d.o === 'l' ? [q, w] : [w, q]; };

let show: (info: DocInfo, name: string) => Promise<unknown> = async () => {};
/** `open` shows a new document. */
export const startFiles = (open: typeof show) => { show = open; };
const pdf = (b: Uint8Array) => new Blob([b as BlobPart], { type: 'application/pdf' });
const base = (t: Tab) => t.name.replace(/\.pdf$/i, '');
const count = (n: number, w = 'page') => `${n} ${w}${n === 1 ? '' : 's'}`;
export const weigh = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`);
const fail = (e: unknown) => toast((e as Error).message, 'error');
/** The current document with nothing left half done, or null. */
const ready = async (): Promise<Tab | null> => { await endText(); await busy(); return app.cur; };

/** Shows how far something is while `step` goes on, which gives how much is done and of how much, or null at the end. False if it was stopped. */
const progress = async (title: string, step: () => Promise<[number, number, string] | null>): Promise<boolean> => {
  let on = true;
  const bar = h('progress', { max: '1', value: '0' }), what = h('p', null, 'Starting…');
  const d = h('dialog', { onclose: () => { on = false; } }, h('h2', null, title), what, bar, h('footer', null, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'b', onclick: () => d.close() }, 'Cancel')));
  document.body.append(d); d.showModal();
  try {
    while (on) {
      const r = await step();
      if (!r) return on;
      bar.max = Math.max(1, r[1]); bar.value = r[0]; what.textContent = r[2];
    }
    return false;
  } finally { d.remove(); }
};
const LEVELS: Record<string, [string, { ppi: number; quality: number; print: boolean }]> = {
  high: ['Good enough to print (220 pixels per inch)', { ppi: 220, quality: 0.85, print: true }],
  mid: ['Balanced (150 pixels per inch)', { ppi: 150, quality: 0.75, print: false }],
  low: ['Smallest, for the screen (96 pixels per inch)', { ppi: 96, quality: 0.6, print: false }],
};
const smaller = async () => {
  const t = await ready();
  if (!t || !(await checkMarks()) || app.cur !== t) return;
  const r = await dialog('Save a smaller copy', [h('p', null, 'Pictures get no more pixels than they need for the size they are shown at. Text and drawings stay sharp. Your open file doesn’t change.'), field('Pictures', h('select', { name: 'l' }, ...Object.entries(LEVELS).map(([k, [l]]) => h('option', { value: k, selected: k === 'mid' }, l))))], 'Continue');
  if (!r || app.cur !== t) return;
  const id = t.info.id;
  try {
    await api.shrinkStart(id, LEVELS[r.data.l][1]);
    if (!(await progress('Making a smaller copy', async () => { const s = await api.shrinkStep(id); return s.end ? null : [s.done, s.of, s.what === 'pages' ? `Looking at page ${s.done} of ${s.of}` : `Picture ${s.done} of ${s.of}`]; }))) { await api.shrinkStop(id); return; }
    const { bytes, was } = await api.shrinkEnd(id);
    if (bytes.length > was * 0.98) { toast(`This file is already about as small as it gets (${weigh(was)}).`); return; }
    if (await dialog(`${weigh(was)} is now ${weigh(bytes.length)}`, [h('p', null, `That is ${Math.round(100 - (bytes.length / was) * 100)}% smaller. It is saved as a new file, so you can compare the two.`)], 'Save copy')) { download(pdf(bytes), `${base(t)}-small.pdf`); toast(`Saved a copy of ${weigh(bytes.length)}.`); }
  } catch (e) { void api.shrinkStop(id); fail(e); }
};

/** Pages as people write them: 1-3, 8. */
const said = (p: number[]) => { const out: string[] = []; for (let i = 0; i < p.length;) { let j = i; while (p[j + 1] === p[j] + 1) j++; out.push(j > i ? `${p[i] + 1}-${p[j] + 1}` : String(p[i] + 1)); i = j + 1; } return out.length > 4 ? `${count(p.length)}` : out.join(', '); };
const saveAs = async (t: Tab, p: number[]) => {
  if (!(await checkMarks(p)) || app.cur !== t) return false;
  download(pdf(await api.save(t.info.id, p)), `${base(t)}-${p.length > 1 ? 'pages' : 'page'}-${said(p).replace(/, /g, ',')}.pdf`);
  return true;
};
const extractPicked = async () => { const t = await ready(); if (t) try { const p = pickedPages(t); if (await saveAs(t, p)) toast(`Saved ${count(p.length)} as a new PDF.`); } catch (e) { fail(e); } };
const extract = async () => {
  const t = await ready();
  if (!t) return;
  const on = pageField(t, 'picked');
  const r = await dialog('Extract pages', [h('p', null, 'The pages are saved as a new PDF.'), on.el, h('label', { class: 'chk' }, h('input', { type: 'checkbox', name: 'cut' }), 'Delete them from this file')], 'Extract');
  if (!r || app.cur !== t) return;
  const p = on.read(), all = p.length >= t.info.pages.length, ids = p.map((i) => t.info.pages[i].id);
  try {
    if (!(await saveAs(t, p))) return;
    if (r.data.cut && !all && !(await edit((d) => { t.psel = new Set(); return api.deletePages(d.info.id, ids.map((x) => pageNo(d, x)).filter((i) => i >= 0)); }, false, t))) return;
    toast(`Saved ${count(p.length)} as a new PDF${r.data.cut ? (all ? '. They stay here too, as a PDF needs at least one page' : ' and deleted them here') : ''}.`);
  } catch (e) { fail(e); }
};
const split = async () => {
  const t = await ready();
  if (!t) return;
  const n = t.info.pages.length;
  if (n < 2) { toast('This PDF has only one page.', 'error'); return; }
  const each = h('input', { name: 'n', type: 'number', min: '1', max: String(n - 1), value: '1', required: true }), list = h('input', { name: 'list', placeholder: '1-3; 4-8; 9-', disabled: true });
  const parts = (): number[][] | null => {
    if (how.value === 'each') { const k = Math.max(1, Math.floor(+each.value) || 1); return Array.from({ length: Math.ceil(n / k) }, (_, i) => Array.from({ length: Math.min(k, n - i * k) }, (_, j) => i * k + j)); }
    const out = list.value.split(';').filter((x) => x.trim()).map((x) => parseRange(x, n));
    return out.length && out.every((x) => x) ? (out as number[][]) : null;
  };
  const a = field('Pages in each', each), b = h('div', { hidden: true }, field('Files', list), h('p', null, 'Put a semicolon between files. 1-3; 4-8, 10; 9 makes three.')), note = h('p', { class: 'hint' });
  const see = () => { const l = how.value !== 'each', p = parts(); a.hidden = l; b.hidden = !l; each.disabled = l; list.disabled = !l; list.setCustomValidity(!l || p ? '' : `Use page numbers from 1 to ${n}, such as 1-3; 4-8.`); note.textContent = p ? `Makes ${count(p.length, 'file')}${p.length > 1 ? ', together in a ZIP file' : ''}.` : ''; };
  const how = h('select', { name: 'how', onchange: see }, h('option', { value: 'each' }, 'After a number of pages'), h('option', { value: 'list' }, 'At pages I choose'));
  each.oninput = list.oninput = see; see();
  const r = await dialog('Split into several files', [field('Split', how), a, b, note], 'Split');
  const p = parts();
  if (!r || !p || app.cur !== t) return;
  if (!(await checkMarks([...new Set(p.flat())])) || app.cur !== t) return;
  try {
    const out: Record<string, Uint8Array> = {}, z = String(p.length).length;
    if (!(await progress('Splitting', async () => {
      const i = Object.keys(out).length;
      if (i === p.length) return null;
      out[`${base(t).replace(/[\\/]/g, '_')}-${String(i + 1).padStart(z, '0')}-${p[i].length > 1 ? 'pages' : 'page'}-${said(p[i]).replace(/, /g, ',')}.pdf`] = await api.save(t.info.id, p[i]);
      return [i + 1, p.length, `File ${i + 1} of ${p.length}`];
    }))) return;
    const [one] = Object.entries(out);
    if (p.length === 1) download(pdf(one[1]), one[0]); else download(new Blob([zipSync(out, { level: 0 }) as BlobPart], { type: 'application/zip' }), `${base(t)}-split.zip`);
    toast(`Split into ${count(p.length, 'file')}.`);
  } catch (e) { fail(e); }
};
const rotate = async () => {
  const t = await ready();
  if (!t) return;
  const on = pageField(t, 'picked'), r = await dialog('Rotate pages', [on.el, field('Turn', h('select', { name: 'a' }, h('option', { value: '90' }, 'Right'), h('option', { value: '-90' }, 'Left'), h('option', { value: '180' }, 'Upside down')))], 'Rotate');
  if (!r || app.cur !== t) return;
  const ids = on.read().map((i) => t.info.pages[i].id);
  void edit((d) => api.rotatePages(d.info.id, ids.map((x) => pageNo(d, x)).filter((i) => i >= 0), +r.data.a), true);
};
const move = async () => {
  const t = await ready();
  if (!t) return;
  const n = t.info.pages.length, on = pageField(t, 'picked');
  const r = await dialog('Move pages', [on.el, field('To', h('select', { name: 'to' }, h('option', { value: '0' }, 'The beginning'), h('option', { value: String(n) }, 'The end'), ...Array.from({ length: n - 1 }, (_, i) => h('option', { value: String(i + 1) }, `After page ${i + 1}`))))], 'Move');
  if (!r || app.cur !== t) return;
  const p = on.read();
  t.psel = new Set();
  if (await edit((d) => api.movePages(d.info.id, p, +r.data.to))) goPage(+r.data.to - p.filter((i) => i < +r.data.to).length);
};

/** Reads pictures in the order of their names. Says which can't be read. */
const pictures = async (fs: File[]): Promise<ImageData2[]> => {
  const out: ImageData2[] = [], bad: string[] = [];
  for (const f of fs.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) try { out.push(await readImage(f)); } catch { bad.push(f.name); }
  if (bad.length) toast(`Your browser can’t read ${bad.length > 3 ? `${bad.length} of these files` : bad.join(', ')}.`, 'error');
  return out;
};
const layout = (n: number, ok: string) => dialog(n === 1 ? 'PDF from an image' : `PDF from ${n} images`, [h('p', null, n === 1 ? 'The image gets a page of its own.' : 'Each image gets a page, in the order of the file names.'), field('Page size', h('select', { name: 'size' }, h('option', { value: '' }, 'As large as the image'), ...sizes(''))), field('Margin (points)', h('input', { name: 'm', type: 'number', min: '0', max: '200', value: '0', required: true }))], ok);
const spec = (d: Record<string, string>) => ({ size: d.size ? ([SIZES[d.size][1], SIZES[d.size][2]] as [number, number]) : null, margin: +d.m });
/** Makes a new document with a page for each picture. */
export const fromImages = async (fs?: File[]) => {
  await endText();
  fs ??= await pickFiles(IMG, true);
  const r = fs.length ? await layout(fs.length, 'Create') : null;
  if (!r) return;
  toast(fs.length > 1 ? 'Reading the images…' : 'Reading the image…');
  try {
    const ims = await pictures(fs);
    if (ims.length) { await show(await api.fromImages(ims, spec(r.data)), `${fs.length > 1 ? 'Images' : fs[0].name.replace(/\.\w+$/, '')}.pdf`); if (ims.length === fs.length) toast(`Made a PDF with ${count(ims.length)}. Save it to keep it.`); }
  } catch (e) { fail(e); }
};
const imagePages = async () => {
  const t = app.cur, fs = t ? await pickFiles(IMG, true) : [], r = fs.length ? await layout(fs.length, 'Add pages') : null;
  if (!t || !r) return;
  try {
    const ims = await pictures(fs);
    let at = 0;
    if (ims.length && (await edit((d) => api.imagePages(d.info.id, (at = Math.max(...pickedPages(d)) + 1), ims, spec(r.data)), false, t))) { if (app.cur === t) goPage(at); toast(`Added ${count(ims.length)}.`); }
  } catch (e) { fail(e); }
};

// ---- all pages side by side
export const organizing = () => document.body.classList.contains('org');
export const organize = async (on = !organizing()) => {
  if (on === organizing()) return;
  if (on) { await endText(); if (!app.cur) return; app.cur.sel = noSel(app.cur.page); emit('sel'); /* Taps add to what is picked, and one page may just have been looked at. */ if (fingers() && app.cur.psel.size < 2) app.cur.psel.clear(); }
  document.body.classList.toggle('org', on);
  emit('page');
  document.querySelector<HTMLElement>(on ? '.plist' : '#scroll')?.focus({ preventScroll: true });
};
on(['tabs'], () => { if (!app.cur && organizing()) void organize(false); });
// The tools are for the page behind.
on(['tool'], () => { if (app.tool !== 'select' && organizing()) void organize(false); });
document.querySelector('#pages .phead')?.after(h('div', { class: 'otool' }, ...([['Insert…', 'plus', 'insertMenu'], ['Select all', 'check', 'allPages'], ['Rotate left', 'rotl', 'pageRotL'], ['Rotate right', 'rotr', 'pageRotR'], ['Duplicate', 'copy', 'pageDuplicate'], ['Extract', 'save', 'extract'], ['Split…', 'crop', 'split'], ['Delete', 'trash', 'pageDelete']] as const).map(([l, i, c]) => { const b = btn(i, l, (e) => void import('./commands').then((m) => m.cmd(c, e)), { class: 'b' }); b.append(l); return b; }),
  h('span', { class: 'grow' }), h('button', { type: 'button', class: 'b pri', onclick: () => organize(false) }, 'Done')));
register({ smaller, extract: extractPicked, extractPages: extract, split, rotatePages: rotate, movePagesTo: move, fromImages: () => fromImages(), imagePages, organize: () => organize() });
