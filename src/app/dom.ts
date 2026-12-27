type Kid = Node | string | null | false | undefined;
type Props = Record<string, unknown> & { class?: string; style?: string };
const fill = (e: Element, p: Props | null, kids: Kid[]) => {
  for (const k in p) {
    const v = p[k];
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value' || k === 'checked' || k === 'selected') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((x): x is Node | string => x !== null && x !== undefined && x !== false));
};
export const h = <K extends keyof HTMLElementTagNameMap>(t: K, p: Props | null = null, ...kids: Kid[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(t);
  fill(e, p, kids);
  return e;
};
export const s = <K extends keyof SVGElementTagNameMap>(t: K, p: Props | null = null, ...kids: Kid[]): SVGElementTagNameMap[K] => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', t);
  fill(e, p, kids);
  return e;
};
export const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;

const I: Record<string, string> = {
  sidel: 'M3 4h14v12H3zM8 4v12M5 7h1M5 9.500h1', sider: 'M3 4h14v12H3zM12 4v12M14 7h1M14 9.500h1',
  share: 'M10 12.500v-10M6.500 6 10 2.500 13.500 6M5 9H4v8.500h12V9h-1',
  menu: 'M3 5.500h14M3 10h14M3 14.500h14', more: 'M4 9.300a.7.7 0 1 0 0 1.400.7.7 0 0 0 0-1.400zM10 9.300a.7.7 0 1 0 0 1.400.7.7 0 0 0 0-1.400zM16 9.300a.7.7 0 1 0 0 1.400.7.7 0 0 0 0-1.400z', sliders: 'M3 6h7M14 6h3M12 4v4M3 14h3M10 14h7M8 12v4', check: 'M4 10.500l4 4 8-9', left1: 'M12 5l-5 5 5 5', right1: 'M8 5l5 5-5 5',
  select: 'M5 2.5v13l3.4-3.2 2.3 5 2-.9-2.3-4.9h4.6z', text: 'M4 6V4h12v2M10 4v12M7.5 16h5', hand: 'M7 10V4.8a1.2 1.2 0 0 1 2.4 0V9m0-5.4a1.2 1.2 0 0 1 2.4 0V9m0-4a1.2 1.2 0 0 1 2.4 0v5.5c0 4-1.6 6.5-5 6.5-2.8 0-3.8-1.400-5.200-4L3 10.800c-.5-1.100 1-2 1.900-1L7 12',
  rect: 'M3.500 5h13v10h-13z', ellipse: 'M10 4.500c4 0 7 2.400 7 5.500s-3 5.500-7 5.500-7-2.400-7-5.500 3-5.500 7-5.500z', line: 'M4 16 16 4', arrow: 'M4 16 15.500 4.500M9 4.500h6.500V11', ink: 'M3 14c2-6 4-8 5-7s-3 7-1 8 4-7 6-6-1 5 0 6 2 0 4-2',
  highlight: 'm6 11 6.500-7 4 3.500-6.500 7H7zM6 11l-1.500 3.500L7 14.500M3 17.500h14', underline: 'M6 3v6a4 4 0 0 0 8 0V3M5 17h10', strike: 'M3 10h14M14 6c-.5-1.700-2-2.500-4-2.500S6 4.500 6 6.500 8 9 10 10s4 1.500 4 3.500-1.700 3-4 3-3.700-1-4-2.500',
  note: 'M3 4h14v10H9l-4 3.500V14H3zM6 7.500h8M6 10.500h5', image: 'M3 4h14v12H3zM3 13.500l4-4 3.500 3.500 2.500-2 4 3.500M12.800 7.500h.01', crop: 'M6 2v12h12M2 6h12v12',
  eye: 'M2 10s3-5.500 8-5.500S18 10 18 10s-3 5.500-8 5.500S2 10 2 10zM10 7.700a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600z', eyeoff: 'M3 3l14 14M8 5c4.500-1.200 8.300 2 10 5a14 14 0 0 1-2.300 3M5 6.500C3.500 7.500 2.500 9 2 10c1.800 3.200 5.500 6.500 10 5.200',
  plus: 'M10 4v12M4 10h12', trash: 'M4 6h12M8 6V4h4v2M5.500 6l.8 10.500h7.400L14.500 6M8.500 9v5M11.500 9v5', rotl: 'M4 5v4h4M4.500 9A6 6 0 1 1 4 11.500', rotr: 'M16 5v4h-4M15.500 9a6 6 0 1 0 .5 2.500', copy: 'M7 7h9v9H7zM4 13V4h9', close: 'M5 5l10 10M15 5 5 15',
  freetext: 'M3 4h14v12H3zM7 8V7h6v1M10 7v6M8.800 13h2.400', callout: 'M7 3h10v8H7zM7 8l-4 8M3 12.500V16l3-1.600M9.500 6h5M9.500 8.500h3', stamp: 'M8 9.500c0-2-1.200-2.500-1.200-4.300a3.200 3.200 0 0 1 6.400 0c0 1.800-1.200 2.300-1.200 4.300 0 1.500 4.500.500 4.500 4.500h-13c0-4 4.500-3 4.500-4.500zM3.500 17h13',
  sign: 'M3 13c3-1 6-9 8-9s-3 9-1.500 9 2.500-3 3.500-3 .500 2 4 1.500M3 17h14', redact: 'M3 4h14M3 16h14M3 8h9v4H3zM14.500 10H17', read: 'M7 3c1.700 0 3 .600 3 2v10c0 1.400-1.300 2-3 2M13 3c-1.700 0-3 .600-3 2M10 15c0 1.400 1.300 2 3 2M8 10h4', new: 'M5 2.500h6.500l4 4v11H5zM11.500 2.500v4h4', save: 'M3 3h11l3 3v11H3zM6 3v5h7V3M6 17v-6h8v6', print: 'M6 7V2.500h8V7M6 14H3V7h14v7h-3M6 11.500h8v6H6z', zoomin: 'M9 3.500a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM13 13l4.500 4.500M6.500 9h5M9 6.500v5', zoomout: 'M9 3.500a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM13 13l4.500 4.500M6.500 9h5',
  cut: 'M6 12.500a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zM14 12.500a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zM7.300 12.900 14 2.500M12.700 12.900 6 2.500', paste: 'M7 4H4v13.500h12V4h-3M7 2.500h6v3H7zM7 9.500h6M7 13h4', fitw: 'M3 3v14M17 3v14M5.500 10h9M8 7.500 5.500 10 8 12.500M12 7.500l2.500 2.500-2.500 2.500', fitp: 'M4.500 2.500h11v15h-11zM10 5.500v9M8 7.500l2-2 2 2M8 12.500l2 2 2-2',
  aleft: 'M3.500 2.500v15M6.500 5h10v3.500h-10zM6.500 11.500h6V15h-6z', acenter: 'M10 2.500V5M10 8.500v3M10 15v2.500M4 5h12v3.500H4zM6.500 11.500h7V15h-7z', aright: 'M16.500 2.500v15M3.500 5h10v3.500h-10zM7.500 11.500h6V15h-6z', atop: 'M2.500 3.500h15M5 6.500h3.500v10H5zM11.500 6.500H15v6h-3.500z', amiddle: 'M2.500 10H5M8.500 10h3M15 10h2.500M5 4h3.500v12H5zM11.500 6.500H15v7h-3.500z', abottom: 'M2.500 16.500h15M5 3.500h3.500v10H5zM11.500 7.500H15v6h-3.500z', aacross: 'M3 3v14M17 3v14M8 6h4v8H8z', adown: 'M3 3h14M3 17h14M6 8v4h8V8z',
  up: 'M5 12l5-5 5 5', down: 'M5 8l5 5 5-5', front: 'M3 3h8v8H3zM9 14v3h8V9h-3', back: 'M9 9h8v8H9zM11 6V3H3v8h3', left: 'M3 5h14M3 9h9M3 13h14M3 17h7', center: 'M3 5h14M5.500 9h9M3 13h14M6.500 17h7', right: 'M3 5h14M8 9h9M3 13h14M10 17h7', justify: 'M3 5h14M3 9h14M3 13h14M3 17h14',
  sun: 'M10 6.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7zM10 1.500v2M10 16.500v2M1.500 10h2M16.500 10h2M4 4l1.400 1.400M14.600 14.600 16 16M4 16l1.400-1.400M14.600 5.400 16 4', search: 'M9 3.500a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM13 13l4.500 4.500', pages: 'M5 3h7l3 3v11H5zM12 3v3h3', group: 'M4 4h7v7H4zM9 9h7v7H9z', path: 'M4 15C6 5 14 15 16 5', layer: 'M10 3l7.500 4L10 11 2.500 7zM3 11l7 4 7-4', lock: 'M5 9h10v8H5zM7 9V6.500a3 3 0 0 1 6 0V9', open: 'M2.500 16V4.500h5l1.500 2h7V9M2.500 16 5 9h13l-2.500 7z', shading: 'M3 4h14v12H3zM3 16 17 4M3 10l7-6M10 16l7-6',
};
/** A file of the site itself. The guides are in folders of their own, so the way there differs. */
export const site = (f: string) => new URL(f, document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href).href;
export const icon = (n: string) => s('svg', { viewBox: '0 0 20 20', class: 'ic', 'aria-hidden': 'true' }, s('path', { d: I[n] ?? '' }));
export const btn = (ic: string, label: string, on: (e: MouseEvent) => void, p: Props = {}) => h('button', { type: 'button', class: 'ib', title: label, 'aria-label': label, onclick: on, ...p }, icon(ic));

let toastTimer = 0;
/** There is nothing to click with a finger. Only for words of the app, as names of files can have these in them too. */
export const forFingers = (s: string) => (document.body.classList.contains('touch') ? s.replace(/Press Esc or click/g, 'Tap').replace(/Double-click/g, 'Double-tap').replace(/double-click/g, 'double-tap').replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap').replace('triple-click', 'triple-tap').replace(' on the left', ' below').replace(/, and press Tab for the next one/, '') : s);
export const toast = (msg: string, kind: 'info' | 'error' = 'info') => {
  const t = $('#toast');
  t.textContent = msg; t.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.className = ''), Math.max(3200, msg.length * 55));
};
/** Show a modal form. Resolves with its values, or null when dismissed. */
export const dialog = (title: string, body: (Node | string)[], ok = 'OK', opts: { danger?: boolean; alt?: string; wide?: boolean; only?: boolean } = {}): Promise<{ action: 'ok' | 'alt'; data: Record<string, string> } | null> => new Promise((res) => {
  let action: 'ok' | 'alt' | null = null;
  const form = h('form', { method: 'dialog', onsubmit: (e: SubmitEvent) => { action = (e.submitter as HTMLButtonElement | null)?.value === 'alt' ? 'alt' : 'ok'; } }, h('h2', null, title), ...body,
    h('footer', null, opts.alt ? h('button', { value: 'alt', class: 'b' }, opts.alt) : null, h('span', { class: 'grow' }), opts.only ? null : h('button', { type: 'button', class: 'b', onclick: () => d.close() }, 'Cancel'), h('button', { value: 'ok', class: `b pri${opts.danger ? ' danger' : ''}` }, ok)));
  // Enter should confirm, not trigger the alternative action that comes first in the markup.
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); form.requestSubmit(form.querySelector<HTMLButtonElement>('button[value=ok]')); } });
  const d = h('dialog', { class: opts.wide ? 'wide' : '', onclose: () => { const data = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)])); d.remove(); res(action ? { action, data } : null); } }, form);
  document.body.append(d);
  d.showModal();
  // The browser would pick the first link, and Enter would leave for another site.
  form.querySelector<HTMLElement>(form.querySelector('.links') ? 'button[value=ok]' : 'input,select')?.focus();
});
/** Draw what an element holds anew. Whoever works with the keyboard stays on the same control. */
export const redraw = (el: HTMLElement, ...kids: (Node | string)[]) => {
  const f = document.activeElement, name = (x: Element) => x.getAttribute('aria-label') ?? x.textContent, was = el.contains(f) && f!.matches(':focus-visible') ? name(f!) : '';
  el.replaceChildren(...kids);
  const n = was ? [...el.querySelectorAll<HTMLElement>('button,input,select')].find((x) => name(x) === was) : null;
  n?.focus({ preventScroll: true });
  if (n instanceof HTMLInputElement) n.select();
};
export const field = (label: string, el: HTMLElement) => h('label', { class: 'field' }, h('span', null, label), el);
export type MenuItem = { label: string; key?: string; run?: () => unknown; off?: boolean; on?: boolean; ic?: string; /** Leads to another menu. */ more?: boolean } | '-';
let menuEl: HTMLElement | null = null, writing: HTMLElement | null = null;
export const closeMenu = () => {
  menuEl?.remove(); menuEl = null;
  // What the finger does until it lets go isn't meant for what is behind.
  const v = veil; veil = null;
  if (v) { v.classList.add('gone'); setTimeout(() => v.remove(), 350); }
  document.querySelectorAll('.menubar .open').forEach((b) => b.classList.remove('open')); writing?.focus({ preventScroll: true }); writing = null; };
export const menuOpen = () => !!menuEl;
let veil: HTMLElement | null = null;
/** On phones it comes up from below, with a title and room for fingers. */
export const showMenu = (items: MenuItem[], x: number, y: number, side?: (d: number) => void, title = '') => {
  closeMenu();
  const low = document.body.classList.contains('phone');
  if (low) {
    const v = (veil = h('div', { class: 'veil' }));
    document.body.append(v);
  }
  const m = (menuEl = h('div', { class: low ? 'menu low' : 'menu', role: 'menu', 'aria-label': title || undefined }, title && low ? h('p', { class: 'mt' }, title) : '', ...items.map((i) => i === '-' ? h('hr') : h('button', { type: 'button', role: 'menuitem', disabled: !!i.off, class: i.on ? 'on' : '', onclick: () => { closeMenu(); void i.run?.(); } }, i.ic && low ? icon(i.ic) : null, h('span', null, i.label), i.more ? icon('right1') : i.key ? h('kbd', null, i.key) : null))));
  document.body.append(m);
  if (document.activeElement instanceof HTMLTextAreaElement) writing = document.activeElement; // goes on when the menu closes
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, document.body.getBoundingClientRect().bottom - r.height - 4)) + 'px';
  const bs = [...m.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  // On a phone the keyboard would go away.
  if (!writing || !document.body.classList.contains('touch')) bs[0]?.focus();
  m.classList.toggle('keys', !!bs[0]?.matches(':focus-visible') && !writing);
  // The keyboard goes on from where the pointer is. Scrolling under a pointer at rest isn't a move.
  let at = '';
  m.onpointermove = (e) => {
    const was = at; at = `${e.clientX},${e.clientY}`;
    if (e.pointerType === 'touch' || at === was) return;
    m.classList.remove('keys');
    const b = (e.target as Element).closest('button');
    if (b && !b.disabled && b !== document.activeElement && m.contains(document.activeElement)) b.focus({ preventScroll: true });
  };
  m.onkeydown = (e) => {
    const k = bs.indexOf(document.activeElement as HTMLButtonElement), lit = m.classList.contains('keys') || !!bs[k]?.matches(':hover'), by = lit ? 1 : 0;
    if (/^(Arrow(Down|Up)|Enter|Tab| )$/.test(e.key)) m.classList.add('keys');
    if (e.key === 'ArrowDown') bs[(k + by) % bs.length].focus();
    else if (e.key === 'ArrowUp') bs[(k - by + bs.length) % bs.length].focus();
    else if ((e.key === 'Enter' || e.key === ' ') && !lit) { /* Shows what it is on first. */ }
    else if (e.key === 'Escape') closeMenu();
    else if (e.key === 'ArrowLeft') side?.(-1);
    else if (e.key === 'ArrowRight') side?.(1);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
};
// A menu that left the keyboard with the text still has to listen to its own keys.
window.addEventListener('keydown', (e) => {
  if (!menuEl || !writing || e.isComposing || document.activeElement !== writing || !/^(Escape|ArrowDown|ArrowUp)$/.test(e.key)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.key === 'Escape') { closeMenu(); return; }
  const bs = menuEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
  menuEl.classList.add('keys'); bs[e.key === 'ArrowDown' ? 0 : bs.length - 1]?.focus();
}, true);
window.addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target as Node) && !(e.target as Element).closest?.('.menubar')) closeMenu(); }, true);
export const hex = (c: readonly number[]) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export const unhex = (x: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255) as [number, number, number];
/** Lets someone choose files from their computer. */
export const pickFiles = (accept: string, multiple = false): Promise<File[]> => new Promise((res) => {
  const i = h('input', { type: 'file', accept, multiple, style: 'display:none', onchange: () => { res([...(i.files ?? [])]); i.remove(); }, oncancel: () => { res([]); i.remove(); } });
  document.body.append(i); i.click();
});

/** The date as people write it here, or in the one way that every font has the letters for. */
export const dateText = (time = false) => {
  const d = new Date(), s = d.toLocaleString([], time ? { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn' } : { year: 'numeric', month: 'numeric', day: 'numeric', numberingSystem: 'latn' }).replace(/[\u200e\u200f]/g, '').replace(/\u202f/g, ' '), p = (n: number) => String(n).padStart(2, '0');
  return /[^\u0020-\u024f\u0370-\u052f\u2010-\u2027]/.test(s) ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${time ? ` ${p(d.getHours())}:${p(d.getMinutes())}` : ''}` : s;
};
