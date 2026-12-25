// Rulers along the page, and the guides that are dragged out of them.
import { app, emit, on, store, type Guide } from './app';
import { $, h, showMenu } from './dom';
import { fromView, viewPt } from '../core/geom';
import { drag, guideDown, k, live, overlay, overlays, pageAt, pageSize } from './view';

type Unit = { name: string; /** Points in one. */ pt: number; /** Into how many parts it is divided, from coarse to fine. */ steps: number[] };
const UNITS: Record<string, Unit> = { in: { name: 'Inches', pt: 72, steps: [2, 4, 8, 16] }, cm: { name: 'Centimeters', pt: 72 / 2.54, steps: [2, 10, 20] }, mm: { name: 'Millimeters', pt: 72 / 25.4, steps: [2, 10] }, pt: { name: 'Points', pt: 1, steps: [2, 10] } };
const us = /^en-(US|CA|LR)|^es-MX/.test(navigator.language);
let unit = UNITS[store('unit') ?? ''] ?? UNITS[us ? 'in' : 'cm'];
const across = h('canvas', { class: 'ruler rh', 'aria-hidden': 'true' }), down = h('canvas', { class: 'ruler rv', 'aria-hidden': 'true' });
const corner = h('button', { type: 'button', class: 'ruler rc', title: 'Ruler units', 'aria-label': 'Ruler units', onclick: () => { const r = corner.getBoundingClientRect(); showMenu(Object.entries(UNITS).map(([n, u]) => ({ label: u.name, on: u === unit, run: () => { unit = u; store('unit', n); draw(); } })), r.left, r.bottom); } });
const stage = $('#stage'), scroll = $('#scroll');
stage.append(across, down, corner);

export const rulers = () => document.body.classList.contains('rulers');
export const setRulers = (v: boolean, keep = true) => { document.body.classList.toggle('rulers', v); if (keep) store('rulers', v ? '1' : '0'); draw(); };

/** How many units lie between two numbers, so that they don't run into each other. */
const stride = (px: number) => { for (let s = 1; ; s *= 10) for (const m of [1, 2, 5]) if (s * m * px >= 38) return s * m; };
const draw = () => {
  const t = app.cur;
  for (const c of [across, down, corner]) c.style.visibility = t ? '' : 'hidden';
  if (!rulers()) return;
  const e = t && live.get(t.info.pages[t.page]?.id), css = getComputedStyle(document.documentElement), fg = css.getPropertyValue('--dim'), bg = css.getPropertyValue('--chrome'), lit = css.getPropertyValue('--raise'), d = Math.min(3, devicePixelRatio || 1);
  for (const c of [across, down]) {
    const w = c.clientWidth, q = c.clientHeight, side = c === down, n = side ? q : w, thick = side ? w : q, g = c.getContext('2d')!;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(q * d)) { c.width = Math.round(w * d); c.height = Math.round(q * d); }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = bg; g.fillRect(0, 0, w, q);
    if (!t || !e) continue;
    const r = e.div.getBoundingClientRect(), o = c.getBoundingClientRect(), from = side ? r.top - o.top : r.left - o.left, size = pageSize(t, e.i)[side ? 1 : 0] * k(), px = unit.pt * k();
    g.fillStyle = lit; if (side) g.fillRect(0, from, thick, size); else g.fillRect(from, 0, size, thick);
    const each = stride(px), part = (each === 1 ? unit.steps : [2, 10]).filter((s) => (each * px) / s >= 4).pop() ?? 1;
    g.fillStyle = fg; g.font = '9px system-ui,sans-serif'; g.textBaseline = 'top';
    for (let i = Math.floor(-from / ((each * px) / part)); ; i++) {
      const at = from + (i * each * px) / part, whole = i % part === 0, len = whole ? thick : i % (part / 2) === 0 ? 7 : 4;
      if (at > n) break;
      if (side) g.fillRect(thick - len, at, len, 1); else g.fillRect(at, thick - len, 1, len);
      if (!whole) continue;
      const s = String((i / part) * each);
      if (side) { g.save(); g.translate(2, at + 3); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(s, 0, 0); g.restore(); } else { g.textAlign = 'left'; g.fillText(s, at + 3, 2); }
    }
  }
};
let due = 0;
const soon = () => { if (!due && rulers()) due = requestAnimationFrame(() => { due = 0; draw(); }); };
overlays.push(soon);
on(['tabs', 'page', 'zoom', 'doc'], soon);
new ResizeObserver(soon).observe(across);
new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

// ---- guides
export const locked = () => document.body.classList.contains('glock');
export const lockGuides = (v: boolean) => { store('guides', v ? 'locked' : 'free'); document.body.classList.toggle('glock', v); };
export const clearGuides = () => { app.cur?.guides?.clear(); overlay(); emit('tool'); };
export const hasGuides = () => !!app.cur?.guides && [...app.cur.guides.values()].some((l) => l.length);
/** Follows the pointer with a guide, which was there already or comes out of a ruler. It goes away when it is dropped off the page. */
const move = (ev: PointerEvent, flat: boolean, was?: { pid: number; g: Guide }) => {
  const t = app.cur;
  if (!t) return;
  const all = (t.guides ??= new Map<number, Guide[]>());
  let at = was;
  const lift = () => { if (at) all.set(at.pid, (all.get(at.pid) ?? []).filter((x) => x !== at!.g)); at = undefined; };
  const put = (m: PointerEvent) => {
    lift();
    const a = pageAt(m), s = scroll.getBoundingClientRect();
    if (a && m.clientX >= s.left && m.clientY >= s.top) {
      const { box, rot, id } = t.info.pages[a.e.i], [w, q] = pageSize(t, a.e.i), v = viewPt(box, rot, ...a.p), n = flat ? 1 : 0;
      // With Shift it lands on the marks of the ruler.
      if (m.shiftKey) { const f = unit.pt / (unit.steps[1] ?? 1); v[n] = Math.round(v[n] / f) * f; }
      if (v[n] >= 0 && v[n] <= (flat ? q : w)) {
        const p = fromView(box, rot, ...v), axis = (rot % 180 ? !flat : flat) ? 1 : 0;
        at = { pid: id, g: { axis, at: p[axis] } };
        all.set(id, [...(all.get(id) ?? []), at.g]);
      }
    }
    overlay();
  };
  drag(ev, null, put, (_, cancelled) => { if (cancelled) { lift(); if (was) all.set(was.pid, [...(all.get(was.pid) ?? []), was.g]); overlay(); } emit('tool'); });
};
for (const c of [across, down]) c.addEventListener('pointerdown', (ev) => { if (ev.button === 0 && app.cur) { ev.preventDefault(); move(ev, c === across); } });
guideDown.on = (ev, pid, g) => { const t = app.cur, p = t?.info.pages.find((x) => x.id === pid); if (locked() || !p) return false; move(ev, (g.axis === 1) !== (p.rot % 180 !== 0), { pid, g }); return true; };

lockGuides(store('guides') === 'locked');
setRulers((store('rulers') ?? (innerWidth >= 900 ? '1' : '0')) === '1', false);
