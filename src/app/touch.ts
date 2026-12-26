// Fingers. One scrolls the page, taps on things and drags what is selected, or
// works the tool in hand. Holding still brings up the menu. Two zoom and move
// the view, whatever the tool. A pen works like a mouse.
import { app, emit } from './app';
import { $ } from './dom';
import { endBox, open as box } from './notes';
import { crop, fingers, grab, keepCaret, keysUp, openAt, overlay, setZoom, text, twice } from './view';

const scroll = $('#scroll'), content = $('#content');
/** Tools that are dragged across the page. The others only need a tap, so the page can be scrolled with them. */
const DRAGGED = /^(rect|ellipse|line|arrow|ink|highlight|underline|strike|redact|freetext|callout|read|crop)$/;
const HOLD = 480, SLOP = 9;
type At = { clientX: number; clientY: number };
type One = { id: number; x: number; y: number; target: Element; down: PointerEvent; /** Just touched, moving or resizing what's selected, in the hands of a tool, or over with the finger still there. */ is: 'new' | 'move' | 'tool' | 'held'; timer: number };
let one: One | null = null;
let two: { d: number; /** The middle now. */ m: [number, number]; /** What was under it, in pixels of the content. */ at: [number, number]; s: number } | null = null;
/** Fingers whose action was called off. */
const dead = new Set<number>();
/** Whether a pen is on the page. It works like a mouse, so the browser mustn't scroll with it, and the hand resting next to it doesn't count. */
let pen = false;
/** What last touched the window. */
let by = '';
/** Fingers on the page. Others can rest on the toolbar meanwhile. */
const down = new Set<number>();

/** Fields and buttons over the page take care of themselves. */
const control = (t: Element) => !!t.closest('input,select,textarea,button');
const forTool = (t: Element) => !box && (!!crop || t.hasAttribute('data-g') || t.hasAttribute('data-tip') || t.hasAttribute('data-tc') || (DRAGGED.test(app.tool) && !text));
/** What is selected, or a handle of it. While words are typed into a box, a finger only moves the page or ends that. */
const held = (t: Element) => !box && (t.hasAttribute('data-mv') || t.hasAttribute('data-h'));
const drop = () => { if (one) clearTimeout(one.timer); one = null; };
const fire = (type: string, id: number, on: Element, t: At) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: 'touch', isPrimary: true, button: type === 'pointercancel' ? -1 : 0, buttons: type === 'pointerdown' ? 1 : 0, clientX: t.clientX, clientY: t.clientY, shiftKey: type === 'pointerdown' && app.more }));
const stop = (e: Event) => { if (e.cancelable) e.preventDefault(); };
/** Whatever the finger had begun wasn't meant. */
const callOff = (t: At) => { if (one && (one.is === 'tool' || one.is === 'move')) { dead.add(one.id); fire('pointercancel', one.id, scroll, t); } drop(); };
/** Ends the box being typed in. True if that took the view back to how it was before, as something else is under the finger then. */
const leave = () => { const z = app.cur?.zoom; return endBox() && app.cur?.zoom !== z; };

// This comes before anything else hears of the finger, as handles are larger for one.
window.addEventListener('pointerdown', (e) => { if (e.isTrusted) { dead.delete(e.pointerId); by = e.pointerType; } }, true);
const kind = (v: boolean) => { clearTimeout(turn); turn = 0; if (v === fingers()) return; document.body.classList.toggle('touch', v); overlay(); emit('content'); }; // rows in the lists have another height
if (matchMedia('(pointer:coarse)').matches) document.body.classList.add('touch');
// A pen is used in turn with fingers, and the page mustn't jump each time it comes near.
window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && !e.buttons) kind(false); }, true);
// Not before the tap has done its work, as buttons move when they get larger.
let turn = 0;
window.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' && !fingers()) { clearTimeout(turn); turn = window.setTimeout(() => kind(true), 400); } }, true);
window.addEventListener('click', () => { if (turn && !fingers()) { clearTimeout(turn); turn = window.setTimeout(() => kind(true)); } }, true);

scroll.addEventListener('pointerdown', (e) => {
  // The hand often comes down before the pen, and what it did until then doesn't count either.
  if (e.pointerType === 'pen' && !control(e.target as Element)) { pen = true; if (two) pinched(); callOff(e); }
  if (e.pointerType !== 'touch' || !e.isTrusted) return;
  down.add(e.pointerId);
  if (down.size > 1 || pen) { e.stopPropagation(); return; }
  const t = e.target as Element;
  drop();
  if (control(t) || !app.cur) return;
  const me: One = (one = { id: e.pointerId, x: e.clientX, y: e.clientY, target: t, down: e, is: forTool(t) ? 'tool' : 'new', timer: 0 });
  if (me.is === 'tool') return;
  // What a finger means shows once it moves or lets go.
  e.stopPropagation();
  me.timer = window.setTimeout(() => {
    if (one !== me || me.is !== 'new') return;
    me.is = 'held';
    navigator.vibrate?.(12);
    if (leave()) return;
    (t.isConnected ? t : scroll).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: me.x, clientY: me.y }));
  }, HOLD);
}, true);
for (const n of ['pointerup', 'pointercancel'] as const) window.addEventListener(n, (e) => { if (!e.isTrusted) return; down.delete(e.pointerId); if (e.pointerType === 'pen') pen = false; }, true);
/** Nothing more comes of a finger that has been called off, except that it's gone. */
for (const n of ['pointermove', 'pointerup'] as const) window.addEventListener(n, (e) => {
  if (!e.isTrusted || !dead.has(e.pointerId)) return;
  e.stopImmediatePropagation();
  if (n === 'pointerup') { dead.delete(e.pointerId); fire('pointercancel', e.pointerId, scroll, e); }
}, true);
/** The browser brings up its own menu in some places when a finger is held. */
scroll.addEventListener('contextmenu', (e) => { if (e.isTrusted && by === 'touch' && !control(e.target as Element)) { e.preventDefault(); e.stopPropagation(); } }, true);

/** The touches that are on the page. What one began on can have been drawn again since. */
const ours = (e: TouchEvent) => [...e.touches].filter((x) => { const t = x.target as Element; return !t.isConnected || scroll.contains(t); });
const spread = (l: Touch[]) => { const [a, b] = [l[0], l[1]]; return { d: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), m: [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2] as [number, number] }; };
/** Shows how it will be until the pages are drawn at the new size. */
const place = () => {
  if (!two) return;
  const r = scroll.getBoundingClientRect(), { s, m, at } = two;
  content.style.transform = `translate(${m[0] - r.left + scroll.scrollLeft - at[0] * s}px,${m[1] - r.top + scroll.scrollTop - at[1] * s}px) scale(${s})`;
};
const pinched = () => {
  const p = two, z = app.cur?.zoom;
  two = null;
  content.style.transform = '';
  if (!p || !z) return;
  const r = scroll.getBoundingClientRect();
  // First to where that point is without the preview, as the browser may have scrolled meanwhile.
  const x = p.at[0] - scroll.scrollLeft + r.left, y = p.at[1] - scroll.scrollTop + r.top;
  if (Math.abs(p.s - 1) > 0.03) setZoom(z * p.s, x, y);
  scroll.scrollLeft += x - p.m[0]; scroll.scrollTop += y - p.m[1];
};
const start = (e: TouchEvent) => {
  // What is touched can be drawn again meanwhile, and the events go on arriving at the old one.
  const t = e.target as HTMLElement;
  if (t !== scroll) { t.addEventListener('touchmove', move, { passive: false }); t.addEventListener('touchend', end, { passive: false }); t.addEventListener('touchcancel', cancel); }
  const l = ours(e);
  if (!app.cur || pen) return;
  if (l.length === 1) { if (one && (one.is === 'tool' || held(one.target))) stop(e); return; }
  stop(e);
  if (l.length !== 2 || two) return;
  callOff(l[0]);
  const { d, m } = spread(l), r = scroll.getBoundingClientRect();
  two = { d, m, at: [m[0] - r.left + scroll.scrollLeft, m[1] - r.top + scroll.scrollTop], s: 1 };
};
const seen = new WeakSet<Event>();
const move = (e: TouchEvent) => {
  if (seen.has(e)) return;
  seen.add(e);
  if (pen) { stop(e); return; }
  const l = ours(e);
  if (two) {
    stop(e);
    if (l.length < 2) return;
    const { d, m } = spread(l), z = app.cur?.zoom ?? 1;
    two.s = Math.max(Math.min(1, 0.1 / z), Math.min(Math.max(1, 16 / z), d / two.d)); two.m = m; // it can be beyond these already
    place();
    return;
  }
  const t = l[0], o = one;
  if (!o || !t) return;
  if (o.is !== 'new') { stop(e); return; }
  if (Math.hypot(t.clientX - o.x, t.clientY - o.y) < SLOP) return;
  clearTimeout(o.timer);
  if (!held(o.target)) drop();
  else if (o.target.hasAttribute('data-mv') && app.tool === 'select') { o.is = 'move'; stop(e); grab(o.down); }
  else if ((o.target.hasAttribute('data-h') || app.tool === 'hand') && o.target.isConnected) { o.is = 'move'; stop(e); fire('pointerdown', o.id, o.target, { clientX: o.x, clientY: o.y }); } else drop();
};
const end = (e: TouchEvent) => {
  if (seen.has(e)) return;
  seen.add(e);
  if (two) { stop(e); if (ours(e).length < 2) pinched(); return; }
  const o = one, t = e.changedTouches[0];
  drop();
  if (!o) return;
  // Without this, the browser would send a click of its own as well, which takes the keyboard away or goes to the menu that just came up.
  stop(e);
  if (o.is !== 'new' || leave()) return;
  const at = { clientX: o.x, clientY: o.y }, on = document.elementsFromPoint(o.x, o.y).find((x) => scroll.contains(x) && !x.hasAttribute('data-h')) ?? scroll; // the room around handles only counts for dragging them
  fire('pointerdown', o.id, on, at);
  const again = twice;
  // What was touched can have been drawn again by now, and nobody hears of what happens to the old one.
  fire('pointerup', o.id, on.isConnected ? on : scroll, at);
  if (again && app.tool === 'select') void openAt(new MouseEvent('dblclick', { clientX: t.clientX, clientY: t.clientY }));
};
const cancel = () => { if (two) pinched(); drop(); };
scroll.addEventListener('touchstart', start, { passive: false });
scroll.addEventListener('touchmove', move, { passive: false });
scroll.addEventListener('touchend', end, { passive: false });
scroll.addEventListener('touchcancel', cancel);
// Safari reports two fingers in this way as well, which would zoom twice.
scroll.addEventListener('gesturechange', (e) => { if (two) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
// Safari zooms the whole window otherwise.
document.addEventListener('gesturestart', (e) => e.preventDefault());

// ---- the keyboard on the screen, which covers the lower part of the window without making it smaller
const vv = window.visualViewport, root = document.documentElement;
if (vv) {
  let was = false;
  const fitIn = () => {
    const up = keysUp();
    root.style.setProperty('--vh', up ? `${vv.height}px` : ''); root.style.setProperty('--vt', up ? `${vv.offsetTop}px` : '');
    if (up === was) return;
    was = up; document.body.classList.toggle('kbd', up);
    // Once everything has moved to its new place.
    requestAnimationFrame(() => { if (!up) return; if (text) keepCaret(); else { const f = document.activeElement as HTMLElement | null; if (f && f !== scroll && f.closest('#scroll,.dock,dialog')) f.scrollIntoView({ block: 'nearest' }); } });
  };
  vv.addEventListener('resize', fitIn); vv.addEventListener('scroll', fitIn);
}
// Safari on phones zooms in on fields with small letters. This stops that, but not zooming by hand.
if (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover');
