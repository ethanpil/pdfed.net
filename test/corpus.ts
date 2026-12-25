// Usage: node corpus.js <file.pdf>... Round-trips pages through the editor and
// reports visible differences. corpus.sh feeds it one file per process.
import fs from 'node:fs';
import path from 'node:path';
import { diff, makeEngine } from './node-engine';
const files = process.argv.slice(2);
let ok = 0, pages = 0;
const T0 = Date.now();
for (const f of files) {
  const e = await makeEngine(), name = path.basename(f), log = (...a: unknown[]) => console.log(name, ...a);
  const bytes = new Uint8Array(fs.readFileSync(f));
  let info;
  try { info = e.open(bytes); } catch (x) { log('OPEN', (x as Error).message); continue; }
  const id = info.id;
  for (let p = 0; p < Math.min(3, info.pages.length); p++) {
    if (Date.now() - T0 > 25000) break;
    const b = info.pages[p].box, scale = Math.min(1.5, 900 / Math.max(b[2] - b[0], b[3] - b[1])), rot = info.pages[p].rot % 180;
    const r = { scale, x: 0, y: 0, w: (rot ? b[3] - b[1] : b[2] - b[0]) * scale, h: (rot ? b[2] - b[0] : b[3] - b[1]) * scale };
    try {
      const a = e.render(id, p, r), t = Date.now(), c = e.content(id, p), dt = Date.now() - t;
      if (dt > 400) log(p, 'SLOW parse', dt, 'ms', c.items.length, 'items');
      if (c.error) { log(p, 'PARSE', c.error); continue; }
      pages++;
      if (!c.items.length) continue;
      // Every third item, so escapes in the middle of a stream are exercised.
      const some = c.items.map((_, k) => k).filter((k) => k % 3 === 1), all = c.items.map((_, k) => k);
      for (const [label, set] of [['some', some], ['all', all]] as const) {
        if (!set.length) continue;
        const x = e.transform(id, p, set as number[], [1, 0, 0, 1, 0, 0]);
        const d = diff(a.data, e.render(id, p, r).data);
        if (d > 0.0005) log(p, 'MOVE', label, (d * 100).toFixed(2) + '%');
        if (x.sel!.items.length !== set.length) log(p, 'SEL', label, x.sel!.items.length, set.length);
        e.undo(id);
      }
      const texts = all.filter((k) => c.items[k].kind === 'text' && c.items[k].chars!.length && !c.items[k].hidden).slice(0, 12);
      if (texts.length) {
        // Typing and deleting a character far from the rest rewrites the block.
        await e.formatBlocks(id, p, texts, [{ t: 'para' } as never]);
        const d = diff(a.data, e.render(id, p, r).data);
        if (d > 0.002) log(p, 'TEXT', (d * 100).toFixed(2) + '%');
        const n = e.content(id, p).items.filter((k) => k.kind === 'text').length, m = c.items.filter((k) => k.kind === 'text').length;
        if (n !== m) log(p, 'BLOCKS', m, '->', n);
        while (e.info(id).canUndo) e.undo(id);
      }
      if (diff(a.data, e.render(id, p, r).data) > 0) log(p, 'UNDO differs');
    } catch (x) { log(p, 'FAIL', (x as Error).stack?.split('\n').slice(0, 3).join(' | ')); }
  }
  try {
    const out = e.save(id), i2 = e.open(out);
    if (i2.pages.length !== info.pages.length) log('SAVE pages', info.pages.length, i2.pages.length);
    if (out.length > bytes.length * 1.5 + 20000) log('SAVE size', bytes.length, out.length);
    ok++;
  } catch (x) { log('SAVE', (x as Error).stack?.split('\n').slice(0, 3).join(' | ')); }
}
const secs = (Date.now() - T0) / 1000;
console.log(`-- ${ok} saved ${pages} pages ${secs.toFixed(1)}s${secs > 8 ? ' SLOW ' + files.join() : ''}`);
