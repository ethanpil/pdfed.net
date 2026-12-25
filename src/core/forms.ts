// Form fields: what they hold, filling them in, and the looks that go with it.
import { dict, isDict, latin1, N, Name, num, PStr, Ref, Stream, strText, textStr, toLatin1, type Dict, type Doc, type Obj } from './cos';
import type { RGB } from './content';
import { ResEdit } from './edit';
import { faceKey, type Embedded } from './fonts';
import type { Box } from './geom';
import { setText, textWidth, writeBlock, type Align, type Faces, lost } from './text';

export type FieldKind = 'text' | 'check' | 'radio' | 'combo' | 'list' | 'button' | 'sign';
/** One place on a page where a field shows. Several can belong to the same field. */
export type Field = {
  id: number; field: number; kind: FieldKind; name: string; label: string; box: Box;
  /** What is typed or picked. For a box or button, `on` is the state it stands for. */
  value: string; values: string[]; on: string; checked: boolean;
  opts: { v: string; l: string }[]; locked: boolean; need: boolean; multi: boolean; secret: boolean; comb: boolean; free: boolean; keep: boolean; max: number; align: Align; size: number;
};
const up = (doc: Doc, d: Dict | null, k: string): Obj | undefined => {
  for (let i = 0; d && i < 32; i++) { const v = d.get(k); if (v !== undefined && v !== null) return v; d = doc.dict(d.get('Parent')); }
};
const acro = (doc: Doc) => doc.dict(doc.dict(doc.root)?.get('AcroForm'));
export const hasForm = (doc: Doc) => doc.arr(acro(doc)?.get('Fields')).length > 0;
/** The field that a widget is for: the closest one that has a name. */
const fieldOf = (doc: Doc, r: Ref): Ref => {
  for (let x: Obj | undefined = r, i = 0; x instanceof Ref && i < 32; i++) { const d = doc.dict(x); if (d?.has('T')) return x; x = d?.get('Parent'); }
  return r;
};
const nameOf = (doc: Doc, d: Dict | null): string => {
  const p: string[] = [];
  for (let i = 0; d && i < 32; i++) { if (d.has('T')) p.unshift(strText(doc.get(d.get('T')))); d = doc.dict(d.get('Parent')); }
  return p.join('.');
};
const widgetsOf = (doc: Doc, f: Ref, depth = 0): Ref[] => {
  const d = doc.dict(f), kids = doc.arr(d?.get('Kids'));
  if (!d || depth > 8) return [];
  return kids.length ? kids.flatMap((k) => (k instanceof Ref && !doc.dict(k)?.has('T') ? widgetsOf(doc, k, depth + 1) : [])) : [f];
};
const isWidget = (doc: Doc, d: Dict | null): d is Dict => doc.name(d?.get('Subtype')) === 'Widget';
const str = (doc: Doc, o: Obj | undefined) => { const v = doc.get(o); return v instanceof PStr ? strText(v) : v instanceof Name ? v.name : v instanceof Stream ? strText(new PStr(doc.data(v))) : typeof v === 'number' ? String(v) : ''; };
const flags = (doc: Doc, d: Dict) => doc.num(up(doc, d, 'Ff'));
const kindOf = (doc: Doc, d: Dict): FieldKind | null => {
  const t = doc.name(up(doc, d, 'FT')), f = flags(doc, d);
  return t === 'Tx' ? 'text' : t === 'Btn' ? (f & 0x10000 ? 'button' : f & 0x8000 ? 'radio' : 'check') : t === 'Ch' ? (f & 0x20000 ? 'combo' : 'list') : t === 'Sig' ? 'sign' : null;
};
/** The looks of a box or button by state. A single look for all of them doesn't count. */
const states = (doc: Doc, d: Dict): Dict | null => { const n = doc.get(doc.dict(d.get('AP'))?.get('N')); return isDict(n) ? n : null; };
/** LibreOffice calls an empty box ☐, and doesn't have a look for Off. */
const EMPTY = '\xe2\x98\x90';
const offState = (doc: Doc, d: Dict) => { const n = states(doc, d); return n && !n.has('Off') && n.has(EMPTY) ? EMPTY : 'Off'; };
/** The state that a box or button has when it is on. */
const onState = (doc: Doc, d: Dict) => [...(states(doc, d) ?? new Map<string, Obj>()).keys()].find((k) => k !== 'Off' && k !== EMPTY) ?? (doc.name(d.get('AS')).replace(/^Off$/, '') || 'Yes');
const optsOf = (doc: Doc, d: Dict) => doc.arr(up(doc, d, 'Opt')).map((o) => { const a = doc.arr(o); return a.length > 1 ? { v: str(doc, a[0]), l: str(doc, a[1]) } : { v: str(doc, o), l: str(doc, o) }; });
const rectOf = (doc: Doc, d: Dict): Box => { const r = doc.nums(d.get('Rect')); return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]; };
const look = (doc: Doc, d: Dict) => {
  const da = str(doc, up(doc, d, 'DA') ?? acro(doc)?.get('DA')), f = /\/(\S+)\s+(-?[\d.]+)\s+Tf/.exec(da), c = /((?:[\d.]+\s+){1,4})(g|rg|k)\b/.exec(da), v = c ? c[1].trim().split(/\s+/).map(Number) : [0];
  const rgb: RGB = v.length === 4 ? [(1 - v[0]) * (1 - v[3]), (1 - v[1]) * (1 - v[3]), (1 - v[2]) * (1 - v[3])] : v.length === 3 ? [v[0], v[1], v[2]] : [v[0], v[0], v[0]];
  const base = f ? doc.name(doc.dict(doc.dict(doc.dict(acro(doc)?.get('DR'))?.get('Font'))?.get(f[1]))?.get('BaseFont')) || f[1] : '';
  const family = /cour|mono|consol/i.test(base) ? 'cousine' : /tim|tiro|roman|georgia|garamond|minion/i.test(base) ? 'tinos' : 'arimo';
  return { size: Math.abs(+(f?.[2] ?? 0)) || 0, rgb, face: faceKey(family, /bold|^(hebo|tibo|cobo)/i.test(base), /ital|obli/i.test(base)) };
};

export const listFields = (doc: Doc, page: Dict): Field[] => (acro(doc) ? doc.arr(page.get('Annots')) : []).flatMap((r) => {
  const d = doc.dict(r);
  // 2 = hidden, 32 = not shown on screen
  if (!(r instanceof Ref) || !isWidget(doc, d) || doc.num(d.get('F')) & 34) return [];
  const kind = kindOf(doc, d), ff = flags(doc, d), f = fieldOf(doc, r), box = rectOf(doc, d);
  if (!kind || !(box[2] - box[0] > 0.5 && box[3] - box[1] > 0.5)) return [];
  const V = doc.get(up(doc, d, 'V')), name = nameOf(doc, d), on = kind === 'check' || kind === 'radio' ? onState(doc, d) : '', values = Array.isArray(V) ? V.map((x) => str(doc, x)) : V === null ? [] : [str(doc, V)];
  return [{
    id: r.num, field: f.num, kind, name, label: str(doc, up(doc, d, 'TU')) || name, box, value: kind === 'sign' ? (V ? 'signed' : '') : values[0] ?? '', values, on, checked: (kind === 'check' || kind === 'radio') && d.has('AS') && doc.name(d.get('AS')) === on,
    opts: kind === 'combo' || kind === 'list' ? optsOf(doc, d) : [], locked: !!(ff & 1) || !!(doc.num(d.get('F')) & 64), need: !!(ff & 2), multi: kind === 'text' ? !!(ff & 0x1000) : !!(ff & 0x200000), secret: !!(ff & 0x2000), comb: kind === 'text' && !!(ff & 0x1000000),
    free: !!(ff & 0x40000), keep: !!(ff & 0x4000), max: kind === 'text' ? doc.num(up(doc, d, 'MaxLen')) : 0, align: Math.min(2, Math.max(0, doc.num(up(doc, d, 'Q') ?? acro(doc)?.get('Q')))) as Align, size: look(doc, d).size,
  }];
});

// ---- how a field looks
const col = (a: number[], op: 'g' | 'G') => (a.length === 1 ? `${num(a[0])} ${op}\n` : a.length === 3 ? `${a.map(num).join(' ')} ${op === 'g' ? 'rg' : 'RG'}\n` : a.length === 4 ? `${a.map(num).join(' ')} ${op === 'g' ? 'k' : 'K'}\n` : '');
/** Background and border, when the form doesn't come with a look of its own to keep. */
const frame = (doc: Doc, d: Dict, w: number, h: number) => {
  const mk = doc.dict(d.get('MK')), bs = doc.dict(d.get('BS')), bg = col(doc.nums(mk?.get('BG')), 'g'), bc = col(doc.nums(mk?.get('BC')), 'G'), lw = border(doc, d), under = doc.name(bs?.get('S')) === 'U';
  return (bg ? `q\n${bg}0 0 ${num(w)} ${num(h)} re f\nQ\n` : '') + (bc && lw ? `q\n${bc}${num(lw)} w\n${under ? `0 ${num(lw / 2)} m ${num(w)} ${num(lw / 2)} l` : `${num(lw / 2)} ${num(lw / 2)} ${num(w - lw)} ${num(h - lw)} re`} S\nQ\n` : '');
};
const border = (doc: Doc, d: Dict) => { const bs = doc.dict(d.get('BS')), b = doc.nums(d.get('Border')); return bs?.has('W') ? doc.num(bs.get('W')) : b.length > 2 ? b[2] : 1; };
/** The faces that a field is written in, wherever it shows. */
export const faceOf = (doc: Doc, w: Ref) => [...new Set(sameName(doc, fieldOf(doc, w)).flatMap((f) => widgetsOf(doc, f)).concat(w).map((r) => look(doc, doc.dict(r)!).face))];
/** Draws what a field holds. What its look has around the text stays. */
const drawText = (doc: Doc, d: Dict, embeds: Map<string, Embedded>, faces: Faces, text: string, rows: { l: string; on: boolean }[] | null): Ref => {
  const b = rectOf(doc, d), W = b[2] - b[0], H = b[3] - b[1], turn = ((doc.num(doc.dict(d.get('MK'))?.get('R')) % 360) + 360) % 360, side = turn % 180 !== 0, w = side ? H : W, h = side ? W : H;
  const st = look(doc, d), ff = flags(doc, d), q = Math.min(2, Math.max(0, doc.num(up(doc, d, 'Q') ?? acro(doc)?.get('Q')))) as Align, lw = border(doc, d), pad = Math.max(2, lw * 2), max = doc.num(up(doc, d, 'MaxLen'));
  const old = doc.get(doc.dict(d.get('AP'))?.get('N')), same = old instanceof Stream && ((x) => x.length === 4 && Math.abs(x[2] - x[0] - w) < 1 && Math.abs(x[3] - x[1] - h) < 1 && !x[0] && !x[1])(doc.nums(old.dict.get('BBox')));
  let head = '', tail = '';
  if (same) { const s = toLatin1(doc.data(old as Stream)), i = s.search(/\/Tx\s+BMC/), j = s.lastIndexOf('EMC'); if (i >= 0 && j > i) { head = s.slice(0, i); tail = s.slice(j + 3); } }
  if (!head && !tail) head = frame(doc, d, w, h);
  const res = new ResEdit(doc, embeds, new Map(head || tail ? doc.dict((old as Stream | null)?.dict?.get('Resources')) ?? [] : [])), put = (o: Parameters<typeof setText>[1], t: string) => writeBlock(setText(t, { ...o, face: st.face, rgb: st.rgb, faces }), (s, g) => res.font(s, faces, g)), ASC = 0.905, DSC = 0.212;
  let body = '';
  if (rows) {
    const size = st.size || 12, L = size * 1.15, top = Math.max(0, doc.num(up(doc, d, 'TI')));
    rows.slice(top).forEach((r, i) => {
      const y = h - pad - (i + 1) * L;
      if (y + L < 0) return;
      if (r.on) body += `q\n0.6 0.757 0.855 rg\n${num(lw)} ${num(y)} ${num(w - 2 * lw)} ${num(L)} re f\nQ\n`;
      body += put({ size, m: [1, 0, 0, 1, pad, y + DSC * size] }, r.l);
    });
  } else if (text) {
    if (ff & 0x2000) text = '*'.repeat([...text].length);
    if (ff & 0x1000 && !(ff & 0x1000000)) {
      const make = (size: number) => ({ size, width: w - 2 * pad, align: q, leading: size * 1.15, m: [1, 0, 0, 1, pad, h - pad - ASC * size] as const });
      let size = st.size || 12;
      if (!st.size) while (size > 4 && setText(text, { ...make(size), face: st.face, rgb: st.rgb, faces }).lines.length * size * 1.15 > h - 2 * pad) size -= 0.5;
      body = put(make(size), text);
    } else {
      const comb = !!(ff & 0x1000000) && max > 0, one = text.replace(/\s*\n\s*/g, ' '), wide = textWidth(one, st.face, faces);
      const size = st.size || Math.max(4, Math.min((h - 2 * Math.max(1, lw)) / (ASC + DSC), comb ? 1e3 : (w - 2 * pad) / (wide || 1))), y = (h - (ASC + DSC) * size) / 2 + DSC * size;
      if (comb) [...one].slice(0, max).forEach((c, i, a) => { body += put({ size, align: 1, m: [1, 0, 0, 1, (w / max) * (i + 0.5 + (q === 2 ? max - a.length : q === 1 ? Math.floor((max - a.length) / 2) : 0)), y] }, c); });
      else body = put({ size, align: q, m: [1, 0, 0, 1, q === 1 ? w / 2 : q === 2 ? w - pad : pad, y] }, one);
    }
  }
  const ops = `${head}/Tx BMC\nq\n${num(lw)} ${num(lw)} ${num(Math.max(0, w - 2 * lw))} ${num(Math.max(0, h - 2 * lw))} re W n\n${body}Q\nEMC\n${tail}`;
  return doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: [0, 0, w, h], Matrix: turn === 90 ? [0, 1, -1, 0, W, 0] : turn === 180 ? [-1, 0, 0, -1, W, H] : turn === 270 ? [0, -1, 1, 0, 0, H] : undefined, Resources: res.res }), latin1(ops)));
};
/** A box or button that came without a picture of its own. */
const drawMark = (doc: Doc, d: Dict, round: boolean, on: boolean): Ref => {
  const b = rectOf(doc, d), w = b[2] - b[0], h = b[3] - b[1], r = Math.min(w, h), x = (v: number) => num(w / 2 + v * r), y = (v: number) => num(h / 2 + v * r), k = 0.5523 * 0.25;
  const mark = round ? `${x(0.25)} ${y(0)} m ${x(0.25)} ${y(k)} ${x(k)} ${y(0.25)} ${x(0)} ${y(0.25)} c ${x(-k)} ${y(0.25)} ${x(-0.25)} ${y(k)} ${x(-0.25)} ${y(0)} c ${x(-0.25)} ${y(-k)} ${x(-k)} ${y(-0.25)} ${x(0)} ${y(-0.25)} c ${x(k)} ${y(-0.25)} ${x(0.25)} ${y(-k)} ${x(0.25)} ${y(0)} c f` : `${num(r * 0.11)} w 1 J 1 j ${x(-0.27)} ${y(0.02)} m ${x(-0.08)} ${y(-0.22)} l ${x(0.28)} ${y(0.25)} l S`;
  return doc.add(new Stream(dict({ Type: N('XObject'), Subtype: N('Form'), BBox: [0, 0, w, h], Resources: new Map() }), latin1(frame(doc, d, w, h) + (on ? `q\n${mark}\nQ\n` : ''))));
};

// ---- numbers that a form works out by itself
const script = (doc: Doc, d: Dict, k: string) => str(doc, doc.dict(doc.dict(up(doc, d, 'AA'))?.get(k))?.get('JS'));
const args = (s: string) => [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(-?[\d.]+|true|false)/g)].map((m) => (m[1] ?? m[2])?.replace(/\\u([0-9a-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\(.)/g, '$1') ?? m[3]);
/** Reads a stored number. `comma` says whether that is what the field has before its decimals. Without knowing, it's a guess. A single point is before decimals in any case, as programs write what they work out that way. */
const numberIn = (s: string, comma: boolean | null = null): number => {
  const a = /[.,]?\d[\d.,’' ]*/.exec(s)?.[0].replace(/[’' ]/g, '') ?? '', both = a.includes(',') && a.includes('.');
  const c = both ? a.lastIndexOf(',') > a.lastIndexOf('.') : comma ?? /,\d{1,2}$/.test(a), dots = a.split('.').length > 2;
  const n = dots || (c && both) ? a.split('.').join('') : !c && (both || /^\d{1,3}(,\d{3})+$/.test(a)) ? a.split(',').join('') : a;
  return (parseFloat(n.replace(',', '.')) || 0) * (/^[^\d]*-|^\s*\(.*\)\s*$/.test(s) ? -1 : 1);
};
/** What people write as 1.234 where decimals come after a comma is stored without the point. */
const ungrouped = (s: string) => (/^\D*\d{1,3}(\.\d{3})+(,\d*)?\D*$/.test(s) ? s.replace(/(\d)\.(?=\d)/g, '$1') : s);
/** Whether a field has a comma before its decimals, if it says so. */
const commaIn = (doc: Doc, d: Dict): boolean | null => { const m = /AF(?:Number|Percent)_(?:Format|Keystroke)\s*\(([^)]*)\)/.exec(script(doc, d, 'F') || script(doc, d, 'K')); if (!m) return null; const s = +args(m[1])[1]; return s === 2 || s === 3; };
/** How a field shows its value: forms can ask for so many decimals or a currency. Anything else they ask for needs scripts, which aren't run. */
const shownAs = (doc: Doc, d: Dict, v: string): string => {
  const m = /AF(Number|Percent)_Format\s*\(([^)]*)\)/.exec(script(doc, d, 'F'));
  if (!m || !/\d/.test(v)) return v;
  const a = args(m[2]), dec = Math.min(10, +a[0] || 0), sep = +a[1] || 0, pct = m[1] === 'Percent', n = numberIn(v, sep === 2 || sep === 3) * (pct ? 100 : 1);
  let [i, f] = Math.abs(n).toFixed(dec).split('.');
  if (sep === 0 || sep === 2 || sep === 4) i = i.replace(/\B(?=(\d{3})+$)/g, sep === 0 ? ',' : sep === 2 ? '.' : '’');
  const s = i + (f ? (sep === 2 || sep === 3 ? ',' : '.') + f : ''), cur = pct ? '' : a[4] ?? '', neg = n < 0 && /[1-9]/.test(s), paren = !pct && +a[2] >= 2;
  const out = pct ? s + '%' : a[5] === 'false' ? s + cur : cur + s;
  return neg ? (paren ? `(${out})` : '-' + out) : out;
};

/** The words of all choices that a field offers. */
export const choices = (doc: Doc, w: Ref) => optsOf(doc, doc.dict(w)!).map((o) => o.l).join('');

/** The fields that go by the same full name, which makes them one. */
const sameName = (doc: Doc, f: Ref): Ref[] => {
  const me = doc.dict(f), name = nameOf(doc, me), out = new Map([[f.num, f]]);
  if (!me || !name) return [f];
  const near = (x: Obj, depth: number, pre: string): void => {
    const d = doc.dict(x);
    if (!(x instanceof Ref) || !d || depth > 30) return;
    const n = d.has('T') ? (pre ? pre + '.' : '') + strText(doc.get(d.get('T'))) : pre;
    if (n === name && d.has('T') && kindOf(doc, d) === kindOf(doc, me)) out.set(x.num, x);
    if (n === pre || name.startsWith(n)) for (const k of doc.arr(d.get('Kids'))) near(k, depth + 1, n);
  };
  for (const x of doc.arr(acro(doc)?.get('Fields'))) near(x, 0, '');
  return [...out.values()];
};
/** Every widget in the document with the page it is on. */
const places = (doc: Doc, pages: Ref[]) => { const m = new Map<number, number>(); for (const p of pages) for (const a of doc.arr(doc.dict(p)?.get('Annots'))) if (a instanceof Ref) m.set(a.num, p.num); return m; };
type Ctx = { doc: Doc; embeds: Map<string, Embedded>; faces: Faces };
/** Puts a value in a field and draws it wherever it shows. */
const write = ({ doc, embeds, faces }: Ctx, f: Ref, v: string | string[] | null, w: Ref | null) => {
  const kind = kindOf(doc, doc.dict(f)!) ?? kindOf(doc, doc.dict(w)!), ws = widgetsOf(doc, f).filter((r) => isWidget(doc, doc.dict(r))), F: Dict = new Map(doc.dict(f)!), ff = flags(doc, F);
  const state = typeof v === 'string' && v !== EMPTY ? v : 'Off', btn = kind === 'check' || kind === 'radio', list = v === null ? [] : Array.isArray(v) ? v : [v], opts = optsOf(doc, F);
  if (btn) F.set('V', N(state)); else if (!list.length) F.delete('V'); else F.set('V', list.length > 1 ? list.map(textStr) : textStr(list[0]));
  F.delete('RV');
  if (kind === 'list' || kind === 'combo') { const at = list.map((x) => opts.findIndex((o) => o.v === x)).filter((i) => i >= 0).sort((a, b) => a - b); if (at.length) F.set('I', at); else F.delete('I'); }
  doc.put(f, F);
  for (const r of ws) {
    const d: Dict = r.num === f.num ? F : new Map(doc.dict(r)!);
    if (r.num !== f.num) d.delete('V');
    if (btn) {
      const on = onState(doc, d), looks = states(doc, d);
      // Buttons that stand for the same choice only go together when the form says so.
      const here = state !== 'Off' && on === state && (kind === 'check' || !!(ff & 0x2000000) || !w || r.num === w.num);
      if (!looks?.has(on)) d.set('AP', dict({ N: dict({ [on]: drawMark(doc, d, kind === 'radio', true), Off: drawMark(doc, d, kind === 'radio', false) }) }));
      d.set('AS', N(here ? on : offState(doc, d)));
    } else d.set('AP', dict({ N: drawText(doc, d, embeds, faces, kind === 'text' ? shownAs(doc, F, list[0] ?? '') : opts.find((o) => o.v === list[0])?.l ?? list[0] ?? '', kind === 'list' ? opts.map((o) => ({ l: o.l, on: list.includes(o.v) })) : null) }));
    doc.put(r, d);
  }
};
/** Forms can come in a second, XML version, which other programs would show instead of what is filled in here. */
const plainForm = (doc: Doc) => {
  const cat = doc.dict(doc.root)!, a = cat.get('AcroForm'), d = doc.dict(a);
  if (!d?.has('XFA')) return;
  const n: Dict = new Map(d);
  n.delete('XFA');
  if (a instanceof Ref) doc.put(a, n); else { const c: Dict = new Map(cat); c.set('AcroForm', n); doc.put(doc.root, c); }
};
/** Fills in the field of widget `id` and what is worked out from it. Tells which pages change. */
export const fillField = (c: Ctx, pages: Ref[], id: number, v: string | string[]): number[] => {
  const { doc } = c, w = new Ref(id), f = fieldOf(doc, w), at = places(doc, pages), done = [f];
  if (!isWidget(doc, doc.dict(w))) throw new Error('This field isn’t there any more.');
  const max = doc.num(up(doc, doc.dict(w), 'MaxLen')), kind = kindOf(doc, doc.dict(w)!);
  if (kind === 'text' && typeof v === 'string' && commaIn(doc, doc.dict(f)!)) v = ungrouped(v);
  for (const x of sameName(doc, f)) { write(c, x, kind === 'text' && max > 0 && typeof v === 'string' ? [...v].slice(0, max).join('') : v, w); if (x.num !== f.num) done.push(x); }
  const order = doc.arr(acro(doc)?.get('CO')).filter((r): r is Ref => r instanceof Ref && r.num !== f.num);
  if (order.length) {
    const names = new Map<string, Ref>();
    for (const n of at.keys()) if (isWidget(doc, doc.dict(new Ref(n)))) { const x = fieldOf(doc, new Ref(n)); names.set(nameOf(doc, doc.dict(x)), x); }
    for (const r of order) {
      const d = doc.dict(r), m = d && /AFSimple_Calculate\s*\(\s*["'](\w+)["']\s*,\s*([\s\S]*)\)/.exec(script(doc, d, 'C'));
      if (!m) continue;
      // A name can stand for all fields below it.
      const want = args(m[2]).flatMap((s) => s.split(',')).map((s) => s.trim()), from = [...names].filter(([n]) => want.some((x) => n === x || n.startsWith(x + '.'))).map(([, x]) => numberIn(str(doc, doc.dict(x)!.get('V')), commaIn(doc, doc.dict(x)!)));
      if (!from.length) continue;
      const sum = from.reduce((a, b) => a + b, 0), n = m[1] === 'PRD' ? from.reduce((a, b) => a * b, 1) : m[1] === 'AVG' ? sum / from.length : m[1] === 'MIN' ? Math.min(...from) : m[1] === 'MAX' ? Math.max(...from) : sum, s = String(+n.toFixed(10));
      if (str(doc, up(doc, d, 'V')) !== s) { write(c, r, s, null); done.push(r); }
    }
  }
  plainForm(doc);
  return [...new Set(done.flatMap((r) => widgetsOf(doc, r).flatMap((x) => at.get(x.num) ?? [])))];
};
/** Puts every field back to how the form starts out. */
export const clearFields = (c: Ctx, pages: Ref[]) => {
  const { doc } = c, seen = new Set<number>();
  for (const n of places(doc, pages).keys()) {
    const d = doc.dict(new Ref(n)), f = fieldOf(doc, new Ref(n)), kind = isWidget(doc, d) ? kindOf(doc, d) : null;
    if (!kind || kind === 'button' || kind === 'sign' || seen.has(f.num)) continue;
    seen.add(f.num);
    const v = doc.get(up(doc, d, 'DV')), btn = kind === 'check' || kind === 'radio';
    write(c, f, Array.isArray(v) ? v.map((x) => str(doc, x)) : v === null ? (btn ? 'Off' : null) : str(doc, v), null);
  }
  plainForm(doc);
};
/** Gives fields a look of their own where the file leaves drawing them to the program that shows it, or says that all have to be drawn again. */
export const drawMissing = ({ doc, embeds, faces }: Ctx, pages: Ref[]) => {
  const all = doc.get(acro(doc)?.get('NeedAppearances')) === true;
  for (const n of places(doc, pages).keys()) {
    const r = new Ref(n), old = doc.dict(r), kind = isWidget(doc, old) ? kindOf(doc, old) : null;
    if (!old || !kind || kind === 'sign') continue;
    const btn = kind === 'check' || kind === 'radio' || kind === 'button', look = doc.get(doc.dict(old.get('AP'))?.get('N'));
    if (btn && look !== null) {
      // The value says which one is on where the box itself doesn't.
      const v = doc.get(up(doc, old, 'V')), is = v instanceof Name ? v.name : null, on = onState(doc, old);
      if (kind === 'button' || !states(doc, old)?.has(on) || is === null || (old.has('AS') && !all) || (kind === 'radio' && old.has('AS') && is === on)) continue;
      const d: Dict = new Map(old);
      d.set('AS', N(is === on ? on : offState(doc, d)));
      doc.put(r, d);
      continue;
    }
    if (kind === 'button' || (look instanceof Stream && !all)) continue;
    const d: Dict = new Map(old), before = [...lost], V = doc.get(up(doc, d, 'V')), list = Array.isArray(V) ? V.map((x) => str(doc, x)) : V === null ? [] : [str(doc, V)], opts = optsOf(doc, d);
    d.set('AP', dict({ N: kind === 'check' || kind === 'radio' ? drawMark(doc, d, kind === 'radio', (doc.name(d.get('AS')) || 'Off') !== 'Off') : drawText(doc, d, embeds, faces, kind === 'text' ? shownAs(doc, d, list[0] ?? '') : opts.find((o) => o.v === list[0])?.l ?? list[0] ?? '', kind === 'list' ? opts.map((o) => ({ l: o.l, on: list.includes(o.v) })) : null) }));
    // A look with letters that no font here has is better than question marks.
    if (look instanceof Stream && lost.size > before.length) { lost.clear(); for (const c of before) lost.add(c); continue; }
    doc.put(r, d);
  }
};
/** The faces that drawing any of the fields can take. */
export const formFaces = (doc: Doc, pages: Ref[]): string[] => [...new Set([...places(doc, pages).keys()].flatMap((n) => { const d = doc.dict(new Ref(n)); return isWidget(doc, d) && /^(text|combo|list)$/.test(kindOf(doc, d) ?? '') ? [look(doc, d).face] : []; }))];
