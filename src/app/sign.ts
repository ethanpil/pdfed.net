// Signatures: drawn, typed or from a picture, kept in this browser and put on
// the page as ordinary content.
import type { RGB } from '../core/content';
import { inkPath } from '../core/annots';
import type { Box, Mat } from '../core/geom';
import { toView } from '../core/geom';
import type { PageContent } from '../core/engine';
import { app, edit, emit, on, pageNo, settled, store, type Tab } from './app';
import { btn, dateText, dialog, h, hex, s, site, toast } from './dom';
import { readImage } from './images';
import { api } from './rpc';
import { endText, extras, overlay, pageAt, setTool, toolDown, toolPanels, viewToPage } from './view';

type Sig = { k: 'ink'; s: number[][]; w: number; h: number; lw: number; c: RGB } | { k: 'type'; t: string; f: string; c: RGB } | { k: 'img'; u: string; w: number; h: number };
let sigs: Sig[] = [], cur: Sig | null = null;
const load = () => { try { const v = JSON.parse(store('signatures') ?? '[]'); sigs = Array.isArray(v) ? v : []; } catch { sigs = []; } };
load();
cur = sigs[0] ?? null;
window.addEventListener('storage', (e) => { if (e.key !== 'signatures') return; const now = sigs.filter((x) => once.has(x)), was = JSON.stringify(cur); load(); sigs.unshift(...now); if (cur && !now.includes(cur)) cur = sigs.find((x) => JSON.stringify(x) === was) ?? cur; if (app.tool === 'sign') emit('tool'); });
const keep = () => { try { localStorage.setItem('signatures', JSON.stringify(sigs.filter((x) => !once.has(x)))); } catch { toast('This browser has no room left to keep the signature. It can be used until you close the window.', 'error'); } };
/** Signatures that are only for now. */
const once = new WeakSet<Sig>();
const HANDS: [string, string][] = [['dancing', 'Dancing Script'], ['greatvibes', 'Great Vibes'], ['sacramento', 'Sacramento'], ['caveat', 'Caveat']];
const COLORS: [string, RGB][] = [['Black', [0.05, 0.05, 0.08]], ['Blue', [0.07, 0.2, 0.62]], ['Red', [0.75, 0.1, 0.1]]];

const faces = new Map<string, Promise<unknown>>();
/** The browser has to load a font itself to show it outside of a page. */
const face = (f: string) => { let p = faces.get(f); if (!p) { const x = new FontFace(`sig-${f}`, `url(${site(`fonts/${f}-regular.ttf`)})`); p = x.load().then(() => document.fonts.add(x), () => faces.delete(f)); faces.set(f, p); } return p; };
/** Drawing operators of a PDF as an SVG path. */
const svgPath = (ops: string) => ops.replace(/((?:-?[\d.]+ )+)([mlc])\s*/g, (_, n: string, o: string) => ({ m: 'M', l: 'L', c: 'C' })[o as 'm'] + n);
const picture = (x: Sig): HTMLElement | SVGElement => {
  if (x.k === 'img') return h('img', { src: x.u, alt: '' });
  if (x.k === 'type') { void face(x.f); return h('span', { style: `font-family:sig-${x.f},cursive;color:${hex(x.c)}` }, x.t); }
  return s('svg', { viewBox: `${-x.lw} ${-x.lw} ${x.w + x.lw * 2} ${x.h + x.lw * 2}` }, ...x.s.map((g) => s('path', { d: svgPath(inkPath(g)), fill: 'none', stroke: hex(x.c), 'stroke-width': x.lw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
};

// ---- making one
/** Turns paper see-through, so that only the ink of a photographed signature is left. */
const cutOut = (c: HTMLCanvasElement) => {
  const g = c.getContext('2d')!, d = g.getImageData(0, 0, c.width, c.height), p = d.data, light = new Uint32Array(256);
  let ink = 0;
  for (let i = 3; i < p.length; i += 4) if (p[i] > 127) ink++;
  // Without paper there is nothing to take away.
  if (ink < p.length / 8) return;
  for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 127) light[(p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10 | 0]++;
  // Paper is what most of the picture is, and can be anything from white to gray.
  let paper = 255, seen = 0;
  for (; paper > 60 && seen < ink / 2; paper--) seen += light[paper];
  const lo = paper * 0.55, hi = paper * 0.86;
  for (let i = 0; i < p.length; i += 4) p[i + 3] = Math.round(p[i + 3] * Math.max(0, Math.min(1, (hi - (p[i] * 3 + p[i + 1] * 6 + p[i + 2]) / 10) / (hi - lo))));
  g.putImageData(d, 0, 0);
};
const trim = (c: HTMLCanvasElement): HTMLCanvasElement => {
  const { width: w, height: q } = c, a = c.getContext('2d')!.getImageData(0, 0, w, q).data;
  let x0 = w, y0 = q, x1 = -1, y1 = -1;
  for (let y = 0; y < q; y++) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < x0) return c;
  const o = h('canvas', { width: x1 - x0 + 1, height: y1 - y0 + 1 });
  o.getContext('2d')!.drawImage(c, -x0, -y0);
  return o;
};
const create = async (): Promise<Sig | null> => {
  let mode = 'draw' as 'draw' | 'type' | 'image', c = COLORS[0][1], font = HANDS[0][0], strokes: number[][] = [], file: Blob | null = null, img = null as Sig | null, n = 0, drawing = false, taking: Promise<void> | null = null;
  const pad = s('svg', { class: 'pad', role: 'img', 'aria-label': 'Draw your signature here' }), name = h('input', { type: 'text', style: 'width:100%;margin-top:10px', value: app.author, placeholder: 'Your name', 'aria-label': 'Your name', oninput: () => { for (const b of body.querySelectorAll('.hands button')) b.textContent = name.value || 'Your name'; } }), clear = h('input', { type: 'checkbox', checked: true, onchange: () => { taking = take(); } });
  const fileIn = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Picture of your signature', onchange: () => { file = fileIn.files?.[0] ?? null; taking = take(); } }), body = h('div'), tabs = h('div', { class: 'seg', role: 'tablist' }), keepIt = h('input', { type: 'checkbox', checked: true });
  const ink = () => pad.replaceChildren(...strokes.map((g) => s('path', { d: svgPath(inkPath(g)), fill: 'none', stroke: hex(c), 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })), ...(strokes.length ? [] : [s('text', { x: '50%', y: '55%', 'text-anchor': 'middle', class: 'ph' }, 'Draw here with a mouse, pen or finger')]));
  pad.addEventListener('pointerdown', (e) => {
    if (e.button || drawing) return;
    drawing = true;
    e.preventDefault(); pad.setPointerCapture(e.pointerId);
    const at = (x: PointerEvent) => { const r = pad.getBoundingClientRect(); return [x.clientX - r.left, x.clientY - r.top]; }, g = at(e);
    strokes.push(g); ink();
    const move = (x: PointerEvent) => { if (x.pointerId !== e.pointerId) return; for (const q of x.getCoalescedEvents?.().length ? x.getCoalescedEvents() : [x]) { const [a, b] = at(q); if (Math.hypot(a - g[g.length - 2], b - g[g.length - 1]) > 1.6) g.push(a, b); } ink(); };
    const up = (x: PointerEvent) => { if (x.pointerId !== e.pointerId) return; drawing = false; pad.removeEventListener('pointermove', move); pad.removeEventListener('pointerup', up); pad.removeEventListener('pointercancel', up); };
    pad.addEventListener('pointermove', move); pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
  });
  const take = async () => {
    const me = ++n;
    img = null;
    if (file) try {
      const b = await createImageBitmap(file), k = Math.min(1, 900 / Math.max(b.width, b.height)), cv = h('canvas', { width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k)) });
      cv.getContext('2d', { willReadFrequently: true })!.drawImage(b, 0, 0, cv.width, cv.height);
      if (clear.checked) cutOut(cv);
      const t = trim(cv);
      if (me === n) img = { k: 'img', u: t.toDataURL('image/png'), w: t.width, h: t.height };
    } catch { toast('This image format isn’t supported by your browser.', 'error'); }
    draw();
  };
  const draw = () => {
    tabs.replaceChildren(...([['draw', 'Draw'], ['type', 'Type'], ['image', 'Image']] as const).map(([m, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === m), class: mode === m ? 'ib on' : 'ib', style: 'width:auto;padding:0 14px', onclick: () => { mode = m; draw(); if (m === 'type') name.focus(); } }, l)));
    const colors = h('div', { class: 'seg', role: 'group', 'aria-label': 'Color' }, ...COLORS.map(([l, v]) => h('button', { type: 'button', title: l, 'aria-label': l, 'aria-pressed': String(v === c), class: v === c ? 'ib on' : 'ib', onclick: () => { c = v; draw(); } }, h('i', { class: 'dot', style: `background:${hex(v)}` }))));
    const typing = document.activeElement === name;
    if (mode === 'draw') { ink(); body.replaceChildren(pad, h('div', { class: 'row' }, colors, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'b', onclick: () => { strokes.pop(); ink(); } }, 'Undo'), h('button', { type: 'button', class: 'b', onclick: () => { strokes = []; ink(); } }, 'Clear'))); }
    else if (mode === 'type') body.replaceChildren(name, h('div', { class: 'hands', role: 'radiogroup', 'aria-label': 'Style' }, ...HANDS.map(([f, l]) => { void face(f); return h('button', { type: 'button', role: 'radio', 'aria-checked': String(f === font), 'aria-label': l, class: f === font ? 'on' : '', style: `font-family:sig-${f},cursive;color:${hex(c)}`, onclick: () => { font = f; draw(); } }, name.value || 'Your name'); })), h('div', { class: 'row' }, colors));
    else body.replaceChildren(fileIn, h('label', { class: 'chk' }, clear, 'Remove the paper around the ink'), h('div', { class: 'shot' }, img ? picture(img) : h('p', { class: 'hint' }, 'Choose a photo or scan of your signature on white paper.')));
    if (typing && mode === 'type') name.focus();
  };
  draw();
  const r = await dialog('New signature', [tabs, body, h('label', { class: 'chk' }, keepIt, 'Keep it in this browser for next time'), h('p', { class: 'hint' }, 'It never leaves this device. This is a picture of a signature, not a digital certificate.')], 'Use signature', { wide: true });
  if (!r) return null;
  if (mode === 'image') await taking;
  let x: Sig | null = null;
  if (mode === 'type') x = name.value.trim() ? { k: 'type', t: name.value.trim(), f: font, c } : null;
  else if (mode === 'image') x = img;
  else if (strokes.length) {
    const xs = strokes.flatMap((g) => g.filter((_, i) => !(i & 1))), ys = strokes.flatMap((g) => g.filter((_, i) => i & 1)), x0 = Math.min(...xs), y0 = Math.min(...ys);
    x = { k: 'ink', s: strokes.map((g) => g.map((v, i) => +(v - (i & 1 ? y0 : x0)).toFixed(1))), w: Math.max(1, Math.max(...xs) - x0), h: Math.max(1, Math.max(...ys) - y0), lw: 2.6, c };
  }
  if (!x) { toast('The signature was empty.'); return null; }
  sigs.unshift(x); if (!keepIt.checked) once.add(x);
  if (keepIt.checked) keep();
  return x;
};

// ---- putting it on the page
const canvas = document.createElement('canvas').getContext('2d')!;
const sizeOf = async (x: Sig): Promise<[number, number]> => {
  if (x.k !== 'type') return [x.w, x.h];
  await face(x.f); canvas.font = `100px sig-${x.f}, cursive`;
  const m = canvas.measureText(x.t);
  return [Math.max(1, m.width), 100];
};
/** Puts `x` on a page, as wide as `room` allows, around its middle. `room` is in points as seen on screen. */
const place = async (t: Tab, pid: number, x: Sig, mid: [number, number], room: [number, number]) => {
  const [w, q] = await sizeOf(x), k = Math.min(room[0] / w, room[1] / q), W = w * k, H = q * k;
  const im = x.k === 'img' ? await readImage(new Blob([Uint8Array.from(atob(x.u.slice(x.u.indexOf(',') + 1)), (c) => c.charCodeAt(0))], { type: 'image/png' })) : null;
  setTool('select');
  await edit(async () => {
    const page = pageNo(t, pid);
    if (page < 0) return null;
    // From the picture's own points, measured from its top left corner, to the page.
    const V = viewToPage(t, page), at = (a: number, b: number): [number, number] => [V[0] * (mid[0] - W / 2 + a * k) + V[2] * (mid[1] - H / 2 + b * k) + V[4], V[1] * (mid[0] - W / 2 + a * k) + V[3] * (mid[1] - H / 2 + b * k) + V[5]];
    if (x.k === 'ink') return api.addShape(t.info.id, page, { kind: 'ink', geo: [], strokes: x.s.map((g) => g.flatMap((v, i) => (i & 1 ? [] : at(v, g[i + 1])))), color: x.c, fill: null, width: x.lw * k, alpha: 1 });
    const o = at(0, x.k === 'type' ? q * 0.72 : q), a = at(w, x.k === 'type' ? q * 0.72 : q), b = at(0, x.k === 'type' ? q * -0.28 : 0), m = (sx: number, sy: number): Mat => [(a[0] - o[0]) * sx, (a[1] - o[1]) * sx, (b[0] - o[0]) * sy, (b[1] - o[1]) * sy, o[0], o[1]];
    if (im) return api.addImage(t.info.id, page, im, m(1, 1));
    return x.k === 'type' ? api.addText(t.info.id, page, { text: x.t, family: x.f, size: 100 * k, rgb: x.c, m: m(1 / W, 1 / H) }) : null;
  });
};
const choose = async (x: Sig | null) => { cur = x; if (app.tool !== 'sign') setTool('sign'); emit('tool'); };
const make = async () => { const x = await create(); if (x) await choose(x); else emit('tool'); return x; };
let busy = false;
let hover: { pid: number; p: [number, number] } | null = null, room: [number, number] = [150, 60];
toolDown.sign = (ev) => {
  const t = app.cur!, a = pageAt(ev, true);
  if (!a) return;
  if (!cur) { void make(); return; }
  if (busy) return; // the second click of two
  const v = toView(t.info.pages[a.e.i].box, t.info.pages[a.e.i].rot, [...a.p, ...a.p] as Box);
  busy = true;
  void place(t, a.e.id, cur, [v[0], v[1]], room).finally(() => { busy = false; });
};
document.querySelector('#scroll')!.addEventListener('pointermove', (ev) => { if (app.tool !== 'sign' || !cur || (ev as PointerEvent).pointerType === 'touch') return; const a = pageAt(ev as PointerEvent, true); hover = a && { pid: a.e.id, p: a.p }; overlay(); });
extras.push((t, e) => {
  if (app.tool !== 'sign' || !cur || hover?.pid !== e.id) return [];
  const [w, q] = cur.k === 'type' ? [cur.t.length * 40, 100] : [cur.w, cur.h], k = Math.min(room[0] / w, room[1] / q), r = t.info.pages[e.i].rot % 180, W = (r ? q : w) * k, H = (r ? w : q) * k;
  return [s('rect', { x: hover.p[0] - W / 2, y: hover.p[1] - H / 2, width: W, height: H, class: 'mq' })];
});
toolPanels.sign = () => [
  h('h3', null, 'Signature'),
  ...sigs.map((x) => h('div', { class: 'sig' }, h('button', { type: 'button', class: x === cur ? 'on' : '', 'aria-pressed': String(x === cur), 'aria-label': x.k === 'type' ? `Signature ${x.t}` : 'Signature', onclick: () => void choose(x) }, picture(x)),
    btn('trash', 'Forget this signature', () => { sigs = sigs.filter((y) => y !== x); if (cur === x) cur = sigs[0] ?? null; keep(); emit('tool'); }))),
  h('div', { class: 'row' }, h('button', { type: 'button', class: 'b', onclick: () => void make() }, 'New signature…'), h('button', { type: 'button', class: 'b', onclick: () => void choose({ k: 'type', t: dateText(), f: 'arimo', c: [0, 0, 0] }) }, 'Today’s date')),
  h('p', { class: 'hint' }, cur ? 'Click the page where it should go. You can move and resize it afterwards.' : 'Draw, type or load your signature once, then click to sign.'),
];
on(['tool'], () => { if (app.tool !== 'sign') hover = null; else { room = cur?.k === 'type' && cur.f === 'arimo' ? [120, 16] : [150, 60]; if (!cur || !(sigs.includes(cur) || (cur.k === 'type' && cur.f === 'arimo'))) cur = sigs[0] ?? null; } });
/** Whether a line ends where it starts, as a frame does. */
const closed = (d: string) => { const n: string[] = d.match(/-?[\d.]+/g) ?? [], z = n.length; return /Z/i.test(d) || (z > 3 && Math.hypot(+n[0] - +n[z - 2], +n[1] - +n[z - 1]) < 0.05); };
/** The signature that was put in a form's box for it, which isn't what the box itself looks like. */
export const signedIn = (c: PageContent, b: Box): number | null => {
  const area = (x: Box) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]);
  // Also when it was made larger since, or moved a little.
  // A picture of the whole page, or a frame around the box, isn't one.
  const i = c.items.findIndex((o) => !o.hidden && area(o.box) < 6 * area(b) && !(o.kind === 'path' && closed(o.d ?? '')) && area([Math.max(o.box[0], b[0]), Math.max(o.box[1], b[1]), Math.min(o.box[2], b[2]), Math.min(o.box[3], b[3])]) > 0.3 * Math.min(area(o.box), area(b)) && (o.kind === 'image' || (o.kind === 'path' && !!o.stroke && !o.fill && /C/i.test(o.d ?? '')) || (o.kind === 'text' && HANDS.some(([, l]) => (o.style?.label ?? '').replace(/^[A-Z]{6}\+/, '').startsWith(l.replace(/ /g, ''))))));
  return i < 0 ? null : i;
};
/** Signs in the box that a form has for it. */
export const signField = async (pid: number, b: Box, signed: boolean) => {
  if (busy) return; // the second click of two
  busy = true;
  try { await signBox(pid, b, signed); } finally { busy = false; }
};
const signBox = async (pid: number, b: Box, signed: boolean) => {
  if (signed) { toast('This field holds a digital signature already.'); return; }
  const t = app.cur;
  await endText();
  const at = t ? pageNo(t, pid) : -1, pg = t && at >= 0 ? await settled(t, () => pageNo(t, pid)) : null, had = pg && signedIn(pg, b);
  if (t && had !== null && app.cur === t) { setTool('select'); t.sel = { page: pageNo(t, pid), items: [had], annots: [] }; emit('sel'); return; }
  const x = cur?.k === 'type' && cur.f === 'arimo' ? sigs[0] : cur ?? sigs[0], y = x ?? (await create());
  const i = t ? pageNo(t, pid) : -1;
  if (!y || !t || app.cur !== t || i < 0) return;
  const { box, rot } = t.info.pages[i], v = toView(box, rot, b);
  await place(t, pid, y, [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2], [(v[2] - v[0]) * 0.94, (v[3] - v[1]) * 0.94]);
};
