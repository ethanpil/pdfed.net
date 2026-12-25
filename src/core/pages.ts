import { concat, dict, isDict, latin1, N, Name, num, PStr, Ref, Stream, strText, textStr, type Dict, type Doc, type Obj } from './cos';
import { parseContent } from './content';
import { cleaned, importer, inherited, pageBoxOf, pageData } from './edit';
import { boxMat, type Box, type Mat } from './geom';

const INH = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

export const pageRefs = (doc: Doc): Ref[] => {
  const out: Ref[] = [], seen = new Set<number>();
  const walk = (r: Obj, depth: number) => {
    const d = doc.dict(r);
    if (!d || !(r instanceof Ref) || depth > 60) return;
    const kids = doc.get(d.get('Kids'));
    if (Array.isArray(kids)) {
      if (seen.has(r.num)) return;
      seen.add(r.num);
      for (const k of kids) walk(k, depth + 1);
    } else out.push(r);
  };
  walk(doc.dict(doc.root)!.get('Pages') ?? null, 0);
  return out;
};

/** Replace the page tree with a flat list. */
export const setPages = (doc: Doc, refs: Ref[]) => {
  const cat = doc.dict(doc.root)!, old = cat.get('Pages') as Ref;
  const root = new Ref(old.num);
  for (const r of refs) {
    const d = doc.dict(r)!, par = d.get('Parent');
    if (par instanceof Ref && par.num === root.num && !INH.some((k) => !d.has(k) && inherited(doc, d, k) !== undefined)) continue;
    const c: Dict = new Map(d);
    for (const k of INH) { const v = inherited(doc, d, k); if (v !== undefined) c.set(k, v); }
    c.set('Parent', root);
    doc.put(r, c);
  }
  doc.put(root, dict({ Type: N('Pages'), Kids: refs, Count: refs.length }));
};

export const rotationOf = (doc: Doc, p: Dict) => ((doc.num(inherited(doc, p, 'Rotate')) % 360) + 360) % 360;

/** Appearances of a page's form fields, with the matrix that puts each one in place. */
const fieldLooks = (doc: Doc, page: Dict): { ap: Ref; m: Mat; oc: Obj }[] => doc.arr(page.get('Annots')).flatMap((a) => {
  const d = doc.dict(a);
  // 2 = hidden, 32 = shown only in print
  if (!d || doc.name(d.get('Subtype')) !== 'Widget' || doc.num(d.get('F')) & 34) return [];
  let ap: Obj | undefined = doc.dict(d.get('AP'))?.get('N');
  const states = doc.get(ap);
  if (isDict(states)) ap = states.get(doc.name(d.get('AS')) || 'Off');
  const f = doc.get(ap), rc = doc.nums(d.get('Rect'));
  if (!(ap instanceof Ref) || !(f instanceof Stream) || rc.length !== 4) return [];
  const bb = doc.nums(f.dict.get('BBox')), mt = doc.nums(f.dict.get('Matrix'));
  if (bb.length !== 4) return [];
  const b = boxMat(bb as Box, (mt.length === 6 ? mt : [1, 0, 0, 1, 0, 0]) as unknown as Mat), x = Math.min(rc[0], rc[2]), y = Math.min(rc[1], rc[3]);
  const sx = Math.abs(rc[2] - rc[0]) / (b[2] - b[0]), sy = Math.abs(rc[3] - rc[1]) / (b[3] - b[1]);
  return Number.isFinite(sx) && Number.isFinite(sy) ? [{ ap, oc: d.get('OC') ?? null, m: [sx, 0, 0, sy, x - b[0] * sx, y - b[1] * sy] as Mat }] : [];
});

export const importPages = (src: Doc, refs: Ref[], dst: Doc): Ref[] => {
  const take = importer(src, dst);
  const out = refs.map((r) => {
    const d = src.dict(r)!, c: Dict = new Map();
    for (const k of [...d.keys(), ...INH]) {
      if (/^(Parent|StructParents|B|Tabs)$/.test(k)) continue;
      const v = k === 'Annots' ? src.arr(d.get(k)).filter((a) => src.name(src.dict(a)?.get('Subtype')) !== 'Widget') : inherited(src, d, k);
      if (v !== undefined) c.set(k, take(v));
    }
    c.set('Type', N('Page'));
    if (src === dst) {
      // Annotations belong to one page only, so a duplicate needs its own.
      const an = dst.arr(c.get('Annots')).map((a) => dst.dict(a)).filter((a): a is Dict => !!a && !/^Popup$/.test(dst.name(a.get('Subtype'))));
      if (an.length) c.set('Annots', an.map((a) => { const x: Dict = new Map(a); x.delete('Popup'); x.delete('P'); return dst.add(x); }));
      else c.delete('Annots');
    }
    // A copied form field would clash with the original, so keep how it looks as page content.
    const looks = fieldLooks(src, d);
    if (looks.length) {
      const res: Dict = new Map(dst.dict(c.get('Resources')) ?? []), xo: Dict = new Map(dst.dict(res.get('XObject')) ?? []), sr = src.dict(inherited(src, d, 'Resources')), box = pageBoxOf(src, d);
      // Unbalanced q/Q in the page would otherwise shift or scale the fields drawn after it.
      const data = pageData(src, d);
      let body: Uint8Array;
      try { body = cleaned(src, parseContent(src, data, sr, box), sr, box).data; } catch { body = concat([latin1('q\n'), data, latin1('\nQ\n')]); }
      const pr: Dict = new Map(dst.dict(res.get('Properties')) ?? []);
      let ops = '\n', i = 1, j = 1;
      for (const { ap, m, oc } of looks) {
        while (xo.has('PEw' + i)) i++;
        xo.set('PEw' + i, take(ap));
        const draw = `q\n${m.map(num).join(' ')} cm\n/PEw${i} Do\nQ\n`;
        if (!(oc instanceof Ref)) { ops += draw; continue; }
        // A field on a layer stays on it, so hidden ones don't show up.
        while (pr.has('PEo' + j)) j++;
        pr.set('PEo' + j, take(oc));
        ops += `/OC /PEo${j} BDC\n${draw}EMC\n`;
      }
      res.set('XObject', xo); if (pr.size) res.set('Properties', pr);
      c.set('Resources', res);
      c.set('Contents', dst.add(new Stream(new Map(), concat([body, latin1(ops)]))));
    }
    return dst.add(c);
  });
  if (src !== dst) {
    // Layers count only once the catalog lists them; otherwise hidden ones would show.
    const end = dst.size, used = layers(src).map((l) => ({ r: take(new Ref(l.id)) as Ref, on: l.on })).filter((l) => l.r.num < end);
    if (used.length) {
      setLayers(dst, (all, on) => { for (const l of used) { all.push(l.r); on.set(l.r.num, l.on); } });
      const d = dst.dict(dst.dict(dst.dict(dst.root)!.get('OCProperties'))!.get('D'))!, ord = dst.arr(d.get('Order')), has = new Set(ord.map((x) => (x instanceof Ref ? x.num : -1)));
      d.set('Order', [...ord, ...used.map((l) => l.r).filter((r) => !has.has(r.num))]);
    }
  }
  return out;
};

export const newPage = (doc: Doc, w: number, h: number) => doc.add(dict({ Type: N('Page'), MediaBox: [0, 0, w, h], Resources: new Map() }));

export type LayerInfo = { id: number; name: string; on: boolean };
export const layers = (doc: Doc): LayerInfo[] => {
  const oc = doc.dict(doc.dict(doc.root)!.get('OCProperties'));
  if (!oc) return [];
  const d = doc.dict(oc.get('D')), nums = (k: string) => new Set(doc.arr(d?.get(k)).map((r) => (r instanceof Ref ? r.num : -1)));
  const on = nums('ON'), off = nums('OFF'), base = doc.name(d?.get('BaseState')) !== 'OFF';
  return doc.arr(oc.get('OCGs')).filter((r): r is Ref => r instanceof Ref).map((r) => ({
    id: r.num, name: layerName(doc, r), on: base ? !off.has(r.num) : on.has(r.num),
  }));
};
const layerName = (doc: Doc, r: Ref) => { const n = doc.dict(r)?.get('Name'); const v = doc.get(n); return v instanceof PStr || v instanceof Name ? strText(v) : 'Layer'; };
export const setLayers = (doc: Doc, f: (ocgs: Ref[], on: Map<number, boolean>) => void) => {
  const cat: Dict = new Map(doc.dict(doc.root)!), oc: Dict = new Map(doc.dict(cat.get('OCProperties')) ?? []), d: Dict = new Map(doc.dict(oc.get('D')) ?? []);
  const cur = layers(doc), refs = doc.arr(oc.get('OCGs')).filter((r): r is Ref => r instanceof Ref), on = new Map(cur.map((l) => [l.id, l.on]));
  f(refs, on);
  d.set('BaseState', N('ON'));
  d.delete('ON');
  d.set('OFF', refs.filter((r) => on.get(r.num) === false));
  if (!isDict(doc.get(oc.get('D'))) || !d.has('Order')) d.set('Order', refs);
  oc.set('OCGs', refs); oc.set('D', d); cat.set('OCProperties', oc);
  doc.put(doc.root, cat);
};
export const addLayer = (doc: Doc, name: string): Ref => {
  const r = doc.add(dict({ Type: N('OCG'), Name: textStr(name) }));
  setLayers(doc, (refs) => { refs.push(r); });
  const cat = doc.dict(doc.root)!, d = doc.dict(doc.dict(cat.get('OCProperties'))!.get('D'))!, ord = doc.arr(d.get('Order'));
  if (!ord.some((x) => x instanceof Ref && x.num === r.num)) d.set('Order', [...ord, r]);
  return r;
};
