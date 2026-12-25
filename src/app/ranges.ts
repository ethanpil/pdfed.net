// Which pages a command is for: all, some kind of them, or a list such as 1-3, 8.
import type { Tab } from './app';
import { field, h } from './dom';
import { pickedPages } from './panels';

/** Reads “1-3, 8, 10-” as page numbers from 0, in the order given, or null if it makes no sense. */
export const parseRange = (s: string, n: number): number[] | null => {
  const out: number[] = [];
  for (const p of s.trim().replace(/\s*[-–]\s*(?=\d)|\s+[-–]/g, '-').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(?:([-–])(\d*))?$/.exec(p);
    if (!m || (!m[1] && !m[3])) return null;
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : n) : a;
    if (a < 1 || b < 1 || a > n || b > n) return null;
    for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? 1 : -1) out.push(i - 1);
  }
  return out.length ? [...new Set(out)] : null;
};
/** A choice of pages for a dialog, and what was chosen. */
export const pageField = (t: Tab, first: 'all' | 'picked' = 'all') => {
  const n = t.info.pages.length, picked = pickedPages(t), all = Array.from({ length: n }, (_, i) => i);
  const list = h('input', { 'aria-label': 'Page numbers', placeholder: 'For example 1-3, 8', hidden: true });
  const check = () => list.setCustomValidity(kind.value !== 'list' || parseRange(list.value, n) ? '' : `Use page numbers from 1 to ${n}, such as 1-3, 8.`);
  const kind = h('select', { 'aria-label': 'Pages', onchange: () => { list.hidden = kind.value !== 'list'; check(); if (!list.hidden) list.focus(); } },
    h('option', { value: 'all' }, n === 1 ? 'This page' : `All ${n} pages`), ...(n > 1 ? [h('option', { value: 'picked', selected: first === 'picked' || picked.length > 1 }, picked.length > 1 ? `The ${picked.length} selected pages` : `Page ${picked[0] + 1}`), h('option', { value: 'rest' }, 'All but the first'), h('option', { value: 'odd' }, 'Odd pages'), h('option', { value: 'even' }, 'Even pages'), h('option', { value: 'list' }, 'These pages…')] : []));
  list.addEventListener('input', check);
  const read = (): number[] => (kind.value === 'picked' ? picked : kind.value === 'rest' ? all.slice(1) : kind.value === 'odd' ? all.filter((i) => i % 2 === 0) : kind.value === 'even' ? all.filter((i) => i % 2) : kind.value === 'list' ? (parseRange(list.value, n) ?? []).sort((a, b) => a - b) : all);
  return { el: h('div', { class: 'pgs' }, field('Pages', kind), list), read };
};
