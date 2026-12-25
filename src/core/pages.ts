import { dict, isDict, N, Name, PStr, Ref, strText, textStr, type Dict, type Doc, type Obj } from './cos';
import { importer, inherited } from './edit';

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

export const importPages = (src: Doc, refs: Ref[], dst: Doc): Ref[] => {
  const take = importer(src, dst);
  return refs.map((r) => {
    const d = src.dict(r)!, c: Dict = new Map();
    for (const k of [...d.keys(), ...INH]) {
      if (/^(Parent|StructParents|B|Tabs)$/.test(k)) continue;
      const v = k === 'Annots' ? src.arr(d.get(k)).filter((a) => src.name(src.dict(a)?.get('Subtype')) !== 'Widget' || src === dst) : inherited(src, d, k);
      if (v !== undefined) c.set(k, take(v));
    }
    c.set('Type', N('Page'));
    if (src === dst) {
      // Annotations belong to one page only, so a duplicate needs its own.
      const an = dst.arr(c.get('Annots')).map((a) => dst.dict(a)).filter((a): a is Dict => !!a && !/^(Popup|Widget)$/.test(dst.name(a.get('Subtype'))));
      if (an.length) c.set('Annots', an.map((a) => { const x: Dict = new Map(a); x.delete('Popup'); x.delete('P'); return dst.add(x); }));
      else c.delete('Annots');
    }
    return dst.add(c);
  });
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
