import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { site } from './site/build';

/** The fonts that every document can need. The others are kept once they have been used. */
const BASE = /^(arimo|tinos|cousine|opensans|humanist|roboto)-/;
/** Only for search engines, other sites and the first look around. */
const SKIP = /^(shots\/|og\.png|icon-512|404\.html|robots\.txt|sitemap\.xml|sw\.js)/;
/** Write a service worker that caches the whole app for offline use. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  closeBundle() {
    const out = 'dist', files: string[] = [], hash = createHash('sha256');
    const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else { const n = relative(out, p).split(sep).join('/'); if (SKIP.test(n) || (d.endsWith('fonts') && f.name.endsWith('.ttf') && !BASE.test(f.name))) continue; files.push(n.replace(/\/index\.html$/, '/')); hash.update(f.name).update(readFileSync(p)); } } };
    try { walk(out); } catch { return; }
    writeFileSync(join(out, 'sw.js'), `const C='pdfed-${hash.digest('hex').slice(0, 12)}',F=${JSON.stringify(['./', ...files.sort()])};
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('pdfed-')&&x!==C&&x!=='pdfed-fonts').map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
if(r.mode==='navigate')e.respondWith(fetch(r).catch(async()=>await caches.match(r,{ignoreSearch:true})||(await caches.match('./')?Response.redirect('./'):Response.error())));
else e.respondWith(caches.match(r,{ignoreSearch:true}).then(x=>x||fetch(r).then(async n=>{if(n.ok&&/\\/fonts\\/[^/]+\\.ttf$/.test(r.url)){const y=n.clone();await caches.open('pdfed-fonts').then(c=>c.put(r,y)).catch(()=>{})}return n})))});
`);
  },
});
export default defineConfig(({ isSsrBuild }) => ({
  base: './',
  plugins: isSsrBuild ? [] : [site(), offline()],
  worker: { format: 'es' },
  build: { target: ['chrome100', 'firefox115', 'safari16'], assetsInlineLimit: 0, chunkSizeWarningLimit: 1500, copyPublicDir: !isSsrBuild },
  test: { include: ['test/**/*.test.ts'] },
} as never));
