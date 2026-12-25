// Finds out how large the pictures of a document are shown, so that no more pixels are kept than needed.
import { parseContent } from './content';
import { Name, Ref, Stream, isDict, type Dict, type Doc, type Obj } from './cos';
import { inherited, pageBoxOf, pageData } from './edit';
import { IDENT, mul, type Box, type Mat } from './geom';

export type Smaller = { /** Pixels per inch to keep. */ ppi: number; /** Of JPEGs, up to 1. */ quality: number; /** Leave pictures made for print colors as they are. */ print: boolean };
/** Pictures by object number, with the largest size in points that each is shown at. */
export type Shown = Map<number, [number, number]>;

/** Pictures that are used in ways we don't measure: in patterns, masks and the looks of comments and fields. */
const others = (doc: Doc, o: Obj | undefined, out: Set<number>, seen: Set<number>, depth = 0) => {
  if (depth > 40) return;
  if (o instanceof Ref) { if (seen.has(o.num)) return; seen.add(o.num); }
  const v = doc.get(o), d = v instanceof Stream ? v.dict : isDict(v) ? v : null;
  if (v instanceof Stream && o instanceof Ref && doc.name(v.dict.get('Subtype')) === 'Image') { out.add(o.num); return; }
  if (Array.isArray(v)) for (const x of v) others(doc, x, out, seen, depth + 1);
  else if (d) for (const [k, x] of d) if (!/^(Parent|P|Page|Dest|A|AA|Popup|IRT|Font|StructParent)$/.test(k)) others(doc, x, out, seen, depth + 1);
};
/** One step per page. Fills `shown`, and `keep` with what must stay as it is. */
export function* measure(doc: Doc, pages: Ref[], shown: Shown, keep: Set<number>): Generator<void> {
  const forms = new Map<number, { num: number; m: Mat }[]>(), seen = new Set<number>();
  const inside = (data: Uint8Array, res: Dict | null, box: Box, depth: number): { num: number; m: Mat }[] => {
    const xo = doc.dict(res?.get('XObject')), out: { num: number; m: Mat }[] = [];
    for (const k of ['Pattern', 'ExtGState']) others(doc, res?.get(k), keep, seen);
    for (const o of parseContent(doc, data, res, box).objs) {
      const r = o.name === undefined ? undefined : xo?.get(o.name);
      if (!(r instanceof Ref)) continue;
      if (o.type === 'image') out.push({ num: r.num, m: o.st.ctm });
      else if (o.type === 'form' && depth < 12) {
        const f = doc.get(r);
        if (!(f instanceof Stream)) continue;
        let its = forms.get(r.num);
        if (!its) {
          forms.set(r.num, []); // in case it holds itself
          const bb = doc.nums(f.dict.get('BBox'));
          its = inside(doc.data(f), doc.dict(f.dict.get('Resources')) ?? res, (bb.length === 4 ? bb : box) as Box, depth + 1);
          forms.set(r.num, its);
        }
        const fm = doc.nums(f.dict.get('Matrix')), M = mul(fm.length === 6 ? (fm as unknown as Mat) : IDENT, o.st.ctm);
        for (const x of its) { out.push({ num: x.num, m: mul(x.m, M) }); if (out.length > 50000) return out; }
      }
    }
    return out;
  };
  for (const p of pages) {
    const d = doc.dict(p)!, unit = doc.num(d.get('UserUnit'), 1) || 1;
    others(doc, d.get('Annots'), keep, seen);
    for (const { num, m } of inside(pageData(doc, d), doc.dict(inherited(doc, d, 'Resources')), pageBoxOf(doc, d), 0)) {
      const was = shown.get(num) ?? [0, 0];
      shown.set(num, [Math.max(was[0], Math.hypot(m[0], m[1]) * unit), Math.max(was[1], Math.hypot(m[2], m[3]) * unit)]);
    }
    yield;
  }
}
const inks = (doc: Doc, o: Obj | undefined): number => {
  const v = doc.get(o), a = Array.isArray(v) ? v : null, n = v instanceof Name ? v.name : a ? doc.name(a[0]) : '';
  if (/^(DeviceCMYK|CMYK|Separation|DeviceN)$/.test(n)) return 4;
  if (n === 'ICCBased') { const s = doc.get(a![1]); return s instanceof Stream ? doc.num(s.dict.get('N'), 3) : 3; }
  if (n === 'Indexed' || n === 'I') return inks(doc, a![1]);
  return 3;
};
/** Black and white only, which is compact as it is and would get soft edges. */
export const bilevel = (doc: Doc, d: Dict) => doc.get(d.get('ImageMask')) === true || doc.num(d.get('BitsPerComponent'), 8) === 1 || /CCITT|JBIG2/.test([doc.get(d.get('Filter'))].flat().map((x) => doc.name(x)).join());
/** The size in pixels that a picture is best stored at, or null to leave it alone. */
export const better = (doc: Doc, f: Stream, [pw, ph]: [number, number], o: Smaller): { w: number; h: number; less: boolean; lossy: boolean } | null => {
  const d = f.dict, W = doc.num(d.get('Width')), H = doc.num(d.get('Height')), mask = doc.get(d.get('SMask')), from = [doc.get(d.get('Filter'))].flat().map((x) => doc.name(x)).join();
  if (!(W * H >= 4096) || f.raw.length < 4000 || pw < 1 || ph < 1) return null;
  if (bilevel(doc, d)) return null;
  // Colors that stand for “see-through” don't survive, nor do edges already mixed with a background.
  if (Array.isArray(doc.get(d.get('Mask'))) || doc.num(d.get('SMaskInData')) || (mask instanceof Stream && mask.dict.has('Matte'))) return null;
  if (o.print && inks(doc, d.get('ColorSpace')) === 4) return null;
  const k = Math.max((o.ppi * pw) / 72 / W, (o.ppi * ph) / 72 / H), less = k < 0.75, lossy = /DCT|JPX/.test(from);
  // A JPEG that is small for its size would only get worse.
  if (!less && lossy && f.raw.length / (W * H) < 0.05 + 0.25 * o.quality ** 2) return null;
  return { w: less ? Math.max(1, Math.round(W * k)) : W, h: less ? Math.max(1, Math.round(H * k)) : H, less, lossy };
};
