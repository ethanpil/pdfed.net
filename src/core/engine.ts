// Document engine: PDFium renders, the COS layer edits. Runs inside a worker
// in the app and directly in Node for tests.
import { zlibSync } from 'fflate';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { concat, dict, Doc, latin1, N, nameStr, num, PStr, Ref, Stream, strText, textStr, toLatin1, type Dict, type Obj, Name, isDict } from './cos';
import { addAnnot, listAnnots, removeAnnots, shapeOps, updateAnnot, type AnnotChange, type AnnotInfo, type AnnotSpec, type ShapeSpec } from './annots';
import { freeFace, stampFaces, type Kit, type StampLook } from './freetext';
import { artAt, isClipped, layersAt, parseContent, type Content, type PObj, type RGB } from './content';
import { angleOf, cleaned, emitItem, emitObj, frameOf, importer, inherited, inlineContent, itemBox, itemsOf, pageBoxOf, pageData, PageEdit, paintOp, rewrite, type Item, type Over } from './edit';
import { choices, clearFields, drawMissing, faceOf, fillField, formFaces, hasForm, listFields, type Field } from './forms';
import { familyOf, plainer } from './families';
import { faceKey, familyFor, subsetObjects, TTF, type Embedded } from './fonts';
import { turn, apply, bboxOf, fromView, graphemes, IDENT, intersect, inv, mul, quads, toView, union, type Box, type Mat } from './geom';
import { addLayer, dropObjects, dropWording, fieldLooks, hider, importPages, isHider, layerOf, layers, newPage, pageRefs, rotationOf, setLayers, setPages, switchedOff, trimPages, type LayerInfo } from './pages';
import { matches, placed, wording, type Pos, type Query, type ReadBlock, type ReadPage } from './read';
export type { Query } from './read';
import { better, bilevel, measure, type Shown, type Smaller } from './shrink';
import { annotsUnder, areaOf, carryOut, dropFields, grown, inlineDict, leftUnder, plan, rowsUnder, trimmed, type Area, type Picture } from './redact';
import { decodeStream } from './filters';
import { Supply } from './missing';
import { png } from './png';
import { addStyle, facesFor, fallbackFace, layout, loosen, lost, makeChar, plain, setText, standIns, writeBlock, type Align, type Block, type Ch, type Style } from './text';

export type { Align, Field, Pos, ReadBlock, ReadPage };
export type PageInfo = { id: number; rev: number; box: Box; rot: number; /** How many points one unit on the page stands for. */ unit: number };
export type DocInfo = { id: number; pages: PageInfo[]; canUndo: boolean; canRedo: boolean; layers: LayerInfo[]; dirty: boolean; signed: boolean; wasEncrypted: boolean; form: boolean; /** How many areas are marked to be redacted. */ marks: number };
export type TextStyle = { family: string; bold: boolean; italic: boolean; under: boolean; size: number; rgb: RGB; label: string };
export type LineInfo = { s: number; e: number; v: number; xs: number[]; asc: number; desc: number };
export type ItemInfo = {
  kind: 'text' | 'path' | 'image' | 'form' | 'shading'; box: Box; oc: number;
  /** Not seen on the page, for whatever reason. `off` says that it was hidden by itself. */
  hidden: boolean; off: boolean;
  d?: string; fill?: RGB | null; stroke?: RGB | null; lw?: number; alpha: number;
  m?: Mat; chars?: string[]; lines?: LineInfo[]; style?: TextStyle; align?: Align; leading?: number; width?: number; clipped?: boolean;
  /** Angle in radians, counterclockwise. `F` and `fb` are the turned axes and the box along them, when it isn't a multiple of 90°. */
  ang: number; F?: Mat; fb?: Box;
};
export type PageContent = { rev: number; items: ItemInfo[]; annots: AnnotInfo[]; fonts: { res: string; name: string }[]; error?: string };
export type Bitmap = { data: Uint8ClampedArray; w: number; h: number; /** Fonts that weren't there in time to draw it with. */ late?: string[] };
export type Region = { scale: number; x: number; y: number; w: number; h: number };
/** Letters missing in one edit and those in another. */
const both = (a: string, b = '') => [...new Set(`${a} ${b}`.split(' ').filter(Boolean))].slice(0, 12).join(' ');
export type EditResult = { info: DocInfo; sel?: { page: number; items: number[] }; annot?: number; /** Letters that no font here has. The page shows question marks for them. */ lost?: string };
export type TextState = { chars: string[]; cs: number[]; lines: LineInfo[]; m: Mat; styles: TextStyle[]; pending: TextStyle | null; align: Align; leading: number; width: number; box: Box; subs: number; /** How many characters were inserted. */ added?: number; img?: Bitmap; region?: Region };
export type TextOp =
  | { t: 'ins'; at: number; del: number; text: string }
  | { t: 'fmt'; a: number; b: number; patch: Partial<TextStyle> }
  | { t: 'para'; align?: Align; leading?: number; width?: number }
  | { t: 'undo' } | { t: 'redo' } | { t: 'none' };
export type ImageData2 = { w: number; h: number; jpeg?: Uint8Array; gray?: boolean; rgb?: Uint8Array; alpha?: Uint8Array };

type Parsed = { rev: number; c: Content; items: Item[]; res: Dict | null };
class DocState {
  pages: Ref[] = [];
  /** Revisions come from one counter, so an object number reused after an undo never looks unchanged. */
  rev = new Map<number, number>(); tick = 0;
  embeds = new Map<string, Embedded>();
  ptr = 0; cap = 0; pd = 0;
  /** PDFium's form module, which draws the fields of a fillable form. */
  form = 0; formInfo = 0;
  open = new Map<number, number>();
  parsed = new Map<number, Parsed>();
  read = new Map<number, ReadPage>();
  marks = new Map<number, { rev: number; n: number }>();
  single = false;
  savedVi = 0;
  signed = false; wasEncrypted = false;
  fonts: Supply;
  /** Where the file ends in the renderer's copy, and what doesn't belong to it starts. */
  end = Infinity;
  constructor(readonly id: number, public doc: Doc, of?: DocState) { this.pages = pageRefs(doc); this.fonts = new Supply(doc, of?.fonts); }
}
/** A header, footer or watermark. In its text, {page} and {pages} stand for numbers, and {page:6} for one with six digits. */
export type StampSpec = {
  kind: 'Header' | 'Footer' | 'Watermark'; text?: string; family?: string; bold?: boolean; /** 0 fits it to the page. */ size?: number; rgb?: RGB; alpha: number;
  /** In degrees, counterclockwise as seen. */ angle?: number; /** Left, center or right. */ x: 0 | 1 | 2; margin: number; behind?: boolean; image?: ImageData2; /** Of an image, as a part of the page's. */ width?: number;
};
const addPicture = (doc: Doc, im: ImageData2, OC?: Obj): Ref => {
  const base = { Type: N('XObject'), Subtype: N('Image'), Width: im.w, Height: im.h, BitsPerComponent: 8 };
  if (im.jpeg) return doc.add(new Stream(dict({ ...base, OC, ColorSpace: N(im.gray ? 'DeviceGray' : 'DeviceRGB'), Filter: N('DCTDecode') }), im.jpeg));
  const sm = im.alpha ? doc.add(new Stream(dict({ ...base, ColorSpace: N('DeviceGray') }), im.alpha)) : undefined;
  return doc.add(new Stream(dict({ ...base, OC, ColorSpace: N('DeviceRGB'), SMask: sm }), im.rgb!));
};
export type AlignTo = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'across' | 'down';
/** What to look for: with the same capitals, or only as a whole word. */
type Change = (pe: PageEdit, q: Parsed) => { data: Uint8Array; sel: number[]; said?: Set<number>; left?: Set<number> };
type Session = { ds: DocState; page: number; ref: Ref; item: Item | null; b: Block; limit: number; pending: number | null; dirty: boolean; hist: Snap[]; hi: number; mini: DocState; scale: number };
type Snap = { chars: Ch[]; m: Mat; width: number; align: Align; leading: number; leads: Block['leads']; limit: number };
/** Copied objects. `doc` and `res` are what `ops` refers to, `from` the document they were copied in at version `vi`. */
type Clip = { doc: Doc; res: Dict | null; ops: string; count: number; box: Box; vi: number; /** The file and page it was last copied from or pasted on, and how many copies away from its first spot that was. */ from: number; page: number; n: number };

const MINI = '%PDF-1.7\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<<>>>>\nendobj\n';
const blank = () => {
  const off = [...MINI.matchAll(/\d 0 obj/g)].map((m) => m.index!);
  return latin1(`${MINI}xref\n0 4\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n${MINI.length}\n%%EOF\n`);
};
/** The most pixels a picture keeps when parts of it are painted over. */
const MAXPIX = 60e6;
/** A JPEG file along with the color profile that the PDF keeps for it, unless it has one. Without it, its colors would be taken for others. */
const colored = (j: Uint8Array, icc: Uint8Array): Uint8Array => {
  if (toLatin1(icc.subarray(36, 40)) !== 'acsp') return j;
  for (let i = 2; i + 4 < j.length && j[i] === 0xff && j[i + 1] !== 0xda;) { if (j[i + 1] === 0xff) { i++; continue; } if (j[i + 1] === 0xe2 && toLatin1(j.subarray(i + 4, i + 15)) === 'ICC_PROFILE') return j; i += 2 + (j[i + 2] << 8) + j[i + 3]; }
  // A JFIF header has to stay first.
  const at = j[2] === 0xff && j[3] === 0xe0 ? 4 + (j[4] << 8) + j[5] : 2, max = 65519, n = Math.ceil(icc.length / max);
  if (n > 255) return j;
  const parts = Array.from({ length: n }, (_, i) => { const d = icc.subarray(i * max, (i + 1) * max), len = d.length + 16; return [Uint8Array.of(0xff, 0xe2, len >> 8, len & 255), latin1('ICC_PROFILE\0'), Uint8Array.of(i + 1, n), d]; }).flat();
  return concat([j.subarray(0, at), ...parts, j.subarray(at)]);
};
/** The JPEG file that a picture is stored as, unless it only looks right along with what the PDF says about it. */
const photo = (doc: Doc, f: Stream): Uint8Array | null => {
  const { dict: d } = f, last = (v: Obj | undefined) => { const x = doc.get(v); return Array.isArray(x) ? doc.get(x[x.length - 1]) : x; };
  const kind = last(d.get('Filter')), how = last(d.get('DecodeParms'));
  if (!(kind instanceof Name) || !/^(DCTDecode|DCT)$/.test(kind.name) || ['SMask', 'Mask', 'Decode'].some((k) => doc.get(d.get(k)) !== null) || (isDict(how) && how.has('ColorTransform'))) return null;
  const cs = doc.get(d.get('ColorSpace')), [a, b] = Array.isArray(cs) ? cs.map((x) => doc.get(x)) : [cs], name = a instanceof Name ? a.name : '';
  const n = /^(DeviceRGB|RGB|CalRGB)$/.test(name) ? 3 : /^(DeviceGray|G|CalGray)$/.test(name) ? 1 : name === 'ICCBased' && b instanceof Stream ? doc.num(b.dict.get('N')) : 0;
  // Those in the four inks of a printer come out in other colors in most apps, if they open at all.
  if (n !== 1 && n !== 3) return null;
  const j = decodeStream(f, (o) => doc.get(o));
  if (j[0] !== 0xff || j[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < j.length && j[i] === 0xff;) { const m = j[i + 1]; if (m === 0xff) { i++; continue; } if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return j[i + 9] === n ? (name === 'ICCBased' ? colored(j, doc.data(b as Stream)) : j) : null; i += 2 + (j[i + 2] << 8) + j[i + 3]; }
  return null;
};
/** An upright box as a rectangle, which is drawn with sharper edges than other shapes. */
const bboxed = (v: number[][]): string | null => { const b = bboxOf(v); return v.every(([x, y]) => Math.min(Math.abs(x - b[0]), Math.abs(x - b[2])) + Math.min(Math.abs(y - b[1]), Math.abs(y - b[3])) < 1e-3) ? `${[b[0], b[1], b[2] - b[0], b[3] - b[1]].map(num).join(' ')} re f\n` : null; };
/** Turns red, green and blue bytes into a JPEG file, where the browser can. */
export type Jpeg = (rgb: Uint8Array, w: number, h: number, quality: number) => Promise<Uint8Array | null>;
export class NeedPassword extends Error { constructor(readonly kind: 'user' | 'owner', readonly wrong: boolean) { super('password'); } }

export class Engine {
  private docs = new Map<number, DocState>();
  private nextId = 1;
  private faces = new Map<string, TTF>();
  private userFonts = new Map<string, string>();
  private session: Session | null = null;
  private clip: Clip | null = null;
  private dragMini: { key: string; ds: DocState } | null = null;
  constructor(private p: WrappedPdfiumModule, private fetchFace: (key: string, quick?: boolean) => Promise<Uint8Array>, private jpeg?: Jpeg) { p.PDFiumExt_Init(); }

  private ds(id: number) { const d = this.docs.get(id); if (!d) throw new Error('This document is closed.'); return d; }
  private get heap() { return (this.p.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8; }
  private malloc(n: number) { const r = this.p.pdfium.wasmExports.malloc(n); if (!r) throw new Error('Out of memory. Try closing other documents.'); return r; }
  private free(n: number) { if (n) this.p.pdfium.wasmExports.free(n); }

  // ---- opening and closing
  private normalise(bytes: Uint8Array, password: string): { bytes: Uint8Array; encrypted: boolean } {
    const { p } = this, ptr = this.malloc(bytes.length);
    this.heap.set(bytes, ptr);
    const d = p.FPDF_LoadMemDocument(ptr, bytes.length, password);
    if (!d) {
      const e = p.FPDF_GetLastError();
      this.free(ptr);
      if (e === 4) throw new NeedPassword('user', !!password);
      throw new Error('This file is damaged or isn’t a PDF.');
    }
    try {
      const encrypted = p.EPDF_IsEncrypted(d);
      if (encrypted && !p.EPDF_IsOwnerUnlocked(d) && !(p.FPDF_GetDocPermissions(d) & 8)) throw new NeedPassword('owner', !!password);
      const w = p.PDFiumExt_OpenFileWriter();
      try {
        // 2 = rewrite completely, 3 = rewrite without encryption
        if (!p.FPDF_SaveAsCopy(d, w, encrypted ? 3 : 2)) throw new Error('This PDF couldn’t be repaired.');
        const n = p.PDFiumExt_GetFileWriterSize(w), q = this.malloc(n);
        p.PDFiumExt_GetFileWriterData(w, q, n);
        const out = this.heap.slice(q, q + n);
        this.free(q);
        return { bytes: out, encrypted };
      } finally { p.PDFiumExt_CloseFileWriter(w); }
    } finally { p.FPDF_CloseDocument(d); this.free(ptr); }
  }
  open(bytes: Uint8Array, password = ''): DocInfo {
    const load = (b: Uint8Array) => {
      const d = new Doc(b);
      if (d.encrypted) throw new Error('encrypted');
      d.verify();
      const s = new DocState(this.nextId, d);
      if (!s.pages.length) throw new Error('no pages');
      for (const r of s.pages) pageBoxOf(d, d.dict(r)!);
      try { this.sync(s); } catch (e) { this.dispose(s); throw e; }
      return s;
    };
    let s: DocState;
    try { s = load(bytes); } catch {
      const n = this.normalise(bytes, password);
      s = load(n.bytes);
      s.wasEncrypted = n.encrypted;
    }
    this.nextId++;
    const af = s.doc.dict(s.doc.dict(s.doc.root)!.get('AcroForm'));
    s.signed = !!(af && s.doc.num(af.get('SigFlags')) & 1);
    this.docs.set(s.id, s);
    return this.info(s);
  }
  create(w: number, h: number): DocInfo {
    const s = new DocState(this.nextId++, new Doc(blank()));
    s.doc.put(s.pages[0], dict({ Type: N('Page'), Parent: new Ref(2), MediaBox: [0, 0, w, h], Resources: new Map() }));
    s.doc.commit();
    const t = new DocState(s.id, new Doc(s.doc.buf.slice(0, s.doc.len)));
    this.docs.set(t.id, t);
    return this.info(t);
  }
  close(id: number) {
    const s = this.docs.get(id);
    if (!s) return;
    if (this.session?.ds === s) this.textCancel();
    if (this.dragMini?.key.startsWith(`${id}:`)) { this.dispose(this.dragMini.ds); this.dragMini = null; }
    this.docs.delete(id);
    this.dispose(s);
  }
  private dispose(s: DocState) { this.closePd(s); this.free(s.ptr); s.ptr = 0; s.cap = 0; }
  private closePd(s: DocState) {
    for (const h of s.open.values()) this.shut(s, h);
    s.open.clear();
    if (s.form) { this.p.PDFiumExt_ExitFormFillEnvironment(s.form); this.p.PDFiumExt_CloseFormFillInfo(s.formInfo); s.form = s.formInfo = 0; }
    if (s.pd) this.p.FPDF_CloseDocument(s.pd);
    s.pd = 0;
  }
  private shut(s: DocState, h: number) { if (s.form) this.p.FORM_OnBeforeClosePage(h, s.form); this.p.FPDF_ClosePage(h); }
  /** Bring PDFium's view of the file up to date; only new bytes are copied. */
  private sync(s: DocState) {
    const d = s.doc;
    if (s.pd && d.dirtyFrom === Infinity) return;
    this.closePd(s);
    const tail = s.fonts.tail(), size = d.len + tail.length;
    let from = Math.min(d.dirtyFrom, d.len, s.end);
    if (size > s.cap) {
      this.free(s.ptr); s.ptr = 0;
      const cap = d.vi ? Math.ceil(size * 1.2) + (4 << 20) : size + (1 << 18);
      s.ptr = this.malloc(cap); s.cap = cap;
      from = 0;
    }
    this.heap.set(d.buf.subarray(from, d.len), s.ptr + from);
    this.heap.set(tail, s.ptr + d.len);
    s.end = tail.length ? d.len : Infinity;
    d.dirtyFrom = Infinity;
    s.pd = this.p.FPDF_LoadMemDocument(s.ptr, size, '');
    if (!s.pd) { d.dirtyFrom = 0; throw new Error('This PDF couldn’t be displayed.'); }
    if (d.dict(d.dict(d.root)?.get('AcroForm'))) {
      s.formInfo = this.p.PDFiumExt_OpenFormFillInfo();
      s.form = this.p.PDFiumExt_InitFormFillEnvironment(s.pd, s.formInfo);
      if (s.form) this.p.FPDF_SetFormFieldHighlightAlpha(s.form, 0);
      else { this.p.PDFiumExt_CloseFormFillInfo(s.formInfo); s.formInfo = 0; }
    }
  }
  info(s: DocState | number): DocInfo {
    if (typeof s === 'number') s = this.ds(s);
    const { doc } = s;
    return {
      id: s.id, canUndo: doc.canUndo, canRedo: doc.canRedo, dirty: doc.vi !== s.savedVi, layers: layers(doc).filter((l) => !l.own), signed: s.signed, wasEncrypted: s.wasEncrypted, form: hasForm(doc), marks: s.pages.reduce((n, r) => n + this.marksOn(s as DocState, r), 0),
      pages: s.pages.map((r) => { const d = doc.dict(r)!; return { id: r.num, rev: (s as DocState).rev.get(r.num) ?? 0, box: pageBoxOf(doc, d), rot: rotationOf(doc, d), unit: doc.num(d.get('UserUnit'), 1) || 1 }; }),
    };
  }

  // ---- rendering
  render(id: number, page: number, r: Region, opts: { annots?: boolean; clear?: boolean } = {}): Bitmap { return this.draw(this.ds(id), page, r, opts); }
  /** Position of a page given its id. Pages can move or go away while a request for one is waiting its turn. */
  private indexOf(id: number, pid: number) { const i = this.ds(id).pages.findIndex((r) => r.num === pid); if (i < 0) throw new Error('cancelled'); return i; }
  async renderPage(id: number, pid: number, r: Region): Promise<Bitmap> {
    const s = this.ds(id), { fonts } = s;
    this.supply(s, this.indexOf(id, pid));
    // Without them it's drawn in another font, as it would be on a computer that doesn't have them.
    const get = [...fonts.wants].filter((k) => !this.faces.has(k) && (this.failed.get(k) ?? 0) < Date.now());
    if (get.length) await Promise.all(get.map((k) => this.need([k], true).catch(() => this.failed.set(k, Date.now() + 60000))));
    const b = this.render(id, this.indexOf(id, pid), r), late = [...fonts.wants].filter((k) => !this.faces.has(k));
    return late.length ? { ...b, late } : b;
  }
  /** They can be had now. */
  retryFonts(keys: string[]) { for (const k of keys) this.failed.delete(k); }
  private failed = new Map<string, number>();
  /** Gets fonts that the file only names for what is on a page. */
  private supply(s: DocState, page: number) {
    const ref = s.pages[page], d = s.doc.dict(ref);
    // A page with something unreadable on it can still be drawn without them.
    const found = () => { try { return !!d && s.fonts.page(ref.num, inherited(s.doc, d, 'Resources'), (k) => this.faces.get(k)); } catch { return false; } };
    if (found()) s.doc.dirtyFrom = Math.min(s.doc.dirtyFrom, s.doc.len);
  }
  pageContent(id: number, pid: number): PageContent { return this.content(id, this.indexOf(id, pid)); }
  private draw(s: DocState, page: number, r: Region, { annots = true, clear = false } = {}): Bitmap {
    this.supply(s, page);
    this.sync(s);
    const { p } = this;
    let h = s.open.get(page);
    if (!h) {
      if (s.open.size >= 6) { const [k, v] = s.open.entries().next().value!; this.shut(s, v); s.open.delete(k); }
      h = p.FPDF_LoadPage(s.pd, page);
      if (!h) throw new Error(`Page ${page + 1} couldn’t be displayed.`);
      s.open.set(page, h);
      if (s.form) p.FORM_OnAfterLoadPage(h, s.form);
    }
    const w = Math.max(1, Math.round(r.w)), hh = Math.max(1, Math.round(r.h)), n = w * hh * 4, ptr = this.malloc(n);
    const bmp = p.FPDFBitmap_CreateEx(w, hh, 4, ptr, w * 4);
    try {
      p.FPDFBitmap_FillRect(bmp, 0, 0, w, hh, clear ? 0 : 0xffffffff);
      const pw = Math.round(p.FPDF_GetPageWidthF(h) * r.scale), ph = Math.round(p.FPDF_GetPageHeightF(h) * r.scale);
      p.FPDF_RenderPageBitmap(bmp, h, -Math.round(r.x), -Math.round(r.y), pw, ph, 0, 0x10 | (annots ? 1 : 0));
      if (annots && s.form) p.FPDF_FFLDraw(s.form, bmp, h, -Math.round(r.x), -Math.round(r.y), pw, ph, 0, 0x10);
      return { data: new Uint8ClampedArray(this.heap.slice(ptr, ptr + n).buffer), w, h: hh };
    } finally { p.FPDFBitmap_Destroy(bmp); this.free(ptr); }
  }

  // ---- page model
  private parse(s: DocState, page: number): Parsed {
    const ref = s.pages[page], rev = s.rev.get(ref.num) ?? 0, hit = s.parsed.get(ref.num);
    if (hit && hit.rev === rev) return hit;
    const { doc } = s, d = doc.dict(ref)!, res = doc.dict(inherited(doc, d, 'Resources')), box = pageBoxOf(doc, d);
    const c = cleaned(doc, parseContent(doc, pageData(doc, d), res, box), res, box);
    const r = { rev, c, items: itemsOf(c, s.single), res };
    s.parsed.set(ref.num, r);
    if (s.parsed.size > 12) s.parsed.delete(s.parsed.keys().next().value!);
    return r;
  }
  private styleInfo(st: Style): TextStyle {
    const fam = st.face ? (st.face.startsWith('user:') ? st.face : st.face.split('-')[0]) : '';
    return {
      family: fam || (st.res ? `doc:${st.res}` : 'arimo'), bold: st.face ? /-bold/.test(st.face) : st.font?.bold ?? false, italic: st.skew > 0.1 || (st.face ? /italic$/.test(st.face) : st.font?.italic ?? false),
      under: st.under, size: st.size, rgb: st.rgb, label: fam ? this.userFonts.get(fam) ?? familyOf(fam)?.label ?? fam : st.font?.name ?? '',
    };
  }
  /** The layer that an image or group has of its own, besides those set on the page. */
  private ownLayer(s: DocState, q: Parsed, o: PObj): Obj | undefined { return o.name && o.type !== 'shading' ? s.doc.dict(s.doc.dict(q.res?.get('XObject'))?.get(o.name))?.get('OC') : undefined; }
  /** Tells whether an object is on a layer that isn't being shown. */
  private away(s: DocState, q: Parsed) {
    const props = s.doc.dict(q.res?.get('Properties')), off = switchedOff(s.doc);
    return (o: PObj) => layersAt(o.mk).some((n) => off(props?.get(n))) || off(this.ownLayer(s, q, o));
  }
  content(id: number, page: number): PageContent {
    const s = this.ds(id), ref = s.pages[page], rev = s.rev.get(ref.num) ?? 0, annots = listAnnots(s.doc, s.doc.dict(ref)!);
    let q: Parsed;
    try { q = this.parse(s, page); } catch (e) { return { rev, items: [], annots, fonts: [], error: (e as Error).message }; }
    const props = s.doc.dict(q.res?.get('Properties')), off = switchedOff(s.doc), away = this.away(s, q);
    let budget = 60000;
    const items = q.items.map((it): ItemInfo => {
      const o = q.c.objs[it.objs[0]], fr = frameOf(q.c, it), on = layersAt(o.mk).map((n) => props?.get(n)), own = on.filter((l) => isHider(s.doc, l));
      const base = { ang: angleOf(q.c, it), F: fr?.F, fb: fr?.b, box: itemBox(q.c, it), hidden: (it.block?.hidden ?? (o.box[2] - o.box[0] <= 0 && o.box[3] - o.box[1] <= 0)) || away(o), off: own.some(off), oc: layerOf(s.doc, this.ownLayer(s, q, o) ?? on.filter((l) => !own.includes(l)).pop()), alpha: o.st.ca };
      if (it.block) {
        const b = it.block, cnt = new Map<number, number>();
        for (const c of b.chars) cnt.set(c.s, (cnt.get(c.s) ?? 0) + 1);
        const main = [...cnt].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
        return { ...base, kind: 'text', m: b.m, chars: b.chars.map((c) => c.u), lines: b.lines, style: this.styleInfo(b.styles[main]), align: b.align, leading: b.leading, width: b.width };
      }
      if (o.type !== 'path') return { ...base, kind: o.type, clipped: isClipped(o.snap) };
      const fill = /^[fFBb]/.test(o.paint!) ? o.st.fill ?? [0.5, 0.5, 0.5] : null, stroke = /^[SsBb]/.test(o.paint!) ? o.st.stroke ?? [0.5, 0.5, 0.5] : null;
      const sg = o.segs!, k = o.st.ctm;
      let d: string | undefined;
      if (sg.length < 3000 && (budget -= sg.length) > 0) {
        d = '';
        for (let i = 0; i < sg.length;) {
          const c = sg[i++], m = c === 2 ? 3 : c === 3 ? 0 : 1;
          d += 'MLCZ'[c];
          for (let j = 0; j < m; j++) { d += `${sg[i].toFixed(2)} ${sg[i + 1].toFixed(2)} `; i += 2 + (j < m - 1 && c === 2 ? 0 : 0); }
        }
      }
      return { ...base, kind: 'path', d, fill, stroke, lw: o.st.lw * Math.sqrt(Math.abs(k[0] * k[3] - k[1] * k[2])), alpha: fill ? o.st.ca : o.st.CA };
    });
    const fd = s.doc.dict(q.res?.get('Font'));
    const fonts = fd ? [...fd.keys()].filter((k) => q.c.fonts.has(k)).map((k) => ({ res: k, name: q.c.fonts.get(k)!.name })) : [];
    return { rev, items, annots, fonts };
  }
  setSingleLines(id: number, v: boolean) { const s = this.ds(id); s.single = v; s.parsed.clear(); s.read.clear(); this.bump(s, null); return this.info(s); }

  // ---- transactions
  private bump(s: DocState, ids: number[] | null) { for (const n of ids ?? s.pages.map((r) => r.num)) s.rev.set(n, ++s.tick); }
  /** Re-read the page list after a change; pages that weren't there before count as changed. */
  private refresh(s: DocState, touched: number[] | null) {
    const old = new Set(s.pages.map((r) => r.num));
    s.pages = pageRefs(s.doc);
    this.bump(s, touched && [...touched, ...s.pages.map((r) => r.num).filter((n) => !old.has(n))]);
  }
  private tx(s: DocState, touched: number[] | null, f: () => void): EditResult {
    // Undo frees object numbers for reuse, so forget fonts that no longer exist before allocating any.
    const fonts = [...s.embeds];
    for (const [k, e] of fonts) if (!s.doc.has(e.font.num)) s.embeds.delete(k);
    try { f(); } catch (e) { s.doc.rollback(); s.embeds.clear(); for (const [k, v] of fonts) s.embeds.set(k, v); throw e; }
    s.doc.commit({ touched });
    if (s.savedVi >= s.doc.vi) s.savedVi = -1;
    this.refresh(s, touched);
    const miss = [...lost].slice(0, 12).join(' ');
    lost.clear();
    return miss ? { info: this.info(s), lost: miss } : { info: this.info(s) };
  }
  undo(id: number): EditResult { return this.step(id, 'undo'); }
  redo(id: number): EditResult { return this.step(id, 'redo'); }
  private step(id: number, k: 'undo' | 'redo'): EditResult {
    const s = this.ds(id);
    if (k === 'undo' ? !s.doc.canUndo : !s.doc.canRedo) return { info: this.info(s) };
    if (k === 'undo' && this.clip?.doc === s.doc && this.clip.vi === s.doc.vi) this.clip = this.detach(this.clip);
    const t = s.doc[k]() as { touched: number[] | null } | null;
    this.refresh(s, t?.touched ?? null);
    return { info: this.info(s) };
  }
  private toItems(s: DocState, page: number, objs: number[]) {
    const want = new Set(objs), r: number[] = [];
    this.parse(s, page).items.forEach((it, i) => { if (it.objs.some((o) => want.has(o))) r.push(i); });
    return { page, items: r };
  }
  private editPage(id: number, page: number, f: Change): EditResult {
    const s = this.ds(id), q = this.parse(s, page), ref = s.pages[page];
    let sel: number[] = [];
    const r = this.tx(s, [ref.num], () => {
      const pe = new PageEdit(s.doc, ref, s.embeds), o = f(pe, q);
      pe.setData(o.data); sel = o.sel;
      if (o.said) dropWording(s.doc, ref, o.said, o.left!);
    });
    return { ...r, sel: this.toItems(s, page, sel) };
  }
  private append(q: Parsed, ops: string, count: number) {
    const a = latin1('\n' + ops), d = new Uint8Array(q.c.data.length + a.length);
    d.set(q.c.data); d.set(a, q.c.data.length);
    return { data: d, sel: Array.from({ length: count }, (_, i) => q.c.objs.length + i) };
  }

  // ---- objects
  transform(id: number, page: number, items: number[], T: Mat) {
    // A drawing scaled as a whole scales its lines too. Otherwise lines keep their width.
    const keep = items.length === 1 || Math.abs(Math.abs(T[0]) - Math.abs(T[3])) > 1e-4;
    return this.editPage(id, page, (pe, q) => rewrite(q.c, items.map((i) => q.items[i]), (it) => emitItem(q.c, it, T, {}, pe, keep), 'same'));
  }
  restyle(id: number, page: number, items: number[], over: Over) {
    return this.editPage(id, page, (pe, q) => {
      const its = items.map((i) => q.items[i]);
      if (its.some((it) => it.objs.some((i) => q.c.objs[i].type === 'path' && !it.block && paintOp(q.c.objs[i].paint!, over) === 'n'))) throw new Error('A shape needs a fill or a line. To remove it, delete it instead.');
      return rewrite(q.c, its, (it) => emitItem(q.c, it, IDENT, over, pe), 'same');
    });
  }
  remove(id: number, page: number, items: number[], annots: number[] = []) {
    const s = this.ds(id);
    if (!items.length) return this.annotTx(s, page, (pe) => removeAnnots(s.doc, pe.page, new Set(annots), s.pages));
    return this.editPage(id, page, (pe, q) => {
      if (annots.length) removeAnnots(s.doc, pe.page, new Set(annots), s.pages);
      return rewrite(q.c, items.map((i) => q.items[i]), null, 'same');
    });
  }
  arrange(id: number, page: number, items: number[], how: 'front' | 'back' | 'forward' | 'backward' | { before: number }) {
    const s = this.ds(id);
    return this.editPage(id, page, (pe, q) => {
      const S = new Set(items), n = q.items.length;
      /** The item to go right behind. */
      let k = how === 'front' ? n : how === 'back' ? -1 : how === 'backward' ? Math.min(...items) - 1 : how === 'forward' ? Math.max(...items) + 2 : how.before;
      while (S.has(k)) k += how === 'backward' ? -1 : 1;
      if (k > 0 && k < n) q = this.gathered(s, pe, q, S, k);
      return rewrite(q.c, items.map((i) => q.items[i]), (it) => emitItem(q.c, it, IDENT), k >= n ? 'front' : k <= 0 ? 'back' : { before: q.items[k].at });
    });
  }
  /** The page with the lines of its other blocks written together where needed, so that everything listed before item `k` is drawn before it. */
  private gathered(s: DocState, pe: PageEdit, q: Parsed, S: Set<number>, k: number): Parsed {
    const { at } = q.items[k], split = q.items.filter((it, i) => !S.has(i) && it.objs.some((o) => (o < at) !== (i < k)));
    if (!split.length) return q;
    const box = pageBoxOf(s.doc, pe.page), { data } = rewrite(q.c, split, (it) => emitItem(q.c, it, IDENT, {}, null, false, true), 'same');
    const c = cleaned(s.doc, parseContent(s.doc, data, pe.res, box), pe.res, box), items = itemsOf(c, s.single);
    return items.length === q.items.length && items.every((it, i) => it.objs.length === q.items[i].objs.length) ? { ...q, c, items } : q;
  }
  addShape(id: number, page: number, s: ShapeSpec) {
    return this.editPage(id, page, (pe, q) => {
      const gs = s.alpha < 1 ? `/${pe.alpha(s.alpha)} gs ` : '', ops = shapeOps(s);
      return this.append(q, `q\n${gs}${ops}Q\n`, (ops.match(/(^| )([SBf])(?= |\n)/g) ?? []).length);
    });
  }
  /** A line of text in one go. */
  async addText(id: number, page: number, o: { text: string; family: string; bold?: boolean; size: number; rgb: RGB; m: Mat }): Promise<EditResult> {
    const face = faceKey(o.family, !!o.bold, false);
    await this.need(facesFor(o.text, face));
    const b = setText(o.text, { ...o, face, faces: (k) => this.faces.get(k) });
    return this.editPage(id, page, (pe, q) => { const ops = writeBlock(b, (st, g) => pe.font(st, (k) => this.faces.get(k), g)); return this.append(q, ops, (ops.match(/\]TJ\n/g) ?? []).length); });
  }
  addImage(id: number, page: number, im: ImageData2, m: Mat, replace?: number) {
    return this.editPage(id, page, (pe, q) => {
      const OC = replace === undefined ? undefined : this.ownLayer(this.ds(id), q, q.c.objs[q.items[replace].objs[0]]);
      const ref = addPicture(pe.doc, im, OC);
      const name = pe.add('XObject', 'PEi', ref);
      if (replace !== undefined) {
        const it = q.items[replace];
        return rewrite(q.c, [it], () => emitItem(q.c, it, IDENT).replace(/(\/\S+\s+Do|BI\s[\s\S]*EI)\s*\nQ\n$/, `/${name} Do\nQ\n`), 'same', undefined, true);
      }
      return this.append(q, `q\n${m.map((v) => +v.toFixed(4)).join(' ')} cm\n/${name} Do\nQ\n`, 1);
    });
  }
  /** Show only `box` of an object, or everything again when `box` is null. */
  private picture(id: number, page: number, item: number) {
    const s = this.ds(id), { doc } = s, q = this.parse(s, page), it = q.items[item], o = it && q.c.objs[it.objs[0]];
    if (o?.type !== 'image') throw new Error('This isn’t an image.');
    const f = o.name === undefined ? null : doc.get(doc.dict(q.res?.get('XObject'))?.get(o.name)), body = q.c.data.subarray(o.s, o.e), d = f instanceof Stream ? f.dict : inlineDict(body);
    if (!d || (o.name !== undefined && !(f instanceof Stream))) throw new Error('This image can’t be read.');
    return { doc, q, o, d, body, f: f instanceof Stream ? f : null, photo: f instanceof Stream ? photo(doc, f) : null };
  }
  /** What kind of file a picture would become. */
  pictureType(id: number, page: number, item: number): 'jpg' | 'png' { return this.picture(id, page, item).photo ? 'jpg' : 'png'; }
  /** A picture as a file of its own, with all its pixels if there aren't too many: photos as they are, along with their color profile, others as PNG. */
  async pictureFile(id: number, page: number, item: number): Promise<{ type: 'jpg' | 'png'; bytes: Uint8Array; /** It had too many pixels to keep them all. */ less?: boolean }> {
    const { doc, q, o, d, body, f, photo } = this.picture(id, page, item);
    if (photo) return { type: 'jpg', bytes: photo.slice() };
    const all = [d, doc.dict(d.get('SMask')), doc.dict(d.get('Mask'))].filter((x): x is Dict => !!x), dim = (k: string, l: string) => Math.max(...all.map((x) => doc.num(x.get(k) ?? x.get(l))));
    let w = dim('Width', 'W'), h = dim('Height', 'H');
    if (!(w > 0 && h > 0)) throw new Error('This image can’t be read.');
    const k = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
    w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    const px = new Uint8Array(w * h * 4);
    // Some are only a shape, which takes its color from the page.
    this.alone(doc, f, body, q.res, w, h, null, `${(o.st.fill ?? [0, 0, 0]).map(num).join(' ')} rg `, [w, 0, 0, h, 0, 0], (data, at) => px.set(data, at * 4));
    // That's also what comes of one that is damaged.
    let seen = false;
    for (let i = 3; i < px.length && !seen; i += 4) seen = px[i] > 0;
    if (!seen) throw new Error('nothing of it can be seen. It may be damaged.');
    return { type: 'png', bytes: await png(px, w, h), less: k < 1 };
  }
  cropItem(id: number, page: number, item: number, box: Box | null, F: Mat = IDENT) {
    return this.editPage(id, page, (_, q) => {
      const it = q.items[item], P = (x: number, y: number) => apply(F, x, y).map((v) => +v.toFixed(3)).join(' ');
      const r = box && `${P(box[0], box[1])} m ${P(box[2], box[1])} l ${P(box[2], box[3])} l ${P(box[0], box[3])} l h`;
      return rewrite(q.c, [it], () => (r ? `q\n${r} W n\n${emitItem(q.c, it, IDENT)}Q\n` : it.objs.map((i) => emitObj(q.c, q.c.objs[i], IDENT, {}, null, false)).join('')), 'same');
    });
  }
  copy(id: number, page: number, items: number[]) {
    const s = this.ds(id), q = this.parse(s, page), its = items.map((i) => q.items[i]).sort((a, b) => a.at - b.at);
    this.clip = { doc: s.doc, res: q.res, ops: its.map((it) => emitItem(q.c, it, IDENT, {}, null, false, true)).join(''), count: its.reduce((a, i) => a + i.objs.length, 0), box: union(its.map((i) => itemBox(q.c, i))), vi: s.doc.vi, from: id, page: s.pages[page].num, n: 0 };
    return its.map((i) => (i.block ? plain(i.block) : '')).filter(Boolean).join('\n');
  }
  /** Give the clipboard its own copy of what it refers to. Undoing past the copy frees those objects, and their numbers then go to new ones. */
  private detach(c: Clip): Clip {
    const doc = new Doc(blank()), pe = new PageEdit(doc, pageRefs(doc)[0], new Map()), ops = inlineContent(latin1(c.ops), c.res, c.doc, pe, importer(c.doc, doc));
    doc.commit();
    return { ...c, doc, res: pe.res, ops };
  }
  get hasClip() { return !!this.clip; }
  /** Paste, centred on `at` if given, else on the original spot, nudged away from what was already copied or pasted there. */
  paste(id: number, page: number, at?: [number, number]): EditResult {
    const c = this.clip;
    if (!c) throw new Error('Nothing to paste.');
    const s = this.ds(id), { num } = s.pages[page], n = at ? c.n : c.from === id && c.page === num ? c.n + 1 : 0;
    const r = this.editPage(id, page, (pe, q) => {
      const dx = at ? at[0] - (c.box[0] + c.box[2]) / 2 : 12 * n, dy = at ? at[1] - (c.box[1] + c.box[3]) / 2 : -12 * n;
      let ops = inlineContent(latin1(c.ops), c.res, c.doc, pe, importer(c.doc, s.doc), dx || dy ? [1, 0, 0, 1, dx, dy] : null);
      if (dx || dy) ops = ops.replace(/(^|\nQ\n|BDC\n|EMC\n)q\n/g, `$1q\n1 0 0 1 ${dx.toFixed(3)} ${dy.toFixed(3)} cm\n`);
      return this.append(q, ops, c.count);
    });
    if (!at) this.clip = { ...c, from: id, page: num, n };
    return r;
  }
  /** Makes one object of several, in front of what lies between them. */
  group(id: number, page: number, items: number[]): EditResult {
    return this.editPage(id, page, (pe, q) => {
      const { doc } = pe, its = items.map((i) => q.items[i]).filter(Boolean).sort((a, b) => a.at - b.at), top = its[its.length - 1];
      if (its.length < 2) throw new Error('Select two or more objects to group them.');
      const box = union(its.map((i) => itemBox(q.c, i))), layers = (it: Item) => layersAt(q.c.objs[it.objs[0]].mk), on = layers(top).filter((n) => its.every((it) => layers(it).includes(n))), mixed = new Set(its.flatMap((it) => it.objs.map((i) => artAt(q.c.objs[i].mk)))).size > 1;
      // The group is on the layers they all share. Any others stay inside, so that hiding one object doesn't hide the rest.
      const ops = its.map((it) => { const s = emitItem(q.c, it, IDENT, {}, null, false, true), own = layers(it).filter((n) => !on.includes(n)); return own.map((n) => `/OC ${nameStr(n)} BDC\n`).join('') + s + 'EMC\n'.repeat(own.length); }).join('');
      const pad = Math.max(2, ...its.flatMap((it) => (it.block ? it.block.styles.map((y) => y.size * 0.5) : it.objs.map((i) => { const { st } = q.c.objs[i]; return 2 * st.lw * Math.hypot(...st.ctm.slice(0, 4)); })))), data = latin1(ops);
      const name = pe.add('XObject', 'PEg', doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], PEdBox: box, Resources: trimmed(doc, q.res ?? new Map(), data) }), data)));
      return rewrite(q.c, its, (it) => (it === top ? `q\n${nameStr(name)} Do\nQ\n` : ''), 'same', (it) => (it === top ? 1 : 0), false, mixed || its.some((it) => layers(it).length !== on.length) ? () => on : undefined, mixed);
    });
  }
  /** Lines objects up with each other or, with `toPage`, with the page, or spaces them evenly. Goes by what it looks like on screen. */
  align(id: number, page: number, items: number[], annots: number[], how: AlignTo, toPage: boolean): EditResult {
    const s = this.ds(id), d = s.doc.dict(s.pages[page])!, pb = pageBoxOf(s.doc, d), rot = rotationOf(s.doc, d), q = this.parse(s, page), as = listAnnots(s.doc, d).filter((a) => annots.includes(a.id));
    const all = [...items.map((i) => ({ i, a: -1, v: toView(pb, rot, itemBox(q.c, q.items[i])) })), ...as.map((a) => ({ i: -1, a: a.id, v: toView(pb, rot, a.box) }))];
    const [w, h] = rot % 180 ? [pb[3] - pb[1], pb[2] - pb[0]] : [pb[2] - pb[0], pb[3] - pb[1]], ref: Box = toPage || all.length < 2 ? [0, 0, w, h] : union(all.map((x) => x.v));
    const n = /^(left|center|right|across)$/.test(how) ? 0 : 1, by = new Map<(typeof all)[number], number>();
    if (how === 'across' || how === 'down') {
      const line = [...all].sort((x, y) => x.v[n] + x.v[n + 2] - y.v[n] - y.v[n + 2]), gap = (ref[n + 2] - ref[n] - line.reduce((t, x) => t + x.v[n + 2] - x.v[n], 0)) / (line.length - 1);
      if (line.length < 2) throw new Error('Select two or more objects to space them evenly.');
      let at = ref[n];
      for (const x of line) { by.set(x, at - x.v[n]); at += x.v[n + 2] - x.v[n] + gap; }
    } else for (const x of all) by.set(x, how === 'left' || how === 'top' ? ref[n] - x.v[n] : how === 'right' || how === 'bottom' ? ref[n + 2] - x.v[n + 2] : (ref[n] + ref[n + 2] - x.v[n] - x.v[n + 2]) / 2);
    const o = fromView(pb, rot, 0, 0), move = (x: (typeof all)[number]): Mat => { const p = fromView(pb, rot, n ? 0 : by.get(x)!, n ? by.get(x)! : 0); return [1, 0, 0, 1, p[0] - o[0], p[1] - o[1]]; };
    const far = all.filter((x) => Math.abs(by.get(x)!) > 1e-3);
    if (!far.length) return { info: this.info(s) };
    const marks = () => { for (const x of far) if (x.a >= 0) updateAnnot(s.doc, as.find((a) => a.id === x.a)!, { T: move(x) }); };
    if (far.every((x) => x.i < 0)) return this.annotTx(s, page, marks);
    // All that are selected are written again, so that they stay selected.
    return this.editPage(id, page, (pe, q) => { marks(); const T = new Map(all.filter((x) => x.i >= 0).map((x) => [q.items[x.i], Math.abs(by.get(x)!) > 1e-3 ? move(x) : IDENT])); return rewrite(q.c, [...T.keys()], (it) => emitItem(q.c, it, T.get(it)!, {}, pe), 'same'); });
  }
  /** Break a grouped form apart into directly editable objects. */
  ungroup(id: number, page: number, item: number) {
    return this.editPage(id, page, (pe, q) => {
      const it = q.items[item], o = q.c.objs[it.objs[0]], { doc } = pe;
      const f = doc.get(doc.dict(q.res?.get('XObject'))?.get(o.name!));
      if (o.type !== 'form' || !(f instanceof Stream)) throw new Error('This object isn’t a group.');
      if (o.st.ca < 1 || o.st.CA < 1) throw new Error('This group has transparency applied to it as a whole, so it can’t be split.');
      const bb = doc.nums(f.dict.get('BBox')), mt = doc.nums(f.dict.get('Matrix'));
      const res = doc.dict(f.dict.get('Resources')) ?? q.res;
      const body = inlineContent(doc.data(f), res, doc, pe, (x) => x, mul(mt.length === 6 ? (mt as unknown as Mat) : IDENT, o.st.ctm));
      const head = `${mt.length === 6 ? mt.join(' ') + ' cm\n' : ''}${bb.length === 4 && !f.dict.has('PEdBox') ? `${bb[0]} ${bb[1]} ${bb[2] - bb[0]} ${bb[3] - bb[1]} re W n\n` : ''}`;
      const probe = parseContent(doc, latin1(body), pe.res, [-1e6, -1e6, 1e6, 1e6]);
      if (!probe.objs.length) throw new Error('This group is empty.');
      const bal = probe.badQ.length ? (() => { const d = latin1(body); for (const p of probe.badQ) d[p] = 32; return d; })() : latin1(body);
      const txt = Array.from({ length: Math.ceil(bal.length / 8192) }, (_, i) => String.fromCharCode(...bal.subarray(i * 8192, (i + 1) * 8192))).join('');
      const oc = f.dict.get('OC'), on = oc ? `/OC /${pe.add('Properties', 'PEl', oc)} BDC\n` : '';
      return rewrite(q.c, [it], () => on + emitItem(q.c, it, IDENT).replace(/\/\S+\s+Do\s*\nQ\n$/, () => `${head}${txt}\n${'Q '.repeat(probe.open)}\nQ\n`) + (on && 'EMC\n'), 'same', () => probe.objs.length);
    });
  }

  // ---- text editing session
  private async need(keys: string[], quick = false) {
    await Promise.all([...new Set(keys)].filter((k) => !this.faces.has(k)).map(async (k) => { this.faces.set(k, new TTF(await this.fetchFace(k, quick))); }));
  }
  addUserFont(bytes: Uint8Array): { key: string; label: string } {
    const t = new TTF(bytes), label = t.family + (t.bold ? ' Bold' : '') + (t.italic ? ' Italic' : '');
    let key = `user:${t.psName}`;
    // Another font by the same name mustn't take the place of one that text already uses.
    for (let o; (o = this.faces.get(key)) && (o.b.length !== bytes.length || o.b.some((x, i) => x !== bytes[i]));) key += '+';
    this.faces.set(key, t); this.userFonts.set(key, label);
    return { key, label };
  }
  private async prep(b: Block, text = '') {
    const keys = b.styles.flatMap((s) => (s.face ? [s.face] : []));
    const odd = /[^\x20-\x7e\n]/.test(text);
    for (const s of b.styles) if (text) {
      const f = fallbackFace(s);
      // The look-alike for a font of the document can be out of reach. One that is always there does then.
      const got = !!s.face || (await this.need([f], true).then(() => true, () => false));
      keys.push(...(got ? [f] : []), ...(odd || !got || f.startsWith('user:') ? standIns(f) : []));
    }
    await this.need(keys);
  }
  /** How wide a line can get before it leaves the page. */
  private limitOf(s: DocState, page: Ref, { m, align, lines }: Block) {
    // Text that already goes farther than that isn't wrapped until it grows.
    const now = Math.max(40, ...lines.map((l) => l.xs[l.xs.length - 1] - (align === 1 || align === 2 ? l.xs[0] : 0)));
    const b = pageBoxOf(s.doc, s.doc.dict(page)!), len = Math.hypot(m[0], m[1]) || 1;
    const room = (k: 1 | -1) => {
      let t = Infinity;
      for (const [d, o, lo, hi] of [[(k * m[0]) / len, m[4], b[0], b[2]], [(k * m[1]) / len, m[5], b[1], b[3]]]) if (Math.abs(d) > 1e-6) t = Math.min(t, ((d > 0 ? hi : lo) - o) / d);
      return t - 6;
    };
    // Centered lines grow both ways and right-aligned ones backward.
    return Math.max(now, align === 1 ? 2 * Math.min(room(1), room(-1)) : room(align === 2 ? -1 : 1));
  }
  private clone(b: Block): Block { return { ...b, chars: b.chars.map((c) => ({ ...c })), styles: b.styles.map((s) => ({ ...s })), lines: b.lines.slice() }; }
  private miniFor(s: DocState, page: number, whole: boolean): DocState {
    this.supply(s, page);
    const src = s.doc.dict(s.pages[page])!, m = new DocState(0, new Doc(blank()), s), take = importer(s.doc, m.doc);
    const pg = m.pages[0], d: Dict = new Map([['Type', N('Page')], ['Parent', new Ref(2)]] as [string, Obj][]);
    for (const k of ['MediaBox', 'CropBox', 'Rotate']) { const v = inherited(s.doc, src, k); if (v !== undefined) d.set(k, take(s.doc.get(v))); }
    d.set('Resources', whole ? take(s.doc.get(inherited(s.doc, src, 'Resources')) ?? new Map()) : new Map());
    if (whole) {
      const an = s.doc.arr(src.get('Annots'));
      if (an.length) d.set('Annots', an.map(take));
      const cat = s.doc.dict(s.doc.root)!, nc: Dict = new Map([['Type', N('Catalog')], ['Pages', new Ref(2)]] as [string, Obj][]);
      if (cat.has('OCProperties')) nc.set('OCProperties', take(s.doc.get(cat.get('OCProperties'))));
      if (cat.has('AcroForm')) nc.set('AcroForm', take(s.doc.get(cat.get('AcroForm'))));
      m.doc.put(m.doc.root, nc);
    }
    m.doc.put(pg, d);
    m.doc.commit();
    return m;
  }
  async textBegin(id: number, page: number, item: number | null, scale: number, fresh?: { m: Mat; width: number; style: TextStyle }): Promise<TextState> {
    this.textCancel();
    const s = this.ds(id), q = this.parse(s, page);
    let b: Block, it: Item | null = null;
    if (item !== null) {
      it = q.items[item];
      if (!it?.block?.chars.length) throw new Error('This text can’t be edited.');
      b = this.clone(it.block);
    } else {
      const st = fresh!.style, fam = st.family.startsWith('doc:') ? 'arimo' : st.family;
      const face = faceKey(fam, st.bold, st.italic), c = st.rgb.map((v) => +v.toFixed(4)).join(' ');
      b = { runs: [], m: fresh!.m, chars: [], styles: [{ res: '', font: null, face, size: st.size, hs: 1, skew: 0, rise: 0, ls: 0, state: `${c} rg\n`, rgb: st.rgb, tr: 0, base: -1, under: st.under }], width: fresh!.width, align: 0, leading: st.size * 1.2, lines: [], box: [0, 0, 0, 0], hidden: false, oc: '' };
    }
    await this.prep(b, 'a');
    // Previews use a tiny document holding just what this block needs.
    const mini = this.miniFor(s, page, false), take = importer(s.doc, mini.doc), pg = new Map(mini.doc.dict(mini.pages[0])!), res: Dict = new Map();
    const fd = s.doc.dict(q.res?.get('Font')), nf: Dict = new Map();
    for (const x of b.styles) if (x.res && fd?.has(x.res)) nf.set(x.res, take(fd.get(x.res)!));
    res.set('Font', nf);
    const used = b.styles.map((x) => x.state).join('');
    for (const k of ['ExtGState', 'ColorSpace', 'Pattern']) {
      const v = s.doc.dict(q.res?.get(k)), o: Dict = new Map();
      if (v) for (const [n, x] of v) if (used.includes('/' + n)) o.set(n, take(x));
      if (o.size) res.set(k, o);
    }
    pg.set('Resources', res);
    mini.doc.put(mini.pages[0], pg);
    mini.doc.commit();
    const limit = this.limitOf(s, s.pages[page], b);
    if (item === null) layout(b, limit);
    this.session = { ds: s, page, ref: s.pages[page], item: it, b, limit, pending: null, dirty: false, hist: [], hi: 0, mini, scale };
    this.snapshot();
    return this.textState(0);
  }
  private snapshot() {
    const x = this.session!, { b } = x;
    x.hist.length = x.hist.length ? x.hi + 1 : 0;
    x.hist.push({ chars: b.chars.map((c) => ({ ...c })), m: b.m, width: b.width, align: b.align, leading: b.leading, leads: b.leads, limit: x.limit });
    x.hi = x.hist.length - 1;
  }
  private textState(subs: number): TextState {
    const x = this.session!, { b, mini } = x;
    const pe = new PageEdit(mini.doc, mini.pages[0], mini.embeds);
    pe.setData(latin1(writeBlock(b, (st, g) => pe.font(st, (k) => this.faces.get(k), g))));
    mini.doc.commit();
    const st: TextState = {
      chars: b.chars.map((c) => c.u), cs: b.chars.map((c) => c.s), lines: b.lines, m: b.m, styles: b.styles.map((q) => this.styleInfo(b.styles[q.base] ?? q)),
      pending: x.pending !== null ? this.styleInfo(b.styles[x.pending]) : null, align: b.align, leading: b.leading, width: b.width, box: b.box, subs,
    };
    if (b.chars.length) {
      // Region in device pixels of the displayed (rotated) page, padded for overhang.
      const d = mini.doc.dict(mini.pages[0])!, pb = pageBoxOf(mini.doc, d), rot = rotationOf(mini.doc, d), k = x.scale, pad = 2 + 0.3 * Math.max(...b.styles.map((q) => q.size));
      const bx: Box = [b.box[0] - pad, b.box[1] - pad, b.box[2] + pad, b.box[3] + pad];
      const v = toView(pb, rot, bx), pw = rot % 180 ? pb[3] - pb[1] : pb[2] - pb[0], ph = rot % 180 ? pb[2] - pb[0] : pb[3] - pb[1];
      const x0 = Math.max(0, Math.floor(v[0] * k)), y0 = Math.max(0, Math.floor(v[1] * k)), x1 = Math.min(Math.ceil(pw * k), Math.ceil(v[2] * k)), y1 = Math.min(Math.ceil(ph * k), Math.ceil(v[3] * k));
      if (x1 > x0 && y1 > y0 && (x1 - x0) * (y1 - y0) < 3e7) { st.region = { scale: k, x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; st.img = this.draw(mini, 0, st.region, { clear: true, annots: false }); }
    }
    return st;
  }
  async textOp(op: TextOp, scale?: number): Promise<TextState> {
    const x = this.session;
    if (!x) throw new Error('No text is being edited.');
    if (scale) x.scale = scale;
    const { b } = x, faces = (k: string) => this.faces.get(k);
    let subs = 0, added = 0;
    if (op.t === 'undo' || op.t === 'redo') {
      x.hi = Math.max(0, Math.min(x.hist.length - 1, x.hi + (op.t === 'undo' ? -1 : 1)));
      const h = x.hist[x.hi];
      Object.assign(b, { chars: h.chars.map((c) => ({ ...c })), m: h.m, width: h.width, align: h.align, leading: h.leading, leads: h.leads });
      x.limit = h.limit;
      x.dirty = x.hi > 0 || x.dirty;
      layout(b, x.limit);
      return this.textState(0);
    }
    if (op.t === 'ins') {
      const text = op.text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC');
      await this.prep(b, text);
      const at = Math.max(0, Math.min(op.at, b.chars.length)), del = Math.min(op.del, b.chars.length - at);
      const near = b.chars[at - 1]?.u !== '\n' ? b.chars[at - 1] ?? b.chars[at] : b.chars[at] ?? b.chars[at - 1];
      const si = x.pending ?? (del ? b.chars[at].s : near?.s ?? 0), pi = near?.pi ?? { a: 0, b: 0 }, { dv, first } = b.chars[at] ?? {};
      const seg = graphemes(text);
      const ins = seg.flatMap((u) => ([...u].length > 1 && !b.styles[si].font?.encode(u) ? [...u] : [u])).map((u) => { const c = makeChar(b, u, si, faces, pi); if (c.sub) subs++; if (c.none) lost.add(u); delete c.sub; delete c.none; return c as Ch; });
      const rest = b.chars.splice(at);
      for (const c of [...ins, ...rest.slice(del)]) b.chars.push(c);
      added = ins.length;
      if (dv !== undefined && b.chars[at]) Object.assign(b.chars[at], { dv, first });
      if (ins.length) x.pending = null;
    } else if (op.t === 'fmt') {
      const { patch } = op, map = new Map<number, number>();
      const conv = (i: number) => {
        if (b.styles[i].base >= 0) i = b.styles[i].base;
        if (!map.has(i)) map.set(i, addStyle(b, this.patchStyle(b.styles[i], patch, x, basic)));
        return map.get(i)!;
      };
      const fam = patch.family && !patch.family.startsWith('doc:') ? patch.family : null;
      let basic = false;
      const want = () => b.styles.map((q) => this.patchStyle(q, patch, x, basic).face).filter(Boolean);
      // Bold and italic can do with a font that is always there. One that was asked for can't.
      try { await this.need(want(), !fam); } catch (e) { if (fam) throw e; basic = true; await this.need(want()); }
      await this.prep(b, 'a');
      if (op.a >= op.b) x.pending = conv(x.pending ?? b.chars[op.a - 1]?.s ?? b.chars[op.a]?.s ?? 0);
      else {
        const metrics = !!(patch.family || patch.size || patch.bold !== undefined || patch.italic !== undefined);
        if (metrics) { for (const c of b.chars.slice(op.a, op.b)) c.n = undefined; await this.prep(b, b.chars.slice(op.a, op.b).map((c) => c.u).join('')); }
        const s0 = b.styles[b.chars[0].s].size;
        for (let i = op.a; i < op.b; i++) {
          const c = b.chars[i], from = b.styles[c.s], s = conv(c.s), to = b.styles[s];
          if (c.u !== '\n' && (to.res !== from.res || to.face !== from.face)) { const n = makeChar(b, c.u, s, faces, c.pi); if (n.sub) subs++; if (n.none) lost.add(c.u); c.code = n.code; c.len = n.len; c.s = n.s; c.gw = n.gw; c.ex *= c.u === ' ' ? (to.size * to.hs) / (from.size * from.hs) : 0; }
          else { c.ex *= (to.size * to.hs) / (from.size * from.hs); c.s = s; }
        }
        if (patch.size && op.a === 0 && op.b >= b.chars.length) { const k = patch.size / s0; b.leading *= k; b.leads = b.leads?.map((v) => v && v * k); for (const c of b.chars) if (c.dv) c.dv *= k; }
        else if (patch.size) for (const l of b.lines) if (l.s < op.b && l.e > op.a) b.chars[l.s].dv = undefined;
      }
    } else if (op.t === 'para') {
      if (op.leading) { b.leading = op.leading; b.leads = undefined; for (const c of b.chars) c.dv = undefined; }
      if (op.align !== undefined && op.align !== b.align) {
        const x0 = Math.min(...b.lines.map((l) => l.xs[0])), x1 = Math.max(...b.lines.map((l) => l.xs[l.xs.length - 1]));
        b.align = op.align;
        if (!b.width) {
          // Without a box, lines are placed from their start, middle or end. Keep them where they are, and free to grow.
          b.m = mul([1, 0, 0, 1, op.align === 1 ? (x0 + x1) / 2 : op.align === 2 ? x1 : x0, 0], b.m);
          if (x.ds.doc.dict(x.ref)) x.limit = this.limitOf(x.ds, x.ref, b);
        }
        loosen(b);
        const z = { a: 0, b: 0 };
        for (const c of b.chars) c.pi = z;
      }
      if (op.width) {
        // Measured from where the text starts, which for centered and right-aligned text isn't where its box does.
        const w = Math.max(op.width, b.styles[0].size), x0 = Math.min(...b.lines.map((l) => l.xs[0])), boxed = b.align === 1 || b.align === 2;
        if (boxed) b.m = mul([1, 0, 0, 1, x0, 0], b.m);
        b.width = boxed ? w : w + x0;
        loosen(b, true);
      }
    } else { return this.textState(0); }
    x.dirty = true;
    layout(b, x.limit);
    this.snapshot();
    return { ...this.textState(subs), added };
  }
  private patchStyle(s: Style, p: Partial<TextStyle>, x: Session, basic = false): Style {
    const n: Style = { ...s, base: -1 };
    if (p.size) { n.size = p.size; n.ls *= p.size / s.size; }
    if (p.under !== undefined) n.under = p.under;
    if (p.rgb) { n.rgb = p.rgb; const c = p.rgb.map((v) => +v.toFixed(4)).join(' '); n.state = s.state.replace(/^[\d.]+ [\d.]+ [\d.]+ (rg|RG)\n/gm, '') + `${c} rg\n${s.tr === 1 || s.tr === 2 ? c + ' RG\n' : ''}`; }
    if (p.family?.startsWith('doc:')) {
      const res = p.family.slice(4), at = x.ds.pages.findIndex((r) => r.num === x.ref.num), q = at < 0 ? null : this.parse(x.ds, at), f = q?.c.fonts.get(res);
      if (f) {
        n.res = res; n.font = f; n.face = '';
        const pe = new PageEdit(x.mini.doc, x.mini.pages[0], x.mini.embeds), fd: Dict = new Map(x.mini.doc.dict(pe.res.get('Font')) ?? []);
        if (!fd.has(res)) { const src = x.ds.doc.dict(q!.res?.get('Font'))?.get(res); fd.set(res, importer(x.ds.doc, x.mini.doc)(src ?? null)); }
        pe.res.set('Font', fd);
        x.mini.doc.commit();
      }
    } else if (p.family || p.bold !== undefined || p.italic !== undefined) {
      const cur = this.styleInfo(s), fam = p.family ?? (s.face ? cur.family : s.font ? familyFor(s.font) : 'arimo'), bold = p.bold ?? cur.bold, italic = p.italic ?? cur.italic, own = familyOf(fam);
      // A look-alike that isn't there, or that has no bold, is replaced by a plainer one.
      n.face = faceKey(!p.family && own && (basic || (!s.face && p.bold && !own.has.includes('b'))) ? plainer(own) : fam, bold, italic); n.res = ''; n.font = null;
      // A font without an italic is slanted.
      n.skew = !italic || /italic$/.test(n.face) ? 0 : s.skew || 0.21;
    }
    return n;
  }
  private textEnd() { if (this.session) this.dispose(this.session.mini); this.session = null; }
  textCancel() { this.textEnd(); lost.clear(); }
  textCommit(): EditResult | null {
    const x = this.session;
    if (!x) return null;
    this.textEnd();
    const w = this.textWriter(x);
    return w && this.editPage(x.ds.id, w.page, w.f);
  }
  /** Writes the text being edited into its page. */
  private textWriter(x: Session): { page: number; f: Change } | null {
    const { b, ds } = x, empty = !b.chars.some((c) => c.u.trim());
    // Pages may have been added, moved or deleted while the text was open.
    const page = ds.pages.findIndex((r) => r.num === x.ref.num);
    if (page < 0 || !x.dirty || (empty && !x.item)) return null;
    return { page, f: (pe, q) => {
      const ops = empty ? '' : writeBlock(b, (st, g) => pe.font(st, (k) => this.faces.get(k), g));
      const n = (ops.match(/\]TJ\n/g) ?? []).length + (ops.match(/ l f\n/g) ?? []).length;
      if (!x.item) return this.append(q, ops, n);
      // Objects may have been added or removed below the text while it was open.
      const was = x.item, same = (i: Item) => !!i.block && plain(i.block) === plain(was.block!) && i.block.m.every((v, k) => Math.abs(v - was.block!.m[k]) < 0.01);
      const now = q.items.find((i) => i.objs[0] === was.objs[0] && same(i)) ?? q.items.find(same);
      if (!now) throw new Error('This text was changed or removed while it was being edited, so the edit wasn’t applied.');
      return rewrite(q.c, [now], empty ? null : () => ops, 'same', () => n, true);
    } };
  }
  /** Format whole blocks without opening an editor. */
  async formatBlocks(id: number, page: number, items: number[], ops: TextOp[]): Promise<EditResult> {
    const { doc } = this.ds(id), from = doc.vi;
    let r: EditResult = { info: this.info(id) }, sel = items.slice(), miss = '';
    try { for (let i = 0; i < sel.length; i++) {
      await this.textBegin(id, page, sel[i], 0.01);
      for (const o of ops) await this.textOp(o.t === 'fmt' ? { ...o, a: 0, b: this.session!.b.chars.length } : o);
      const before = this.parse(this.ds(id), page).items.length, x = this.textCommit();
      if (x) { r = x; miss = both(miss, x.lost); const d = this.parse(this.ds(id), page).items.length - before; if (d) { const was = sel[i]; sel = sel.map((v) => (v > was ? v + d : v)); } sel[i] = x.sel?.items[0] ?? sel[i]; }
    } } catch (e) {
      // All of them or none.
      this.textCancel();
      while (doc.vi > from) this.undo(id);
      doc.dropRedo();
      throw e;
    }
    this.join(doc, from);
    return { ...r, info: this.info(id), sel: { page, items: sel }, ...(miss && { lost: miss }) };
  }

  // ---- live previews
  /** The page without the given objects, and those objects on their own. */
  lift(id: number, page: number, items: number[], annots: number[], bg: Region, fg: Region | null): { bg: Bitmap; fg?: Bitmap } {
    const s = this.ds(id), q = this.parse(s, page), key = `${id}:${s.pages[page].num}:${q.rev}`;
    if (this.dragMini?.key !== key) { if (this.dragMini) this.dispose(this.dragMini.ds); this.dragMini = { key, ds: this.miniFor(s, page, true) }; }
    const m = this.dragMini.ds, its = items.map((i) => q.items[i]);
    const pe = new PageEdit(m.doc, m.pages[0], m.embeds);
    pe.setData(its.length ? rewrite(q.c, its, null, 'same').data : q.c.data);
    if (annots.length) {
      // Same order as the source page, so match by position.
      const src = s.doc.arr(s.doc.dict(s.pages[page])!.get('Annots')), dst = m.doc.arr(pe.page.get('Annots'));
      pe.page.set('Annots', dst.filter((_, i) => !(src[i] instanceof Ref && annots.includes((src[i] as Ref).num))));
    }
    m.doc.commit();
    const out: { bg: Bitmap; fg?: Bitmap } = { bg: this.draw(m, 0, bg) };
    m.doc.undo();
    if (fg && its.length) {
      const p2 = new PageEdit(m.doc, m.pages[0], m.embeds);
      p2.page.delete('Annots');
      p2.setData(latin1(its.slice().sort((a, b) => a.at - b.at).map((i) => emitItem(q.c, i, IDENT)).join('')));
      m.doc.commit();
      out.fg = this.draw(m, 0, fg, { clear: true, annots: false });
      m.doc.undo();
    }
    return out;
  }

  // ---- comments
  private annotTx(s: DocState, page: number, f: (pe: PageEdit) => void): EditResult {
    const ref = s.pages[page];
    return this.tx(s, [ref.num], () => { const pe = new PageEdit(s.doc, ref, s.embeds); f(pe); });
  }
  private kit(s: DocState): Kit { return { embeds: s.embeds, faces: (k) => this.faces.get(k) }; }
  async addAnnot(id: number, page: number, spec: AnnotSpec): Promise<EditResult> {
    if (spec.free) await this.need(facesFor(spec.text ?? '', freeFace(spec.free)));
    const s = this.ds(id);
    let n = 0;
    const r = this.annotTx(s, page, (pe) => { n = addAnnot(s.doc, pe.page, pe.ref, spec, this.kit(s)).num; });
    return { ...r, annot: n };
  }
  /** Puts a stamp on the page: words in a frame, or a picture. */
  async addStamp(id: number, page: number, o: Omit<StampLook, 'image'>, author: string, im?: ImageData2): Promise<EditResult> {
    if (!im) await this.need([...facesFor(o.text, stampFaces[0]), ...facesFor(o.sub ?? '', stampFaces[1])]);
    const s = this.ds(id);
    let n = 0;
    const r = this.annotTx(s, page, (pe) => {
      const stamp = { ...o, image: im && { ref: addPicture(s.doc, im), w: im.w, h: im.h } };
      n = addAnnot(s.doc, pe.page, pe.ref, { type: 'Stamp', geo: [], color: o.color, fill: null, width: 0, alpha: 1, text: [o.text, o.sub].filter(Boolean).join('\n'), author, stamp }, this.kit(s)).num;
    });
    return { ...r, annot: n };
  }
  async updateAnnots(id: number, page: number, ids: number[], ch: AnnotChange): Promise<EditResult> {
    const s = this.ds(id), of = (p: Dict) => listAnnots(s.doc, p).filter((a) => ids.includes(a.id)).map((a) => {
      // A font the user loaded is only there until they leave.
      if (a.free?.family.startsWith('user:') && !this.faces.has(a.free.family)) a.free.family = 'arimo';
      return a;
    });
    await this.need(of(s.doc.dict(s.pages[page])!).flatMap((a) => (a.free ? [...facesFor(a.text, freeFace(a.free)), ...facesFor(ch.text ?? a.text, freeFace({ ...a.free, ...ch.free }))] : [])));
    return this.annotTx(s, page, (pe) => { for (const a of of(pe.page)) updateAnnot(s.doc, a, ch, this.kit(s)); });
  }

  comments(id: number): { page: number; annots: AnnotInfo[] }[] {
    const s = this.ds(id);
    return s.pages.map((r, page) => ({ page, annots: listAnnots(s.doc, s.doc.dict(r)!) })).filter((x) => x.annots.length);
  }

  // ---- forms
  fields(id: number, pid: number): { rev: number; fields: Field[] } { const s = this.ds(id), i = this.indexOf(id, pid); return { rev: s.rev.get(pid) ?? 0, fields: listFields(s.doc, s.doc.dict(s.pages[i])!) }; }
  /** The faces for drawing what the fields of a form hold. */
  private looksFor(s: DocState) { return hasForm(s.doc) ? formFaces(s.doc, s.pages).flatMap((f) => facesFor('é', f)) : []; }
  private formCtx(s: DocState) { return { doc: s.doc, embeds: s.embeds, faces: (k: string) => this.faces.get(k) }; }
  /** Fills in the field that `widget` shows: words, the state of a box or button, or the choices of a list. */
  private fieldFaces(s: DocState, widget: number, value: string | string[]) {
    if (!s.doc.dict(new Ref(widget))) return [];
    return [...faceOf(s.doc, new Ref(widget)).flatMap((f) => facesFor([value].flat().join('') + choices(s.doc, new Ref(widget)), f)), ...(s.doc.dict(s.doc.dict(s.doc.root)?.get('AcroForm'))?.has('CO') ? formFaces(s.doc, s.pages) : [])];
  }
  async fillField(id: number, widget: number, value: string | string[]): Promise<EditResult> {
    const s = this.ds(id);
    await this.need(this.fieldFaces(s, widget, value));
    const touched: number[] = [];
    return this.tx(s, touched, () => { touched.push(...fillField(this.formCtx(s), s.pages, widget, value)); });
  }
  async clearForm(id: number): Promise<EditResult> {
    const s = this.ds(id);
    await this.need(formFaces(s.doc, s.pages).flatMap((f) => facesFor('é', f)));
    return this.tx(s, null, () => clearFields(this.formCtx(s), s.pages));
  }
  /** Makes what is filled in part of the pages, so that nobody can change it as a form any more. */
  async flattenForm(id: number): Promise<EditResult> {
    const s = this.ds(id), { doc } = s, on = s.pages.map((r, i) => ({ r, i, has: doc.arr(doc.dict(r)!.get('Annots')).some((a) => doc.name(doc.dict(a)?.get('Subtype')) === 'Widget') })).filter((x) => x.has);
    await this.need(formFaces(doc, s.pages).flatMap((f) => facesFor('é', f)));
    const parsed = on.map((x) => this.parse(s, x.i));
    return this.tx(s, on.map((x) => x.r.num), () => {
      drawMissing(this.formCtx(s), s.pages);
      on.forEach(({ r }, i) => {
        const looks = fieldLooks(doc, doc.dict(r)!), pe = new PageEdit(doc, r, s.embeds);
        let ops = '';
        for (const { ap, m, oc } of looks) {
          const draw = `q\n${m.map((v) => +v.toFixed(5)).join(' ')} cm\n/${pe.add('XObject', 'PEw', ap)} Do\nQ\n`;
          ops += oc instanceof Ref ? `/OC /${pe.add('Properties', 'PEo', oc)} BDC\n${draw}EMC\n` : draw;
        }
        if (ops) pe.setData(this.append(parsed[i], ops, looks.length).data);
        const rest = doc.arr(pe.page.get('Annots')).filter((a) => doc.name(doc.dict(a)?.get('Subtype')) !== 'Widget');
        if (rest.length) pe.page.set('Annots', rest); else pe.page.delete('Annots');
      });
      const cat: Dict = new Map(doc.dict(doc.root)!);
      cat.delete('AcroForm'); doc.put(doc.root, cat);
    });
  }

  // ---- redaction
  /** Counts the areas marked on a page, which only changes along with the page. */
  private marksOn(s: DocState, r: Ref): number {
    const rev = s.rev.get(r.num) ?? 0, hit = s.marks.get(r.num);
    if (hit?.rev === rev) return hit.n;
    const n = listAnnots(s.doc, s.doc.dict(r)!).filter((a) => a.type === 'Redact').length;
    s.marks.set(r.num, { rev, n });
    return n;
  }
  /** Draws a picture on its own at `w` by `h` pixels, which gives them whatever format it is in. */
  private alone(doc: Doc, f: Stream | null, body: Uint8Array, res: Dict | null, w: number, h: number, box: Mat | null, before: string, T: Mat, use: (data: Uint8ClampedArray, at: number) => void) {
    const m = new DocState(0, new Doc(blank())), pe = new PageEdit(m.doc, m.pages[0], new Map()), take = importer(doc, m.doc);
    try {
      let ops: string;
      if (f) {
        const d: Dict = new Map(f.dict);
        for (const x of ['OC', 'Interpolate', 'Metadata', 'Alternates', 'OPI', 'StructParent']) d.delete(x);
        ops = `/${pe.add('XObject', 'I', m.doc.add(take(new Stream(d, f.raw))))} Do`;
      } else {
        const cs = res?.get('ColorSpace');
        if (cs !== undefined && !box) pe.res.set('ColorSpace', take(doc.get(cs)));
        ops = inlineContent(body, res, doc, pe, take, box);
      }
      pe.page.set('MediaBox', [0, 0, w, h]);
      pe.setData(latin1(`q ${before}${T.map(num).join(' ')} cm\n${ops}\nQ\n`));
      m.doc.commit();
      const band = Math.max(1, Math.floor(8e6 / w));
      for (let y = 0; y < h; y += band) use(this.draw(m, 0, { scale: 1, x: 0, y, w, h: Math.min(band, h - y) }, { annots: false, clear: true }).data, y * w);
    } finally { this.dispose(m); }
  }
  /** A picture with the parts under `areas` painted over, or null if it can't be read, in which case it has to go altogether. */
  private async paintOver(s: DocState, o: PObj, body: Uint8Array, res: Dict | null, areas: Area[], fills: RGB[], box?: Box): Promise<Picture | null> {
    const { doc } = s, f = box || o.name === undefined ? null : doc.get(doc.dict(res?.get('XObject'))?.get(o.name)), src = box ? new Map() as Dict : f instanceof Stream ? f.dict : inlineDict(body);
    if (!src) return null;
    const both = [src, doc.dict(src.get('SMask')), doc.dict(src.get('Mask'))].filter((d): d is Dict => !!d), dim = (k: string, l: string) => Math.max(...both.map((d) => doc.num(d.get(k) ?? d.get(l))));
    const stencil = doc.get(src.get('ImageMask') ?? src.get('IM')) === true, from = JSON.stringify([src.get('Filter') ?? src.get('F')].flat().map((x) => (x instanceof Ref ? doc.arr(x).map((y) => doc.name(y)).join() || doc.name(x) : doc.name(x))));
    const sharp = box ? Math.min(6, Math.sqrt(8e6 / ((box[2] - box[0]) * (box[3] - box[1])))) : 0;
    let w = box ? Math.ceil((box[2] - box[0]) * sharp) : dim('Width', 'W'), h = box ? Math.ceil((box[3] - box[1]) * sharp) : dim('Height', 'H');
    if (!(w > 0 && h > 0)) return null;
    if (!box) {
      // A few pixels can be stretched over the whole page, where a mark that only touches them would take them all.
      const c = o.st.ctm, more = (n: number, len: number) => (len > n * 1.01 ? Math.min(400, Math.ceil((2 * len) / n)) : 1), kx = more(w, Math.hypot(c[0], c[1])), ky = more(h, Math.hypot(c[2], c[3])), t = Math.min(1, Math.sqrt(16e6 / (w * h * kx * ky)));
      if (kx * ky > 1) { w = Math.max(w, Math.round(w * kx * t)); h = Math.max(h, Math.round(h * ky * t)); }
    }
    const k = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
    w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    /** To the picture's own pixels, counted from the bottom. */
    const T: Mat = box ? [w / (box[2] - box[0]), 0, 0, h / (box[3] - box[1]), (-box[0] * w) / (box[2] - box[0]), (-box[1] * h) / (box[3] - box[1])] : [w, 0, 0, h, 0, 0];
    const rgb = stencil ? null : new Uint8Array(w * h * 3), alpha = new Uint8Array(w * h);
    this.alone(doc, f instanceof Stream ? f : null, body, res, w, h, box ? T : null, '', T, (data, at) => {
      for (let i = 0, p = at; i < data.length; i += 4, p++) {
        alpha[p] = data[i + 3];
        if (rgb) { rgb[p * 3] = data[i]; rgb[p * 3 + 1] = data[i + 1]; rgb[p * 3 + 2] = data[i + 2]; }
      }
    });
    let gray = true, bits = true, clear = false;
    const to = mul(box ? T : mul(inv(o.st.ctm), T), [1, 0, 0, -1, 0, h]), ink = fills.map((f) => f.map((v) => Math.round(v * 255)));
    areas.forEach((a, i) => rowsUnder(areaOf(a.map(([x, y]) => apply(to, x, y))), w, h, (y, x0, x1) => {
      for (let p = y * w + x0; p < y * w + x1; p++) { alpha[p] = 0; if (rgb) rgb.set(ink[i], p * 3); }
    }));
    const base = { Type: N('XObject'), Subtype: N('Image'), Width: w, Height: h, OC: f instanceof Stream ? f.dict.get('OC') : undefined };
    const pack = (v: (p: number) => boolean) => { const line = (w + 7) >> 3, out = new Uint8Array(line * h); for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) if (v(p)) out[y * line + (x >> 3)] |= 128 >> (x & 7); return out; };
    if (!rgb) return { dict: dict({ ...base, ImageMask: true, BitsPerComponent: 1 }), data: pack((p) => alpha[p] < 128) };
    for (let p = 0, i = 0; p < alpha.length; p++, i += 3) {
      if (alpha[p] < 255) clear = true;
      if (rgb[i] !== rgb[i + 1] || rgb[i] !== rgb[i + 2]) { gray = bits = false; } else if (rgb[i] && rgb[i] !== 255) bits = false;
    }
    // What was painted over is only see-through if other parts are. Otherwise it's a hole that nobody asked for.
    if (clear) { clear = false; const under = new Uint8Array(w * h); for (const a of areas) rowsUnder(areaOf(a.map(([x, y]) => apply(to, x, y))), w, h, (y, x0, x1) => under.fill(1, y * w + x0, y * w + x1)); for (let p = 0; p < alpha.length && !clear; p++) if (alpha[p] < 255 && !under[p]) clear = true; }
    const mask = clear ? { dict: dict({ Type: N('XObject'), Subtype: N('Image'), Width: w, Height: h, BitsPerComponent: 8, ColorSpace: N('DeviceGray') }), data: alpha } : undefined;
    if (bits) return { dict: dict({ ...base, BitsPerComponent: 1, ColorSpace: N('DeviceGray') }), data: pack((p) => rgb[p * 3] > 0), mask };
    const jpeg = /DCT|JPX/.test(from) ? await this.jpeg?.(rgb, w, h, 0.92).catch(() => null) : null;
    if (jpeg) return { dict: dict({ ...base, BitsPerComponent: 8, ColorSpace: N('DeviceRGB'), Filter: N('DCTDecode') }), data: jpeg, mask };
    return { dict: dict({ ...base, BitsPerComponent: 8, ColorSpace: N(gray ? 'DeviceGray' : 'DeviceRGB') }), data: gray ? rgb.filter((_, i) => i % 3 === 0) : rgb, mask };
  }
  /**
   * Removes everything under the areas marked for it: letters, parts of lines and shapes, pixels,
   * comments, links and form fields, and what the document's tags say about them.
   */
  async redact(id: number, props = false): Promise<EditResult> {
    const s = this.ds(id), { doc } = s, todo: { r: Ref; q: Parsed; p: Awaited<ReturnType<typeof plan>>; areas: Area[]; marks: AnnotInfo[] }[] = [];
    for (let i = 0; i < s.pages.length; i++) {
      const r = s.pages[i];
      if (!this.marksOn(s, r)) continue;
      const marks = listAnnots(doc, doc.dict(r)!).filter((a) => a.type === 'Redact'), areas = marks.flatMap((a) => a.geo.map((g) => areaOf([[g[4], g[5]], [g[6], g[7]], [g[2], g[3]], [g[0], g[1]]]))), fills = marks.flatMap((a) => a.geo.map((): RGB => a.fill ?? [1, 1, 1]));
      if (!marks.length) continue;
      let q: Parsed;
      try { q = this.parse(s, i); } catch { throw new Error(`Page ${i + 1} is built in a way that can’t be redacted safely. Nothing was changed.`); }
      const p = await plan(doc, q.c, q.res, areas, (o, res, at, body, box) => this.paintOver(s, o, body, res, at, fills, box)).catch((e: Error) => { throw new Error(`Page ${i + 1} ${/^has /.test(e.message) ? e.message : 'is built in a way that can’t be redacted safely'}. Nothing was changed.`); });
      todo.push({ r, q, areas, marks, p });
    }
    if (!todo.length) return { info: this.info(s) };
    return this.tx(s, todo.map((x) => x.r.num), () => {
      let fields = false;
      for (const { r, areas, marks, p } of todo) {
        const pe = new PageEdit(doc, r, s.embeds);
        // Those written straight into the list are looked at like all others.
        pe.page.set('Annots', doc.arr(pe.page.get('Annots')).map((a) => (a instanceof Ref ? a : doc.add(a))));
        const gone = annotsUnder(doc, pe.page, areas), o = carryOut(p, pe);
        if (leftUnder(doc, o.data, pe.res, areas)) throw new Error(`Some text on page ${s.pages.findIndex((x) => x.num === r.num) + 1} can’t be removed safely. Nothing was changed.`);
        for (const n of gone) if (doc.name(doc.dict(new Ref(n))?.get('Subtype')) === 'Widget') fields = true;
        const lost = [...gone].map((n) => doc.dict(new Ref(n)) ?? undefined);
        for (const a of marks) gone.add(a.id);
        removeAnnots(doc, pe.page, gone, s.pages);
        dropObjects(doc, lost);
        // A little larger, or the edges of what was cut off would shine through.
        const boxes = marks.flatMap((a) => (a.fill ? [`${a.fill.map(num).join(' ')} rg\n${a.geo.map((g) => { const v = grown(areaOf([[g[4], g[5]], [g[6], g[7]], [g[2], g[3]], [g[0], g[1]]]), 0.2); return bboxed(v) ?? v.map((c, i) => `${c.map(num).join(' ')} ${i ? 'l' : 'm'} `).join('') + 'h f\n'; }).join('')}`] : [])).join('');
        pe.setData(concat([o.data, latin1(boxes ? `\nq\n${boxes}Q\n` : '\n')]));
        for (const k of ['Metadata', 'AF']) pe.page.delete(k);
        dropWording(doc, r, o.said, o.left);
      }
      if (fields) dropFields(doc);
      if (props) this.forget(doc);
    });
  }
  /** Drops the document's title, author and so on. */
  private forget(doc: Doc) {
    if (doc.dict(doc.info)) { if (doc.info instanceof Ref) doc.put(doc.info, new Map()); else doc.info = doc.add(new Map()); }
    const cat = doc.dict(doc.root)!;
    if (cat.has('Metadata') || cat.has('PieceInfo')) { const c: Dict = new Map(cat); c.delete('Metadata'); c.delete('PieceInfo'); doc.put(doc.root, c); }
  }

  // ---- pages
  movePages(id: number, idx: number[], before: number): EditResult {
    const s = this.ds(id), S = new Set(idx), mv = idx.slice().sort((a, b) => a - b).map((i) => s.pages[i]);
    const out: Ref[] = [];
    s.pages.forEach((r, i) => { if (i === before) out.push(...mv); if (!S.has(i)) out.push(r); });
    if (before >= s.pages.length) out.push(...mv);
    return this.tx(s, [], () => setPages(s.doc, out));
  }
  deletePages(id: number, idx: number[]): EditResult {
    const s = this.ds(id), S = new Set(idx), keep = s.pages.filter((_, i) => !S.has(i));
    if (!keep.length) throw new Error('A PDF needs at least one page.');
    return this.tx(s, [], () => setPages(s.doc, keep));
  }
  async duplicatePages(id: number, idx: number[]): Promise<EditResult> {
    const s = this.ds(id); await this.need(this.looksFor(s));
    const a = idx.slice().sort((x, y) => x - y), at = a[a.length - 1] + 1;
    return this.tx(s, [], () => { drawMissing(this.formCtx(s), a.map((i) => s.pages[i])); const n = importPages(s.doc, a.map((i) => s.pages[i]), s.doc); setPages(s.doc, [...s.pages.slice(0, at), ...n, ...s.pages.slice(at)]); });
  }
  insertBlank(id: number, at: number, w: number, h: number): EditResult {
    const s = this.ds(id);
    return this.tx(s, [], () => setPages(s.doc, [...s.pages.slice(0, at), newPage(s.doc, w, h), ...s.pages.slice(at)]));
  }
  /** Adds a page for each picture: of `size`, turned the way the picture is, or as large as the picture. */
  imagePages(id: number, at: number, ims: ImageData2[], o: { size: [number, number] | null; margin: number }): EditResult {
    const s = this.ds(id);
    return this.tx(s, [], () => {
      const add = ims.map((im) => {
        const m = o.margin, k = Math.min(0.75, 792 / Math.max(im.w, im.h)), wide = im.w > im.h, [a, b] = o.size ?? [0, 0];
        const [W, H] = o.size ? (wide ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)]) : [im.w * k + 2 * m, im.h * k + 2 * m].map((v) => Math.max(3, v));
        const z = o.size ? Math.min(Math.max(1, W - 2 * m) / im.w, Math.max(1, H - 2 * m) / im.h, 1) : k, w = im.w * z, h = im.h * z;
        const ref = newPage(s.doc, W, H), pe = new PageEdit(s.doc, ref, s.embeds);
        pe.setData(latin1(`q\n${[w, 0, 0, h, (W - w) / 2, (H - h) / 2].map(num).join(' ')} cm\n/${pe.add('XObject', 'PEi', addPicture(s.doc, im))} Do\nQ\n`));
        return ref;
      });
      setPages(s.doc, [...s.pages.slice(0, at), ...add, ...s.pages.slice(at)]);
    });
  }
  /** A new document with a page for each picture. It counts as changed until it is saved. */
  fromImages(ims: ImageData2[], o: { size: [number, number] | null; margin: number }): DocInfo {
    const { id } = this.create(612, 792);
    try { this.imagePages(id, 0, ims, o); return this.markSaved(this.open(this.save(id, ims.map((_, i) => i))).id, -1); } finally { this.close(id); }
  }
  async insertFile(id: number, at: number, bytes: Uint8Array, password = ''): Promise<EditResult> {
    const s = this.ds(id), o = this.ds(this.open(bytes, password).id);
    try {
      await this.need(this.looksFor(o));
      drawMissing(this.formCtx(o), o.pages);
      for (const e of o.embeds.values()) for (const [r, x] of subsetObjects(e)) o.doc.put(r, x);
      return this.tx(s, [], () => setPages(s.doc, [...s.pages.slice(0, at), ...importPages(o.doc, o.pages, s.doc), ...s.pages.slice(at)]));
    } finally { this.close(o.id); }
  }
  private eachPage(id: number, idx: number[], f: (d: Dict, doc: Doc) => void): EditResult {
    const s = this.ds(id);
    return this.tx(s, idx.map((i) => s.pages[i].num), () => { for (const i of idx) { const d: Dict = new Map(s.doc.dict(s.pages[i])!); f(d, s.doc); s.doc.put(s.pages[i], d); } });
  }
  rotatePages(id: number, idx: number[], by: number) { return this.eachPage(id, idx, (d, doc) => d.set('Rotate', (rotationOf(doc, d) + by + 360) % 360)); }
  cropPages(id: number, idx: number[], box: Box | null) {
    return this.eachPage(id, idx, (d, doc) => {
      const mb = doc.nums(inherited(doc, d, 'MediaBox'));
      const full: Box = [Math.min(mb[0], mb[2]), Math.min(mb[1], mb[3]), Math.max(mb[0], mb[2]), Math.max(mb[1], mb[3])];
      const r = box ? intersect(full, box) : full;
      // On a page of another size the box can miss altogether, which would leave nothing to see.
      if (r[2] - r[0] > 1 && r[3] - r[1] > 1) d.set('CropBox', r);
    });
  }
  /** Puts headers, footers or watermarks on pages, tagged as what they are so that they can be found again.
   *  `first` is the number of the file's first page or, if `run`, of the first page here, and the others count on from there. */
  async stamp(id: number, pages: number[], specs: StampSpec[], first = 1, run = false): Promise<EditResult> {
    const s = this.ds(id), { doc } = s, faces = (k: string) => this.faces.get(k);
    const said = (t: string, n: number) => t.replace(/\{page(?::(\d+))?\}/g, (_, d) => String(n).padStart(+(d ?? 0), '0')).replace(/\{pages\}/g, String(first + (run ? pages : s.pages).length - 1));
    const face = (o: StampSpec) => faceKey(o.family ?? 'arimo', !!o.bold, false);
    await this.need(specs.flatMap((o) => (o.text ? facesFor(o.text, face(o)) : [])));
    return this.tx(s, pages.map((i) => s.pages[i].num), () => {
      const pics = new Map<StampSpec, Ref>();
      pages.forEach((i, k) => {
        const q = this.parse(s, i), pe = new PageEdit(doc, s.pages[i], s.embeds), box = pageBoxOf(doc, pe.page), rot = rotationOf(doc, pe.page), [W, H] = rot % 180 ? [box[3] - box[1], box[2] - box[0]] : [box[2] - box[0], box[3] - box[1]];
        let under = '', over = '';
        for (const o of specs) {
          const gs = o.alpha < 1 ? `/${pe.alpha(o.alpha)} gs\n` : '', turned = turn(((rot + (o.angle ?? 0)) * Math.PI) / 180);
          /** Puts a point of the stamp's own on a spot of the page as it is shown. */
          const at = (x: number, y: number, vx: number, vy: number): Mat => { const [px, py] = fromView(box, rot, vx, vy); return mul(mul([1, 0, 0, 1, -x, -y], turned), [1, 0, 0, 1, px, py]); };
          let ops = '';
          if (o.image) {
            if (!pics.has(o)) pics.set(o, addPicture(doc, o.image));
            const w = Math.min(W * (o.width ?? 0.5), (H * 0.95 * o.image.w) / o.image.h), h = (w * o.image.h) / o.image.w;
            ops = `q\n${gs}${mul([w, 0, 0, h, 0, 0], at(w / 2, h / 2, W / 2, H / 2)).map(num).join(' ')} cm\n/${pe.add('XObject', 'PEi', pics.get(o)!)} Do\nQ\n`;
          } else if (o.text) {
            const text = said(o.text, first + (run ? k : i)), set = (size: number) => { const b = setText(text, { face: face(o), size, rgb: o.rgb, faces, m: IDENT }), l = b.lines; return { b, x0: Math.min(...l.map((v) => v.xs[0])), x1: Math.max(...l.map((v) => v.xs[v.xs.length - 1])), y0: l[l.length - 1].v + l[l.length - 1].desc, y1: l[0].v + l[0].asc, base: l[l.length - 1].v }; };
            let z = set(o.size || 100);
            if (!o.size) {
              const c = Math.abs(turned[0]), d = Math.abs(turned[1]), [u, v] = rot % 180 ? [d, c] : [c, d], w = z.x1 - z.x0, h = z.y1 - z.y0;
              z = set(Math.max(4, 100 * 0.85 * Math.min(W / Math.max(1, w * u + h * v), H / Math.max(1, w * v + h * u))));
            }
            const { b, x0, x1, y0, y1, base } = z, m = o.margin;
            b.m = o.kind === 'Watermark' ? at((x0 + x1) / 2, (y0 + y1) / 2, W / 2, H / 2) : at(o.x === 0 ? x0 : o.x === 2 ? x1 : (x0 + x1) / 2, o.kind === 'Header' ? y1 : base, o.x === 0 ? Math.max(m, 0) : o.x === 2 ? W - m : W / 2, o.kind === 'Header' ? m : H - m);
            for (const st of b.styles) st.state = gs + st.state;
            ops = writeBlock(b, (st, g) => pe.font(st, faces, g));
          }
          if (!ops) continue;
          ops = `/Artifact <</Type/Pagination/Subtype/${o.kind}>> BDC\n${ops}EMC\n`;
          if (o.behind) under += ops; else over += ops;
        }
        pe.setData(concat([latin1(under), this.append(q, over, 0).data]));
      });
    });
  }
  /** Takes headers, footers or watermarks off all pages, also those that other programs have tagged as such. */
  unstamp(id: number, kinds: StampSpec['kind'][]): EditResult & { pages: number } {
    const s = this.ds(id), { doc } = s, is = (n: string) => (kinds as string[]).includes(n);
    const todo = s.pages.flatMap((ref, i) => {
      const { c, res } = this.parse(s, i), xo = doc.dict(res?.get('XObject'));
      const objs = c.objs.filter((o) => {
        for (let m = o.mk; m; m = m.up) if (is(m.art)) return true;
        const f = o.type === 'form' ? doc.get(xo?.get(o.name!)) : null;
        return f instanceof Stream && is(doc.name(doc.dict(doc.dict(f.dict.get('PieceInfo'))?.get('ADBE_CompoundType'))?.get('Private')));
      });
      const as = is('Watermark') ? doc.arr(doc.dict(ref)!.get('Annots')).flatMap((a) => (a instanceof Ref && doc.name(doc.dict(a)?.get('Subtype')) === 'Watermark' ? [a.num] : [])) : [];
      return objs.length || as.length ? [{ ref, c, objs, as }] : [];
    });
    if (!todo.length) return { info: this.info(s), pages: 0 };
    return { ...this.tx(s, todo.map((x) => x.ref.num), () => {
      for (const { ref, c, objs, as } of todo) {
        const pe = new PageEdit(doc, ref, s.embeds);
        if (as.length) removeAnnots(doc, pe.page, new Set(as), s.pages);
        if (!objs.length) continue;
        const o = rewrite(c, objs.map((x) => ({ objs: [x.i], block: null, at: x.i })), null, 'same');
        pe.setData(o.data);
        dropWording(doc, ref, o.said, o.left);
      }
    }), pages: todo.length };
  }

  // ---- layers
  toggleLayer(id: number, layer: number, on: boolean): EditResult { const s = this.ds(id); return this.tx(s, null, () => setLayers(s.doc, (_, m) => m.set(layer, on))); }
  addLayer(id: number, name: string): EditResult { const s = this.ds(id); return this.tx(s, [], () => { addLayer(s.doc, name); }); }
  renameLayer(id: number, layer: number, name: string): EditResult {
    const s = this.ds(id), r = new Ref(layer);
    return this.tx(s, [], () => { const d: Dict = new Map(s.doc.dict(r)!); d.set('Name', textStr(name)); s.doc.put(r, d); });
  }
  moveToLayer(id: number, page: number, items: number[], layer: number): EditResult {
    const s = this.ds(id);
    return this.editPage(id, page, (pe, q) => rewrite(q.c, items.map((i) => q.items[i]), (it) => {
      const o = q.c.objs[it.objs[0]], ops = emitItem(q.c, it, IDENT, {}, null, false, true);
      if (!this.ownLayer(s, q, o)) return ops;
      // It would still be on its own layer too, so show a copy that has none.
      const x = s.doc.get(s.doc.dict(q.res?.get('XObject'))!.get(o.name!)) as Stream, d: Dict = new Map(x.dict);
      d.delete('OC');
      return ops.replace(/\/\S+\s+Do\s*\nQ\n$/, `/${pe.add('XObject', 'PEi', s.doc.add(new Stream(d, x.raw)))} Do\nQ\n`);
    }, 'same', undefined, false, (ls) => [...(layer ? [pe.add('Properties', 'PEl', new Ref(layer))] : []), ...ls.filter((n) => this.hides(s, pe, n))]));
  }
  private hides(s: DocState, pe: PageEdit, name: string) { return isHider(s.doc, s.doc.dict(pe.res.get('Properties'))?.get(name)); }
  /** Hide or show single objects. `sel` is what's selected on the page; it comes back without what is hidden now. */
  setHidden(id: number, page: number, items: number[], hide: boolean, sel: number[]): EditResult {
    const s = this.ds(id), now = this.content(id, page).items, its = items.filter((i) => now[i] && now[i].off !== hide);
    if (!its.length) return { info: this.info(s) };
    const r = this.editPage(id, page, (pe, q) => {
      const name = hide ? pe.add('Properties', 'PEh', hider(s.doc)) : '';
      return rewrite(q.c, its.map((i) => q.items[i]), (it) => emitItem(q.c, it, IDENT, {}, null, false, true), 'same', undefined, false, (ls) => [...ls.filter((n) => !this.hides(s, pe, n)), ...(hide ? [name] : [])]);
    });
    // Lines of text can group differently once some of them are hidden, and then the old numbers mean nothing.
    const gone = new Set(hide ? items : []), same = this.parse(s, page).items.length === now.length;
    return { ...r, sel: same ? { page, items: sel.filter((i) => !gone.has(i)) } : hide ? { page, items: [] } : r.sel };
  }

  // ---- reading
  /** All text in paint order, with what is inside groups where the group is. */
  private readBlocks(s: DocState, q: Parsed, seen = new Map<Stream, ReadBlock[]>(), left: { n: number; all?: boolean } = { n: 20000 }, depth = 0): ReadBlock[] {
    const away = left.all ? () => false : this.away(s, q), xo = s.doc.dict(q.res?.get('XObject'));
    return q.items.flatMap((it) => {
      const o = q.c.objs[it.objs[0]];
      if (away(o)) return [];
      if (it.block) return it.block.chars.length && it.block.lines.length ? [placed({ m: it.block.m, chars: it.block.chars.map((c) => c.u), lines: it.block.lines }, IDENT)] : [];
      const f = o.type === 'form' && depth < 6 ? s.doc.get(xo?.get(o.name!)) : null;
      if (!(f instanceof Stream) || left.n <= 0) return [];
      // A symbol can be drawn thousands of times, so what it says is only looked up once.
      const put = (bs: ReadBlock[]) => { const all = bs.slice(0, left.n); left.n -= all.length; return all.map((b) => placed(b, o.st.ctm)); }, was = seen.get(f);
      if (was) return put(was);
      seen.set(f, []);
      try {
        const mt = s.doc.nums(f.dict.get('Matrix')), bb = s.doc.nums(f.dict.get('BBox')), res = s.doc.dict(f.dict.get('Resources')) ?? q.res;
        const c = parseContent(s.doc, s.doc.data(f), res, bb.length === 4 ? bboxOf([[bb[0], bb[1]], [bb[2], bb[3]]]) : [-1e6, -1e6, 1e6, 1e6]);
        const bs = this.readBlocks(s, { rev: 0, c, items: itemsOf(c, false), res }, seen, left, depth + 1).map((b) => placed(b, mt.length === 6 ? (mt as unknown as Mat) : IDENT));
        seen.set(f, bs);
        return put(bs);
      } catch { return []; }
    });
  }
  read(id: number, pid: number): ReadPage {
    const s = this.ds(id), page = this.indexOf(id, pid), rev = s.rev.get(pid) ?? 0, hit = s.read.get(pid);
    if (hit?.rev === rev) return hit;
    let r: ReadPage = { rev, blocks: [] };
    try { r = { rev, blocks: this.readBlocks(s, this.parse(s, page)) }; } catch { /* a damaged page has nothing to read */ }
    s.read.delete(pid); s.read.set(pid, r);
    if (s.read.size > 12) s.read.delete(s.read.keys().next().value!);
    return r;
  }
  /** What is written from `a` up to `b`, which can be on different pages. */
  textBetween(id: number, a: Pos, b: Pos): string {
    const s = this.ds(id), i = this.indexOf(id, a.pid), j = this.indexOf(id, b.pid);
    return wording(s.pages.slice(i, j + 1).map((r) => ({ blocks: this.read(id, r.num).blocks, from: r.num === a.pid ? a : undefined, to: r.num === b.pid ? b : undefined })));
  }
  /** Marks text on one or more pages in one step. */
  markText(id: number, a: Pos, b: Pos, spec: Omit<AnnotSpec, 'geo'>): EditResult {
    const s = this.ds(id), i = this.indexOf(id, a.pid), j = this.indexOf(id, b.pid), on = s.pages.slice(i, j + 1);
    const marks = on.map((r) => { const { blocks } = this.read(id, r.num); return { r, geo: blocks.flatMap((x, n) => (r.num === a.pid && n < a.b) || (r.num === b.pid && n > b.b) ? [] : quads(x, r.num === a.pid && n === a.b ? a.c : 0, r.num === b.pid && n === b.b ? b.c : Infinity)) }; }).filter((m) => m.geo.length);
    return this.markAll(id, marks.map((m) => ({ pid: m.r.num, geo: m.geo })), spec);
  }
  /** Adds a mark to each of these places in one step. */
  markAll(id: number, at: { pid: number; geo: number[][] }[], spec: Omit<AnnotSpec, 'geo'>): EditResult {
    const s = this.ds(id), marks = at.flatMap(({ pid, geo }) => { const r = s.pages.find((x) => x.num === pid); return r ? [{ r, geo }] : []; });
    if (!marks.length) return { info: this.info(s) };
    return this.tx(s, marks.map((m) => m.r.num), () => { for (const { r, geo } of marks) { const pe = new PageEdit(s.doc, r, s.embeds); addAnnot(s.doc, pe.page, r, { ...spec, geo }); } });
  }

  // ---- search, metadata and saving
  /** Where a query is in each text object of a page. `all` also looks in what can't be seen. */
  private hits(s: DocState, q: Parsed, query: Query, all = false): { item: number; /** Text inside a group can be found, but not edited there. */ inner: boolean; b: Parameters<typeof quads>[0]; at: ReturnType<typeof matches> }[] {
    const away = all ? () => false : this.away(s, q);
    return q.items.flatMap((it, item) => {
      const b = it.block;
      if (away(q.c.objs[it.objs[0]])) return [];
      return (b ? [{ b: b as Parameters<typeof quads>[0], us: b.chars.map((c) => c.u) }] : q.c.objs[it.objs[0]].type === 'form' ? this.inner(s, q, it, all).map((x) => ({ b: x, us: x.chars })) : []).flatMap(({ b, us }) => {
        const at = matches(us, query);
        return at.length ? [{ item, inner: !it.block, b, at }] : [];
      });
    });
  }
  private inside = new WeakMap<Parsed, Map<string, ReadBlock[]>>();
  /** The words in a group. A page can have thousands of them, so they are kept until it changes. */
  private inner(s: DocState, q: Parsed, it: Item, all: boolean): ReadBlock[] {
    let m = this.inside.get(q);
    if (!m) this.inside.set(q, m = new Map());
    const key = `${it.objs[0]}${all}`, r = m.get(key) ?? this.readBlocks(s, { ...q, items: [it] }, undefined, { n: 20000, all });
    m.set(key, r);
    return r;
  }
  /** The outlines of each match on a page. One that goes over the end of a line has several. */
  find(id: number, page: number, query: Query): number[][][] {
    const s = this.ds(id), q = this.parse(s, page);
    return this.hits(s, q, query).flatMap((h) => h.at.map((m) => quads(h.b, m.a, m.b)));
  }
  /** Every place on a page that has the words, also in form fields and what is hidden, and how many comments have them. */
  findAll(id: number, pid: number, query: Query): { at: number[][][]; notes: number } {
    const s = this.ds(id), i = this.indexOf(id, pid), d = s.doc.dict(s.pages[i])!, has = (...l: string[]) => l.some((x) => matches([...x], query).length > 0);
    const boxed = ([a, b, c, e]: Box) => [[a, e, c, e, a, b, c, b]];
    return {
      at: [...this.hits(s, this.parse(s, i), query, true).flatMap((h) => h.at.map((m) => quads(h.b, m.a, m.b))), ...listFields(s.doc, d).filter((f) => has(f.value, ...f.values, ...f.opts.filter((o) => f.value === o.v || f.values.includes(o.v)).map((o) => o.l))).map((f) => boxed(f.box))],
      notes: listAnnots(s.doc, d).filter((a) => a.type !== 'Redact' && has(a.text)).length,
    };
  }
  /** Replaces the matches on a page, or only the one with the number `nth`. `missed` are those that couldn't be. */
  async replace(id: number, pid: number, query: Query, to: string, nth = -1): Promise<EditResult & { done: number; missed: number }> {
    const s = this.ds(id), page = this.indexOf(id, pid), from = s.doc.vi, all = this.hits(s, this.parse(s, page), query);
    let done = 0, missed = 0, miss = '', n = all.reduce((v, h) => v + h.at.length, 0);
    // From the end, so that the objects and matches that are left keep their numbers.
    for (const h of all.reverse()) {
      n -= h.at.length;
      const at = h.at.filter((_, i) => nth < 0 || n + i === nth);
      if (!at.length) continue;
      if (h.inner) { missed += at.length; continue; }
      try {
        await this.textBegin(id, page, h.item, 0.01);
        const { chars } = this.session!.b, edits: { a: number; b: number; text: string; post: string }[] = [];
        for (const m of at) {
          const p = edits[edits.length - 1];
          // Matches in the same glyph are one edit, with the letters between them.
          if (p && m.a < p.b) { p.text += m.pre.slice(chars[m.a].u.length - p.post.length) + to; p.b = m.b; p.post = m.post; }
          else edits.push({ a: m.a, b: m.b, text: m.pre + to, post: m.post });
        }
        for (const m of edits.reverse()) await this.textOp({ t: 'ins', at: m.a, del: m.b - m.a, text: m.text + m.post });
        miss = both(miss, this.textCommit()?.lost); done += at.length;
      } catch { this.textCancel(); missed += at.length; }
    }
    this.join(s.doc, from);
    return { info: this.info(s), done, missed, ...(miss && { lost: miss }) };
  }
  private join(doc: Doc, vi: number) {
    doc.join(vi, (tags) => { const l = (tags as ({ touched: number[] | null } | null)[]).map((t) => t?.touched ?? null); return { touched: l.some((x) => !x) ? null : [...new Set(l.flat())] }; });
  }
  /** Makes a single undo step of all that came after a version. */
  joinFrom(id: number, vi: number): EditResult { const s = this.ds(id); this.join(s.doc, vi); return { info: this.info(s) }; }
  meta(id: number): Record<string, string> {
    const { doc } = this.ds(id), d = doc.dict(doc.info), r: Record<string, string> = {};
    for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']) { const v = doc.get(d?.get(k)); r[k] = v instanceof PStr ? strText(v) : ''; }
    return r;
  }
  setMeta(id: number, m: Record<string, string>): EditResult {
    const s = this.ds(id), { doc } = s;
    return this.tx(s, [], () => {
      const d: Dict = new Map(doc.dict(doc.info) ?? []);
      for (const k in m) if (m[k]) d.set(k, textStr(m[k])); else d.delete(k);
      if (doc.info instanceof Ref) doc.put(doc.info, d); else doc.info = doc.add(d);
      // XMP metadata would contradict the new values.
      const cat = doc.dict(doc.root)!;
      if (cat.has('Metadata')) { const c: Dict = new Map(cat); c.delete('Metadata'); doc.put(doc.root, c); }
    });
  }
  // ---- a smaller copy
  private small: { s: DocState; vi: number; o: Smaller; rep: Map<number, Obj>; run: AsyncGenerator<{ done: number; of: number; what: 'pages' | 'pictures' }> } | null = null;
  /** Starts on a copy with smaller pictures. The document itself doesn't change. */
  shrinkStart(id: number, o: Smaller) {
    const s = this.ds(id), { doc } = s, rep = new Map<number, Obj>(), self = this;
    const run = async function* () {
      const shown: Shown = new Map(), keep = new Set<number>();
      let done = 0;
      for (const _ of measure(doc, s.pages, shown, keep)) yield { done: ++done, of: s.pages.length, what: 'pages' as const };
      const its = [...shown].filter(([n]) => !keep.has(n)), masks = new Map<number, { w: number; h: number }>(), held = new Set<number>();
      const maskOf = (n: number) => { const m = (doc.get(new Ref(n)) as Stream).dict.get('SMask'); return m instanceof Ref ? m.num : -1; };
      done = 0;
      for (const [n, size] of its) {
        yield { done: ++done, of: its.length, what: 'pictures' as const };
        const f = doc.get(new Ref(n)), to = f instanceof Stream ? better(doc, f, size, o) : null;
        if (!(f instanceof Stream)) continue;
        const m = maskOf(n);
        if (to) { const x = await self.shrunk(doc, f, to, o.quality).catch(() => null); if (x) rep.set(n, x); }
        if (m >= 0 && to?.less) { const was = masks.get(m); masks.set(m, { w: Math.max(was?.w ?? 0, to.w), h: Math.max(was?.h ?? 0, to.h) }); } else held.add(m);
      }
      for (const [n, to] of masks) {
        const f = doc.get(new Ref(n));
        if (held.has(n) || keep.has(n) || shown.has(n) || !(f instanceof Stream) || bilevel(doc, f.dict) || doc.num(f.dict.get('Width')) * doc.num(f.dict.get('Height')) <= to.w * to.h * 1.5) continue;
        try { const x = self.shrunkMask(doc, f, to); if (x) rep.set(n, x); } catch { /* stays as it is */ }
      }
    };
    this.small = { s, vi: doc.vi, o, rep, run: run() };
  }
  async shrinkStep(id: number): Promise<{ done: number; of: number; what: 'pages' | 'pictures'; end: boolean }> {
    const x = this.small;
    if (!x || x.s !== this.ds(id) || x.vi !== x.s.doc.vi) throw new Error('The document changed meanwhile. Please start again.');
    const until = Date.now() + 150;
    for (;;) { const r = await x.run.next(); if (r.done) return { done: 1, of: 1, what: 'pictures', end: true }; if (Date.now() > until) return { ...r.value, end: false }; }
  }
  shrinkStop(id: number) { if (this.small?.s.id === id) this.small = null; }
  /** The copy, and how many bytes it would have had otherwise. */
  shrinkEnd(id: number): { bytes: Uint8Array; was: number } {
    const x = this.small;
    this.small = null;
    if (!x || x.s !== this.ds(id) || x.vi !== x.s.doc.vi) throw new Error('The document changed meanwhile. Please start again.');
    return { was: this.save(id).length, bytes: this.save(id, undefined, x.rep) };
  }
  /** A picture without its masks, or with the soft one, as it looks at `w` by `h` pixels. */
  private pixels(doc: Doc, f: Stream, w: number, h: number, use: (data: Uint8ClampedArray, at: number) => void, soft = false) {
    const m = new DocState(0, new Doc(blank())), d: Dict = new Map(f.dict);
    try {
      const pe = new PageEdit(m.doc, m.pages[0], new Map());
      for (const x of ['OC', 'Interpolate', 'Metadata', 'Alternates', 'OPI', 'StructParent', 'SMask', 'Mask']) if (x !== 'SMask' || !soft) d.delete(x);
      const name = pe.add('XObject', 'I', m.doc.add(importer(doc, m.doc)(new Stream(d, f.raw))));
      pe.page.set('MediaBox', [0, 0, w, h]);
      pe.setData(latin1(`q ${w} 0 0 ${h} 0 0 cm\n/${name} Do\nQ\n`));
      m.doc.commit();
      const band = Math.max(1, Math.floor(8e6 / w));
      for (let y = 0; y < h; y += band) use(this.draw(m, 0, { scale: 1, x: 0, y, w, h: Math.min(band, h - y) }, { annots: false, clear: soft }).data, y * w);
    } finally { this.dispose(m); }
  }
  /** How many bytes it takes in a file. What was added here isn't compressed yet. */
  private weight(f: Stream) { return f.dict.has('Filter') ? f.raw.length : zlibSync(f.raw, { level: 6 }).length; }
  /** The picture in fewer bytes, or null if there is no gain in it. */
  private async shrunk(doc: Doc, f: Stream, { w, h, less, lossy }: { w: number; h: number; less: boolean; lossy: boolean }, quality: number): Promise<Stream | null> {
    if (w * h > MAXPIX) return null;
    const rgb = new Uint8Array(w * h * 3);
    let gray = true, blank = true;
    const sm = doc.get(f.dict.get('SMask')), W = doc.num(f.dict.get('Width')), H = doc.num(f.dict.get('Height'));
    if (sm instanceof Stream && !sm.dict.has('Matte') && W * H <= MAXPIX && w <= W && h <= H) {
      // What is under the see-through parts, often black, must not run into the edges of the others, so pixels count for as much as can be seen of them.
      const a = new Uint8Array(W * H), sum = new Float32Array(w * h * 4);
      this.pixels(doc, f, W, H, (data, at) => { for (let i = 3, p = at; i < data.length; i += 4, p++) a[p] = data[i]; }, true);
      this.pixels(doc, f, W, H, (data, at) => {
        for (let i = 0, p = at; i < data.length; i += 4, p++) if (a[p]) {
          const q = (Math.floor((Math.floor(p / W) * h) / H) * w + Math.floor(((p % W) * w) / W)) * 4;
          for (let k = 0; k < 3; k++) sum[q + k] += data[i + k] * a[p];
          sum[q + 3] += a[p];
        }
      });
      // Next to them their color goes on.
      for (let y = 0; y < h; y++) {
        let from = -1;
        const put = (x: number, z: number) => { for (let k = 0; k < 3; k++) rgb[(y * w + x) * 3 + k] = Math.round(sum[(y * w + z) * 4 + k] / sum[(y * w + z) * 4 + 3]); };
        for (let x = 0; x < w; x++) {
          if (sum[(y * w + x) * 4 + 3]) { if (from < 0) for (let z = 0; z < x; z++) put(z, x); from = x; }
          if (from >= 0) put(x, from);
        }
      }
    } else this.pixels(doc, f, w, h, (data, at) => { for (let i = 0, p = at * 3; i < data.length; i += 4, p += 3) { rgb[p] = data[i]; rgb[p + 1] = data[i + 1]; rgb[p + 2] = data[i + 2]; } });
    for (let p = 0; p < rgb.length && (gray || blank); p += 3) {
      if (rgb[p] !== rgb[p + 1] || rgb[p] !== rgb[p + 2]) gray = false;
      if (rgb[p] !== 255 || rgb[p + 1] !== 255 || rgb[p + 2] !== 255) blank = false;
    }
    // All white is also what a picture that can't be read looks like.
    if (blank) return null;
    const d: Dict = new Map(f.dict);
    for (const x of ['Filter', 'DecodeParms', 'Decode', 'Metadata', 'Alternates', 'OPI', 'Intent']) d.delete(x);
    d.set('Width', w); d.set('Height', h); d.set('BitsPerComponent', 8);
    const jpeg = await this.jpeg?.(rgb, w, h, quality).catch(() => null) ?? null, max = this.weight(f) * (less ? 0.95 : 0.8);
    // Flat colors, as in screenshots, can stay exact without taking much more.
    if (!lossy || !jpeg) {
      const flat = zlibSync(gray ? rgb.filter((_, i) => i % 3 === 0) : rgb, { level: 6 });
      if (flat.length < max && (!jpeg || flat.length < jpeg.length * 1.3)) { d.set('ColorSpace', N(gray ? 'DeviceGray' : 'DeviceRGB')); d.set('Filter', N('FlateDecode')); return new Stream(d, flat); }
    }
    if (!jpeg || jpeg.length >= max) return null;
    d.set('ColorSpace', N('DeviceRGB')); d.set('Filter', N('DCTDecode'));
    return new Stream(d, jpeg);
  }
  private shrunkMask(doc: Doc, f: Stream, { w, h }: { w: number; h: number }): Stream | null {
    const a = new Uint8Array(w * h);
    this.pixels(doc, f, w, h, (data, at) => { for (let i = 0, p = at; i < data.length; i += 4, p++) a[p] = data[i]; });
    const z = zlibSync(a, { level: 6 });
    return z.length < this.weight(f) ? new Stream(dict({ Type: N('XObject'), Subtype: N('Image'), Width: w, Height: h, BitsPerComponent: 8, ColorSpace: N('DeviceGray'), Filter: N('FlateDecode') }), z) : null;
  }
  /** `other` has objects to write in place of the document's own. */
  save(id: number, only?: number[], other?: Map<number, Obj>): Uint8Array {
    const s = this.ds(id), { doc } = s, refs = only ? only.map((i) => s.pages[i]) : s.pages;
    try {
      if (only) setPages(doc, refs);
      const t = only || doc.vi ? trimPages(doc, refs) : null, rep = new Map<number, Obj>();
      for (const e of s.embeds.values()) if (doc.has(e.font.num)) for (const [r, o] of subsetObjects(e)) rep.set(r.num, o);
      if (other) for (const [n, o] of other) if (!rep.has(n)) rep.set(n, o);
      return doc.save(new Set(refs.map((r) => r.num)), { get: (n) => rep.get(n) ?? t?.at(n) });
    } finally { if (only) doc.rollback(); }
  }
  /** A copy to recover unsaved work from, with the text or comment still being typed, or null if there is none. Changes nothing. */
  async draft(id: number, box?: { pid: number; id: number | null; spec: AnnotSpec }, field?: { id: number; v: string }): Promise<Uint8Array | null> {
    const s = this.ds(id), x = this.session, w = x?.ds === s ? this.textWriter(x) : null, on = box && s.pages.find((r) => r.num === box.pid), plain = () => (s.doc.vi === s.savedVi ? null : this.save(id));
    if (!w && !on && !field) return plain();
    const fonts = [...s.embeds];
    try {
      if (on) await this.need(facesFor(box!.spec.text ?? '', freeFace(box!.spec.free!)));
      if (field) await this.need(this.fieldFaces(s, field.id, field.v));
      for (const [k, e] of fonts) if (!s.doc.has(e.font.num)) s.embeds.delete(k);
      if (field) fillField(this.formCtx(s), s.pages, field.id, field.v);
      if (w) {
        const ref = s.pages[w.page], q = this.parse(s, w.page), pe = new PageEdit(s.doc, ref, s.embeds), o = w.f(pe, q);
        pe.setData(o.data);
        if (o.said) dropWording(s.doc, ref, o.said, o.left!);
      }
      if (on) {
        const pe = new PageEdit(s.doc, on, s.embeds), was = listAnnots(s.doc, pe.page).find((a) => a.id === box!.id);
        if (was) updateAnnot(s.doc, was, { text: box!.spec.text }, this.kit(s)); else addAnnot(s.doc, pe.page, on, box!.spec, this.kit(s));
      }
      return this.save(id);
    } catch { s.doc.rollback(); return plain(); // better without that text than not at all
    } finally { s.doc.rollback(); lost.clear(); s.embeds.clear(); for (const [k, v] of fonts) s.embeds.set(k, v); }
  }
  /** How many bytes the engine, the open files and the fonts take. */
  memory() {
    let files = 0, fonts = 0;
    for (const s of this.docs.values()) files += s.doc.buf.length;
    for (const t of this.faces.values()) fonts += t.b.length;
    return { engine: this.heap.length, files, fonts };
  }
  version(id: number) { return this.ds(id).doc.vi; }
  /** `vi` is the version that was written, which may no longer be the current one. */
  markSaved(id: number, vi: number) { const s = this.ds(id); s.savedVi = vi; return this.info(s); }
}
