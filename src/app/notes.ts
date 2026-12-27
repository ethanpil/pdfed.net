// Comments with letters: text boxes and callouts, typed right on the page, and stamps.
import type { RGB } from '../core/content';
import { faceKey } from '../core/fonts';
import { leader, PAD, type Free } from '../core/freetext';
import { apply, viewPt, type Mat } from '../core/geom';
import type { ImageData2 } from '../core/engine';
import { app, cached, edit, emit, noSel, on, pageNo, store, type Tab } from './app';
import { register } from './commands';
import { btn, dateText, h, hex, pickFiles, s, site, toast, unhex } from './dom';
import { IMG, readImage } from './images';
import { boxControls, color, h4, number, opacity, row } from './panels';
import { api } from './rpc';
import { closeUp, stepBack, fingers, drag, handleTo, enders, extras, k, keyboard, live, overlay, pageAt, pageLayers, pageSize, ptIn, setDraft, setTool, toolDown, toolPanels, viewToPage, type PageEl } from './view';

type Pt = [number, number];
/** The box being typed in: a new one, or the comment `id`. */
type Open = { t: Tab; pid: number; id: number | null; free: Free; was: string; ta: HTMLTextAreaElement; look: { color: RGB; fill: RGB | null; width: number; alpha: number } };
export let open: Open | null = null;
/** The end of a callout being dragged. */
let tip: { id: number; at: Pt } | null = null;

const loaded = new Map<string, Promise<unknown>>();
/** The browser has to load a font itself to show it in a control. */
const css = (f: Free) => {
  const key = faceKey(f.family, f.bold, f.italic);
  if (key.startsWith('user:')) return 'sans-serif';
  if (!loaded.has(key)) { const x = new FontFace(`pe-${key}`, `url(${site(`fonts/${key}.ttf`)})`); loaded.set(key, x.load().then(() => { document.fonts.add(x); place(); }, () => loaded.delete(key))); }
  return `"pe-${key}",Arial,sans-serif`;
};
const pageEl = (pid: number): PageEl | undefined => live.get(pid);
/** Lays the control over the box, wherever the page is now. */
const place = () => {
  const o = open;
  if (!o) return;
  const e = pageEl(o.pid), i = pageNo(o.t, o.pid);
  if (!e || i < 0 || app.cur !== o.t) return;
  const { box, rot } = o.t.info.pages[i], [w, q] = pageSize(o.t, i), f = o.free, z = k(), at = (x: number, y: number) => viewPt(box, rot, ...apply(f.m, x, y)), a = at(0, 0), b = at(1, 0), { ta } = o;
  if (ta.parentElement !== e.div) e.div.append(ta);
  Object.assign(ta.style, {
    left: `${(a[0] / w) * 100}%`, top: `${(a[1] / q) * 100}%`, width: `${f.w * z}px`, minHeight: `${f.h * z}px`, transform: `rotate(${Math.atan2(b[1] - a[1], b[0] - a[0])}rad)`, padding: `${PAD * z}px`, fontSize: `${f.size * z}px`,
    fontFamily: css(f), fontWeight: f.bold ? '700' : '400', fontStyle: f.italic ? 'italic' : 'normal', textAlign: ['left', 'center', 'right'][f.align], color: hex(f.ink), background: o.look.fill ? hex(o.look.fill) : '#fff', caretColor: hex(f.ink), outlineColor: hex(o.look.color),
  });
  ta.style.height = '0'; ta.style.height = `${ta.scrollHeight}px`;
};
const tidy = (s: string) => s.replace(/\s+$/, '');
const start = (t: Tab, pid: number, id: number | null, free: Free, was: string, look: Open['look']) => {
  const ta = h('textarea', { class: 'boxed', 'aria-label': free.tip ? 'Callout text' : 'Text box', spellcheck: 'false', oninput: () => { place(); overlay(); emit('typed'); } });
  ta.value = was;
  ta.addEventListener('keydown', (e) => { if (e.isComposing || e.keyCode === 229) { e.stopPropagation(); return; } if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); finish(); setTool('select'); } else if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); } else if ((e.ctrlKey || e.metaKey) && /^[sp]$/i.test(e.key)) return; e.stopPropagation(); });
  for (const n of ['pointerdown', 'dblclick', 'contextmenu', 'copy', 'cut', 'paste']) ta.addEventListener(n, (e) => e.stopPropagation());
  open = { t, pid, id, free, was: tidy(was), ta, look };
  place(); overlay(); emit('tool');
  ta.focus({ preventScroll: true });
  closeUp(free.size * k() * 1.2, () => { const r = ta.getBoundingClientRect(); return [r.left, r.top]; });
  place();
};
/** Puts what was typed on the page. */
const finish = () => {
  const o = open;
  if (!o) return;
  open = null;
  const text = tidy(o.ta.value), { t, pid, id } = o;
  // Such as when its font can't be fetched. What was typed mustn't be lost.
  const again = (r: unknown) => { if (r || !text || open || app.cur !== t || pageNo(t, pid) < 0) return; if (id === null) setTool(o.free.tip ? 'callout' : 'freetext'); start(t, pid, id, o.free, o.was, o.look); open!.ta.value = o.ta.value; place(); };
  const high = o.ta.offsetHeight / k(), r = o.ta.getBoundingClientRect();
  // While the box is still there, as its place is what the view goes back to. Not if it was scrolled away, though.
  if (app.cur === t && r.bottom > 0 && r.top < innerHeight) stepBack();
  o.ta.remove(); overlay(); emit('tool');
  if (id === null) {
    if (!text) return;
    // What would hang off the end of the page is moved up onto it.
    const i = pageNo(t, pid);
    if (i >= 0 && app.cur === t) { const { box, rot } = t.info.pages[i], y = viewPt(box, rot, ...apply(o.free.m, 0, 0))[1], d = Math.min(y, y + high - pageSize(t, i)[1]), V = viewToPage(t, i); if (d > 0) o.free = { ...o.free, m: [...o.free.m.slice(0, 4), o.free.m[4] - V[2] * d, o.free.m[5] - V[3] * d] as unknown as Mat }; }
    let n = -1;
    void edit(async () => { n = pageNo(t, pid); if (n < 0) return null; t.sel = noSel(n); return api.addAnnot(t.info.id, n, { type: 'FreeText', geo: [], ...o.look, free: o.free, text, author: app.author }); })
      .then((r) => { again(r); if (r?.annot && app.cur === t && app.tool === 'select' && !open) { t.sel = { page: n, items: [], annots: [r.annot] }; emit('sel'); overlay(); } });
  } else if (text !== o.was) void edit(async () => { const p = pageNo(t, pid); return p < 0 ? null : text ? api.updateAnnots(t.info.id, p, [id], { text }) : api.remove(t.info.id, p, [], [id]); }, !!text).then(again);
};
/** Gives the keyboard back to the box being typed in. False if there is none. */
export const toBox = () => { if (!keyboard.away) open?.ta.focus({ preventScroll: true }); return !!open; };
/** Whether something typed isn't on the page yet. */
export const boxOpen = () => !!open && tidy(open.ta.value) !== open.was;
/** What is being typed, for the copy that is kept in case the browser is closed. */
export const boxDraft = (t: Tab) => (open?.t === t && boxOpen() && tidy(open.ta.value) ? { pid: open.pid, id: open.id, spec: { type: 'FreeText' as const, geo: [], ...open.look, free: open.free, text: tidy(open.ta.value), author: app.author } } : undefined);
enders.push(finish);
/** Ends the box being typed in, as something else is wanted now. False if there is none. */
export const endBox = () => { if (!open) return false; finish(); if (/^(freetext|callout)$/.test(app.tool)) setTool('select'); return true; };
document.addEventListener('pointerdown', (e) => {
  const on = e.target as Element;
  // A finger on the page can be about to scroll or zoom. It only ends the box if it turns out to be a tap.
  if (on.closest('.boxed,#props,.shead,.pfoot,dialog,.menu,.veil') || (e.pointerType === 'touch' && e.isTrusted && on.closest('#scroll') && !on.closest('input,select,textarea,button'))) return;
  endBox();
}, true);
pageLayers.push((_, e) => { if (open?.pid === e.id) place(); });
/** What has changed about the comment meanwhile, such as its font, shows here too. */
on(['content', 'sel'], () => {
  const o = open, c = o && o.id !== null ? cached(o.t, pageNo(o.t, o.pid)) : null, a = c?.annots.find((x) => x.id === o!.id);
  // It was deleted from the panel, or undone.
  if (o && c && !a) { open = null; o.ta.remove(); overlay(); return; }
  if (o && a?.free) { o.free = a.free; o.look = { color: a.color, fill: a.fill, width: a.width, alpha: a.alpha }; place(); if (document.activeElement === document.body) toBox(); }
});

const look = () => { const b = app.box; return { color: b.color, fill: b.fill, width: b.width, alpha: b.alpha }; };
/** A box with its top left corner at a spot of the page as it is shown. */
const boxAt = (t: Tab, page: number, x: number, y: number, w: number, height: number, to: Pt | null): Free => {
  const V = viewToPage(t, page), b = app.box, [W, H] = pageSize(t, page), min = b.size * 1.2 + PAD * 2;
  w = Math.min(Math.max(w, 40), W); height = Math.max(height, min);
  return { family: b.family, bold: b.bold, italic: b.italic, size: b.size, ink: b.ink, align: b.align, w, h: height, tip: to, m: [V[0], V[1], -V[2], -V[3], ...apply(V, Math.max(0, Math.min(x, W - w)), Math.max(0, Math.min(y, H - min)))] as Mat };
};
const box = (callout: boolean) => (ev: PointerEvent) => {
  const a = pageAt(ev, true), t = app.cur!;
  if (!a) return;
  const { e, p } = a, view = (z: Pt) => viewPt(t.info.pages[e.i].box, t.info.pages[e.i].rot, ...z), v0 = view(p);
  let q = p;
  drag(ev, e, (m) => {
    q = ptIn(e, m);
    setDraft({ page: e.i, el: [callout ? s('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: 'bx' }) : s('rect', { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), width: Math.abs(q[0] - p[0]), height: Math.abs(q[1] - p[1]), class: 'mq' })] });
  }, (_, cancelled) => {
    setDraft(null);
    const page = pageNo(t, e.id);
    if (cancelled || page < 0) return;
    let v1 = view(q);
    const small = Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) * k() < 12, hi = app.box.size * 1.2 + PAD * 2;
    if (callout) {
      if (small) v1 = [v0[0] + (v0[0] + 220 > pageSize(t, page)[0] ? -50 : 50), Math.max(hi, v0[1] - 50)];
      start(t, e.id, null, boxAt(t, page, v1[0] >= v0[0] ? v1[0] : v1[0] - 150, v1[1] - hi / 2, 150, hi, p), '', look());
    } else start(t, e.id, null, small ? boxAt(t, page, v0[0], v0[1] - hi / 2, 180, hi, null) : boxAt(t, page, Math.min(v0[0], v1[0]), Math.min(v0[1], v1[1]), Math.abs(v1[0] - v0[0]), Math.abs(v1[1] - v0[1]), null), '', look());
  });
};
toolDown.freetext = box(false);
toolDown.callout = box(true);
const boxPanel = (title: string, hint: string) => () => {
  const b = app.box, set = (x: Partial<typeof b>) => { Object.assign(b, x); if (open?.id === null) { const { color: c, fill, width, alpha, ...f } = b; open.look = { color: c, fill, width, alpha }; Object.assign(open.free, f); place(); overlay(); } emit('tool'); toBox(); };
  return [h('h3', null, title), ...boxControls(b, (x) => set(x as Partial<typeof b>)), h4('Frame'), row(color('Line', b.width ? b.color : null, (v) => set(v ? { color: v, width: b.width || 1 } : { width: 0 }), true), color('Fill', b.fill, (v) => set({ fill: v }), true)),
    row(number('Width', b.width, (n) => set({ width: n }), { min: 0, step: 0.5 }), opacity(b.alpha, (n) => set({ alpha: n }))), h('p', { class: 'hint' }, hint)];
};
toolPanels.freetext = boxPanel('Text box', 'Click the page, or drag to say how wide the box should be, then type. It stays a comment: other PDF apps can list, change or remove it. For text that becomes part of the page, use the Text tool.');
toolPanels.callout = boxPanel('Callout', 'Press on what you want to point at, drag to where the text should be, then type.');

// ---- the end of a callout
const selected = (t: Tab, e: PageEl) => (t.sel.page === e.i && t.sel.annots.length === 1 && !t.sel.items.length ? cached(t, e.i)?.annots.find((a) => a.id === t.sel.annots[0]) : undefined);
extras.push((t, e) => {
  const line = (f: Pick<Free, 'm' | 'w' | 'h'>, to: Pt, c: RGB) => { const l = leader(f, to); return s('polyline', { points: l.join(' '), class: 'lead', style: `stroke:${hex(c)}` }); };
  if (open?.pid === e.id && open.free.tip) return [line({ ...open.free, h: Math.max(open.free.h, open.ta.offsetHeight / k()) }, open.free.tip, open.look.color)];
  const a = app.tool === 'select' ? selected(t, e) : undefined, to = a && tip?.id === a.id ? tip.at : a?.free?.tip;
  if (!a?.free || !to) return [];
  return [...(tip ? [line(a.free, to, a.color)] : []), ...(fingers() ? [s('circle', { cx: to[0], cy: to[1], r: 22 / k(), class: 'ht', 'data-tip': '' })] : []), s('circle', { cx: to[0], cy: to[1], r: 5 / k(), class: 'hd', 'data-tip': '', style: 'cursor:move' })];
});
document.querySelector('#scroll')!.addEventListener('pointerdown', (x) => {
  const ev = x as PointerEvent, t = app.cur;
  if (!t || ev.button || !(ev.target as Element).hasAttribute?.('data-tip')) return;
  const e = [...live.values()].find((l) => l.div.contains(ev.target as Element)), a = e && selected(t, e);
  if (!e || !a?.free) return;
  ev.preventDefault(); ev.stopPropagation();
  const to = handleTo(ev, e, a.free.tip ?? undefined);
  drag(ev, e, (m) => { if (!tip && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 4) return; tip = { id: a.id, at: to(m) }; overlay(); }, (_, cancelled) => {
    const to = tip;
    if (!to || cancelled) { tip = null; overlay(); return; }
    void edit(async () => { const p = pageNo(t, e.id); return p < 0 ? null : api.updateAnnots(t.info.id, p, [a.id], { free: { tip: to.at } }); }, true).then(() => { tip = null; overlay(); });
  });
}, true);

// ---- stamps
type StampKind = { text: string; color: RGB; image?: ImageData2; name?: string };
const GREEN: RGB = [0.1, 0.5, 0.2], RED: RGB = [0.78, 0.12, 0.12], BLUE: RGB = [0.1, 0.3, 0.7];
const STAMPS: StampKind[] = [['APPROVED', GREEN], ['REVIEWED', GREEN], ['PAID', GREEN], ['FINAL', GREEN], ['RECEIVED', BLUE], ['REVISED', BLUE], ['COPY', BLUE], ['SIGN HERE', BLUE], ['DRAFT', RED], ['CONFIDENTIAL', RED], ['REJECTED', RED], ['VOID', RED], ['URGENT', RED], ['EXPIRED', RED]].map(([text, c]) => ({ text: text as string, color: c as RGB }));
const read = (): StampKind[] => { try { const v = JSON.parse(store('stamps') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x?.text === 'string' && Array.isArray(x.color)) : []; } catch { return []; } };
let own = read(), pictures: StampKind[] = [], cur: StampKind = STAMPS[0], dated = false, typed = '', ink = RED, over: { pid: number; p: Pt } | null = null;
const HIGH = 34;
/** Changes the list as it is now, as another window can have added to it. */
const keepOwn = (f: (l: StampKind[]) => StampKind[]) => { const was = JSON.stringify(cur); own = f(read()); cur = own.find((x) => JSON.stringify(x) === was) ?? cur; store('stamps', JSON.stringify(own)); };
window.addEventListener('storage', (e) => { if (e.key !== 'stamps') return; const was = JSON.stringify(cur); own = read(); cur = own.find((x) => JSON.stringify(x) === was) ?? cur; if (app.tool === 'stamp') emit('tool'); });
const sizeOf = (x: StampKind): Pt => { if (!x.image) return [x.text.length * HIGH * 0.36 + HIGH * 0.7, HIGH]; const z = Math.min(150 / x.image.w, 100 / x.image.h, 1); return [x.image.w * z, x.image.h * z]; };
let stamping = false;
toolDown.stamp = (ev) => {
  const a = pageAt(ev, true), t = app.cur!, x = cur;
  if (!a || stamping) return;
  stamping = true;
  const sub = dated && !x.image ? [app.author, dateText(true)].filter(Boolean).join(', ') : undefined;
  let n = -1;
  void edit(async () => {
    n = pageNo(t, a.e.id);
    if (n < 0) return null;
    t.sel = noSel(n);
    return api.addStamp(t.info.id, n, { text: x.text, sub, color: x.color, at: a.p, ang: (t.info.pages[n].rot * Math.PI) / 180, height: x.image ? sizeOf(x)[1] : sub ? HIGH * 1.3 : HIGH }, app.author, x.image);
  }).finally(() => { stamping = false; }).then((r) => { if (r?.annot && app.cur === t && app.tool === 'stamp') { setTool('select'); t.sel = { page: n, items: [], annots: [r.annot] }; emit('sel'); overlay(); } });
};
document.querySelector('#scroll')!.addEventListener('pointermove', (ev) => { if (app.tool !== 'stamp' || (ev as PointerEvent).pointerType === 'touch') return; const a = pageAt(ev as PointerEvent, true); over = a && { pid: a.e.id, p: a.p }; overlay(); });
extras.push((t, e) => {
  if (app.tool !== 'stamp' || over?.pid !== e.id) return [];
  const [w, q] = sizeOf(cur), side = t.info.pages[e.i].rot % 180, W = side ? q : w, H = side ? w : q;
  return [s('rect', { x: over.p[0] - W / 2, y: over.p[1] - H / 2, width: W, height: H, class: 'mq' })];
});
const stampBtn = (x: StampKind, forget?: () => void) => {
  const b = h('button', { type: 'button', class: `stp${x === cur ? ' on' : ''}`, 'aria-pressed': String(x === cur), style: `color:${hex(x.color)}`, onclick: () => { cur = x; emit('tool'); } }, x.image ? x.name ?? 'Image' : x.text);
  return forget ? h('div', { class: 'own' }, b, btn('trash', `Remove the stamp ${x.name ?? x.text}`, () => { forget(); if (cur === x) cur = STAMPS[0]; emit('tool'); })) : b;
};
const addOwn = () => {
  const text = typed.trim();
  if (!text) { toast('Type what the stamp should say.', 'error'); return; }
  const x = { text, color: ink };
  cur = x; typed = ''; keepOwn((l) => [x, ...l.filter((y) => JSON.stringify(y) !== JSON.stringify(x))]); emit('tool');
};
const fromPicture = async () => { const [f] = await pickFiles(IMG); if (f) try { cur = { text: 'Image', name: f.name, color: [0, 0, 0], image: await readImage(f) }; pictures.unshift(cur); if (app.tool !== 'stamp') setTool('stamp'); else emit('tool'); } catch (e) { toast((e as Error).message, 'error'); } };
toolPanels.stamp = () => [
  h('h3', null, 'Stamp'),
  h('div', { class: 'stamps' }, ...STAMPS.map((x) => stampBtn(x))),
  ...(own.length || pictures.length ? [h4('Yours'), ...own.map((x) => stampBtn(x, () => keepOwn((l) => l.filter((y) => JSON.stringify(y) !== JSON.stringify(x))))), ...pictures.map((x) => stampBtn(x, () => { pictures = pictures.filter((y) => y !== x); }))] : []),
  row(h('label', null, h('input', { type: 'checkbox', checked: dated, onchange: (e: Event) => { dated = (e.target as HTMLInputElement).checked; } }), 'Add name and date')),
  h4('New stamp'),
  h('div', { class: 'row' }, h('input', { type: 'text', 'aria-label': 'Words on the stamp', placeholder: 'Words on the stamp', maxlength: '60', value: typed, oninput: (e: Event) => { typed = (e.target as HTMLInputElement).value; }, onkeydown: (e: KeyboardEvent) => { if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return; (e.target as HTMLElement).blur(); addOwn(); } }), h('input', { type: 'color', 'aria-label': 'Color of the stamp', value: hex(ink), oninput: (e: Event) => { ink = unhex((e.target as HTMLInputElement).value); } })),
  h('div', { class: 'row' }, h('button', { type: 'button', class: 'b', onclick: addOwn }, 'Add'), h('button', { type: 'button', class: 'b', onclick: () => void fromPicture() }, 'From an image…')),
  h('p', { class: 'hint' }, 'Click the page where the stamp should go. You can move and resize it afterwards.'),
];
on(['tool'], () => { if (app.tool !== 'stamp') over = null; });
register({ editBox: () => {
  const t = app.cur, a = t && t.sel.annots.length === 1 ? cached(t, t.sel.page)?.annots.find((x) => x.id === t.sel.annots[0]) : null;
  if (t && a?.free && open?.id !== a.id) { finish(); start(t, t.info.pages[t.sel.page].id, a.id, a.free, a.text, { color: a.color, fill: a.fill, width: a.width, alpha: a.alpha }); }
} });
