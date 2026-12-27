# pdfed.net

A full PDF editor that runs entirely in your browser. Open a PDF, change what's on the page, save it. Files are never uploaded: there is no server, no account and no tracking, and after the first visit it works offline.

**Open it: https://pdfed.net**

## What it does

- **Text**: double-click a paragraph and type. Lines rewrap as you go, in the PDF's own font where it has the letters you need and a close match where it doesn't. Change font, size, color, alignment and spacing, or add new text.
- **Fonts**: 35 families come with the app, among them look-alikes of Arial, Times New Roman, Courier New, Calibri, Cambria, Georgia, Garamond and Comic Sans. You can also load your own TrueType fonts.
- **Nothing lost**: unsaved work can be recovered after a crash or a closed tab, and recent files are one click away. Both stay in your browser and can be turned off.
- **Headers, footers, watermarks and Bates numbers**: on all pages or some, and off again, including those other programs have marked as such.
- **Files in and out**: organize all pages side by side, move, rotate and extract them, split a PDF into several, make one from images, or save a smaller copy with leaner pictures.
- **Comments with words**: text boxes, callouts that point at things, and stamps, ready-made or your own.
- **Precise layout**: align, space evenly, group and split objects, with rulers, guides and snapping.
- **Find and replace**: across the whole document, keeping the look of the text, or mark every match for redaction.
- **Signatures**: draw, type or load a picture of yours, keep it in the browser, and click to sign or fill a form's signature box.
- **Redaction**: mark text or areas, then remove what is under them for good: letters, pixels, parts of shapes, comments and form answers.
- **Images**: add, replace, move, resize, rotate, crop, delete and export as a file of its own. Turn anything with the round handle, or type an exact angle. A crop can be undone later with *Reset crop*.
- **Shapes**: draw boxes, ellipses, lines, arrows and freehand strokes. Resize them and change their fill, line and opacity, including shapes that were already in the PDF.
- **Order and layers**: bring objects forward or send them back with buttons, shortcuts or by dragging in the Objects panel. Show, hide, add and assign PDF layers. Hide single objects with the eye in the Objects panel.
- **Phones and tablets**: everything works with fingers or a pen. Phones get a layout of their own, with the tools at the bottom and panels that come up from below. Two fingers zoom, holding still brings up a menu, and pages and objects can be dragged into order.
- **Reading**: select text across pages to copy or mark it, without editing anything.
- **Forms**: fill in text fields, check boxes, choices and lists, clear them, or make the answers a permanent part of the page.
- **Comments**: highlight, underline, strike through, and sticky notes.
- **Pages**: reorder, rotate, delete, duplicate, insert, crop, number, merge from other PDFs, and extract.
- Undo and redo, find, tabs, snapping, zoom, keyboard shortcuts (Help menu), dark and light themes.

## Good to know

- Cropping or hiding an object doesn't remove it from the file, and others can show it again. Don't use a crop, the eye, or a box drawn on top to hide something confidential.
- Forms can be filled in but not made. Totals that a form adds up by itself work; other scripts in a form don't run.
- Certificate signatures and text recognition for scans are not included.
- Saving a changed PDF makes any digital signature in it invalid. Copies saved from a password-protected PDF have no password.

## Development

Needs Node 22 or later.

```
npm install
npm run dev      # start a local server
npm test         # engine tests
npm run build    # write the site to dist/
npm run e2e      # drive the built site in a browser (needs Playwright)
```

`test/corpus.sh <folder>` opens every PDF in a folder, moves, edits and saves it, and reports any page that looks different afterwards.

| Folder | What's there |
| --- | --- |
| `src/core` | The editing engine: reads and writes PDF structure, page contents, text layout and fonts |
| `src/worker.ts` | Runs the engine off the main thread so the page stays responsive |
| `src/app` | The interface, in plain TypeScript with no framework |
| `site` | The words on the start screen and the guides, and what search engines get to see |
| `public` | Bundled fonts, icons, screenshots and the sample document |

## Start screen and guides

`site/pages.ts` holds the text of the start screen and of each guide, such as `/edit-pdf-text/`. A guide is the same app with another start screen, and the build adds it to the links and the sitemap. To take the screenshots, icons and share image again after the interface has changed, run `npm run build && node site/shots.mjs`, then build once more.

The address `https://pdfed.net/` is set in `site/build.ts`, `public/robots.txt` and `public/404.html`. Change it there if you host a copy somewhere else.

## Publishing

Every push to `main` tests, builds and publishes the site through `.github/workflows/deploy.yml`. It needs one setting, once: **Settings > Pages > Source: GitHub Actions**. The build uses relative addresses, so it also works from any folder on any static host.

## Credits

- [PDFium](https://pdfium.googlesource.com/pdfium/) draws the pages, through the WebAssembly build from [EmbedPDF](https://github.com/embedpdf/embed-pdf-viewer).
- [fflate](https://github.com/101arrowz/fflate) handles compression.
- The bundled fonts are open licensed; see `public/fonts/OFL.txt`.

## License

[MIT](LICENSE). The bundled fonts, PDFium and fflate have licenses of their own. Found a bug? [Report it](https://github.com/ethanpil/pdfed.net/issues).
