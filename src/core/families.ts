// The fonts that come with the app: how they are called, which styles there
// are, and which fonts in a PDF they stand in for.
type Group = 'Sans serif' | 'Serif' | 'Fixed width' | 'Handwriting' | 'Headlines';
export type Family = { key: string; label: string; group: Group; /** b, i and z: bold, italic, both. */ has: string; like?: RegExp };
const f = (key: string, label: string, group: Group, like?: RegExp, has = 'biz'): Family => ({ key, label, group, has, like });
export const FAMILY_LIST: Family[] = [
  f('arimo', 'Arimo (Arial, Helvetica)', 'Sans serif'), f('narrow', 'Archivo Narrow (Arial Narrow)', 'Sans serif', /arial ?narrow|archivo ?narrow|helvetica.*(cond|narrow)/),
  f('humanist', 'Humanist (Calibri)', 'Sans serif', /calibri|carlito|humanist/), f('inter', 'Inter', 'Sans serif', /^inter\b/), f('lato', 'Lato', 'Sans serif', /^lato/),
  f('montserrat', 'Montserrat (Gotham)', 'Sans serif', /montserrat|gotham|proxima/), f('notosans', 'Noto Sans', 'Sans serif', /noto ?sans(?! ?mono)/), f('nunito', 'Nunito', 'Sans serif', /nunito/),
  f('opensans', 'Open Sans (Segoe UI, Verdana)', 'Sans serif', /open ?sans|segoe|verdana|tahoma/), f('poppins', 'Poppins (Futura, Century Gothic)', 'Sans serif', /poppins|futura|century ?gothic|avant ?garde/),
  f('ptsans', 'PT Sans', 'Sans serif', /pt ?sans/), f('raleway', 'Raleway', 'Sans serif', /raleway/), f('robotocondensed', 'Roboto Condensed', 'Sans serif', /roboto ?condensed/),
  f('roboto', 'Roboto', 'Sans serif', /roboto(?! ?(mono|slab|cond|serif))/), f('sourcesans', 'Source Sans (Myriad)', 'Sans serif', /source ?sans|myriad/),
  f('tinos', 'Tinos (Times New Roman)', 'Serif'), f('caladea', 'Caladea (Cambria)', 'Serif', /cambria|caladea/), f('garamond', 'EB Garamond (Garamond)', 'Serif', /garamond/), f('gelasio', 'Gelasio (Georgia)', 'Serif', /georgia|gelasio/),
  f('baskerville', 'Libre Baskerville (Baskerville)', 'Serif', /baskerville/), f('lora', 'Lora', 'Serif', /^lora/), f('playfair', 'Playfair Display (Didot, Bodoni)', 'Serif', /playfair|didot|bodoni/), f('ptserif', 'PT Serif', 'Serif', /pt ?serif/),
  f('robotoslab', 'Roboto Slab (Rockwell)', 'Serif', /roboto ?slab|rockwell/, 'b'),
  f('cousine', 'Cousine (Courier New)', 'Fixed width'), f('robotomono', 'Roboto Mono (Consolas)', 'Fixed width', /roboto ?mono|consolas/),
  f('comic', 'Comic Neue (Comic Sans)', 'Handwriting', /comic/), f('caveat', 'Caveat', 'Handwriting', /caveat/, 'b'), f('dancing', 'Dancing Script', 'Handwriting', /dancing/, 'b'), f('greatvibes', 'Great Vibes', 'Handwriting', /great ?vibes/, ''),
  f('pacifico', 'Pacifico', 'Handwriting', /pacifico/, ''), f('sacramento', 'Sacramento', 'Handwriting', /sacramento/, ''),
  f('anton', 'Anton (Impact)', 'Headlines', /^anton|impact/, ''), f('bebas', 'Bebas Neue', 'Headlines', /bebas/, ''), f('oswald', 'Oswald', 'Headlines', /oswald/, 'b'),
];
const byKey = new Map(FAMILY_LIST.map((x) => [x.key, x]));
export const familyOf = (key: string) => byKey.get(key.split('-')[0]);
/** The bundled family that a font in a PDF is most like, going by its name. */
export const likeName = (name: string) => { const n = name.replace(/^[A-Z]{6}\+/, '').replace(/[_-]/g, ' ').toLowerCase(); return FAMILY_LIST.find((x) => x.like?.test(n) || x.like?.test(n.replace(/ /g, '')))?.key; };
/** The family that is always there and closest to another one. */
export const plainer = (f: Family) => (f.group === 'Serif' ? 'tinos' : f.group === 'Fixed width' ? 'cousine' : 'arimo');
/** The file for a family in a style, or the closest one it has. */
export const faceKey = (family: string, bold: boolean, italic: boolean) => {
  if (family.startsWith('user:')) return family;
  const has = byKey.get(family)?.has ?? 'biz';
  return `${family}-${bold && italic && has.includes('z') ? 'bolditalic' : bold && has.includes('b') ? 'bold' : italic && has.includes('i') ? 'italic' : 'regular'}`;
};
export const allFaces = () => FAMILY_LIST.flatMap((x) => [...new Set([[false, false], [true, false], [false, true], [true, true]].map(([b, i]) => faceKey(x.key, b, i)))]);
