import { concat, dict, EOF, isDict, latin1, Lexer, N, Name, num, Op, PStr, Ref, ser, Stream, strText, textStr, toLatin1, type Dict, type Doc, type Obj } from './cos';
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

/** What a name tree or a number tree lists. */
const listOf = (doc: Doc, tree: Obj | undefined, key: 'Names' | 'Nums') => {
  const out = new Map<string | number, Obj>();
  const walk = (o: Obj | undefined, depth: number) => {
    const d = doc.dict(o), l = doc.arr(d?.get(key));
    for (let i = 0; i + 1 < l.length; i += 2) { const k = doc.get(l[i]); out.set(k instanceof PStr ? toLatin1(k.b) : (k as number), l[i + 1]); }
    if (depth < 20) for (const k of doc.arr(d?.get('Kids'))) walk(k, depth + 1);
  };
  walk(tree, 0);
  return out;
};
/** Such a tree without some of its entries. The parts of it that are objects of their own are replaced in place. */
const without = (doc: Doc, node: Obj | undefined, key: 'Names' | 'Nums', drop: (k: Obj, v: Obj) => boolean, depth = 0): Obj | undefined => {
  const d = doc.dict(node);
  if (!d || depth > 20) return node;
  const l = doc.arr(d.get(key)), rest = l.flatMap((k, i) => (i % 2 || i + 1 === l.length || drop(k, l[i + 1]) ? [] : [k, l[i + 1]]));
  const kids = doc.arr(d.get('Kids')), now = kids.map((k) => without(doc, k, key, drop, depth + 1)!);
  if (rest.length === l.length && now.every((k, i) => k === kids[i])) return node;
  const c: Dict = new Map(d);
  if (l.length) c.set(key, rest);
  if (kids.length) c.set('Kids', now);
  if (!(node instanceof Ref)) return c;
  doc.put(node, c);
  return node;
};
const tagTree = (doc: Doc) => doc.dict(doc.dict(doc.root)?.get('StructTreeRoot'));
/** The tags and pieces of content that a tag holds. */
const held = (doc: Doc, d: Dict): Obj[] => { const k = d.get('K') ?? null, v = doc.get(k); return Array.isArray(v) ? v : k === null ? [] : [k]; };

/**
 * Takes away what a page's tags say about content that was changed or removed, as that would be out of
 * date or give it away. A tag further out only loses its description if there's nothing else `left` in it.
 */
export const dropWording = (doc: Doc, page: Ref, ids: Set<number>, left: Set<number>) => {
  const tree = tagTree(doc), key = doc.num(doc.dict(page)?.get('StructParents'), -1);
  if (!tree || !ids.size || key < 0) return;
  const tags = doc.arr(listOf(doc, tree.get('ParentTree'), 'Nums').get(key));
  unword(doc, [...ids].map((id) => tags[id]), page, ids, left);
};
/** The same for comments, links and pictures, which are part of the tags as a whole. */
export const dropObjects = (doc: Doc, objs: (Obj | undefined)[]) => {
  const tree = tagTree(doc), keys = objs.map((o) => doc.num(doc.dict(o)?.get('StructParent'), -1)).filter((k) => k >= 0);
  if (!tree || !keys.length) return;
  const all = listOf(doc, tree.get('ParentTree'), 'Nums');
  unword(doc, keys.map((k) => all.get(k)), new Ref(0), new Set(), new Set());
};
const unword = (doc: Doc, tags: (Obj | undefined)[], page: Ref, ids: Set<number>, left: Set<number>) => {
  const over = (d: Dict, depth = 0): boolean => depth < 100 && held(doc, d).every((x) => {
    const v = doc.get(x), o = isDict(v) ? v : null, on = o?.get('Pg') ?? d.get('Pg'), n = typeof v === 'number' ? v : doc.num(o?.get('MCID'), -1);
    if (o?.has('S')) return over(o, depth + 1);
    if (o?.has('Obj')) return !isDict(doc.get(o.get('Obj'))); // a comment, or else a picture that also has a number
    return v === null || (n >= 0 && (!o?.has('Stm') || (o.get('Stm') as Ref).num === page.num) && !(on instanceof Ref && on.num !== page.num) && (ids.has(n) || !left.has(n)));
  });
  for (const tag of tags) {
    let alone = true;
    for (let r = tag, i = 0; r instanceof Ref && i < 50; i++) {
      const d = doc.dict(r);
      if (!d?.has('S')) break;
      if (i && alone) alone = over(d);
      const c: Dict = new Map([...d].filter(([k]) => k !== 'ActualText' && !(alone && /^(Alt|E|T)$/.test(k))));
      if (c.size < d.size) doc.put(r, c);
      r = d.get('P');
    }
  }
};

/** Takes what was on removed pages out of the tags, with the descriptions and wording they hold. */
const dropTags = (doc: Doc, gone: Ref[], kept: Ref[]) => {
  const top = doc.dict(doc.root)!.get('StructTreeRoot'), tree = tagTree(doc);
  if (!tree || !(top instanceof Ref)) return;
  const lost = new Set(gone.map((r) => r.num)), tags = listOf(doc, tree.get('ParentTree'), 'Nums'), todo = new Set<number>(), dead = new Set<number>();
  const add = (r: Obj | undefined) => { if (r instanceof Ref) todo.add(r.num); }, no = (o: Obj | undefined, key = 'StructParents') => doc.num(doc.dict(o)?.get(key), -1);
  for (const r of gone) {
    doc.arr(tags.get(no(r))).forEach(add);
    for (const a of doc.arr(doc.dict(r)!.get('Annots'))) add(tags.get(no(a, 'StructParent')));
  }
  const left = (x: Obj, page: Obj | undefined) => {
    const v = doc.get(x), d = isDict(v) ? v : null, on = d?.get('Pg') ?? page;
    return v !== null && (!!d?.has('S') || !(on instanceof Ref && lost.has(on.num)));
  };
  /** Whether there is any content in something, and not just empty tags. */
  const full = (x: Obj, depth = 0): boolean => { const v = doc.get(x); return v !== null && (!isDict(v) || !v.has('S') || (depth < 100 && held(doc, v).some((y) => full(y, depth + 1)))); };
  // Inner tags come first. One with nothing left goes as well, and then it's the turn of the one it was in.
  for (const n of todo) {
    todo.delete(n);
    const r = new Ref(n), d = doc.dict(r);
    if (!d) continue;
    const all = held(doc, d), rest = all.filter((x) => left(x, d.get('Pg')));
    if (rest.length === all.length) continue;
    if (d.has('S') && !rest.some((x) => full(x))) { doc.put(r, null); dead.add(n); add(d.get('P')); } else { const c: Dict = new Map(d); c.set('K', rest); doc.put(r, c); }
  }
  // Some files use a number twice, so one stays for as long as a page that is left has it.
  const now = doc.dict(top)!, keys = new Set(gone.map((r) => no(r))), out = (v: Obj) => v instanceof Ref && dead.has(v.num);
  for (const r of kept) keys.delete(no(r));
  const nums = without(doc, now.get('ParentTree'), 'Nums', (k, v) => keys.has(doc.num(k, -1)) || out(v)), ids = without(doc, now.get('IDTree'), 'Names', (_, v) => out(v));
  if (nums === now.get('ParentTree') && ids === now.get('IDTree')) return;
  const c: Dict = new Map(now);
  if (nums) c.set('ParentTree', nums);
  if (ids) c.set('IDTree', ids);
  doc.put(top, c);
};

/** Takes out bookmarks that lead to removed pages, unless others below them are left. */
const dropBookmarks = (doc: Doc, gone: Ref[]) => {
  const cat = doc.dict(doc.root)!, top = cat.get('Outlines'), lost = new Set(gone.map((r) => r.num)), seen = new Set<number>();
  if (!(top instanceof Ref) || !doc.dict(top)) return;
  let named: ReturnType<typeof listOf> | null = null, removed = 0;
  const dead = (d: Dict) => {
    const a = doc.dict(d.get('A'));
    let v = doc.get(d.get('Dest') ?? (doc.name(a?.get('S')) === 'GoTo' ? a!.get('D') : undefined));
    if (v instanceof PStr) v = doc.get((named ??= listOf(doc, doc.dict(cat.get('Names'))?.get('Dests'), 'Names')).get(toLatin1(v.b)));
    else if (v instanceof Name) v = doc.get(doc.dict(cat.get('Dests'))?.get(v.name));
    const p = doc.arr(isDict(v) ? v.get('D') : v)[0];
    return p instanceof Ref && lost.has(p.num);
  };
  const set = (r: Ref, o: Record<string, Obj | undefined>) => {
    const d = doc.dict(r)!, c: Dict = new Map(d);
    for (const [k, v] of Object.entries(o)) if (v === undefined) c.delete(k); else c.set(k, v);
    if (ser(c) !== ser(d)) doc.put(r, c);
  };
  /** Goes through the bookmarks below one and returns how many of them show when it is open. */
  const level = (r: Ref, depth: number): number => {
    const all: Ref[] = [], before = removed;
    for (let x = doc.dict(r)!.get('First'); x instanceof Ref && depth < 100 && !seen.has(x.num) && doc.dict(x); x = doc.dict(x)!.get('Next')) { seen.add(x.num); all.push(x); }
    let n = 0;
    const rest = all.filter((x) => {
      const below = level(x, depth + 1), d = doc.dict(x)!;
      if (!below && dead(d)) { doc.put(x, null); removed++; return false; }
      n += 1 + (doc.num(d.get('Count')) > 0 ? below : 0);
      return true;
    });
    if (removed > before) {
      rest.forEach((x, i) => set(x, { Prev: rest[i - 1], Next: rest[i + 1] }));
      set(r, { First: rest[0], Last: rest[rest.length - 1], Count: n ? (doc.num(doc.dict(r)!.get('Count')) < 0 ? -n : n) : undefined });
    }
    return n;
  };
  level(top, 0);
};

/** Take everything attached to removed pages out of the file, including form fields shown nowhere else and what was filled in there. */
const dropAnnots = (doc: Doc, gone: Ref[], kept: Ref[]) => {
  const on = (rs: Ref[]) => new Set(rs.flatMap((r) => doc.arr(doc.dict(r)?.get('Annots'))).flatMap((a) => (a instanceof Ref ? [a.num] : [])));
  const lost = on(gone), cat = doc.dict(doc.root)!, form = doc.dict(cat.get('AcroForm'));
  for (const n of on(kept)) lost.delete(n);
  if (form && [...lost].some((n) => doc.name(doc.dict(new Ref(n))?.get('Subtype')) === 'Widget')) {
    /** Whether anything of a field is left. */
    const left = (r: Obj, depth = 0): boolean => {
      if (!(r instanceof Ref)) return true;
      if (lost.has(r.num)) return false;
      const d = doc.dict(r), kids = doc.arr(d?.get('Kids'));
      if (!d || !kids.length || depth > 30) return true;
      const rest = kids.filter((k) => left(k, depth + 1));
      if (!rest.length) lost.add(r.num);
      else if (rest.length < kids.length) { const c: Dict = new Map(d); c.set('Kids', rest); doc.put(r, c); }
      return rest.length > 0;
    };
    const f: Dict = new Map(form), at = cat.get('AcroForm');
    f.set('Fields', doc.arr(form.get('Fields')).filter((r) => left(r)));
    if (f.has('CO')) f.set('CO', doc.arr(f.get('CO')).filter((r) => !(r instanceof Ref && lost.has(r.num))));
    f.delete('XFA'); // a second copy of the whole form
    if (at instanceof Ref) doc.put(at, f); else { const c: Dict = new Map(cat); c.set('AcroForm', f); doc.put(doc.root, c); }
  }
  // Tags and actions elsewhere can still refer to them.
  for (const n of lost) doc.put(new Ref(n), null);
};

/** Page labels such as i, ii, 1, 2 are listed by position. Each range stays with its pages and numbers them in order. */
const moveLabels = (doc: Doc, was: Ref[], refs: Ref[]) => {
  const cat = doc.dict(doc.root)!, ranges = [...listOf(doc, cat.get('PageLabels'), 'Nums')].flatMap(([at, v]) => { const d = doc.dict(v); return d ? [{ at: +at, d, n: 0 }] : []; }).sort((a, b) => a.at - b.at);
  if (!ranges.length) return;
  let k = 0, last: (typeof ranges)[0] | undefined;
  const of = new Map(was.map((r, i) => { while (k + 1 < ranges.length && ranges[k + 1].at <= i) k++; return [r.num, ranges[k]]; })), nums: Obj[] = [];
  refs.forEach((r, i) => {
    const x = of.get(r.num) ?? last ?? ranges[0];
    if (x !== last) { const c: Dict = new Map(x.d); if (x.n) c.set('St', doc.num(c.get('St'), 1) + x.n); nums.push(i, c); }
    x.n++;
    last = x;
  });
  const c: Dict = new Map(cat);
  c.set('PageLabels', dict({ Nums: nums }));
  doc.put(doc.root, c);
};

/** Replace the page tree with a flat list. */
export const setPages = (doc: Doc, refs: Ref[]) => {
  const was = pageRefs(doc), keep = new Set(refs.map((r) => r.num)), gone = was.filter((r) => !keep.has(r.num));
  if (gone.length) { dropTags(doc, gone, refs); dropBookmarks(doc, gone); dropAnnots(doc, gone, refs); }
  moveLabels(doc, was, refs);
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

/** Names by the kind of resource they stand for. */
export type Names = Map<string, Set<string>>;
const put = (m: Names, k: string, n: string) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); const { size } = s; return s.add(n).size > size; };
const USES: Record<string, string> = { Do: 'XObject', gs: 'ExtGState', sc: 'Pattern', scn: 'Pattern', SC: 'Pattern', SCN: 'Pattern', sh: 'Shading', BDC: 'Properties', DP: 'Properties', Tf: 'Font' };
const TRIM = ['XObject', 'Pattern', 'Shading', 'ExtGState', 'Properties', 'Font'];
/** The resources that a content stream uses. Ones that turn up inside strings or image data do no harm. */
export const namesIn = (d: Uint8Array): Names => {
  const out: Names = new Map(), lx = new Lexer(d);
  for (let i = d.indexOf(47), to = 0; i >= 0; i = d.indexOf(47, to)) {
    lx.p = i;
    const { name } = lx.next() as Name;
    to = lx.p;
    for (let j = 0; j < 4; j++) {
      const t = lx.next();
      if (t === EOF) break;
      if (t instanceof Op) { const k = USES[t.op]; if (k) put(out, k, name); break; }
      if (isDict(t)) to = lx.p; // the keys in it aren't names of anything
    }
  }
  return out;
};
/**
 * Cuts lists of resources down to what the content they belong to draws. Deleting or replacing something
 * leaves its image or group listed, and many files share one list between all pages and groups, so otherwise
 * the removed content would still be saved.
 */
export const trimmer = (doc: Doc) => {
  const out = new Map<number, Obj>(), needs = new Map<Obj, Names>(), scans = new Map<Obj, Names>(), none: Names = new Map();
  const scan = (f: Stream) => { let n = scans.get(f); if (!n) scans.set(f, (n = namesIn(doc.data(f)))); return n; };
  /** Runs `f` once for each object. One that contains itself needs nothing more the second time. */
  const once = (key: Obj, f: () => Names) => { let n = needs.get(key); if (!n) { needs.set(key, none); needs.set(key, (n = f())); } return n; };
  /** What a group, tile, glyph or mask takes from the resources of whatever draws it, which is any name that isn't in its own. */
  const stream = (o: Obj | undefined): Names => {
    const f = doc.get(o);
    if (!(f instanceof Stream)) return none;
    return once(f, () => {
      const own = doc.dict(f.dict.get('Resources'));
      if (!own) return scan(f);
      const r = close(own, scan(f));
      if (r.less && o instanceof Ref) { const d: Dict = new Map(f.dict); d.set('Resources', r.res); out.set(o.num, new Stream(d, f.raw)); }
      return r.rest;
    });
  };
  const font = (o: Obj): Names => {
    const d = doc.dict(o);
    if (!d || doc.name(d.get('Subtype')) !== 'Type3') return none;
    return once(d, () => {
      const all: Names = new Map(), own = doc.dict(d.get('Resources'));
      for (const g of doc.dict(d.get('CharProcs'))?.values() ?? []) for (const [k, ns] of stream(g)) for (const n of ns) put(all, k, n);
      if (!own) return all;
      const r = close(own, all);
      if (r.less && o instanceof Ref) { const c: Dict = new Map(d); c.set('Resources', r.res); out.set(o.num, c); }
      return r.rest;
    });
  };
  const soft = (o: Obj | undefined): Names => stream(doc.dict(doc.dict(o)?.get('SMask'))?.get('G'));
  const within = (k: string, o: Obj): Names => {
    if (k === 'Font') return font(o);
    if (k === 'ExtGState') return soft(o);
    if (k === 'Pattern') return doc.get(o) instanceof Stream ? stream(o) : soft(doc.dict(o)?.get('ExtGState'));
    return k === 'XObject' && doc.name(doc.dict(o)?.get('Subtype')) === 'Form' ? stream(o) : none;
  };
  /** The part of `res` that `used` needs, and the names that aren't in it. */
  const close = (res: Dict, used: Names): { res: Dict; less: boolean; rest: Names } => {
    const keep: Names = new Map(), rest: Names = new Map(), nr: Dict = new Map(res), todo = [...used];
    for (let x = todo.pop(); x; x = todo.pop()) {
      const [k, ns] = x, all = doc.dict(res.get(k));
      for (const n of ns) { const v = all?.get(n); if (v === undefined) put(rest, k, n); else if (put(keep, k, n)) todo.push(...within(k, v)); }
    }
    let less = false;
    for (const k of TRIM) {
      const all = doc.dict(res.get(k)), some = keep.get(k);
      if (all && all.size > (some?.size ?? 0)) { nr.set(k, new Map([...all].filter(([n]) => some?.has(n)))); less = true; }
    }
    return { res: nr, less, rest };
  };
  /** What to write in place of an object, if there's anything in its list that it doesn't need. */
  const at = (n: number): Obj | undefined => {
    if (out.has(n)) return out.get(n);
    const r = new Ref(n), o = doc.get(r);
    try { if (o instanceof Stream ? o.dict.has('Resources') : isDict(o) && o.has('CharProcs')) { if (o instanceof Stream) stream(r); else font(r); } } catch { /* one that can't be read is saved as it is */ }
    return out.get(n);
  };
  return { out, stream, close, at };
};
/** Pages to save in place of the originals, with resources that list only what each page draws, and the same for all that they draw. */
export const trimPages = (doc: Doc, refs: Ref[]) => {
  const t = trimmer(doc), { out } = t, drawn: Names = new Map();
  let own = true;
  for (const r of refs) {
    const page = doc.dict(r)!, res = doc.dict(inherited(doc, page, 'Resources'));
    if (!res) { own = false; continue; }
    let nr = res, less = false;
    try {
      const used: Names = new Map([...namesIn(pageData(doc, page))].map(([k, v]) => [k, new Set(v)]));
      for (const a of doc.arr(page.get('Annots'))) for (const x of doc.dict(doc.dict(a)?.get('AP'))?.values() ?? []) {
        const looks = doc.get(x);
        for (const s of isDict(looks) ? looks.values() : [x]) for (const [k, ns] of t.stream(s)) for (const n of ns) { put(used, k, n); put(drawn, k, n); }
      }
      ({ res: nr, less } = t.close(res, used));
    } catch { /* a page that can't be read is saved as it is */ }
    if (!less && page.has('Resources')) continue;
    const c: Dict = new Map(page);
    c.set('Resources', nr);
    out.set(r.num, c);
  }
  // Every page has a list of its own now, so the ones they used to inherit can go.
  if (own) for (const r of refs) for (let p = doc.dict(r)!.get('Parent'), i = 0; p instanceof Ref && i < 40; i++) {
    const d = doc.dict(p);
    if (d?.has('Resources') && !out.has(p.num)) { const c: Dict = new Map(d); c.delete('Resources'); out.set(p.num, c); }
    p = d?.get('Parent');
  }
  // A form's own list can be the one that its pages use. Its fonts are for answers that are still to come.
  const root = doc.dict(doc.root)!, at = root.get('AcroForm'), af = doc.dict(at), dr = af?.get('DR'), all = doc.dict(dr);
  if (af && all && TRIM.some((k) => k !== 'Font' && doc.dict(all.get(k))?.size)) {
    for (const n of doc.dict(all.get('Font'))?.keys() ?? []) put(drawn, 'Font', n);
    const c = t.close(all, drawn), form: Dict = new Map(af), top: Dict = new Map(root);
    if (c.less) {
      form.set('DR', c.res); top.set('AcroForm', form);
      if (dr instanceof Ref) out.set(dr.num, c.res); else if (at instanceof Ref) out.set(at.num, form); else if (doc.root instanceof Ref) out.set(doc.root.num, top);
    }
  }
  return t;
};

/** In whole quarter turns, as PDFium has it for files that ask for anything else. */
export const rotationOf = (doc: Doc, p: Dict) => (((Math.trunc(doc.num(inherited(doc, p, 'Rotate')) / 90) % 4) + 4) % 4) * 90;

/** Appearances of a page's form fields, with the matrix that puts each one in place. */
export const fieldLooks = (doc: Doc, page: Dict): { ap: Ref; m: Mat; oc: Obj }[] => doc.arr(page.get('Annots')).flatMap((a) => {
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
      d.set('Order', [...ord, ...used.map((l) => l.r).filter((r) => !has.has(r.num) && !isHider(dst, r))]);
    }
  }
  return out;
};

export const newPage = (doc: Doc, w: number, h: number) => doc.add(dict({ Type: N('Page'), MediaBox: [0, 0, w, h], Resources: new Map() }));

/** Objects hidden one by one sit on a layer of ours that is switched off. This entry marks it, and it isn't listed among the others. */
const HIDER = 'PEdHide';
export const isHider = (doc: Doc, o: Obj | undefined): boolean => doc.get(doc.dict(o)?.get(HIDER)) === true;
/** The layer for hidden objects, made when it's first needed. One that another program has switched on is no use. */
export const hider = (doc: Doc): Ref => {
  const old = layers(doc).find((l) => l.own && !l.on);
  if (old) return new Ref(old.id);
  const r = doc.add(dict({ Type: N('OCG'), Name: textStr('Hidden objects'), [HIDER]: true }));
  setLayers(doc, (refs, on) => { refs.push(r); on.set(r.num, false); });
  return r;
};
/** `own` is set on the layer for objects hidden one by one. */
export type LayerInfo = { id: number; name: string; on: boolean; own: boolean };
export const layers = (doc: Doc): LayerInfo[] => {
  const oc = doc.dict(doc.dict(doc.root)!.get('OCProperties'));
  if (!oc) return [];
  const d = doc.dict(oc.get('D')), nums = (k: string) => new Set(doc.arr(d?.get(k)).map((r) => (r instanceof Ref ? r.num : -1)));
  const on = nums('ON'), off = nums('OFF'), base = doc.name(d?.get('BaseState')) !== 'OFF';
  return doc.arr(oc.get('OCGs')).filter((r): r is Ref => r instanceof Ref).map((r) => ({
    id: r.num, name: layerName(doc, r), on: base ? !off.has(r.num) : on.has(r.num), own: isHider(doc, r),
  }));
};
/** Tells whether a layer, or a rule about several layers, is switched off. */
export const switchedOff = (doc: Doc) => {
  const on = new Map(layers(doc).map((l) => [l.id, l.on]));
  return (o: Obj | undefined): boolean => {
    if (o instanceof Ref && on.has(o.num)) return !on.get(o.num);
    const d = doc.dict(o), g = d?.get('OCGs'), all = g instanceof Ref && on.has(g.num) ? [g] : doc.arr(g);
    const ls = all.flatMap((r) => (r instanceof Ref && on.has(r.num) ? [on.get(r.num)!] : []));
    if (!ls.length) return false;
    const p = doc.name(d!.get('P'));
    return !(p === 'AllOn' ? ls.every((x) => x) : p === 'AnyOff' ? ls.some((x) => !x) : p === 'AllOff' ? ls.every((x) => !x) : ls.some((x) => x));
  };
};
/** The layer that a content group or membership stands for, 0 if there isn't exactly one. */
export const layerOf = (doc: Doc, o: Obj | undefined): number => {
  const g = doc.dict(o)?.get('OCGs'), l = g === undefined ? [o] : doc.arr(g).length ? doc.arr(g) : [g];
  return l.length === 1 && l[0] instanceof Ref ? l[0].num : 0;
};
const layerName = (doc: Doc, r: Ref) => { const n = doc.dict(r)?.get('Name'); const v = doc.get(n); return v instanceof PStr || v instanceof Name ? strText(v) : 'Layer'; };
export const setLayers = (doc: Doc, f: (ocgs: Ref[], on: Map<number, boolean>) => void) => {
  const cat: Dict = new Map(doc.dict(doc.root)!), oc: Dict = new Map(doc.dict(cat.get('OCProperties')) ?? []), d: Dict = new Map(doc.dict(oc.get('D')) ?? []);
  const cur = layers(doc), refs = doc.arr(oc.get('OCGs')).filter((r): r is Ref => r instanceof Ref), on = new Map(cur.map((l) => [l.id, l.on]));
  f(refs, on);
  d.set('BaseState', N('ON'));
  d.delete('ON');
  d.set('OFF', refs.filter((r) => on.get(r.num) === false));
  if (!isDict(doc.get(oc.get('D'))) || !d.has('Order')) d.set('Order', refs.filter((r) => !isHider(doc, r)));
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
