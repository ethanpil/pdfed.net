import type { AnnotInfo } from '../core/annots';
import type { Align, ItemInfo, PageContent, TextOp, TextStyle } from '../core/engine';
import type { RGB } from '../core/content';
import { toView, fromView, IDENT, within, type Box } from '../core/geom';
import { app, cached, edit, emit, getContent, on, store, type Tab, type Tool } from './app';
import { $, btn, dialog, field, h, hex, icon, showMenu, unhex } from './dom';
import { cmd, pageMenu } from './commands';
import { applyT, cropSelected, endText, formatText, goPage, onNote, pageSize, paint, reveal, rotateBy, selBox, selFrame, setTool, text, textSend, textStyleNow } from './view';
import { api, idleApi } from './rpc';

const props = $('#props'), panel = $('#panel'), plist = $('#pages');
const FAMS: [string, string][] = [['arimo', 'Arimo (Arial)'], ['tinos', 'Tinos (Times New Roman)'], ['cousine', 'Cousine (Courier New)'], ['humanist', 'Humanist (Calibri)'], ['roboto', 'Roboto'], ['opensans', 'Open Sans']];
const r2 = (v: number) => Math.round(v * 100) / 100;

// ---- form controls
const number = (label: string, v: number, on: (n: number) => void, o: { min?: number; max?: number; step?: number; title?: string } = {}) => {
  const i = h('input', { type: 'number', value: String(r2(v)), step: o.step ?? 1, min: o.min, max: o.max, title: o.title, 'aria-label': o.title ?? label });
  i.addEventListener('change', () => { const n = parseFloat(i.value); if (Number.isFinite(n)) on(Math.max(o.min ?? -1e6, Math.min(o.max ?? 1e6, n))); });
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
  return h('label', null, h('span', null, label), i);
};
const color = (label: string, c: RGB | null, on: (c: RGB | null) => void, none = false) => {
  const i = h('input', { type: 'color', value: hex(c ?? [1, 1, 1]), 'aria-label': label });
  i.addEventListener('change', () => on(unhex(i.value)));
  const chk = none ? h('input', { type: 'checkbox', checked: !!c, 'aria-label': `${label} on`, onchange: (e: Event) => on((e.target as HTMLInputElement).checked ? unhex(i.value) : null) }) : null;
  return h('label', null, chk, h('span', null, label), i);
};
const opacity = (a: number, on: (n: number) => void) => number('Opacity %', a * 100, (n) => on(n / 100), { min: 0, max: 100, step: 5 });
const row = (...k: (Node | null)[]) => h('div', { class: 'row' }, ...k);
const h4 = (t: string) => h('h4', null, t);

// ---- properties
const textControls = (st: TextStyle, align: Align, leading: number, fonts: PageContent['fonts'], fmt: (p: Partial<TextStyle>) => void, para: ((o: Extract<TextOp, { t: 'para' }>) => void) | null) => {
  const sel = h('select', { 'aria-label': 'Font', onchange: () => { if (sel.value === '+') { void cmd('loadFont'); sel.value = st.family; } else fmt({ family: sel.value }); } });
  const opt = (v: string, l: string) => h('option', { value: v, selected: v === st.family }, l);
  if (fonts.length) sel.append(h('optgroup', { label: 'In this document' }, ...fonts.map((f) => opt(`doc:${f.res}`, f.name))));
  sel.append(h('optgroup', { label: 'Fonts' }, ...FAMS.map(([v, l]) => opt(v, l)), ...app.fonts.map((f) => opt(f.key, f.label))), h('option', { value: '+' }, 'Load a font file…'));
  sel.value = st.family;
  const tog = (l: string, k: 'bold' | 'italic' | 'under', name: string, css: string) => h('button', { type: 'button', class: st[k] ? 'ib on' : 'ib', title: name, 'aria-label': name, 'aria-pressed': String(st[k]), style: css, onmousedown: (e: Event) => e.preventDefault(), onclick: () => fmt({ [k]: !st[k] }) }, l);
  return [
    row(sel),
    row(number('Size', st.size, (n) => fmt({ size: n }), { min: 1, max: 1600 }), color('Color', st.rgb, (c) => fmt({ rgb: c! }))),
    row(h('div', { class: 'seg' }, tog('B', 'bold', 'Bold', 'font-weight:800'), tog('I', 'italic', 'Italic', 'font-style:italic;font-family:Georgia,serif'), tog('U', 'under', 'Underline', 'text-decoration:underline')),
      para && h('div', { class: 'seg', role: 'group', 'aria-label': 'Alignment' }, ...(['left', 'center', 'right', 'justify'] as const).map((n, i) => btn(n, `Align ${n}`, () => para({ t: 'para', align: i as Align }), { class: align === i ? 'ib on' : 'ib' })))),
    para && row(number('Line spacing', leading, (n) => para({ t: 'para', leading: n }), { min: 1 })),
  ].filter((x): x is HTMLDivElement => !!x);
};
const arrangeRow = () => row(btn('front', 'Bring to front', () => cmd('front')), btn('up', 'Bring forward', () => cmd('forward')), btn('down', 'Send backward', () => cmd('backward')), btn('back', 'Send to back', () => cmd('back')), h('span', { class: 'grow' }), btn('copy', 'Duplicate', () => cmd('duplicate')), btn('trash', 'Delete', () => cmd('delete')));
const geometry = (t: Tab, b: Box) => {
  const pg = t.info.pages[t.sel.page], v = toView(pg.box, pg.rot, b), fr = selFrame(t)!, turned = fr.F !== IDENT;
  const w = turned ? fr.b[2] - fr.b[0] : v[2] - v[0], q = turned ? fr.b[3] - fr.b[1] : v[3] - v[1];
  const scaleTo = (nw: number, nh: number) => {
    if (turned) { const sx = nw / (w || 1), sy = nh / (q || 1); void applyT(within(fr.F, [sx, 0, 0, sy, fr.b[0] * (1 - sx), fr.b[3] * (1 - sy)])); return; }
    const o = fromView(pg.box, pg.rot, v[0], v[1]), swap = pg.rot % 180 !== 0, fx = w > 0.01 ? nw / w : 1, fy = q > 0.01 ? nh / q : 1, sx = swap ? fy : fx, sy = swap ? fx : fy;
    void applyT([sx, 0, 0, sy, o[0] - sx * o[0], o[1] - sy * o[1]]);
  };
  const to = (x: number, y: number) => { const a = fromView(pg.box, pg.rot, v[0], v[1]), z = fromView(pg.box, pg.rot, x, y); void applyT([1, 0, 0, 1, z[0] - a[0], z[1] - a[1]]); };
  const lock = h('input', { type: 'checkbox', checked: store('lockRatio') !== '0', onchange: (e: Event) => store('lockRatio', (e.target as HTMLInputElement).checked ? '1' : '0') });
  const min = { min: 0.1 };
  // Shown clockwise, as it looks on screen. Several objects have no shared angle, so there the field turns them by the amount typed.
  const o = t.sel.items.length === 1 && !t.sel.annots.length ? cached(t, t.sel.page)?.items[t.sel.items[0]] : undefined;
  const deg = o ? +((((pg.rot - (o.ang * 180) / Math.PI) % 360) + 540) % 360 - 180).toFixed(2) : 0;
  const angle = t.sel.items.length && !t.sel.annots.length ? number('Angle', deg, (n) => rotateBy(((deg - n) * Math.PI) / 180), { title: 'Rotation in degrees, clockwise' }) : null;
  return [
    row(number('X', v[0], (n) => to(n, v[1]), { title: 'Distance from left, in points' }), number('Y', v[1], (n) => to(v[0], n), { title: 'Distance from top, in points' })),
    row(number('W', w, (n) => scaleTo(n, lock.checked ? (q * n) / (w || 1) : q), { ...min, title: 'Width in points' }), number('H', q, (n) => scaleTo(lock.checked ? (w * n) / (q || 1) : w, n), { ...min, title: 'Height in points' })),
    row(h('label', null, lock, 'Keep proportions')),
    row(angle, btn('rotl', 'Rotate left 90°', () => cmd('rotL')), btn('rotr', 'Rotate right 90°', () => cmd('rotR'))),
  ];
};
const itemProps = (t: Tab, c: PageContent): Node[] => {
  const { items, annots, page } = t.sel, its = items.map((i) => c.items[i]).filter(Boolean), out: Node[] = [];
  const b = selBox(t, c);
  if (!b) return [];
  const names: Record<string, string> = { text: 'Text', path: 'Shape', image: 'Image', form: 'Group', shading: 'Gradient' };
  out.push(h('h3', null, its.length + annots.length > 1 ? `${its.length + annots.length} objects` : its[0] ? names[its[0].kind] : ''));
  out.push(...geometry(t, b));
  if (its.length) { out.push(h4('Order')); out.push(arrangeRow()); }
  const texts = its.filter((x) => x.kind === 'text' && x.lines?.length), shapes = its.filter((x) => x.kind === 'path'), one = its.length === 1 && !annots.length ? its[0] : null;
  const over = (o: Record<string, unknown>) => void edit(() => api.restyle(t.info.id, page, items, o), true);
  if (texts.length && texts.length === its.length) {
    const x = texts[0], run = (op: TextOp) => void edit(() => api.formatBlocks(t.info.id, page, items, [op]), true);
    out.push(h4('Text'), ...textControls(x.style!, x.align ?? 0, x.leading ?? 12, c.fonts, (patch) => run({ t: 'fmt', a: 0, b: 1, patch }), (o) => run(o)));
    out.push(row(opacity(x.alpha, (n) => over({ alpha: n }))));
    if (one) out.push(row(h('button', { type: 'button', class: 'b', onclick: () => cmd('editText') }, 'Edit text')));
  } else if (shapes.length && shapes.length === its.length) {
    const x = shapes[0];
    out.push(h4('Appearance'), row(color('Fill', x.fill ?? null, (v) => over({ fill: v }), true), color('Line', x.stroke ?? null, (v) => over({ stroke: v }), true)),
      row(number('Width', x.lw ?? 1, (n) => over({ lw: n }), { min: 0, step: 0.5, title: 'Line width in points' }), opacity(x.alpha, (n) => over({ alpha: n }))));
  } else if (its.length) out.push(h4('Appearance'), row(opacity(its[0].alpha, (n) => over({ alpha: n }))));
  if (one?.kind === 'image') out.push(h4('Image'), row(h('button', { type: 'button', class: 'b', onclick: () => void cropSelected() }, icon('crop'), 'Crop'), h('button', { type: 'button', class: 'b', onclick: () => cmd('replaceImage') }, 'Replace…')),
    ...(one.clipped ? [row(h('button', { type: 'button', class: 'b', onclick: () => cmd('resetCrop') }, 'Reset crop'))] : []));
  if (one?.kind === 'form') out.push(row(h('button', { type: 'button', class: 'b', onclick: () => cmd('ungroup') }, 'Split group')), h('p', { class: 'hint' }, 'Split the group to edit the text and shapes inside it.'));
  if (annots.length && !its.length) {
    const as = annots.map((id) => c.annots.find((a) => a.id === id)).filter((a): a is AnnotInfo => !!a), a = as[0];
    const up = (style: Record<string, unknown>) => void edit(() => api.updateAnnots(t.info.id, page, annots, { style }), true);
    if (a) {
      out[0] = h('h3', null, as.length > 1 ? `${as.length} comments` : KIND[a.type]?.[0] ?? 'Comment');
      if (as.every((q) => q.editable)) {
        out.push(h4('Appearance'), row(color('Color', a.color, (v) => up({ color: v })), opacity(a.alpha, (n) => up({ alpha: n }))));
        if (/^(Square|Circle|Line|Ink)$/.test(a.type)) out.push(row(number('Width', a.width, (n) => up({ width: n }), { min: 0, step: 0.5 }), /^(Square|Circle)$/.test(a.type) ? color('Fill', a.fill, (v) => up({ fill: v }), true) : null));
      }
      if (as.length === 1) {
        const ta = h('textarea', { id: 'note', placeholder: 'Write a comment', 'aria-label': 'Comment text', value: a.text });
        ta.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
        ta.addEventListener('change', () => void edit(() => api.updateAnnots(t.info.id, page, [a.id], { text: ta.value }), true));
        out.push(h4(a.author ? `Comment by ${a.author}` : 'Comment'), ta);
      }
      out.push(row(h('span', { class: 'grow' }), btn('trash', 'Delete', () => cmd('delete'))));
    }
  }
  return out;
};
const toolProps = (t: Tab): Node[] | null => {
  const o = app.opts, n = app.tool, again = () => emit('tool');
  if (/^(rect|ellipse|line|arrow|ink)$/.test(n)) return [
    h('h3', null, { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', ink: 'Pen' }[n as 'rect']),
    row(color('Line', o.color, (c) => { o.color = c!; again(); }), /^(rect|ellipse)$/.test(n) ? color('Fill', o.fill, (c) => { o.fill = c; again(); }, true) : null),
    row(number('Width', o.width, (v) => (o.width = v), { min: 0, step: 0.5 }), opacity(o.alpha, (v) => (o.alpha = v))),
    row(h('label', null, h('input', { type: 'checkbox', checked: o.dash, onchange: (e: Event) => (o.dash = (e.target as HTMLInputElement).checked) }), 'Dashed')),
    row(h('label', null, h('span', null, 'Draw as'), h('select', { onchange: (e: Event) => { o.comment = (e.target as HTMLSelectElement).value === '1'; again(); } }, h('option', { value: '0', selected: !o.comment }, 'Page content'), h('option', { value: '1', selected: o.comment }, 'Comment')))),
    h('p', { class: 'hint' }, o.comment ? 'Comments sit on top of the page and other PDF apps can list, reply to or remove them.' : 'Page content becomes part of the page itself.'),
  ];
  if (/^(highlight|underline|strike)$/.test(n)) return [h('h3', null, { highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough' }[n as 'highlight']), row(color('Color', n === 'highlight' ? o.mark : o.line, (c) => { if (n === 'highlight') o.mark = c!; else o.line = c!; })), h('p', { class: 'hint' }, 'Drag across text to mark it.')];
  if (n === 'note') return [h('h3', null, 'Sticky note'), h('p', { class: 'hint' }, 'Click the page to place a note, then type here.')];
  if (n === 'text' && !text) return [h('h3', null, 'Text'), ...textControls(app.text, 0, 0, [], (p) => { Object.assign(app.text, p); again(); }, null), h('p', { class: 'hint' }, 'Click text to edit it. Click an empty spot to start a new line, or drag to make a text box.')];
  void t;
  return null;
};
let propsKey = '';
const drawProps = () => {
  const t = app.cur;
  if (!t) { props.replaceChildren(); return; }
  if (props.contains(document.activeElement) && (document.activeElement as HTMLElement).id === 'note' && propsKey === `${t.sel.page}:${t.sel.annots}`) return;
  propsKey = `${t.sel.page}:${t.sel.annots}`;
  let out: Node[] | null = null;
  if (text) {
    const st = textStyleNow();
    if (st) out = [h('h3', null, 'Editing text'), ...textControls(st, text.st.align, text.st.leading, cached(t, text.page)?.fonts ?? [], formatText, (o) => void textSend(o)), h('p', { class: 'hint' }, 'Press Esc or click outside the text to finish.')];
  } else {
    if (t.sel.items.length || t.sel.annots.length) {
      const c = cached(t, t.sel.page);
      if (c) out = itemProps(t, c); else { void getContent(t, t.sel.page); return; }
    }
    if (!out?.length) out = toolProps(t);
    if (!out?.length) {
      const [w, q] = pageSize(t, t.page);
      out = [h('h3', null, t.name), h('p', { class: 'hint' }, `${t.info.pages.length} ${t.info.pages.length === 1 ? 'page' : 'pages'}. This page is ${r2(w / 72)} × ${r2(q / 72)} in (${Math.round(w * 0.35278)} × ${Math.round(q * 0.35278)} mm).`), h('p', { class: 'hint' }, 'Click an object to select it. Double-click text to edit it.')];
      const e = cached(t, t.page)?.error;
      if (e) out.push(h('p', { class: 'hint' }, e));
    }
  }
  props.replaceChildren(...(out ?? []));
};
on(['sel', 'tool', 'text', 'content', 'page', 'doc', 'tabs'], drawProps);
onNote((id) => { const t = app.cur, c = t && cached(t, t.sel.page); if (c && !t!.sel.annots.includes(id)) { t!.sel = { page: t!.sel.page, items: [], annots: [id] }; } emit('sel'); let n = 0; const go = () => { const e = document.getElementById('note') as HTMLTextAreaElement | null; if (e) e.focus(); else if (n++ < 20) setTimeout(go, 50); }; setTimeout(go, 60); });

// ---- lower dock: objects, layers, comments
let tab: 'objects' | 'layers' | 'comments' = 'objects';
const drawTabs = () => $('#dtabs').replaceChildren(...(['objects', 'layers', 'comments'] as const).map((n) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === n), class: tab === n ? 'on' : '', onclick: () => { tab = n; drawTabs(); drawPanel(); } }, n[0].toUpperCase() + n.slice(1))));
const RH = 26;
const label = (o: ItemInfo) => o.kind === 'text' ? (o.chars?.join('').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Text') : ({ path: 'Shape', image: 'Image', form: 'Group', shading: 'Gradient' } as Record<string, string>)[o.kind];
let dragFrom: number[] = [];
const drawObjects = (t: Tab) => {
  const page = t.sel.items.length ? t.sel.page : t.page, c = cached(t, page);
  if (!c) { void getContent(t, page); if (!panel.querySelector('.vlist')) panel.replaceChildren(h('p', { class: 'empty' }, 'Reading page…')); return; }
  if (!c.items.length) { panel.replaceChildren(h('p', { class: 'empty' }, c.error ?? 'Nothing on this page yet. Add text, images or shapes with the tools on the left.')); return; }
  const n = c.items.length, list = h('div', { class: 'vlist', style: `height:${n * RH}px`, role: 'listbox', 'aria-label': 'Objects, front to back', 'aria-multiselectable': 'true' });
  const S = new Set(t.sel.page === page ? t.sel.items : []);
  const names = new Map(t.info.layers.map((l) => [l.id, l.name]));
  /** Finish any open text edit first, since that can change what each row refers to. */
  const ready = async () => { if (!text) return true; await endText(); return (await getContent(t, page))?.items.length === n; };
  const draw = () => {
    const a = Math.max(0, Math.floor((panel.scrollTop - 34) / RH) - 4), z = Math.min(n, a + Math.ceil(panel.clientHeight / RH) + 10);
    list.replaceChildren(...Array.from({ length: Math.max(0, z - a) }, (_, r) => {
      const i = n - 1 - (a + r), o = c.items[i]; // front-most object first
      return h('button', {
        type: 'button', role: 'option', 'aria-selected': String(S.has(i)), draggable: 'true', class: `ob${S.has(i) ? ' on' : ''}${o.hidden ? ' dim' : ''}`, style: `top:${(a + r) * RH}px`, title: o.hidden ? 'Invisible on the page' : o.oc ? `Layer: ${names.get(o.oc) ?? ''}` : '',
        onclick: async (e: MouseEvent) => {
          if (!(await ready())) return;
          let items = [i];
          if (e.ctrlKey || e.metaKey) items = S.has(i) ? [...S].filter((x) => x !== i) : [...S, i];
          else if (e.shiftKey && S.size) { const f = [...S][0], [p, q] = f < i ? [f, i] : [i, f]; items = Array.from({ length: q - p + 1 }, (_, x) => p + x); }
          if (app.tool !== 'select') setTool('select');
          t.sel = { page, items, annots: [] }; emit('sel'); reveal(page, o.box);
        },
        ondblclick: () => o.kind === 'text' && cmd('editText'),
        oncontextmenu: async (e: MouseEvent) => { e.preventDefault(); if (!(await ready())) return; if (!S.has(i)) { t.sel = { page, items: [i], annots: [] }; emit('sel'); } setTimeout(() => cmd('context', e)); },
        ondragstart: (e: DragEvent) => { dragFrom = S.has(i) ? [...S] : [i]; e.dataTransfer!.setData('application/x-pdfed-object', '1'); e.dataTransfer!.effectAllowed = 'move'; },
        ondragover: (e: DragEvent) => { if (dragFrom.length) { e.preventDefault(); (e.currentTarget as Element).classList.add('drop'); } },
        ondragleave: (e: DragEvent) => (e.currentTarget as Element).classList.remove('drop'),
        ondrop: async (e: DragEvent) => {
          e.preventDefault(); e.stopPropagation();
          const from = dragFrom; dragFrom = [];
          if (!from.length || from.includes(i)) { drawPanel(); return; }
          // Dropping on a row places the object just in front of it.
          let k = i + 1;
          while (from.includes(k)) k++;
          if (!(await ready())) return;
          void edit(() => api.arrange(t.info.id, page, from, { before: k }));
        },
        ondragend: () => { dragFrom = []; },
      }, icon(({ text: 'text', path: 'path', image: 'image', form: 'group', shading: 'shading' } as Record<string, string>)[o.kind]), h('span', null, label(o)));
    }));
  };
  const top = panel.scrollTop;
  panel.replaceChildren(h('div', { class: 'ptool' }, btn('front', 'Bring to front', () => cmd('front'), { disabled: !S.size }), btn('up', 'Bring forward', () => cmd('forward'), { disabled: !S.size }), btn('down', 'Send backward', () => cmd('backward'), { disabled: !S.size }), btn('back', 'Send to back', () => cmd('back'), { disabled: !S.size }), h('span', { class: 'grow' }), btn('trash', 'Delete', () => cmd('delete'), { disabled: !S.size })), list);
  panel.scrollTop = top;
  if (S.size === 1) { const y = (n - 1 - [...S][0]) * RH; if (y < panel.scrollTop || y > panel.scrollTop + panel.clientHeight - 60) panel.scrollTop = y - 60; }
  draw();
  panel.onscroll = draw;
};
const drawLayers = (t: Tab) => {
  const ls = t.info.layers, has = t.sel.items.length > 0, id = t.info.id;
  const ask = async (title: string, v: string) => (await dialog(title, [field('Name', h('input', { name: 'n', value: v, required: true }))], 'Save'))?.data.n?.trim();
  panel.replaceChildren(h('div', { class: 'ptool' }, h('button', { type: 'button', class: 'b', onclick: async () => { const n = await ask('New layer', `Layer ${ls.length + 1}`); if (n) void edit(() => api.addLayer(id, n), true); } }, 'New layer'), h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'b', disabled: !has || !ls.length, onclick: (e: MouseEvent) => showMenu([...ls.map((l) => ({ label: l.name, run: () => edit(() => api.moveToLayer(id, t.sel.page, t.sel.items, l.id)) })), '-' as const, { label: 'No layer', run: () => edit(() => api.moveToLayer(id, t.sel.page, t.sel.items, 0)) }], e.clientX, e.clientY) }, 'Move selection to…')),
  ...(ls.length ? ls.map((l) => h('div', { class: 'ly' }, btn(l.on ? 'eye' : 'eyeoff', `${l.on ? 'Hide' : 'Show'} ${l.name}`, () => void edit(() => api.toggleLayer(id, l.id, !l.on), true)),
    h('button', { type: 'button', title: 'Select everything on this layer on the current page', onclick: async () => { await endText(); const c = await getContent(t, t.page); if (c) { t.sel = { page: t.page, items: c.items.flatMap((o, i) => (o.oc === l.id ? [i] : [])), annots: [] }; emit('sel'); } } }, l.name),
    h('button', { type: 'button', class: 'b', onclick: async () => { const n = await ask('Rename layer', l.name); if (n) void edit(() => api.renameLayer(id, l.id, n), true); } }, 'Rename'))) : [h('p', { class: 'empty' }, 'This PDF has no layers. Create one to group objects you want to show or hide together. To change what’s in front, use the Objects tab.')]));
  panel.onscroll = null;
};
const KIND: Record<string, [string, string]> = { Highlight: ['Highlight', 'highlight'], Underline: ['Underline', 'underline'], StrikeOut: ['Strikethrough', 'strike'], Square: ['Rectangle', 'rect'], Circle: ['Ellipse', 'ellipse'], Line: ['Line', 'line'], Ink: ['Drawing', 'ink'], Text: ['Note', 'note'], FreeText: ['Text box', 'text'], Stamp: ['Stamp', 'image'] };
const when = (d: string) => { const m = /D:(\d{4})(\d\d)(\d\d)/.exec(d); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString() : ''; };
const drawComments = async (t: Tab) => {
  const all = await idleApi.comments(t.info.id).catch(() => []);
  if (tab !== 'comments' || app.cur !== t) return;
  panel.onscroll = null;
  const rows = all.flatMap(({ page, annots }) => annots.map((a) => h('button', { type: 'button', class: `cm${t.sel.annots.includes(a.id) ? ' on' : ''}`, onclick: async () => { await endText(); if (app.tool !== 'select') setTool('select'); goPage(page); await getContent(t, page); t.sel = { page, items: [], annots: [a.id] }; reveal(page, a.box); emit('sel'); } },
    h('b', null, h('i', { style: `background:${hex(a.color)}` }), KIND[a.type]?.[0] ?? a.type), h('small', null, [`Page ${page + 1}`, a.author, when(a.date)].filter(Boolean).join(', ')), a.text ? h('p', null, a.text) : null)));
  panel.replaceChildren(...(rows.length ? rows : [h('p', { class: 'empty' }, 'No comments yet. Use the highlighter, sticky note or drawing tools to add some.')]));
};
const drawPanel = () => {
  const t = app.cur;
  if (!t) { panel.replaceChildren(); return; }
  if (tab === 'objects') drawObjects(t); else if (tab === 'layers') drawLayers(t); else void drawComments(t);
};
on(['sel', 'doc', 'content', 'page', 'tabs'], drawPanel);
drawTabs();

// ---- page thumbnails
const list = h('div', { class: 'plist', role: 'listbox', 'aria-label': 'Pages', 'aria-multiselectable': 'true', tabindex: '0' });
plist.append(h('div', { class: 'phead' }, h('span', null, 'Pages'), btn('plus', 'Insert pages', (e) => pageMenu(e, true)), btn('rotr', 'Rotate selected pages', () => cmd('pageRotR')), btn('trash', 'Delete selected pages', () => cmd('pageDelete'))), list);
type Thumb = { el: HTMLElement; cv: HTMLCanvasElement; num: HTMLElement; key: string; seen: boolean };
const thumbs = new Map<number, Thumb>();
let owner = -1, anchor = 0;
/** Pages picked in the list, or the current one if none are (or undo removed them). */
export const pickedPages = (t: Tab): number[] => { const p = [...t.psel].filter((i) => i < t.info.pages.length).sort((a, b) => a - b); return p.length ? p : [t.page]; };
const io = new IntersectionObserver((es) => { for (const e of es) { const x = thumbs.get(+(e.target as HTMLElement).dataset.id!); if (x) { x.seen = e.isIntersecting; if (x.seen) thumb(x); } } }, { root: list, rootMargin: '300px' });
const thumb = (x: Thumb) => {
  const t = app.cur, i = +x.el.dataset.i!, p = t?.info.pages[i];
  if (!t || !p) return;
  const [w, q] = pageSize(t, i), f = Math.min(116 / w, 150 / q), d = Math.min(2, devicePixelRatio || 1), key = `${p.rev}:${p.rot}:${p.box}`;
  x.cv.style.width = w * f + 'px'; x.cv.style.height = q * f + 'px';
  if (x.key === key || !x.seen) return;
  x.key = key;
  idleApi.render(t.info.id, i, { scale: f * d, x: 0, y: 0, w: w * f * d, h: q * f * d }).then((b) => { if (x.key === key) paint(x.cv, b); }, () => { x.key = ''; });
};
let dragPages: number[] = [];
const drawThumbs = () => {
  const t = app.cur;
  if (!t || owner !== t.info.id) { for (const x of thumbs.values()) io.unobserve(x.el); thumbs.clear(); list.replaceChildren(); owner = t?.info.id ?? -1; }
  if (!t) return;
  const ids = new Set(t.info.pages.map((p) => p.id));
  for (const [id, x] of thumbs) if (!ids.has(id)) { io.unobserve(x.el); x.el.remove(); thumbs.delete(id); }
  let prev: Element | null = null;
  t.info.pages.forEach((p, i) => {
    let x = thumbs.get(p.id);
    if (!x) {
      const cv = h('canvas'), num = h('span');
      const el = h('div', { class: 'pg', role: 'option', draggable: 'true' }, cv, num);
      x = { el, cv, num, key: '', seen: false };
      thumbs.set(p.id, x);
      el.dataset.id = String(p.id);
      const idx = () => +el.dataset.i!;
      el.onclick = (e) => {
        const n = idx(), c = app.cur!;
        if (e.shiftKey) { c.psel = new Set(Array.from({ length: Math.abs(n - anchor) + 1 }, (_, k) => Math.min(n, anchor) + k)); }
        else if (e.ctrlKey || e.metaKey) { if (!c.psel.size) c.psel.add(c.page); if (c.psel.has(n)) c.psel.delete(n); else c.psel.add(n); anchor = n; }
        else { c.psel = new Set([n]); anchor = n; goPage(n); }
        marks();
      };
      el.oncontextmenu = (e) => { e.preventDefault(); const c = app.cur!; if (!c.psel.has(idx())) { c.psel = new Set([idx()]); marks(); } pageMenu(e, false); };
      el.ondragstart = (e) => { const c = app.cur!; dragPages = c.psel.has(idx()) ? pickedPages(c) : [idx()]; e.dataTransfer!.setData('application/x-pdfed-page', '1'); e.dataTransfer!.effectAllowed = 'move'; };
      el.ondragover = (e) => { if (!dragPages.length) return; e.preventDefault(); const r = el.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2; el.classList.toggle('after', after); el.classList.toggle('before', !after); };
      el.ondragleave = () => el.classList.remove('before', 'after');
      el.ondrop = (e) => {
        if (!dragPages.length) return;
        e.preventDefault(); e.stopPropagation();
        const to = idx() + (el.classList.contains('after') ? 1 : 0), from = dragPages;
        dragPages = []; el.classList.remove('before', 'after');
        const c = app.cur!;
        c.psel = new Set();
        void edit(() => api.movePages(c.info.id, from, to)).then(() => emit('page'));
      };
      el.ondragend = () => { dragPages = []; };
    }
    x.el.dataset.i = String(i);
    x.num.textContent = String(i + 1);
    x.el.setAttribute('aria-label', `Page ${i + 1}`);
    if ((prev ? prev.nextElementSibling : list.firstElementChild) !== x.el) { if (prev) prev.after(x.el); else list.prepend(x.el); }
    prev = x.el;
    const known = x.key || x.seen;
    thumb(x);
    if (!known) io.observe(x.el);
  });
  marks();
};
const marks = () => { const t = app.cur; if (!t) return; for (const x of thumbs.values()) { const i = +x.el.dataset.i!; x.el.classList.toggle('cur', i === t.page); x.el.classList.toggle('sel', t.psel.has(i)); x.el.setAttribute('aria-selected', String(t.psel.has(i))); } };
on(['doc', 'tabs'], drawThumbs);
on(['page'], () => { marks(); const t = app.cur, x = t && thumbs.get(t.info.pages[t.page]?.id); if (x) { const r = x.el.getBoundingClientRect(), l = list.getBoundingClientRect(); if (r.top < l.top || r.bottom > l.bottom) list.scrollTop += r.top - l.top - l.height / 3; } });
list.addEventListener('keydown', (e) => {
  const t = app.cur;
  if (!t || !/^(ArrowUp|ArrowDown|Delete|Backspace)$/.test(e.key)) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key.startsWith('Arrow')) { const n = Math.max(0, Math.min(t.info.pages.length - 1, t.page + (e.key === 'ArrowUp' ? -1 : 1))); t.psel = new Set([n]); anchor = n; goPage(n); t.page = n; emit('page'); } else void cmd('pageDelete');
});

// ---- tools
const TOOLS: ([Tool, string, string, string] | null)[] = [['select', 'select', 'Select', 'V'], ['text', 'text', 'Text', 'T'], ['hand', 'hand', 'Hand', 'H'], null, ['rect', 'rect', 'Rectangle', 'R'], ['ellipse', 'ellipse', 'Ellipse', 'O'], ['line', 'line', 'Line', 'L'], ['arrow', 'arrow', 'Arrow', 'A'], ['ink', 'ink', 'Pen', 'P'], null, ['highlight', 'highlight', 'Highlight', 'K'], ['underline', 'underline', 'Underline', 'U'], ['strike', 'strike', 'Strikethrough', 'S'], ['note', 'note', 'Sticky note', 'N'], null];
export const toolKeys = new Map(TOOLS.filter((x): x is NonNullable<typeof x> => !!x).map((x) => [x[3].toLowerCase(), x[0]]).concat([['c', 'crop']]) as [string, Tool][]);
const drawTools = () => $('#tools').replaceChildren(...TOOLS.map((x) => x ? btn(x[1], `${x[2]} (${x[3]})`, () => setTool(x[0]), { class: app.tool === x[0] ? 'ib on' : 'ib', 'aria-pressed': String(app.tool === x[0]), disabled: !app.cur }) : h('hr')),
  btn('image', 'Add image (I)', () => cmd('addImage'), { disabled: !app.cur }), btn('crop', 'Crop image or page (C)', () => setTool('crop'), { class: app.tool === 'crop' ? 'ib on' : 'ib', disabled: !app.cur }));
on(['tool', 'tabs'], drawTools);
drawTools();
