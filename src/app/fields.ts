// Filling in forms: every field on the page gets a real control over it, which
// only shows what's in it while it is being used. The page draws the rest.
import type { Field } from '../core/engine';
import { toView } from '../core/geom';
import { app, cached, edit, emit, on, pageNo, type Tab } from './app';
import { cmd } from './commands';
import { h } from './dom';
import { api } from './rpc';
import { signedIn, signField } from './sign';
import { space, enders, endText, goPage, k, live, pageLayers, pageSize, type PageEl } from './view';

type Ctl = { f: Field; el: HTMLElement; /** What the page shows for it. */ was: string; /** Whether a box is on its way to being ticked or not. */ next?: boolean };
type Layer = { div: HTMLDivElement; ctl: Map<number, Ctl>; key: string; k: number };
const known = new WeakMap<Tab, Map<number, { rev: number; fields: Field[] }>>(), layers = new WeakMap<PageEl, Layer>(), asked = new Map<string, Promise<Field[]>>();
const fieldsOn = async (t: Tab, pid: number): Promise<Field[]> => {
  const rev = t.info.pages[pageNo(t, pid)]?.rev, hit = known.get(t)?.get(pid), key = `${t.info.id}:${pid}:${rev}`;
  if (rev === undefined) return [];
  if (hit?.rev === rev) return hit.fields;
  let w = asked.get(key);
  if (!w) {
    w = api.fields(t.info.id, pid).then((r) => { const m = known.get(t) ?? new Map(); known.set(t, m); m.set(pid, r); return r.fields; }, () => []).finally(() => asked.delete(key));
    asked.set(key, w);
  }
  return w;
};
const isText = (el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
const valueOf = (c: Ctl): string | string[] => (c.el instanceof HTMLSelectElement ? (c.f.kind === 'list' ? [...c.el.selectedOptions].map((o) => o.value) : c.el.value) : (c.el as HTMLInputElement).value);
const flat = (v: string | string[]) => (Array.isArray(v) ? v.join('\n') : v);
const fill = (id: number, v: string | string[]) => edit((d) => api.fillField(d.info.id, id, v), true);
/** What a field was changed to since it was last taken over, or null. */
const fresh = (c: Ctl): string | string[] | null => {
  let v = valueOf(c);
  // What is typed in a list that also takes other words is a choice if it says the same.
  if (c.f.kind === 'combo' && isText(c.el) && typeof v === 'string') v = c.f.opts.find((o) => o.l === v)?.v ?? v;
  return flat(v) === c.was || (isText(c.el) && c.el.value === labelOf(c.f, c.was)) ? null : v;
};
const commit = (c: Ctl) => {
  if (!isText(c.el) && !(c.el instanceof HTMLSelectElement)) return;
  const v = fresh(c), { was } = c;
  if (v === null) { if (isText(c.el) && c.el.value !== labelOf(c.f, was)) c.el.value = labelOf(c.f, was); return; }
  c.was = flat(v);
  c.el.classList.add('wait');
  // What didn't get through is still new.
  void fill(c.f.id, v).then((r) => { if (!r) c.was = was; }).finally(() => setTimeout(() => c.el.classList.remove('wait'), 350));
};
const labelOf = (f: Field, v: string) => (f.kind === 'combo' ? f.opts.find((o) => o.v === v)?.l ?? v : v);
const press = (c: Ctl) => { const { f } = c; if (f.locked) return; const on = c.next ?? f.checked; if (on && f.kind === 'radio' && f.keep) return; c.next = !on; void fill(f.id, on ? 'Off' : f.on).then((r) => { if (!r) c.next = undefined; }); };
/** Goes to the next field, on this page or a later one. */
const step = async (from: Ctl, e: PageEl, d: 1 | -1) => {
  const t = app.cur!, usable = (f: Field) => !f.locked && !/^(button|sign)$/.test(f.kind), all = [...layers.get(e)!.ctl.values()], i = all.indexOf(from), n = (d > 0 ? all.slice(i + 1) : all.slice(0, i).reverse()).find((c) => usable(c.f));
  if (n) { n.el.focus(); return; }
  from.el.blur();
  for (let i = pageNo(t, e.id) + d; i >= 0 && i < t.info.pages.length; i += d) {
    const { id } = t.info.pages[i], fs = (await fieldsOn(t, id)).filter(usable), f = d > 0 ? fs[0] : fs[fs.length - 1];
    if (app.cur !== t) return;
    if (!f) continue;
    focusOn(f, i);
    return;
  }
};
/** The field to go to once its page is there. */
let wanted = 0;
const focusOn = (f: Field, i: number) => {
  const el = [...live.values()].map((e) => layers.get(e)?.ctl.get(f.id)?.el).find(Boolean);
  if (el) { wanted = 0; el.focus(); } else { wanted = f.id; goPage(i); }
};
/** What is typed in a field and isn't part of the document yet. */
export const typed = (): { id: number; v: string } | null => { for (const e of live.values()) for (const c of layers.get(e)?.ctl.values() ?? []) if (isText(c.el)) { const v = fresh(c); if (v !== null) return { id: c.f.id, v: flat(v) }; } return null; };
export const typing = () => !!typed();
const keys = (c: Ctl, e: PageEl) => (ev: KeyboardEvent) => {
  // Keys that pick what an input method offers.
  if (ev.isComposing || ev.keyCode === 229) { ev.stopPropagation(); return; }
  const ctl = ev.ctrlKey || ev.metaKey;
  if (ev.key === 'Tab') { ev.preventDefault(); commit(c); void step(c, e, ev.shiftKey ? -1 : 1); }
  else if (ev.key === 'Escape') { if (isText(c.el)) c.el.value = labelOf(c.f, c.was); c.el.blur(); }
  else if (ev.key === 'Enter' && c.el instanceof HTMLInputElement) { ev.preventDefault(); commit(c); }
  else if (ctl && !ev.altKey && /^[zy]$/i.test(ev.key) && (!isText(c.el) || fresh(c) === null)) { ev.preventDefault(); cmd(ev.shiftKey || /y/i.test(ev.key) ? 'redo' : 'undo'); }
  else if (ctl) return;
  ev.stopPropagation();
};
const make = (f: Field, e: PageEl): Ctl => {
  const p = { class: `ff ${f.kind}${f.locked ? ' locked' : ''}${f.need ? ' need' : ''}`, 'aria-label': f.label, title: f.label, 'aria-required': f.need || undefined }, c: Ctl = { f, el: null!, was: '' };
  if (f.kind === 'check' || f.kind === 'radio') c.el = h('button', { ...p, type: 'button', role: f.kind === 'radio' ? 'radio' : 'checkbox', 'aria-checked': 'false', 'aria-disabled': f.locked || undefined, onclick: () => press(c) });
  else if (f.kind === 'list' || (f.kind === 'combo' && !f.free)) c.el = h('select', { ...p, disabled: f.locked, multiple: f.kind === 'list' && f.multi, size: f.kind === 'list' ? Math.max(2, f.opts.length) : undefined, onchange: () => commit(c) },
    ...f.opts.map((o) => h('option', { value: o.v }, o.l)));
  else if (f.kind === 'text' || f.kind === 'combo') {
    const o = { ...p, readonly: f.locked, maxlength: f.max || undefined, autocomplete: 'off', spellcheck: 'false', onchange: () => commit(c) };
    if (f.multi && f.kind === 'text') c.el = h('textarea', o);
    else if (f.kind === 'combo') { const id = `ff${f.id}`; c.el = h('input', { ...o, list: id }); e.div.append(h('datalist', { id, class: 'ffl' }, ...f.opts.map((x) => h('option', { value: x.l })))); }
    else c.el = h('input', { ...o, type: f.secret ? 'password' : 'text' });
  } else c.el = h('button', { ...p, type: 'button', onclick: () => { if (f.kind === 'sign') void signField(e.id, c.f.box, !!c.f.value); } });
  c.el.addEventListener('keydown', keys(c, e));
  c.el.addEventListener('focus', () => { void endText(); });
  c.el.addEventListener('input', () => emit('typed'));
  // With the hand, a field can be dragged like the page. Only a click goes to the field.
  let own = false;
  c.el.addEventListener('pointerdown', (x) => {
    own = false;
    if (x.button !== 0) return;
    if (!space && app.tool !== 'hand') { x.stopPropagation(); return; }
    own = true;
    window.addEventListener('pointerup', (y) => {
      if (space || y.pointerId !== x.pointerId || Math.hypot(y.clientX - x.clientX, y.clientY - x.clientY) > 4) return;
      c.el.focus({ preventScroll: true });
      if (c.el instanceof HTMLButtonElement) c.el.click();
      else if (c.el instanceof HTMLSelectElement) try { c.el.showPicker?.(); } catch { /* It opens with the keyboard as well. */ }
    }, { once: true, capture: true });
  });
  c.el.addEventListener('click', (x) => { if (own && x.detail) { x.stopImmediatePropagation(); x.preventDefault(); } }, true);
  for (const n of ['dblclick', 'contextmenu', 'copy', 'cut', 'paste']) c.el.addEventListener(n, (x) => x.stopPropagation());
  return c;
};
const update = (c: Ctl, f: Field) => {
  const busy = document.activeElement === c.el && isText(c.el) && fresh(c) !== null;
  c.f = f; c.was = f.value; c.next = undefined;
  if (f.kind === 'check' || f.kind === 'radio') c.el.setAttribute('aria-checked', String(f.checked));
  else if (c.el instanceof HTMLSelectElement) {
    if (f.kind === 'list') {
      const all = [...c.el.options], there = new Set(all.map((o) => o.value));
      // Some files have the words of a choice where its value should be.
      for (const o of all) o.selected = f.values.includes(o.value) || (f.values.includes(o.text) && !there.has(o.text));
    } else { if (![...c.el.options].some((o) => o.value === f.value)) c.el.prepend(h('option', { value: f.value }, f.value)); c.el.value = f.value; }
    // Only what is picked from now on is new, even if the file has something that isn't among the choices.
    c.was = flat(valueOf(c));
  }
  else if (isText(c.el) && !busy) {
    // Setting it can move the cursor.
    if (c.el.value !== labelOf(f, f.value)) c.el.value = labelOf(f, f.value);
    // The control may write line breaks in another way than the file.
    if (f.kind === 'text') c.was = c.el.value;
  }
};
const usable = () => /^(select|read|hand)$/.test(app.tool);
pageLayers.push((t, e) => {
  let l = layers.get(e);
  if (!t.info.form) { if (l) { l.div.remove(); layers.delete(e); } return; }
  if (!l) { l = { div: h('div', { class: 'ffs' }), ctl: new Map(), key: '', k: 0 }; layers.set(e, l); e.div.append(l.div); }
  l.div.hidden = !usable();
  if (l.k !== k()) { l.k = k(); l.div.style.setProperty('--k', String(l.k)); }
  // A signature that was put there can be picked and moved like anything else.
  const pg = cached(t, e.i);
  if (pg) for (const c of l.ctl.values()) if (c.f.kind === 'sign') c.el.style.pointerEvents = signedIn(pg, c.f.box) === null ? '' : 'none';
  const { rev, rot, box } = t.info.pages[e.i], key = `${rev}:${rot}`, me = l;
  if (l.key === key) return;
  l.key = key;
  void fieldsOn(t, e.id).then((fs) => {
    if (me.key !== key || layers.get(e) !== me) return;
    const [w, q] = pageSize(t, pageNo(t, e.id)), ids = new Set(fs.map((f) => f.id));
    for (const [id, c] of me.ctl) if (!ids.has(id)) { c.el.remove(); me.ctl.delete(id); }
    for (const f of fs) {
      let c = me.ctl.get(f.id);
      if (!c) { c = make(f, e); me.ctl.set(f.id, c); me.div.append(c.el); }
      update(c, f);
      const v = toView(box, rot, f.box), size = f.size || Math.min(12, (v[3] - v[1]) * 0.8);
      Object.assign(c.el.style, { left: `${(v[0] / w) * 100}%`, top: `${(v[1] / q) * 100}%`, width: `${((v[2] - v[0]) / w) * 100}%`, height: `${((v[3] - v[1]) / q) * 100}%`, fontSize: `calc(var(--k) * ${size}px)`, textAlign: ['left', 'center', 'right'][f.align] });
      if (wanted === f.id) { wanted = 0; c.el.focus(); }
    }
  });
  if (wanted && me.ctl.has(wanted)) { me.ctl.get(wanted)!.el.focus(); wanted = 0; }
});
/** Saving, printing and so on include what is still being typed. */
enders.push(() => { const a = document.activeElement; if (a?.classList.contains('ff')) a.dispatchEvent(new Event('change')); });
on(['tool'], () => { for (const d of document.querySelectorAll<HTMLElement>('.ffs')) d.hidden = !usable(); });
/** Goes to the first field that can be filled in, from the current page on. */
export const firstField = async () => {
  const t = app.cur;
  if (!t) return;
  const n = t.info.pages.length;
  for (let j = 0; j < n; j++) {
    const i = (t.page + j) % n, f = (await fieldsOn(t, t.info.pages[i].id)).find((x) => !x.locked && !/^(button|sign)$/.test(x.kind));
    if (!f || app.cur !== t) continue;
    focusOn(f, i);
    return;
  }
};
