// The words on the start screen and on the guides. Each guide is the app itself with another start screen,
// so a file can be opened right there. Links and pictures are written as seen from the home page.

export interface Page {
  /** The folder it lives in. Empty for the home page. */
  slug: string;
  title: string;
  desc: string;
  h1: string;
  /** A second line right below the heading. */
  sub?: string;
  lead: string;
  /** What links to it say, and the line below that. */
  nav: string;
  blurb: string;
  /** What to do with the first file that is opened there. See `starts` in main.ts. */
  start?: 'text' | 'find' | 'redact' | 'sign' | 'organize';
  body: string;
  faq: [string, string][];
}

const shot = (n: string, alt: string) => `<img class="pic" src="./shots/${n}.webp" alt="${alt}" width="880" height="550" loading="lazy" decoding="async">`;
const steps = (...l: string[]) => `<ol>${l.map((x) => `<li>${x}</li>`).join('')}</ol>`;
const list = (...l: string[]) => `<ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul>`;
const out = (u: string, t: string) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;

/** From what each of these says on its own page. Check them again before changing the date. */
const COMPARE = `<div class="tw"><table><thead><tr><th scope="col">Free online version</th><th scope="col">Edit / Change Existing Text</th><th scope="col">File stays on your device</th></tr></thead><tbody>
<tr class="us"><th scope="row">PDFed</th><td>Yes</td><td>Yes</td></tr>
<tr><th scope="row">${out('https://www.adobe.com/acrobat/online/pdf-editor.html', 'Adobe Acrobat online')}</th><td>No, part of Acrobat Pro</td><td>No, uploaded</td></tr>
<tr><th scope="row">${out('https://smallpdf.com/edit-pdf', 'Smallpdf')}</th><td>No, part of Pro</td><td>No, uploaded</td></tr>
<tr><th scope="row">${out('https://www.sejda.com/pdf-editor', 'Sejda')}</th><td>Yes, 3 tasks an hour</td><td>No, uploaded</td></tr>
<tr><th scope="row">${out('https://tools.pdf24.org/en/edit-pdf', 'PDF24')}</th><td>No, suggests converting to Word</td><td>No, uploaded</td></tr>
<tr><th scope="row">${out('https://pdfgear.com/edit-pdf', 'PDFgear')}</th><td>No, only in its desktop app</td><td>Yes</td></tr>
</tbody></table></div><p class="fine">As of December 2026.</p>`;

export const GUIDES: Page[] = [
  {
    slug: 'edit-pdf-text', nav: 'Edit text', blurb: 'Double-click a paragraph and type. Lines rewrap as you go.', start: 'text',
    title: 'Edit Text in a PDF for Free, No Sign-Up | PDFed',
    desc: 'Change the text that’s already in a PDF, free and in your browser. Click a paragraph and type. No Adobe, no account, no watermark, and your file isn’t uploaded.',
    h1: 'Edit the text in a PDF, free',
    lead: 'Click a paragraph and type. PDFed changes the words that are really in the file, instead of covering them with a white box.',
    body: `<h2>How to change text in a PDF</h2>${steps('Open your PDF with the button above, or drop it on this window.', 'Click the text you want to change. With the Select tool (<kbd>V</kbd>), double-click it.', 'Type. The paragraph rewraps as you go, the way it would in a word processor.', 'Click somewhere else to finish, then press Save.')}
${shot('text', 'A paragraph being edited in PDFed, with its font, size and color in the panel on the right')}
<h2>What happens to the font</h2><p>PDFs often carry only the letters they use. If yours has the letters you type, the new words look exactly like the old ones. If it doesn’t, PDFed uses the closest match from 35 font families that come with it, so an Arial document still looks like Arial. You can also <a href="./change-font-in-pdf/">pick another font</a> or load your own.</p>
<h2>More than fixing a typo</h2>${list('Make words bold, italic, larger or another color.', 'Change the alignment and the space between lines.', 'Move, resize or rotate a whole block of text.', 'Click an empty spot to add new text.', 'Change a name on every page at once with <a href="./find-and-replace-in-pdf/">find and replace</a>.')}`,
    faq: [
      ['Can I edit a scanned PDF?', 'Not its words. A scan is a photo of a page, and PDFed doesn’t recognize the letters in it. You can still add text on top, draw, sign, redact and rearrange the pages.'],
      ['Why did one paragraph turn into several pieces?', 'A PDF stores where letters go, not where paragraphs begin and end, so PDFed works that out from the layout. If it groups lines in a way that doesn’t suit you, turn off “Group text into paragraphs” in the View menu and edit line by line.'],
      ['Will there be a watermark?', 'No. The file you save has your changes in it and nothing from us.'],
    ],
  },
  {
    slug: 'replace-image-in-pdf', nav: 'Replace images', blurb: 'Swap, crop, resize, rotate, add or remove pictures.',
    title: 'Replace, Crop or Remove an Image in a PDF, Free | PDFed',
    desc: 'Swap a picture or logo in a PDF for another one, or crop, resize, rotate, export and delete it. Free, in your browser, with no sign-up and no upload.',
    h1: 'Replace an image in a PDF',
    lead: 'Swap an old logo or photo for a new one in the same spot. Or crop it, resize it, turn it, or take it out.',
    body: `<h2>How to replace a picture</h2>${steps('Open your PDF.', 'Click the picture. Its size and position show up in the panel on the right.', 'Choose <b>Replace…</b> there and pick the new image.', 'Adjust the size if you like, then press Save.')}
${shot('image', 'A picture selected in PDFed, with buttons to crop, replace and export it')}
<h2>Everything else you can do with it</h2>${list('<b>Crop:</b> double-click the picture and drag the edges. You can undo a crop later with Reset crop.', '<b>Resize and rotate:</b> drag the handles, or type exact numbers.', '<b>Remove:</b> select it and press Delete.', '<b>Add:</b> press <kbd>I</kbd>, or drop an image file on the page.', '<b>Export:</b> save the picture as a file of its own.', '<b>Bring forward or send back:</b> decide what lies on top of what.')}`,
    faq: [
      ['Does cropping remove the hidden part?', 'No. Cropping hides it, and someone with the file could show it again. To get rid of part of a picture for good, <a href="./redact-pdf/">use redaction</a>.'],
      ['Which image formats can I add?', 'JPEG and PNG, plus the other formats your browser can show, such as WebP.'],
      ['I clicked a picture and something else got selected.', 'Pages are often built in layers. Open the Objects panel on the right to see everything on the page from front to back, and pick the picture there.'],
    ],
  },
  {
    slug: 'change-font-in-pdf', nav: 'Change fonts', blurb: '35 font families included, or load your own.', start: 'text',
    title: 'Change the Font in a PDF Online, Free | PDFed',
    desc: 'Change the font, size, color or spacing of text in a PDF. 35 font families included, or load your own. Free, in your browser, no sign-up, nothing uploaded.',
    h1: 'Change the font in a PDF',
    lead: 'Pick a paragraph, or just a few words, and give it another font, size or color. 35 font families are ready to use.',
    body: `<h2>How to change a font</h2>${steps('Open your PDF and click into the text.', 'Select the words to change, or press <kbd>Ctrl</kbd>+<kbd>A</kbd> (<kbd>⌘</kbd>+<kbd>A</kbd> on a Mac) for the whole paragraph.', 'Choose a font in the panel on the right. Size, bold, italic, color and spacing are next to it.', 'Click somewhere else to finish, then press Save.')}
${shot('font', 'The font list in PDFed next to a selected heading')}
<h2>Which fonts are there</h2><p>Among the 35 families are look-alikes of Arial, Times New Roman, Courier New, Calibri, Cambria, Georgia, Garamond and Comic Sans. They have the same or nearly the same letter widths, so lines tend to break where they did before. Popular web fonts such as Roboto, Open Sans, Lato, Montserrat and Poppins are there too, along with a few handwriting styles.</p><p>Need a company font? Choose <b>Load a font</b> at the end of the list and pick a TrueType file from your computer. It stays in your browser like everything else.</p>
<h2>Will others see the same font?</h2><p>Yes. The letters you use are saved inside the PDF, so it looks the same on a computer that doesn’t have the font.</p>`,
    faq: [
      ['Can I find out which font a PDF uses?', 'Click the text. The panel on the right shows the font it is set in.'],
      ['Can I change the font in the whole document at once?', 'Not in one step. You can select several blocks on a page together and change them at once, one page at a time.'],
    ],
  },
  {
    slug: 'find-and-replace-in-pdf', nav: 'Find and replace', blurb: 'Change a name or date everywhere in one go.', start: 'find',
    title: 'Find and Replace Text in a PDF, Free | PDFed',
    desc: 'Replace a word, name or date everywhere in a PDF at once and keep the look of the text. Free, in your browser, no account, and the file isn’t uploaded.',
    h1: 'Find and replace in a PDF',
    lead: 'A new company name, another year, a misspelled client. Change it on every page at once, and keep the look of the text around it.',
    body: `<h2>How to replace text everywhere</h2>${steps('Open your PDF. The find bar opens with it. Later you can get it back with <kbd>Ctrl</kbd>+<kbd>H</kbd> (<kbd>⌥</kbd>+<kbd>⌘</kbd>+<kbd>F</kbd> on a Mac).', 'Type what to look for. PDFed counts the matches and marks them on the page.', 'Type what should be there instead.', 'Choose <b>Replace</b> to go one by one, or <b>Replace all</b> for the whole document.', 'Look through the pages, then press Save.')}
${shot('find', 'The find and replace bar in PDFed with matches marked on the page')}
<h2>Good to know</h2>${list('<b>Aa</b> matches capitals, and <b>W</b> finds whole words only, so “art” doesn’t turn up in “start”.', 'If a longer word pushes a line too far, the paragraph rewraps.', 'One undo takes back a whole Replace all.', 'Text in scans and pictures can’t be found, because it isn’t text to the computer.')}
<h2>Taking something out instead?</h2><p>The find bar can also mark every match for <a href="./redact-pdf/">redaction</a>, which is the safer choice for account numbers and names that nobody should see.</p>`,
    faq: [
      ['Why is a word I can see not found?', 'It’s probably part of a picture or a scan, or drawn as shapes. Try selecting it with the text selection tool (<kbd>X</kbd>). If you can’t, it isn’t text.'],
      ['Can it replace text in several files?', 'Each file on its own. You can have several open in tabs.'],
    ],
  },
  {
    slug: 'redact-pdf', nav: 'Redact', blurb: 'Take text and pictures out for good.', start: 'redact',
    title: 'Redact a PDF for Free, Offline, No Sign-Up | PDFed',
    desc: 'Black out a PDF and really remove what’s underneath: text, parts of pictures, comments and form answers. Free, no account, and the file never leaves your computer.',
    h1: 'Redact a PDF without uploading it',
    lead: 'A black box over text only hides it. PDFed removes the letters and pixels underneath, and it does that on your computer, so the confidential file isn’t sent to anyone.',
    body: `<h2>How to redact a PDF</h2>${steps('Open your PDF. The redaction tool is already picked (<kbd>M</kbd>).', 'Drag across text, or draw a box over anything else. Marks only show what will go.', 'For a name that comes up often, press <kbd>Ctrl</kbd>+<kbd>F</kbd> (<kbd>⌘</kbd>+<kbd>F</kbd> on a Mac), search for it, open the replace options and choose <b>Mark all matches for redaction</b>.', 'Choose the red <b>Remove</b> button in the panel, or <b>Apply redactions…</b> in the Tools menu.', 'Save the result under a new name, and keep the original somewhere safe if you need it.')}
${shot('redact', 'Lines of text marked for redaction in PDFed')}
<h2>What is removed</h2>${list('The letters under a mark, so they can’t be selected, copied or searched.', 'The part of a picture under a mark, pixel by pixel. This works on scans too.', 'Shapes, comments, links and form answers under a mark.')}
<h2>What isn’t</h2><p>Bookmarks, attachments and other pages that mention the same thing stay as they are. Check them, and look at <b>Document properties…</b> in the File menu for a title or author that shouldn’t be there.</p>
<h2>Test it yourself</h2><p>Open the saved file in any PDF program, select the whole page, copy it and paste it into a text editor. What you redacted shouldn’t be there. It’s a good habit with any redaction tool.</p>`,
    faq: [
      ['Is hiding or cropping the same as redacting?', 'No. A crop, a hidden object, or a box drawn on top leaves the content in the file. Only marks that have been applied remove it.'],
      ['Can I undo a redaction?', 'Yes, until you close the file. After that, not from the saved copy.'],
    ],
  },
  {
    slug: 'sign-pdf', nav: 'Sign', blurb: 'Draw, type or photograph your signature.', start: 'sign',
    title: 'Sign a PDF for Free, No Sign-Up, No Upload | PDFed',
    desc: 'Draw, type or load a picture of your signature and put it on a PDF. Free, no account, no watermark. The document and your signature stay on your device.',
    h1: 'Sign a PDF for free',
    lead: 'Draw your signature, type it, or use a photo of it. Then click where it should go. Neither the contract nor your signature leaves your device.',
    body: `<h2>How to sign a PDF</h2>${steps('Open your PDF. The signature tool is already picked (<kbd>G</kbd>).', 'Choose <b>New signature…</b> and draw it, type it, or load a picture of your signature on white paper.', 'Click the page where it should go. Move it or resize it if you need to.', 'Add today’s date from the same panel, then press Save.')}
${shot('sign', 'A signature placed on a page in PDFed')}
<h2>Next time it’s one click</h2><p>PDFed can keep your signature in this browser, if you leave that box ticked. You can delete it whenever you like. On a phone or tablet, sign with a finger or a pen.</p>
<h2>Forms to fill in first?</h2><p>If the PDF has form fields, click one and type. Boxes, choices and lists work too. When it’s all filled in, <b>Make form permanent…</b> in the Tools menu turns the answers into part of the page.</p>`,
    faq: [
      ['Is this legally binding?', 'Many everyday documents accept a picture of a signature, but it depends on the document and on where you are. Ask whoever needs it if you aren’t sure. PDFed adds a picture of your signature. It doesn’t add a digital certificate that proves who signed.'],
      ['Can I ask someone else to sign?', 'PDFed doesn’t send files around. Send them the PDF, and they can open it here and sign it themselves.'],
      ['The PDF is already digitally signed. Can I edit it?', 'Yes, but saving a change makes the existing digital signature invalid. PDFed tells you when you open such a file.'],
    ],
  },
  {
    slug: 'organize-pdf-pages', nav: 'Organize pages', blurb: 'Reorder, rotate, merge, split, extract and delete.', start: 'organize',
    title: 'Reorder, Merge, Split and Delete PDF Pages, Free | PDFed',
    desc: 'See all pages side by side and drag them into order. Rotate, delete, extract, merge and split PDF pages for free in your browser. No sign-up, no upload.',
    h1: 'Organize the pages of a PDF',
    lead: 'See all pages side by side and drag them into order. Rotate them, delete them, add pages from another PDF, or split one file into several.',
    body: `<h2>How to rearrange pages</h2>${steps('Open your PDF. The pages show up side by side.', 'Drag a page to its new place. To pick several, hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on a Mac) and click, or click the first and hold <kbd>Shift</kbd> for the last.', 'Use the buttons above the pages to rotate, duplicate, extract or delete them.', 'Press Save.')}
${shot('organize', 'All pages of a document side by side in PDFed')}
<h2>Merge PDFs</h2><p>Open the first file, then choose <b>Insert pages from another PDF…</b> in the Page menu. Do it again for the next one, and drag the pages into order if you need to.</p>
<h2>Split a PDF</h2><p>Choose <b>Split into several files…</b> in the Page menu, and say how many pages go into each file or which pages belong together. To take out just a few, select them and choose <b>Extract</b>.</p>
<h2>Finish it off</h2>${list('Page numbers, headers, footers and watermarks, on all pages or some of them.', 'Bates numbers for legal documents.', 'Blank pages, and pages made from pictures.', 'A smaller copy for sending by email.')}`,
    faq: [
      ['How large can a file be?', 'There’s no fixed limit. It depends on the memory of your device, because the work happens there.'],
      ['Do links and form fields survive?', 'When you move pages around in a file, yes. Links to a page that you delete have nowhere to go any more.'],
    ],
  },
  {
    slug: 'offline-pdf-editor', nav: 'Work offline', blurb: 'Open it once, then use it without a connection.',
    title: 'Offline PDF Editor for Windows, Mac, Linux, Chromebook | PDFed',
    desc: 'A free PDF editor that keeps working without internet. Open it once in your browser, or install it like an app on Windows, Mac, Linux, Chromebook, iPad or Android.',
    h1: 'A PDF editor that works offline',
    lead: 'Open PDFed once while you’re online. After that it works on a plane, in a basement, or with the Wi-Fi off. There’s nothing to download first.',
    body: `<h2>How that works</h2><p>On your first visit, your browser keeps a copy of the whole editor, about 4 MB as it’s sent. From then on it can start from that copy. Your PDFs were never sent anywhere to begin with, so nothing is missing when the connection is.</p>
<h2>Install it like an app</h2><p>You don’t have to, but it gives you an icon and a window of its own.</p>${list('<b>Windows, Mac, Linux and Chromebook:</b> in Chrome or Edge, choose the install icon at the end of the address bar.', '<b>Mac with Safari:</b> choose Add to Dock in the File menu.', '<b>iPhone and iPad:</b> tap Share in Safari, then Add to Home Screen.', '<b>Android:</b> open the browser’s menu and choose Install app or Add to Home screen.')}
<h2>Going somewhere without internet?</h2><p>The most used fonts are kept from the start. The others are fetched when a document needs them. To have all of them with you, choose <b>Get all fonts for offline use</b> in the Help menu before you leave.</p>
<h2>What it runs on</h2><p>Current versions of Chrome, Edge, Firefox and Safari, on a computer, a tablet or a phone. On a computer with Chrome or Edge, Save can write straight to the file you opened. Other browsers save a new copy to your downloads.</p>`,
    faq: [
      ['Do I get updates?', 'Yes. When you open PDFed with a connection, it fetches the newest version by itself.'],
      ['What if the browser closes while I’m working?', 'Unsaved changes are kept in your browser as you go. Open PDFed again and it offers to recover them. You can turn this off in the File menu.'],
      ['Can it be removed again?', 'Uninstall it like any other app, or clear the data of pdfed.net in your browser’s settings.'],
    ],
  },
  {
    slug: 'private-pdf-editor', nav: 'Private by design', blurb: 'How it works, and how to check it yourself.',
    title: 'Private PDF Editor: Edit PDFs Without Uploading | PDFed',
    desc: 'PDFed edits PDFs on your own device. No upload, no account, no tracking. See how it works, and check it yourself in a minute by turning off your internet.',
    h1: 'Edit PDFs without uploading them',
    lead: 'Contracts, bank statements, medical letters: most online editors want a copy before you can start. PDFed doesn’t, and you can check that yourself.',
    body: `<h2>Check it in one minute</h2>${steps('Open this page and wait a few seconds.', 'Turn off your Wi-Fi, or unplug the cable.', 'Open a PDF, change something and save it.')}<p>It all works, because the editing happens on your device. If you like looking under the hood, open your browser’s developer tools (<kbd>F12</kbd>), choose Network, and watch while you open and edit a file. You’ll see parts of the editor load, such as fonts. Your PDF doesn’t go out.</p>
<h2>How it works</h2><p>PDFed is a set of plain files on a web host. There is no server of ours that could take your document. When you open a PDF, your browser reads it from your disk into its own memory, and the editor changes it there. Saving writes it back to your disk.</p><p>The page also carries a rule, a Content Security Policy, that tells your browser to refuse connections to any other site. The ${out('https://github.com/ethanpil/pdfed.net', 'source code is on GitHub')} for anyone who wants to read it.</p>
<h2>What is kept, and where</h2>${list('<b>Recent files, unsaved changes and saved signatures</b> are kept in your browser, on your device, so you can get back to them. On a shared computer, turn off “Remember files in this browser” in the File menu, and untick “Keep it in this browser” when you make a signature.', '<b>Settings</b> such as the light theme are kept there too.', '<b>Nothing about you:</b> no account, no cookies, no ads.')}
<p>The site is hosted on GitHub Pages and delivered through Cloudflare. Like any web host, they see that your browser asked for the page. They don’t see your documents.</p>
<h2>Cloudflare’s analytics</h2><p>Cloudflare Web Analytics is turned on for this site. It’s made to count page visits and measure how fast pages load. ${out('https://developers.cloudflare.com/web-analytics/about/', 'Cloudflare says')} it doesn’t collect personal data, and it doesn’t use cookies.</p><p>Right now it doesn’t get that far. Its script comes from another site, so the rule described above makes your browser refuse it. If your developer tools are open, you may see that one blocked request, to <b>static.cloudflareinsights.com</b>. Cloudflare can still count the pages it delivers, as any web host can. Your documents are never part of it.</p>`,
    faq: [
      ['How can it be free, then?', 'Your own computer does the work, so there are no servers to pay for.'],
      ['Is a PDF I redact here safe to send?', 'Applied redactions remove what is under them. Read <a href="./redact-pdf/">how redaction works</a> for what it covers and a quick way to test the result.'],
      ['What about password-protected PDFs?', 'Enter the password to open them. The copy you save has no password, so keep it somewhere safe.'],
    ],
  },
  {
    slug: 'adobe-acrobat-alternative', nav: 'Instead of Acrobat', blurb: 'What PDFed can do in its place, and what it can’t.',
    title: 'Free Adobe Acrobat Alternative in Your Browser | PDFed',
    desc: 'Edit PDF text, images and pages without Adobe or a subscription. An honest look at what PDFed does for free in your browser, and when you still need Acrobat.',
    h1: 'A free alternative to Adobe Acrobat',
    lead: 'If you need to change a PDF now and then, you may not need a subscription. PDFed does the everyday work in your browser, for free.',
    body: `<h2>What you can do without Acrobat</h2>${list('<a href="./edit-pdf-text/">Change existing text</a>, with rewrapping paragraphs and <a href="./change-font-in-pdf/">other fonts</a>', '<a href="./replace-image-in-pdf/">Replace, crop and move images</a>, and edit shapes', '<a href="./organize-pdf-pages/">Reorder, merge, split and rotate pages</a>', '<a href="./redact-pdf/">Redact</a> so that the content is really gone', '<a href="./sign-pdf/">Sign</a> and fill in forms', 'Comment with highlights, notes, callouts and stamps', 'Add headers, footers, watermarks and Bates numbers', 'Show, hide and add PDF layers')}
${shot('text', 'Editing a paragraph in PDFed')}
<h2>When you still need Acrobat</h2><p>PDFed doesn’t do these, so use Acrobat or another program for them:</p>${list('Text recognition (OCR) for scans', 'Making new fillable forms, or running scripts inside forms', 'Digital signatures with a certificate, and sending documents out for signing', 'Converting to Word or Excel', 'Setting a password on a PDF')}
<h2>How other free online editors compare</h2>${COMPARE}`,
    faq: [
      ['Do I need to install anything?', 'No. It runs in the browser. If you’d like an icon and a window of its own, you can <a href="./offline-pdf-editor/">install it as an app</a>.'],
      ['Will my file still open in Acrobat?', 'Yes. PDFed saves regular PDFs.'],
      ['Is it connected to Adobe?', 'No. PDFed is an independent project. Adobe and Acrobat are trademarks of Adobe.'],
    ],
  },
];

export const HOME: Page = {
  slug: '', nav: 'Home', blurb: '',
  title: 'Free PDF Editor in Your Browser: No Sign-Up, No Upload | PDFed',
  desc: 'Edit PDFs for free, right in your browser. Change text, swap images, sign, redact and rearrange pages. No sign-up, no watermark, and files never leave your computer.',
  h1: 'Edit PDF files in your browser',
  sub: 'Completely Free &amp; Private',
  lead: 'No sign-up, no watermark, and nothing is ever sent to a remote server. PDFed can change text, move objects, swap images, draw, comment, rearrange pages and a lot more!',
  body: `<section><h2>What would you like to do?</h2><h3 class="small">Quick Guides</h3><nav class="guides" aria-label="Quick Guides">${GUIDES.map((g) => `<a href="./${g.slug}/"><b>${g.nav}</b><span>${g.blurb}</span></a>`).join('')}</nav>
<p>It also fills in forms, adds comments, stamps and callouts, draws shapes, shows and hides PDF layers, turns pictures into a PDF, and adds page numbers, headers, watermarks and Bates numbers.</p></section>
<section><h2>Your files stay with you</h2><p>When you open a PDF with PDFed, your browser reads it straight from your disk. The editing happens on your own device, and there is no server of ours that could keep a copy. No account, no cookies, no tracking.</p><p>You don’t have to take our word for it. Wait a few seconds after this page has loaded, turn off your Wi-Fi, and then select your PDF file and start editing. <a href="./private-pdf-editor/">Here’s how it works</a>.</p></section>
<section><h2>Compare PDFed</h2>${COMPARE}</section>`,
  faq: [
    ['Is it really free?', 'Yes. There is no paid version, no trial and no watermark. Your computer does all the work, so there are no servers to pay for. We never see the content or even the name of your file.'],
    ['Do I have to install something?', 'No, just open this page. It works in current versions of Chrome, Edge, Firefox and Safari on Windows, Mac, Linux, Chromebooks, tablets and phones. If you like, you can <a href="./offline-pdf-editor/">install it as an app and use it offline</a>.'],
    ['Does saving overwrite my original?', 'In Chrome and Edge on a computer, Save can write to the file you opened, and Save as… makes a new one. Other browsers download a new copy, and the original stays as it was.'],
    ['Can I edit a scanned PDF?', 'You can add text, draw, sign, redact and move pages around. The words in a scan can’t be retyped, because a scan is a picture and PDFed has no text recognition.'],
    ['Does it work on mobile devices?', 'Yes, the interface adjusts to various screen sizes. It’s optimal on desktops because all of the tools are visible and match other common applications. On mobile it’s all there as well, but you will need to find the tools you need within the menus.'],
    ['What else can’t it do?', 'It doesn’t convert to Word, make new fillable forms, set passwords or sign with a digital certificate. <a href="./adobe-acrobat-alternative/">See when you still need Acrobat</a>.'],
    ['I’m skeptical! Why is this free and too good to be true?', 'I had spare tokens on Claude and built the browser-based PDF editing tool that I always wanted. It’s hosted free on GitHub and Cloudflare. It cost me nothing to make or run, and I find it extremely useful for my PDF editing needs. I no longer have to run any PDF software on my computer and thought other people might benefit as well.'],
  ],
};
