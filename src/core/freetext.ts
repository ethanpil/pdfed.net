// Comments that are drawn with letters: text boxes, callouts that point at something, and stamps.
import { shapeOps, type AnnotStyle } from './annots';
import type { RGB } from './content';
import { dict, latin1, N, num, PStr, Stream, strText, type Dict, type Doc, type Obj } from './cos';
import { ResEdit } from './edit';
import { FAMILY_LIST } from './families';
import { faceKey, type Embedded, type TTF } from './fonts';
import { apply, bboxOf, boxMat, IDENT, inv, mul, turn, type Box, type Mat } from './geom';
import { setText, writeBlock } from './text';

/** Fonts to write with. */
export type Kit = { embeds: Map<string, Embedded>; faces: (k: string) => TTF | undefined };
export type Free = {
  family: string; bold: boolean; italic: boolean; size: number; ink: RGB; align: 0 | 1 | 2;
  /** From the box's own axes to the page. Its top left corner is the origin, and it goes down from there. */
  m: Mat; w: number; h: number;
  /** What a callout points at. */
  tip: [number, number] | null;
};
export const PAD = 4;
export const freeFace = (f: Free) => faceKey(f.family, f.bold, f.italic);
const r3 = (v: number) => +v.toFixed(3);
const frame = (f: Free): Box => boxMat([0, -f.h, f.w, 0], f.m);

/** The way from the tip of a callout to its box: tip, knee and where it meets the box. */
export const leader = (f: Pick<Free, 'm' | 'w' | 'h'>, tip: [number, number]): number[] => {
  const [x, y] = apply(inv(f.m), ...tip), g = 14, side = (at: number, a: number, b: number) => (at < a ? -1 : at > b ? 1 : 0), sx = side(x, 0, f.w), sy = side(y, -f.h, 0);
  const s: [number, number] = sx ? [sx < 0 ? 0 : f.w, -f.h / 2] : [f.w / 2, sy < 0 ? -f.h : 0], far = sx ? Math.abs(x - s[0]) : Math.abs(y - s[1]), d = Math.min(g, far / 2);
  const k: [number, number] = sx ? [s[0] + sx * d, s[1]] : [s[0], s[1] + (sy || 1) * d];
  return [...tip, ...apply(f.m, ...k), ...apply(f.m, ...s)];
};
const num1 = (doc: Doc, d: Dict, k: string, or = 0) => doc.num(d.get(k), or);
/** What a text box looks like, from our own notes about it or, if another program made or moved it, from what the standard says. */
export const readFree = (doc: Doc, d: Dict, rect: Box): Free => {
  const o = doc.dict(d.get('PEdT')), s = strText(doc.get(d.get('DA'))), cl = doc.nums(d.get('CL')), fam = o ? doc.name(o.get('F')) : '';
  const rg = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(s), g = /([\d.]+)\s+g\b/.exec(s), q = Math.min(2, Math.max(0, num1(doc, d, 'Q'))) as 0 | 1 | 2;
  const f: Free = {
    family: fam.startsWith('user:') || FAMILY_LIST.some((x) => x.key === fam) ? fam : 'arimo', bold: !!o && doc.get(o.get('B')) === true, italic: !!o && doc.get(o.get('I')) === true,
    size: +(/([\d.]+)\s+Tf/.exec(s)?.[1] ?? 0) || 12, ink: rg ? [+rg[1], +rg[2], +rg[3]] : g ? [+g[1], +g[1], +g[1]] : [0, 0, 0], align: q, m: IDENT, w: 0, h: 0, tip: cl.length >= 4 ? [cl[0], cl[1]] : null,
  };
  const was = o ? doc.nums(o.get('R')) : [], m = o ? doc.nums(o.get('M')) : [];
  if (o && m.length === 6 && was.length === 4 && was.every((v, i) => Math.abs(v - rect[i]) < 0.01)) return { ...f, m: m as unknown as Mat, w: num1(doc, o, 'W'), h: num1(doc, o, 'H') };
  const rd = doc.nums(d.get('RD')), b: Box = rd.length === 4 ? [rect[0] + rd[0], rect[1] + rd[1], rect[2] - rd[2], rect[3] - rd[3]] : rect, a = ((Math.round(num1(doc, d, 'Rotate') / 90) % 4) + 4) % 4;
  const W = b[2] - b[0], H = b[3] - b[1], at: [number, number] = a === 0 ? [b[0], b[3]] : a === 1 ? [b[0], b[1]] : a === 2 ? [b[2], b[1]] : [b[2], b[3]], t = turn((a * Math.PI) / 2);
  return { ...f, m: [t[0], t[1], t[2], t[3], ...at], w: a % 2 ? H : W, h: a % 2 ? W : H };
};
/** The box after `T`. What it points at only goes along if everything just moves. */
export const moveFree = (f: Free, T: Mat): Free => {
  const M = mul(f.m, T), sx = Math.hypot(M[0], M[1]) || 1, mirrored = M[0] * M[3] - M[1] * M[2] < 0, moved = T[0] === 1 && !T[1] && !T[2] && T[3] === 1;
  let a = Math.atan2(M[1], M[0]);
  // Letters don't get mirrored. They stay the way up that is closest to how they were.
  if (mirrored && Math.cos(a - Math.atan2(f.m[1], f.m[0])) < 0) a += Math.PI;
  const h = Math.abs((M[0] * M[3] - M[1] * M[2]) / sx) || 1, w = f.w * sx, H = f.h * h, t = turn(a), mid = apply(M, f.w / 2, -f.h / 2);
  return { ...f, m: mul([1, 0, 0, 1, -w / 2, H / 2], [t[0], t[1], t[2], t[3], ...mid]), w, h: H, tip: f.tip && moved ? apply(T, ...f.tip) : f.tip };
};
const lay = (kit: Kit, f: Free, text: string) => {
  const b = setText(text || ' ', { face: freeFace(f), size: f.size, rgb: f.ink, faces: kit.faces, m: IDENT, width: Math.max(f.size, f.w - PAD * 2), align: f.align }), last = b.lines[b.lines.length - 1];
  return { b, h: b.lines[0].asc - last.v - last.desc + PAD * 2 };
};
/** Whether the box is just as high as its text, so that it should stay that way. */
export const snug = (kit: Kit, f: Free, text: string) => f.h < lay(kit, f, text).h + 0.5;
export const buildFree = (doc: Doc, kit: Kit, s: AnnotStyle & { text: string; free: Free }): Dict => {
  const f = { ...s.free, w: Math.max(s.free.size + PAD * 2, s.free.w) }, res = new ResEdit(doc, kit.embeds, new Map());
  const { b, h } = lay(kit, f, s.text);
  // It grows with its text, downwards.
  f.h = Math.max(f.h, h);
  b.m = mul([1, 0, 0, 1, PAD, -PAD - b.lines[0].asc], f.m);
  const w = s.width, edge = w > 0, c = [[0, 0], [f.w, 0], [f.w, -f.h], [0, -f.h]].map(([x, y]) => apply(f.m, x, y).map(num).join(' '));
  let ops = '/G0 gs\n', box = frame(f), line: number[] | null = null;
  const inner = box;
  if (f.tip) {
    line = leader(f, f.tip);
    ops += `q ${s.color.map(num).join(' ')} RG ${num(Math.max(w, 0.5))} w 1 j ${num(line[2])} ${num(line[3])} m ${num(line[4])} ${num(line[5])} l S Q\nq ${shapeOps({ kind: 'line', geo: [line[2], line[3], line[0], line[1]], heads: [false, true], color: s.color, fill: null, width: Math.max(w, 0.5), alpha: 1 })}Q\n`;
    const p = Math.max(8, w * 5);
    box = bboxOf([[box[0], box[1]], [box[2], box[3]], [line[0] - p, line[1] - p], [line[0] + p, line[1] + p]]);
  }
  if (edge || s.fill) ops += `q ${s.fill ? s.fill.map(num).join(' ') + ' rg ' : ''}${edge ? `${s.color.map(num).join(' ')} RG ${num(w)} w ${s.dash ? `[${num(w * 3)} ${num(w * 2)}] 0 d ` : ''}` : ''}${c[0]} m ${c[1]} l ${c[2]} l ${c[3]} l h ${s.fill ? (edge ? 'B' : 'f') : 'S'} Q\n`;
  ops += writeBlock(b, (st, g) => res.font(st, kit.faces, g));
  const e = edge ? w / 2 : 0;
  box = [box[0] - e, box[1] - e, box[2] + e, box[3] + e].map(r3) as Box;
  res.res.set('ExtGState', dict({ G0: dict({ ca: s.alpha, CA: s.alpha }) }));
  const ap = doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: box, Resources: res.res }), latin1(ops)));
  const ink = f.ink.map(num).join(' '), a = Math.round((Math.atan2(f.m[1], f.m[0]) * 180) / Math.PI);
  return dict({
    Type: N('Annot'), Subtype: N('FreeText'), F: 4, Rect: box, CA: s.alpha, Q: f.align, C: s.fill ? [...s.fill] : undefined,
    DA: new PStr(latin1(`${ink} rg ${s.color.map(num).join(' ')} RG /Helv ${num(f.size)} Tf`)), Rotate: a % 90 || !a ? undefined : ((a % 360) + 360) % 360,
    BS: dict({ W: w, S: N(s.dash ? 'D' : 'S'), D: s.dash ? [w * 3, w * 2] : undefined }), RD: [inner[0] - box[0], inner[1] - box[1], box[2] - inner[2], box[3] - inner[3]].map((v) => r3(Math.max(0, v))),
    IT: N(line ? 'FreeTextCallout' : 'FreeText'), CL: line ? line.map(r3) : undefined, LE: line ? N('OpenArrow') : undefined, AP: dict({ N: ap }),
    PEdT: dict({ F: N(f.family), B: f.bold, I: f.italic, M: [...f.m], W: f.w, H: f.h, R: box, K: [...s.color] }),
  });
};
/** Keys that a text box may no longer have after a change. */
export const FREE_KEYS = ['C', 'CL', 'LE', 'Rotate', 'RC', 'DS', 'BE'];

export type StampLook = { text: string; sub?: string; color: RGB; /** The middle, on the page. */ at: [number, number]; /** Of the page as it is shown, in radians. */ ang: number; height: number; image?: { ref: Obj; w: number; h: number } };
export const stampFaces = ['arimo-bold', 'arimo-regular'];
export const buildStamp = (doc: Doc, kit: Kit, s: StampLook): Dict => {
  const res = new ResEdit(doc, kit.embeds, new Map());
  let w: number, h = s.height, ops = '';
  if (s.image) { w = (h * s.image.w) / s.image.h; ops = `q ${num(w)} 0 0 ${num(h)} 0 0 cm /${res.add('XObject', 'I', s.image.ref)} Do Q\n`; } else {
    const one = (t: string, face: string, size: number) => { const b = setText(t, { face, size, rgb: s.color, faces: kit.faces, m: IDENT }), l = b.lines[0]; return { b, w: l.xs[l.xs.length - 1] - l.xs[0] }; };
    const size = h * (s.sub ? 0.42 : 0.52), a = one(s.text, stampFaces[0], size), c = s.sub ? one(s.sub, stampFaces[1], h * 0.2) : null, e = h * 0.05, r = h * 0.16, k = r * 0.4477;
    w = Math.max(a.w, c?.w ?? 0) + h * 0.7;
    const x0 = e, y0 = e, x1 = w - e, y1 = h - e, p = (...v: number[]) => v.map(num).join(' ');
    ops = `q ${p(...s.color)} RG ${p(...s.color.map((v) => 1 - (1 - v) * 0.12))} rg ${num(e * 1.4)} w ${p(x0 + r, y0)} m ${p(x1 - r, y0)} l ${p(x1 - k, y0, x1, y0 + k, x1, y0 + r)} c ${p(x1, y1 - r)} l ${p(x1, y1 - k, x1 - k, y1, x1 - r, y1)} c ${p(x0 + r, y1)} l ${p(x0 + k, y1, x0, y1 - k, x0, y1 - r)} c ${p(x0, y0 + r)} l ${p(x0, y0 + k, x0 + k, y0, x0 + r, y0)} c h B Q\n`;
    a.b.m = [1, 0, 0, 1, (w - a.w) / 2, c ? h * 0.46 : h / 2 - size * 0.36];
    ops += writeBlock(a.b, (st, g) => res.font(st, kit.faces, g));
    if (c) { c.b.m = [1, 0, 0, 1, (w - c.w) / 2, h * 0.19]; ops += writeBlock(c.b, (st, g) => res.font(st, kit.faces, g)); }
  }
  const m = mul([1, 0, 0, 1, -w / 2, -h / 2], [...(turn(s.ang).slice(0, 4) as [number, number, number, number]), ...s.at]);
  const ap = doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: [0, 0, w, h], Matrix: [...m], Resources: res.res }), latin1(ops)));
  return dict({ Type: N('Annot'), Subtype: N('Stamp'), F: 4, Rect: boxMat([0, 0, w, h], m), C: [...s.color], Name: N((s.image || !/^[A-Za-z ]{1,30}$/.test(s.text) ? '' : s.text).split(/\s+/).map((x) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()).join('') || 'Image'), AP: dict({ N: ap }) });
};
