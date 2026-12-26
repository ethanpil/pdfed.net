import { readFileSync } from 'node:fs';
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import type { ShapeSpec } from '../src/core/annots';
import { Doc, Name, PStr, Ref, ser, Stream, toLatin1, type Obj } from '../src/core/cos';
import type { Engine, ItemInfo } from '../src/core/engine';
import { decodeStream } from '../src/core/filters';
import { allFaces, FAMILY_LIST, faceKey, likeName } from '../src/core/families';
import { moveFree, type Free } from '../src/core/freetext';
import { TTF } from '../src/core/fonts';
import { apply, inv, turn, within, type Mat } from '../src/core/geom';
import { matches } from '../src/core/read';
import { diff, makeEngine } from './node-engine';

const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwC2Z16AID7tRRRURowfQ9GnkmDt8J//2Q==';
const REG = { scale: 1, x: 0, y: 0, w: 612, h: 792 };
const shape = (x: number, o: Partial<ShapeSpec> = {}): ShapeSpec => ({ kind: 'rect', geo: [x, 100, x + 50, 150], color: [1, 0, 0], fill: [0, 1, 0], width: 2, alpha: 0.5, ...o });
const items = (e: Engine, id: number, page: number) => e.content(id, page).items;
const words = (e: Engine, id: number, page: number) => items(e, id, page).map((i) => i.chars?.join(''));
const addText = async (e: Engine, id: number, page: number, text: string, width = 0) => {
  await e.textBegin(id, page, null, 1, { m: [1, 0, 0, 1, 72, 700], width, style: { family: 'arimo', bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } });
  await e.textOp({ t: 'ins', at: 0, del: 0, text });
  e.textCommit();
};
/** One-page file with a content stream and one XObject named X. */
const file = (content: string, xobj: string, res = '') => {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</XObject<</X 5 0 R>>${res}>>/Contents 4 0 R>>`, `<</Length ${content.length}>>\nstream\n${content}\nendstream`, xobj, '<</Type/OCG/Name(L)>>'];
  let s = '%PDF-1.4\n';
  const off = objs.map((o, i) => { const at = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const x = s.length;
  s += `xref\n0 7\n0000000000 65535 f \n${off.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 7/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(s, 'latin1'));
};
const form = (ops: string) => `<</Type/XObject/Subtype/Form/BBox[0 0 200 200]/Length ${ops.length}>>\nstream\n${ops}\nendstream`;
const image = '<</Type/XObject/Subtype/Image/Width 1/Height 1/BitsPerComponent 8/ColorSpace/DeviceRGB/Length 3>>\nstream\nAAA\nendstream';

test('undoing text and then drawing saves intact objects', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'Hello');
  e.undo(id);
  for (const x of [100, 200, 300]) e.addShape(id, 0, shape(x));
  const j = e.open(e.save(id)).id;
  expect(items(e, j, 0)).toHaveLength(3);
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
});

test('fonts still save after undo and redo', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'Hello');
  e.undo(id); e.redo(id);
  await addText(e, id, 0, 'World');
  const j = e.open(e.save(id)).id;
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
});

test('a page that reuses an undone page’s number keeps its content', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(100));
  e.insertBlank(id, 1, 612, 792);
  expect(items(e, id, 1)).toHaveLength(0);
  e.undo(id);
  await e.duplicatePages(id, [0]);
  e.addShape(id, 1, shape(200));
  expect(items(e, id, 1)).toHaveLength(2);
});

test('text is written to its own page when pages move during editing', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.insertBlank(id, 1, 612, 792); e.insertBlank(id, 2, 612, 792);
  for (const [i, s] of ['One', 'Two', 'Three'].entries()) await addText(e, id, i, s);
  await e.textBegin(id, 1, 0, 1);
  await e.textOp({ t: 'ins', at: 3, del: 0, text: '!' });
  e.deletePages(id, [0]);
  e.textCommit();
  expect([words(e, id, 0), words(e, id, 1)]).toEqual([['Two!'], ['Three']]);
});

test('operands and Do on separate lines can be split and replaced', async () => {
  const e = await makeEngine();
  const a = e.open(file('q 1 0 0 1 100 100 cm\n/X\nDo\nQ', form('0 0 50 50 re f 60 60 20 20 re f'))).id;
  e.ungroup(a, 0, 0);
  expect(items(e, a, 0).map((i) => i.kind)).toEqual(['path', 'path']);
  const b = e.open(file('q 100 0 0 100 100 100 cm\n/X\nDo\nQ', image)).id;
  e.addImage(b, 0, { w: 1, h: 1, rgb: Uint8Array.of(255, 0, 0) }, [1, 0, 0, 1, 0, 0], 0);
  const at = (642 * 612 + 150) * 4;
  expect([...e.render(b, 0, REG).data.slice(at, at + 3)]).toEqual([255, 0, 0]);
});

test('a shape can’t be left with neither fill nor line', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(100, { width: 0 }));
  e.addShape(id, 0, shape(200));
  expect(() => e.restyle(id, 0, [0], { fill: null })).toThrow(/fill or a line/);
  expect(items(e, id, 0)).toHaveLength(2);
  e.restyle(id, 0, [1], { fill: null });
  expect(items(e, id, 0)[1].fill).toBeNull();
});

test('moving neighbours together keeps each on its own layer', async () => {
  const e = await makeEngine();
  const sq = (x: number) => `q ${x} 0 50 50 re f Q\n`;
  const { id } = e.open(file(`/OC /L BDC\n${sq(0)}${sq(100)}EMC\n${sq(200)}`, image, '/Properties<</L 6 0 R>>'));
  expect(items(e, id, 0).map((i) => i.oc)).toEqual([6, 6, 0]);
  e.transform(id, 0, [1, 2], [1, 0, 0, 1, 5, 5]);
  expect(items(e, id, 0).map((i) => i.oc)).toEqual([6, 6, 0]);
});

test('edits made after a version was written stay unsaved', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(100));
  const vi = e.version(id);
  e.addShape(id, 0, shape(200));
  expect(e.markSaved(id, vi).dirty).toBe(true);
  expect(e.markSaved(id, e.version(id)).dirty).toBe(false);
});

/** Pixel colour in page coordinates. */
const px = (e: Engine, id: number, page: number, x: number, y: number) => [...e.render(id, page, REG).data.slice(((792 - y) * 612 + x) * 4, ((792 - y) * 612 + x) * 4 + 3)];
/** One-page file; objects 1 to 4 are the catalog, page tree, page and content. */
const pdf = (o: { content?: string; res?: string; page?: string; cat?: string; more?: string[] }) => {
  const c = o.content ?? '';
  const objs = [`<</Type/Catalog/Pages 2 0 R${o.cat ?? ''}>>`, '<</Type/Pages/Kids[3 0 R]/Count 1>>', `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<<${o.res ?? ''}>>/Contents 4 0 R${o.page ?? ''}>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`, ...(o.more ?? [])];
  let s = '%PDF-1.4\n';
  const off = objs.map((x, i) => { const at = s.length; s += `${i + 1} 0 obj\n${x}\nendobj\n`; return at; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(s, 'latin1'));
};

test('form fields are drawn, and keep their look on copied pages', async () => {
  const look = '0 0 1 rg 0 0 100 100 re f';
  const f = () => pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]>>', more: ['<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/V(x)/F 4/P 3 0 R/Rect[100 100 200 200]/AP<</N 6 0 R>>>>', `<</Type/XObject/Subtype/Form/BBox[0 0 100 100]/Length ${look.length}>>\nstream\n${look}\nendstream`] });
  const e = await makeEngine(), a = e.open(f()).id, b = e.create(612, 792).id;
  await e.duplicatePages(a, [0]);
  await e.insertFile(b, 1, f());
  for (const [id, page] of [[a, 0], [a, 1], [b, 1]]) expect(px(e, id, page, 150, 150)).toEqual([0, 0, 255]);
  const bg = e.lift(a, 0, [], [], REG, null).bg.data;
  expect([...bg.slice((642 * 612 + 150) * 4, (642 * 612 + 150) * 4 + 3)]).toEqual([0, 0, 255]);
  const j = e.open(e.save(a)).id;
  for (const page of [0, 1]) expect(px(e, j, page, 150, 150)).toEqual([0, 0, 255]);
  e.close(a); e.close(b); e.close(j);
});

test('a form field on a hidden layer stays hidden on copied pages', async () => {
  const look = '0 0 1 rg 0 0 100 100 re f';
  const f = () => pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]>>/OCProperties<</OCGs[7 0 R]/D<</OFF[7 0 R]>>>>', more: ['<</Type/Annot/Subtype/Widget/OC 7 0 R/FT/Tx/T(a)/F 4/P 3 0 R/Rect[100 100 200 200]/AP<</N 6 0 R>>>>', `<</Type/XObject/Subtype/Form/BBox[0 0 100 100]/Length ${look.length}>>\nstream\n${look}\nendstream`, '<</Type/OCG/Name(H)>>'] });
  const e = await makeEngine(), a = e.open(f()).id, b = e.create(612, 792).id;
  await e.duplicatePages(a, [0]);
  const r = await e.insertFile(b, 1, f());
  expect([px(e, a, 1, 150, 150), px(e, b, 1, 150, 150)]).toEqual([[255, 255, 255], [255, 255, 255]]);
  e.toggleLayer(b, r.info.layers[0].id, true);
  expect(px(e, b, 1, 150, 150)).toEqual([0, 0, 255]);
});

test('hidden layers stay hidden and listed when pages are inserted', async () => {
  const f = pdf({ content: '/OC /L BDC 1 0 0 rg 100 100 100 100 re f EMC', res: '/Properties<</L 5 0 R>>', cat: '/OCProperties<</OCGs[5 0 R 6 0 R]/D<</OFF[5 0 R]>>>>', more: ['<</Type/OCG/Name(Hid)>>', '<</Type/OCG/Name(Unused)>>'] });
  const e = await makeEngine(), { id } = e.create(612, 792), r = await e.insertFile(id, 1, f);
  expect(px(e, id, 1, 150, 150)).toEqual([255, 255, 255]);
  expect(r.info.layers.map((l) => [l.name, l.on])).toEqual([['Hid', false]]);
  e.toggleLayer(id, r.info.layers[0].id, true);
  expect(px(e, id, 1, 150, 150)).toEqual([255, 0, 0]);
});

test('text that is painted and clips keeps clipping', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ content: 'q BT /F 200 Tf 5 Tr 1 0 0 1 100 100 Tm (M) Tj ET 1 0 0 rg 0 0 600 600 re f Q', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  const before = e.render(id, 0, REG).data;
  e.transform(id, 0, [1], [1, 0, 0, 1, 0, 0]);
  expect(px(e, id, 0, 400, 400)).toEqual([255, 255, 255]);
  expect(diff(before, e.render(id, 0, REG).data)).toBeLessThan(0.001);
});

test('ordinary text beside clipping text is not painted again', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ content: 'q BT /F 100 Tf 1 0 0 1 50 500 Tm (A) Tj 5 Tr 1 0 0 1 100 100 Tm (M) Tj ET 1 0 0 rg 0 0 600 300 re f Q', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  const before = e.render(id, 0, REG).data, n = items(e, id, 0).length;
  e.transform(id, 0, [n - 1], [1, 0, 0, 1, 0, 0]);
  expect(items(e, id, 0)).toHaveLength(n);
  expect(diff(before, e.render(id, 0, REG).data)).toBeLessThan(0.001);
  e.transform(id, 0, [n - 1], [1, 0, 0, 1, 200, 0]);
  expect(items(e, id, 0)).toHaveLength(n);
});

test('form fields land in place on copies of pages with unbalanced state', async () => {
  const look = '0 0 1 rg 0 0 100 100 re f';
  const e = await makeEngine();
  for (const content of ['q 2 0 0 2 0 0 cm', 'Q 2 0 0 2 0 0 cm 0 0 1 1 re f']) {
    const { id } = e.open(pdf({ content, page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]>>', more: ['<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/F 4/P 3 0 R/Rect[100 100 200 200]/AP<</N 6 0 R>>>>', `<</Type/XObject/Subtype/Form/BBox[0 0 100 100]/Length ${look.length}>>\nstream\n${look}\nendstream`] }));
    await e.duplicatePages(id, [0]);
    expect(px(e, id, 1, 150, 150)).toEqual([0, 0, 255]);
    expect(px(e, id, 1, 300, 300)).toEqual([255, 255, 255]);
  }
});

test('shapes with a zero width line keep their colour', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(100, { kind: 'line', geo: [100, 100.5, 300, 100.5], width: 0, fill: null, alpha: 1, dash: true }));
  const near = [99, 100, 101].map((y) => px(e, id, 0, 200, y));
  expect(near.some(([r, g]) => r > 200 && g < 150)).toBe(true);
  expect(near.some(([r]) => r < 100)).toBe(false);
  expect(e.addShape(id, 0, shape(100, { width: 0, fill: null })).sel?.items).toHaveLength(1);
});

test('edited text replaces itself when objects below it are deleted', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(10));
  await addText(e, id, 0, 'Hi');
  e.addShape(id, 0, shape(100));
  await e.textBegin(id, 0, 1, 1);
  await e.textOp({ t: 'ins', at: 2, del: 0, text: '!' });
  e.remove(id, 0, [0]);
  e.textCommit();
  expect(words(e, id, 0)).toEqual(['Hi!', undefined]);
  await e.textBegin(id, 0, 0, 1);
  await e.textOp({ t: 'ins', at: 0, del: 0, text: 'x' });
  e.remove(id, 0, [0]);
  expect(() => e.textCommit()).toThrow();
  expect(words(e, id, 0)).toEqual([undefined]);
});

test('stretching a box keeps its line width and lands on the asked-for edges', async () => {
  const e = await makeEngine();
  for (const [ctm, x0, y0] of [['1 0 0 1 0 0', 100, 100], ['0 2 -2 0 400 0', 100, 100], ['.5 0 0 -.5 0 792', 100, 100]] as [string, number, number][]) {
    const { id } = e.open(file(`q ${ctm} cm 0 0 300 300 re W n 4 w 1 0 0 RG ${x0} ${y0} 60 40 re S Q`, image));
    const a = items(e, id, 0)[0], b = a.box, T = [2, 0, 0, 1, 10 - b[0], 20 - b[1]] as const;
    e.transform(id, 0, [0], T);
    const z = items(e, id, 0)[0];
    expect(z.lw).toBeCloseTo(a.lw!, 3);
    [T[0] * b[0] + T[4], b[1] + T[5], T[0] * b[2] + T[4], b[3] + T[5]].forEach((v, i) => expect(z.box[i]).toBeCloseTo(v, 2));
  }
});

test('a stretched line stays a line', async () => {
  const e = await makeEngine(), { id } = e.open(file('4 w 100 100 m 200 100 l S', image));
  e.transform(id, 0, [0], [1.5, 0, 0, 1, 0, 0]);
  const z = items(e, id, 0)[0];
  expect(z.lw).toBeCloseTo(4, 6);
  expect(z.box[3] - z.box[1]).toBeCloseTo(4, 3);
});

test('a tilted image keeps its shape when resized, and crops along its own sides', async () => {
  const e = await makeEngine(), { id } = e.open(file('q 200 0 0 100 100 300 cm /X Do Q', image)), r = Math.PI / 6;
  e.transform(id, 0, [0], turn(r, 200, 350));
  let o = items(e, id, 0)[0];
  const size = () => [o.fb![2] - o.fb![0], o.fb![3] - o.fb![1]];
  expect(o.ang).toBeCloseTo(r, 4);
  expect(size()[0]).toBeCloseTo(200, 1); expect(size()[1]).toBeCloseTo(100, 1);
  e.transform(id, 0, [0], within(o.F!, [1.5, 0, 0, 1, -0.5 * o.fb![0], 0]));
  o = items(e, id, 0)[0];
  expect(o.ang).toBeCloseTo(r, 4);
  expect(size()[0]).toBeCloseTo(300, 1); expect(size()[1]).toBeCloseTo(100, 1);
  const b = o.fb!;
  e.cropItem(id, 0, 0, [b[0] + 50, b[1], b[2], b[3] - 20], o.F);
  o = items(e, id, 0)[0];
  expect(size()[0]).toBeCloseTo(250, 1); expect(size()[1]).toBeCloseTo(80, 1);
  // Turning it back leaves a plain upright image, still cropped.
  e.transform(id, 0, [0], turn(-r, 200, 350));
  o = items(e, id, 0)[0];
  expect(o.fb).toBeUndefined();
  expect(o.box[2] - o.box[0]).toBeCloseTo(250, 1); expect(o.box[3] - o.box[1]).toBeCloseTo(80, 1);
});

test('a tilted box keeps its line width and angle when stretched', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), r = 0.4;
  e.addShape(id, 0, shape(100, { width: 6 }));
  e.transform(id, 0, [0], turn(r, 125, 125));
  const a = items(e, id, 0)[0];
  e.transform(id, 0, [0], within(a.F!, [2, 0, 0, 1, -a.fb![0], 0]));
  const z = items(e, id, 0)[0];
  expect(z.lw).toBeCloseTo(6, 3); expect(z.ang).toBeCloseTo(r, 4);
  [a.fb![0], a.fb![1], 2 * a.fb![2] - a.fb![0], a.fb![3]].forEach((v, i) => expect(z.fb![i]).toBeCloseTo(v, 1));
});

test('tilted text can be edited in place', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'Hello');
  e.transform(id, 0, [0], turn(0.5, 100, 700));
  const at = apply(inv(items(e, id, 0)[0].F!), ...(items(e, id, 0)[0].m!.slice(4) as [number, number]));
  await e.textBegin(id, 0, 0, 1);
  await e.textOp({ t: 'ins', at: 5, del: 0, text: ' there' });
  e.textCommit();
  const o = items(e, id, 0)[0], now = apply(inv(o.F!), ...(o.m!.slice(4) as [number, number]));
  expect(o.chars!.join('')).toBe('Hello there');
  expect(o.ang).toBeCloseTo(0.5, 3);
  expect(now[1]).toBeCloseTo(at[1], 1);
});

test('an arrow is one object', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, shape(100, { kind: 'line', heads: [false, true] }));
  expect(items(e, id, 0)).toHaveLength(1);
});

const HELV = '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>>>';
const stream = (dict: string, body: string) => `<<${dict}/Length ${body.length}>>\nstream\n${body}\nendstream`;
const picture = (rgb: string) => stream('/Type/XObject/Subtype/Image/Width 1/Height 1/BitsPerComponent 8/ColorSpace/DeviceRGB', rgb);
/** Type into a text on the first page, over the next `del` characters. */
const type = async (e: Engine, id: number, at: number, text: string, del = 0, item = 0) => {
  await e.textBegin(id, 0, item, 1);
  await e.textOp({ t: 'ins', at, del, text });
  e.textCommit();
};
/** Where the lines of an upright text start and end on the first page, and how high they sit. */
const lines = (e: Engine, id: number, item = 0) => { const { m, lines: ls } = items(e, id, 0)[item]; return ls!.map((l) => ({ x0: m![4] + l.xs[0], x1: m![4] + l.xs[l.xs.length - 1], y: m![5] + l.v })); };
/** Every string and stream in a saved file, unpacked. */
const held = (b: Uint8Array) => {
  const d = new Doc(b), seen = new Set<number>(), out: string[] = [];
  const walk = (o: Obj | undefined) => {
    if (o instanceof Ref) { if (!seen.has(o.num)) { seen.add(o.num); walk(d.get(o)); } }
    else if (o instanceof PStr) out.push(toLatin1(o.b));
    else if (o instanceof Stream) { walk(o.dict); out.push(toLatin1(d.data(o))); }
    else if (Array.isArray(o) || o instanceof Map) for (const x of o.values()) walk(x);
  };
  walk(d.root);
  return out.join('\n');
};

test('what was deleted or replaced is not in the saved file', async () => {
  const e = await makeEngine();
  const f = () => e.open(pdf({ res: `${HELV}/XObject<</A 5 0 R/B 6 0 R>>`, content: 'q 100 0 0 100 100 100 cm /A Do Q q 100 0 0 100 300 100 cm /B Do Q /Span <</ActualText(Secret words)>> BDC BT /F 14 Tf 72 700 Td (Secret words) Tj ET EMC', page: '/Thumb 7 0 R', more: [picture('AAA'), picture('BBB'), picture('Secret thumbnail')] })).id;
  const a = f();
  e.remove(a, 0, [0]);
  await type(e, a, 0, 'Open', 6, 1);
  expect(held(e.save(a))).not.toMatch(/AAA|Secret/);
  expect(held(e.save(a))).toContain('BBB');
  // Pages share what they draw for as long as one of them does.
  const b = f();
  await e.duplicatePages(b, [0]);
  e.remove(b, 0, [0]);
  expect(held(e.save(b))).toContain('AAA');
  expect(held(e.save(b, [0]))).not.toContain('AAA');
  e.deletePages(b, [1]);
  expect(held(e.save(b))).not.toContain('AAA');
  // A reply refers to the comment it answers.
  const note = (s: string) => `<</Type/Annot/Subtype/Text/Rect[0 0 9 9]/Contents${s}>>`, c = e.open(pdf({ page: '/Annots[5 0 R 6 0 R]', more: [note('(Secret)'), note('(Fine)/IRT 5 0 R')] })).id;
  e.remove(c, 0, [], [5]);
  expect(held(e.save(c))).not.toContain('Secret');
  expect(held(e.save(c))).toContain('Fine');
  // One that is on two pages is only gone from the first.
  const d = e.open(pdf({ cat: '/Pages 6 0 R', page: '/Annots[5 0 R]', more: [note('(Shared)'), '<</Type/Pages/Kids[3 0 R 7 0 R]/Count 2>>', '<</Type/Page/Parent 6 0 R/MediaBox[0 0 9 9]/Annots[5 0 R]>>'] })).id;
  e.remove(d, 0, [], [5]);
  expect([0, 1].map((i) => e.content(d, i).annots.length)).toEqual([0, 1]);
});

test('what a group borrows from its page is saved', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ res: '/XObject<</G 5 0 R/A 6 0 R/B 7 0 R>>', content: '/G Do', more: [stream('/Type/XObject/Subtype/Form/BBox[0 0 612 792]', 'q 100 0 0 100 100 100 cm /A Do Q'), picture('AAA'), picture('BBB')] }));
  e.addShape(id, 0, shape(400));
  const j = e.open(e.save(id)).id;
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
  expect(px(e, j, 0, 150, 150)).toEqual([65, 65, 65]);
});

test('form values go with their page, and come back with it', async () => {
  const f = pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]>>', more: ['<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/V(Secret)/F 4/P 3 0 R/Rect[100 100 200 200]>>'] });
  const e = await makeEngine(), { id } = e.open(f);
  e.insertBlank(id, 1, 200, 200);
  expect(held(e.save(id, [1]))).not.toContain('Secret');
  e.deletePages(id, [0]);
  expect(held(e.save(id))).not.toContain('Secret');
  e.undo(id);
  expect(held(e.save(id))).toContain('Secret');
});

/** Two tagged pages with a line each, the first one also with a picture, and bookmarks to both. */
const tagged = () => pdf({
  cat: '/Pages 5 0 R/StructTreeRoot 8 0 R/Outlines 15 0 R/Names<</Dests<</Names[(two)[6 0 R/Fit]]>>>>', page: '/StructParents 0', res: `${HELV}/XObject<</A 7 0 R>>`,
  content: '/P <</MCID 0>> BDC BT /F 14 Tf 72 700 Td (First line) Tj ET EMC /Figure <</MCID 1>> BDC q 100 0 0 100 100 300 cm /A Do Q EMC',
  more: [
    '<</Type/Pages/Kids[3 0 R 6 0 R]/Count 2>>', `<</Type/Page/Parent 5 0 R/MediaBox[0 0 612 792]/StructParents 1/Resources<<${HELV}>>/Contents 9 0 R>>`, picture('AAA'),
    '<</Type/StructTreeRoot/K 10 0 R/ParentTree<</Nums[0[11 0 R 12 0 R]1[13 0 R]]>>>>', stream('', '/P <</MCID 0>> BDC BT /F 14 Tf 72 700 Td (Second line) Tj ET EMC'),
    '<</S/Document/P 8 0 R/K[11 0 R 14 0 R 13 0 R]/Alt(Whole file)>>', '<</S/P/P 10 0 R/Pg 3 0 R/K 0/ActualText(Line one)>>', '<</S/Figure/P 14 0 R/Pg 3 0 R/K[1<</Type/OBJR/Obj 7 0 R>>]/Alt(Ann at work)>>',
    '<</S/P/P 10 0 R/Pg 6 0 R/K<</Type/MCR/MCID 0>>/ActualText(Line two)>>', '<</S/Sect/P 10 0 R/K 12 0 R/Alt(About Ann)>>',
    '<</Type/Outlines/First 16 0 R/Last 19 0 R/Count 4>>', '<</Title(A)/Parent 15 0 R/Next 17 0 R/Dest[3 0 R/Fit]>>', '<</Title(B)/Parent 15 0 R/Prev 16 0 R/Next 19 0 R/A<</S/GoTo/D(two)>>/First 18 0 R/Last 18 0 R/Count 1>>',
    '<</Title(C)/Parent 17 0 R/Dest[3 0 R/Fit]>>', '<</Title(D)/Parent 15 0 R/Prev 17 0 R/Dest[6 0 R/Fit]>>',
  ],
});
test('operators stay apart when what stood between them goes', async () => {
  // Many programs leave out every space that isn't needed.
  const content = "BT/F 14 Tf 1 0 0 1 72 700 Tm(One)Tj 0 -40 Td[(Two)]TJ 14 TL 0 Tc(Three)' 40 TL 0 Tw(Four)' ET q 100 0 0 100 100 300 cm/A Do Q";
  const e = await makeEngine(), { id } = e.open(pdf({ res: `${HELV}/XObject<</A 5 0 R>>`, content, more: [picture('AAA')] })), known = new Set("BT ET q Q cm Tf Tm Td Tj TJ TL Tc Tw Tz Tr Ts T* ' Do BDC EMC rg RG g G w re W n".split(' '));
  const page = () => { const d = new Doc(e.save(id)); return toLatin1(d.data(d.get(d.dict(d.arr(d.dict(d.dict(d.root)!.get('Pages'))!.get('Kids'))[0])!.get('Contents')) as Stream)); };
  const odd = () => page().replace(/\((?:\\.|[^\\)])*\)|<<[^>]*>>|<[^>]*>|\/[^\s/()<>[\]]*/g, ' ').split(/[\s[\]]+/).filter((w) => w && !/^[-+.\d]+$/.test(w) && !known.has(w));
  expect(odd()).toEqual([]);
  const n = e.content(id, 0).items.length;
  expect(n).toBeGreaterThan(3);
  for (let i = 0; i < n; i++) {
    for (const f of [() => e.transform(id, 0, [i], [1, 0, 0, 1, 5, 0]), () => e.remove(id, 0, [i]), () => e.arrange(id, 0, [i], 'front'), () => e.arrange(id, 0, [(i + 1) % n], { before: i })]) { f(); expect(odd()).toEqual([]); e.undo(id); }
  }
});

test('descriptions in a file go with what they describe', async () => {
  const e = await makeEngine(), { id } = e.open(tagged());
  e.transform(id, 0, [1], [1, 0, 0, 1, 50, 0]);
  expect(held(e.save(id))).toMatch(/Ann at work[^]*Line two|Line two[^]*Ann at work/);
  e.remove(id, 0, [1]);
  expect(held(e.save(id))).not.toMatch(/Ann|AAA/);
  expect(held(e.save(id))).toMatch(/Line one/);
  e.undo(id);
  expect(held(e.save(id))).toMatch(/About Ann/);
  await type(e, id, 0, 'My ');
  expect(held(e.save(id))).not.toMatch(/Line one/);
  expect(held(e.save(id))).toMatch(/Whole file/);
  expect(held(e.save(id))).toMatch(/Ann at work/);
});

test('descriptions are still found after something was moved', async () => {
  const line = (n: number, y: number, t: string) => `/P <</MCID ${n}>> BDC BT /F 14 Tf 72 ${y} Td (${t}) Tj ET EMC`, words = (n: string, up: number, id: number) => `<</S/Span/P ${up} 0 R/Pg 3 0 R/K ${id}/ActualText(said ${n})>>`;
  const file = pdf({
    cat: '/Pages 2 0 R/StructTreeRoot 6 0 R', page: '/StructParents 0', res: `${HELV}/XObject<</A 5 0 R>>`,
    content: `/Figure <</MCID 0>> BDC q 100 0 0 100 100 300 cm /A Do Q EMC ${line(1, 700, 'A line of text and')} ${line(2, 684, 'one that follows it')} ${line(3, 500, 'left')} ${line(4, 450, 'right')} 0 0 1 rg /P <</MCID 5>> BDC 300 100 50 50 re f EMC`,
    more: [
      picture('AAA'), '<</S/Document/Type/StructTreeRoot/K[7 0 R 8 0 R 9 0 R 10 0 R 13 0 R]/ParentTree<</Nums[0[7 0 R 8 0 R 9 0 R 11 0 R 12 0 R 13 0 R]]>>>>', '<</S/Figure/P 6 0 R/Pg 3 0 R/K 0/Alt(said picture)>>', words('first', 6, 1), words('second', 6, 2),
      '<</S/Figure/P 6 0 R/K[11 0 R 12 0 R]/Alt(said chart)>>', words('left', 10, 3), words('right', 10, 4), words('box', 6, 5),
    ],
  });
  const e = await makeEngine(), { id } = e.open(file), said = () => [...new Set(held(e.save(id)).match(/said \w+/g))].map((x) => x.slice(5)).sort().join(' ');
  const at = (f: (x: ItemInfo) => boolean) => e.content(id, 0).items.findIndex(f), text = (t: string) => at((x) => x.kind === 'text' && x.chars!.join('').startsWith(t)), image = () => at((x) => x.kind === 'image');
  expect(said()).toBe('box chart first left picture right second');
  // In front of everything, and on a layer.
  e.arrange(id, 0, [image()], 'front');
  e.arrange(id, 0, [image()], 'back');
  expect(said()).toMatch(/picture/);
  e.remove(id, 0, [image()]);
  expect(said()).toBe('box chart first left right second');
  // A text made of two tagged lines is written as one.
  e.transform(id, 0, [text('A line')], [1, 0, 0, 1, 5, 0]);
  expect(said()).toMatch(/first.*second/);
  e.remove(id, 0, [text('A line')]);
  expect(said()).toBe('box chart left right');
  // Things moved together stay apart, and what's put behind another isn't taken for a part of it.
  e.transform(id, 0, [text('left'), text('right')], [1, 0, 0, 1, 5, 0]);
  e.arrange(id, 0, [text('left')], { before: at((x) => x.kind === 'path') });
  e.remove(id, 0, [text('left')]);
  expect(said()).toBe('box chart right');
  // The description of a whole goes with the last part.
  e.remove(id, 0, [text('right')]);
  expect(said()).toBe('box');
});

test('tags and bookmarks go with their page, and come back with it', async () => {
  const e = await makeEngine(), { id } = e.open(tagged());
  /** Titles of the bookmarks, read in both directions, and how many a list says it shows. */
  const marks = (b: Uint8Array) => {
    const d = new Doc(b), text = (r: Obj | undefined) => toLatin1((d.dict(r)!.get('Title') as PStr).b);
    const level = (r: Obj | undefined): string => {
      const o = d.dict(r)!, there: string[] = [], back: string[] = [];
      for (let x = o.get('First'); x; x = d.dict(x)!.get('Next')) there.push(text(x) + (d.dict(x)!.has('First') ? level(x) : ''));
      for (let x = o.get('Last'); x; x = d.dict(x)!.get('Prev')) back.unshift(text(x));
      expect(back).toEqual(there.map((x) => x[0]));
      return `(${there.join('')}:${d.num(o.get('Count'))})`;
    };
    return level(d.dict(d.root)!.get('Outlines'));
  };
  expect(marks(e.save(id))).toBe('(AB(C:1)D:4)');
  const two = e.save(id, [1]);
  expect(held(two)).toMatch(/Line two/);
  expect(held(two)).not.toMatch(/Ann|Line one|First line|AAA/);
  expect(marks(two)).toBe('(BD:2)');
  // One that leads nowhere stays for the sake of those below it.
  e.deletePages(id, [1]);
  expect(held(e.save(id))).not.toMatch(/Line two|Second line/);
  expect(marks(e.save(id))).toBe('(AB(C:1):3)');
  e.undo(id);
  expect(held(e.save(id))).toMatch(/Line two/);
  expect(marks(e.save(id))).toBe('(AB(C:1)D:4)');
});

test('page labels stay with their pages', async () => {
  const page = '<</Type/Page/Parent 5 0 R/MediaBox[0 0 612 792]>>';
  const e = await makeEngine(), { id } = e.open(pdf({
    cat: '/Pages 5 0 R/PageLabels<</Nums[0<</S/r>>2<</S/D/St 7/P(A-)>>]>>', content: '',
    more: ['<</Type/Pages/Kids[3 0 R 6 0 R 7 0 R 8 0 R 9 0 R]/Count 5>>', page, page, page, page],
  }));
  /** The labels as another reader shows them. */
  const labels = (b = e.save(id)) => {
    const d = new Doc(b), l = d.arr(d.dict(d.dict(d.root)!.get('PageLabels'))!.get('Nums')), out: string[] = [];
    for (let i = 0; i < d.num(d.dict(d.dict(d.root)!.get('Pages'))!.get('Count')); i++) {
      let k = l.length - 2;
      while (d.num(l[k]) > i) k -= 2;
      const r = d.dict(l[k + 1])!, n = d.num(r.get('St'), 1) + i - d.num(l[k]);
      out.push((r.has('P') ? toLatin1((r.get('P') as PStr).b) : '') + (d.name(r.get('S')) === 'r' ? ['', 'i', 'ii', 'iii', 'iv'][n] : n));
    }
    return out.join(' ');
  };
  expect(labels()).toBe('i ii A-7 A-8 A-9');
  e.deletePages(id, [0]);
  expect(labels()).toBe('i A-7 A-8 A-9');
  e.undo(id);
  expect(labels()).toBe('i ii A-7 A-8 A-9');
  e.movePages(id, [0], 4);
  expect(labels().split(' ').sort().join(' ')).toBe('A-7 A-8 A-9 i ii');
  expect(labels()).toMatch(/^i A-7 .*ii/);
  e.undo(id);
  await e.duplicatePages(id, [1]);
  expect(labels()).toBe('i ii iii A-7 A-8 A-9');
  expect(labels(e.save(id, [3, 4]))).toBe('A-7 A-8');
});

test('long words and dashes stay whole when a text is opened again', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), s = 'See https://example.com/a/very/long/address/that/does/not/fit from 2010–2020–2030–2040 on';
  await addText(e, id, 0, s, 100);
  for (let i = 0; i < 3; i++) await type(e, id, 0, 'S', 1);
  expect(words(e, id, 0)).toEqual([s]);
});

test('letter-spaced text keeps its spacing', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 14 Tf 3 Tc 100 600 Td (ANNUAL REPORT) Tj ET' })), before = lines(e, id)[0].x1;
  for (let i = 0; i < 2; i++) await type(e, id, 0, 'A', 1);
  expect(words(e, id, 0)).toEqual(['ANNUAL REPORT']);
  expect(lines(e, id)[0].x1).toBeCloseTo(before, 1);
});

test('kerning goes along with the text size', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 40 Tf 100 600 Td [(A) 120 (V) 120 (A) -90 (l) -90 (l)] TJ ET' })), w = () => { const [l] = lines(e, id); return l.x1 - l.x0; }, before = w();
  await e.formatBlocks(id, 0, [0], [{ t: 'fmt', a: 0, b: 1, patch: { size: 8 } }]);
  expect(words(e, id, 0)).toEqual(['AVAll']);
  expect(w()).toBeCloseTo(before / 5, 1);
});

test('several raised characters stay in their line', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 12 Tf 100 600 Td (x) Tj /F 7 Tf 5 Ts (2) Tj /F 12 Tf 0 Ts ( + y) Tj /F 7 Tf 5 Ts (2) Tj /F 12 Tf 0 Ts ( = z) Tj ET' }));
  for (const s of ['x2 + y2 = z', '!x2 + y2 = z', '!!x2 + y2 = z']) { expect(words(e, id, 0)).toEqual([s]); await type(e, id, 0, '!'); }
});

test('slightly tilted text stays in place when it is edited', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ res: HELV, content: 'BT /F 12 Tf 72 740 Td (Straight) Tj ET BT /F 12 Tf 0.999997 0.002443 -0.002443 0.999997 300 650 Tm (Tilted) Tj ET' })), before = e.render(id, 0, REG).data;
  await type(e, id, 0, 'T', 1, 1);
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
});

test('centered and right-aligned lines stay in place when one of them is edited', async () => {
  const e = await makeEngine();
  // Two lines of 49.01 and 95.72 pt.
  for (const [at, x] of [[0.5, 300], [1, 400]]) {
    const { id } = e.open(pdf({ res: HELV, content: `BT /F 14 Tf 1 0 0 1 ${x - 49.014 * at} 700 Tm (Reports) Tj 1 0 0 1 ${x - 95.718 * at} 683 Tm (of the company) Tj ET` }));
    const mid = () => lines(e, id).map((l) => l.x0 + (l.x1 - l.x0) * at);
    for (let i = 0; i < 3; i++) await type(e, id, 7, '!');
    expect(lines(e, id)).toHaveLength(2);
    for (const v of mid()) expect(v).toBeCloseTo(x, 1);
  }
});

test('the other words of a line keep their look when it is edited', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 24 Tf 72 700 Td (Black ) Tj ET q 1 0 0 rg BT /F 24 Tf 141 700 Td (red ) Tj ET Q BT /F 24 Tf 181 700 Td (black) Tj ET' }));
  const red = () => { const d = e.render(id, 0, REG).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 120) n++; return n; }, before = red();
  await type(e, id, 0, '!');
  expect(words(e, id, 0)).toEqual(['!Black red black']);
  expect(Math.abs(red() - before)).toBeLessThan(20);
});

test('a soft mask stays put when what it covers is written again', async () => {
  const e = await makeEngine();
  // It shows only the first 60 points of the text.
  const { id } = e.open(pdf({ res: `${HELV}/ExtGState<</M 5 0 R>>`, content: 'q 1 0 0 1 100 500 cm /M gs BT /F 24 Tf 0 0 Td (Masked words) Tj ET Q', more: ['<</Type/ExtGState/SMask<</S/Luminosity/G 6 0 R>>>>', stream('/Type/XObject/Subtype/Form/BBox[0 -10 60 40]/Group<</S/Transparency/CS/DeviceGray>>', '1 g 0 -10 60 40 re f')] }));
  const before = e.render(id, 0, REG).data;
  e.transform(id, 0, [0], [1, 0, 0, 1, 0, 0]);
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
  await type(e, id, 12, '!');
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
});

test('a gradient fill goes along with its shape', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ res: '/Pattern<</P 5 0 R>>', content: '/Pattern cs /P scn 100 100 100 100 re f', more: ['<</Type/Pattern/PatternType 2/Shading<</ShadingType 2/ColorSpace/DeviceRGB/Coords[100 0 200 0]/Function<</FunctionType 2/Domain[0 1]/C0[1 0 0]/C1[0 0 1]/N 1>>/Extend[true true]>>>>'] }));
  const near = (x: number, y: number, to: number[]) => px(e, id, 0, x, y).forEach((v, i) => expect(Math.abs(v - to[i])).toBeLessThan(6));
  const [a, b] = [px(e, id, 0, 110, 150), px(e, id, 0, 190, 150)];
  e.transform(id, 0, [0], [1, 0, 0, 1, 200, 0]);
  near(310, 150, a); near(390, 150, b);
  e.transform(id, 0, [0], turn(Math.PI / 2, 350, 150));
  near(350, 110, a); near(350, 190, b);
});

test('objects stay on their layer when they are reordered', async () => {
  const e = await makeEngine(), sq = (x: number) => `q ${x} 0 50 50 re f Q\n`;
  const f = () => e.open(file(`${sq(0)}/OC /L BDC\n${sq(100)}${sq(200)}EMC\n${sq(300)}`, image, '/Properties<</L 6 0 R>>')).id;
  const on = (id: number) => items(e, id, 0).map((i) => [i.box[0], i.oc]);
  const a = f(), b = f();
  e.arrange(a, 0, [3], 'backward');
  expect(on(a)).toEqual([[0, 0], [100, 6], [300, 0], [200, 6]]);
  e.arrange(b, 0, [1], 'front');
  expect(on(b)).toEqual([[0, 0], [200, 6], [300, 0], [100, 6]]);
});

test('a copy can be pasted after its original is undone', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), dot = (...c: number[]) => ({ w: 1, h: 1, rgb: Uint8Array.from(c) });
  e.addImage(id, 0, dot(255, 0, 0), [100, 0, 0, 100, 100, 100]);
  e.copy(id, 0, [0]);
  e.undo(id);
  e.addImage(id, 0, dot(0, 0, 255), [100, 0, 0, 100, 300, 300]);
  e.paste(id, 0, [150, 150]);
  expect(px(e, id, 0, 150, 150)).toEqual([255, 0, 0]);
});

test('pasting again steps on instead of covering the last copy', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), at = (page: number) => items(e, id, page).map((i) => Math.round(i.box[0]));
  e.insertBlank(id, 1, 612, 792);
  e.addShape(id, 0, shape(100));
  e.copy(id, 0, [0]);
  for (const page of [0, 0, 1, 1]) e.paste(id, page);
  const [x] = at(0);
  expect([at(0), at(1)]).toEqual([[x, x + 12, x + 24], [x, x + 12]]);
});

test('text that is pasted or moved stays apart from the text it lands beside', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 12 Tf 100 600 Td (First) Tj ET BT /F 12 Tf 100 500 Td (Second) Tj ET' }));
  e.copy(id, 0, [0]);
  expect(e.paste(id, 0).sel!.items).toEqual([2]);
  e.transform(id, 0, [1], [1, 0, 0, 1, 0, 114.4]);
  expect(words(e, id, 0)).toEqual(['First', 'Second', 'First']);
});

test('stamps turn with their picture and notes keep their shape', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ page: '/Annots[5 0 R]', more: ['<</Type/Annot/Subtype/Stamp/Rect[200 400 400 440]/F 4/AP<</N 6 0 R>>>>', stream('/Type/XObject/Subtype/Form/BBox[0 0 200 40]', '1 0 0 rg 0 0 100 40 re f 0 0 1 rg 100 0 100 40 re f')] }));
  await e.updateAnnots(id, 0, [e.content(id, 0).annots[0].id], { T: turn(Math.PI / 2, 300, 420) });
  expect([px(e, id, 0, 300, 330), px(e, id, 0, 300, 510)]).toEqual([[255, 0, 0], [0, 0, 255]]);
  const n = (await e.addAnnot(id, 0, { type: 'Text', geo: [[100, 100, 120, 120]], color: [1, 1, 0], fill: null, width: 1, alpha: 1 })).annot!;
  await e.updateAnnots(id, 0, [n], { T: turn(Math.PI / 2, 110, 110) });
  e.content(id, 0).annots[1].box.forEach((v, i) => expect(v).toBeCloseTo([100, 100, 120, 120][i], 3));
});

test('marks from other programs keep their look', async () => {
  const e = await makeEngine(), mark = (d: string) => `<</Type/Annot/F 4/C[1 0 0]${d}>>`;
  const { id } = e.open(pdf({ page: '/Annots[5 0 R 6 0 R 7 0 R]', more: [
    // An underline whose corners begin at the bottom, one whose corners go round, and a box with a cloud for an edge.
    mark('/Subtype/Underline/Rect[100 680 200 720]/QuadPoints[100 680 200 680 100 720 200 720]'),
    mark('/Subtype/Highlight/Rect[300 680 400 720]/QuadPoints[300 680 400 680 400 720 300 720]'),
    mark('/Subtype/Square/Rect[100 300 200 400]/BE<</S/C/I 1>>/AP<</N 8 0 R>>'), stream('/Type/XObject/Subtype/Form/BBox[0 0 100 100]', '1 0 0 rg 40 40 20 20 re f')] }));
  const [line, light, cloud] = e.content(id, 0).annots;
  await e.updateAnnots(id, 0, [line.id, light.id], { style: { color: [0, 0, 1] } });
  expect(px(e, id, 0, 150, 684)[0]).toBeLessThan(200);
  expect([px(e, id, 0, 310, 700), px(e, id, 0, 390, 700)]).toEqual([[0, 0, 255], [0, 0, 255]]);
  expect(cloud.editable).toBe(false);
  await e.updateAnnots(id, 0, [cloud.id], { T: [1, 0, 0, 1, 50, 0] });
  expect([px(e, id, 0, 200, 350), px(e, id, 0, 151, 350)]).toEqual([[255, 0, 0], [255, 255, 255]]);
});

test('objects on a hidden layer can’t be picked', async () => {
  const e = await makeEngine();
  const { id } = e.open(pdf({ content: '0 0 50 50 re f /OC /L BDC 0 0 50 50 re f EMC', res: '/Properties<</L 5 0 R>>', cat: '/OCProperties<</OCGs[5 0 R]/D<</OFF[5 0 R]>>>>', more: ['<</Type/OCG/Name(Hidden)>>'] }));
  expect(items(e, id, 0).map((i) => i.hidden)).toEqual([false, true]);
  e.toggleLayer(id, 5, true);
  expect(items(e, id, 0).map((i) => i.hidden)).toEqual([false, false]);
});

test('a crop leaves pages alone that it misses', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.insertBlank(id, 1, 200, 200);
  await addText(e, id, 0, 'Away');
  e.addShape(id, 1, shape(100, { alpha: 1 }));
  const small = () => e.render(id, 1, { scale: 1, x: 0, y: 0, w: 200, h: 200 }).data, before = small();
  e.cropPages(id, [0, 1], [300, 300, 500, 500]);
  expect(e.info(id).pages[0].box).toEqual([300, 300, 500, 500]);
  expect(diff(before, small())).toBe(0);
});

test('typing on a blank line leaves the lines around it alone', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'AAA\n\nBBB');
  await type(e, id, 4, 'XXX');
  expect(words(e, id, 0)).toEqual(['AAA\nXXX\nBBB']);
  lines(e, id).forEach((l, i) => expect(l.y).toBeCloseTo(700 - 16.8 * i, 2));
});

test('lines of text stay in place when something is put behind one of them', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: "BT /F 20 Tf 60 TL 100 730 Td (One) ' (Two) ' (Three) ' ET 300 300 50 50 re f" }));
  const at = () => items(e, id, 0).map((i) => (i.kind === 'text' ? i.m![5] : 'box'));
  // To its own place, which changes nothing, and behind the second line.
  e.arrange(id, 0, [1], { before: 1 });
  expect(at()).toEqual([670, 610, 550, 'box']);
  e.arrange(id, 0, [3], { before: 1 });
  expect(at()).toEqual([670, 'box', 610, 550]);
});

test('stretched text keeps its line spacing when it is edited', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'One\nTwo');
  e.transform(id, 0, [0], [1, 0, 0, 2, 0, -700]);
  await type(e, id, 3, '\nMore');
  lines(e, id).forEach((l, i) => expect(l.y).toBeCloseTo(700 - 33.6 * i, 1));
});

test('a clip without a path hides nothing', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: 'W n 100 100 50 50 re f' }));
  expect(items(e, id, 0).map((i) => [i.box, i.hidden])).toEqual([[[100, 100, 150, 150], false]]);
});

test('a page is found by its id wherever it has gone', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.insertBlank(id, 1, 612, 792);
  e.addShape(id, 1, shape(100, { alpha: 1 }));
  const pid = e.info(id).pages[1].id, before = e.render(id, 1, REG).data;
  e.movePages(id, [1], 0);
  expect(e.pageContent(id, pid).items).toHaveLength(1);
  expect(diff(before, (await e.renderPage(id, pid, REG)).data)).toBe(0);
  e.deletePages(id, [0]);
  await expect(e.renderPage(id, pid, REG)).rejects.toThrow('cancelled');
});

test('letters added to a text in a font of ours are in the saved file', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  await addText(e, id, 0, 'Hello');
  await type(e, id, 5, ' World');
  const j = e.open(e.save(id)).id;
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
});

test('letters an embedded font has no shape for come from another one', async () => {
  // Cut down the usual way: "Q" is empty, but has its width and its place in the character map.
  const t = new Uint8Array(readFileSync('public/fonts/arimo-regular.ttf')), v = new DataView(t.buffer), g = new TTF(t).gid(81), at: Record<string, number> = {};
  for (let i = 0; i < v.getUint16(4); i++) at[toLatin1(t.subarray(12 + i * 16, 16 + i * 16))] = v.getUint32(20 + i * 16);
  if (v.getInt16(at.head + 50)) v.setUint32(at.loca + g * 4, v.getUint32(at.loca + g * 4 + 4)); else v.setUint16(at.loca + g * 2, v.getUint16(at.loca + g * 2 + 2));
  const e = await makeEngine(), { id } = e.open(pdf({ res: '/Font<</F 5 0 R>>', content: 'BT /F 20 Tf 100 700 Td (Hello) Tj ET', more: [
    `<</Type/Font/Subtype/TrueType/BaseFont/ABCDEF+Arimo/Encoding/WinAnsiEncoding/FirstChar 0/LastChar 255/Widths[${Array(256).fill(600).join(' ')}]/FontDescriptor 6 0 R>>`,
    '<</Type/FontDescriptor/FontName/ABCDEF+Arimo/Flags 32/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80/FontFile2 7 0 R>>', stream('', toLatin1(t))] }));
  await e.textBegin(id, 0, 0, 1);
  const subs: number[] = [];
  for (const text of 'oQ') subs.push((await e.textOp({ t: 'ins', at: 5, del: 0, text })).subs);
  expect(subs).toEqual([0, 1]);
});

test('a loaded font takes letters of every kind', async () => {
  const e = await makeEngine(), b = new Uint8Array(readFileSync('public/fonts/tinos-bold.ttf')), { key, label } = e.addUserFont(b), { id } = e.create(612, 792);
  expect(label).toBe('Tinos Bold');
  await e.textBegin(id, 0, null, 1, { m: [1, 0, 0, 1, 72, 700], width: 0, style: { family: key, bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label } });
  expect((await e.textOp({ t: 'ins', at: 0, del: 0, text: 'Café – ★ 5 €' })).subs).toBe(1);
  e.textCommit();
  const j = e.open(e.save(id)).id;
  expect(words(e, j, 0).join('')).toContain('Café');
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
  // Loading it again changes nothing, but another font by that name is one of its own.
  const other = b.slice(); other[other.length - 1] ^= 1;
  expect(e.addUserFont(b.slice()).key).toBe(key);
  expect(e.addUserFont(other).key).not.toBe(key);
});

test('compressed data that lacks its end is read in full', () => {
  for (const n of [5, 5000]) {
    const s = '1 0 0 1 72 72 cm '.repeat(n), b = new Uint8Array(deflateSync(s, { finishFlush: constants.Z_SYNC_FLUSH }));
    expect(toLatin1(decodeStream(new Stream(new Map([['Filter', new Name('FlateDecode')]]), b), (o) => o ?? null))).toBe(s);
  }
});

/** Type a letter into the first text and take it out again. */
const touch = async (e: Engine, id: number) => {
  await e.textBegin(id, 0, items(e, id, 0).findIndex((i) => i.kind === 'text'), 1);
  await e.textOp({ t: 'ins', at: 1, del: 0, text: 'x' });
  await e.textOp({ t: 'ins', at: 1, del: 1, text: '' });
  e.textCommit();
};

test('lines of text stay between the shapes they are drawn between', async () => {
  const row = (y: number, s: string) => `0.8 0.9 1 rg 90 ${y - 6} 200 18 re f 0 g BT /F 12 Tf 100 ${y} Td (${s}) Tj ET\n`;
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: row(700, 'First row') + row(682, 'Second row') + row(664, 'Third row') })), before = e.render(id, 0, REG).data;
  expect(words(e, id, 0).filter(Boolean)).toHaveLength(1);
  e.transform(id, 0, [0, 1, 2, 3], [1, 0, 0, 1, 0, 0]);
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
  await touch(e, id);
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
});

test('what an edit doesn’t reach stays where it was', async () => {
  const e = await makeEngine();
  for (const s of [
    // Justified lines, broken earlier than necessary, as TeX does it
    '5.3333 Tw (The rows of a table can wrap ) Tj T* 3.3333 Tw (to a new line before they have ) Tj T* 0 Tw (to, and stay that way.) Tj',
    // The room after a bullet, a tab, and uneven distances between lines
    '[(\\225) -800 (Point one: with) -1000 (a tab in it)] TJ 14 -14 Td (and another line that is below) Tj 0 -12.6 Td (and a third) Tj',
    // Breaks where a line could have gone on
    '(Phone numbers may be long, like +1) Tj T* (800-555-0199 for the help desk) Tj',
    '(Down to a mere 12.5 degrees or) Tj T* (-0.19 in the coldest of winters) Tj',
  ]) {
    const { id } = e.open(pdf({ res: HELV.replace('Helvetica', 'Courier'), content: `BT /F 10 Tf 12 TL 100 700 Td ${s} ET` })), before = e.render(id, 0, REG).data;
    expect(words(e, id, 0)).toHaveLength(1);
    await touch(e, id);
    expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
  }
});

test('changing several texts at once is one step to undo', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: [700, 500, 300].map((y) => `BT /F 20 Tf 72 ${y} Td (Some words) Tj ET\n`).join('') }));
  const old = e.render(id, 0, REG).data, sizes = () => items(e, id, 0).map((i) => i.style!.size);
  await e.formatBlocks(id, 0, [0, 1, 2], [{ t: 'fmt', a: 0, b: 1, patch: { size: 30 } }]);
  const now = e.render(id, 0, REG).data;
  expect(sizes()).toEqual([30, 30, 30]);
  expect(e.undo(id).info.canUndo).toBe(false);
  expect(diff(old, e.render(id, 0, REG).data)).toBe(0);
  expect(e.redo(id).info.canRedo).toBe(false);
  expect(diff(now, e.render(id, 0, REG).data)).toBe(0);
  expect(diff(now, e.render(e.open(e.save(id)).id, 0, REG).data)).toBe(0);
  // Something else after it is a step of its own.
  e.remove(id, 0, [0]);
  e.undo(id); e.undo(id);
  expect(sizes()).toEqual([20, 20, 20]);
});

test('a heading is a text of its own', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV.replace('<</F', '<</B<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>/F'), content: `BT /B 12 Tf 15 TL 100 700 Td (1.2 On headings) Tj /F 12 Tf T* (They stand above a text.) Tj
    /B 12 Tf 0 -100 Td (A bold start) Tj /F 12 Tf ( goes on) Tj T* (in the next line.) Tj ET` }));
  expect(words(e, id, 0)).toEqual(['1.2 On headings', 'They stand above a text.', 'A bold start goes on in the next line.']);
});

test('new lines keep the distance of those in the same place', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: HELV, content: 'BT /F 12 Tf 100 700 Td (One point that is long enough to) Tj 0 -14 Td (wrap) Tj 0 -15.5 Td (Another) Tj 0 -15.5 Td (A third that is long enough to) Tj 0 -14 Td (wrap) Tj 0 -15.5 Td (The last) Tj ET' }));
  const gaps = () => lines(e, id).map((l, i, a) => +((a[i - 1]?.y ?? l.y) - l.y).toFixed(2));
  expect(gaps()).toEqual([0, 14, 15.5, 15.5, 14, 15.5]);
  await type(e, id, 0, 'Some more words in here. ');
  expect(gaps()).toEqual([0, 14, 14, 15.5, 15.5, 14, 15.5]);
  await type(e, id, words(e, id, 0)[0]!.length, '\nReally');
  expect(gaps()).toEqual([0, 14, 14, 15.5, 15.5, 14, 15.5, 15.5]);
  // Words that started a paragraph and then get moved to its second line
  await type(e, id, words(e, id, 0)[0]!.indexOf('A third'), 'And some more words in here. ');
  expect(gaps()).toEqual([0, 14, 14, 15.5, 15.5, 14, 14, 15.5, 15.5]);
});

test('lines wrap at their width while typing, and go back to where they were', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), now = () => { const o = items(e, id, 0)[0]; return o.lines!.map((l) => o.chars!.slice(l.s, l.e).join('')); };
  await addText(e, id, 0, 'The rows of a table can wrap to a new line before they have to, and stay that way.', 160);
  const was = now();
  await type(e, id, 5, 'longer ones, ');
  expect(now()).not.toEqual(was);
  for (const l of lines(e, id)) expect(l.x1 - l.x0).toBeLessThan(165);
  await type(e, id, 5, '', 13);
  expect(now()).toEqual(was);
});

test('an object keeps its place in the stack when it changes layers', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: `${HELV}/Properties<</L 5 0 R>>`, cat: '/OCProperties<</OCGs[5 0 R]/D<<>>>>', content: '1 0.8 0 rg 90 690 200 30 re f 0 g BT /F 20 Tf 100 700 Td (Words on a box) Tj ET', more: ['<</Type/OCG/Name(Boxes)>>'] })), before = e.render(id, 0, REG).data;
  e.moveToLayer(id, 0, [0], 5);
  expect(items(e, id, 0).map((i) => [i.kind, i.oc])).toEqual([['path', 5], ['text', 0]]);
  expect(diff(before, e.render(id, 0, REG).data)).toBe(0);
});

test('images and groups with a layer of their own are on it', async () => {
  const e = await makeEngine(), f = () => e.open(pdf({ res: '/XObject<</G 5 0 R>>', cat: '/OCProperties<</OCGs[6 0 R]/D<</OFF[6 0 R]>>>>', content: '/G Do', more: [stream('/Type/XObject/Subtype/Form/BBox[0 0 612 792]/OC 6 0 R', '100 100 50 50 re f 200 100 50 50 re f'), '<</Type/OCG/Name(Marks)>>'] })).id;
  const a = f(), b = f(), state = (id: number) => items(e, id, 0).map((i) => [i.oc, i.hidden]);
  expect(state(a)).toEqual([[6, true]]);
  e.ungroup(a, 0, 0);
  expect(state(a)).toEqual([[6, true], [6, true]]);
  e.moveToLayer(b, 0, [0], 0);
  expect(state(b)).toEqual([[0, false]]);
});

test('table columns and lists stay in step when one of their lines gets longer or shorter', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>';
  const nums = ['0.00', '0.03', '60.13', '0.00'], list = ['Deposits', 'Market Appreciation', 'Expenses', 'Fees'];
  // Digits are 5.56 and points 2.78 wide at this size, so these end at the same place.
  const col = nums.map((t, i) => `BT /F 10 Tf ${(300 - 5.56 * (t.length - 1) - 2.78).toFixed(2)} ${700 - 15 * i} Td (${t}) Tj ET`).join('\n');
  const { id } = e.open(file(`${col}\n${list.map((t, i) => `BT /F 10 Tf 50 ${700 - 15 * i} Td (${t}) Tj ET`).join('\n')}`, image, F));
  const at = (t: string) => items(e, id, 0).findIndex((i) => i.chars!.join('').includes(t));
  await e.textBegin(id, 0, at('60.13'), 1);
  await e.textOp({ t: 'ins', at: 9, del: 0, text: '99' });
  e.textCommit();
  let o = items(e, id, 0)[at('60.13')];
  expect(o.chars!.join('')).toBe('0.00\n0.0399\n60.13\n0.00');
  expect(o.box[2]).toBeCloseTo(300, 1);
  await e.textBegin(id, 0, at('Market'), 1);
  await e.textOp({ t: 'ins', at: 15, del: 13, text: '' });
  e.textCommit();
  o = items(e, id, 0)[at('Market')];
  expect(o.lines).toHaveLength(4);
});

test('split words and wrapped sentences aren’t taken for table cells or lists', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>';
  const read = (...l: string[]) => words(e, e.open(file(l.map((t, i) => `BT /F 10 Tf 50 ${700 - 12 * i} Td (${t}) Tj ET`).join('\n'), image, F)).id, 0);
  expect(read('interna-', 'tional')).toEqual(['interna-tional']);
  expect(read('1, 2, 3, 4, 5,', '6, 7, 8')).toEqual(['1, 2, 3, 4, 5, 6, 7, 8']);
  expect(read('Short one.', 'The meeting was held by the United', 'States on Monday.')).toEqual(['Short one.\nThe meeting was held by the United States on Monday.']);
  expect(read('all of the', 'responsibilities', 'notwithstanding', 'the above')).toEqual(['all of the responsibilities notwithstanding the above']);
  expect(read('Shares', 'Price', 'Amount')).toEqual(['Shares\nPrice\nAmount']);
  expect(read('0.00', '-', '60.13')).toEqual(['0.00\n-\n60.13']);
});

test('single objects can be hidden and shown, also after saving', async () => {
  const e = await makeEngine(), layered = { res: `${HELV}/Properties<</L 5 0 R>>`, cat: '/OCProperties<</OCGs[5 0 R]/D<<>>>>', content: '/OC /L BDC 1 0 0 rg 90 690 200 30 re f EMC 0 g BT /F 20 Tf 100 700 Td (Words on a box) Tj ET 0 0 1 rg 300 300 50 50 re f', more: ['<</Type/OCG/Name(Boxes)>>'] };
  const { id } = e.open(pdf(layered)), shown = e.render(id, 0, REG).data, state = (d: number) => items(e, d, 0).map((i) => [i.kind, i.oc !== 0, i.off, i.hidden]);
  // The other selected objects stay selected.
  expect(e.setHidden(id, 0, [0], true, [0, 2]).sel).toEqual({ page: 0, items: [2] });
  e.setHidden(id, 0, [1], true, []);
  expect(state(id)).toEqual([['path', true, true, true], ['text', false, true, true], ['path', false, false, false]]);
  // Our own layer isn't one of the document's.
  expect(e.info(id).layers.map((l) => l.name)).toEqual(['Boxes']);
  expect(e.find(id, 0, { text: 'words' })).toEqual([]);
  const only = e.open(pdf({ ...layered, content: '0 0 1 rg 300 300 50 50 re f' })).id;
  expect(diff(e.render(id, 0, REG).data, e.render(only, 0, REG).data)).toBe(0);
  const j = e.open(e.save(id)).id, d = (await e.duplicatePages(j, [0])).info.id;
  expect(state(j)).toEqual(state(id));
  // Changing its layer or place doesn't bring an object back.
  e.moveToLayer(j, 0, [1], 0); e.arrange(j, 0, [0], 'front');
  expect(items(e, j, 0).map((i) => i.off)).toEqual([true, false, true]);
  e.setHidden(d, 1, [0, 1, 2], false, []);
  expect(state(d).length).toBe(3);
  expect(items(e, d, 1).map((i) => [i.oc !== 0, i.off])).toEqual([[true, false], [false, false], [false, false]]);
  expect(diff(e.render(d, 1, REG).data, shown)).toBe(0);
  e.undo(id); e.undo(id);
  expect(diff(e.render(id, 0, REG).data, shown)).toBe(0);
});

test('lines on different layers stay apart while they are hidden', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ res: `${HELV}/Properties<</A 5 0 R/B 6 0 R>>`, cat: '/OCProperties<</OCGs[5 0 R 6 0 R]/D<<>>>>', content: '/OC /A BDC BT /F 12 Tf 100 700 Td (First line of the text) Tj ET EMC /OC /B BDC BT /F 12 Tf 100 686 Td (second line of the text) Tj ET EMC', more: ['<</Type/OCG/Name(A)>>', '<</Type/OCG/Name(B)>>'] }));
  const state = () => items(e, id, 0).map((i) => [i.chars!.join('').slice(0, 6), i.oc]), was = state();
  expect(was).toEqual([['First ', 5], ['second', 6]]);
  e.setHidden(id, 0, [0, 1], true, []);
  expect(state()).toEqual(was);
  e.setHidden(id, 0, [0, 1], false, []);
  expect(state()).toEqual(was);
});

test('hidden objects stay hidden in another document', async () => {
  const e = await makeEngine(), a = e.create(612, 792).id, b = e.create(612, 792).id;
  e.addShape(a, 0, shape(100)); e.addShape(a, 0, shape(300));
  e.setHidden(a, 0, [0], true, []);
  e.addShape(b, 0, shape(200)); e.setHidden(b, 0, [0], true, []);
  const r = await e.insertFile(b, 1, e.save(a));
  expect(r.info.layers).toEqual([]);
  expect(items(e, b, 1).map((i) => i.off)).toEqual([true, false]);
  expect(diff(e.render(b, 1, REG).data, e.render(a, 0, REG).data)).toBe(0);
  // Another one joins them, whichever of the two layers it lands on.
  e.setHidden(b, 1, [1], true, []); e.setHidden(b, 1, [0, 1], false, []);
  expect(items(e, b, 1).map((i) => i.off)).toEqual([false, false]);
});

test('text can be read across pages, table rows and groups', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>';
  const { id } = e.open(file('BT /F 10 Tf 50 700 Td (Apples) Tj ET BT /F 10 Tf 300 700 Td (12) Tj ET q 1 0 0 1 50 400 cm /X Do Q', form('BT /F 12 Tf 10 10 Td (Inside a group) Tj ET'), F));
  await e.duplicatePages(id, [0]);
  const [p, q] = e.info(id).pages.map((x) => x.id), { blocks } = e.read(id, p);
  expect(blocks.map((b) => b.chars.join(''))).toEqual(['Apples', '12', 'Inside a group']);
  // Where it is drawn, not where the group's own axes start.
  expect([blocks[2].m[4], blocks[2].m[5]]).toEqual([60, 410]);
  expect(e.textBetween(id, { pid: p, b: 0, c: 2 }, { pid: q, b: 0, c: 3 })).toBe('ples\t12\nInside a group\nApp');
  const r = e.markText(id, { pid: p, b: 0, c: 2 }, { pid: q, b: 0, c: 3 }, { type: 'Highlight', color: [1, 1, 0], fill: null, width: 1, alpha: 1 });
  expect(e.comments(id).map((x) => x.annots[0].geo.length)).toEqual([3, 1]);
  expect(r.info.canUndo).toBe(true);
  e.undo(id);
  expect(e.comments(id)).toEqual([]);
});

test('a group drawn very often is read once', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>';
  const { id } = e.open(file('q 1 0 0 1 5 5 cm /X Do Q '.repeat(30000), form('BT /F 12 Tf 10 10 Td (Tree) Tj ET ' + '0 0 m 9 9 l S '.repeat(300)), F)), at = performance.now();
  const { blocks } = e.read(id, e.info(id).pages[0].id);
  expect(blocks.length).toBe(20000);
  expect(blocks[7].m.slice(4)).toEqual([15, 15]);
  expect(performance.now() - at).toBeLessThan(4000);
});

/** A form with every kind of field. Widgets start at object 5: name, notes, check, two radio buttons (7 is their parent), dropdown, list, comb, prices and their total. */
const formFile = () => {
  const w = (o: string, y: number, h = 20, x = 100, wd = 200) => `<</Type/Annot/Subtype/Widget/F 4/P 3 0 R/Rect[${x} ${y} ${x + wd} ${y + h}]${o}>>`;
  const money = '/AA<</F<</S/JavaScript/JS(AFNumber_Format\\(2, 0, 0, 0, "$", true\\);)>>>>';
  return pdf({
    page: '/Annots[5 0 R 6 0 R 8 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R 16 0 R]',
    cat: '/AcroForm<</Fields[5 0 R 6 0 R 8 0 R 7 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R 16 0 R]/CO[16 0 R]/XFA(x)/DA(/Helv 0 Tf 0 g)/DR<</Font<</Helv<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>',
    more: [
      w('/FT/Tx/T(name)/TU(Your name)/MK<</BC[0 0 1]/BG[1 1 0.8]>>', 700), w('/FT/Tx/T(notes)/Ff 4096/DA(/Helv 12 Tf 1 0 0 rg)/DV(none)', 600, 80),
      '<</FT/Btn/T(size)/Ff 49152/Kids[9 0 R 10 0 R]/V/Off>>',
      w('/FT/Btn/T(agree)/AS/Off/MK<</BC[0]>>', 560, 14, 100, 14),
      w('/Parent 7 0 R/AS/Off/AP<</N<</small 17 0 R/Off 18 0 R>>>>', 530, 14, 100, 14), w('/Parent 7 0 R/AS/Off/AP<</N<</large 17 0 R/Off 18 0 R>>>>', 530, 14, 150, 14),
      w('/FT/Ch/T(land)/Ff 131072/Opt[[(de)(Germany)][(fr)(France)]]', 500), w('/FT/Ch/T(days)/Ff 2097152/Opt[(Mon)(Tue)(Wed)]', 420, 60),
      w('/FT/Tx/T(code)/Ff 16777216/MaxLen 4', 390), w(`/FT/Tx/T(price.a)${money}`, 360), w(`/FT/Tx/T(price.b)${money}`, 330),
      w(`/FT/Tx/Ff 1/T(total)/AA<</F<</S/JavaScript/JS(AFNumber_Format\\(2, 0, 0, 0, "$", true\\);)>>/C<</S/JavaScript/JS(AFSimple_Calculate\\("SUM", new Array\\("price"\\)\\);)>>>>`, 300),
      form('0 0 1 rg 0 0 14 14 re f').replace('200 200', '14 14'), form('0 0 14 14 re S').replace('200 200', '14 14'),
    ],
  });
};
test('forms can be filled in, and other programs find the answers', async () => {
  const e = await makeEngine(), { id, form: has, pages: [{ id: pid }] } = e.open(formFile());
  expect(has).toBe(true);
  const all = (d = id) => Object.fromEntries(e.fields(d, e.info(d).pages[0].id).fields.map((f) => [f.kind === 'radio' ? `${f.name}:${f.on}` : f.name, f]));
  expect(Object.values(all()).map((f) => f.kind)).toEqual(['text', 'text', 'check', 'radio', 'radio', 'combo', 'list', 'text', 'text', 'text', 'text']);
  expect(all().name.label).toBe('Your name');
  const empty = e.render(id, 0, REG).data, fill = (n: string, v: string | string[]) => e.fillField(id, all()[n].id, v);
  await fill('name', 'Zoë Ångström'); await fill('notes', 'A line that is long enough to be wrapped\nand a second one'); await fill('agree', 'Yes');
  await fill('size:small', 'small'); await fill('size:large', 'large'); await fill('land', 'fr'); await fill('days', ['Mon', 'Wed']); await fill('code', 'ABCDEF');
  await fill('price.a', '1234.5'); await fill('price.b', '10');
  expect(diff(empty, e.render(id, 0, REG).data)).toBeGreaterThan(0.01);
  const j = e.open(e.save(id)).id, f = all(j);
  expect([f.name.value, f.agree.checked, f['size:small'].checked, f['size:large'].checked, f.land.value, f.days.values, f.code.value, f.total.value]).toEqual(['Zoë Ångström', true, false, true, 'fr', ['Mon', 'Wed'], 'ABCD', '1244.5']);
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
  expect(toLatin1(e.save(id))).not.toContain('XFA');
  // A choice is drawn by its label, which can have letters the usual font lacks.
  const odd = e.open(pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]/DA(/Helv 12 Tf 0 g)>>', more: ['<</Type/Annot/Subtype/Widget/F 4/FT/Ch/T(a)/Ff 131072/Opt[[(y)<FEFF1F0D0061>][(q)(?a)]]/Rect[100 100 200 120]>>'] })).id, [w] = e.fields(odd, e.info(odd).pages[0].id).fields;
  await e.fillField(odd, w.id, 'y'); const greek = e.render(odd, 0, REG).data; await e.fillField(odd, w.id, 'q');
  expect(diff(greek, e.render(odd, 0, REG).data)).toBeGreaterThan(0);
  // Each answer is one step.
  e.undo(id); expect(all().total.value).toBe('1234.5');
  await e.clearForm(id);
  expect([all().name.value, all().notes.value, all()['size:large'].checked, all().days.values]).toEqual(['', 'none', false, []]);
  void pid;
});
test('a form can be made part of the page', async () => {
  const e = await makeEngine(), { id, pages: [{ id: pid }] } = e.open(formFile()), [a] = e.fields(id, pid).fields;
  await e.fillField(id, a.id, 'Hello');
  const was = e.render(id, 0, REG).data, r = await e.flattenForm(id);
  expect(r.info.form).toBe(false);
  expect(e.read(id, pid).blocks.map((b) => b.chars.join(''))).toContain('Hello');
  expect(diff(was, e.render(id, 0, REG).data)).toBeLessThan(0.002); // a list without a look only shows its choices now
});
test('what a field shows keeps its frame and follows its turn', async () => {
  const look = 'q 0 1 0 RG 4 w 0 0 200 20 re S Q /Tx BMC EMC', e = await makeEngine();
  const { id, pages: [{ id: pid }] } = e.open(pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</Fields[5 0 R]/DA(/Helv 12 Tf 0 g)>>', more: ['<</Type/Annot/Subtype/Widget/F 4/FT/Tx/T(a)/MK<</R 90>>/Rect[100 100 120 300]/AP<</N 6 0 R>>>>', `<</Type/XObject/Subtype/Form/BBox[0 0 200 20]/Matrix[0 1 -1 0 20 0]/Length ${look.length}>>\nstream\n${look}\nendstream`] }));
  const px = (x: number, y: number) => [...e.render(id, 0, REG).data.slice(((791 - y) * 612 + x) * 4, ((791 - y) * 612 + x) * 4 + 3)];
  expect(px(100, 200)).toEqual([0, 255, 0]);
  await e.fillField(id, e.fields(id, pid).fields[0].id, 'IIIIIIII');
  expect(px(100, 200)).toEqual([0, 255, 0]);
  // Words go up the page, so the ink is near the lower end.
  const { data } = e.render(id, 0, REG), dark = (y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = 104; x < 117; x++) if (data[((791 - y) * 612 + x) * 4 + 1] < 128) n++; return n; };
  expect(dark(102, 150)).toBeGreaterThan(20); expect(dark(200, 290)).toBe(0);
});

test('every bundled font has the styles it says and can be written with', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  expect(FAMILY_LIST.length).toBeGreaterThanOrEqual(30);
  for (const k of allFaces()) {
    const t = new TTF(new Uint8Array(readFileSync(`public/fonts/${k}.ttf`)));
    expect([k, 'Aé€“fi'.split('').every((c) => t.gid(c.codePointAt(0)!) > 0)]).toEqual([k, true]);
    expect([k, t.bold]).toEqual([k, /bold/.test(k)]);
  }
  for (const f of FAMILY_LIST) {
    await e.textBegin(id, 0, null, 1, { m: [1, 0, 0, 1, 72, 760 - 20 * FAMILY_LIST.indexOf(f)], width: 0, style: { family: f.key, bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } });
    await e.textOp({ t: 'ins', at: 0, del: 0, text: `Words in ${f.key}` });
    e.textCommit();
  }
  const bytes = e.save(id), j = e.open(bytes).id;
  expect(words(e, j, 0).sort()).toEqual(FAMILY_LIST.map((f) => `Words in ${f.key}`).sort());
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
  expect(bytes.length).toBeLessThan(900000);
}, 30000);
test('fonts in a PDF are matched by name', () => {
  const like = { 'ABCDEF+Calibri-Bold': 'humanist', 'Georgia-Italic': 'gelasio', ArialNarrow: 'narrow', 'RobotoMono-Regular': 'robotomono', 'Roboto-Bold': 'roboto', RobotoCondensed: 'robotocondensed', ComicSansMS: 'comic', GaramondPremrPro: 'garamond', SegoeUI: 'opensans', Helvetica: undefined };
  for (const [n, f] of Object.entries(like)) expect([n, likeName(n)]).toEqual([n, f]);
  expect([faceKey('anton', true, true), faceKey('oswald', true, true), faceKey('lato', true, true)]).toEqual(['anton-regular', 'oswald-bold', 'lato-bolditalic']);
});

test('text can be edited when the look-alike of its font is out of reach', async () => {
  const e = await makeEngine((k) => !k.startsWith('gelasio')), { id } = e.open(pdf({ content: 'BT /F 20 Tf 100 700 Td (Hi) Tj ET', res: '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Georgia/FirstChar 72/LastChar 105/Widths[500]/FontDescriptor<</Type/FontDescriptor/FontName/Georgia/Flags 34>>>>>>' }));
  await e.textBegin(id, 0, 0, 1);
  await e.textOp({ t: 'ins', at: 2, del: 0, text: ' Ωmega' });
  e.textCommit();
  expect(words(e, id, 0)).toEqual(['Hi Ωmega']);
});

test('a signature is one object, drawn or typed', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792);
  e.addShape(id, 0, { kind: 'ink', geo: [], strokes: [[100, 100, 150, 160, 200, 100], [100, 90, 200, 90]], color: [0, 0, 0], fill: null, width: 2, alpha: 1 });
  await e.addText(id, 0, { text: 'Ada Ωmega', family: 'greatvibes', size: 40, rgb: [0, 0, 1], m: [1, 0, 0, 1, 100, 400] });
  expect(items(e, id, 0).map((n) => n.kind)).toEqual(['path', 'text']);
  expect(words(e, id, 0).filter(Boolean)).toEqual(['Ada Ωmega']);
  const j = e.open(e.save(id)).id;
  expect(diff(e.render(id, 0, REG).data, e.render(j, 0, REG).data)).toBe(0);
});

/** Everything in a file as text, with its streams unpacked. */
const inside = (bytes: Uint8Array) => { const d = new Doc(bytes); let s = ''; for (let n = 1; n < 400; n++) { const o = d.get(new Ref(n)); if (o instanceof Stream) s += ser(o.dict) + Buffer.from(d.data(o)).toString('latin1'); else if (o !== null) s += ser(o); s += '\n'; } return s; };
const mark = (e: Engine, id: number, ...boxes: number[][]) => e.addAnnot(id, 0, { type: 'Redact', color: [1, 0, 0], fill: [0, 0, 0], width: 1, alpha: 1, geo: boxes.map(([a, b, c, d]) => [a, d, c, d, a, b, c, b]) });
/** Redacting has to look the same as drawing black boxes on top, apart from their very edges. */
let edge = 2e-4;
const same = async (e: Engine, bytes: Uint8Array, ...boxes: number[][]) => {
  const a = e.open(bytes.slice()).id, b = e.open(bytes.slice()).id;
  for (const [x0, y0, x1, y1] of boxes) e.addShape(a, 0, shape(0, { geo: [x0 - 0.2, y0 - 0.2, x1 + 0.2, y1 + 0.2], fill: [0, 0, 0], width: 0, alpha: 1 }));
  await mark(e, b, ...boxes); await e.redact(b);
  const out = e.save(b), c = e.open(out).id;
  expect(diff(e.render(a, 0, REG).data, e.render(b, 0, REG).data)).toBeLessThan(edge);
  expect(diff(e.render(b, 0, REG).data, e.render(c, 0, REG).data)).toBe(0);
  return { id: c, out };
};
test('redaction takes letters out of the file and leaves the others in place', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Courier>>>>';
  const bytes = pdf({ content: 'BT /F 20 Tf 2 Tc 5 Tw 100 700 Td [(Pay ) -500 (SECRET now)] TJ 0 -20 Td (Next line) Tj ET /Span <</ActualText (Pay SECRET now)>> BDC BT /F 10 Tf 100 300 Td (SECRET) Tj ET EMC', res: F });
  // Courier is 12 wide at 20 points, plus 2, and 5 more after a space.
  const { id, out } = await same(e, bytes, [170, 697, 254, 714], [90, 295, 200, 310]);
  expect(words(e, id, 0).filter(Boolean).join('|').replace(/\s+/g, ' ')).toMatch(/^Pay ?\|? ?now.*Next line$/);
  expect(inside(out)).not.toMatch(/SECRET|534543|524554/i);
  expect(inside(out)).toMatch(/Next line/);
});
test('redaction reaches into groups, turned pages of text and our own text', async () => {
  const e = await makeEngine(), F = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Courier>>>>';
  const body = `BT /F 10 Tf 10 10 Td (AB HIDDEN CD) Tj ET 0 0 5 5 re f`;
  const g = file('q 0 2 -2 0 300 100 cm /X Do Q', `<</Type/XObject/Subtype/Form/BBox[0 0 200 200]/Resources<<${F}>>/Length ${body.length}>>\nstream\n${body}\nendstream`);
  // The group is turned by 90 degrees: HIDDEN runs up from 100 + 2 * (10 + 18) for 6 letters of 12.
  const { out } = await same(e, g, [262, 156, 282, 228]);
  expect(inside(out)).not.toMatch(/HIDDEN|48494444/);
  const { id } = e.create(612, 792);
  await addText(e, id, 0, 'Keep this. Remove that. Keep the rest.');
  const all = e.find(id, 0, { text: 'Remove that' })[0][0];
  await mark(e, id, [all[4], all[5], all[2], all[3]]);
  await e.redact(id);
  const j = e.open(e.save(id)).id;
  expect(words(e, j, 0).filter(Boolean).join(' ').replace(/\s+/g, ' ')).toBe('Keep this. . Keep the rest.');
  e.undo(id);
  expect(words(e, id, 0).filter(Boolean)).toEqual(['Keep this. Remove that. Keep the rest.']);
});
test('redaction takes letters out of text that other things show through', async () => {
  const e = await makeEngine(), res = '/Font<</F <</Type/Font/Subtype/Type1/BaseFont/Courier>>>>';
  const { out } = await same(e, pdf({ res, content: 'q 7 Tr BT /F 50 Tf 100 600 Td (SEE SECRET TOO) Tj ET 1 0 0 rg 0 590 612 30 re f 0 0 1 rg 0 610 612 60 re f Q 0 g 0 0 50 50 re f' }), [220, 595, 398, 640]);
  expect(inside(out)).not.toMatch(/SECRET|534543/);
});
test('redaction cuts shapes and lines off at its edge', async () => {
  const e = await makeEngine();
  const bytes = pdf({ content: `0 0 1 rg 1 0 0 RG 4 w 100 100 200 200 re B 0 1 0 rg 300 500 m 500 500 l 400 700 l h 350 550 m 450 550 l 400 620 l h f* q 2 0 0 2 0 0 cm 50 200 m 100 260 150 140 250 200 c S Q 0.5 g 0 400 612 40 re f 123.25 151.5 m 131.75 151.5 l S` });
  const { out } = await same(e, bytes, [120, 140, 180, 220], [380, 520, 420, 640], [150, 380, 260, 430]);
  expect(inside(out)).not.toMatch(/123\.25|131\.75/);
});
test('redaction paints over the pixels of pictures', async () => {
  const e = await makeEngine(), px = Array.from({ length: 40 * 40 }, (_, i) => String.fromCharCode(65 + (i % 40), 40, 200 - Math.floor(i / 40))).join('');
  const im = (d: string, n: string, raw: string) => `<</Type/XObject/Subtype/Image${d}/BitsPerComponent ${n}/Length ${raw.length}>>\nstream\n${raw}\nendstream`;
  const b = file('q 40 0 0 40 100 200 cm /X Do Q', im('/Width 40/Height 40/ColorSpace/DeviceRGB', '8', px));
  edge = 0.006;
  const { out } = await same(e, b, [110, 210, 120, 225]);
  const d = new Doc(out); let n = 0;
  for (let i = 1; i < 30; i++) { const o = d.get(new Ref(i)); if (o instanceof Stream && d.name(o.dict.get('Subtype')) === 'Image') { n++; const p = d.data(o); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) { const under = x >= 10 && x < 20 && y >= 15 && y < 30; expect([x, y, p[(y * 40 + x) * 3], p[(y * 40 + x) * 3 + 1]]).toEqual([x, y, under ? 0 : 65 + x, under ? 0 : 40]); } } }
  expect(n).toBe(1);
  // A stencil in the current color, one written into the page, and one that is covered as a whole.
  await same(e, file('1 0 0 rg q 100 100 -100 100 300 200 cm /X Do Q', im('/Width 8/Height 8/ImageMask true', '1', '\xf0\x0f\xf0\x0f\xcc\x33\xaa\x55')), [280, 250, 320, 330]);
  await same(e, pdf({ content: 'q 200 0 0 200 100 200 cm BI /W 4 /H 4 /BPC 8 /CS /G ID 0@P`p0@P`p0@P`p0 EI Q' }), [150, 250, 200, 300]);
  const w = await same(e, b, [90, 190, 510, 610]);
  expect(inside(w.out)).not.toMatch(/\/Image/);
  edge = 2e-4;
});
test('redaction takes comments, links and answers in forms with it', async () => {
  const e = await makeEngine(), { id } = e.open(formFile());
  const f = e.fields(id, e.info(id).pages[0].id).fields, t = f.find((x) => x.kind === 'text')!;
  await e.fillField(id, t.id, 'Top secret');
  await e.addAnnot(id, 0, { type: 'Text', color: [1, 1, 0], fill: null, width: 1, alpha: 1, geo: [[t.box[0] + 5, t.box[1], t.box[0] + 25, t.box[1] + 20]], text: 'Private note' });
  expect(e.info(id).marks).toBe(0);
  await mark(e, id, t.box);
  expect(e.info(id).marks).toBe(1);
  expect((await e.redact(id, true)).info.marks).toBe(0);
  const s = inside(e.save(id));
  expect(s).not.toMatch(/Top secret|Private note|\/Redact/);
  expect(e.fields(id, e.info(id).pages[0].id).fields.length).toBe(f.length - 1);
});

test('redaction gets at pictures in patterns, inline colors and annotations, and says when it can’t', async () => {
  const e = await makeEngine(), str = (d: string, b: string) => `<<${d}/Length ${b.length}>>\nstream\n${b}\nendstream`;
  const px = Array.from({ length: 64 }, (_, i) => String.fromCharCode(60 + i)).join('');
  // The picture fills the shape as one large tile. The area covers the lower left quarter of it.
  edge = 0.012;
  const a = await same(e, pdf({ content: '/Pattern cs /P scn 100 200 m 500 200 l 500 600 l 100 600 l h f', res: '/Pattern<</P 5 0 R>>', more: [str('/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 400 400]/XStep 400/YStep 400/Matrix[1 0 0 1 100 200]/Resources<</XObject<</I 6 0 R>>>>', 'q 400 0 0 400 0 0 cm /I Do Q'), str('/Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceGray/BitsPerComponent 8', px)] }), [100, 200, 300, 400]);
  expect(inside(a.out)).not.toMatch(/PatternType|<=>\?@/);
  await same(e, pdf({ content: 'q 400 0 0 400 100 200 cm BI /W 2 /H 2 /BPC 8 /CS /Cs1 ID \x00\x01\x02\x01 EI Q', res: '/ColorSpace<</Cs1[/Indexed/DeviceRGB 2<FF000000FF000000FF>]>>' }), [100, 200, 300, 400]);
  edge = 2e-4;
  const l = await same(e, pdf({ page: '/Annots[<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[100 100 200 120]/A<</S/URI/URI(http://secret.example)>>>>]' }), [90, 90, 210, 130]);
  expect(inside(l.out)).not.toMatch(/secret/);
  const { id } = e.open(pdf({ content: 'BT /F9 20 Tf 100 700 Td (Hidden) Tj ET' }));
  await mark(e, id, [90, 690, 300, 720]);
  await expect(e.redact(id)).rejects.toThrow(/Page 1 has text in a font/);
  expect(e.info(id).marks).toBe(1);
});

test('redaction leaves nothing behind in shared lists, masks, outlines and words for screen readers', async () => {
  const e = await makeEngine(), str = (d: string, b: string) => `<<${d}/Length ${b.length}>>\nstream\n${b}\nendstream`, im = '/Type/XObject/Subtype/Image/Width 4/Height 4/BitsPerComponent 8/ColorSpace/DeviceGray', px = 'SECRETPIXELS0123';
  const helv = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>';
  edge = 0.02;
  // One list for the page and a group on it, with a font by the same name as the picture.
  const a = await same(e, pdf({ content: 'q 200 0 0 200 100 200 cm /X Do Q /G Do', page: '/Resources 7 0 R', more: [str(im, px), str('/Type/XObject/Subtype/Form/BBox[0 0 612 792]/Resources 7 0 R', 'BT /X 20 Tf 100 600 Td (Kept) Tj ET'), '<</XObject<</X 5 0 R/G 6 0 R>>/Font<</X 8 0 R>>>>', helv] }), [90, 190, 200, 410]);
  expect(inside(a.out)).not.toContain(px);
  expect(words(e, a.id, 0).filter(Boolean).length + (inside(a.out).includes('Kept') ? 1 : 0)).toBeGreaterThan(0);
  // Words that are only there as a mask, and as the outline of what's drawn.
  const b = await same(e, pdf({ content: 'q /M gs 0 0 1 rg 80 680 300 60 re f Q', res: '/ExtGState<</M<</SMask<</Type/Mask/S/Luminosity/G 5 0 R>>>>>>', more: [str('/Type/XObject/Subtype/Form/BBox[0 0 612 792]/Group<</S/Transparency/CS/DeviceGray>>/Resources<</Font<</F 6 0 R>>>>', '1 g BT /F 30 Tf 100 700 Td (SECRET kept) Tj ET'), helv] }), [95, 690, 218, 730]);
  expect(inside(b.out)).not.toMatch(/SECRET|534543/);
  const c = await same(e, pdf({ content: 'q 100 700 6 20 re 106 717 10 3 re 106 708 8 3 re 200 700 6 20 re 200 700 20 3 re W n 1 0 0 rg 90 690 200 40 re f Q' }), [98, 698, 118, 722]);
  expect(inside(c.out)).not.toMatch(/106 717|106 708/);
  // A picture in the page itself, written without a space after the operator.
  const d = await same(e, pdf({ content: `q 200 0 0 200 100 200 cm\nBI/W 4/H 4/BPC 8/CS/G ID ${px} EI\nQ` }), [150, 250, 200, 300]);
  expect(inside(d.out)).not.toContain(px);
  // A tile whose color is still chosen, though nothing is painted with it anymore.
  const t = await same(e, pdf({ content: '/Pattern cs /P scn 100 200 50 50 re f 0 g 300 300 50 50 re f', res: '/Pattern<</P 5 0 R>>', more: [str('/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 50 50]/XStep 50/YStep 50/Matrix[1 0 0 1 100 200]/Resources<</XObject<</I 6 0 R>>>>', 'q 50 0 0 50 0 0 cm /I Do Q'), str(im, px)] }), [95, 195, 155, 255]);
  expect(inside(t.out)).not.toContain(px);
  edge = 2e-4;
  // The description of a picture inside a group that numbers its content itself.
  const g = await same(e, pdf({ content: '/G Do', res: '/XObject<</G 5 0 R>>', cat: '/MarkInfo<</Marked true>>/StructTreeRoot 6 0 R', more: [str('/Type/XObject/Subtype/Form/BBox[0 0 612 792]/StructParents 3', '/Figure <</MCID 0>> BDC 0 1 0 rg 100 100 50 50 re f EMC'), '<</Type/StructTreeRoot/K 7 0 R/ParentTree<</Nums[3[7 0 R]]>>>>', '<</S/Figure/P 6 0 R/Alt(Photo of Jane)/K<</Type/MCR/Pg 3 0 R/Stm 5 0 R/MCID 0>>>>'] }), [90, 90, 160, 160]);
  expect(inside(g.out)).not.toContain('Jane');
});
test('a file has only the pictures that its own pages show', async () => {
  const e = await makeEngine(), str = (d: string, b: string) => `<<${d}/Length ${b.length}>>\nstream\n${b}\nendstream`, im = '/Type/XObject/Subtype/Image/Width 4/Height 4/BitsPerComponent 8/ColorSpace/DeviceGray';
  const res = '<</XObject<</A 5 0 R/B 6 0 R/G 7 0 R>>>>', { id } = e.open(pdf({ content: '/G Do', page: '/Resources 8 0 R', more: [str(im, 'PICTUREAAAAAAAAA'), str(im, 'PICTUREBBBBBBBBB'), str('/Type/XObject/Subtype/Form/BBox[0 0 612 792]/Resources 8 0 R', 'q 50 0 0 50 0 0 cm /A Do Q'), res] }));
  const s = inside(e.save(id, [0]));
  expect([s.includes('PICTUREA'), s.includes('PICTUREB')]).toEqual([true, false]);
});
test('letters of a wide script are found where they are, or not touched at all', async () => {
  const e = await makeEngine(), run = async (enc: string, W: string, t: Buffer, box: number[]) => {
    const { id } = e.open(pdf({ content: `BT /F 12 Tf 100 700 Td <${t.toString('hex')}> Tj ET`, res: `/Font<</F <</Type/Font/Subtype/Type0/BaseFont/MSung-Light/Encoding/${enc}/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/BaseFont/MSung-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(Japan1)/Supplement 2>>/DW 1000/W[${W}]>>]>>>>` }));
    const read = () => e.content(id, 0).items.map((i) => i.chars?.join('')).join('|'), was = read();
    await mark(e, id, box);
    return [was, await e.redact(id).then(() => read(), (x: Error) => x.message)];
  };
  const sjis = Buffer.from([0x93, 0x64, 0x98, 0x62, 0x20, 0x31, 0x32, 0x33, 0x34]); // two wide letters, a space and four digits
  const [was, now] = await run('90ms-RKSJ-H', '231 632 500', sjis, [130, 695, 141, 712]);
  expect([was, now.replace(/[\s|]/g, '')]).toEqual(['電話 1234', '電話34']);
  expect((await run('UniJIS-UCS2-H', '1 95 500', Buffer.from('\u96fb\u8a71 1234', 'utf16le').swap16(), [130, 695, 141, 712])).map((x) => x.replace(/[\s|]/g, ''))).toEqual(['電話1234', '電話34']);
  expect((await run('Unknown-H', '1 95 500', sjis, [130, 695, 141, 712]))[1]).toMatch(/can’t be told apart/);
});

test('a recovery copy has the text still being typed and leaves everything as it was', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: 'BT /F 20 Tf 100 700 Td (Hello) Tj ET 1 0 0 rg 100 100 50 50 re f', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  expect(await e.draft(id)).toBeNull();
  e.remove(id, 0, [1]); e.undo(id);
  await e.textBegin(id, 0, 0, 1);
  await e.textOp({ t: 'ins', at: 5, del: 0, text: ' there' });
  const v = e.version(id), read = (b: Uint8Array) => e.content(e.open(b).id, 0).items.map((i) => i.chars?.join('')).join();
  expect(read((await e.draft(id))!)).toContain('Hello there');
  expect(e.version(id)).toBe(v);
  expect(e.info(id)).toMatchObject({ canRedo: true, dirty: false });
  expect(read(e.save(id))).not.toContain('there');
  await e.textOp({ t: 'ins', at: 11, del: 0, text: '!' });
  e.textCommit();
  expect(read((await e.draft(id))!)).toContain('Hello there!');
  const n = e.open((await e.draft(id))!).id;
  expect(e.markSaved(n, -1).dirty).toBe(true);
});

test('replaces matches on a page, with their look kept, as one step', async () => {
  const font = '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>/B<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>>>';
  const e = await makeEngine(), { id, pages } = e.open(pdf({ content: 'BT /F 20 Tf 100 700 Td (Cat and cat, ) Tj /B 20 Tf (concatenate) Tj ET BT /F 20 Tf 100 500 Td (A cat) Tj ET', res: font })), pid = pages[0].id;
  const read = () => e.content(id, 0).items.map((i) => i.chars!.join(''));
  expect([{ text: 'cat' }, { text: 'cat', exact: true }, { text: 'cat', whole: true }, { text: 'cat', exact: true, whole: true }].map((q) => e.find(id, 0, q).length)).toEqual([4, 3, 3, 2]);
  const v = e.version(id), r = await e.replace(id, pid, { text: 'cat' }, 'horse');
  expect([r.done, r.missed, e.version(id)]).toEqual([4, 0, v + 1]);
  expect(read()).toEqual(['horse and horse, conhorseenate', 'A horse']);
  expect(e.content(id, 0).items[0].style!.bold).toBe(false);
  e.undo(id);
  expect(read()).toEqual(['Cat and cat, concatenate', 'A cat']);
  await e.replace(id, pid, { text: 'cat' }, 'dog', 1);
  expect(read()).toEqual(['Cat and dog, concatenate', 'A cat']);
  // With nothing to put in, the match goes, and so does an object that has nothing left.
  await e.replace(id, pid, { text: 'A cat' }, '');
  expect(read()).toEqual(['Cat and dog, concatenate']);
  expect((await e.replace(id, pid, { text: 'zebra' }, 'x')).info.canRedo).toBe(false);
});

test('replaces letters that share a glyph', async () => {
  const map = '/CIDInit /ProcSet findresource begin begincmap 1 beginbfchar <58> <006600660069> endbfchar endcmap';
  const e = await makeEngine(), { id, pages } = e.open(pdf({ content: 'BT /F 20 Tf 100 700 Td (oXce) Tj ET', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica/ToUnicode 5 0 R>>>>', more: [`<</Length ${map.length}>>\nstream\n${map}\nendstream`] }));
  const read = () => e.content(id, 0).items.map((i) => i.chars!.join('')).join();
  expect(read()).toBe('office');
  await e.replace(id, pages[0].id, { text: 'f' }, 'x');
  expect(read()).toBe('oxxice');
  e.undo(id);
  await e.replace(id, pages[0].id, { text: 'f' }, 'x', 1);
  expect(read()).toBe('ofxice');
});

test('groups objects and splits them again, on their layers and looking the same', async () => {
  const e = await makeEngine(), f = pdf({
    content: '1 0 0 rg 100 100 80 80 re f BT 0 g /F 24 Tf 120 300 Td (Grouped) Tj ET /OC /L BDC 0 0 1 rg 200 100 50 90 re f EMC 0 1 0 RG 6 w 90 90 m 260 200 l S',
    res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>/Properties<</L 5 0 R>>', cat: '/OCProperties<</OCGs[5 0 R]/D<</Order[5 0 R]>>>>', more: ['<</Type/OCG/Name(Blue)>>'],
  });
  const { id } = e.open(f), R = { scale: 1, x: 0, y: 0, w: 612, h: 792 }, before = e.render(id, 0, R).data, kinds = () => e.content(id, 0).items.map((i) => i.kind).join();
  expect(kinds()).toBe('path,text,path,path');
  const r = e.group(id, 0, [0, 1, 2]);
  expect(r.sel!.items).toEqual([0]);
  expect(kinds()).toBe('form,path');
  expect(diff(before, e.render(id, 0, R).data)).toBeLessThan(2e-4);
  // As large as what is in it
  const b = e.content(id, 0).items[0].box;
  expect(b[0]).toBeCloseTo(100, 0); expect(b[1]).toBeCloseTo(100, 0); expect(b[2]).toBeCloseTo(250, 0);
  // Layers still work inside, also in the saved file.
  const n = e.open(e.save(id)).id, blue = (d: Uint8ClampedArray) => { const i = (500 + 0) * 0 + ((792 - 150) * 612 + 230) * 4; return d[i + 2] > 200 && d[i] < 60; };
  expect(blue(e.render(n, 0, R).data)).toBe(true);
  const l = e.info(n).layers[0].id;
  e.toggleLayer(n, l, false);
  expect(blue(e.render(n, 0, R).data)).toBe(false);
  e.transform(id, 0, [0], [1, 0, 0, 1, 40, 30]);
  e.ungroup(id, 0, 0);
  expect(kinds()).toBe('path,text,path,path');
  expect(e.content(id, 0).items[1].chars!.join('')).toBe('Grouped');
  expect(e.content(id, 0).items[0].box[0]).toBeCloseTo(140, 0);
  expect(() => e.group(id, 0, [0])).toThrow(/two or more/);
});
test('lines objects up and spaces them, as seen on a turned page too', async () => {
  const e = await makeEngine(), boxes = (id: number) => e.content(id, 0).items.map((i) => i.box.map(Math.round));
  const c = '0 g 100 100 20 20 re f 200 150 40 40 re f 400 300 60 20 re f';
  const { id } = e.open(pdf({ content: c }));
  e.align(id, 0, [0, 1, 2], [], 'left', false);
  expect(boxes(id).map((b) => b[0])).toEqual([100, 100, 100]);
  e.undo(id);
  const r = e.align(id, 0, [0, 1, 2], [], 'across', false);
  expect(boxes(id).map((b) => [b[0], b[2]])).toEqual([[100, 120], [240, 280], [400, 460]]);
  expect(r.sel!.items).toEqual([0, 1, 2]);
  e.undo(id);
  e.align(id, 0, [1], [], 'middle', false);
  expect(boxes(id)[1]).toEqual([200, 376, 240, 416]);
  e.align(id, 0, [0, 1, 2], [], 'top', true);
  expect(boxes(id).map((b) => b[3])).toEqual([792, 792, 792]);
  const t = e.open(pdf({ content: c, page: '/Rotate 90' })).id;
  e.align(t, 0, [0, 1, 2], [], 'left', false); // left on screen is the bottom of the page
  expect(boxes(t).map((b) => b[1])).toEqual([100, 100, 100]);
  const a = (await e.addAnnot(id, 0, { type: 'Square', geo: [[10, 10, 50, 50]], color: [1, 0, 0], fill: null, width: 1, alpha: 1 })).annot!, v = e.version(id);
  e.align(id, 0, [0], [a], 'right', true);
  expect(e.content(id, 0).annots[0].box[2]).toBeCloseTo(612, 0);
  expect(e.version(id)).toBe(v + 1);
});

test('a group doesn’t hide, cut off or lose track of what is in it', async () => {
  const e = await makeEngine(), { id, pages } = e.open(pdf({ content: 'BT /F 20 Tf 100 700 Td (Secret) Tj ET BT /F 20 Tf 100 500 Td (Other) Tj ET 1 0 0 rg 300 300 50 50 re f', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  const R = { scale: 1, x: 0, y: 0, w: 612, h: 792 }, look = () => e.render(id, 0, R).data;
  e.setHidden(id, 0, [2], true, []);
  const before = look();
  e.group(id, 0, [0, 1, 2]);
  expect(e.content(id, 0).items.map((i) => [i.kind, i.hidden])).toEqual([['form', false]]);
  expect(diff(before, look())).toBeLessThan(2e-4);
  expect(e.find(id, 0, { text: 'secret' })).toHaveLength(1);
  expect(await e.replace(id, pages[0].id, { text: 'secret' }, 'x')).toMatchObject({ done: 0, missed: 1 });
  e.ungroup(id, 0, 0);
  expect(e.content(id, 0).items.map((i) => i.hidden)).toEqual([false, false, true]);
  expect(e.content(id, 0).items[0].clipped).toBeFalsy();
  await e.replace(id, pages[0].id, { text: 'other' }, 'Other text that goes on well past the group');
  const d = look();
  let dark = 0; for (let y = 270; y < 295; y++) for (let x = 400; x < 470; x++) if (d[(y * 612 + x) * 4] < 100) dark++;
  expect(dark).toBeGreaterThan(20);
});

test('headers, footers, watermarks and Bates numbers go on and come off again', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: '1 0 0 rg 300 300 50 50 re f' })), R = { scale: 1, x: 0, y: 0, w: 612, h: 792 }, clean = e.render(id, 0, R).data;
  await e.duplicatePages(id, [0]); await e.duplicatePages(id, [0]);
  const texts = (d: number, p: number) => e.content(d, p).items.filter((i) => i.kind === 'text').map((i) => i.chars!.join(''));
  const v = e.version(id), f = { family: 'arimo', size: 10, rgb: [0, 0, 0] as [number, number, number], alpha: 1, margin: 28 };
  await e.stamp(id, [1, 2], [{ kind: 'Footer', x: 2, text: 'ABC{page:6}', ...f }, { kind: 'Header', x: 0, text: 'Page {page} of {pages}', ...f }], 7, true);
  expect(e.version(id)).toBe(v + 1);
  expect([texts(id, 0), texts(id, 1), texts(id, 2)]).toEqual([[], ['ABC000007', 'Page 7 of 8'], ['ABC000008', 'Page 8 of 8']]);
  const [foot, head] = e.content(id, 1).items.filter((i) => i.kind === 'text');
  expect(foot.box[2]).toBeCloseTo(612 - 28, 0); expect(head.box[0]).toBeCloseTo(28, 0); expect(head.box[3]).toBeCloseTo(792 - 28, 0);
  await e.stamp(id, [0, 1, 2], [{ kind: 'Watermark', x: 1, text: 'DRAFT', family: 'arimo', bold: true, size: 0, rgb: [1, 0, 0], alpha: 0.3, angle: 45, margin: 0 }]);
  const w = e.content(id, 0).items.find((i) => i.kind === 'text')!;
  expect(w.alpha).toBeCloseTo(0.3); expect(w.ang).toBeCloseTo(Math.PI / 4);
  expect((w.box[0] + w.box[2]) / 2).toBeCloseTo(306, -1); expect(w.box[2] - w.box[0]).toBeGreaterThan(400); expect(w.box[2]).toBeLessThan(612);
  // Editing one keeps it what it is, also in a saved file.
  await e.textBegin(id, 0, e.content(id, 0).items.findIndex((i) => i.kind === 'text'), 1); await e.textOp({ t: 'ins', at: 5, del: 0, text: '!' }); e.textCommit();
  const n = e.open(e.save(id)).id;
  expect(texts(n, 0)).toEqual(['DRAFT!']);
  expect(e.unstamp(n, ['Watermark']).pages).toBe(3);
  expect([texts(n, 0), texts(n, 1)]).toEqual([[], ['ABC000007', 'Page 7 of 8']]);
  expect(e.unstamp(n, ['Header', 'Footer']).pages).toBe(2);
  for (const p of [0, 1, 2]) expect(diff(clean, e.render(n, p, R).data)).toBe(0);
  expect(e.unstamp(n, ['Header', 'Footer', 'Watermark']).pages).toBe(0);
});
test('stamps sit upright on turned pages, and images go behind', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: '1 0 0 rg 0 0 612 792 re f', page: '/Rotate 90' }));
  await e.stamp(id, [0], [{ kind: 'Header', x: 2, text: 'Top', family: 'arimo', size: 12, rgb: [0, 0, 0], alpha: 1, margin: 30 }]);
  const t = e.content(id, 0).items[1];
  expect(t.ang).toBeCloseTo(Math.PI / 2);
  expect(t.box[3]).toBeCloseTo(792 - 30, 0); expect(t.box[0]).toBeCloseTo(30, 0);
  // Moving it in the order of things doesn't make it something else.
  e.arrange(id, 0, [1], 'back');
  expect(e.content(id, 0).items[0].kind).toBe('text');
  expect(e.unstamp(id, ['Header']).pages).toBe(1);
  e.undo(id); e.undo(id);
  const im = { w: 2, h: 1, rgb: new Uint8Array(6) };
  await e.stamp(id, [0], [{ kind: 'Watermark', x: 1, image: im, width: 0.5, alpha: 1, margin: 0, behind: true }]);
  const p = e.content(id, 0).items[0];
  expect(p.kind).toBe('image');
  expect(p.box.map(Math.round)).toEqual([207, 198, 405, 594]);
});

test('page numbers follow the pages of the file', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({}));
  await e.duplicatePages(id, [0]); await e.duplicatePages(id, [0]);
  await e.stamp(id, [0, 2], [{ kind: 'Footer', x: 1, text: '{page} / {pages}', family: 'arimo', size: 10, rgb: [0, 0, 0], alpha: 1, margin: 28 }]);
  expect([0, 1, 2].map((p) => e.content(id, p).items.map((i) => i.chars!.join('')).join())).toEqual(['1 / 3', '', '3 / 3']);
});

test('a smaller copy keeps only the pixels that show', async () => {
  const e = await makeEngine(), W = 1200, H = 800, rgb = new Uint8Array(W * H * 3), alpha = new Uint8Array(W * H);
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { rgb.set([x * 255 / W, y * 255 / H, 128 + 60 * Math.sin(x / 90) * Math.cos(y / 70)], p * 3); alpha[p] = x < W / 2 ? 255 : 90; }
  const { id } = e.open(pdf({ content: '0 0 1 rg 0 0 612 792 re f' })), v = () => e.render(id, 0, REG).data;
  e.addImage(id, 0, { w: W, h: H, rgb, alpha }, [300, 0, 0, 200, 100, 300]);
  const before = v(), was = e.version(id);
  const run = async (o: { ppi: number; quality: number; print: boolean }) => { e.shrinkStart(id, o); while (!(await e.shrinkStep(id)).end); return e.shrinkEnd(id); };
  const a = await run({ ppi: 150, quality: 0.75, print: false });
  expect(e.version(id)).toBe(was);
  expect(a.bytes.length).toBeLessThan(a.was * 0.7);
  const n = e.open(a.bytes).id, d = new Doc(a.bytes), ims = Array.from({ length: d.size }, (_, i) => d.get(new Ref(i))).filter((x): x is Stream => x instanceof Stream && d.name(x.dict.get('Subtype')) === 'Image');
  expect(ims.map((x) => [d.num(x.dict.get('Width')), d.num(x.dict.get('Height'))])).toEqual([[625, 417], [625, 417]]);
  expect(diff(before, e.render(n, 0, REG).data)).toBeLessThan(0.001);
  // It is shown once more, and larger, so it needs all it has.
  await e.duplicatePages(id, [0]); e.transform(id, 1, [1], [2, 0, 0, 2, -200, -500]);
  const b = await run({ ppi: 220, quality: 0.75, print: false });
  expect(b.bytes.length).toBe(b.was);
  e.shrinkStart(id, { ppi: 72, quality: 0.5, print: false }); e.rotatePages(id, [0], 90);
  await expect(e.shrinkStep(id)).rejects.toThrow('changed');
});
test('images become pages', async () => {
  const e = await makeEngine(), im = (w: number, h: number) => ({ w, h, rgb: new Uint8Array(w * h * 3) });
  const a = e.fromImages([im(400, 200), im(100, 3000)], { size: null, margin: 0 });
  expect(a.dirty).toBe(true); expect(a.canUndo).toBe(false);
  expect(a.pages.map((p) => p.box.map(Math.round))).toEqual([[0, 0, 300, 150], [0, 0, 26, 792]]);
  const b = e.imagePages(a.id, 1, [im(2000, 1000)], { size: [612, 792], margin: 36 });
  expect(b.info.pages.map((p) => p.box.map(Math.round))[1]).toEqual([0, 0, 792, 612]);
  expect(e.content(a.id, 1).items.map((i) => [i.kind, i.box.map(Math.round)])).toEqual([['image', [36, 126, 756, 486]]]);
});

test('a smaller copy never makes a picture larger, and keeps sharp masks', async () => {
  const e = await makeEngine(), W = 900, H = 900, { id } = e.open(pdf({}));
  e.addImage(id, 0, { w: W, h: H, rgb: new Uint8Array(W * H * 3).map((_, i) => ((i / 3 | 0) % W > 450 ? 200 : 40) + (i * 7919) % 23) }, [200, 0, 0, 200, 100, 300]);
  const run = async (n: number) => { e.shrinkStart(n, { ppi: 100, quality: 0.7, print: false }); while (!(await e.shrinkStep(n)).end); return e.shrinkEnd(n); };
  const a = await run(id);
  expect(a.bytes.length).toBeLessThanOrEqual(a.was);
  const raw = Array.from({ length: 300 * 100 * 3 }, (_, i) => String.fromCharCode(65 + Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 57))).join(''), bits = '\x55'.repeat(38 * 100);
  const m = e.open(pdf({ content: 'q 30 0 0 10 50 50 cm /I Do Q', res: '/XObject<</I 5 0 R>>', more: [`<</Type/XObject/Subtype/Image/Width 300/Height 100/BitsPerComponent 8/ColorSpace/DeviceRGB/SMask 6 0 R/Length ${raw.length}>>\nstream\n${raw}\nendstream`, `<</Type/XObject/Subtype/Image/Width 300/Height 100/BitsPerComponent 1/ColorSpace/DeviceGray/Length ${bits.length}>>\nstream\n${bits}\nendstream`] })).id;
  const b = await run(m), d = new Doc(b.bytes), ims = Array.from({ length: d.size }, (_, i) => d.get(new Ref(i))).filter((x): x is Stream => x instanceof Stream && d.name(x.dict.get('Subtype')) === 'Image');
  expect(ims.map((x) => [d.num(x.dict.get('Width')), d.num(x.dict.get('BitsPerComponent'))]).sort((x, y) => x[0] - y[0])).toEqual([[42, 8], [300, 1]]);
});

const free = (o: Partial<Free> = {}): Free => ({ family: 'arimo', bold: false, italic: false, size: 12, ink: [0, 0, 1], align: 0, m: [1, 0, 0, 1, 100, 700], w: 150, h: 20, tip: null, ...o });
const boxy = (o: Partial<Free> = {}) => ({ type: 'FreeText' as const, geo: [], color: [1, 0, 0] as [number, number, number], fill: [1, 1, 0.8] as [number, number, number], width: 1, alpha: 1, author: 'Me', free: free(o) });
test('forms that ask to be drawn again keep what they hold when copied or flattened', async () => {
  const e = await makeEngine(), str = (d: string, b: string) => `<<${d}/Length ${b.length}>>\nstream\n${b}\nendstream`;
  const mk = () => pdf({ cat: '/AcroForm<</NeedAppearances true/DA(/Helv 12 Tf 0 g)/Fields[5 0 R 6 0 R 7 0 R]>>', page: '/Annots[5 0 R 6 0 R 7 0 R]', more: ['<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/V(New words)/Rect[100 700 300 720]/AP<</N 8 0 R>>>>', '<</Type/Annot/Subtype/Widget/FT/Tx/T(b)/V(No look yet)/Rect[100 650 300 670]/AP<<>>>>', '<</Type/Annot/Subtype/Widget/FT/Btn/T(c)/V/Yes/Rect[100 600 120 620]/AP<</N<</Yes 9 0 R/Off 10 0 R>>>>>>', str('/Type/XObject/Subtype/Form/BBox[0 0 200 20]', '/Tx BMC EMC'), str('/Type/XObject/Subtype/Form/BBox[0 0 20 20]', '0 0 20 20 re f'), str('/Type/XObject/Subtype/Form/BBox[0 0 20 20]', '')] });
  const read = (id: number, p: number) => { const all: string[] = []; for (let n = 0; n < 9; n++) { const i = e.content(id, p).items.findIndex((x) => x.kind === 'form'); if (i < 0) break; try { e.ungroup(id, p, i); } catch { e.remove(id, p, [i]); } } for (const i of e.content(id, p).items) all.push(i.kind === 'text' ? i.chars!.join('') : i.kind); return all.join('|'); };
  const a = e.open(mk()).id;
  await e.duplicatePages(a, [0]);
  expect(read(a, 1)).toMatch(/New words.*No look yet.*path/);
  const b = e.create(612, 792).id;
  await e.insertFile(b, 1, mk());
  expect(read(b, 1)).toMatch(/New words.*No look yet.*path/);
  const c = e.open(mk()).id;
  await e.flattenForm(c);
  expect(read(c, 0)).toMatch(/New words.*No look yet.*path/);
});
test('fields that show in several places are written in each of their fonts', async () => {
  const got: string[] = [], e = await makeEngine((k) => { got.push(k); return true; });
  const { id, pages } = e.open(pdf({ cat: '/AcroForm<</Fields[5 0 R 8 0 R]>>', page: '/Annots[6 0 R 7 0 R 8 0 R]', more: ['<</FT/Tx/T(a)/Kids[6 0 R 7 0 R]>>', '<</Type/Annot/Subtype/Widget/Parent 5 0 R/DA(/Helv 12 Tf)/Rect[100 700 300 720]>>', '<</Type/Annot/Subtype/Widget/Parent 5 0 R/DA(/Courier 12 Tf)/Rect[100 650 300 670]>>', '<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/DA(/Times 12 Tf)/Rect[100 600 300 620]>>'] }));
  await e.fillField(id, 6, 'Same');
  expect(e.fields(id, pages[0].id).fields.map((f) => f.value)).toEqual(['Same', 'Same', 'Same']);
  expect(['arimo-regular', 'cousine-regular', 'tinos-regular'].every((k) => got.includes(k))).toBe(true);
});
test('numbers in forms are read the way the field writes them', async () => {
  const e = await makeEngine(), show = async (sep: number, v: string) => {
    const { id } = e.open(pdf({ cat: '/AcroForm<</Fields[5 0 R]>>', page: '/Annots[5 0 R]', more: [`<</Type/Annot/Subtype/Widget/FT/Tx/T(n)/DA(/Helv 12 Tf)/Rect[100 700 300 720]/AA<</F<</S/JavaScript/JS(AFNumber_Format\\(2, ${sep}, 0, 0, "", true\\);)>>>>>>`] }));
    await e.fillField(id, 5, v); await e.flattenForm(id); e.ungroup(id, 0, 0);
    return e.content(id, 0).items.map((i) => i.chars?.join('') ?? '').join('');
  };
  expect(await Promise.all(['12.500', '12.5', '12,5', '1.234,5', 'N/A'].map((v) => show(2, v)))).toEqual(['12.500,00', '12,50', '12,50', '1.234,50', 'N/A']);
  expect(await Promise.all(['12,500', '12.500', '(1,234.50)', '-3', '12,50'].map((v) => show(0, v)))).toEqual(['12,500.00', '12.50', '-1,234.50', '-3.00', '12.50']);
});

test('text boxes grow with their text and keep what they are', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({}));
  const n = (await e.addAnnot(id, 0, { ...boxy(), text: 'A comment that is long enough to need more than a single line of text' })).annot!, get = (d = id) => e.content(d, 0).annots[0];
  let a = get();
  expect(a).toMatchObject({ id: n, type: 'FreeText', editable: true, color: [1, 0, 0], fill: [1, 1, 0.8], width: 1 });
  expect(a.free!.h).toBeGreaterThan(45); expect(a.box[3]).toBeCloseTo(700); expect(a.box[0]).toBeCloseTo(100);
  const dark = (d: number, b: number[]) => { const v = e.render(d, 0, REG).data; let c = 0; for (let y = Math.floor(792 - b[3]); y < 792 - b[1]; y++) for (let x = Math.floor(b[0]); x < b[2]; x++) if (v[(y * 612 + x) * 4] < 110 && v[(y * 612 + x) * 4 + 2] > 150) c++; return c; };
  expect(dark(id, a.box)).toBeGreaterThan(100);
  // Moving leaves its picture alone. Resizing wraps the text anew.
  await e.updateAnnots(id, 0, [n], { T: [1, 0, 0, 1, 20, -30] });
  a = get(); expect(a.box[0]).toBeCloseTo(120); expect(a.box[3]).toBeCloseTo(670); expect(dark(id, a.box)).toBeGreaterThan(100);
  const tall = a.free!.h;
  await e.updateAnnots(id, 0, [n], { T: [2, 0, 0, 1, -120, 0] });
  a = get(); expect(a.free!.w).toBeCloseTo(300); expect(a.free!.size).toBe(12); expect(a.box[0]).toBeCloseTo(120); expect(a.free!.h).toBeCloseTo(tall);
  await e.updateAnnots(id, 0, [n], { free: { size: 20, bold: true, ink: [0, 0, 0.9], align: 1 } });
  await e.updateAnnots(id, 0, [n], { style: { fill: null, width: 0 }, text: 'Short' });
  const m = e.open(e.save(id)).id;
  a = get(m); expect(a.text).toBe('Short'); expect(a.fill).toBe(null); expect(a.width).toBe(0); expect(a.color).toEqual([1, 0, 0]); expect(a.free).toMatchObject({ family: 'arimo', bold: true, size: 20, align: 1, ink: [0, 0, 0.9] });
  expect(dark(m, a.box)).toBeGreaterThan(100);
  // Upright on a turned page, and turned with everything else.
  e.rotatePages(m, [0], 90); await e.updateAnnots(m, 0, [a.id], { T: turn(Math.PI / 2, 300, 300) });
  const b = get(m); expect(b.box[2] - b.box[0]).toBeCloseTo(a.box[3] - a.box[1]); expect(Math.atan2(b.free!.m[1], b.free!.m[0])).toBeCloseTo(Math.PI / 2);
});
test('text boxes keep a height that was chosen, and fit their text otherwise', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({})), h = (i: number) => e.content(id, 0).annots[i].free!.h;
  const a = (await e.addAnnot(id, 0, { ...boxy({ h: 150 }), text: 'Short' })).annot!, b = (await e.addAnnot(id, 0, { ...boxy({ size: 30 }), text: 'Short' })).annot!, tall = h(1);
  await e.updateAnnots(id, 0, [a, b], { free: { ink: [1, 0, 0], size: 10 } });
  expect(h(0)).toBeCloseTo(150); expect(h(1)).toBeLessThan(tall - 15);
  // Its font is gone when the file is opened again.
  const k = e.addUserFont(new Uint8Array(readFileSync('public/fonts/arimo-bold.ttf'))).key;
  await e.updateAnnots(id, 0, [a], { free: { family: k } });
  const f = await makeEngine(), n = f.open(e.save(id)).id;
  await f.updateAnnots(n, 0, [f.content(n, 0).annots[0].id], { T: [2, 0, 0, 1, 0, 0] });
  expect(f.content(n, 0).annots[0].free).toMatchObject({ w: 300, family: 'arimo' });
});
test('callouts point at something', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({})), n = (await e.addAnnot(id, 0, { ...boxy({ tip: [300, 500] }), text: 'Look' })).annot!, get = () => e.content(id, 0).annots[0];
  const red = (x: number, y: number) => { const v = e.render(id, 0, REG).data; let c = 0; for (let j = -6; j < 7; j++) for (let i = -6; i < 7; i++) { const p = ((792 - y + j) * 612 + x + i) * 4; if (v[p] > 150 && v[p + 1] < 120) c++; } return c; };
  expect(get().free!.tip).toEqual([300, 500]); expect(red(300, 500)).toBeGreaterThan(5);
  await e.updateAnnots(id, 0, [n], { T: [1, 0, 0, 1, 10, 10] }); expect(get().free!.tip).toEqual([310, 510]); expect(red(310, 510)).toBeGreaterThan(5);
  await e.updateAnnots(id, 0, [n], { T: [1.5, 0, 0, 1, -55, 0] }); expect(get().free!.tip).toEqual([310, 510]);
  await e.updateAnnots(id, 0, [n], { free: { tip: [50, 400] } }); expect(red(50, 400)).toBeGreaterThan(5); expect(red(310, 510)).toBe(0);
});
test('text boxes of other programs can be changed', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ page: '/Annots[5 0 R]', more: ['<</Type/Annot/Subtype/FreeText/Rect[100 100 300 160]/RD[10 5 10 5]/DA(0 0 1 rg /Helv 14 Tf)/Q 2/C[1 1 0]/Contents(Hello\\rthere)/P 3 0 R>>'] }));
  const a = e.content(id, 0).annots[0];
  expect(a.text).toBe('Hello\nthere');
  expect(a.box).toEqual([110, 105, 290, 155]); expect(a.free).toMatchObject({ size: 14, ink: [0, 0, 1], align: 2 }); expect(a.fill).toEqual([1, 1, 0]);
  await e.updateAnnots(id, 0, [a.id], { text: 'Hello again' });
  const b = e.content(id, 0).annots[0];
  expect(b.box.map(Math.round)).toEqual([110, 105, 290, 155]); expect(b.text).toBe('Hello again');
});
test('stamps are put on upright and can be stretched', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ page: '/Rotate 90' })), get = () => e.content(id, 0).annots[0];
  await e.addStamp(id, 0, { text: 'APPROVED', sub: 'Me, today', color: [0, 0.5, 0], at: [300, 400], ang: Math.PI / 2, height: 40 }, 'Me');
  const a = get(), [w, h] = [a.box[2] - a.box[0], a.box[3] - a.box[1]];
  expect(a.type).toBe('Stamp'); expect(w).toBeCloseTo(40); expect(h).toBeGreaterThan(80); expect((a.box[0] + a.box[2]) / 2).toBeCloseTo(300);
  await e.updateAnnots(id, 0, [a.id], { T: [2, 0, 0, 2, -a.box[0], -a.box[1]] });
  expect(get().box[2] - get().box[0]).toBeCloseTo(80);
  await e.addStamp(id, 0, { text: 'Image', color: [0, 0, 0], at: [100, 100], ang: 0, height: 50 }, '', { w: 4, h: 2, rgb: new Uint8Array(24) });
  const i = e.content(id, 0).annots[1].box; expect(i.map(Math.round)).toEqual([50, 75, 150, 125]);
  const v = e.render(id, 0, { ...REG, w: 792, h: 612 }).data; expect(v[(100 * 792 + 100) * 4]).toBeLessThan(40);
});

test('finds words however their letters are written', async () => {
  const one = (us: string, text: string, more = {}) => matches([...us], { text, ...more }).map((m) => [m.a, m.b, m.pre, m.post]);
  expect(one('o\ufb03ce', 'office')).toEqual([[0, 4, '', '']]);
  expect(one('o\ufb03ce', 'of')).toEqual([[0, 2, '', 'fi']]);
  expect(one('ΟΔΟΣ', 'οδος')).toHaveLength(1);
  expect(one('İstanbul', 'istanbul')).toEqual([[0, 8, '', '']]);
  expect(one('con\u00adfi\u00ad\ndential', 'confidential')).toHaveLength(1);
  expect(one('O\u2019Neil\u00a0Ltd', "o'neil ltd")).toHaveLength(1);
  expect(one('re\u0301sume\u0301', 'résumé')).toHaveLength(1);
  expect(one('cafés', 'cafe')).toHaveLength(0);
  expect(one('Straße', 'str', { exact: true })).toHaveLength(0);
});
test('marking every match also finds what is hidden or filled in, and says which comments have it', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: 'BT /F 12 Tf 100 700 Td (Miller here) Tj ET /OC /L BDC BT /F 12 Tf 100 600 Td (Miller there) Tj ET EMC', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  const pid = e.info(id).pages[0].id;
  await e.addAnnot(id, 0, { type: 'Text', geo: [[300, 300, 320, 320]], color: [1, 1, 0], fill: null, width: 1, alpha: 1, text: 'ask Miller' });
  const r = e.findAll(id, pid, { text: 'miller' });
  expect([r.at.length, r.notes]).toEqual([2, 1]);
});
test('says which letters no font here has, and formats all blocks or none', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: 'BT /F 12 Tf 100 700 Td (One) Tj ET BT /F 12 Tf 100 500 Td (Two) Tj ET', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>' }));
  const r = await e.addText(id, 0, { text: 'a \u4f60 b', family: 'arimo', size: 12, rgb: [0, 0, 0], m: [1, 0, 0, 1, 50, 50] });
  expect(r.lost).toBe('\u4f60');
  const v = e.version(id);
  await expect(e.formatBlocks(id, 0, [0, 1], [{ t: 'fmt', a: 0, b: 0, patch: { family: 'nosuchfont' } }])).rejects.toThrow();
  expect(e.version(id)).toBe(v);
  expect(e.info(id).canRedo).toBe(false);
  expect((await e.replace(id, e.info(id).pages[0].id, { text: 'one' }, '\u540d')).lost).toBe('\u540d');
});
test('fonts that a file only names are found in the file or among those that come with the app', async () => {
  const t = new TTF(new Uint8Array(readFileSync('public/fonts/bebas-regular.ttf'))), ws = [...'2345'].map((c) => Math.round(t.adv(t.gid(c.codePointAt(0)!))));
  const bare = (name: string, w = ws) => pdf({ content: 'BT /F 60 Tf 100 600 Td (25) Tj ET', res: '/Font<</F 5 0 R>>', more: [`<</Type/Font/Subtype/TrueType/BaseFont/${name}/Encoding/WinAnsiEncoding/FirstChar 50/LastChar 53/Widths[${w.join(' ')}]/FontDescriptor<</Type/FontDescriptor/FontName/${name}/Flags 32/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>>>`] });
  const e = await makeEngine(), none = await makeEngine(() => false), shot = async (x: typeof e, d: number) => (await x.renderPage(d, x.info(d).pages[0].id, REG)).data;
  const { id } = e.open((bare('BebasNeue'))), plain = e.render(id, 0, REG).data, right = await shot(e, id);
  expect(diff(plain, right)).toBeGreaterThan(0);
  const own = e.create(612, 792).id;
  await e.addText(own, 0, { text: '25', family: 'bebas', size: 60, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 600] });
  expect(diff(await shot(e, own), right)).toBeLessThan(0.0005);
  // Nothing of it gets into the file, and going back and forth keeps drawing it.
  expect(toLatin1(e.save(id))).not.toContain('FontFile2');
  e.addShape(id, 0, { kind: 'rect', geo: [300, 100, 400, 200], color: [0, 0, 0], fill: null, width: 2, alpha: 1 });
  const more = await shot(e, id); e.undo(id); expect(diff(await shot(e, id), right)).toBe(0); e.redo(id); expect(diff(await shot(e, id), more)).toBe(0);
  // Without the app's fonts, the one in the file does.
  await e.addText(id, 0, { text: '5432', family: 'bebas', size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  const all = await shot(e, id), z = none.open(e.save(id)).id;
  expect(diff(await shot(none, z), all)).toBeLessThan(0.0005);
  // Another font of that name isn't used, nor one that can't be had.
  const wide = e.open((bare('BebasNeue', [900, 900, 900, 900]))).id; expect(diff(e.render(wide, 0, REG).data, await shot(e, wide))).toBe(0);
  const off = none.open((bare('BebasNeue'))).id; expect(diff(await shot(none, off), plain)).toBe(0);
});
test('fonts for a file that only names them are found in new files too, once, and not kept for what is dragged', async () => {
  const t = new TTF(new Uint8Array(readFileSync('public/fonts/bebas-regular.ttf'))), ws = [...'2345'].map((c) => Math.round(t.adv(t.gid(c.codePointAt(0)!))));
  const bare = () => pdf({ content: 'BT /F 60 Tf 100 600 Td (25) Tj ET', res: '/Font<</F 5 0 R>>', more: [`<</Type/Font/Subtype/TrueType/BaseFont/BebasNeue/Encoding/WinAnsiEncoding/FirstChar 50/LastChar 53/Widths[${ws.join(' ')}]/FontDescriptor<</Type/FontDescriptor/FontName/BebasNeue/Flags 32/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>>>`] });
  type Inner = { docs: Map<number, { fonts: { tail(): Uint8Array; there: Map<string, unknown[]> } }> };
  const e = await makeEngine(), shot = async (d: number, p = 0) => (await e.renderPage(d, e.info(d).pages[p].id, REG)).data, fonts = (d: number) => (e as unknown as Inner).docs.get(d)!.fonts;
  const { id } = e.open(bare()), right = await shot(id), own = e.create(612, 792).id;
  await e.insertFile(own, 1, bare());
  expect(diff(await shot(own, 1), right)).toBe(0);
  const size = fonts(id).tail().length;
  for (const x of [100, 200, 300]) { e.addShape(id, 0, shape(x)); await shot(id); }
  expect(fonts(id).tail().length).toBeLessThan(size * 1.1);
  await e.addText(id, 0, { text: '5432', family: 'bebas', size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  await shot(id);
  const kept = () => [...fonts(id).there.values()].flat().length, was = kept();
  for (let i = 0; i < 3; i++) { e.lift(id, 0, [0], [], REG, REG); e.addShape(id, 0, shape(50 * i)); }
  expect(kept()).toBe(was);
  // Not with one that was undone.
  const gone = e.create(612, 792).id;
  await e.addText(gone, 0, { text: '2345', family: 'bebas', size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  await shot(gone); e.undo(gone); await e.insertFile(gone, 1, bare());
  expect(diff(await shot(gone, 1), right)).toBe(0);
  // A page seen before the one that has the font gets it as well.
  const none = await makeEngine(() => false), late = none.open(bare()).id, see = async (p: number) => (await none.renderPage(late, none.info(late).pages[p].id, REG)).data, plain = await see(0);
  await none.insertFile(late, 1, e.save(id)); await see(1);
  expect(diff(await see(0), plain)).toBeGreaterThan(0);
});
test('fonts that nothing was found for are looked for again once the file has them', async () => {
  const file = new Uint8Array(readFileSync('public/fonts/bebas-regular.ttf')), t = new TTF(file), ws = [...'2345'].map((c) => Math.round(t.adv(t.gid(c.codePointAt(0)!))));
  const font = (name: string) => `<</Type/Font/Subtype/TrueType/BaseFont/${name}/Encoding/WinAnsiEncoding/FirstChar 50/LastChar 53/Widths[${ws.join(' ')}]/FontDescriptor<</Type/FontDescriptor/FontName/${name}/Flags 32/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>>>`;
  const bare = (name: string) => pdf({ content: 'BT /F 60 Tf 100 600 Td (25) Tj ET', res: '/Font<</F 5 0 R>>', more: [font(name)] }), top = { ...REG, h: 300 };
  const see = async (e: Engine, id: number, p = 0) => (await e.renderPage(id, e.info(id).pages[p].id, top)).data;
  // Typed on the same page, with a font that isn't like any that come with the app.
  const own = file.slice(), latin = Buffer.from(own.buffer);
  for (const enc of ['latin1', 'utf16le'] as const) { const a = Buffer.from('BebasNeue', enc), b = Buffer.from('QuxzyNeue', enc); if (enc === 'utf16le') { a.swap16(); b.swap16(); } for (let i = 0; (i = latin.indexOf(a, i)) >= 0;) b.copy(latin, i); }
  const e = await makeEngine(), { key } = e.addUserFont(own), id = e.open(bare('QuxzyNeue')).id;
  expect(key).toContain('QuxzyNeue');
  e.addShape(id, 0, shape(10)); const plain = await see(e, id);
  await e.addText(id, 0, { text: '2345', family: key, size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  expect(diff(await see(e, id), plain)).toBeGreaterThan(0);
  // On a page seen before the one that has it, while the one that comes with the app can't be had.
  const src = e.create(612, 792).id; await e.addText(src, 0, { text: '2345', family: 'bebas', size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  const both = e.open(bare('BebasNeue')).id; await e.insertFile(both, 1, e.save(src));
  const none = await makeEngine(() => false), two = none.open(e.save(both)).id, before = await see(none, two);
  await see(none, two, 1); expect(diff(await see(none, two), before)).toBeGreaterThan(0);
});
test('spaces and quotes in fonts that a file only names are not drawn as boxes', async () => {
  const t = new TTF(new Uint8Array(readFileSync('public/fonts/bebas-regular.ttf'))), us: Record<number, string> = { 0x20: ' ', 0x32: '2', 0x33: '3', 0x92: '\u2019', 0x93: '\u201c' };
  const bare = (hex: string, last: number, enc = '/Encoding/WinAnsiEncoding') => pdf({ content: `BT /F 60 Tf 100 600 Td <${hex}> Tj ET`, res: '/Font<</F 5 0 R>>', more: [`<</Type/Font/Subtype/TrueType/BaseFont/BebasNeue${enc}/FirstChar 32/LastChar ${last}/Widths[${Array.from({ length: last - 31 }, (_, i) => (us[i + 32] ? Math.round(t.adv(t.gid(us[i + 32].codePointAt(0)!))) : 0)).join(' ')}]/FontDescriptor<</Type/FontDescriptor/FontName/BebasNeue/Flags 32/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 900/Descent -200/CapHeight 700/StemV 80>>>>`] });
  const e = await makeEngine(), none = await makeEngine(() => false), shot = async (x: Engine, id: number, p = 0) => (await x.renderPage(id, x.info(id).pages[p].id, REG)).data;
  // Cut down to the letters in use, the font in the file has no space.
  const own = e.create(612, 792).id; await e.addText(own, 0, { text: '23', family: 'bebas', size: 20, rgb: [0, 0, 0], m: [1, 0, 0, 1, 100, 300] });
  const id = none.open(e.save(own)).id; await shot(none, id); await none.insertFile(id, 1, bare('322033', 0x33));
  expect(diff(await shot(none, id, 1), await shot(e, e.open(bare('322033', 0x33)).id))).toBe(0);
  for (const enc of ['', '/Encoding<</Type/Encoding/Differences[1/space]>>']) expect(diff(await shot(e, e.open(bare('329233', 0x93, enc)).id), await shot(e, e.open(bare('329233', 0x93)).id))).toBe(0);
});
test('tells how large the units of a page are', async () => {
  const e = await makeEngine();
  expect([pdf({ page: '/UserUnit 2' }), pdf({})].map((b) => e.open(b).pages[0].unit)).toEqual([2, 1]);
});
test('images can be had as files, photos as they are and others as PNG', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), W = 40, H = 30, m = [80, 30, -30, 60, 100, 300] as Mat;
  const rgb = new Uint8Array(W * H * 3).map((_, i) => (i * 53) % 256), alpha = new Uint8Array(W * H).map((_, i) => 1 + ((i * 7) % 255));
  const read = async (page: number, i: number) => {
    const f = await e.pictureFile(id, page, i); expect(f.type).toBe('png'); expect(e.pictureType(id, page, i)).toBe('png');
    const b = Buffer.from(f.bytes), ch = [1, 0, 3, 0, 2, 0, 4][b[25]], w = b.readUInt32BE(16), h = b.readUInt32BE(20), z = inflateSync(b.subarray(41, 41 + b.readUInt32BE(33))), px = new Uint8Array(w * h * ch), line = w * ch;
    for (let y = 0; y < h; y++) for (let x = 0; x < line; x++) {
      const p = y * line + x, a = x < ch ? 0 : px[p - ch], u = y ? px[p - line] : 0, c = y && x >= ch ? px[p - line - ch] : 0, q = a + u - c, d = [a, u, c].map((v) => Math.abs(q - v)), k = z[y * (line + 1)];
      px[p] = z[y * (line + 1) + 1 + x] + (k === 1 ? a : k === 2 ? u : k === 4 ? (d[0] <= d[1] && d[0] <= d[2] ? a : d[1] <= d[2] ? u : c) : 0);
    }
    return { w, h, ch, px };
  };
  e.addImage(id, 0, { w: W, h: H, rgb }, m); e.addImage(id, 0, { w: W, h: H, rgb, alpha }, m);
  const a = await read(0, 0), b = await read(0, 1);
  expect([a.w, a.h, a.ch, b.w, b.h, b.ch]).toEqual([W, H, 3, W, H, 4]);
  expect(Buffer.compare(a.px, rgb)).toBe(0);
  expect([...b.px.filter((_, i) => i % 4 === 3)]).toEqual([...alpha]);
  // Cropped, it's still all there.
  e.cropItem(id, 0, 0, [100, 310, 120, 330]); expect(Buffer.compare((await read(0, 0)).px, rgb)).toBe(0);
  // A photo comes out byte for byte, unless something is see-through or the PDF says how to read it.
  const jpg = Uint8Array.from(Buffer.from(JPG, 'base64')), at = (x: string) => pdf({ content: 'q 100 0 0 100 50 50 cm /I Do Q', res: '/XObject<</I 5 0 R>>', more: [`<</Type/XObject/Subtype/Image/Width 8/Height 8/BitsPerComponent 8/ColorSpace/DeviceRGB${x}/Filter[/ASCIIHexDecode/DCTDecode]/Length ${jpg.length * 2 + 1}>>\nstream\n${Buffer.from(jpg).toString('hex')}>\nendstream`] });
  const p = e.open(at('')).id; expect(e.pictureType(p, 0, 0)).toBe('jpg'); expect(Buffer.compare((await e.pictureFile(p, 0, 0)).bytes, jpg)).toBe(0);
  expect(e.pictureType(e.open(at('/Decode[1 0 1 0 1 0]')).id, 0, 0)).toBe('png');
  // One that is only a shape has the color it is drawn in.
  const s = e.open(pdf({ content: 'q 1 0 0 rg 100 0 0 100 50 50 cm BI /W 8 /H 1 /IM true /BPC 1 ID \x0f EI Q' })).id, r = Buffer.from((await e.pictureFile(s, 0, 0)).bytes);
  expect([r.readUInt32BE(16), r.readUInt32BE(20), r[25]]).toEqual([8, 1, 6]);
  expect(() => e.pictureType(id, 0, 9)).toThrow('isn’t an image');
});
test('photos keep the colors that the file gives them, and damaged images are not passed off as fine', async () => {
  const e = await makeEngine(), jpg = Buffer.from(JPG, 'base64').toString('hex'), icc = Buffer.alloc(70000, 7); icc.write('acsp', 36, 'latin1');
  const img = (d: string, hex: string, more: string[] = []) => e.open(pdf({ content: 'q 100 0 0 100 50 50 cm /I Do Q', res: '/XObject<</I 5 0 R>>', more: [`<</Type/XObject/Subtype/Image/Width 8/Height 8/BitsPerComponent 8${d}/Length ${hex.length + 1}>>\nstream\n${hex}>\nendstream`, ...more] })).id;
  const hex = icc.toString('hex'), id = img('/ColorSpace[/ICCBased 6 0 R]/Filter[/ASCIIHexDecode/DCTDecode]', jpg, [`<</N 3/Filter/ASCIIHexDecode/Length ${hex.length + 1}>>\nstream\n${hex}>\nendstream`]);
  const f = await e.pictureFile(id, 0, 0), b = Buffer.from(f.bytes), a = b.indexOf('ICC_PROFILE'), z = b.indexOf('ICC_PROFILE', a + 1);
  expect([f.type, a, b[a + 12], b[a + 13], b[z + 12], b[z + 13]]).toEqual(['jpg', 24, 1, 2, 2, 2]);
  expect(Buffer.compare(Buffer.concat([b.subarray(a + 14, z - 4), b.subarray(z + 14, z + 14 + 70000 - 65519)]), icc)).toBe(0);
  // In the four inks of a printer, other apps would show it in other colors.
  expect(e.pictureType(img('/ColorSpace[/ICCBased 6 0 R]/Filter[/ASCIIHexDecode/DCTDecode]', 'ffd8ffc00014080008000804011100021100031100041100ffd9', ['<</N 4/Length 1>>\nstream\n0\nendstream']), 0, 0)).toBe('png');
  // It can still be read as a picture.
  const plain = (h: string) => e.render(img('/ColorSpace/DeviceRGB/Filter[/ASCIIHexDecode/DCTDecode]', h), 0, REG).data;
  expect(diff(plain(b.toString('hex')), plain(jpg))).toBe(0);
  await expect(e.pictureFile(img('/ColorSpace/DeviceRGB/Filter[/ASCIIHexDecode/JPXDecode]', '00112233'), 0, 0)).rejects.toThrow('damaged');
});
test('a very long text can be put in at once', async () => {
  const e = await makeEngine(), { id } = e.create(612, 792), long = 'word '.repeat(26000);
  await e.textBegin(id, 0, null, 1, { m: [1, 0, 0, 1, 72, 700], width: 400, style: { family: 'arimo', bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } });
  await e.textOp({ t: 'ins', at: 0, del: 0, text: 'ab' });
  const { chars } = await e.textOp({ t: 'ins', at: 1, del: 0, text: long });
  expect([chars.length, chars[0], chars.at(-1)]).toEqual([long.length + 2, 'a', 'b']);
});
test('whole words include their accents', () => {
  const at = (s: string, text: string) => matches([...s], { text, whole: true }).map((m) => m.a);
  expect([at('le mod\u00e8le', 'le'), at('Vel\u00e1zquez', 'zquez'), at('caf\u00e9s', 's'), at('un caf\u00e9', 'caf\u00e9')]).toEqual([[0], [], [], [3]]);
});
test('forms with a decimal comma work out the right amounts', async () => {
  const js = (s: string) => `<</S/JavaScript/JS(${s.replace(/[()\\]/g, '\\$&')})>>`, w = (t: string, y: number, x = '') => `<</Type/Annot/Subtype/Widget/F 4/FT/Tx/T(${t})/Rect[100 ${y} 300 ${y + 20}]/AA<</F ${js('AFNumber_Format(2, 2, 0, 0, "", true);')}${x}>>>>`;
  const e = await makeEngine(), { id, pages: [{ id: pid }] } = e.open(pdf({ page: '/Annots[5 0 R 6 0 R 7 0 R]', cat: '/AcroForm<</Fields[5 0 R 6 0 R 7 0 R]/CO[7 0 R]/DA(/Helv 12 Tf 0 g)>>', more: [w('net', 600), w('rate', 560), w('tax', 520, `/C ${js('AFSimple_Calculate("PRD", new Array("net", "rate"));')}`)] }));
  const fs = () => e.fields(id, pid).fields, [a, b] = fs();
  await e.fillField(id, a.id, '64,50'); await e.fillField(id, b.id, '0,19');
  expect(fs()[2].value).toBe('12.255');
  await e.fillField(id, a.id, '12.500'); await e.fillField(id, b.id, '2');
  expect([fs()[0].value, fs()[2].value]).toEqual(['12500', '25000']);
  await e.fillField(id, a.id, '64,50'); await e.fillField(id, b.id, '0,19'); await e.flattenForm(id);
  const words = e.read(id, pid).blocks.map((x) => x.chars.join('').trim());
  expect(words[2]).toMatch(/^12,2[56]$/);
});
test('an answer in letters no font here has keeps its look', async () => {
  const e = await makeEngine(), { id, pages: [{ id: pid }] } = e.open(pdf({ page: '/Annots[5 0 R]', cat: '/AcroForm<</NeedAppearances true/Fields[5 0 R]/DA(/Helv 12 Tf 0 g)>>', more: ['<</Type/Annot/Subtype/Widget/F 4/FT/Tx/T(a)/V<FEFF738B5C0F>/Rect[100 100 300 120]/AP<</N 6 0 R>>>>', form('1 0 0 rg 0 0 200 20 re f')] })), was = e.render(id, 0, REG).data;
  const r = await e.duplicatePages(id, [0]);
  expect([r.lost, diff(was, e.render(id, 0, REG).data)]).toEqual([undefined, 0]);
  void pid;
});
test('a recovery copy has what is typed in a field, and the file stays as it was', async () => {
  const e = await makeEngine(), { id, pages: [{ id: pid }] } = e.open(formFile()), [a] = e.fields(id, pid).fields, v = e.version(id);
  const b = e.open((await e.draft(id, undefined, { id: a.id, v: 'half a na' }))!);
  expect([e.fields(b.id, b.pages[0].id).fields[0].value, e.fields(id, pid).fields[0].value, e.version(id)]).toEqual(['half a na', '', v]);
});
test('a mirrored text box stays the right way up', () => {
  const f = { family: 'arimo', bold: false, italic: false, size: 12, ink: [0, 0, 0] as [number, number, number], align: 0 as const, w: 100, h: 20, tip: null, m: [1, 0, 0, 1, 100, 200] as Mat };
  const g = moveFree(f, [-1, 0, 0, 1, 200, 0]);
  expect(g.m.map((v) => Math.round(v))).toEqual([1, 0, 0, 1, 0, 200]);
});
test('what letters cut out stays hidden when all of them are redacted', async () => {
  const e = await makeEngine(), { id } = e.open(file('q BT 7 Tr /F 40 Tf 100 700 Td (SECRET) Tj ET 0 g 80 680 300 60 re f Q', form('q Q'), '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>'));
  await e.addAnnot(id, 0, { type: 'Redact', geo: [[95, 740, 300, 740, 95, 690, 300, 690]], color: [1, 0, 0], fill: [0, 0, 0], width: 1, alpha: 1 });
  await e.redact(id);
  const v = e.render(id, 0, REG).data;
  expect(v[((792 - 685) * 612 + 350) * 4]).toBe(255); expect(v[((792 - 710) * 612 + 200) * 4]).toBe(0);
});
test('fonts without bold or italic still get them', async () => {
  const e = await makeEngine(), { id } = e.open(pdf({ content: 'BT /F 12 Tf 100 700 Td (One) Tj ET', res: '/Font<</F<</Type/Font/Subtype/Type1/BaseFont/Impact>>>>' }));
  await e.formatBlocks(id, 0, [0], [{ t: 'fmt', a: 0, b: 0, patch: { italic: true } }]);
  expect(items(e, id, 0)[0].style).toMatchObject({ italic: true });
  await e.formatBlocks(id, 0, [0], [{ t: 'fmt', a: 0, b: 0, patch: { bold: true, italic: false } }]);
  expect(items(e, id, 0)[0].style).toMatchObject({ bold: true, italic: false });
});
test('a text box with words in several styles keeps them', async () => {
  const e = await makeEngine();
  const look = '0 0 1 rg 0 0 200 60 re f', { id } = e.open(pdf({ page: '/Annots[5 0 R]', more: [`<</Type/Annot/Subtype/FreeText/Rect[100 500 300 560]/Contents(Red blue)/DA(1 0 0 rg /Helv 14 Tf)/RC(<body><p style="color:#FF0000;font-size:14pt">Red</p><p style="color:#0000FF;font-size:9pt">blue</p></body>)/AP<</N 6 0 R>>>>`, `<</Type/XObject/Subtype/Form/BBox[0 0 200 60]/Length ${look.length}>>\nstream\n${look}\nendstream`] }));
  const get = () => e.content(id, 0).annots[0], at = (x: number, y: number) => [...e.render(id, 0, REG).data.slice(((792 - y) * 612 + x) * 4, ((792 - y) * 612 + x) * 4 + 3)];
  expect(get().free).toBeTruthy();
  await e.updateAnnots(id, 0, [get().id], { T: [1.1, 0, 0, 1.1, -10, -50] });
  expect(at(315, 520)).toEqual([0, 0, 255]);
  for (const alpha of [0.2, 0.5]) await e.updateAnnots(id, 0, [get().id], { style: { alpha } });
  expect(at(200, 520)[0]).toBeGreaterThan(110); expect(at(200, 520)[0]).toBeLessThan(145);
});
