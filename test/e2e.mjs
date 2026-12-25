// Drives the built app in a real browser. Usage: node test/e2e.mjs [screenshot-folder] [browser]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright');
const [shots, kind = 'chromium'] = process.argv.slice(2);
const root = path.resolve('dist'), MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };
// Served from a sub-folder, as GitHub Pages does.
const serve = () => http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]).replace(/^\/pdfed\.net\//, '/'), f = path.join(root, u.endsWith('/') ? u + 'index.html' : u); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); }); }).listen(0);
const browser = await pw[kind].launch();
let bad = 0;
const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', n, v ? '' : x); };
/** A separate browser profile with the sample open, so the parts below can run side by side. */
const start = async () => {
const srv = serve(), base = `http://localhost:${srv.address().port}/pdfed.net/`;
const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await ctx.newPage(), errs = [];
page.on('pageerror', (e) => errs.push('pageerror ' + e.message));
page.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
page.on('request', (r) => { if (!r.url().startsWith(base) && !/^(blob|data):/.test(r.url())) errs.push('outside request ' + r.url()); });
const snap = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
const idle = (ms = 250) => page.waitForTimeout(ms);
const pageBox = () => page.locator('.page').first().boundingBox();
/** Click a spot given in points from the page's top-left corner. */
const spot = async (x, y) => { const b = await pageBox(), k = b.width / 612; return [b.x + x * k, b.y + y * k]; };
const heading = () => page.locator('#props h3').first().innerText();
const val = (n) => page.locator(`#props input[aria-label="${n}"]`).inputValue().then(Number);
const objects = () => page.locator('#panel .ob').count();
const undo = async () => { await page.locator('#actions [aria-label^="Undo"]').click(); await idle(); };
const dragBy = async (a, b, steps = 8) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps }); await idle(120); await page.mouse.up(); await idle(400); };

await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
await page.goto(base); if (shots) await snap('0-welcome');
await page.getByText('Try the sample').click();
await page.waitForSelector('.page canvas.base'); await idle(1200);
return { srv, base, ctx, page, errs, snap, idle, spot, heading, val, objects, undo, dragBy };
};
const clean = (n, errs) => ok(`${n}: no errors or outside requests`, !errs.length, errs.slice(0, 6).join('\n     '));

const text = async () => {
const { page, errs, snap, idle, spot, heading, val, objects, undo, dragBy } = await start(); await snap('1-open');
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
await page.keyboard.press('Control+f'); await page.locator('.bar input').fill('Typed right here'); await idle(900);
ok('typed text is found on the page', /1 of 1/.test(await page.locator('.bar span').innerText()), await page.locator('.bar span').innerText());
await snap('4-found'); await page.locator('.bar [aria-label="Close find"]').click();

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
await page.keyboard.press('Control+f'); await page.locator('.bar input').fill('brand new line'); await idle(900);
ok('new text survived saving', /1 of 1/.test(await page.locator('.bar span').innerText()));

// Offline
await page.evaluate(() => navigator.serviceWorker?.ready); await idle(1500); srv.closeAllConnections?.(); srv.close();
const p2 = await ctx.newPage(); await p2.goto(base).catch(() => {}); 
await p2.getByText('Try the sample').click({ timeout: 4000 }).catch(() => {}); 
ok('works offline', await p2.waitForSelector('.page canvas.base', { timeout: 8000 }).then(() => true, () => false));
clean('saving', errs);
};
await Promise.all([text(), images(), shapes(), saving()].map((p) => p.catch((e) => ok('ran to the end', false, e.stack))));
await browser.close(); console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
