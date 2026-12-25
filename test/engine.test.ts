import { expect, test } from 'vitest';
import type { ShapeSpec } from '../src/core/annots';
import type { Engine } from '../src/core/engine';
import { diff, makeEngine } from './node-engine';

const REG = { scale: 1, x: 0, y: 0, w: 612, h: 792 };
const shape = (x: number, o: Partial<ShapeSpec> = {}): ShapeSpec => ({ kind: 'rect', geo: [x, 100, x + 50, 150], color: [1, 0, 0], fill: [0, 1, 0], width: 2, alpha: 0.5, ...o });
const items = (e: Engine, id: number, page: number) => e.content(id, page).items;
const words = (e: Engine, id: number, page: number) => items(e, id, page).map((i) => i.chars?.join(''));
const addText = async (e: Engine, id: number, page: number, text: string) => {
  await e.textBegin(id, page, null, 1, { m: [1, 0, 0, 1, 72, 700], width: 0, style: { family: 'arimo', bold: false, italic: false, under: false, size: 14, rgb: [0, 0, 0], label: '' } });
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
  e.duplicatePages(id, [0]);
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
  e.duplicatePages(a, [0]);
  e.insertFile(b, 1, f());
  for (const [id, page] of [[a, 0], [a, 1], [b, 1]]) expect(px(e, id, page, 150, 150)).toEqual([0, 0, 255]);
  const bg = e.lift(a, 0, [], [], REG, null).bg.data;
  expect([...bg.slice((642 * 612 + 150) * 4, (642 * 612 + 150) * 4 + 3)]).toEqual([0, 0, 255]);
  const j = e.open(e.save(a)).id;
  for (const page of [0, 1]) expect(px(e, j, page, 150, 150)).toEqual([0, 0, 255]);
  e.close(a); e.close(b); e.close(j);
});

test('hidden layers stay hidden and listed when pages are inserted', async () => {
  const f = pdf({ content: '/OC /L BDC 1 0 0 rg 100 100 100 100 re f EMC', res: '/Properties<</L 5 0 R>>', cat: '/OCProperties<</OCGs[5 0 R 6 0 R]/D<</OFF[5 0 R]>>>>', more: ['<</Type/OCG/Name(Hid)>>', '<</Type/OCG/Name(Unused)>>'] });
  const e = await makeEngine(), { id } = e.create(612, 792), r = e.insertFile(id, 1, f);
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
