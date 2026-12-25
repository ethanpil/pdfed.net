// Comments and markup, written as standard annotations with their own
// appearance streams so every PDF reader shows them the same way.
import { dict, isDict, latin1, N, Name, num, Ref, Stream, strText, textStr, type Dict, type Doc, type Obj } from './cos';
import type { RGB } from './content';
import { buildFree, buildStamp, FREE_KEYS, moveFree, readFree, snug, type Free, type Kit, type StampLook } from './freetext';
import { apply, bboxOf, boxMat, IDENT, mul, type Box, type Mat } from './geom';

export type AnnotStyle = { color: RGB; fill: RGB | null; width: number; alpha: number; dash?: boolean };
export type AnnotSpec = AnnotStyle & {
  type: 'Highlight' | 'Underline' | 'StrikeOut' | 'Redact' | 'Square' | 'Circle' | 'Line' | 'Ink' | 'Text' | 'FreeText' | 'Stamp';
  /** Markup: quads of 8 numbers. Line: x1 y1 x2 y2. Ink: one array per stroke. Others: box. */
  geo: number[][]; heads?: [boolean, boolean]; text?: string; author?: string;
  /** Of a text box, whose color is that of its frame. */ free?: Free; stamp?: StampLook;
};
export type AnnotInfo = { id: number; type: string; box: Box; text: string; author: string; date: string; color: RGB; fill: RGB | null; width: number; alpha: number; dash: boolean; geo: number[][]; heads: [boolean, boolean]; editable: boolean; free?: Free };

const EDITABLE = /^(Highlight|Underline|StrikeOut|Redact|Square|Circle|Line|Ink|Text|FreeText)$/;
const K = 0.5523;
const p = (...a: number[]) => a.map(num).join(' ');

export const ellipse = (b: Box) => {
  const [x0, y0, x1, y1] = b, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  return `${p(x1, cy)} m ${p(x1, cy + ry * K, cx + rx * K, y1, cx, y1)} c ${p(cx - rx * K, y1, x0, cy + ry * K, x0, cy)} c ${p(x0, cy - ry * K, cx - rx * K, y0, cx, y0)} c ${p(cx + rx * K, y0, x1, cy - ry * K, x1, cy)} c h `;
};
/** Smooth a freehand stroke with Catmull-Rom splines. */
export const inkPath = (a: number[]) => {
  let s = `${p(a[0], a[1])} m `;
  const n = a.length / 2, at = (i: number) => { i = Math.max(0, Math.min(n - 1, i)); return [a[i * 2], a[i * 2 + 1]]; };
  if (n === 1) return s + `${p(a[0] + 0.01, a[1])} l `;
  for (let i = 0; i < n - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    s += `${p(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1])} c `;
  }
  return s;
};
export type ShapeSpec = AnnotStyle & { kind: 'rect' | 'ellipse' | 'line' | 'ink'; geo: number[]; heads?: [boolean, boolean]; /** Several lines drawn as one object, instead of `geo`. */ strokes?: number[][] };
/** Drawing operators for a shape, shared by comments and page content. */
export const shapeOps = (s: ShapeSpec): string => {
  const { width: w, color, fill } = s;
  // Lines need a stroke to be seen, and so does a box without a fill; width 0 is a hairline.
  const stroke = w > 0 || !fill || s.kind === 'line' || s.kind === 'ink';
  let o = '';
  if (stroke) o += `${p(...color)} RG ${num(w)} w `;
  if (s.dash && w > 0) o += `[${p(w * 3, w * 2)}] 0 d `;
  if (s.kind === 'rect' || s.kind === 'ellipse') {
    if (fill) o += `${p(...fill)} rg `;
    const [x0, y0, x1, y1] = s.geo, b: Box = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    return o + (s.kind === 'rect' ? `${p(b[0], b[1], b[2] - b[0], b[3] - b[1])} re ` : ellipse(b)) + (fill ? (stroke ? 'B' : 'f') : 'S') + '\n';
  }
  if (s.kind === 'ink') return o + '1 J 1 j ' + (s.strokes ?? [s.geo]).map(inkPath).join('') + 'S\n';
  // An arrow is one path, so it moves, turns and changes color as one object.
  const [x0, y0, x1, y1] = s.geo, len = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / len, uy = (y1 - y0) / len, h = Math.min(len, Math.max(7, w * 4.5)), hw = h * 0.6;
  const tip = (x: number, y: number, d: number) => `${p(x - d * ux * h - uy * hw, y - d * uy * h + ux * hw)} m ${p(x, y)} l ${p(x - d * ux * h + uy * hw, y - d * uy * h - ux * hw)} l `;
  const tips = (s.heads?.[1] ? tip(x1, y1, 1) : '') + (s.heads?.[0] ? tip(x0, y0, -1) : '');
  return o + `${tips ? '1 J 1 j ' : ''}${p(x0, y0)} m ${p(x1, y1)} l ${tips}S\n`;
};

const build = (doc: Doc, s: AnnotSpec, kit?: Kit): Dict => {
  if (kit && s.type === 'FreeText' && s.free) return buildFree(doc, kit, { ...s, text: s.text ?? '', free: s.free });
  if (kit && s.type === 'Stamp' && s.stamp) return buildStamp(doc, kit, s.stamp);
  const g = s.geo, flat = g.flat();
  let box = s.type === 'Square' || s.type === 'Circle' || s.type === 'Text' ? ([...g[0]] as Box) : bboxOf(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));
  box = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])];
  const d = dict({ Type: N('Annot'), Subtype: N(s.type), C: [...s.color], CA: s.alpha, F: 4 });
  const mk = (kind: ShapeSpec['kind'], geo: number[]) => shapeOps({ ...s, kind, geo });
  let ops = '', pad = 0;
  if (s.type === 'Redact') {
    // Shows what will go, without hiding it yet.
    d.set('QuadPoints', flat); pad = 1;
    if (s.fill) d.set('IC', [...s.fill]);
    for (const q of g) { const path = `${p(q[0], q[1])} m ${p(q[2], q[3])} l ${p(q[6], q[7])} l ${p(q[4], q[5])} l h`; ops += `${p(...s.color)} rg /G1 gs ${path} f /G0 gs ${p(...s.color)} RG 1 w ${path} S\n`; }
  } else if (s.type === 'Highlight' || s.type === 'Underline' || s.type === 'StrikeOut') {
    d.set('QuadPoints', flat);
    for (const q of g) {
      // Quad order: top-left, top-right, bottom-left, bottom-right.
      const at = (i: number, j: number, t: number): [number, number] => [q[i] + (q[j] - q[i]) * t, q[i + 1] + (q[j + 1] - q[i + 1]) * t];
      if (s.type === 'Highlight') ops += `${p(...s.color)} rg ${p(q[0], q[1])} m ${p(q[2], q[3])} l ${p(q[6], q[7])} l ${p(q[4], q[5])} l h f\n`;
      else {
        const t = s.type === 'Underline' ? 0.08 : 0.42, h = Math.hypot(q[0] - q[4], q[1] - q[5]);
        ops += `${p(...s.color)} RG ${num(Math.max(0.5, h * 0.06))} w ${p(...at(4, 0, t))} m ${p(...at(6, 2, t))} l S\n`;
      }
    }
  } else if (s.type === 'Square' || s.type === 'Circle') {
    const w = s.width / 2, i: Box = [box[0] + w, box[1] + w, box[2] - w, box[3] - w];
    ops = mk(s.type === 'Square' ? 'rect' : 'ellipse', i);
    if (s.fill) d.set('IC', [...s.fill]);
  } else if (s.type === 'Line') {
    d.set('L', g[0]); ops = mk('line', g[0]); pad = Math.max(4, s.width * 3);
    d.set('LE', [N(s.heads?.[0] ? 'OpenArrow' : 'None'), N(s.heads?.[1] ? 'OpenArrow' : 'None')]);
    d.set('IC', [...s.color]);
  } else if (s.type === 'Ink') { d.set('InkList', g); ops = g.map((x) => mk('ink', x)).join(''); pad = s.width; }
  else if (s.type === 'Text') {
    const [x, y] = box, X = (v: number) => num(x + v), Y = (v: number) => num(y + v);
    d.set('Name', N('Comment')); d.set('F', 28);
    ops = `${p(...s.color)} rg 0.25 0.22 0.1 RG 1 w ${X(1)} ${Y(5)} m ${X(1)} ${Y(19)} l ${X(19)} ${Y(19)} l ${X(19)} ${Y(5)} l ${X(9)} ${Y(5)} l ${X(5)} ${Y(1)} l ${X(5)} ${Y(5)} l h B\n${X(4)} ${Y(15)} m ${X(16)} ${Y(15)} l ${X(4)} ${Y(12)} m ${X(16)} ${Y(12)} l ${X(4)} ${Y(9)} m ${X(12)} ${Y(9)} l S\n`;
  }
  if (s.width !== undefined && !/^(Highlight|Underline|StrikeOut|Redact|Text)$/.test(s.type)) d.set('BS', dict({ W: s.width, S: N(s.dash ? 'D' : 'S'), D: s.dash ? [s.width * 3, s.width * 2] : undefined }));
  box = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
  const gs = dict({ ca: s.alpha, CA: s.alpha, BM: s.type === 'Highlight' ? N('Multiply') : undefined });
  const ap = doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: box, Resources: dict({ ExtGState: dict({ G0: gs, G1: s.type === 'Redact' ? dict({ ca: 0.22 }) : undefined }) }) }), latin1('/G0 gs\n' + ops)));
  d.set('Rect', box); d.set('AP', dict({ N: ap }));
  return d;
};
const pdfDate = () => { const d = new Date(); return `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`; };

export const addAnnot = (doc: Doc, page: Dict, pageRef: Ref, s: AnnotSpec, kit?: Kit): Ref => {
  const d = build(doc, s, kit);
  d.set('P', pageRef); d.set('M', textStr(pdfDate())); d.set('CreationDate', textStr(pdfDate()));
  d.set('NM', textStr(crypto.randomUUID?.() ?? String(Math.random())));
  if (s.text) d.set('Contents', textStr(s.text));
  if (s.author) d.set('T', textStr(s.author));
  const r = doc.add(d);
  page.set('Annots', [...doc.arr(page.get('Annots')), r]);
  return r;
};

const color = (doc: Doc, o: Obj | undefined): RGB | null => {
  const c = doc.nums(o);
  return c.length === 1 ? [c[0], c[0], c[0]] : c.length === 3 ? [c[0], c[1], c[2]] : c.length === 4 ? [(1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3])] : null;
};
const chunk = (a: number[], n: number) => Array.from({ length: Math.floor(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
/** Corners of marked text in the order used here: top left, top right, bottom left, bottom right, as seen along the text. Some programs begin at the bottom or go round. */
const corners = (q: number[]): number[] => {
  let [a, b, c, d] = chunk(q, 2);
  const x = b[0] - a[0], y = b[1] - a[1];
  if ((d[0] - c[0]) * x + (d[1] - c[1]) * y < 0) [c, d] = [d, c];
  return ((a[1] - c[1]) * x < (a[0] - c[0]) * y ? [c, d, a, b] : [a, b, c, d]).flat();
};
/** Clouds and lines that say how long they are, which would end up as plain ones when drawn here. */
const special = (doc: Doc, d: Dict) => doc.name(doc.dict(d.get('BE'))?.get('S')) === 'C' || doc.get(d.get('Cap')) === true || doc.num(d.get('LL')) !== 0;
export const listAnnots = (doc: Doc, page: Dict): AnnotInfo[] => doc.arr(page.get('Annots')).flatMap((r) => {
  const d = doc.dict(r), type = doc.name(d?.get('Subtype'));
  if (!d || !(r instanceof Ref) || /^(Popup|Widget|Link)$/.test(type) || doc.num(d.get('F')) & 2) return [];
  const rc = doc.nums(d.get('Rect')), bs = doc.dict(d.get('BS')), le = doc.arr(d.get('LE')).map((x) => (x instanceof Name ? x.name : 'None'));
  const box: Box = [Math.min(rc[0], rc[2]), Math.min(rc[1], rc[3]), Math.max(rc[0], rc[2]), Math.max(rc[1], rc[3])];
  const geo = type === 'Redact' && doc.nums(d.get('QuadPoints')).length < 8 ? [[box[0], box[3], box[2], box[3], box[0], box[1], box[2], box[1]]] : /^(Highlight|Underline|StrikeOut|Redact)$/.test(type) ? chunk(doc.nums(d.get('QuadPoints')), 8).map(corners) : type === 'Line' ? [doc.nums(d.get('L'))] : type === 'Ink' ? doc.arr(d.get('InkList')).map((x) => doc.nums(x)) : [box];
  const free = type === 'FreeText' ? readFree(doc, d, box) : undefined, own = free ? doc.dict(d.get('PEdT')) : null, rg = free ? /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+RG/.exec(strText(doc.get(d.get('DA')))) : null;
  return [{
    id: r.num, type, box: free ? boxMat([0, -free.h, free.w, 0], free.m) : box, text: strText(doc.get(d.get('Contents'))).replace(/\r\n?/g, '\n'), author: strText(doc.get(d.get('T'))), date: strText(doc.get(d.get('M'))),
    color: free ? color(doc, own?.get('K')) ?? (rg ? [+rg[1], +rg[2], +rg[3]] : free.ink) : color(doc, d.get('C')) ?? [0, 0, 0], fill: free ? color(doc, d.get('C')) : /^(Square|Circle|Redact)$/.test(type) ? color(doc, d.get('IC')) : null, free,
    width: bs?.has('W') ? doc.num(bs.get('W')) : 1, alpha: doc.num(d.get('CA'), 1), dash: doc.name(bs?.get('S')) === 'D', geo,
    heads: [(le[0] ?? 'None') !== 'None', (le[1] ?? 'None') !== 'None'], editable: EDITABLE.test(type) && geo.length > 0 && geo[0].length > 1 && !special(doc, d),
  }];
});

/**
 * Turn the picture of an annotation that we can't redraw. Readers stretch it to fit the
 * annotation's box, so a new box alone would only squash it.
 */
const still = (T: Mat) => T[0] === 1 && !T[1] && !T[2] && T[3] === 1;
const turnLook = (doc: Doc, o: Obj, box: Box, T: Mat, depth = 0): Obj => {
  const f = doc.get(o);
  // One picture per state, or several to choose from.
  if (isDict(f) && depth < 2) return new Map([...f].map(([k, v]) => [k, turnLook(doc, v, box, T, depth + 1)]));
  if (!(f instanceof Stream) || doc.nums(f.dict.get('BBox')).length !== 4) return o;
  const m = doc.nums(f.dict.get('Matrix')), M = m.length === 6 ? (m as unknown as Mat) : IDENT, b = boxMat(doc.nums(f.dict.get('BBox')) as Box, M);
  const sx = (box[2] - box[0]) / (b[2] - b[0] || 1), sy = (box[3] - box[1]) / (b[3] - b[1] || 1), d: Dict = new Map(f.dict);
  d.set('Matrix', [...mul(mul(M, [sx, 0, 0, sy, box[0] - b[0] * sx, box[1] - b[1] * sy]), T)]);
  return doc.add(new Stream(d, f.raw));
};
/** Whether a text box has a look that can't be drawn again here, with words in several styles. */
const mixed = (doc: Doc, d: Dict): boolean => {
  if (d.has('PEdT') || !doc.dict(d.get('AP'))?.has('N')) return false;
  const rc = doc.get(d.get('RC')), all = [...(rc instanceof Stream ? new TextDecoder().decode(doc.data(rc)) : strText(rc)).matchAll(/style\s*=\s*("[^"]*"|'[^']*')/gi)].map((m) => m[1].slice(1, -1).split(';').map((x) => x.replace(/\s+/g, '').toLowerCase()));
  return ['color', 'font', 'font-size', 'font-weight', 'font-style', 'font-family'].some((k) => new Set(all.flatMap((s) => s.filter((x) => x.startsWith(`${k}:`)))).size > 1);
};
/** The same picture, seen through. */
const faded = (doc: Doc, ap: Obj, alpha: number): Obj | null => {
  const f = doc.get(doc.dict(ap)?.get('N'));
  if (!(f instanceof Stream)) return null;
  const old = doc.dict(f.dict.get('Resources')), own = f.dict.has('PEdA') ? doc.dict(old?.get('XObject'))?.get('X') : undefined, src = own ? doc.get(own) : f;
  if (!(src instanceof Stream)) return null;
  const x: Dict = new Map(src.dict), d: Dict = new Map([['Type', new Name('XObject')], ['Subtype', new Name('Form')], ['BBox', f.dict.get('BBox')!], ['PEdA', true], ['Group', new Map([['S', new Name('Transparency')]])]] as [string, Obj][]);
  if (f.dict.has('Matrix')) d.set('Matrix', f.dict.get('Matrix')!);
  x.delete('Matrix');
  // Without a group of its own, the letters would show through each other.
  if (!x.has('Group')) x.set('Group', new Map([['S', new Name('Transparency')]]));
  d.set('Resources', new Map<string, Obj>([['XObject', new Map([['X', own ?? doc.add(new Stream(x, src.raw))]])], ['ExtGState', new Map([['G', new Map([['ca', alpha], ['CA', alpha]])]])]]));
  return new Map([['N', doc.add(new Stream(d, latin1('/G gs /X Do')))]]);
};
export type AnnotChange = { T?: Mat; style?: Partial<AnnotStyle>; text?: string; /** Of text boxes. */ free?: Partial<Free> };
export const updateAnnot = (doc: Doc, info: AnnotInfo, ch: AnnotChange, kit?: Kit) => {
  const r = new Ref(info.id), old = doc.dict(r)!, d: Dict = new Map(old);
  if (ch.text !== undefined) { d.set('Contents', textStr(ch.text)); d.delete('RC'); }
  const { alpha } = ch.style ?? {}, keep = !ch.free && ch.text === undefined && !(ch.style && Object.keys(ch.style).some((k) => k !== 'alpha')) && info.free && mixed(doc, d);
  if (keep && alpha !== undefined) { const ap = faded(doc, d.get('AP')!, alpha); if (ap) { d.set('AP', ap); d.set('CA', alpha); } }
  if (info.free && !keep && kit && (ch.style || ch.free || ch.text !== undefined || (ch.T && !still(ch.T)) || !doc.dict(d.get('AP'))?.has('N'))) {
    const free = { ...(ch.T ? moveFree(info.free, ch.T) : info.free), ...ch.free };
    if (!ch.T && ch.free?.h === undefined && snug(kit, info.free, info.text)) free.h = 0;
    const n = build(doc, { ...info, ...ch.style, type: 'FreeText', text: ch.text ?? info.text, free }, kit);
    n.delete('F');
    for (const k of FREE_KEYS) d.delete(k);
    for (const [k, v] of n) d.set(k, v);
  } else if (ch.T || ch.style) {
    const T = ch.T, drawn = doc.dict(d.get('AP'))?.has('N');
    // What only moves keeps its picture, which may come from a program that draws things differently.
    if (info.editable && !info.free && !(drawn && !ch.style && T && still(T))) {
      const box = info.type === 'Square' || info.type === 'Circle' || info.type === 'Text';
      let geo = info.geo;
      if (T) {
        // A note always stays upright and the same size, so only its center moves.
        const cx = (info.box[0] + info.box[2]) / 2, cy = (info.box[1] + info.box[3]) / 2, [x1, y1] = apply(T, cx, cy);
        geo = box ? [boxMat(info.box, info.type === 'Text' ? [1, 0, 0, 1, x1 - cx, y1 - cy] : T)] : info.geo.map((g) => chunk(g, 2).flatMap(([x, y]) => apply(T, x, y)));
      }
      const st = { ...info, ...ch.style };
      const n = build(doc, { ...st, type: info.type as AnnotSpec['type'], geo });
      if (ch.style?.fill === null) d.delete('IC');
      for (const [k, v] of n) d.set(k, v);
    } else if (T) {
      const rc = doc.nums(d.get('Rect')), box: Box = [Math.min(rc[0], rc[2]), Math.min(rc[1], rc[3]), Math.max(rc[0], rc[2]), Math.max(rc[1], rc[3])], own = doc.dict(d.get('PEdT'));
      d.set('Rect', boxMat(box, T));
      if (own && info.free) d.set('PEdT', new Map([...own, ['M', [...mul(info.free.m, T)]], ['R', boxMat(box, T)]]));
      if ((T[1] || T[2] || T[0] < 0 || T[3] < 0) && drawn) d.set('AP', turnLook(doc, d.get('AP')!, box, T));
      const move = (o?: Obj) => chunk(doc.nums(o), 2).flatMap(([x, y]) => apply(T, x, y));
      for (const k of ['QuadPoints', 'Vertices', 'CL', 'L']) if (d.has(k)) d.set(k, move(d.get(k)));
      if (d.has('InkList')) d.set('InkList', doc.arr(d.get('InkList')).map(move));
    }
  }
  d.set('M', textStr(pdfDate()));
  doc.put(r, d);
};
export const removeAnnots = (doc: Doc, page: Dict, ids: Set<number>, pages: Ref[]) => {
  const all = doc.arr(page.get('Annots')), gone = new Set<number>();
  for (const a of all) if (a instanceof Ref && ids.has(a.num)) { gone.add(a.num); const x = doc.dict(a)?.get('Popup'); if (x instanceof Ref) gone.add(x.num); }
  page.set('Annots', all.filter((a) => !(a instanceof Ref && gone.has(a.num))));
  // Replies and tags can still refer to them, which would keep them in the file. Another page may show the same one, though.
  for (const r of pages) for (const a of doc.arr(doc.dict(r)?.get('Annots'))) if (a instanceof Ref) gone.delete(a.num);
  for (const n of gone) doc.put(new Ref(n), null);
};
