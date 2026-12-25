export type Mat = readonly [number, number, number, number, number, number];
export type Box = [number, number, number, number];
export const IDENT: Mat = [1, 0, 0, 1, 0, 0];
/** Apply a first, then b. */
export const mul = (a: Mat, b: Mat): Mat => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
export const inv = (m: Mat): Mat => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** `T`, given in the coordinates of frame `F`, as a change to the page itself. */
export const within = (F: Mat, T: Mat): Mat => mul(mul(inv(F), T), F);
export const turn = (r: number, x = 0, y = 0): Mat => {
  const q = Math.round(r / (Math.PI / 2)), exact = Math.abs(r - (q * Math.PI) / 2) < 1e-9;
  const co = exact ? [1, 0, -1, 0][((q % 4) + 4) % 4] : Math.cos(r), si = exact ? [0, 1, 0, -1][((q % 4) + 4) % 4] : Math.sin(r);
  return [co, si, -si, co, x - co * x + si * y, y - si * x - co * y];
};
export const bboxOf = (p: number[][]): Box => {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};
export const intersect = (a: Box, b: Box): Box => {
  const r: Box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  if (r[2] < r[0]) r[2] = r[0];
  if (r[3] < r[1]) r[3] = r[1];
  return r;
};
export const union = (bs: Box[]): Box => bboxOf(bs.flatMap((b) => [[b[0], b[1]], [b[2], b[3]]]));
export const boxMat = (b: Box, m: Mat): Box => bboxOf([[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([x, y]) => apply(m, x, y)));

/** Page space to displayed-page space (top-left origin, rotation applied). */
export const viewPt = (b: Box, rot: number, x: number, y: number): [number, number] =>
  rot === 90 ? [y - b[1], x - b[0]] : rot === 180 ? [b[2] - x, y - b[1]] : rot === 270 ? [b[3] - y, b[2] - x] : [x - b[0], b[3] - y];
export const fromView = (b: Box, rot: number, x: number, y: number): [number, number] =>
  rot === 90 ? [y + b[0], x + b[1]] : rot === 180 ? [b[2] - x, y + b[1]] : rot === 270 ? [b[2] - y, b[3] - x] : [x + b[0], b[3] - y];
export const toView = (b: Box, rot: number, r: Box): Box => {
  const p = viewPt(b, rot, r[0], r[1]), q = viewPt(b, rot, r[2], r[3]);
  return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
};
/** Highlight quads (TL TR BL BR) covering characters [a, z) of a block. */
export const quads = (b: { m: Mat; lines: { s: number; e: number; v: number; xs: number[]; asc: number; desc: number }[] }, a: number, z: number): number[][] => b.lines.flatMap((l) => {
  const s = Math.max(a, l.s), e = Math.min(z, l.e);
  if (s >= e) return [];
  const { m } = b, x0 = l.xs[s - l.s], x1 = l.xs[e - l.s], P = (u: number, v: number) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
  return x1 - x0 < 0.01 ? [] : [[...P(x0, l.v + l.asc), ...P(x1, l.v + l.asc), ...P(x0, l.v + l.desc), ...P(x1, l.v + l.desc)]];
});

export const graphemes = (t: string): string[] =>
  typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t), (g) => g.segment) : Array.from(t);
