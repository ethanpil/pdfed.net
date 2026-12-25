// Rows and pages in lists, moved with a finger. Browsers either don't let a
// finger drag things at all or each in their own way, so what a mouse does is
// told here: hold still to pick something up, then drag it to its new place.
// Letting go without moving brings up the menu.
const HOLD = 400;
type Held = { id: number; el: HTMLElement; list: HTMLElement; x: number; y: number; timer: number; up: boolean; moved: boolean; over: Element | null; ghost: HTMLElement | null; data: DataTransfer; roll: number };
let one: Held | null = null, quiet = 0;
const tell = (type: string, on: Element, m: Held) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: m.x, clientY: m.y, dataTransfer: m.data }));
const drop = () => {
  const m = one;
  one = null;
  if (!m) return;
  clearTimeout(m.timer); clearInterval(m.roll); m.ghost?.remove(); m.el.classList.remove('carried');
  if (m.over) tell('dragleave', m.over, m);
  if (m.moved) tell('dragend', m.el, m);
};
/** A likeness of it follows the finger. */
const ghost = (el: HTMLElement) => {
  const r = el.getBoundingClientRect(), g = el.cloneNode(true) as HTMLElement, from = el.querySelectorAll('canvas');
  g.querySelectorAll('canvas').forEach((c, i) => { if (from[i].width) c.getContext('2d')!.drawImage(from[i], 0, 0); });
  g.className = `${el.className} ghost`; g.removeAttribute('id'); g.setAttribute('aria-hidden', 'true');
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.append(g);
  return g;
};
const follow = (m: Held, x0: number, y0: number) => {
  m.ghost!.style.transform = `translate(${m.x - x0}px,${m.y - y0}px)`;
  const o = document.elementFromPoint(m.x, m.y)?.closest('[draggable=true]') ?? null, over = o && m.list.contains(o) ? o : null;
  if (over !== m.over) { if (m.over) tell('dragleave', m.over, m); m.over = over; }
  if (over) tell('dragover', over, m);
};
/** Lets what is in this list be moved with a finger. */
export const carry = (list: HTMLElement) => {
  let x0 = 0, y0 = 0;
  const held = new WeakSet<HTMLElement>();
  // What was picked up doesn't scroll the list.
  const still = (e: TouchEvent) => { if (one?.up && e.cancelable) e.preventDefault(); };
  const end = (e: TouchEvent) => {
    const m = one;
    if (!m?.up || m.list !== list) { drop(); return; }
    if (e.cancelable) e.preventDefault();
    quiet = e.timeStamp;
    if (!m.moved) { drop(); m.el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: m.x, clientY: m.y })); return; }
    follow(m, x0, y0); // the row below can be a new one by now
    const { over } = m;
    m.over = null;
    if (over) tell('drop', over, m);
    drop();
  };
  list.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (one) { drop(); return; }
    const el = (e.target as Element).closest<HTMLElement>('[draggable=true]');
    if (!el) return;
    x0 = e.clientX; y0 = e.clientY;
    const m: Held = (one = { id: e.pointerId, el, list, x: x0, y: y0, timer: 0, up: false, moved: false, over: null, ghost: null, data: new DataTransfer(), roll: 0 });
    // Lists can draw their rows again while they scroll, and touches go on arriving at the old one.
    const on = e.target as HTMLElement;
    if (!held.has(on)) { held.add(on); on.addEventListener('touchmove', still, { passive: false }); on.addEventListener('touchend', end, { passive: false }); on.addEventListener('touchcancel', drop); }
    m.timer = window.setTimeout(() => { m.up = true; el.classList.add('carried'); navigator.vibrate?.(12); }, HOLD);
  });
  window.addEventListener('pointermove', (e) => {
    const m = one;
    if (!m || m.id !== e.pointerId || m.list !== list) return;
    const far = Math.hypot(e.clientX - x0, e.clientY - y0) > 9;
    if (!m.up) { if (far) drop(); return; }
    m.x = e.clientX; m.y = e.clientY;
    if (!m.moved) {
      if (!far) return;
      m.moved = true;
      m.ghost = ghost(m.el);
      tell('dragstart', m.el, m);
      // Near the top or the bottom the list goes on.
      m.roll = window.setInterval(() => {
        const r = list.getBoundingClientRect(), by = m.y < r.top + 44 ? -1 : m.y > r.bottom - 44 ? 1 : 0;
        if (by) { list.scrollTop += by * 9; follow(m, x0, y0); }
      }, 16);
    }
    follow(m, x0, y0);
  });
  window.addEventListener('pointercancel', (e) => { if (one?.list === list && one.id === e.pointerId) drop(); });
  // The browser's own ways, which would come in between.
  list.addEventListener('dragstart', (e) => { if (e.isTrusted && one) e.preventDefault(); }, true);
  list.addEventListener('contextmenu', (e) => { if (e.isTrusted && (one || e.timeStamp - quiet < 500)) { e.preventDefault(); e.stopPropagation(); } }, true);
};
