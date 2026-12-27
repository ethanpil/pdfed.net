// Drives the built app in a real browser. Usage: node test/e2e.mjs [screenshot-folder] [browser]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright');
const [shots, kind = 'chromium'] = process.argv.slice(2);
const root = path.resolve('dist'), MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.png': 'image/png', '.xml': 'application/xml' };
// Served from a sub-folder, as GitHub Pages does.
const serve = () => http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]).replace(/^\/pdfed\.net\//, '/'), f = path.join(root, u.endsWith('/') ? u + 'index.html' : u); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); }); }).listen(0);
const browser = await pw[kind].launch();
let bad = 0, good = 0;
const ok = (n, v, x = '') => { if (v) good++; else bad++; console.log(v ? 'ok  ' : 'FAIL', n, v ? '' : x); };
/** A separate browser profile with the sample open, so the parts below can run side by side. */
const start = async (init, own = false, device = {}) => {
const srv = serve(), base = `http://localhost:${srv.address().port}/pdfed.net/`;
const ctx = await (own ? await pw[kind].launch() : browser).newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1, acceptDownloads: true, ...device });
const page = await ctx.newPage(), errs = [];
ctx.setDefaultTimeout(10000);
page.on('filechooser', () => {}); // without anyone who listens all the time, the browser can drop the request for a file before a test asks for it
page.on('pageerror', (e) => errs.push('pageerror ' + e.message));
page.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
page.on('request', (r) => { if (!r.url().startsWith(base) && !/^(blob|data):/.test(r.url())) errs.push('outside request ' + r.url()); });
const snap = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
const idle = (ms = 250) => page.waitForTimeout(ms);
/** The first page in the window. */
const pageBox = () => page.evaluate(() => { const { top } = document.querySelector('#scroll').getBoundingClientRect(), r = [...document.querySelectorAll('.page')].map((p) => p.getBoundingClientRect()).filter((r) => r.bottom > top + 40).sort((a, b) => a.top - b.top)[0]; return { x: r.x, y: r.y, width: r.width, height: r.height }; });
/** Click a spot given in points from that page's top-left corner. */
const spot = async (x, y) => { const b = await pageBox(), k = b.width / 612; return [b.x + x * k, b.y + y * k]; };
const heading = () => page.locator('#props h3').first().innerText();
const val = (n) => page.locator(`#props input[aria-label="${n}"]`).inputValue().then(Number);
const objects = () => page.locator('#panel .ob').count();
const undo = async () => { await page.locator('#actions [aria-label^="Undo"]').click(); await idle(); };
const dragBy = async (a, b, steps = 8) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps }); await idle(120); await page.mouse.up(); await idle(400); };

/** Opens a new file with these pages. */
const open = async (...c) => { const n = await page.locator('.tab').count(), fc = page.waitForEvent('filechooser'); if (await page.locator('.ptop').isVisible()) { await page.getByRole('button', { name: 'Menu' }).tap(); await page.getByRole('menuitem', { name: 'Open…' }).tap(); } else await page.getByRole('button', { name: 'Open', exact: true }).click(); await (await fc).setFiles({ name: 't.pdf', mimeType: 'application/pdf', buffer: Buffer.isBuffer(c[0]) ? c[0] : pdf(...c) }); await page.waitForFunction(([n, m]) => document.querySelectorAll('.tab').length > n && (!m || document.querySelectorAll('.pg').length === m), [n, Buffer.isBuffer(c[0]) ? 0 : c.length]); await idle(900); };
const listed = () => page.locator('#panel .ob').allInnerTexts(), now = () => page.locator('#status input').first().inputValue();
const menu = async (n) => { await page.getByRole('menuitem', { name: n }).click(); await idle(700); };
/** Turns the mouse wheel until this page is the current one. */
const wheelTo = async (n) => { const v = await page.locator('#scroll').boundingBox(); await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2); for (let i = 0; i < 60 && (await now()) !== n; i++) { await page.mouse.wheel(0, +n > +(await now()) ? 100 : -100); await idle(60); } };

await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; }); if (init) await page.addInitScript(init);
await page.goto(base); if (shots) await snap('0-welcome');
await page.getByText('Try the sample').click();
await page.waitForSelector('.page canvas.base'); await idle(1200);
return { srv, base, ctx, page, errs, snap, idle, spot, heading, val, objects, undo, dragBy, open, listed, now, menu, wheelTo };
};
/** A file with one page for each of these content streams. */
const pdf = (...pages) => file(pages);
/** The same with something in the catalog, comments or fields on the first page, and further objects. */
const file = (pages, cat = '', annots = '', more = []) => {
  const at = (x) => x.replace(/@(\d+)/g, (_, n) => `${3 + pages.length * 2 + +n} 0 R`); // @0 is the first of the further objects
  const objs = [`<</Type/Catalog/Pages 2 0 R${at(cat)}>>`, `<</Type/Pages/Kids[${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}]/Count ${pages.length}>>`, ...pages.flatMap((c, i) => [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>/Contents ${4 + i * 2} 0 R${i ? '' : at(annots)}>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`]), ...more.map(at)];
  let s = '%PDF-1.4\n'; const off = objs.map((o, i) => { const at = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; }), x = s.length;
  return Buffer.from(`${s}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`, 'latin1');
};
const words = (s, y) => `BT /F 24 Tf 100 ${y} Td (${s}) Tj ET`;
const clean = (n, errs) => ok(`${n}: no errors or outside requests`, !errs.length, errs.slice(0, 6).join('\n     '));

const text = async () => {
const { page, errs, snap, idle, spot, heading, val, objects, undo, dragBy, open } = await start(); await snap('1-open');
ok('opens the sample with two pages', (await page.locator('.pg').count()) === 2);
ok('lists objects', (await objects()) > 5, await objects());

// Select, move, undo
await page.mouse.click(...(await spot(200, 82))); await idle();
ok('selects the heading as text', (await heading()) === 'Text', await heading());
const y0 = await val('Distance from top, in points');
await dragBy(await spot(200, 82), await spot(200, 110)); await snap('2-moved');
const y1 = await val('Distance from top, in points');
ok('dragging moves it', Math.abs(y1 - y0 - 28) < 6, `${y0} -> ${y1}`);
await undo(); await page.mouse.click(...(await spot(200, 82))); await idle();
ok('undo puts it back', Math.abs((await val('Distance from top, in points')) - y0) < 0.1);

// Text editing with rewrap
await page.mouse.dblclick(...(await spot(200, 400))); await idle(600);
ok('double-click opens the text editor', (await heading()) === 'Editing text', await heading());
await page.keyboard.press('Control+Home');
await page.keyboard.type('Typed right here: é ok. ', { delay: 5 }); await idle(400); await snap('3-typing');
await page.keyboard.press('Escape'); await idle(600);
await page.keyboard.press('Control+f'); await page.locator('.bar input[type=search]').fill('Typed right here'); await idle(900);
ok('typed text is found on the page', /1 of 1/.test(await page.locator('.bar span').innerText()), await page.locator('.bar span').innerText());
await snap('4-found'); await page.locator('.bar [aria-label="Close find"]').click();

// The second click lands on a handle that the first one has just brought up
await open(words('Some words', 700)); await page.mouse.move(...(await spot(102, 84)));
for (const clickCount of [1, 2]) { await page.mouse.down({ clickCount }); await idle(60); await page.mouse.up({ clickCount }); await idle(100); }
await idle(600);
ok('a double-click on the first letter opens the text too', (await heading()) === 'Editing text', await heading());

// The menu for the text being edited, on a word and away from it
const caret = () => page.evaluate(() => { const t = document.querySelector('#ta'); return [t.selectionStart, t.selectionEnd].join(); }), menuAt = async (x, y) => { await page.mouse.click(...(await spot(x, y)), { button: 'right' }); await idle(300); const c = await caret(); await page.keyboard.press('Escape'); await idle(200); return c; };
await page.keyboard.press('ArrowRight'); const c0 = await caret(), c1 = await menuAt(300, 500), c2 = await menuAt(200, 84);
ok('the menu picks a word only where there is one', c1 === c0 && c2 === '5,10', [c0, c1, c2].join(' | '));
await page.keyboard.press('End'); await page.evaluate(() => document.querySelector('#ta').setSelectionRange(2, 2)); await idle(300); const shown = await page.evaluate(() => { const c = document.querySelector('.caret').getBoundingClientRect(), p = document.querySelector('.page').getBoundingClientRect(); return (c.x - p.x) / p.width * 612; }), typed = () => page.evaluate(() => document.querySelector('#ta').value);
await page.keyboard.type('X'); await idle(400); ok('the caret that is shown follows keys that only fields know', Math.abs(shown - 129) < 4 && (await typed()) === 'SoXme words', [shown, await typed()].join());
await page.keyboard.press('Escape'); await idle(500); await page.keyboard.press('t'); await page.mouse.click(...(await spot(100, 400))); await page.keyboard.type('arrow'); await idle(700); ok('what is typed before the text is there goes into it', (await typed()) === 'arrow', await typed());
await page.keyboard.press('Escape'); await idle(500); await page.keyboard.press('v'); await page.mouse.dblclick(...(await spot(112, 400))); await page.keyboard.press('End'); await page.keyboard.type('s fly'); await idle(700); ok('and keys that move the caret count then, too', (await typed()) === 'arrows fly', await typed());
await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'word '.repeat(26000)); document.querySelector('#ta').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }); await idle(4000);
ok('a very long text can be pasted', (await typed()).length > 130000, (await typed()).length);

clean('text', errs);
};

const images = async () => {
const { page, errs, snap, idle, spot, heading, val, objects, undo, dragBy } = await start();
// Images: resize, crop, reset, delete, add
await page.mouse.click(...(await spot(400, 200))); await idle();
ok('selects the image', (await heading()) === 'Image', await heading());
const w0 = await val('Width in points'), h0 = await val('Height in points');
const corner = await page.locator('[data-h="se"]').boundingBox(), c0 = [corner.x + 4, corner.y + 4];
await dragBy(c0, [c0[0] - 90, c0[1] - 35]);
const w1 = await val('Width in points'), h1 = await val('Height in points');
ok('corner handle resizes in proportion', w1 < w0 - 30 && Math.abs(w1 / h1 - w0 / h0) < 0.03, `${w0}x${h0} -> ${w1}x${h1}`);
await undo(); await page.mouse.click(...(await spot(400, 200))); await idle();
await page.getByRole('button', { name: 'Crop', exact: true }).first().click(); await idle();
const e = await page.locator('[data-h="e"]').boundingBox();
await dragBy([e.x + 4, e.y + 4], [e.x - 150, e.y + 4]); await snap('5-crop');
await page.locator('.cropbar .pri').click(); await idle(600);
const w2 = await val('Width in points');
ok('crop narrows the image', w2 < w0 - 60, `${w0} -> ${w2}`); await snap('6-cropped');
await page.getByRole('button', { name: 'Reset crop' }).click(); await idle(500);
ok('reset crop brings it back', Math.abs((await val('Width in points')) - w0) < 0.5);
const n0 = await objects();
await page.keyboard.press('Delete'); await idle(500);
ok('delete removes the image', (await objects()) === n0 - 1, `${n0} -> ${await objects()}`);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
const choose = page.waitForEvent('filechooser'); await page.locator('#tools [aria-label^="Add image"]').click();
await (await choose).setFiles({ name: 'red.png', mimeType: 'image/png', buffer: png }); await idle(700);
ok('adds an image and selects it', (await heading()) === 'Image' && (await objects()) === n0, await heading());

// Redo, copy and paste, rotated page
await undo(); await page.locator('#actions [aria-label^="Redo"]').click(); await idle();
ok('redo brings the image back', (await objects()) === n0);
await page.locator('#panel .ob', { hasText: 'Image' }).first().click(); await idle();
await page.keyboard.press('Control+c'); await idle(300); await page.keyboard.press('Control+v'); await idle(700);
ok('copy and paste adds a second image', (await objects()) === n0 + 1, `${n0} -> ${await objects()}`);
await page.keyboard.press('Escape'); await page.locator('#pages [aria-label="Rotate selected pages"]').click(); await idle(800);
await page.locator('#panel .ob', { hasText: 'A small kitchen' }).click(); await idle();
const r0 = await val('Distance from left, in points'); await page.keyboard.press('Shift+ArrowRight'); await idle(700);
ok('arrow keys follow the rotated page', (await val('Distance from left, in points')) > r0, `${r0} -> ${await val('Distance from left, in points')}`); await snap('11-rotated');

// Turning an image: handle, typed angle, resizing and cropping while tilted
await page.locator('#pages [aria-label="Rotate selected pages"]').click({ clickCount: 1 }); await idle(700); await undo(); await undo(); await undo();
await page.getByRole('tab', { name: 'Objects' }).click(); await idle(400);
await page.locator('#panel .ob', { hasText: 'Image' }).last().click(); await idle();
const ang = () => val('Rotation in degrees, clockwise'), box = (n) => page.locator(`[data-h="${n}"]`).boundingBox().then((b) => [b.x + b.width / 2, b.y + b.height / 2]);
await page.locator('#props input[aria-label="Width in points"]').fill('200'); await page.keyboard.press('Enter'); await idle(600);
const [iw, ih] = [await val('Width in points'), await val('Height in points')];
const top = await box('rot'); await dragBy(top, [top[0] + 60, top[1] + 30]);
const turned = await ang(); ok('dragging the round handle turns the image', turned > 5 && turned < 90, turned); await snap('14-turned');
await page.locator('#props input[aria-label="Rotation in degrees, clockwise"]').fill('30'); await page.keyboard.press('Enter'); await idle(600);
ok('an exact angle can be typed', Math.abs((await ang()) - 30) < 0.05, await ang());
ok('turning keeps its size', Math.abs((await val('Width in points')) - iw) < 0.3 && Math.abs((await val('Height in points')) - ih) < 0.3, `${iw}x${ih} -> ${await val('Width in points')}x${await val('Height in points')}`);
const side = await box('e'); await dragBy(side, [side[0] + 52, side[1] + 30]);
ok('a tilted image stretches along its own side', (await val('Width in points')) > iw + 30 && Math.abs((await val('Height in points')) - ih) < 0.3 && Math.abs((await ang()) - 30) < 0.05, `${await val('Width in points')}x${await val('Height in points')} at ${await ang()}`);
await page.getByRole('button', { name: 'Crop', exact: true }).first().click(); await idle();
const cw = await val('Width in points'), cs = await box('w'); await dragBy(cs, [cs[0] + 52, cs[1] + 30]); await snap('15-turned-crop');
await page.locator('.cropbar .pri').click(); await idle(600); await snap('16-turned-cropped');
ok('a tilted image crops along its own side', (await val('Width in points')) < cw - 30 && Math.abs((await ang()) - 30) < 0.05, `${cw} -> ${await val('Width in points')} at ${await ang()}`);
clean('images', errs);
};

const shapes = async () => {
const { page, errs, snap, idle, spot, heading, val, objects, dragBy } = await start();
// Shapes: draw, resize, recolour, order
await page.keyboard.press('Escape'); await page.keyboard.press('r');
await dragBy(await spot(100, 560), await spot(260, 640)); await idle(300);
ok('draws a box and selects it', (await heading()) === 'Shape', await heading());
const bw = await val('Width in points'), sh = await page.locator('[data-h="e"]').boundingBox();
await dragBy([sh.x + 4, sh.y + 4], [sh.x + 64, sh.y + 4]);
ok('side handle resizes the box', (await val('Width in points')) > bw + 20, `${bw} -> ${await val('Width in points')}`);
const at = () => page.locator('#panel .ob').evaluateAll((x) => x.findIndex((o) => o.classList.contains('on')));
ok('new box is in front', (await at()) === 0, await at());
await page.locator('#panel [aria-label="Send backward"]').click(); await idle(500);
ok('send backward moves it down one', (await at()) === 1, await at());
await page.locator('#panel [aria-label="Send to back"]').click(); await idle(500);
const last = await at(); ok('send to back moves it to the end', last === (await objects()) - 1, last);
await page.locator('#panel [aria-label="Bring forward"]').click(); await idle(500);
ok('bring forward moves it up one', (await at()) === last - 1, await at());
await page.locator('#panel [aria-label="Bring to front"]').click(); await idle(500);
ok('bring to front moves it to the top', (await at()) === 0, await at());
await page.keyboard.press('Escape');
for (const [k, a, b] of [['a', [300, 560], [420, 620]], ['o', [440, 560], [540, 630]]]) { await page.keyboard.press(k); await dragBy(await spot(...a), await spot(...b)); }
await page.keyboard.press('Escape'); await snap('7-shapes');

// Layers and light mode
await page.getByRole('tab', { name: 'Layers' }).click(); await idle(); await snap('12-layers');
await page.locator('#actions [aria-label*="light" i], #actions [aria-label*="theme" i]').first().click(); await idle(); await snap('13-light');
clean('shapes', errs);
};

const saving = async () => {
const { srv, base, ctx, page, errs, snap, idle, spot, dragBy } = await start();
// New text, comments
await page.keyboard.press('t'); await page.mouse.click(...(await spot(100, 700))); await idle(500);
await page.keyboard.type('A brand new line', { delay: 5 }); await idle(300); await page.keyboard.press('Escape'); await idle(500);
await page.keyboard.press('k'); await dragBy(await spot(80, 392), await spot(420, 408)); await idle(300);
await page.keyboard.press('n'); await page.mouse.click(...(await spot(560, 90))); await idle(600);
await page.keyboard.type('Check this'); await page.getByRole('tab', { name: 'Comments' }).click(); await idle(600);
ok('comments are listed', (await page.locator('.cm').count()) === 2, await page.locator('.cm').count()); await snap('8-comments');

// Pages
await page.locator('.pg').nth(0).click(); await page.locator('#pages [aria-label="Rotate selected pages"]').click(); await idle(700);
await page.locator('.pg').nth(1).dragTo(page.locator('.pg').nth(0), { targetPosition: { x: 80, y: 8 } }); await idle(900); await snap('9-pages');
await page.getByRole('tab', { name: 'Objects' }).click(); await idle(500);
ok('page order changed', /Bush beans|What to plant/.test(await page.locator('#panel').innerText()) && !/kitchen garden/.test(await page.locator('#panel').innerText()), await page.locator('#panel').innerText());

// Save, then reopen the result
const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save', exact: true }).click();
const file = path.resolve('test/out/e2e-saved.pdf'); fs.mkdirSync('test/out', { recursive: true }); await (await dl).saveAs(file);
ok('saved file is a compact PDF', fs.readFileSync(file).subarray(0, 5).toString() === '%PDF-' && fs.statSync(file).size < 400000, fs.statSync(file).size);
const ch2 = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'Open', exact: true }).click(); await (await ch2).setFiles(file); await idle(1500); await snap('10-reopened');
ok('reopens in a second tab', (await page.locator('.tab').count()) === 2);
await page.keyboard.press('Control+f'); await page.locator('.bar input[type=search]').fill('brand new line'); await idle(900);
ok('new text survived saving', /1 of 1/.test(await page.locator('.bar span').innerText()));

// Offline
await page.evaluate(() => navigator.serviceWorker?.ready); await idle(1500); srv.closeAllConnections?.(); srv.close();
const p2 = await ctx.newPage(); await p2.goto(base).catch(() => {}); 
await p2.getByText('Try the sample').click({ timeout: 4000 }).catch(() => {}); 
ok('works offline', await p2.waitForSelector('.page canvas.base', { timeout: 8000 }).then(() => true, () => false));
await p2.goto(base + 'redact-pdf/').catch(() => {}); ok('so do the guides', (await p2.locator('h1').textContent({ timeout: 4000 }).catch(() => '')).startsWith('Redact') && !!(await p2.locator('.menubar button').count()));
await p2.goto(base + 'gone/').catch(() => {}); await p2.waitForTimeout(500); ok('an address that isn’t there leads home', p2.url() === base, p2.url());
clean('saving', errs);
};

const pages = async () => {
const { page, errs, idle, spot, heading, val, dragBy, open, listed, now, menu, wheelTo } = await start();
/** Deletes pages one after the other, without waiting for anything. */
const del = (...els) => page.evaluate((els) => { for (const e of els) { e.click(); document.querySelector('#pages [aria-label="Delete selected pages"]').click(); } }, els);
const thumbEls = () => page.locator('.pg').elementHandles();

// Pages deleted while they are still being drawn
const cols = ['1,0,0', '0,1,0', '0,0,1', '1,1,0', '1,0,1', '0,1,1', '1,0,0', '0,1,0', '0,0,1', '1,1,0'];
let slow = ''; for (let i = 0; i < 6000; i++) slow += `${(i * 7) % 600} ${(i * 13) % 700} m ${(i * 11) % 600} ${(i * 17) % 700} l S\n`;
await open(...cols.map((c) => `${slow}${c.replaceAll(',', ' ')} rg 0 0 612 792 re f`)); for (const e of (await thumbEls()).slice(0, 3)) { await idle(100); await del(e); } await idle(6000);
/** The middle of each picture that is drawn, from the top of the window down. */
const shown = (s) => page.evaluate((s) => [...document.querySelectorAll(s)].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).flatMap((c) => { const [r, g, b, a] = c.width ? c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data : []; return a ? [[r, g, b].map((v) => Math.round(v / 255)).join()] : []; }), s);
const thumbs = await shown('.pg canvas'), big = await shown('.page canvas.base');
ok('thumbnails show their own page after others are deleted', thumbs.length > 3 && thumbs.every((c, i) => c === cols[i + 3]), thumbs);
ok('so do the pages themselves', big.length > 0 && big.every((c, i) => c === cols[i + 3]), big);

// Marks on found words
await open(words('First apple', 700), words('Second apple', 500), words('Third apple', 300));
await page.keyboard.press('Control+f'); await page.locator('.bar input[type=search]').fill('apple'); await idle(900);
const marks = () => page.evaluate(() => [...document.querySelectorAll('.page')].sort((a, b) => a.offsetTop - b.offsetTop).flatMap((p) => [...p.querySelectorAll('polygon.find')].map((x) => Math.round(x.getAttribute('points').split(' ')[3].split(',')[1]))).join());
const m0 = await marks(); await del((await thumbEls())[0]); await idle(1200);
ok('marks on found words go along with their pages', m0 === '694,494' && (await marks()) === '494,294', `${m0} -> ${await marks()}`);
await page.locator('.bar [aria-label="Close find"]').click();

// An earlier page deleted while text is being edited
await open(words('Page one', 500), words('Page two', 500));
await page.locator('.pg').nth(1).click(); await idle(700);
const b = await page.locator('.page').last().boundingBox(), k = b.width / 612; await page.mouse.dblclick(b.x + 130 * k, b.y + 285 * k); await idle(700);
await del((await thumbEls())[0]); await idle(900);
ok('the text editor stays open when an earlier page is deleted', (await page.locator('line.caret').count()) === 1 && (await page.locator('.lift canvas').count()) === 1);

// A page that goes away while something is drawn on it
await open(words('Page one', 500)); await page.locator('[data-m="Page"]').click(); await menu('Duplicate page'); await page.locator('.pg').nth(1).click(); await idle(700); await page.locator('#tools [aria-label^="Rectangle"]').click();
const v2 = await page.locator('.page').last().boundingBox(); await page.mouse.move(v2.x + 100, v2.y + 200); await page.mouse.down(); await page.mouse.move(v2.x + 200, v2.y + 260);
const drawn = () => page.locator('.page svg.ov rect').count(), during = await drawn(); await page.keyboard.press('Control+z'); await idle(700); const pagesLeft = await page.locator('.pg').count(); await page.mouse.move(v2.x + 240, v2.y + 300); await page.mouse.up(); await idle(500);
ok('drawing ends when its page goes away', during === 1 && pagesLeft === 1 && !errs.length && (await drawn()) === 0 && (await listed()).join() === 'Page one', [during, pagesLeft, await drawn(), await listed(), ...errs]);

// The wheel turned while something is being dragged
await open(...['1 0 0 rg 200 400 100 80 re f', '', '', '', '', ''].map((c) => `${c} `)); await dragBy(await spot(250, 350), await spot(270, 350)); const x0 = await val('Distance from left, in points');
await page.mouse.move(...(await spot(270, 350))); await page.mouse.down(); await page.mouse.move(...(await spot(290, 350)), { steps: 3 }); for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 500); await idle(60); }
await page.mouse.move(700, 400, { steps: 2 }); await page.mouse.up(); await idle(600);
ok('an object stays on its page when that is scrolled away during a drag', x0 > 210 && (await val('Distance from left, in points')) === x0, [x0, await val('Distance from left, in points')]);

clean('pages', errs);
};
const orders = async () => {
const { page, errs, idle, spot, heading, val, dragBy, open, listed, now, menu, wheelTo } = await start();
/** Deletes pages one after the other, without waiting for anything. */
const del = (...els) => page.evaluate((els) => { for (const e of els) { e.click(); document.querySelector('#pages [aria-label="Delete selected pages"]').click(); } }, els);
const thumbEls = () => page.locator('.pg').elementHandles();
// Commands given faster than they are carried out
await open(...['one', 'two', 'three', 'four', 'five'].map((n) => words(`Page ${n}`, 700)));
const ids = () => page.locator('.pg').evaluateAll((l) => l.map((e) => e.dataset.id));
const five = await thumbEls(), all = await ids(); await del(five[0], five[3]); await idle(900);
ok('a page command finds its page when the one before it moved it', (await ids()).join() === [all[1], all[2], all[4]].join(), `${all} -> ${await ids()}`);

// Commands act on the page in view, also after another one was clicked in the list
await open(...['one', 'two', 'three', 'four', 'five'].map((n) => words(`Page ${n}`, 700)));
await page.locator('.pg').nth(0).click(); await wheelTo('3');
await page.locator('[data-m="Page"]').click(); await menu('Delete page'); await page.getByRole('tab', { name: 'Objects' }).click();
const left = []; for (let i = 0; i < (await page.locator('.pg').count()); i++) { await page.locator('.pg').nth(i).click(); await idle(400); left.push(await listed()); }
ok('a page command changes the page in view', left.join() === 'Page one,Page two,Page four,Page five', left);
await page.locator('.pg').nth(0).click(); await idle(400); await page.locator('#panel .ob').first().click(); await idle(400); const grips = () => page.locator('.page [data-h]').count(), had = await grips();
await page.locator('.pg').nth(1).click({ button: 'right' }); await menu('Crop page');
ok('an object picked on another page has no handles while cropping', had > 0 && (await grips()) === 8, `${had} -> ${await grips()}`);
ok('cropping from the page list crops the page picked there', (await now()) === '2' && (await page.locator('.cropbar').count()) === 1 && (await page.locator('.page').evaluateAll((l) => l.sort((a, b) => a.offsetTop - b.offsetTop).findIndex((x) => x.querySelector('[data-h]')))) === 1, await now());
await page.keyboard.press('Escape'); await page.locator('#status .z').fill('25'); await page.locator('#status .z').press('Enter'); await idle(500);
const last = []; for (const i of [3, 2]) { await page.locator('.pg').nth(i).click(); await idle(400); last.push(await now(), await listed()); }
ok('pages that cannot get to the top of the window can be the current one', last.join() === '4,Page five,3,Page four', last);
await open(words('Some words', 500));
await page.mouse.dblclick(...(await spot(130, 285))); await idle(600); await page.keyboard.type('X'); await idle(300); await page.locator('#tools [aria-label^="Crop image or page"]').click(); await idle(900);
ok('cropping can start while text is being edited', (await page.locator('.cropbar').count()) === 1 && (await listed()).join().includes('X'), await listed());

// A highlight on text that is upside down, then plain text from the clipboard
await open('BT /F 24 Tf -1 0 0 -1 400 500 Tm (Turned words here) Tj ET');
await page.keyboard.press('k'); await dragBy(await spot(397, 300), await spot(220, 300)); await idle(500);
await page.keyboard.press('v'); await page.mouse.click(...(await spot(60, 60))); await idle(); await page.mouse.click(...(await spot(310, 300))); await idle(400);
ok('a highlight on upside-down text can be picked', (await heading()) === 'Highlight', await heading());
await page.mouse.click(...(await spot(60, 60))); await page.getByRole('tab', { name: 'Objects' }).click(); await idle();
const paste = async (t) => { await page.evaluate((s) => { const d = new DataTransfer(); d.setData('text/plain', s); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, t); await idle(900); await page.keyboard.type('!'); await idle(400); await page.keyboard.press('Escape'); await idle(600); };
await paste('Pasted words');
ok('typing goes on behind pasted words', (await listed()).some((s) => s.includes('Pasted words!')), await listed());

// The same on a page that is turned, with a letter that takes two characters
await open(''); await page.locator('[data-m="Page"]').click(); await menu('Rotate page right'); await paste('A mean x\u0304 of 5'); await page.locator('#panel .ob').first().click(); await idle(400);
ok('pasted words are upright on a turned page', (await val('Rotation in degrees, clockwise')) === 0 && (await val('Distance from left, in points')) < 80, await val('Rotation in degrees, clockwise'));
ok('typing goes on behind letters with marks', (await listed()).join().endsWith(' of 5!'), await listed());
clean('orders', errs);
};
const across = async () => {
const { page, errs, idle, spot, val, open, listed, now, menu, wheelTo } = await start();
await page.getByRole('tab', { name: 'Objects' }).click();
const paste = async () => { await page.evaluate(() => document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }))); await idle(900); };
const picked = () => page.evaluate(() => [...document.querySelectorAll('.pg')].flatMap((x, i) => (x.classList.contains('sel') ? [i + 1] : [])).join('+'));

// Turning something at the very top of the second page
await open(...['0.8 0.2 0.2', '0.2 0.2 0.8'].map((c) => `${c} rg 106 712 400 80 re f`)); await page.mouse.move(700, 400); await page.mouse.wheel(0, 500); await idle(500);
const box = await page.locator('.page').nth(1).boundingBox(), c = [box.x + box.width / 2, box.y + (40 * box.width) / 612]; await page.mouse.click(...c); await idle();
const h = await page.locator('[data-h="rot"]').boundingBox(), y = h.y + h.height / 2; await page.mouse.move(h.x + h.width / 2, y); await page.mouse.down(); await page.mouse.move(c[0] + 30, y, { steps: 4 }); await page.mouse.move(c[0] + Math.abs(y - c[1]), c[1], { steps: 4 }); await page.mouse.up(); await idle(700);
ok('the handle turns an object at the top of a page', Math.abs(await val('Rotation in degrees, clockwise')) === 90, await val('Rotation in degrees, clockwise'));

// Copied on one page, pasted on another
await open(...['one', 'two', 'three', 'four', 'five'].map((n) => words(`Page ${n}`, 700)));
await page.mouse.click(...(await spot(130, 85))); await idle(); await page.keyboard.press('Control+c'); await idle();
await page.locator('.pg').nth(2).click(); await idle(400); await paste(); await page.keyboard.press('Escape'); await idle();
ok('a copy is pasted on the page in view', (await now()) === '3' && (await listed()).join() === 'Page one,Page three', await listed());

// Keys act on the selection where it can be seen
await page.locator('.pg').nth(0).click(); await idle(400); await page.mouse.click(...(await spot(130, 85))); await idle(); await wheelTo('4'); await page.keyboard.press('ArrowDown'); await idle(500);
ok('nudging a selection that is out of view goes back to it', (await now()) === '1', await now());

// Pages stay picked while they move, and through undo
await page.locator('.pg').nth(1).click(); await page.locator('.pg').nth(2).click({ modifiers: ['Control'] });
const seen = []; for (let i = 0; i < 2; i++) { await page.locator('[data-m="Page"]').click(); await menu('Move down'); seen.push(await picked()); } await page.locator('#actions [aria-label^="Undo"]').click(); await idle(700); seen.push(await picked());
ok('moved pages stay picked', seen.join() === '3+4,4+5,3+4', seen);

// Cutting everything on a page keeps its comments, which cannot be pasted
await page.locator('.pg').nth(0).click(); await idle(400); await page.keyboard.press('n'); await page.mouse.click(...(await spot(300, 200))); await idle(700); await page.mouse.click(...(await spot(60, 300))); await idle();
await page.keyboard.press('Control+a'); await idle(); await page.keyboard.press('Control+x'); await idle(900); const gone = await listed(); await page.getByRole('tab', { name: 'Comments' }).click(); await idle(700);
ok('cutting leaves comments alone', !gone.length && (await page.locator('#panel .cm').count()) === 1, gone);
clean('across pages', errs);
};
const panel = async () => {
const { page, errs, idle, spot, val, open, listed, menu } = await start();
await page.getByRole('tab', { name: 'Objects' }).click();
const [X, Y, W, A] = ['Distance from left, in points', 'Distance from top, in points', 'Width in points', 'Rotation in degrees, clockwise'], field = (n) => page.locator(`#props input[aria-label="${n}"]`);
const set = async (n, v) => { await field(n).click({ clickCount: 3 }); await page.keyboard.type(v); };
/** Presses as long as a person does. */
const press = async (p, button = 'left') => { await page.mouse.move(...p); await page.mouse.down({ button }); await idle(90); await page.mouse.up({ button }); await idle(600); };
const middle = async (q) => { const b = await page.locator(q).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
/** Two shapes side by side, with a new value typed for the left one. */
const typed = async (n, v) => { await open('1 0 0 rg 100 600 100 60 re f 0 0 1 rg 350 600 100 60 re f'); await page.mouse.click(...(await spot(150, 162))); await idle(); await set(n, v); };

// Whatever is pressed next, a value belongs to the object it was typed for
await typed(X, '20'); await press(await spot(400, 162)); const next = await val(X); await page.locator('#panel .ob').nth(1).click(); await idle(400);
ok('a typed value stays with its object when another one is clicked', next === 350 && (await val(X)) === 20, [next, await val(X)]);
await typed(X, '20'); await press(await spot(400, 162), 'right'); await menu(/^Delete/); await page.locator('#panel .ob').first().click(); await idle(400);
ok('the menu of another object acts on that one', (await listed()).length === 1 && (await val(X)) === 20, await val(X));
await typed(X, '20'); await press(await middle('#props [aria-label="Rotate right 90°"]'));
ok('a button works right after a value was typed', (await val(X)) === 40 && (await val(A)) === 90, [await val(X), await val(A)]);
await typed(X, '20'); for (const v of ['300', '50']) { await page.keyboard.press('Tab'); await idle(300); await page.keyboard.type(v); } await page.keyboard.press('Enter'); await idle(600);
ok('Tab goes on to the next field', [await val(X), await val(Y), await val(W)].join() === '20,300,50', [await val(X), await val(Y), await val(W)]);
await typed(X, '20'); for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await idle(600);
ok('stepping a value with the arrow keys counts every step', (await val(X)) === 25 && (await val(Y)) === 132, [await val(X), await val(Y)]);

// While text is edited, what is typed goes there
await open(words('Some words', 500)); await page.mouse.dblclick(...(await spot(130, 285))); await idle(600); await page.keyboard.press('End');
await page.locator('#props [aria-label="Align center"]').click(); await idle(); await page.keyboard.type('n'); await page.locator('[data-m="View"]').click(); await menu('Zoom in'); await page.keyboard.type('e');
await set('Line spacing', '30'); await page.keyboard.press('Enter'); await idle(); await page.keyboard.type('x'); await page.getByRole('button', { name: 'Fit width' }).click(); await idle(400); await page.keyboard.type('t'); await idle();
await page.keyboard.press('Control+a'); await set('Size', '20'); await page.keyboard.press('Enter'); await idle(400); await page.keyboard.press('End'); await page.keyboard.type('!'); await idle(300); await page.keyboard.press('Escape'); await idle(600);
ok('typing goes on in the text after using other controls', (await listed()).join() === 'Some wordsnext!', await listed());

// The list of objects is long enough for the panel again after that was away
await open(Array.from({ length: 60 }, (_, i) => `${40 + (i % 6) * 90} ${700 - Math.floor(i / 6) * 60} 60 30 re f`).join('\n')); const side = () => page.locator('#actions').getByRole('button', { name: 'Properties panel' }).click(), rows = await page.locator('#panel .ob').count();
await side(); await page.mouse.click(...(await spot(300, 760))); await idle(400); await page.keyboard.press('Escape'); await idle(300); await side(); await idle(500);
ok('the list of objects fills its panel after that was hidden', rows > 15 && (await page.locator('#panel .ob').count()) >= rows, [rows, await page.locator('#panel .ob').count()].join());
clean('side panel', errs);
};
const late = async () => {
// The third file opened takes two seconds longer, as a large one would
const { page, errs, idle, spot, open, listed } = await start(() => {
  const W = window.Worker; let n = 0, slow = -1;
  window.Worker = class extends W {
    constructor(...a) { super(...a); this.addEventListener('message', (e) => { if (e.late || e.data.id !== slow) return; e.stopImmediatePropagation(); setTimeout(() => this.dispatchEvent(Object.assign(new MessageEvent('message', { data: e.data }), { late: true })), 2000); }); }
    postMessage(m, t) { if (m.m === 'open' && ++n === 3) slow = m.id; super.postMessage(m, t); }
  };
});
await page.getByRole('tab', { name: 'Objects' }).click(); await open(words('First file', 500));
const fc = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'Open', exact: true }).click(); await (await fc).setFiles({ name: 'late.pdf', mimeType: 'application/pdf', buffer: pdf(words('Second file', 500)) });
await page.mouse.dblclick(...(await spot(130, 285))); await page.waitForSelector('#ta'); await page.keyboard.press('End'); await page.keyboard.type('!');
await page.locator('.tab', { hasText: 'late.pdf' }).waitFor(); await idle(500); await page.mouse.click(...(await spot(300, 600))); await idle(700); const second = await listed();
await page.locator('.tab', { hasText: 't.pdf' }).locator('button').first().click(); await idle(700);
ok('working on one file while another opens keeps them apart', [...(await listed()), ...second].join() === 'First file!,Second file', [await listed(), second]);
clean('opening late', errs);
};
const toolbar = async () => {
const { ctx, page, errs, snap, idle, spot, heading, objects, open, listed, menu } = await start(undefined, true); // the clipboard is shared within a browser
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
const bar = (n) => page.locator('#actions').getByRole('button', { name: n }), zoom = async () => parseInt(await bar('Zoom level').innerText(), 10);
const all = ['New', 'Open', 'Save', 'Print', 'Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Delete', 'Zoom out', 'Zoom in', 'Fit width', 'Fit page', 'Find'];
ok('the toolbar has the usual buttons', (await Promise.all(all.map((n) => bar(n).first().count()))).every((n) => n === 1));
ok('buttons without a purpose are off', (await bar('Cut').isDisabled()) && (await bar('Undo').isDisabled()) && !(await bar('Save').isDisabled()));
const z = await zoom(); await bar('Zoom in').click(); await idle(); ok('zooms in', (await zoom()) > z, await zoom());
await bar('Zoom out').click(); await idle(); ok('zooms out', Math.abs((await zoom()) - z) <= 1, await zoom());
await bar('Zoom level').click(); await menu('150%'); ok('a zoom level can be picked', (await zoom()) === 150, await zoom());
await bar('Fit page').click(); await idle(500);
// Copy, cut, paste and delete, for objects and for words
const n = await objects(), first = page.locator('#panel .ob', { hasText: 'A small kitchen' });
await first.click(); await idle(); await bar('Copy').click(); await idle(400); await bar('Paste').click(); await idle(800);
ok('copies and pastes an object', (await objects()) === n + 1, await objects());
await bar('Cut').click(); await idle(700); ok('cuts it', (await objects()) === n, await objects());
await bar('Paste').click(); await idle(800); await bar('Delete').click(); await idle(700); ok('deletes it', (await objects()) === n, await objects());
await open(words('Cut these words', 500)); await page.mouse.dblclick(...(await spot(130, 285))); await idle(700);
await page.keyboard.press('Control+a'); await bar('Cut').click(); await idle(500); await page.keyboard.type('Now '); await bar('Paste').click(); await idle(600); await page.keyboard.type('!'); await idle(300); await page.keyboard.press('Escape'); await idle(700);
ok('works on words while editing text', (await listed()).join() === 'Now Cut these words!', await listed());
// The eye beside each object
await page.locator('.tab button').first().click(); await idle(800);
const eye = (t) => page.locator('#panel .ey').nth(t), ink = () => page.evaluate(() => { const c = document.querySelector('.page canvas.base'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 740) k++; return k; });
const at = (await listed()).findIndex((x) => x.includes('Image')), ink0 = await ink(), y = await spot(400, 200);
await first.click(); await idle(); await eye(at).click(); await idle(900); await snap('17-hidden');
ok('the eye hides an object', (await ink()) < ink0 * 0.7 && (await objects()) === n && (await eye(at).getAttribute('aria-pressed')) === 'false', `${ink0} -> ${await ink()}`);
ok('what is selected stays selected', (await heading()) === 'Text', await heading());
await page.mouse.click(...y); await idle(); ok('a hidden object can’t be clicked', (await heading()) !== 'Image', await heading());
await eye(at).focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await idle(900);
ok('the eye shows it again, by keyboard', Math.abs((await ink()) - ink0) < 20 && (await eye(at).evaluate((e) => e === document.activeElement)), `${ink0} -> ${await ink()}`);
await page.locator('#panel .ob').nth(at).click(); await idle(); await page.keyboard.press('Control+3'); await idle(900);
ok('the shortcut hides what is selected', (await ink()) < ink0 * 0.7 && (await page.locator('#panel .ob.on').count()) === 0, await ink());
await page.locator('#panel').getByRole('button', { name: 'Show all' }).click(); await idle(900); ok('show all brings everything back', Math.abs((await ink()) - ink0) < 20, await ink());
// Showing everything first stores the text that is being edited
await open(words('Hide me', 500) + ' 0 0 1 rg 100 300 80 40 re f 300 300 80 40 re f 100 200 80 40 re f'); await eye(0).click(); await idle(700);
await page.mouse.dblclick(...(await spot(130, 285))); await idle(700); await page.keyboard.press('End'); await page.keyboard.type(' not'); await page.locator('#panel').getByRole('button', { name: 'Show all' }).click(); await idle(1000);
ok('showing everything keeps what was being typed', (await listed()).includes('Hide me not') && (await page.locator('#panel .ey[aria-pressed=false]').count()) === 0, await listed());
await page.locator('#panel .ob').nth(1).focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await page.evaluate(() => document.querySelector('#panel').dispatchEvent(new Event('scroll'))); await idle();
ok('scrolling the list keeps the keyboard on its row', await page.locator('#panel .ob').nth(1).evaluate((e) => e === document.activeElement));
await page.locator('[data-m="View"]').click(); await menu('Toolbar'); ok('the toolbar can be hidden', !(await page.locator('#actions').isVisible())); await page.locator('[data-m="View"]').click(); await menu('Toolbar');
await page.setViewportSize({ width: 760, height: 700 }); await idle(400); await snap('18-narrow'); ok('the page doesn’t scroll sideways in a small window', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
// A browser that keeps its clipboard to itself, as Safari can
await page.setViewportSize({ width: 1360, height: 860 }); await open(words('One line', 500)); await page.evaluate(async () => { await navigator.clipboard.writeText('old'); navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
await page.locator('#panel .ob').first().click(); await idle(); await bar('Copy').click(); await idle(400); await bar('Paste').click(); await idle(800);
ok('pastes what was copied last when the clipboard is closed', (await listed()).join() === 'One line,One line', await listed());
clean('toolbar', errs); await ctx.browser().close();
};
const reading = async () => {
const { ctx, page, errs, snap, idle, spot, open, dragBy, undo } = await start(undefined, true);
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
const copied = async () => { await page.keyboard.press('Control+c'); await idle(300); return page.evaluate(() => navigator.clipboard.readText()); }, marks = () => page.locator('.ov .tsel').count();
await open(words('One small line', 700) + ' ' + words('and another one', 600), words('Second page text', 700));
await page.keyboard.press('x'); await idle();
await dragBy(await spot(100, 85), await spot(155, 85)); ok('dragging across text selects it', (await marks()) === 1, await marks()); ok('and copies it', /^One/.test(await copied()), await copied());
await page.mouse.dblclick(...(await spot(180, 85))); await idle(400); ok('a double-click selects a word', (await copied()) === 'small', await copied());
await page.mouse.click(...(await spot(180, 185)), { clickCount: 3 }); await idle(400); ok('a triple-click selects the paragraph', (await copied()) === 'and another one', await copied());
await page.keyboard.press('Control+a'); await idle(400); ok('all pages can be copied', (await copied()) === 'One small line\nand another one\nSecond page text', await copied()); await snap('19-reading');
await page.locator('#props').getByRole('button', { name: 'Highlight selected text' }).click(); await idle(600); await page.locator('#dtabs').getByText('Comments').click(); await idle(500);
ok('selected text can be highlighted on every page', (await page.locator('#panel .cm').count()) === 2, await page.locator('#panel').innerText()); ok('and stays selected', (await marks()) >= 2, await marks());
await undo(); await idle(400); ok('in one step', (await page.locator('#panel .cm').count()) === 0);
await page.keyboard.press('Escape'); await idle(); ok('Esc lets go of the text', (await marks()) === 0);
await page.keyboard.press('v'); await page.mouse.dblclick(...(await spot(130, 85))); await idle(900); await page.mouse.dblclick(...(await spot(180, 85))); await idle(200); await page.keyboard.type('big'); await page.keyboard.press('Escape'); await idle(600);
ok('a double-click picks a word while editing', (await page.evaluate(() => document.querySelector('#panel').innerText)).includes('One big line') || (await (async () => { await page.locator('#dtabs').getByText('Objects').click(); await idle(300); return page.locator('#panel').innerText(); })()).includes('One big line'));
clean('reading', errs); await ctx.browser().close();
};
/** Two pages; the first has a name, an amount, a check box, two choices and a dropdown. Points from the top: 80, 120, 160, 200, 240. */
const formPdf = () => { const w = (o, y, x = 100, wd = 200, h = 20) => `<</Type/Annot/Subtype/Widget/F 4/P 3 0 R/Rect[${x} ${y} ${x + wd} ${y + h}]${o}/MK<</BC[0.5]>>>>`; return file([words('Form', 740), words('Page two', 700), ...Array(6).fill(words('More', 700))],
  '/AcroForm<</Fields[@0 @1 @2 @3 @6]/DA(/Helv 0 Tf 0 g)>>', '/Annots[@0 @1 @2 @4 @5 @6]',
  [w('/FT/Tx/T(name)/TU(Full name)', 702), w('/FT/Tx/T(notes)/Ff 4096/V(a\\rb)', 650, 100, 200, 40), w('/FT/Btn/T(agree)/AS/Off', 620, 100, 14, 14), '<</FT/Btn/T(size)/Ff 49152/Kids[@4 @5]>>', w('/Parent @3/AS/small', 590, 100, 14, 14).replace('/small', '/Off/AP<</N<</small @7>>>>'), w('/Parent @3/AS/Off/AP<</N<</large @7>>>>', 590, 150, 14, 14), w('/FT/Ch/T(land)/Ff 131072/Opt[[(de)(Germany)][(fr)(France)]]', 550),
    '<</Type/XObject/Subtype/Form/BBox[0 0 14 14]/Length 26>>\nstream\n0 0 1 rg 3 3 8 8 re f      \nendstream']); };
const forms = async () => {
const { page, errs, snap, idle, open, undo, menu } = await start();
await open(formPdf());
const f = (n) => page.locator('.page').first().getByLabel(n, { exact: true });
await page.waitForSelector('.ff'); ok('a form offers its fields', (await page.locator('.ff').count()) === 6, await page.locator('.ff').count());
await f('notes').click(); await page.keyboard.press('Tab'); await idle(500); ok('visiting a field changes nothing', await page.locator('#actions [aria-label^="Undo"]').isDisabled());
await f('Full name').click(); await page.keyboard.type('Ada Lovelace'); await page.keyboard.press('Tab'); await page.keyboard.press('Control+a'); await page.keyboard.type('Two lines'); await page.keyboard.press('Enter'); await page.keyboard.type('of notes'); await page.keyboard.press('Tab'); await page.keyboard.press('Space'); await idle(500);
ok('typing, Tab and Space fill in fields', (await f('Full name').inputValue()) === 'Ada Lovelace' && (await f('notes').inputValue()) === 'Two lines\nof notes' && (await f('agree').getAttribute('aria-checked')) === 'true');
await page.locator('.ff.radio').nth(1).click(); await idle(400); ok('a choice can be made', (await page.locator('.ff.radio').nth(1).getAttribute('aria-checked')) === 'true'); await page.locator('.ff.radio').nth(0).click(); await idle(400);
ok('only one at a time', (await page.locator('.ff.radio').nth(0).getAttribute('aria-checked')) === 'true' && (await page.locator('.ff.radio').nth(1).getAttribute('aria-checked')) === 'false');
await f('land').selectOption('fr'); await idle(600); await page.mouse.move(5, 5); await snap('20-form');
await undo(); await idle(400); ok('undo takes back one answer', (await f('land').inputValue()) !== 'fr' && (await f('Full name').inputValue()) === 'Ada Lovelace');
await f('Full name').click(); await page.keyboard.press('Control+a'); await page.keyboard.type('Grace'); const dl = page.waitForEvent('download'); await page.keyboard.press('Control+s'); const out = path.resolve('test/out/form.pdf'); fs.mkdirSync('test/out', { recursive: true }); await (await dl).saveAs(out);
await open(fs.readFileSync(out)); await page.waitForSelector('.ff'); await idle(300); ok('saving includes what was being typed', (await f('Full name').inputValue()) === 'Grace', await f('Full name').inputValue());
await f('notes').click(); await page.keyboard.press('Control+a'); await page.keyboard.type('scrolled'); await page.evaluate(() => { document.querySelector('#scroll').scrollTop = 1e6; }); await idle(500); await page.evaluate(() => { document.querySelector('#scroll').scrollTop = 0; }); await page.waitForSelector('.ff'); await idle(500); ok('scrolling away keeps what was typed', (await f('notes').inputValue()) === 'scrolled', await f('notes').inputValue());
await page.keyboard.press('t'); await idle(); ok('fields make way for other tools', !(await f('Full name').isVisible())); await page.keyboard.press('v');
await page.locator('[data-m=Tools]').click(); await menu('Make form permanent'); await page.getByRole('button', { name: 'Make permanent' }).last().click(); await idle(700); ok('the form can become part of the page', (await page.locator('.ff').count()) === 0 && /Group/.test(await page.locator('#panel').innerText()), await page.locator('#panel').innerText());
clean('forms', errs); await page.context().close();
};
const signing = async () => {
const { page, errs, snap, idle, spot, open, dragBy, undo } = await start();
const count = () => page.evaluate(() => document.querySelectorAll('#panel [role=treeitem], #panel .li, #panel .obj').length), sel = () => page.locator('.ov .hd').count(), props = () => page.locator('#props').innerText();
const dlg = page.locator('dialog'), use = () => dlg.getByRole('button', { name: 'Use signature' }).click();
await open(file([words('Sign here', 740)], '/AcroForm<</Fields[@0]>>', '/Annots[@0]', ['<</Type/Annot/Subtype/Widget/F 4/P 3 0 R/FT/Sig/T(sig)/Rect[100 300 300 350]>>']));
await page.keyboard.press('g'); await page.mouse.click(...(await spot(200, 200))); await page.waitForSelector('.pad');
const b = await page.locator('.pad').boundingBox(), at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
await page.mouse.move(...at(0.2, 0.7)); await page.mouse.down(); for (const [x, y] of [[0.3, 0.2], [0.35, 0.8], [0.45, 0.3], [0.5, 0.7], [0.7, 0.5]]) await page.mouse.move(...at(x, y), { steps: 4 }); await page.mouse.up();
await dragBy(at(0.2, 0.85), at(0.8, 0.85)); await snap('21-sign'); await use(); await idle(400); ok('a drawn signature is kept', (await page.locator('.sig').count()) === 1);
await page.mouse.click(...(await spot(200, 200))); await idle(700); ok('and placed as one object', (await sel()) > 0, await props());
await page.keyboard.press('g'); await page.getByRole('button', { name: 'New signature' }).click(); await dlg.getByRole('tab', { name: 'Type' }).click(); await dlg.getByLabel('Your name').fill('Ada Lovelace'); await dlg.getByRole('radio').nth(1).click(); await idle(300); await snap('22-sign-type'); await use(); await idle(300);
await page.mouse.click(...(await spot(400, 200))); await idle(900); ok('a typed one becomes text', (await sel()) > 0 && /Great ?Vibes/.test(await page.evaluate(() => [...document.querySelectorAll('#props select')].map((x) => x.selectedOptions[0]?.text).join())), await props());
await page.keyboard.press('g'); await page.getByRole('button', { name: 'New signature' }).click(); await dlg.getByRole('tab', { name: 'Image' }).click();
await dlg.locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#e8e4dc'; g.fillRect(0, 0, 400, 200); g.lineWidth = 6; g.beginPath(); g.moveTo(100, 150); g.lineTo(200, 60); g.lineTo(300, 140); g.stroke(); return c.toDataURL().split(',')[1]; }), 'base64') });
await dlg.locator('.shot img').waitFor(); const im = await page.evaluate(async () => { const i = document.querySelector('dialog .shot img'); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [c.width, c.height, g.getImageData(2, 2, 1, 1).data[3]]; });
ok('a photographed one loses its paper', im[0] < 220 && im[1] < 110 && im[2] === 0, im); await use(); await idle(300); await page.mouse.click(...(await spot(200, 600))); await idle(800); ok('and is placed as an image', (await sel()) > 0, await props());
await page.locator('.ff').first().click(); await idle(900); ok('a signature box in a form is signed with a click', (await sel()) > 0); await page.mouse.move(5, 5); await snap('23-signed');
await page.reload(); await page.waitForSelector('#actions'); await open(words('Again', 740)); await page.keyboard.press('g'); await idle(400); ok('signatures are there next time', (await page.locator('.sig').count()) === 3, await page.locator('.sig').count());
const other = await page.context().newPage(); await other.goto(page.url()); await other.evaluate(() => localStorage.setItem('signatures', JSON.stringify([{ k: 'type', t: 'Other', f: 'caveat', c: [0, 0, 0] }, ...JSON.parse(localStorage.signatures)]))); await idle(300); ok('a signature saved in another window shows up', (await page.locator('.sig').count()) === 4); await other.close();
await page.getByRole('button', { name: 'New signature' }).click(); await dlg.getByRole('tab', { name: 'Image' }).click();
const pic = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 800; const g = c.getContext('2d'); g.strokeStyle = 'rgb(30,60,200)'; g.lineWidth = 20; g.strokeRect(200, 200, 1000, 300); return c.toDataURL().split(',')[1]; });
await dlg.locator('input[type=file]').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(pic, 'base64') }); await use(); await page.locator('.sig').nth(4).waitFor({ timeout: 3000 }).catch(() => {});
ok('a transparent picture keeps its ink, even when confirmed at once', await page.evaluate(async () => { const i = document.querySelector('.sig img'); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(4, 4, 1, 1).data[3] > 200; }));
await page.getByRole('button', { name: 'Forget this signature' }).first().click(); await idle(200); ok('and can be forgotten', (await page.locator('.sig').count()) === 4);
clean('signing', errs); await page.context().close();
};
const redacting = async () => {
const { page, errs, snap, idle, spot, open, dragBy, undo, menu } = await start();
const said = async (q) => { await page.getByText(q).first().waitFor({ timeout: 4000 }).catch(() => {}); return (await page.locator('#props').innerText()).includes(q); };
await open(words('Pay SECRET now', 740) + ' ' + words('Second line', 600) + ' 0 0 1 rg 100 200 300 200 re f');
await page.keyboard.press('m'); await idle(300);
await dragBy(await spot(100, 460), await spot(250, 530)); ok('an area can be marked', await said('Remove 1 marked area'), await page.locator('#props').innerText());
await dragBy(await spot(140, 45), await spot(225, 45)); ok('and text by dragging across it', await said('Remove 2 marked areas')); await snap('24-marked');
await undo(); ok('marks can be undone', await said('Remove 1 marked area')); await page.keyboard.press('Control+y'); await said('Remove 2 marked areas');
await page.keyboard.press('Control+s'); await page.getByText('Redaction isn’t finished').waitFor(); await page.getByRole('button', { name: 'Cancel' }).click();
await page.locator('[data-m=Tools]').click(); await menu('Apply redactions'); await page.locator('dialog').getByRole('button', { name: 'Remove', exact: true }).click(); await said('Nothing marked yet');
await page.keyboard.press('v'); await idle(400); await page.mouse.move(5, 5); await snap('25-redacted'); const objs = await page.locator('#panel').innerText(); ok('applying takes the words out', !/SECRET/.test(objs) && /Second line/.test(objs), objs);
const dl = page.waitForEvent('download'); await page.keyboard.press('Control+s'); const f = path.resolve('test/out/redacted.pdf'); await (await dl).saveAs(f);
await open(fs.readFileSync(f)); await idle(500); const o2 = await page.locator('#panel').innerText(); ok('and saving keeps them out', !/SECRET/.test(o2) && /Second line/.test(o2), o2);
await page.keyboard.press('x'); await idle(300); await page.mouse.dblclick(...(await spot(120, 185))); await idle(300); await page.keyboard.press('m'); await said('Remove 1 marked area'); await page.keyboard.press('m'); await idle(500); ok('selected text is marked once', await said('Remove 1 marked area'), await page.locator('#props').innerText());
await page.locator('[data-m=Page]').click(); await menu('as new PDF'); ok('extracting pages warns about marks too', await page.getByText('Redaction isn’t finished').waitFor({ timeout: 3000 }).then(() => true, () => false)); await page.getByRole('button', { name: 'Cancel' }).click();
clean('redacting', errs); await page.context().close();
};
/** One page, encrypted with the password “open me”. */
const LOCKED = 'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDllM2JiMjZhYjQ+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YgPDwKL1R5cGUgL0ZvbnQKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+Cj4+Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgMzAwIDMwMCBdCi9QYXJlbnQgMiAwIFIKL0NvbnRlbnRzIDUgMCBSCj4+CmVuZG9iago1IDAgb2JqCjw8Ci9MZW5ndGggNDIKPj4Kc3RyZWFtCiUBRiQYDSvmOie50HjqklGyjPd0aCYWUyz8ykhWGD90RH0mw2smkKBlewplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmoKPDwKL1YgMgovUiAzCi9MZW5ndGggMTI4Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPDNkMzZlNGVhYTg3NWRjNTAzZWEwMWY5YzE4OTFkZWEwOGFjNWY1ZWZmYmNkMzBjOThiYjQ1ZGJjOWExODQ3YjU+Ci9VIDwzYzVmYTAyNTAwZjFjZDZlZjNjZjE2OTEyYTQyZjk5MzI4YmY0ZTVlNGU3NThhNDE2NDAwNGU1NmZmZmEwMTA4Pgo+PgplbmRvYmoKeHJlZgowIDcKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDAwNTkgMDAwMDAgbiAKMDAwMDAwMDExOCAwMDAwMCBuIAowMDAwMDAwMTY3IDAwMDAwIG4gCjAwMDAwMDAzNDcgMDAwMDAgbiAKMDAwMDAwMDQzOSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDcKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDY2MzkzOTY2MzUzNzM4Mzc2NjYzMzA2NDM4MzYzOTM4MzYzNTM1NjM2NTMzNjIzOTM4Mzc2NDM5MzczODM4Mzc+IDw2NjM5Mzk2NjM1MzczODM3NjY2MzMwNjQzODM2MzkzODM2MzUzNTYzNjUzMzYyMzkzODM3NjQzOTM3MzgzODM3PiBdCi9FbmNyeXB0IDYgMCBSCj4+CnN0YXJ0eHJlZgo2NTQKJSVFT0YK';
const keeping = async () => {
const { page, ctx, base, errs, idle, spot, open, listed, menu, snap } = await start();
const kept = (p) => p.locator('#welcome .kept'), label = (p, n) => p.getByRole('button', { name: n });
await open(words('First words', 700)); await idle(2500);
await page.mouse.dblclick(...(await spot(130, 85))); await idle(600); await page.keyboard.press('End'); await page.keyboard.type(' typed'); await idle(3500);
// Another window doesn't offer what is still open here.
const p2 = await ctx.newPage(); await p2.goto(base); await p2.waitForTimeout(700);
ok('work open in another window is left alone', !(await kept(p2).innerText()).includes('Recover'), await kept(p2).innerText());
await page.close();
await p2.reload(); await p2.getByText('Recover unsaved work').waitFor({ timeout: 5000 }).catch(() => {});
ok('unsaved work is offered after a crash', (await kept(p2).innerText()).includes('t.pdf'), await kept(p2).innerText());
if (shots) await p2.screenshot({ path: path.join(shots, '26-recover.png') });
await kept(p2).locator('.kf button').first().click(); await p2.waitForSelector('.page canvas.base'); await p2.waitForTimeout(700);
await p2.getByRole('tab', { name: 'Objects' }).click(); await p2.waitForTimeout(400);
ok('with the text that was being typed', (await p2.locator('#panel .ob').allInnerTexts()).join().includes('First words typed'), await p2.locator('#panel .ob').allInnerTexts());
ok('and it still counts as unsaved', (await p2.title()).length > 0 && (await p2.locator('.tab').innerText()).includes('•'), await p2.locator('.tab').innerText());
const dl = p2.waitForEvent('download', { timeout: 8000 }).catch(() => null); await p2.evaluate(() => { delete window.showSaveFilePicker; }); await p2.keyboard.press('Control+s'); await dl; await p2.waitForTimeout(800);
await p2.locator('.tab button').last().click(); await p2.waitForTimeout(800);
const after = await kept(p2).innerText();
ok('saving clears it and lists the file as recent', !after.includes('Recover') && after.includes('Recent files') && after.includes('t.pdf'), after);
await kept(p2).locator('.kf button').first().click(); const again = await p2.waitForSelector('.page canvas.base', { timeout: 5000 }).then(() => true, () => false); await p2.waitForTimeout(500);
ok('a recent file opens again as it was saved', again && (await p2.locator('#panel .ob').allInnerTexts()).join().includes('First words typed'));
await p2.locator('.tab button').last().click(); await p2.waitForTimeout(500);
await p2.locator('[data-m="File"]').click(); await p2.getByRole('menuitem', { name: 'Remember files' }).click(); await p2.waitForTimeout(700);
const counts = await p2.evaluate(() => new Promise((ok) => { const r = indexedDB.open('pdfed'); r.onsuccess = () => { const s = ['drafts', 'recent', 'files'], x = r.result.transaction(s), q = s.map((n) => x.objectStore(n).count()); x.oncomplete = () => { r.result.close(); ok(q.map((y) => y.result).join()); }; }; }));
ok('turning it off forgets everything', counts === '0,0,0' && (await kept(p2).innerText()) === '', counts);

// A locked file keeps its password, also in the copy.
await p2.evaluate(() => { delete window.showOpenFilePicker; });
await p2.locator('[data-m="File"]').click(); await p2.getByRole('menuitem', { name: 'Remember files' }).click(); await p2.waitForTimeout(400);
const fc = p2.waitForEvent('filechooser'); await p2.getByRole('button', { name: 'Open', exact: true }).click(); await (await fc).setFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: Buffer.from(LOCKED, 'base64') });
const pass = async (p, s) => { await p.locator('dialog input[type=password]').fill(s); await p.locator('dialog button[value=ok]').click(); await p.waitForTimeout(900); };
await pass(p2, 'open me'); await p2.waitForSelector('.page canvas.base'); await p2.locator('[data-m="Page"]').click(); await p2.getByRole('menuitem', { name: 'Duplicate page' }).click(); await p2.waitForTimeout(3500);
const p3 = await ctx.newPage(); await p2.close(); await p3.goto(base); await kept(p3).getByText('Recover unsaved work').waitFor({ timeout: 5000 }).catch(() => {});
const plainText = await p3.evaluate(() => new Promise((ok) => { const r = indexedDB.open('pdfed'); r.onsuccess = () => { const x = r.result.transaction(['drafts', 'files']), d = x.objectStore('drafts').getAllKeys(); let f; d.onsuccess = () => { f = x.objectStore('files').get(d.result[0]); }; x.oncomplete = () => { r.result.close(); ok(new TextDecoder().decode(f.result.slice(0, 5))); }; }; }));
ok('the copy of a locked file is not readable', plainText.length > 0 && !plainText.startsWith('%PDF'), plainText);
const first = () => kept(p3).locator('.kf button').first(); await first().dblclick(); await p3.waitForTimeout(500);
await pass(p3, 'wrong'); ok('it takes the right password', (await p3.locator('dialog').innerText()).includes('didn’t work')); await pass(p3, 'open me'); await p3.waitForTimeout(600);
ok('and opens once, with the changes', (await p3.locator('.tab').count()) === 1 && (await p3.locator('.pg').count()) === 2, [await p3.locator('.tab').count(), await p3.locator('.pg').count()]);
clean('keeping', errs);
};
const replacing = async () => {
const { page, errs, idle, open, listed, undo, snap } = await start();
const field = (n) => page.locator('.bar').getByLabel(n, { exact: true }), count = () => page.locator('.bar span').innerText(), press = async (n) => { await page.locator('.bar').getByRole('button', { name: n, exact: true }).click(); await idle(900); };
const texts = async () => { const out = []; for (let i = 0; i < (await page.locator('.pg').count()); i++) { await page.locator('.pg').nth(i).click(); await idle(450); out.push((await listed()).join('+')); } return out.join(' / '); };
await open(words('One red fox', 700) + ' ' + words('Red wine', 500), words('No match', 600), words('A red Red', 600));
await page.locator('#stage').click({ position: { x: 20, y: 300 } }); await page.keyboard.press('Control+h'); await field('Find text').fill('red'); await idle(900);
ok('find shows how many there are', (await count()) === '1 of 4', await count()); await snap('27-replace');
await field('Replace with').fill('reddish');
await press('Replace'); await press('Next match'); await press('Replace');
ok('replacing goes on behind what was put in', (await count()) === '4 of 4', await count());
await press('Match capitals'); await press('Whole words only'); ok('the options narrow it down', (await count()).endsWith('of 0') || (await count()) === 'No matches' || (await count()).startsWith('1 of'), await count());
await press('Match capitals'); await press('Whole words only');
await field('Find text').fill('red'); await field('Replace with').fill('blue'); await press('Replace all'); await idle(900);
const now = await texts(); ok('replace all changes every page', !/red/i.test(now) && now.split('blue').length === 5, now);
await undo(); await idle(500); const back = await texts(); ok('and is undone in one step', back.split(/red/i).length >= 5, back);
await field('Find text').fill('wine'); await idle(700); await press('Mark all matches for redaction');
ok('matches can be marked for redaction', await page.getByText('Remove 1 marked area').first().waitFor({ timeout: 3000 }).then(() => true, () => false));
await open(words('cat cat cat', 700)); await page.keyboard.press('Control+h'); await field('Find text').fill('cat'); await field('Replace with').fill('big cat'); await idle(700); await press('Whole words only');
const again = page.locator('.bar').getByRole('button', { name: 'Replace', exact: true }); for (let i = 0; i < 3; i++) await again.click({ delay: 60 }); await idle(1200);
ok('quick clicks replace one match after the other', (await listed()).join() === 'big cat big cat big cat', await listed());
await page.setViewportSize({ width: 390, height: 800 }); await idle(300); const bar = await page.locator('.bar').boundingBox(), kids = await page.locator('.bar button, .bar input').evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).every((r) => r.left >= 0 && r.right <= innerWidth));
ok('the find bar fits on a phone', bar.x >= 0 && kids, bar);
clean('replacing', errs);
};
const placing = async () => {
const { page, errs, idle, open, spot, dragBy, listed, heading, val, snap } = await start();
const x = () => val('Distance from left, in points'), y = () => val('Distance from top, in points'), hit = (n) => page.locator('#props').getByRole('button', { name: n, exact: true }).click().then(() => idle(500));
await open('0 g 100 600 40 40 re f 0 0 1 rg 200 500 60 60 re f 1 0 0 rg 400 300 50 50 re f');
await page.mouse.click(...(await spot(300, 700))); await page.keyboard.press('Control+a'); await idle(400); await snap('28-align');
await hit('Align left edges'); await hit('Space evenly down');
await page.mouse.click(...(await spot(300, 700))); const cs = []; for (const n of [2, 1, 0]) { await page.locator('#panel .ob').nth(n).click(); await idle(300); cs.push([await x(), await y()]); }
ok('objects line up and are spaced evenly', cs.every((c) => c[0] === 100) && cs[0][1] === 152 && cs[2][1] === 442 && Math.abs(cs[1][1] - 287) < 1, cs);
await page.mouse.click(...(await spot(300, 700))); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+g'); await idle(600);
ok('objects can be grouped', (await listed()).length === 1 && (await heading()) === 'Group', await listed());
await page.keyboard.press('Control+Shift+g'); await idle(600); ok('and split again', (await listed()).length === 3, await listed());
// A guide out of the ruler, and an object that snaps to it
const r = await page.locator('.ruler.rv').boundingBox(), to = await spot(300, 400);
await dragBy([r.x + 8, r.y + 300], to); ok('a guide comes out of the ruler', (await page.locator('.gl.hit').count()) === 1); await snap('29-guide');
await page.mouse.click(...(await spot(500, 700))); const k = (await page.locator('.page').first().boundingBox()).width / 612;
const [sx, sy] = await spot(120, 170), dx = (300 - 100) * k - 3; await dragBy([sx, sy], [sx + dx, sy]);
ok('objects snap to it', Math.abs((await x()) - 300) < 0.6, await x());
await dragBy(await spot(300, 700), [r.x + 5, r.y + 400]); ok('and it goes away when it is dragged back', (await page.locator('.gl.hit').count()) === 0);
await page.locator('[data-m="View"]').click(); await page.getByRole('menuitem', { name: 'Rulers' }).click(); await idle(300); ok('the rulers can be hidden', !(await page.locator('.ruler.rv').isVisible()));
clean('placing', errs);
};
const stamping = async () => {
const { page, errs, idle, open, listed, snap, menu } = await start();
const go = async (n) => { await page.locator('[data-m="Page"]').click(); await menu(n); }, box = page.locator('dialog'), press = async (n) => { await box.getByRole('button', { name: n, exact: true }).click(); await idle(700); };
const all = async () => { const out = []; await page.getByRole('tab', { name: 'Objects' }).click(); for (let i = 0; i < (await page.locator('.pg').count()); i++) { await page.locator('.pg').nth(i).click(); await idle(450); out.push((await listed()).join('+')); } return out.join(' / '); };
await open(words('One', 400), words('Two', 400), words('Three', 400));
await go('Header and footer…'); await box.getByLabel('Top left').fill('Report '); await press('Page number'); await box.getByLabel('Bottom right').fill('End'); await snap('30-header');
await box.getByLabel('Pages', { exact: true }).selectOption('list'); await box.getByLabel('Page numbers').fill('2-9'); await press('Add'); ok('pages that aren’t there are refused', await box.isVisible());
await box.getByLabel('Page numbers').fill('2 - 3'); await press('Add');
const a = await all(); ok('a header and footer go on the pages chosen', a === 'One / End+Report 2+Two / End+Report 3+Three', a);
await go('Watermark…'); await snap('31-watermark'); await press('Add watermark'); await idle(500); await snap('32-watermarked');
const b = await all(); ok('a watermark goes on every page', b.split('CONFIDENTIAL').length === 4, b);
await go('Remove watermarks'); await go('Remove headers and footers'); const c = await all(); ok('both come off again', c === 'One / Two / Three', c);
await go('Bates numbers…'); await box.getByLabel('Prefix').fill('X-'); await snap('33-bates'); await press('Add numbers'); const d = await all();
ok('Bates numbers count up', d.includes('X-000001') && d.includes('X-000003'), d);
await go('Bates numbers…'); ok('and the next file goes on from there', (await box.getByLabel('First number').inputValue()) === '4' && (await box.getByLabel('Prefix').inputValue()) === 'X-'); await box.getByLabel('Prefix').fill(''); ok('the preview follows what is typed', (await box.locator('.hint').textContent()).endsWith('gets 000004')); await press('Cancel');
clean('stamping', errs);
};
const filing = async () => {
const { page, errs, idle, open, snap, menu } = await start();
const go = async (m, n) => { await page.locator(`[data-m="${m}"]`).click(); await menu(n); }, box = page.locator('dialog'), press = async (n) => { await box.getByRole('button', { name: n, exact: true }).click(); await idle(300); };
const got = async (f) => { const w = page.waitForEvent('download'); await f(); const d = await w; return { name: d.suggestedFilename(), bytes: await (await import('node:fs/promises')).readFile(await d.path()) }; };
const count = () => page.locator('.pg').count(), order = () => page.locator('.pg').evaluateAll((x) => x.map((e) => +e.dataset.id));
const { unzipSync } = await import('fflate');
await open(words('One', 400), words('Two', 400), words('Three', 400), words('Four', 400), words('Five', 400));
await go('Page', 'Split into several files…'); await box.getByLabel('Pages in each').fill('2'); await snap('34-split');
const z = await got(() => press('Split')), names = Object.keys(unzipSync(z.bytes)); ok('a file is split', z.name === 't-split.zip' && names.join() === 't-1-pages-1-2.pdf,t-2-pages-3-4.pdf,t-3-page-5.pdf', names.join());
await go('Page', 'Split into several files…'); await box.locator('[name=how]').selectOption('list'); await box.getByLabel('Files').fill('1-3; 9'); await press('Split'); ok('parts that make no sense are refused', await box.isVisible());
await box.getByLabel('Files').fill('1-3; 5, 1'); const y = Object.keys(unzipSync((await got(() => press('Split'))).bytes)); ok('and at pages of choice', y.length === 2 && y[0] === 't-1-pages-1-3.pdf', y.join());
await go('Page', 'Extract pages…'); await box.getByLabel('Pages', { exact: true }).selectOption('list'); await box.getByLabel('Page numbers').fill('2, 4'); await box.getByLabel('Delete them from this file').check(); const x = await got(() => press('Extract')); await idle(500);
ok('pages are extracted and taken out', x.name === 't-pages-2,4.pdf' && (await count()) === 3, `${x.name} ${await count()}`);
const was = await order(); await go('Page', 'Move pages…'); await box.getByLabel('Pages', { exact: true }).selectOption('list'); await box.getByLabel('Page numbers').fill('1'); await box.locator('[name=to]').selectOption({ label: 'The end' }); await press('Move'); await idle(400);
ok('pages move', (await order()).join() === [was[1], was[2], was[0]].join());
await go('Page', 'Organize pages'); await idle(500); await snap('35-organize'); const [p, q] = [await page.locator('.pg').nth(0).boundingBox(), await page.locator('.pg').nth(2).boundingBox()];
ok('all pages can be seen side by side', p.y === q.y && q.x > p.x);
await page.locator('.pg').nth(2).dragTo(page.locator('.pg').nth(0), { targetPosition: { x: 5, y: 40 } }); await idle(500); ok('and dragged into another order', (await order()).join() === was.join(), (await order()).join());
await page.locator('.pg').nth(1).click(); await page.locator('.otool').getByRole('button', { name: 'Rotate right' }).click(); await idle(300); await page.keyboard.press('Delete'); await idle(500); ok('keys work on the pages there', (await count()) === 2); await page.keyboard.press('Control+z'); await idle(500); ok('and can be undone', (await count()) === 3);
await page.getByRole('button', { name: 'Done' }).click(); ok('and it closes again', !(await page.locator('.otool').isVisible()));
const png = async (w, h, noise) => Buffer.from(await page.evaluate(async ([w, h, noise]) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d'), d = g.createImageData(w, h); for (let i = 0; i < d.data.length; i += 4) { const x = (i / 4) % w, y = Math.floor(i / 4 / w); d.data.set([x * 255 / w, y * 255 / h, 128 + (noise ? Math.random() * 40 : 0), 255], i); } g.putImageData(d, 0, 0); return c.toDataURL('image/png').split(',')[1]; }, [w, h, noise]), 'base64');
const files = [{ name: 'scan10.png', mimeType: 'image/png', buffer: await png(300, 100) }, { name: 'scan2.png', mimeType: 'image/png', buffer: await png(1600, 1200, true) }];
await page.locator('[data-m="File"]').click(); const ch = page.waitForEvent('filechooser'); await menu('New from images…'); await (await ch).setFiles(files); await box.waitFor(); await snap('36-images'); await press('Create'); await page.getByRole('tab', { name: /Images\.pdf/ }).waitFor(); await idle(600);
const r = await page.locator('.pg canvas').evaluateAll((x) => x.map((c) => c.width / c.height)); ok('images become a PDF, in the order of their names', r.length === 2 && Math.abs(r[0] - 4 / 3) < 0.05 && r[1] > 2.5, r.join());
await go('File', 'Save a smaller copy…'); await press('Continue'); await page.getByRole('button', { name: 'Save copy' }).waitFor(); await snap('37-smaller'); const said = await box.locator('h2').textContent(), s = await got(() => press('Save copy'));
ok('a copy is made smaller', s.name === 'Images-small.pdf' && s.bytes.length < 600000 && s.bytes.includes('DCTDecode'), `${said} ${s.bytes.length}`);
clean('filing', errs);
};
const noting = async () => {
const { page, errs, idle, open, spot, dragBy, snap } = await start();
const comments = async () => { await page.getByRole('tab', { name: 'Comments' }).click(); await idle(400); return page.locator('.cm').evaluateAll((x) => x.map((e) => `${e.querySelector('b').textContent}:${e.querySelector('p')?.textContent ?? ''}`)); };
const ta = page.locator('textarea.boxed'), at = async (x, y) => page.mouse.click(...(await spot(x, y)));
await open(words('Page', 700));
await page.keyboard.press('b'); await at(100, 600); await page.keyboard.type('First line'); await page.keyboard.press('Enter'); await page.keyboard.type('Second'); await snap('38-typing');
await at(400, 200); await idle(600); ok('a text box is typed on the page', (await comments()).join() === 'Text box:First line\nSecond', (await comments()).join());
await page.keyboard.press('b'); await at(100, 300); await at(400, 100); await idle(400); ok('an empty one leaves nothing', (await comments()).length === 1);
await page.keyboard.press('q'); await dragBy(await spot(300, 400), await spot(420, 480)); await page.keyboard.type('Look here'); await page.keyboard.press('Escape'); await idle(600); await snap('39-callout');
ok('a callout points at what was pressed', (await comments()).some((c) => c === 'Callout:Look here') && (await page.locator('[data-tip]').count()) === 1);
await dragBy(await spot(300, 400), await spot(250, 350)); await idle(600); const tip = await page.locator('[data-tip]').boundingBox(), want = await spot(250, 350); ok('its end can be moved', Math.hypot(tip.x + tip.width / 2 - want[0], tip.y + tip.height / 2 - want[1]) < 3);
await page.locator('#props').getByLabel('Size').fill('18'); await page.keyboard.press('Enter'); await idle(500); await page.locator('#props').getByRole('button', { name: 'Edit text' }).click(); ok('it can be changed', (await ta.inputValue()) === 'Look here' && Math.abs(parseFloat(await ta.evaluate((e) => getComputedStyle(e).fontSize)) - 18 * (await page.locator('.pg canvas').first().evaluate(() => 1)) * (await page.evaluate(() => document.querySelector('.page')?.getBoundingClientRect().width / 612 || 0))) < 0.6, await ta.evaluate((e) => getComputedStyle(e).fontSize));
await page.keyboard.press('End'); await page.keyboard.type('!'); await page.keyboard.press('Control+s'); await idle(900); ok('saving includes what is being typed', (await comments()).includes('Callout:Look here!'), (await comments()).join());
await page.context().setOffline(true); await page.keyboard.press('b'); await page.getByLabel('Font', { exact: true }).selectOption('lora'); await at(100, 150); await page.keyboard.type('Keep me'); ok('closing the tab while typing asks first', await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))); await at(400, 100); await idle(700); ok('typed text survives a font that cannot load', (await ta.count()) === 1 && (await ta.inputValue()) === 'Keep me');
for (let i = errs.length - 1; i >= 0; i--) if (/Failed to load resource/.test(errs[i])) errs.splice(i, 1); // the font that was kept away
await page.context().setOffline(false); await page.getByLabel('Font', { exact: true }).selectOption('arimo'); await idle(200); await page.keyboard.press('Escape'); await idle(600); ok('another font puts it on the page', (await comments()).includes('Text box:Keep me'), (await comments()).join());
await page.keyboard.press('v'); await page.keyboard.press('d'); await page.getByRole('button', { name: 'CONFIDENTIAL' }).click(); await page.getByLabel('Add name and date').check(); await snap('40-stamps'); await at(300, 250); await idle(700); await snap('41-stamped');
ok('a stamp goes where it is put', (await comments()).some((c) => c.startsWith('Stamp:CONFIDENTIAL')), (await comments()).join());
await page.keyboard.press('d'); await page.getByLabel('Words on the stamp').fill('TOP SECRET'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.reload(); await idle(800); ok('own stamps are remembered', (await page.evaluate(() => localStorage.getItem('stamps'))).includes('TOP SECRET'));
clean('noting', errs);
};
const exporting = async () => {
const { page, errs, snap, idle, open, spot } = await start();
ok('the welcome screen links to the source', await page.locator('.wel a.src').getAttribute('href') === 'https://github.com/ethanpil/pdfed.net' && (await page.locator('.wel p').first().textContent()).includes('nothing is ever sent to a remote server.'));
const [tab] = await Promise.all([page.context().waitForEvent('page'), (async () => { await page.context().route('https://github.com/**', (r) => r.fulfill({ body: 'GitHub' })); await page.locator('[data-m="Help"]').click(); await page.getByRole('menuitem', { name: 'Report a Bug' }).click(); })()]); await tab.waitForURL(/github/); ok('a bug can be reported from the Help menu', tab.url() === 'https://github.com/ethanpil/pdfed.net/issues', tab.url()); await tab.close();
const lit = () => page.locator('.menu button').evaluateAll((l) => l.filter((b) => getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)').map((b) => b.textContent).join());
await page.locator('[data-m="Help"]').click(); const lits = [await lit()]; for (const n of ['Keyboard shortcuts', 'Report a Bug']) { await page.getByRole('menuitem', { name: n }).hover(); lits.push(await lit()); } await snap('menu'); for (const k of ['ArrowDown', 'ArrowUp', 'ArrowUp']) { await page.keyboard.press(k); lits.push(await lit()); } await page.getByRole('menuitem', { name: 'About PDFed' }).hover(); lits.push(await lit());
ok('one menu item is lit at a time, by pointer or keyboard', lits.join('|') === '|Keyboard shortcuts|Report a Bug|About PDFed|Report a Bug|Keyboard shortcuts|About PDFed', lits.join('|')); await page.keyboard.press('Escape');
await page.mouse.move(700, 600); await page.locator('[data-m="Help"]').click(); await page.keyboard.press('Tab'); ok('Tab shows where it is in a menu', (await lit()) === 'Keyboard shortcuts', await lit()); await page.keyboard.press('Escape');
await page.locator('[data-m="Help"]').click(); await page.getByRole('menuitem', { name: 'About PDFed' }).click(); ok('the about window links to the source and the license', (await page.locator('dialog a').evaluateAll((l) => l.map((a) => a.href).join())) === 'https://github.com/ethanpil/pdfed.net,https://github.com/ethanpil/pdfed.net/blob/main/LICENSE'); ok('with the mark of GitHub', await page.locator('dialog a .ic').count() === 1); await snap('about'); const tabs = page.context().pages().length; await page.keyboard.press('Enter'); await idle(300); ok('Enter closes it', !(await page.locator('dialog[open]').count()) && page.context().pages().length === tabs); await idle(200);
await open(words('Picture', 700)); await idle(500);
const px = Buffer.from(await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#c03020'; g.fillRect(0, 0, 60, 40); g.fillStyle = '#2040c0'; g.fillRect(10, 10, 20, 20); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
const pick = page.waitForEvent('filechooser'); await page.keyboard.press('i'); await (await pick).setFiles({ name: 'x.png', mimeType: 'image/png', buffer: px }); await idle(900);
await page.keyboard.press('Escape'); const at = await spot(306, 396); await page.mouse.click(...at, { button: 'right' }); await idle(300);
const got = page.waitForEvent('download'); await page.getByRole('menuitem', { name: 'Export this image…' }).click(); const d = await got, b = fs.readFileSync(await d.path());
ok('an image can be exported from its menu', /^.+ image\.png$/.test(d.suggestedFilename()) && b.readUInt32BE(16) === 60 && b.readUInt32BE(20) === 40, d.suggestedFilename());
ok('with the right colors', await page.evaluate(async (s) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))])), c = document.createElement('canvas'); c.width = 60; c.height = 40; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(15, 15, 1, 1).data, ...g.getImageData(1, 1, 1, 1).data].join(); }, b.toString('base64')) === '32,64,192,255,192,48,32,255');
// Where there is a dialog for it, that one is used.
await page.evaluate(() => { window.asked = null; window.wrote = 0; window.showSaveFilePicker = async (o) => { window.asked = o; return { name: 'mine.png', createWritable: async () => ({ write: async (x) => { window.wrote = x.size; }, close: async () => {} }) }; }; });
await page.locator('#dock, .dock, body').first().getByRole('button', { name: 'Export…' }).click(); await idle(700);
ok('or into the file picked in the dialog', await page.evaluate((n) => window.asked?.types[0].accept['image/png'] && window.wrote === n, b.length), await page.evaluate(() => window.wrote));
clean('exporting', errs);
};
const phoneTyping = async () => {
const { page, errs, idle, open, spot } = await start(null, false, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
const cdp = await page.context().newCDPSession(page), T = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
// Nobody waits for the answers to touches that belong together: a busy machine can take so long for them that a tap or a swipe counts as holding still.
const tap = async (p, n = 1) => { for (; n; n--) { void T('touchStart', p); await idle(30); void T('touchEnd'); await idle(90); } await idle(700); };
const field = () => page.evaluate(() => { const t = document.querySelector('#ta'); return t && [t.value, t.selectionStart, t.selectionEnd, document.activeElement === t].join('|'); });
const compose = (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }), put = (text) => cdp.send('Input.insertText', { text });
await open(words('Hello wrld', 700)); await idle(500);
await tap(await spot(212, 88), 2); ok('two taps edit text, and the keyboard has all of it', (await field()) === 'Hello wrld|10|10|true', await field());
await compose('!'); await compose('!a'); await idle(300); ok('a word shows while it is put together', (await field()).startsWith('Hello wrld!a|')); await put('!ab'); await idle(300); ok('and stays', (await field()) === 'Hello wrld!ab|13|13|true', await field());
await page.evaluate(() => { for (let i = 0; i < 3; i++) document.execCommand('delete'); }); await idle(300); ok('erasing with a keyboard that only changes the field', (await field()) === 'Hello wrld|10|10|true', await field());
await page.evaluate(() => { const t = document.querySelector('#ta'); t.setRangeText('world', 6, 10, 'end'); t.dispatchEvent(new InputEvent('input', { inputType: 'insertReplacementText' })); }); await idle(300); ok('a suggestion replaces the word', (await field()) === 'Hello world|11|11|true', await field());
await page.evaluate(() => document.querySelector('#ta').setSelectionRange(5, 5)); await idle(300); await put(','); await idle(300); ok('the caret can be moved from the keyboard', (await field()) === 'Hello, world|6|6|true', await field());
const grip = () => page.locator('circle.grip').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
await tap(await spot(112, 88), 2); ok('two taps pick a word', (await field()).startsWith('Hello, world|0|5|'), await field());
const g = await grip(); await T('touchStart', g[1]); for (let i = 1; i <= 8; i++) { await T('touchMove', [g[1][0] + 12 * i, g[1][1]]); await idle(16); } await T('touchEnd'); await idle(400); ok('its end can be dragged', /\|0\|1[0-2]\|true$/.test(await field()), await field());
const w = await spot(112, 88); await T('touchStart', w); await idle(650); await T('touchEnd'); await idle(200); ok('holding brings up what can be done with it', await page.getByRole('menuitem', { name: 'Finish editing' }).isVisible() && (await field()).endsWith('true')); await page.getByRole('menuitem', { name: 'Select all' }).tap(); await idle(300); ok('such as selecting everything', (await field()) === 'Hello, world|0|12|true', await field());
if (shots) await page.screenshot({ path: path.join(shots, '51-phone-typing.png') });
await put('One'); await idle(300); await compose('ab'); await idle(200); await page.locator('.ptop [aria-label^="Undo"]').tap(); await idle(400); await put('c'); await idle(300); ok('undo in the middle of a word', (await field()).startsWith('Onec|'), await field());
await compose('한'); await idle(200); await tap(await spot(104, 88)); ok('a word that isn’t finished stays when the caret moves', (await field()).startsWith('Onec한|'), await field());
await page.getByRole('button', { name: 'Menu' }).tap(); await page.getByRole('menuitem', { name: 'Edit' }).tap(); await idle(400); await page.getByRole('menuitem', { name: 'Select all' }).tap(); await idle(200);
ok('the menu picks all of it', /\|0\|5\|true$/.test(await field()), await field()); await put('Bye'); await idle(400); await page.keyboard.press('Escape'); await idle(700); ok('and it all ends up on the page', (await page.locator('#panel .ob').first().textContent()) === 'Bye', await page.locator('#panel .ob').first().textContent());
clean('phoneTyping', errs);
};
const status = async () => {
const { page, errs, idle, open, spot, dragBy } = await start();
const bar = () => page.locator('.stats').innerText();
await open(words('Hello', 700)); await idle(600);
ok('the status bar tells the size of the file, the memory and the page', /FILE:\s*1 KB[\s\S]*MEM:\s*\d+ MB[\s\S]*PAGE:\s*(8.5 × 11 in|216 × 279 mm)/i.test(await bar()) && !/Unsaved/.test(await bar()), await bar());
await page.keyboard.press('r'); await dragBy(await spot(200, 300), await spot(300, 350)); await idle(500);
ok('and what is selected, and that it is not saved', /Shape 1\d\d × 5\d pt/.test(await bar()) && /Unsaved/.test(await bar()), await bar());
await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]); await idle(900); ok('until it is', !/Unsaved/.test(await bar()), await bar());
clean('status', errs);
};
const phone = async () => {
const { page, errs, snap, idle, spot, open } = await start(null, false, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
const B = async (n) => { await page.locator('.pfoot').getByRole('button', { name: n, exact: true }).tap(); await idle(500); }, M = async (n) => { await page.getByRole('menuitem', { name: n }).tap(); await idle(500); }, at = async (x, y) => { await page.touchscreen.tap(...(await spot(x, y))); await idle(800); };
const see = (s) => page.locator(s).isVisible(), has = (n) => page.locator('.pfoot').getByRole('button', { name: n, exact: true }).isVisible(), shut = async () => { await page.locator('.shead button').tap(); await idle(400); }, wide = () => page.locator('.page').first().evaluate((e) => e.getBoundingClientRect().width), menu = async (...l) => { await page.getByRole('button', { name: 'Menu' }).tap(); await idle(400); for (const n of l) await M(n); };
ok('a phone gets its own bars', (await see('.ptop')) && (await see('.pfoot')) && !(await see('.menubar')) && !(await see('#dock')) && !(await see('#tools')));
await at(300, 200); ok('what is selected brings its own bar', (await has('Crop')) && (await has('Replace')) && !(await has('Draw')));
await B('Style'); ok('its style comes up from below', (await see('#dock')) && (await page.locator('.shead b').innerText()) === 'Image' && !(await see('#panel')), await page.locator('.shead b').innerText());
const h = page.locator('.shead'), r = await h.boundingBox(), high = async () => (await page.locator('#dock').boundingBox())?.height ?? 0, h0 = await high(), pull = async (dy) => { const b = await h.boundingBox(); await page.mouse.move(b.x + 100, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 100, b.y + 20 + dy, { steps: 5 }); await page.mouse.up(); await idle(400); };
await pull(-250); ok('pulling it up fills the window', (await high()) > h0 + 200, [h0, await high(), r.y].join()); await pull(600); ok('and pulling it down puts it away', !(await see('#dock')));
await B('Select more'); await at(200, 400); await idle(300); ok('more can be added to the selection', await has('Group')); await B('Deselect'); ok('and all of it dropped', (await has('Draw')) && (await page.locator('.bx').count()) === 0);
await B('Draw'); await B('Ellipse'); ok('a group of tools opens above the bar', (await has('Pen')) && (await see('.ptray')));
await page.evaluate(() => {}); await B('Options'); ok('with their options', (await page.locator('.shead b').innerText()) === 'Ellipse'); await shut(); await B('Select');
const w = await wide(); await B('Text'); await at(150, 340); await idle(300); ok('small words are brought closer to type in', (await wide()) > w * 1.3 && (await has('Bold')), [w, await wide()].join());
await B('Font'); ok('fonts come up in place of the keyboard', (await see('#dock')) && !(await page.evaluate(() => document.activeElement?.id === 'ta'))); await page.locator('#props input[aria-label="Size"]').first().fill('14').catch(() => {}); await shut(); ok('which comes back after', await page.evaluate(() => document.activeElement?.id === 'ta'));
await snap('52-phone-text'); await B('Done'); await idle(500); ok('and done goes back to how it was', Math.abs((await wide()) - w) < 2, [w, await wide()].join()); if (await has('Deselect')) await B('Deselect'); await B('Select');
await B('Comment'); await B('Text box'); await at(150, 600); await page.keyboard.type('Hello'); await B('Done'); await idle(700); ok('a text box can be typed', (await has('Style')) && (await page.locator('#panel .ob, .bx').count()) > 0); await B('Deselect');
await B('Comment'); await B('Note'); await at(300, 100); await idle(600); ok('a note asks for its words', (await see('#note')) && (await page.evaluate(() => document.activeElement?.id === 'note'))); await page.locator('#note').fill('Look at this'); await shut(); await B('Deselect'); if (await has('Highlight')) await B('Select');
await B('More'); await M('Comments'); ok('comments are listed', (await page.locator('#panel').innerText()).includes('Look at this'), await page.locator('#panel').innerText()); await shut();
await page.locator('.ppill').tap(); await idle(900); ok('the page number opens all pages', (await page.locator('.otool').isVisible()) && !(await see('.pbar'))); await snap('53-phone-pages'); await page.locator('.otool').getByRole('button', { name: 'Done' }).tap(); await idle(500);
await menu('Page', 'Back'); ok('menus lead back', await page.getByRole('menuitem', { name: 'Print…' }).isVisible()); await page.touchscreen.tap(200, 60); await idle(500); ok('and close without touching the page', (await page.locator('.menu').count()) === 0 && (await page.locator('.bx').count()) === 0);
await open(words('Second', 700)); await page.locator('.pname').tap(); await idle(400); ok('open files are listed', (await page.locator('.menu.low button').allInnerTexts()).join().includes('Sample.pdf')); await M('Sample.pdf'); ok('and can be switched', (await page.locator('.pname').innerText()).includes('Sample.pdf'));
await page.setViewportSize({ width: 780, height: 390 }); await idle(1200); const pw = await wide(); ok('a phone on its side keeps the page as wide as the window', pw > 740 && (await see('.ptop')), pw); await snap('54-phone-side');
await idle(300); await page.evaluate(() => { window.sent = null; navigator.share = async (x) => { const f = x.files[0]; window.sent = [f.name, f.type, (await f.text()).slice(0, 5)].join('|'); }; }); if (await page.evaluate(() => { try { return navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] }); } catch { return false; } })) { await menu(); await M('Share…'); await idle(700); ok('a file can be handed to another app', (await page.evaluate(() => window.sent)) === 'Sample.pdf|application/pdf|%PDF-', await page.evaluate(() => window.sent)); }
clean('phone', errs);
};
const tablet = async () => {
const { page, errs, snap, idle, spot, open, listed } = await start(null, false, { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
const cdp = await page.context().newCDPSession(page), T = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
const see = (s) => page.locator(s).isVisible(), B = async (n) => { await page.locator('.pfoot').getByRole('button', { name: n, exact: true }).tap(); await idle(500); }, has = (n) => page.locator('.pfoot').getByRole('button', { name: n, exact: true }).isVisible(), at = async (x, y) => { await page.touchscreen.tap(...(await spot(x, y))); await idle(800); };
const mid = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
const carry = async (a, b) => { await T('touchStart', a); await idle(550); for (let i = 1; i <= 8; i++) { await T('touchMove', [a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8]); await idle(20); } await idle(100); await T('touchEnd'); await idle(900); };
const act = async (n) => { await page.locator('#actions').getByRole('button', { name: n }).tap(); await idle(400); };
ok('a tablet keeps the desktop, with one panel', (await see('.menubar')) && (await see('#dock')) && !(await see('#pages')) && !(await see('.ptop')) && !(await see('.pfoot')));
await act('Pages panel'); ok('pages take the place of the other', (await see('#pages')) && !(await see('#dock'))); await act('Pages panel'); ok('or neither shows', !(await see('#pages')) && !(await see('#dock')));
const top = (n) => page.locator('.menubar button').filter({ hasText: n }).tap(); await top('File'); await idle(300); await top('Edit'); await idle(300); ok('a tap goes on from one menu to the next', (await page.locator('.menubar .open').allInnerTexts()).join() === 'Edit' && (await page.getByRole('menuitem', { name: 'Undo' }).isVisible())); await page.keyboard.press('Escape'); await idle(200);
ok('what is in the bars fits into them', await page.evaluate(() => { const b = document.querySelector('.menubar button').getBoundingClientRect(), z = document.querySelector('#status .z'), was = z.value; z.value = '1600%'; const fits = z.scrollWidth <= z.clientWidth; z.value = was; return fits && b.top >= 0 && b.bottom <= document.querySelector('#actions').getBoundingClientRect().top; }));
await at(300, 200); ok('fingers get a bar for what is selected', (await has('Crop')) && (await has('Style'))); await snap('55-tablet'); await B('Style'); ok('which can bring the panel back', (await see('#dock')) && !(await has('Style')));
await B('Select more'); await at(200, 400); ok('and select several', await has('Group')); await B('Deselect'); ok('then it is gone', !(await see('.pfoot')));
const l0 = await listed(); await carry(await mid(page.locator('#panel .ob').nth(1)), await mid(page.locator('#panel .ob').nth(4))); const l1 = await listed(); ok('objects are put in order with a finger', l1.length === l0.length && l1[0] === l0[0] && l1[1] === l0[2] && l1.indexOf(l0[1]) === 3, l1.join(' | '));
await open(words('One', 700), words('Two', 700), words('Three', 700), words('Four', 700)); await act('Pages panel'); const pg = page.locator('.pg');
const texts = async () => { const l = []; for (let i = 0; i < 4; i++) { await pg.nth(i).tap(); await idle(700); l.push(await page.evaluate(() => document.querySelectorAll('#panel .ob').length && document.querySelector('#panel .ob').textContent)); } return l.join(); };
await carry(await mid(pg.nth(0)), (await mid(pg.nth(2))).map((v, i) => v + (i ? 30 : 0))); ok('pages too', (await texts()) === 'Two,Three,One,Four', await texts());
await T('touchStart', await mid(pg.nth(1))); await idle(600); await T('touchEnd'); await idle(400); ok('holding a page still brings up its menu', await page.getByRole('menuitem', { name: 'Duplicate page' }).isVisible()); await page.keyboard.press('Escape'); await idle(300);
await page.locator('.menubar button').filter({ hasText: 'Page' }).tap(); await page.getByRole('menuitem', { name: 'Organize pages' }).tap(); await idle(700); await pg.nth(0).tap(); await pg.nth(3).tap(); await idle(300); const n = () => page.locator('.pg.sel').count(); ok('taps pick several pages', (await n()) === 2, await n());
await pg.nth(0).tap(); await idle(300); ok('or let go of one', (await n()) === 1); await page.locator('.otool').getByRole('button', { name: 'Select all' }).tap(); await idle(300); ok('or all are picked', (await n()) === 4); await snap('56-tablet-pages');
await page.setViewportSize({ width: 1180, height: 820 }); await idle(500); await page.locator('.otool').getByRole('button', { name: 'Done' }).tap(); await idle(700); ok('on its side there is room for both panels', (await see('#pages')) && (await see('#dock')));
clean('tablet', errs);
};
const touching = async () => {
const { page, errs, snap, idle, spot } = await start(null, false, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
const cdp = await page.context().newCDPSession(page), T = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
const mid = (a, b, i, n) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n];
const swipe = async (a, b, n = 8) => { void T('touchStart', a); for (let i = 1; i <= n; i++) { await T('touchMove', mid(a, b, i, n)); await idle(16); } await idle(60); await T('touchEnd'); await idle(700); };
const tap = async (p, n = 1) => { for (; n; n--) { void T('touchStart', p); await idle(30); void T('touchEnd'); await idle(90); } await idle(500); };
const pinch = async (a, b, a2, b2, n = 8) => { void T('touchStart', a); await T('touchStart', a, b); for (let i = 1; i <= n; i++) { await T('touchMove', mid(a, a2, i, n), mid(b, b2, i, n)); await idle(16); } await T('touchEnd'); await idle(700); };
const top = () => page.evaluate(() => document.querySelector('#scroll').scrollTop), wide = () => page.locator('.page').first().evaluate((e) => e.getBoundingClientRect().width), box = () => page.evaluate(() => { const r = document.querySelector('.bx')?.getBoundingClientRect(); return r && [r.x, r.y, r.width, r.height]; });
await swipe([200, 600], [200, 350]); ok('a finger scrolls the page', (await top()) > 150 && !(await box()), await top());
await swipe([200, 300], [200, 700]); ok('and back', (await top()) < 5);
await tap(await spot(200, 400)); const a = await box(); ok('a tap selects', !!a); await snap('50-touch');
await swipe([a[0] + a[2] / 2, a[1] + a[3] / 2], [a[0] + a[2] / 2 + 25, a[1] + a[3] / 2 + 70]); const b = await box(); ok('dragging what is selected moves it', b && Math.abs(b[0] - a[0] - 25) < 7 && Math.abs(b[1] - a[1] - 70) < 7 && (await top()) < 5, [a, b].join());
await swipe([b[0] + b[2] + 6, b[1] + b[3] + 6], [b[0] + b[2] - 40, b[1] + b[3] + 6]); const c = await box(); ok('a finger next to a corner resizes', c[2] < b[2] - 15, [b, c].join());
await tap([c[0] + c[2] / 2, c[1] + c[3] / 2], 2); ok('a double tap edits text', (await page.locator('#ta').count()) === 1); await page.keyboard.press('Escape'); await idle(500);
const w = await wide(); await pinch([150, 420], [240, 420], [60, 420], [330, 420]); ok('two fingers zoom', Math.abs((await wide()) / w - 3) < 0.15, [w, await wide()].join());
await pinch([60, 420], [330, 420], [150, 420], [240, 420]); ok('and back out', Math.abs((await wide()) / w - 1) < 0.1, [w, await wide()].join());
await tap([385, 420]); const n = () => page.locator('.page').first().evaluate(() => document.querySelectorAll('.bx').length);
await page.keyboard.press('r'); await pinch([150, 420], [240, 420], [130, 450], [260, 450]); ok('two fingers never draw', (await n()) === 0);
await page.keyboard.press('r'); await swipe([140, 300], [220, 360]); const d = await box(); ok('one draws', d && Math.abs(d[2] - 80) < 6 && Math.abs(d[3] - 60) < 6, String(d));
await page.keyboard.press('v'); await T('touchStart', [180, 330]); await idle(700); ok('holding still brings up the menu', (await page.locator('.menu').count()) === 1); await T('touchEnd'); await idle(200); ok('which stays when the finger is lifted', (await page.locator('.menu').count()) === 1); await snap('51-hold');
await page.keyboard.press('Escape'); await tap(await spot(200, 400)); await page.keyboard.press('h'); const g = await box(), y0 = await top(); await swipe([g[0] + g[2] / 2, g[1] + g[3] / 2], [g[0] + g[2] / 2, g[1] + g[3] / 2 - 100]); ok('the hand scrolls from what is selected too', (await top()) - y0 > 60, [y0, await top()].join());
await swipe([200, 300], [200, 700]); await page.keyboard.press('x'); await swipe([60, 300], [250, 420]); const words = () => page.locator('.tsel').count(), picks = await words(); await pinch([150, 420], [240, 420], [140, 440], [250, 440]); ok('two fingers leave picked text alone', picks > 0 && (await words()) === picks, [picks, await words()].join());
await page.keyboard.press('v'); await tap([385, 420]); await page.keyboard.press('c'); await idle(400); await swipe([80, 250], [300, 550]); const m = await box(), z = await wide(); await T('touchStart', [190, 400]); await T('touchMove', [205, 415]); await idle(50); await T('touchStart', [205, 415], [280, 415]); await idle(50); await T('touchEnd'); await idle(400); const m2 = await box(); ok('nor do they move the crop', m && m2 && (await wide()) === z && m.every((v, i) => Math.abs(v - m2[i]) < 1), [m, m2].join());
await page.keyboard.press('Escape'); await page.keyboard.press('v'); await idle(300); const thumb = [35, 755], put = [180, 270]; await tap([385, 420]); await T('touchStart', thumb); await T('touchStart', thumb, put); await idle(30); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: put[0], y: put[1], id: 1 }] }); await idle(400); ok('a thumb on the toolbar is no second finger', (await box()) !== undefined && (await wide()) === z); await T('touchEnd'); await idle(300);
await swipe([200, 300], [200, 700]); await page.keyboard.press('r'); await swipe([120, 300], [260, 400]); const r1 = await box(); await swipe([r1[0] + r1[2] / 2, r1[1] - 4], [r1[0] + r1[2] / 2, r1[1] - 44]); const r2 = await box(); ok('a finger just above the top handle resizes', Math.abs(r2[2] - r1[2]) < 2 && Math.abs(r2[3] - r1[3] - 40) < 7, [r1, r2].join());
await page.keyboard.press('q'); await swipe([100, 500], [180, 420]); await page.keyboard.type('Look'); await page.keyboard.press('Escape'); await idle(700); const tipAt = () => page.locator('circle.hd[data-tip]').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), t1 = await tipAt(); await T('touchStart', [t1[0] - 14, t1[1] + 8]); await T('touchMove', [t1[0] - 13, t1[1] + 8]); await T('touchEnd'); await idle(700); const t2 = await tipAt(); ok('touching near the tip of a callout leaves it there', Math.hypot(t2[0] - t1[0], t2[1] - t1[1]) < 2, [t1, t2].join());
clean('touching', errs);
};
/** Fingers next to other things: what is selected, words being typed, a sheet, the keyboard and a pen. */
const hands = async () => {
// Stands in for the keyboard on the screen, which this browser doesn't have.
const { page, errs, idle, spot, open } = await start(() => { window.high = 0; const d = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height'); Object.defineProperty(VisualViewport.prototype, 'height', { get() { return window.high || d.get.call(this); } }); }, false, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
const cdp = await page.context().newCDPSession(page), T = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }), mid = (a, b, i, n) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n];
const tap = async (p, n = 1) => { for (; n; n--) { void T('touchStart', p); await idle(30); void T('touchEnd'); await idle(90); } await idle(700); }, swipe = async (a, b, n = 8) => { void T('touchStart', a); for (let i = 1; i <= n; i++) { await T('touchMove', mid(a, b, i, n)); await idle(16); } await idle(60); await T('touchEnd'); await idle(700); };
const pinch = async (a, b, a2, b2, n = 8) => { void T('touchStart', a); await T('touchStart', a, b); for (let i = 1; i <= n; i++) { await T('touchMove', mid(a, a2, i, n), mid(b, b2, i, n)); await idle(16); } await T('touchEnd'); await idle(700); };
const B = async (n) => { await page.locator('.pfoot').getByRole('button', { name: n, exact: true }).tap(); await idle(500); }, M = async (n) => { await page.getByRole('menuitem', { name: n }).tap(); await idle(500); }, see = (s) => page.locator(s).isVisible(), shut = async () => { await page.locator('.shead button').tap(); await idle(400); };
const box = () => page.evaluate(() => { const r = document.querySelector('.bx')?.getBoundingClientRect(); return r && [r.x, r.y, r.width, r.height]; }), near = (a, b, dx = 0, dy = 0, d = 8) => !!a && !!b && Math.abs(b[0] - a[0] - dx) < d && Math.abs(b[1] - a[1] - dy) < d, wide = () => page.locator('.page').first().evaluate((e) => e.getBoundingClientRect().width), top = () => page.evaluate(() => document.querySelector('#scroll').scrollTop);
const boxed = () => page.evaluate(() => { const t = document.querySelector('.boxed'); return t && [t.value, document.activeElement === t].join('|'); });
await open(words('Hello world', 600), words('Two', 700)); const at = await spot(150, 184); await tap(at); const a = await box(); await tap(at); await tap(await spot(300, 500)); const none = await box(); await tap(at);
ok('tapping what is selected again leaves it in its place', !!a && !none && near(a, await box(), 0, 0, 2), [a, none, await box()].join(' | '));
await open('2 w 300 600 m 300 300 l S'); const l = await spot(300, 340); await tap(l); const l1 = await box(); await swipe([l[0] + 7, l[1]], [l[0] + 67, l[1] + 40]); ok('something narrow moves both ways with a finger next to it', near(l1, await box(), 60, 40), [l1, await box()].join(' | '));

// A text box
await open(words('Hello', 700), words('Two', 700)); await B('Comment'); await B('Text box'); await tap(await spot(150, 300)); await page.keyboard.type('Some words'); const w = await wide(), t0 = await top();
await swipe([200, 600], [200, 450]); ok('a finger scrolls while words are typed into a box', (await boxed()) === 'Some words|true' && (await wide()) === w && (await top()) - t0 > 80, [await boxed(), w, await wide(), t0, await top()].join());
await pinch([150, 420], [240, 420], [130, 420], [270, 420]); ok('and two zoom', (await boxed()) === 'Some words|true' && (await wide()) > w * 1.2, [await boxed(), w, await wide()].join());
await B('Options'); await page.locator('#props').getByRole('button', { name: 'Bold' }).tap(); await idle(400); ok('the keyboard stays away while its options are up', (await boxed()) === 'Some words|false', await boxed()); await shut(); ok('and comes back after', (await boxed()) === 'Some words|true', await boxed());
await tap([200, 620]); ok('a tap somewhere else ends it', (await boxed()) === null && (await page.locator('.boxed').count()) === 0);
await open(words('Hello', 700), words('Two', 700)); await tap(await spot(130, 88), 2); await B('Font'); const c = await page.locator('.caret, .tsel').first().boundingBox(); await tap([c.x + 3, c.y + 5]); ok('touching the words puts the sheet away', !(await see('#dock')) && (await page.evaluate(() => document.activeElement?.id)) === 'ta');

// What comes up while the keyboard takes its part of the window
const keys = async (h) => { await page.evaluate((h) => { window.high = h; visualViewport.dispatchEvent(new Event('resize')); }, h); await idle(400); }, low = (s) => page.locator(s).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 ? r.bottom : 9999; });
await keys(440); await page.keyboard.insertText('日'); await idle(700); ok('messages stay above the keyboard', /show/.test(await page.locator('#toast').getAttribute('class')) && (await low('#toast')) <= 440, await low('#toast'));
await page.keyboard.press('Escape'); await idle(500); await page.getByRole('button', { name: 'Menu' }).tap(); await M('File'); await M('Document properties…'); ok('and so do dialogs', (await low('dialog')) <= 440, await low('dialog')); await page.keyboard.press('Escape'); await keys(0);

// Going on to another page before pressing Done
const middle = () => page.evaluate(() => { const r = document.querySelector('#scroll').getBoundingClientRect(), y = r.top + r.height / 2; for (const p of document.querySelectorAll('.page')) { const q = p.getBoundingClientRect(), k = q.width / 612; if (q.top - 9 <= y && q.bottom >= y) return [Math.round(parseFloat(p.style.top) / q.height), Math.round((y - q.top) / k)]; } });
await open(...Array.from({ length: 6 }, (_, i) => [700, 500, 300, 100].map((y) => `BT /F 10 Tf 60 ${y} Td (Page ${i + 1}) Tj ET`).join('\n'))); const w1 = await wide(); await tap(await spot(75, 88), 2); const w2 = await wide(); for (let i = 0; i < 4; i++) await swipe([200, 600], [200, 150]);
const m1 = await middle(); await B('Done'); await idle(600); const m2 = await middle(); ok('done stays where one has scrolled to', w2 > w1 * 1.5 && Math.abs((await wide()) - w1) < 2 && m1[0] > 0 && m1[0] === m2[0] && Math.abs(m1[1] - m2[1]) < 12, [w1, w2, await wide(), m1, m2].join(' | '));

await B('Comment'); await page.locator('.ptray').getByRole('button', { name: 'Stamp', exact: true }).tap(); await idle(500); await page.getByRole('button', { name: 'APPROVED' }).tap(); await idle(600); await swipe([200, 250], [200, 400]); ok('no outline of a stamp stays behind after scrolling', (await page.locator('.mq').count()) === 0); await page.keyboard.press('v');
await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'Click here.txt')); window.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); }); await idle(300); ok('names of files stay as they are', (await page.locator('#toast').innerText()).startsWith('Click here.txt'), await page.locator('#toast').innerText());

// The bars for finding and for cropping leave alone what they are for
await open(words('Hello', 700), words('Two', 700)); await page.keyboard.press('Control+f'); await page.locator('.bar input[type=search]').fill('Hello'); await idle(900);
const hit = await page.evaluate(() => { const [m, b] = ['.ov .find.cur', '.bar.find'].map((q) => document.querySelector(q)?.getBoundingClientRect()); return [m?.top, b?.bottom]; }); ok('what was found at the top of a page isn’t behind the bar', hit[0] >= hit[1], hit.join());
await B('More'); await M('Pages'); ok('nor is the button that ends organizing pages', await page.evaluate(() => { const b = [...document.querySelectorAll('.otool button')].pop(), r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }));
await page.keyboard.press('Escape'); await idle(300); await page.getByRole('button', { name: 'Close find' }).tap(); await idle(300);
await B('More'); await M('Crop page'); const up = () => page.evaluate(() => { const r = [...document.querySelectorAll('.ov [data-h="n"]')].pop().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), u = await up();
await swipe([u[0], u[1] + 10], [u[0], u[1] + 130]); ok('the top of a page can be cropped with a finger', near(u, await up(), 0, 120), [u, await up()].join(' | ')); await page.getByRole('button', { name: 'Cancel' }).tap(); await idle(300);
await page.setViewportSize({ width: 320, height: 568 }); await idle(400); const end = await page.locator('.k-tools .pb').last().evaluate((e) => e.getBoundingClientRect().right); ok('all tools fit on a narrow phone', end <= 320, end); await page.setViewportSize({ width: 390, height: 780 }); await idle(400);

// A pen, and the hand that holds it
await open(words('Hello', 700)); await page.keyboard.press('p'); let down = false; const pen = async (type, x, y) => { if (type === 'mousePressed') down = true; if (type === 'mouseReleased') down = false; await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: down || type === 'mouseReleased' ? 'left' : 'none', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: 0.5 }); await idle(16); };
const stroke = async (y, half) => { await pen('mouseMoved', 100, y); await pen('mousePressed', 100, y); for (let i = 1; i <= 20; i++) { await pen('mouseMoved', 100 + i * 10, y + i); if (i === 10) await half?.(); } await pen('mouseReleased', 300, y + 20); await idle(700); };
await stroke(300, async () => { await T('touchStart', [330, 500]); await idle(40); await T('touchEnd'); }); await T('touchStart', [330, 560]); await idle(50); await stroke(400); await T('touchEnd'); await idle(700); await page.keyboard.press('v'); const got = []; for (const y of [310, 410]) { await tap([200, y]); got.push(Math.round((await box())?.[2] ?? 0)); }
ok('a hand next to the pen neither ends its strokes nor adds any', got.every((x) => Math.abs(x - 200) < 12) && (await page.locator('#panel .ob', { hasText: 'Shape' }).count()) === 2, [got, await page.locator('#panel .ob').allInnerTexts()].join(' | '));
clean('hands', errs);
};
// The start screen and the guides: words for people and search engines, on top of the same app
const guides = async () => {
const { base, ctx, page, errs, idle } = await start(), get = async (u) => (await ctx.request.get(base + u)), html = await (await get('')).text(), pick = (s, r) => s.match(r)?.[1] ?? '';
const slugs = [...(await (await get('sitemap.xml')).text()).matchAll(/<loc>https:\/\/pdfed\.net\/(.*?)<\/loc>/g)].map((m) => m[1]), all = await Promise.all(slugs.map(async (u) => [u, await (await get(u)).text()]));
ok('the words are there without running anything', html.replace(/<[^>]+>/g, ' ').split(/\s+/).length > 500 && /<h1>[^<]*Edit PDF files/.test(html), html.length);
ok('the sitemap has the home page and the guides', slugs.length === 11 && slugs[0] === '', slugs.join());
const titles = all.map(([, s]) => pick(s, /<title>(.*?)<\/title>/)), descs = all.map(([, s]) => pick(s, /name="description" content="(.*?)"/));
ok('each has a title and a description of its own that fit', new Set(titles).size === 11 && new Set(descs).size === 11 && titles.every((s) => s.length > 20 && s.length <= 70) && descs.every((s) => s.length > 70 && s.length <= 170), [...titles, ...descs].map((s) => `${s.length} ${s}`).join('\n'));
ok('each names its own address and has one heading', all.every(([u, s]) => pick(s, /rel="canonical" href="(.*?)"/) === `https://pdfed.net/${u}` && s.split('<h1>').length === 2));
ok('what describes them to search engines can be read', all.every(([, s]) => JSON.parse(pick(s, /ld\+json">(.*?)<\/script>/))['@graph'].length === 2));
const refs = [...new Set(all.flatMap(([u, s]) => [...s.matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => new URL(m[1], base + u).href)))].filter((u) => u.startsWith(base)), broken = (await Promise.all(refs.map(async (u) => [u, (await ctx.request.get(u)).status()]))).filter(([, c]) => c !== 200);
ok('no link or picture leads nowhere', refs.length > 20 && !broken.length, [refs.length, ...broken].join(' '));
ok('nothing leads out of the folder it is in', all.every(([, s]) => !/(href|src)="\/[^/]/.test(s)));
const does = { 'edit-pdf-text/': () => page.locator('#tools [aria-pressed="true"][aria-label^="Text"], #tools .on[aria-label^="Text"]').count(), 'find-and-replace-in-pdf/': () => page.getByRole('button', { name: 'Replace all' }).isVisible(), 'redact-pdf/': () => page.locator('#props h3', { hasText: 'Redact' }).count(), 'sign-pdf/': () => page.getByRole('button', { name: 'New signature…' }).count(), 'organize-pdf-pages/': () => page.locator('.otool').getByText('Extract').isVisible(), 'offline-pdf-editor/': async () => !(await page.locator('.otool').isVisible()) };
for (const [u, f] of Object.entries(does)) {
  await page.goto(base + u); await page.getByText('Try the sample').click(); await page.waitForSelector('.page canvas.base', { state: 'attached' }); await idle(500);
  ok(`${u} opens a file, ready for what it is about`, !!(await f()) && !(await page.locator('#welcome').isVisible()));
}
await page.locator('.tab [aria-label^="Close"]').click(); await idle(400);
ok('its words and title are back once the file is closed', await page.locator('h1').isVisible() && /^Offline PDF Editor/.test(await page.title()), await page.title());
await page.goto(base + 'edit-pdf-text/'); await page.getByText('Try the sample').click(); await page.waitForSelector('.page canvas.base'); await page.mouse.click(600, 300); await idle(300);
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.locator('#tools [aria-label^="Signature"]').click(); await page.getByRole('button', { name: 'New signature…' }).click(); await page.locator('dialog').getByText('Type', { exact: true }).click(); await idle(600);
ok('fonts are found from a guide too', await page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '').startsWith('sig-') && f.status === 'loaded')));
await page.goto(base + 'redact-pdf/'); await idle(500); await page.keyboard.press('PageDown'); await idle(500); ok('keys scroll the words', await page.locator('#welcome').evaluate((e) => e.scrollTop > 100));
const both = page.waitForEvent('filechooser'); await page.locator('.zone').click(); await (await both).setFiles(['One', 'Two'].map((s) => ({ name: `${s}.pdf`, mimeType: 'application/pdf', buffer: pdf(words(s, 700)) }))); await page.locator('.tab').nth(1).waitFor(); await idle(700);
ok('several files at once are ready for what a guide is about', await page.locator('#props h3', { hasText: 'Redact' }).count() === 1);
const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })).newPage();
for (const u of ['', 'adobe-acrobat-alternative/']) {
  await phone.addInitScript(() => { window.moved = 0; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.moved += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch { /* not in this browser */ } });
  await phone.goto(base + u); await phone.waitForTimeout(900);
  const [moved, wide] = await phone.evaluate(() => { const w = document.querySelector('#welcome'); return [window.moved, w.scrollWidth - w.clientWidth]; });
  ok(`${u || 'the start screen'} stays put while it loads on a phone, and fits`, moved < 0.05 && wide <= 0, [moved, wide].join());
}
clean('guides', errs);
};
const parts = { guides, tablet, phone, phoneTyping, hands, exporting, status, touching, noting, filing, stamping, placing, replacing, keeping, redacting, signing, reading, forms, toolbar, text, images, shapes, saving, pages, orders, across, panel, late }, only = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(parts), odd = only.filter((n) => !parts[n]);
if (odd.length) { console.log(`There is no part called ${odd}`); process.exit(1); }
await Promise.all(Object.entries(parts).filter(([n]) => only.includes(n)).map(async ([n, f]) => { const t = Date.now(); await f().catch((e) => ok('ran to the end', false, e.stack)); if (process.env.TIMES) console.log(`ok ${n} took ${Math.round((Date.now() - t) / 1000)}s`); }));
await browser.close(); console.log(`${good} checks passed, ${bad} failed`); process.exit(bad ? 1 : 0);
