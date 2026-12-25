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

const letter = /[\p{L}\p{N}_]/u;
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
