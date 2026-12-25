// Redaction: marks first, then removes what lies under the marks for good.
import type { AnnotSpec } from '../core/annots';
import type { RGB } from '../core/content';
import { app, busy, edit, emit, noSel } from './app';
import { register } from './commands';
import { dialog, h, icon, toast } from './dom';
import { api } from './rpc';
import { endText, toolPanels } from './view';

export const redactSpec = (): Omit<AnnotSpec, 'geo'> => ({ type: 'Redact', color: [0.86, 0.1, 0.1], fill: app.opts.redact, width: 1, alpha: 1, author: app.author });
const areas = (n: number) => `${n} marked ${n === 1 ? 'area' : 'areas'}`;
/** Asks before it removes anything. Returns whether it was done. */
export const applyRedactions = async (): Promise<boolean> => {
  const t = app.cur;
  if (!t) return false;
  await endText(); await busy();
  const n = t.info.marks;
  if (!n) { toast('Mark what should be removed first.'); return false; }
  const props = h('input', { type: 'checkbox' });
  const r = await dialog(`Remove what is under ${areas(n)}?`, [
    h('p', null, 'Text, parts of images and shapes, comments, links and form answers under the marks are taken out of the document. Once you save, nobody can get them back from that file.'),
    h('p', { class: 'hint' }, 'Bookmarks, attachments and other pages that mention the same thing aren’t changed. If you save over the original, that copy is gone too.'),
    h('label', { class: 'chk' }, props, 'Also remove the title, author and other document properties')], 'Remove', { danger: true });
  if (!r || app.cur !== t) return false;
  toast('Redacting…');
  t.sel = noSel(t.page); emit('sel');
  await edit(() => api.redact(t.info.id, props.checked), true);
  const done = !t.info.marks;
  if (done) toast('Redacted. Save the file to keep it that way.');
  return done;
};
/** Before saving all or some pages: what is marked but not removed can still be read by anyone. Returns whether to go on. */
export const checkMarks = async (pages?: number[]): Promise<boolean> => {
  const t = app.cur, n = t?.info.marks ?? 0;
  if (!t || !n) return true;
  if (pages && !(await api.comments(t.info.id)).some((x) => pages.includes(x.page) && x.annots.some((a) => a.type === 'Redact'))) return true;
  const r = await dialog('Redaction isn’t finished', [h('p', null, `This document has ${areas(n)}, but nothing under them has been removed yet. Anyone who opens the file could still read it.`)], 'Redact and save', { alt: 'Save with marks only' });
  if (!r) return false;
  return r.action === 'alt' || applyRedactions();
};
register({ redact: applyRedactions });
const FILLS: [string, RGB | null][] = [['Black', [0, 0, 0]], ['White', [1, 1, 1]], ['Nothing', null]];
toolPanels.redact = () => {
  const n = app.cur?.info.marks ?? 0, same = (c: RGB | null) => String(c) === String(app.opts.redact);
  return [
    h('h3', null, 'Redact'),
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, 'Drag across text, or draw a box over anything else. Marks only show what will go. To take one away, select it and press Delete.'),
    h('label', { class: 'field' }, h('span', null, 'Leave behind'), h('select', { onchange: (e: Event) => { app.opts.redact = FILLS[+(e.target as HTMLSelectElement).value][1]; } }, ...FILLS.map(([l, c], i) => h('option', { value: String(i), selected: same(c) }, c ? `${l} box` : l)))),
    h('button', { type: 'button', class: 'b danger', disabled: !n, onclick: () => void applyRedactions() }, icon('redact'), n ? `Remove ${areas(n)}…` : 'Nothing marked yet'),
  ];
};
