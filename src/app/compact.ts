// How everything is laid out on phones: a short bar on top, the tools within
// reach of the thumb, a bar for whatever is selected in their place, and the
// panels of larger windows as sheets that come up from below, one at a time.
import type { Align } from '../core/engine';
import { app, busy, cached, emit, noSel, on, type Tab, type Tool } from './app';
import { $, btn, h, hex, icon, redraw, showMenu, toast, unhex, type MenuItem } from './dom';
import { cmd } from './commands';
import { organize, organizing } from './files';
import { toBox } from './notes';
import { markPicked, pickAll, picked, unpickText } from './pick';
import { panelTab } from './panels';
import { statsText } from './stats';
import { crop, endText, fingers, finishText, formatText, keyboard, onNote, pickedText, reveal, selBox, selectAllText, setTool, setZoom, text, textSend, textStyleNow, toText, wholeWidth } from './view';

type Deps = { menus: Record<string, () => MenuItem[]>; objectMenu: () => MenuItem[]; clip: (away: boolean) => void; paste: () => void; copyText: () => void; open: () => void; save: () => void; show: (t: Tab) => void; close: (t: Tab) => void; undo: () => void; redo: () => void; find: () => void };
let d: Deps;
const body = document.body, small = matchMedia('(max-width:640px),(max-height:480px) and (pointer:coarse)');
export const phone = () => body.classList.contains('phone');

// ---- sheets
let sheet: 'props' | 'panel' | null = null;
const dock = $('#dock'), title = h('b');
/** Opens a sheet or closes the one that is open. After that the keyboard comes back for whoever was typing, unless `over` says that this is done. */
const setSheet = (n: typeof sheet, full = false, over = false) => {
  const was = sheet;
  sheet = n;
  body.classList.toggle('sheet', !!n); body.classList.toggle('sh-props', n === 'props'); body.classList.toggle('sh-panel', n === 'panel'); body.classList.toggle('sh-full', !!n && full);
  dock.style.height = '';
  // The keyboard and a sheet leave no room for the page.
  keyboard.away = !!n;
  if (n && (text || document.querySelector('.boxed'))) (document.activeElement as HTMLElement | null)?.blur(); else if (!n && was && !over && !toBox()) toText();
  draw();
  if (n) requestAnimationFrame(() => { const t = app.cur, c = t && cached(t, t.sel.page), b = t && c && selBox(t, c); if (b) reveal(t.sel.page, b); });
};
// Touching the words being edited brings the keyboard back as well.
document.addEventListener('focusin', (e) => { if (sheet && (e.target as Element).matches('#ta,.boxed')) setSheet(null); });
export const openSheet = (n: 'props' | 'panel') => { if (phone()) setSheet(n); else setSide('dock', true); };
const grab = h('div', { class: 'shead' }, h('i', { 'aria-hidden': 'true' }), title, btn('close', 'Close', () => setSheet(null)));
dock.prepend(grab);
grab.addEventListener('pointerdown', (e) => {
  if ((e.target as Element).closest('button')) return;
  const y = e.clientY, high = dock.offsetHeight, room = $('main').clientHeight;
  let now = high, moved = false;
  grab.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => { if (Math.abs(m.clientY - y) > 6) moved = true; if (moved) { now = Math.max(0, Math.min(room, high + y - m.clientY)); dock.style.height = `${now}px`; } };
  const up = (u: PointerEvent) => {
    grab.removeEventListener('pointermove', move); grab.removeEventListener('pointerup', up); grab.removeEventListener('pointercancel', up);
    const full = body.classList.contains('sh-full');
    if (!moved) { if (u.type === 'pointerup') setSheet(sheet, !full); return; }
    if (now < room * 0.28) setSheet(null); else setSheet(sheet, now > room * 0.7);
  };
  grab.addEventListener('pointermove', move); grab.addEventListener('pointerup', up); grab.addEventListener('pointercancel', up);
});
// Once a stamp or a signature is picked, what's next is the page.
$('#props').addEventListener('click', (e) => { if (phone() && (app.tool === 'stamp' || app.tool === 'sign') && (e.target as Element).closest('.stp,.sig>button:first-child')) setTimeout(() => setSheet(null)); });
onNote((id) => { const t = app.cur, c = t && cached(t, t.sel.page); if (!c?.annots.find((a) => a.id === id)?.free) openSheet('props'); });

// ---- the bar on top
const top = h('div', { class: 'ptop' }), foot = h('div', { class: 'pfoot' }), pill = h('button', { type: 'button', class: 'ppill', onclick: () => void organize(true) });
$('header.top').after(top); $('main').after(foot); $('#stage').append(pill);
const files = () => showMenu([...app.tabs.map((t) => ({ label: (t.info.dirty ? '• ' : '') + t.name, on: t === app.cur, run: () => { if (t !== app.cur) void endText().then(() => d.show(t)); } })), '-', { label: 'Open another…', ic: 'open', run: d.open }, ...(app.cur ? [{ label: `Close ${app.cur.name}`, ic: 'close', run: () => d.close(app.cur!) }] : [])], 0, 0, undefined, 'Open files');
/** The menus of larger windows, one below the other, with what is needed most in front. */
const main = () => {
  const { menus } = d, pick = (m: string, ...l: string[]) => menus[m]().filter((x): x is Exclude<MenuItem, '-'> => x !== '-' && l.includes(x.label)), ics: Record<string, string> = { 'Open…': 'open', 'New…': 'new', 'New from images…': 'image', 'Save as…': 'save', 'Print…': 'print', 'Share…': 'share', Undo: 'rotl' };
  const sub = (m: string, ic: string): MenuItem => ({ label: m, ic, more: true, run: () => showMenu([{ label: 'Back', ic: 'left1', run: main }, '-', ...menus[m]()], 0, 0, undefined, m) });
  showMenu([...pick('File', 'Open…', 'New…', 'New from images…', 'Save as…', 'Share…', 'Print…').map((x) => ({ ...x, ic: ics[x.label] })), '-', sub('File', 'path'), sub('Edit', 'paste'), sub('Object', 'layer'), sub('Page', 'pages'), sub('Tools', 'sliders'), sub('View', 'eye'), sub('Help', 'note')], 0, 0, undefined, statsText() || 'PDFed');
};
const drawTop = () => {
  const t = app.cur;
  redraw(top, btn('menu', 'Menu', main),
    t ? h('button', { type: 'button', class: 'pname', 'aria-label': `${t.name}, open files`, 'aria-haspopup': 'menu', onclick: files }, h('span', null, (t.info.dirty ? '• ' : '') + t.name), app.tabs.length > 1 ? h('small', null, String(app.tabs.length)) : null, icon('down')) : h('span', { class: 'pname' }, 'PDFed'),
    ...(t ? [btn('rotl', 'Undo', d.undo, { disabled: !t.info.canUndo && !text }), btn('rotr', 'Redo', d.redo, { disabled: !t.info.canRedo && !text }), btn('save', 'Save', d.save)] : []));
};

// ---- the bar at the bottom
// ---- the panels at the sides, where there is room for them
const wide = matchMedia('(min-width:901px)'), KEY = 'pdfed-sides', both = { pages: true, dock: true };
let single: 'pages' | 'dock' | null = 'dock';
try { Object.assign(both, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* as they are at first */ }
export const sideOpen = (n: 'pages' | 'dock') => (phone() ? n === 'dock' && !!sheet : wide.matches ? both[n] : single === n);
const placeSides = () => { for (const n of ['pages', 'dock'] as const) $(`#${n}`).hidden = !phone() && !sideOpen(n); };
/** Shows or hides a panel. Narrow windows have room for one of them. */
export const setSide = (n: 'pages' | 'dock', show = !sideOpen(n)) => {
  if (phone() || show === sideOpen(n)) return;
  if (wide.matches) { both[n] = show; try { localStorage.setItem(KEY, JSON.stringify(both)); } catch { /* only for now, then */ } } else single = show ? n : null;
  placeSides(); emit('tool', 'page');
};
type Act = { ic?: string; label: string; run: (e: MouseEvent) => unknown; on?: boolean; off?: boolean; el?: Node };
const act = (a: Act) => h('button', { type: 'button', class: a.on ? 'pb on' : 'pb', disabled: !!a.off, 'aria-pressed': a.on === undefined ? undefined : String(a.on), onclick: a.run }, a.el ?? icon(a.ic!), h('span', null, a.label));
const GROUPS: Record<'draw' | 'mark', [Tool, string, string][]> = {
  draw: [['rect', 'rect', 'Box'], ['ellipse', 'ellipse', 'Ellipse'], ['line', 'line', 'Line'], ['arrow', 'arrow', 'Arrow'], ['ink', 'ink', 'Pen']],
  mark: [['highlight', 'highlight', 'Highlight'], ['underline', 'underline', 'Underline'], ['strike', 'strike', 'Strike out'], ['note', 'note', 'Note'], ['freetext', 'freetext', 'Text box'], ['callout', 'callout', 'Callout'], ['stamp', 'stamp', 'Stamp']],
};
const last = { draw: 'rect' as Tool, mark: 'highlight' as Tool };
const groupOf = (n: Tool) => (Object.keys(GROUPS) as (keyof typeof GROUPS)[]).find((g) => GROUPS[g].some((x) => x[0] === n));
const SAY: Partial<Record<Tool, string>> = {
  text: 'Tap text to change it, or an empty spot to add some.', read: 'Drag across text to select it.', hand: 'Drag to move around the page.', rect: 'Drag to draw a box.', ellipse: 'Drag to draw.', line: 'Drag to draw.', arrow: 'Drag from the tail to the tip.', ink: 'Draw with a finger or a pen.',
  highlight: 'Drag across text to highlight it.', underline: 'Drag across text to underline it.', strike: 'Drag across text to strike it out.', note: 'Tap where the note should go.', freetext: 'Tap or drag where the text box should go.', callout: 'Press on what you want to point at, then drag to where the text goes.',
  stamp: 'Pick a stamp, then tap where it should go.', redact: 'Drag across what should be removed, then apply.', sign: 'Pick a signature, then tap where it should go.',
};
const use = (n: Tool) => { const g = groupOf(n); if (g) last[g] = n; setTool(n); if (n === 'stamp' || n === 'sign') setSheet('props'); else if (sheet) setSheet(null); };
const more = () => showMenu([
  { label: 'Pages', ic: 'pages', run: () => void organize(true) }, { label: 'Objects on this page', ic: 'layer', run: () => { panelTab('objects'); setSheet('panel'); } }, { label: 'Layers', ic: 'front', run: () => { panelTab('layers'); setSheet('panel'); } }, { label: 'Comments', ic: 'note', run: () => { panelTab('comments'); setSheet('panel'); } }, { label: 'Find and replace', ic: 'search', run: d.find }, '-',
  { label: 'Sign', ic: 'sign', run: () => use('sign') }, { label: 'Select text to copy or mark', ic: 'read', run: () => use('read') }, { label: 'Redact', ic: 'redact', run: () => use('redact') }, { label: 'Crop page', ic: 'crop', run: () => setTool('crop') }, { label: 'Move around', ic: 'hand', run: () => use('hand') }], 0, 0, undefined, 'More tools');
const tools = (): Node[] => {
  const n = app.tool, g = groupOf(n), group = (k: keyof typeof GROUPS, ic: string, label: string): Act => ({ ic, label, on: g === k, run: () => (g === k ? use('select') : use(last[k])) });
  return [{ ic: 'select', label: 'Select', on: n === 'select', run: () => use('select') }, { ic: 'text', label: 'Text', on: n === 'text', run: () => use(n === 'text' ? 'select' : 'text') }, { ic: 'image', label: 'Image', run: () => cmd('addImage') }, group('draw', 'rect', 'Draw'), group('mark', 'highlight', 'Comment'), { ic: 'more', label: 'More', run: more } as Act].map(act);
};
/** What goes with the tool in hand, above the tools. */
const tray = (): Node | null => {
  const n = app.tool, g = groupOf(n);
  if (n === 'select' || n === 'crop' || !app.cur) return null;
  const done = act({ ic: 'check', label: 'Done', run: () => use('select') });
  // On a phone on its side this takes the place of the tools, so there has to be a way back to them.
  return h('div', { class: 'ptray' }, h('p', null, SAY[n] ?? ''),
    h('div', { class: 'ptrow' }, h('div', { class: g ? 'pout side' : 'pout' }, done), h('div', { class: 'prow' }, ...(g ? GROUPS[g].map(([k, ic, label]) => act({ ic, label, on: k === n, run: () => use(k) })) : []),
      ...(/^(hand|note|read)$/.test(n) ? [] : [act({ ic: n === 'sign' || n === 'stamp' ? 'plus' : 'sliders', label: n === 'sign' ? 'Signatures' : n === 'stamp' ? 'Stamps' : 'Options', on: sheet === 'props', run: () => setSheet(sheet === 'props' ? null : 'props') })]),
      ...(n === 'redact' ? [act({ ic: 'check', label: 'Apply', off: !app.cur.info.marks, run: () => cmd('redact') })] : []), ...(n === 'read' ? [act({ ic: 'read', label: 'Select all', run: () => void pickAll() })] : []),
      )));
};
/** A bar for something, with a way out that stays in place. */
const context = (out: Act, ...l: (Act | Node | null | undefined | false)[]) => [h('div', { class: 'pout' }, act(out)), h('div', { class: 'prow' }, ...l.filter((x): x is Act | Node => !!x).map((x) => (x instanceof Node ? x : act(x))))];
const options = (label = 'Options'): Act | null => (phone() ? { ic: 'sliders', label, on: sheet === 'props', run: () => setSheet(sheet === 'props' ? null : 'props') } : sideOpen('dock') ? null : { ic: 'sliders', label, run: () => setSide('dock', true) });
const forText = (): Node[] => {
  const st = textStyleNow(), al = text!.st.align, plain = (s: string, css: string) => h('i', { class: 'pg1', style: css, 'aria-hidden': 'true' }, s);
  if (!st) return [];
  const c = h('input', { type: 'color', value: hex(st.rgb), 'aria-label': 'Text color', onchange: () => formatText({ rgb: unhex(c.value) }) }), size = (by: number) => () => formatText({ size: Math.max(1, Math.round(st.size + by)) });
  return context({ ic: 'check', label: 'Done', run: () => { setSheet(null, false, true); void finishText(); } }, options('Font') && { ...options('Font')!, ic: 'text' },
    { el: plain('A−', 'font-size:13px'), label: 'Smaller', run: size(st.size > 24 ? -2 : -1) }, { el: plain('A+', 'font-size:17px'), label: `${Math.round(st.size * 10) / 10} pt`, run: size(st.size > 24 ? 2 : 1) },
    { el: plain('B', 'font-weight:800'), label: 'Bold', on: st.bold, run: () => formatText({ bold: !st.bold }) }, { el: plain('I', 'font-style:italic;font-family:Georgia,serif'), label: 'Italic', on: st.italic, run: () => formatText({ italic: !st.italic }) }, { el: plain('U', 'text-decoration:underline'), label: 'Underline', on: st.under, run: () => formatText({ under: !st.under }) },
    h('label', { class: 'pb' }, c, h('span', null, 'Color')), { ic: ['left', 'center', 'right', 'justify'][al], label: 'Align', run: () => void textSend({ t: 'para', align: ((al + 1) % 4) as Align }) },
    { ic: 'read', label: 'Select all', run: selectAllText }, ...(pickedText() ? [{ ic: 'cut', label: 'Cut', run: () => d.clip(true) }, { ic: 'copy', label: 'Copy', run: () => d.clip(false) }] : []), { ic: 'paste', label: 'Paste', run: d.paste });
};
const forObjects = (t: Tab): Node[] => {
  const { items, annots } = t.sel, c = cached(t, t.sel.page), one = items.length + annots.length === 1, o = one && items.length ? c?.items[items[0]] : undefined, a = one && annots.length ? c?.annots.find((x) => x.id === annots[0]) : undefined;
  return context({ ic: 'close', label: 'Deselect', run: () => { app.more = false; setSheet(null); void Promise.resolve(busy()).then(() => { t.sel = noSel(t.page); emit('sel'); }); } },
    o?.kind === 'text' && { ic: 'text', label: 'Edit', run: () => cmd('editText') }, o?.kind === 'image' && { ic: 'crop', label: 'Crop', run: () => cmd('cropImage') }, o?.kind === 'image' && { ic: 'image', label: 'Replace', run: () => cmd('replaceImage') }, o?.kind === 'form' && { ic: 'group', label: 'Split', run: () => cmd('ungroup') },
    a?.free && { ic: 'text', label: 'Edit', run: () => cmd('editBox') }, a && !a.free ? options('Comment') : options('Style'), { ic: 'trash', label: 'Delete', run: () => cmd('delete') }, items.length > 0 && { ic: 'copy', label: 'Duplicate', run: () => cmd('duplicate') },
    items.length + annots.length > 1 && !annots.length && { ic: 'group', label: 'Group', run: () => cmd('group') },
    items.length > 0 && { ic: 'front', label: 'Forward', run: () => cmd('forward') }, items.length > 0 && { ic: 'back', label: 'Backward', run: () => cmd('backward') }, items.length > 0 && { ic: 'rotr', label: 'Rotate', run: () => cmd('rotR') },
    { ic: 'plus', label: 'Select more', on: app.more, run: () => { app.more = !app.more; if (app.more) toast('Tap other objects to add them, or to take them out again.'); draw(); } },
    o?.kind === 'image' && { ic: 'save', label: 'Export', run: () => cmd('exportImage') }, items.length > 0 && { ic: 'more', label: 'More', run: () => showMenu(d.objectMenu(), 0, 0, undefined, 'Selection') });
};
let was = '';
const draw = () => {
  // Fingers get the bar for what is selected in larger windows too, on top of the page.
  if (!phone() && !fingers()) { app.more = false; foot.replaceChildren(); $('#stage').classList.remove('barred'); return; }
  title.textContent = sheet === 'panel' ? 'On this page' : $('#props h3')?.textContent || 'Options';
  const t = app.cur, any = !!t && !!(t.sel.items.length || t.sel.annots.length);
  if (!any && app.more) app.more = false;
  if (phone()) drawTop();
  const n = t?.info.pages.length ?? 0, say = `${(t?.page ?? 0) + 1} / ${n}`;
  pill.hidden = n < 2 || organizing() || !!crop; if (pill.textContent !== say) pill.textContent = say;
  pill.setAttribute('aria-label', `Page ${(t?.page ?? 0) + 1} of ${n}, show all pages`);
  const boxed = document.querySelector('.boxed'), kind = !t || organizing() || crop ? '' : text ? 'text' : boxed ? 'box' : any ? 'sel' : picked ? 'picked' : 'tools', row = foot.querySelector('.pbar .prow'), x = kind === was ? row?.scrollLeft ?? 0 : 0;
  was = kind;
  const main = kind === 'text' ? forText() : kind === 'box' ? context({ ic: 'check', label: 'Done', run: () => { setSheet(null, false, true); void endText().then(() => setTool('select')); } }, options()) : kind === 'sel' ? forObjects(t!) : kind === 'picked' ? context({ ic: 'close', label: 'Done', run: () => { unpickText(); draw(); } }, { ic: 'copy', label: 'Copy', run: d.copyText }, ...(['highlight', 'underline', 'strike', 'redact'] as const).map((m) => ({ ic: m, label: { highlight: 'Highlight', underline: 'Underline', strike: 'Strike out', redact: 'Redact' }[m], run: () => markPicked(m) })), { ic: 'read', label: 'Select all', run: () => void pickAll() }) : kind === 'tools' && phone() ? tools() : [];
  redraw(foot, ...(kind === 'tools' && phone() ? [tray()].filter((v): v is HTMLElement => !!v) : []), ...(main.length ? [h('div', { class: `pbar k-${kind}` }, ...main)] : []));
  $('#stage').classList.toggle('barred', !!crop || (!phone() && !!main.length));
  const now = foot.querySelector('.pbar .prow');
  if (now && x) now.scrollLeft = x;
};
export const startPhone = (deps: Deps) => {
  d = deps;
  let across = 0, writing = false;
  const set = () => {
    const v = small.matches;
    if (v !== phone()) { if (!v) setSheet(null); body.classList.toggle('phone', v); }
    if (v) $('main').after(foot); else $('#stage').append(foot);
    placeSides(); draw();
  };
  small.addEventListener('change', set); wide.addEventListener('change', () => { placeSides(); emit('tool', 'page'); }); set();
  // Turned on its side, a page that filled the window still does.
  const scroll = $('#scroll');
  new ResizeObserver(() => {
    const t = app.cur, w = scroll.clientWidth, whole = (n: number) => wholeWidth(t!, t!.page, n);
    if (t && across && w !== across && fingers() && Math.abs(t.zoom / whole(across) - 1) < 0.02) requestAnimationFrame(() => { if (app.cur === t) setZoom(whole(w), undefined, scroll.getBoundingClientRect().top); }); // what is at the top stays there
    across = w;
  }).observe(scroll);
  // These two can't do without their panel.
  let tool = app.tool;
  on(['tool'], () => { const n = app.tool; if (n !== tool && (n === 'stamp' || n === 'sign') && !phone()) setSide('dock', true); tool = n; });
  on(['doc', 'tabs', 'sel', 'tool', 'text', 'page', 'content'], () => {
    const was = writing;
    writing = !!text || !!document.querySelector('.boxed');
    // The keyboard comes up now, and there is no room for both.
    if (writing && !was && sheet) { setSheet(null); return; }
    // What a sheet was about can be gone.
    if (sheet === 'props' && !text && app.cur && !app.cur.sel.items.length && !app.cur.sel.annots.length && (app.tool === 'select' || app.tool === 'hand') && !document.querySelector('.boxed')) { setSheet(null); return; }
    if (!app.cur && sheet) { setSheet(null); return; }
    draw();
  });
};
