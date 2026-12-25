// Headers, footers, page numbers, Bates numbers and watermarks: on many pages at once, and off again.
import { FAMILY_LIST } from '../core/families';
import type { ImageData2, StampSpec } from '../core/engine';
import type { RGB } from '../core/content';
import { app, busy, edit, pageNo, store, type Tab } from './app';
import { register } from './commands';
import { dateText, dialog, field, h, pickFiles, toast } from './dom';
import { readImage } from './images';
import { pageField } from './ranges';
import { api } from './rpc';
import { endText } from './view';

const rgb = (s: string): RGB => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as RGB;
const fontField = (is = 'arimo') => field('Font', h('select', { name: 'font' }, ...[...new Set(FAMILY_LIST.map((f) => f.group))].map((g) => h('optgroup', { label: g }, ...FAMILY_LIST.filter((f) => f.group === g).map((f) => h('option', { value: f.key, selected: f.key === is }, f.label))))));
const num = (label: string, name: string, value: string, min: string, max: string, p: Record<string, unknown> = {}) => field(label, h('input', { name, type: 'number', value, min, max, required: true, ...(/^[zmwa]$/.test(name) ? { step: 'any' } : {}), ...p }));
const colorField = (is: string) => field('Color', h('input', { name: 'color', type: 'color', value: is }));
const pair = (...k: HTMLElement[]) => h('div', { class: 'pair' }, ...k);
const POS = ['Bottom center', 'Bottom right', 'Bottom left', 'Top center', 'Top right', 'Top left'];
const where = (s: string): Pick<StampSpec, 'kind' | 'x'> => ({ kind: s.startsWith('Top') ? 'Header' : 'Footer', x: s.endsWith('left') ? 0 : s.endsWith('right') ? 2 : 1 });
const posField = (is = POS[0]) => field('Position', h('select', { name: 'pos' }, ...POS.map((x) => h('option', { selected: x === is }, x))));
const start = async (): Promise<Tab | null> => { await endText(); await busy(); return app.cur; };
/** Puts `specs` on the pages, wherever they have got to meanwhile. */
const put = (t: Tab, pages: number[], specs: StampSpec[], first = 1, run = false) => {
  const ids = pages.map((i) => t.info.pages[i].id);
  return edit((d) => api.stamp(d.info.id, ids.map((x) => pageNo(d, x)).filter((i) => i >= 0), specs, first, run));
};
const base = (t: Tab) => t.name.replace(/\.pdf$/i, '');

const numbers = async () => {
  const t = await start();
  if (!t) return;
  const on = pageField(t);
  const r = await dialog('Add page numbers', [field('Format', h('select', { name: 'f' }, ...([['{page}', '1'], ['Page {page}', 'Page 1'], ['{page} / {pages}', '1 / 10'], ['Page {page} of {pages}', 'Page 1 of 10']] as const).map(([v, l]) => h('option', { value: v }, l)))), posField(),
    pair(num('Number of page 1', 's', '1', '-9999', '9999999'), num('Font size', 'z', '10', '4', '72')), on.el], 'Add numbers');
  if (r && app.cur === t) void put(t, on.read(), [{ ...where(r.data.pos), text: r.data.f, family: 'arimo', size: +r.data.z, rgb: [0, 0, 0], alpha: 1, margin: 28 }], +r.data.s);
};
const headers = async () => {
  const t = await start();
  if (!t) return;
  const on = pageField(t), names = ['Top left', 'Top center', 'Top right', 'Bottom left', 'Bottom center', 'Bottom right'];
  const ins = names.map((n) => h('input', { name: n, 'aria-label': n, placeholder: n.split(' ')[1].replace(/^./, (c) => c.toUpperCase()) }));
  let last = ins[1];
  for (const i of ins) i.addEventListener('focus', () => { last = i; });
  const token = (label: string, s: string) => h('button', { type: 'button', class: 'b', onclick: () => { last.setRangeText(s, last.selectionStart ?? last.value.length, last.selectionEnd ?? last.value.length, 'end'); last.focus(); } }, label);
  const r = await dialog('Header and footer', [h('h4', null, 'Header'), h('div', { class: 'three' }, ...ins.slice(0, 3)), h('h4', null, 'Footer'), h('div', { class: 'three' }, ...ins.slice(3)),
    h('div', { class: 'toks' }, h('span', null, 'Insert'), token('Page number', '{page}'), token('Page count', '{pages}'), token('Date', dateText()), token('File name', base(t))),
    pair(fontField(), num('Font size', 'z', '10', '4', '72')), pair(colorField('#000000'), num('Margin (points)', 'm', '28', '0', '300')), pair(num('Number of page 1', 's', '1', '-9999', '9999999'), on.el)], 'Add', { wide: true });
  if (!r || app.cur !== t) return;
  const specs = names.flatMap((n): StampSpec[] => (r.data[n]?.trim() ? [{ ...where(n), text: r.data[n].trim(), family: r.data.font, size: +r.data.z, rgb: rgb(r.data.color), alpha: 1, margin: +r.data.m }] : []));
  if (specs.length) void put(t, on.read(), specs, +r.data.s); else toast('Type what the header or footer should say.', 'error');
};
const bates = async () => {
  const t = await start();
  if (!t) return;
  const on = pageField(t);
  let was = { pre: '', post: '', next: 1, digits: 6, pos: 'Bottom right' };
  try { was = { ...was, ...JSON.parse(store('bates') ?? '{}') }; } catch { /* start over */ }
  const sample = h('p', { class: 'hint', style: 'margin:4px 0 12px' }), form = (d: Record<string, string>, n: number) => d.pre + String(n).padStart(+d.digits, '0') + d.post;
  const body = [pair(field('Prefix', h('input', { name: 'pre', value: was.pre })), field('Suffix', h('input', { name: 'post', value: was.post }))), pair(num('First number', 's', String(was.next), '0', '999999999999'), num('Digits', 'digits', String(was.digits), '1', '15')), sample,
    pair(posField(was.pos), num('Font size', 'z', '10', '4', '72')), on.el];
  const show = () => { const v = (n: string) => sample.closest('form')?.querySelector<HTMLInputElement>(`[name=${n}]`)?.value; sample.textContent = `The first page gets ${form({ pre: v('pre') ?? was.pre, post: v('post') ?? was.post, digits: v('digits') || String(was.digits) }, +(v('s') || was.next))}`; };
  for (const e of body) if (e instanceof HTMLElement) e.addEventListener('input', show);
  show();
  const r = await dialog('Bates numbers', body, 'Add numbers');
  if (!r || app.cur !== t) return;
  const pages = on.read(), n = +r.data.s, pad = '0'.repeat(+r.data.digits);
  if (await put(t, pages, [{ ...where(r.data.pos), text: `${r.data.pre}{page:${pad.length}}${r.data.post}`, family: 'arimo', size: +r.data.z, rgb: [0, 0, 0], alpha: 1, margin: 28 }], n, true)) {
    store('bates', JSON.stringify({ pre: r.data.pre, post: r.data.post, digits: +r.data.digits, pos: r.data.pos, next: n + pages.length }));
    toast(`Numbered ${form(r.data, n)} to ${form(r.data, n + pages.length - 1)}. The next file goes on from there.`);
  }
};
const watermark = async () => {
  const t = await start();
  if (!t) return;
  const on = pageField(t);
  let im: ImageData2 | null = null;
  const words = h('div', null, field('Text', h('input', { name: 'text', value: 'CONFIDENTIAL', list: 'wm', required: true })), h('datalist', { id: 'wm' }, ...['CONFIDENTIAL', 'DRAFT', 'COPY', 'SAMPLE', 'DO NOT COPY', 'VOID'].map((x) => h('option', { value: x }))), pair(fontField(), colorField('#c00000')), field('Font size', h('input', { name: 'z', type: 'number', step: 'any', min: '4', max: '1000', placeholder: 'Fit to the page' })));
  const name = h('span', { class: 'hint' }, 'No image chosen yet'), choose = h('button', { type: 'button', class: 'b', onclick: async () => { const [f] = await pickFiles('image/*'); if (f) try { im = await readImage(f); name.textContent = f.name; choose.setCustomValidity(''); } catch (e) { toast((e as Error).message, 'error'); } } }, 'Choose image…');
  const image = h('div', { hidden: true }, h('div', { class: 'pair' }, choose, name), num('Width, % of the page', 'w', '50', '1', '100'));
  const type = h('select', { name: 'type', onchange: () => { const pic = type.value === 'image'; words.hidden = pic; image.hidden = !pic; for (const [el, off] of [[words, pic], [image, !pic]] as const) el.querySelectorAll<HTMLInputElement>('input,select').forEach((x) => { x.disabled = off; }); } }, h('option', { value: 'text' }, 'Text'), h('option', { value: 'image' }, 'Image'));
  image.querySelectorAll('input').forEach((x) => { x.disabled = true; });
  const r = await dialog('Watermark', [field('Watermark', type), words, image, pair(num('Opacity, %', 'a', '25', '1', '100'), field('Angle', h('select', { name: 'angle' }, h('option', { value: '45' }, 'Diagonal, rising'), h('option', { value: '0' }, 'Level'), h('option', { value: '-45' }, 'Diagonal, falling'), h('option', { value: '90' }, 'Upright')))),
    field('Place', h('select', { name: 'place' }, h('option', { value: 'front' }, 'In front of the page'), h('option', { value: 'back' }, 'Behind the page'))), on.el], 'Add watermark');
  if (!r || app.cur !== t) return;
  if (r.data.type === 'image' && !im) { toast('Choose an image for the watermark first.', 'error'); return; }
  const both = { kind: 'Watermark' as const, x: 1 as const, alpha: +r.data.a / 100, angle: +r.data.angle, behind: r.data.place === 'back', margin: 0 };
  if (await put(t, on.read(), [im && r.data.type === 'image' ? { ...both, image: im, width: +r.data.w / 100 } : { ...both, text: r.data.text, family: r.data.font, bold: true, size: +r.data.z || 0, rgb: rgb(r.data.color) }])) toast('Watermark added. Page > Remove watermarks takes it off again.');
};
const off = (kinds: StampSpec['kind'][], none: string, done: (n: string) => string) => async () => {
  await endText();
  let n = 0;
  const r = await edit(async (d) => { const x = await api.unstamp(d.info.id, kinds); n = x.pages; return x; });
  if (r) toast(n ? done(`${n} ${n === 1 ? 'page' : 'pages'}`) : none);
};
register({
  pageNumbers: numbers, headers, bates, watermark,
  noWatermark: off(['Watermark'], 'No watermarks were found that are marked as such. Others can be selected on the page and deleted.', (n) => `Removed watermarks from ${n}.`),
  noHeaders: off(['Header', 'Footer'], 'No headers or footers were found that are marked as such. Others can be selected on the page and deleted.', (n) => `Removed headers, footers and page numbers from ${n}.`),
});
