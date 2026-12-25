import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Write a service worker that caches the whole app for offline use. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  closeBundle() {
    const out = 'dist', files: string[] = [], hash = createHash('sha256');
    const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name !== 'sw.js') { files.push(relative(out, p).split(sep).join('/')); hash.update(f.name).update(readFileSync(p)); } } };
    try { walk(out); } catch { return; }
    writeFileSync(join(out, 'sw.js'), `const C='pdfed-${hash.digest('hex').slice(0, 12)}',F=${JSON.stringify(['./', ...files.sort()])};
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('pdfed-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
if(r.mode==='navigate')e.respondWith(fetch(r).catch(()=>caches.match('./',{ignoreSearch:true})));
else e.respondWith(caches.match(r,{ignoreSearch:true}).then(x=>x||fetch(r)))});
`);
  },
});
export default defineConfig(({ isSsrBuild }) => ({
  base: './',
  plugins: isSsrBuild ? [] : [offline()],
  worker: { format: 'es' },
  build: { target: ['chrome100', 'firefox115', 'safari16'], assetsInlineLimit: 0, chunkSizeWarningLimit: 1500, copyPublicDir: !isSsrBuild },
  test: { include: ['test/**/*.test.ts'] },
} as never));
