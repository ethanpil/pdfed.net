// Fonts that a file only names. Its reader is meant to have them, but a browser
// doesn't tell which fonts a computer has. Often the same font is there in full
// for other words of the file, and many others come with the app. Only the copy
// that is drawn from gets them, the file stays as it is.
import { dict, isDict, N, Name, Ref, ser, Stream, type Dict, type Doc, type Obj } from './cos';
import { likeName } from './families';
import { faceKey, PdfFont, sfnt, tables, type TTF } from './fonts';

const FILES = ['FontFile', 'FontFile2', 'FontFile3'];
const descOf = (doc: Doc, d: Dict) => doc.dict((doc.name(d.get('Subtype')) === 'Type0' ? doc.dict(doc.arr(d.get('DescendantFonts'))[0]) ?? d : d).get('FontDescriptor'));
/** What is left of a font's name without marks of a subset, spaces and words that mean nothing. */
export const plainName = (s: string) => s.replace(/^[A-Z]{6}\+/, '').replace(/-\d+$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase().replace(/(regular|roman|normal)$/, '').replace(/(ps)?mt$/, '');
/** Every font that a page and what is on it can use, with the number of its object. */
const fontsOn = (doc: Doc, page: Dict, res: Obj | undefined) => {
  const out: [number, Dict][] = [], seen = new Set<Dict>();
  const within = (x: Obj | undefined, depth: number) => {
    const r = doc.dict(x);
    if (!r || seen.has(r) || depth > 8) return;
    seen.add(r);
    for (const f of doc.dict(r.get('Font'))?.values() ?? []) { const d = doc.dict(f); if (d && !seen.has(d)) { seen.add(d); out.push([f instanceof Ref ? f.num : 0, d]); } }
    for (const k of ['XObject', 'Pattern']) for (const f of doc.dict(r.get(k))?.values() ?? []) { const s = doc.get(f); if (s instanceof Stream && doc.name(s.dict.get('Subtype')) !== 'Image') within(s.dict.get('Resources'), depth + 1); }
  };
  within(res, 0);
  for (const a of doc.arr(page.get('Annots'))) { const n = doc.get(doc.dict(doc.dict(a)?.get('AP'))?.get('N')); if (n instanceof Stream) within(n.dict.get('Resources'), 1); }
  return out;
};
type Given = { num: number; was: Dict; font: Dict; desc: Dict; key: string; file: Uint8Array; sub?: Name };
/** Finds fonts for a file, or for a small copy made of a part of it, which looks in the file, `of`, too but leaves nothing there: such copies come and go. */
export class Supply {
  private pages = new Map<number, string>();
  private done = new WeakSet<Dict>();
  private given: Given[] = [];
  /** Fonts that nothing was found for so far, by name. */
  private missed = new Map<string, Dict[]>();
  /** The fonts that are in the file, by name. */
  private there: Map<string, { doc: Doc; d: Dict }[]>;
  /** Bundled fonts that would help. */
  wants = new Set<string>();
  constructor(private doc: Doc, private of?: Supply) { this.there = of?.there ?? new Map(); }

  /** Looks for the fonts of a page. True if there is something new to draw with. */
  page(n: number, res: Obj | undefined, face: (key: string) => TTF | undefined): boolean {
    const { doc } = this, d = doc.dict(new Ref(n)), at = `${doc.vi} ${doc.len}`;
    for (const k of this.wants) if (face(k)) { this.wants.delete(k); this.pages.clear(); }
    if (!d || this.pages.get(n) === at) return false;
    this.pages.set(n, at);
    const all = fontsOn(doc, d, res);
    let more = false;
    for (const [num, f] of all) {
      if (this.done.has(f)) continue;
      const desc = descOf(doc, f);
      if (FILES.some((k) => desc?.has(k))) {
        this.done.add(f);
        if (this.of) continue;
        // The same font is read anew now and then.
        const k = plainName(doc.name(f.get('BaseFont'))), old = this.there.get(k) ?? [], as = ser(f);
        if (old.some((x) => ser(x.d) === as)) continue;
        this.there.set(k, [...old, { doc, d: f }]);
        // It may be what pages seen before were missing, or are still waiting for.
        const late = this.missed.get(k);
        if (late) { this.missed.delete(k); for (const x of late) this.done.delete(x); }
        if (late || this.wants.size) { this.pages.clear(); this.pages.set(n, at); }
      } else if (!num || !desc || !/^(TrueType|Type1|MMType1)$/.test(doc.name(f.get('Subtype'))) || doc.get(f.get('Widths')) === null) this.done.add(f);
    }
    // Only now, as what was just found may help fonts of this page that were given up on.
    for (const [num, f] of all) {
      if (this.done.has(f)) continue;
      const as = ser(f);
      if (this.given.some((x) => x.num === num && ser(x.was) === as)) { this.done.add(f); continue; }
      let g: Given | string | null = null;
      try { g = this.find(num, f, face); } catch { /* a font that can't be read is of no help */ }
      if (typeof g === 'string') { this.wants.add(g); continue; }
      this.done.add(f);
      if (g) { this.given.push(g); more = true; } else { const k = plainName(doc.name(f.get('BaseFont'))); this.missed.set(k, [...(this.missed.get(k) ?? []), f]); }
    }
    return more;
  }
  private find(num: number, d: Dict, face: (key: string) => TTF | undefined): Given | string | null {
    const { doc } = this, f = new PdfFont(doc, d), old = descOf(doc, d)!, fl = doc.num(old.get('Flags'));
    // Which code is which letter can only be told where the file says so.
    if (fl & 4 && !(fl & 32) && doc.get(d.get('Encoding')) === null) return null;
    const need = f.listed();
    if (!need.length) return null;
    /** The same font, or one made to the same measure, is about as wide. */
    const fits = (w: (u: string) => number | null, all: boolean) => {
      let sum = 0, off = 0, gone = 0;
      for (const [, u, x] of need) { const y = w(u); if (y === null) { if (all || /[!-~]/.test(u)) return false; gone++; } else { sum += x; off += Math.abs(x - y); } }
      return sum > 0 && off / sum < 0.04 && gone <= need.length * 0.05;
    };
    const make = (file: Uint8Array, key: string, type: string, flags: number, sub?: Name): Given => {
      const desc: Dict = new Map(old), font: Dict = new Map(d);
      desc.set('Flags', flags); font.set('Subtype', N(type));
      // Without an encoding, codes would be looked up in the file as they are, and quotes and dashes aren't found there.
      const enc = doc.get(d.get('Encoding'));
      if (doc.name(d.get('Subtype')) === 'TrueType' && !(flags & 4)) {
        if (enc === null) font.set('Encoding', N('WinAnsiEncoding'));
        else if (isDict(enc) && doc.get(enc.get('BaseEncoding')) === null) font.set('Encoding', new Map(enc).set('BaseEncoding', N('WinAnsiEncoding')));
      }
      return { num, was: d, font, desc, key, file, sub };
    };
    for (const x of this.there.get(plainName(f.name)) ?? []) {
      const g = new PdfFont(x.doc, x.d), at = (u: string) => (/^\s$/.test(u) ? g.encode(u)?.w ?? f.encode(u)?.w ?? null : g.encode(u)?.w ?? null);
      if (g.unsure || !fits(at, true)) continue;
      // What was added and undone since isn't there any more.
      const own = descOf(x.doc, x.d), key = FILES.find((k) => own?.has(k)), s = key && x.doc.get(own!.get(key));
      if (!own || !key || !(s instanceof Stream)) continue;
      const data = x.doc.data(s);
      if (!g.composite) {
        const t = x.doc.name(x.d.get('Subtype')), symbolic = !!(x.doc.num(own.get('Flags')) & 4);
        if (t === 'Type3' || (symbolic && (need.some(([c, u]) => g.encode(u)?.code !== c) || x.d.get('Encoding') !== d.get('Encoding')))) continue;
        const sub = s.dict.get('Subtype');
        return make(key === 'FontFile2' ? sfnt([...unboxed(data)]) : data, key, t, x.doc.num(own.get('Flags'), 32), sub instanceof Name ? sub : undefined);
      }
      if (key !== 'FontFile2') continue;
      const map = new Map<number, number>();
      // Letters drawn as one, as in "fi", can't be told by a single character, so they would be missing.
      if (need.some(([, u]) => [...u].length > 1)) continue;
      for (const [, u] of need) { const y = g.encode(u), i = y && g.gid(y.code); if (i) map.set(u.codePointAt(0)!, i); }
      return make(sfnt([...unboxed(data)].filter(([n]) => n !== 'cmap').concat([['cmap', cmapOf(map)]])), key, 'TrueType', 32);
    }
    const like = likeName(f.name);
    if (!like) return null;
    const k = faceKey(like, f.bold, f.italic), t = face(k);
    if (!t) return k;
    return fits((u) => { const g = t.gid(u.codePointAt(0)!); return g ? t.adv(g) : null; }, false) ? make(t.b, 'FontFile2', 'TrueType', 32) : null;
  }
  /** What goes at the end of the copy that is drawn from. */
  tail(): Uint8Array {
    const { doc } = this;
    return doc.tail((add) => this.given.filter((g) => ser(doc.get(new Ref(g.num))) === ser(g.was)).map((g) => {
      const desc = new Map(g.desc), font = new Map(g.font);
      desc.set(g.key, add(new Stream(dict({ Length1: g.file.length, Subtype: g.sub }), g.file)));
      font.set('FontDescriptor', add(desc));
      return [g.num, font];
    }));
  }
}
/** The parts of a font, with nothing to draw for characters it doesn't have. Spaces are often among those, and would show as boxes. */
const unboxed = (b: Uint8Array): Map<string, Uint8Array> => {
  const m = tables(b), head = m.get('head'), loca = m.get('loca')?.slice(), n = head?.[51] === 1 ? 4 : 2;
  if (head && loca && loca.length >= n * 2) { loca.copyWithin(0, n, n * 2); m.set('loca', loca); }
  return m;
};
/** A character map with one entry for each letter. */
const cmapOf = (m: Map<number, number>): Uint8Array => {
  const es = [...m].filter(([c]) => c < 0xffff).sort((a, b) => a[0] - b[0]), n = es.length + 1, len = 16 + n * 8, b = new Uint8Array(12 + len), v = new DataView(b.buffer), lg = Math.floor(Math.log2(n));
  [0, 1, 3, 1, 0, 12, 4, len, 0, n * 2, 2 << lg, lg, (n - (1 << lg)) * 2].forEach((x, i) => v.setUint16(i * 2, x));
  const at = 26;
  [...es, [0xffff, 0]].forEach(([c, g], i) => {
    v.setUint16(at + i * 2, c); v.setUint16(at + n * 2 + 2 + i * 2, c); v.setUint16(at + n * 4 + 2 + i * 2, c === 0xffff ? 1 : (g - c) & 0xffff);
  });
  return b;
};
