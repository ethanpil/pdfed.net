// Puts the words from pages.ts into the page while it is built, and writes the guides, sitemap and descriptions for search engines.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { REPO } from '../src/repo';
import { GUIDES, HOME, type Page } from './pages';

const SITE = 'https://pdfed.net/';
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const OPEN = 'M2.500 16V4.500h5l1.500 2h7V9M2.500 16 5 9h13l-2.500 7z';
const GITHUB = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z';
const icon = (d: string, box = 20) => `<svg viewBox="0 0 ${box} ${box}" class="ic" aria-hidden="true"><path d="${d}"/></svg>`;

const about = (p: Page) => {
  const url = SITE + (p.slug && `${p.slug}/`);
  const app = { '@type': 'WebApplication', '@id': `${SITE}#app`, name: 'PDFed', url: SITE, description: HOME.desc, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', browserRequirements: 'Needs JavaScript and WebAssembly', isAccessibleForFree: true, license: `${REPO}/blob/main/LICENSE`, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, image: `${SITE}og.png`, screenshot: `${SITE}shots/text.webp`, featureList: GUIDES.slice(0, 8).map((g) => g.nav), sameAs: [REPO] };
  return { '@context': 'https://schema.org', '@graph': p.slug
    ? [{ '@type': 'WebPage', name: p.h1, url, description: p.desc, inLanguage: 'en', isPartOf: { '@id': `${SITE}#site` }, about: { '@id': `${SITE}#app` } }, { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'PDFed', item: SITE }, { '@type': 'ListItem', position: 2, name: p.nav, item: url }] }]
    : [{ '@type': 'WebSite', '@id': `${SITE}#site`, name: 'PDFed', alternateName: ['PDFed.net', 'pdfed.net'], url: SITE, inLanguage: 'en' }, app] };
};
const head = (p: Page) => {
  const url = SITE + (p.slug && `${p.slug}/`), title = attr(p.title), desc = attr(p.desc);
  return `<title>${title}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="PDFed"><meta property="og:url" content="${url}">
<meta property="og:title" content="${attr(p.slug ? p.h1 : 'PDFed: edit PDF files in your browser, free and private')}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${SITE}og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="The PDFed editor with a paragraph being edited">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(about(p)).replace(/</g, '\\u003c')}</script>`;
};
const button = (what: string, label: string) => `<button type="button" class="b" data-do="${what}">${label}</button>`;
const words = (p: Page) => `<div class="wel${p.slug ? ' guide' : ''}">${p.slug ? '<p class="crumb"><a href="./">PDFed home</a></p>' : ''}<h1>${p.h1}</h1>${p.sub ? `<h2>${p.sub}</h2>` : ''}<p>${p.lead}</p>
${p.slug ? '' : `<a class="src" href="${REPO}" target="_blank" rel="noopener noreferrer">${icon(GITHUB, 16)}PDFed on GitHub</a>`}
<noscript><p>PDFed runs in your browser and needs JavaScript. Turn it on for this page to open a file.</p></noscript>
<button type="button" class="zone" data-do="open">${icon(OPEN)}<b>Open a PDF</b><span>or drop one anywhere on this window</span></button>
<div class="alt">${p.slug ? '' : button('images', 'PDF from images') + button('blank', 'New blank document')}${button('sample', 'Try the sample')}</div></div>
<div class="about">${p.body}<section class="faq"><h2>Questions</h2>${p.faq.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join('')}</section>
<footer><nav aria-label="All pages">${[HOME, ...GUIDES].filter((g) => g !== p).map((g) => `<a href="./${g.slug && `${g.slug}/`}">${g.nav}</a>`).join('')}<a href="${REPO}" target="_blank" rel="noopener noreferrer">GitHub</a></nav></footer></div>`;

/** The page with these words in it. What it refers to is one folder up from a guide. */
const fill = (html: string, p: Page) => {
  const put = (name: string, s: string) => { const all = html.replace(new RegExp(`<!--${name}-->[^]*<!--/${name}-->`), () => `<!--${name}-->${s}<!--/${name}-->`); if (all === html && !html.includes(s)) throw new Error(`No place for the ${name} in index.html`); html = all; };
  put('head', head(p)); put('words', words(p));
  html = html.replace(/<div id="welcome"[^>]*>/, `<div id="welcome" tabindex="-1"${p.start ? ` data-start="${p.start}"` : ''}>`);
  return p.slug ? html.replace(/(href|src)="\.\//g, '$1="../') : html;
};

export const site = (): Plugin => ({
  name: 'site',
  transformIndexHtml: { order: 'post', handler: (html, ctx) => fill(html, GUIDES.find((g) => ctx.originalUrl?.split('?')[0] === `/${g.slug}/`) ?? HOME) },
  writeBundle({ dir }) {
    const html = readFileSync(`${dir}/index.html`, 'utf8');
    for (const g of GUIDES) { mkdirSync(`${dir}/${g.slug}`, { recursive: true }); writeFileSync(`${dir}/${g.slug}/index.html`, fill(html, g)); }
    // The address is only known here, for search engines. Everything else is relative.
    writeFileSync(`${dir}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', ...GUIDES.map((g) => `${g.slug}/`)].map((u) => `<url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  },
});
