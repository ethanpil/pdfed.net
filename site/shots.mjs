// Takes the pictures on the site from the built app, and draws the icons. Usage: npm run build && node site/shots.mjs, then build again.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve('dist'), to = path.resolve('public'), MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const srv = http.createServer((q, r) => { const u = q.url.split('?')[0], f = path.join(root, u.endsWith('/') ? u + 'index.html' : u); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); r.end(d); }); }).listen(0);
const base = `http://localhost:${srv.address().port}/`, b = await chromium.launch();
fs.mkdirSync(`${to}/shots`, { recursive: true }); fs.mkdirSync('test/out', { recursive: true });
const tool = await (await b.newContext()).newPage();
/** Playwright only writes PNG and JPEG, so the browser makes the smaller file. */
const webp = async (png, name) => { const s = await tool.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/webp', 0.86).split(',')[1]; }, png.toString('base64')); fs.writeFileSync(`${to}/shots/${name}.webp`, Buffer.from(s, 'base64')); };
const wait = (p, ms = 500) => p.waitForTimeout(ms);
const start = async (at = '') => { const c = await b.newContext({ viewport: { width: 880, height: 550 }, deviceScaleFactor: 2 }), p = await c.newPage(); await p.goto(base + at); await p.getByText('Try the sample').click(); await p.waitForSelector('.page canvas.base'); await wait(p, 4500); return p; }; // the message at the bottom goes away
const only = process.argv[2];
const shot = async (name, at, go) => { if (only && !only.split(',').includes(name)) return; const p = await start(at); await go(p); await wait(p, 700); const png = await p.screenshot(); await webp(png, name); if (name === 'text') fs.writeFileSync(`${to}/../test/out/text.png`, png); await p.context().close(); };
/** A spot in points from the top-left corner of the first page. */
const spot = async (p, x, y) => { const r = await p.locator('.page').first().boundingBox(), k = r.width / 612; return [r.x + x * k, r.y + y * k]; };
const drag = async (p, a, z) => { await p.mouse.move(...(await spot(p, ...a))); await p.mouse.down(); await p.mouse.move(...(await spot(p, ...z)), { steps: 8 }); await p.mouse.up(); await wait(p, 400); };

const word = async (p, x, y) => p.mouse.dblclick(...(await spot(p, x, y)));
await shot('text', 'edit-pdf-text/', async (p) => { await p.mouse.click(...(await spot(p, 250, 341))); await wait(p); await word(p, 212, 357); await wait(p, 300); await p.keyboard.type('four', { delay: 40 }); await wait(p, 300); await p.keyboard.press('Control+Shift+ArrowLeft'); });
const down = async (p, y) => { await p.mouse.move(...(await spot(p, 300, 200))); await p.mouse.wheel(0, y); await wait(p, 600); };
await shot('font', 'change-font-in-pdf/', async (p) => { await p.mouse.click(...(await spot(p, 200, 82))); await wait(p); await p.keyboard.press('Control+a'); await wait(p, 200); await p.locator('#props select[aria-label="Font"]').selectOption('playfair'); await wait(p, 1500); });
await shot('image', '', async (p) => { await p.mouse.click(...(await spot(p, 200, 200))); await wait(p); await p.locator('#props').evaluate((e) => { e.scrollTop = 1e4; }); });
await shot('find', 'find-and-replace-in-pdf/', async (p) => { await p.getByRole('searchbox', { name: 'Find text' }).fill('bed'); await p.getByLabel('Replace with').fill('plot'); await wait(p, 900); });
await shot('redact', 'redact-pdf/', async (p) => { await down(p, 130); await drag(p, [73, 341], [300, 341]); await drag(p, [110, 402], [330, 402]); await drag(p, [385, 160], [455, 220]); });
await shot('sign', 'sign-pdf/', async (p) => {
  await p.getByRole('button', { name: 'New signature…' }).click(); await wait(p); const d = p.locator('dialog[open]');
  await d.getByText('Type', { exact: true }).click(); await wait(p, 200); await d.locator('input[type=text],input:not([type])').first().fill('Robin Garden'); await wait(p, 800);
  await d.getByRole('button', { name: 'Use signature' }).click(); await wait(p, 800); await down(p, 260); await p.mouse.click(...(await spot(p, 190, 540))); await wait(p, 900);
});
await shot('organize', 'organize-pdf-pages/', async (p) => { for (let i = 0; i < 2; i++) { await p.locator('.otool').getByText('Select all').click(); await wait(p, 300); await p.locator('.otool').getByText('Duplicate').click(); await wait(p, 1200); } await p.locator('.pg').nth(1).click(); await wait(p); });

if (!only || only === 'icons' || only.includes('text')) {
  const p = await (await b.newContext({ viewport: { width: 1200, height: 630 } })).newPage(), svg = fs.readFileSync(`${to}/icon.svg`, 'utf8'), pic = fs.readFileSync('test/out/text.png').toString('base64');
  const draw = async (w, h, html, file) => { await p.setViewportSize({ width: w, height: h }); await p.setContent(`<style>*{box-sizing:border-box}body{margin:0;width:${w}px;height:${h}px;overflow:hidden}svg{display:block;width:100%;height:100%}</style>${html}`); await wait(p, 200); await p.screenshot({ path: `${to}/${file}`, omitBackground: true }); };
  for (const n of [96, 192, 512]) await draw(n, n, svg, `icon-${n}.png`);
  // These two are cut to a shape by the system, so the color goes to the edges.
  const full = svg.replace(' rx="13"', '');
  await draw(180, 180, full, 'icon-180.png');
  await draw(512, 512, `<div style="background:#ff9a3c;width:512px;height:512px;padding:52px">${full}</div>`, 'icon-512-mask.png');
  await draw(1200, 630, `<div style="background:#1f1f21;color:#e6e5e2;width:1200px;height:630px;padding:52px 60px;font-family:Inter,system-ui,sans-serif"><div style="display:flex;align-items:center;gap:14px;font:700 30px Inter,system-ui,sans-serif"><i style="width:44px;height:44px">${svg}</i>PDFed</div><div style="font-size:60px;font-weight:700;letter-spacing:-1.5px;line-height:1.08;margin:22px 0 10px">Edit PDF files in your browser</div><div style="font-size:27px;color:#a5a4a1">Completely free and private. No sign-up, no watermark, no upload.</div><img src="data:image/png;base64,${pic}" style="display:block;width:1080px;margin-top:34px;border-radius:12px;border:1px solid #48484e"></div>`, 'og.png');
}
await b.close(); srv.close();
