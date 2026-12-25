// The words on a page as somebody reads them, also those inside groups, for
// selecting, copying and marking text.
import { apply, inv, mul, type Mat } from './geom';
import type { Line } from './text';

/** A paragraph or loose line. Its lines are measured along the axes in `m`. */
export type ReadBlock = { m: Mat; chars: string[]; lines: Line[] };
export type ReadPage = { rev: number; blocks: ReadBlock[] };
/** A place between two characters: page id, block and character. */
export type Pos = { pid: number; b: number; c: number };

export const placed = (b: ReadBlock, M: Mat): ReadBlock => ({ ...b, m: mul(b.m, M) });

/** Whether `b` goes on to the right of where `a` ends, like the next cell in a row of a table. */
const sameRow = (a: ReadBlock, b: ReadBlock): boolean => {
  const l = a.lines[a.lines.length - 1], f = b.lines[0];
  if (!l || !f) return false;
  const [x, y] = apply(mul(b.m, inv(a.m)), f.xs[0], f.v), h = l.asc - l.desc;
  return Math.abs(y - l.v) < h * 0.4 && x > l.xs[l.xs.length - 1] - h * 0.2;
};
/** The words from the first position up to the second. Each page comes with where to start and stop on it. */
export const wording = (pages: { blocks: ReadBlock[]; from?: Pos; to?: Pos }[]): string => pages.map(({ blocks, from, to }) => {
  let out = '', last: ReadBlock | null = null;
  const z = Math.min(blocks.length - 1, to?.b ?? Infinity);
  for (let i = from?.b ?? 0; i <= z; i++) {
    const b = blocks[i], s = b.chars.slice(i === from?.b ? from.c : 0, i === to?.b ? to.c : undefined).join('');
    if (!s) continue;
    if (last) out += sameRow(last, b) ? '\t' : '\n';
    out += s; last = b;
  }
  return out;
}).filter(Boolean).join('\n');

const letter = /[\p{L}\p{M}\p{N}_]/u;
/** Where a word or phrase starts in a text, or only where it isn't a part of longer words. */
export const occurrences = (text: string, word: string, whole = false): number[] => {
  const out: number[] = [], a = letter.test(word[0] ?? ''), z = letter.test(word[word.length - 1] ?? '');
  for (let i = word ? text.indexOf(word) : -1; i >= 0;) {
    const e = i + word.length, part = whole && ((a && letter.test(text[i - 1] ?? '')) || (z && letter.test(text[e] ?? '')));
    if (!part) out.push(i);
    i = text.indexOf(word, part ? i + 1 : e);
  }
  return out;
};

const LIGS: Record<string, string> = { '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st', '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'", '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u201f': '"', '\u2010': '-', '\u2011': '-', '\n': ' ', '\u00a0': ' ', '\u2007': ' ', '\u2009': ' ', '\u202f': ' ' };
/** The letters of a text one by one, and each as it is compared: nobody can see, or type, the difference between some of them. */
const plainly = (s: string, exact: boolean): [string, string][] => [...s].flatMap((c) => {
  if (c === '\u0130' && !exact) return [[c, 'i']];
  const d = c.normalize('NFD');
  return [...(LIGS[c] ?? (/[\u0300-\u036f]/.test(d) ? d : c))].map((x): [string, string] => [x, /[\u00ad\u200b-\u200d\u2060\ufeff]/.test(x) ? '' : exact ? x : x === '\u03c2' ? '\u03c3' : x.toLowerCase()]);
});
export type Query = { text: string; /** Only with the same capitals. */ exact?: boolean; /** Only where it isn't a part of a longer word. */ whole?: boolean };
/** Where a query is in a text given glyph by glyph: from which to which, and how much of those two isn't part of it, as one can stand for several letters. */
export const matches = (us: string[], { text: want, exact = false, whole }: Query): { a: number; b: number; pre: string; post: string }[] => {
  const needle = plainly(want, exact).map((x) => x[1]).join('');
  if (!needle) return [];
  const own = us.map((u) => plainly(u, exact)), at: [number, number][] = [];
  let text = '';
  // A soft hyphen at the end of a line only says that the word goes on.
  own.forEach((l, i) => { if (/^[\n ]$/.test(us[i]) && us[i - 1]?.endsWith('\u00ad')) return; l.forEach(([, c], k) => { for (let n = 0; n < c.length; n++) at.push([i, k]); text += c; }); });
  const joins = (c: string | undefined) => c !== undefined && /[\u0300-\u036f]/.test(c);
  return occurrences(text, needle, whole).flatMap((i) => {
    const e = i + needle.length, [a, k] = at[i], [z, n] = at[e - 1];
    // An e isn't found in an é.
    if (joins(text[e]) && !joins(needle[0])) return [];
    const said = (l: [string, string][]) => l.map((x) => x[0]).join('').normalize('NFC');
    return [{ a, b: z + 1, pre: at[i - 1]?.[0] === a ? said(own[a].slice(0, k)) : '', post: at[e]?.[0] === z ? said(own[z].slice(n + 1)) : '' }];
  });
};
