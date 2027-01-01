// How the console moves, in one place: the highlight that slides to what was picked, one view moving out as the next
// moves in, rows and cards gliding to their new places, panels opening and closing. All of it stops when the computer
// asks for less movement, or with Settings → View → Less movement. Opening and closing of menus and dialogs, and every
// hover, is plain CSS (end of css/console.css).

const root = document.documentElement, reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => reduced.matches || root.dataset.calm === 'on';
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
// the console is drawn scaled (js/scale.js): a box on screen is this many times its size in style pixels
const zoomOf = (el) => (el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1) || 1;
// one of each kind of movement at a time on an element: a new one takes over from the last
const running = new WeakMap();
function halt(el, id) { running.get(el)?.[id]?.cancel(); }
function run(el, id, frames, opts) {
  halt(el, id);
  const a = el.animate(frames, { easing: EASE, id, ...opts });
  if (!running.has(el)) running.set(el, {});
  running.get(el)[id] = a;
  return a;
}

/** el comes in from (x, y) away */
export function enter(el, { x = 0, y = 0, ms = 320 } = {}) {
  if (!el || still()) return;
  run(el, 'enter', [{ opacity: 0, transform: `translate(${x}px, ${y}px)` }, { opacity: 1, transform: 'none' }], { duration: ms });
}

/** change() hides `out` and shows `inn`; the two then pass each other, `out` going the way `inn` comes from.
 *  scroller: the box both scroll in, when change() also moves its scroll */
export function swap(out, inn, change, { x = 0, y = 0, scroller = null } = {}) {
  inn?._left?.();
  const go = out && out !== inn && !still() && out.offsetParent !== null;
  const was = go && { l: out.offsetLeft, t: out.offsetTop, w: out.offsetWidth, h: out.offsetHeight, d: getComputedStyle(out).display, top: out.scrollTop, at: scroller?.scrollTop || 0 };
  change();
  enter(inn, { x, y });
  if (!go) return;
  if (scroller) { was.h = Math.min(was.h, was.at + scroller.clientHeight - was.t); was.t += scroller.scrollTop - was.at; }
  const vars = { '--out-l': `${was.l}px`, '--out-t': `${was.t}px`, '--out-w': `${was.w}px`, '--out-h': `${Math.max(0, was.h)}px`, '--out-d': was.d };
  for (const k in vars) out.style.setProperty(k, vars[k]);
  out.classList.add('leaving'); out.inert = true; out.scrollTop = was.top;
  const a = run(out, 'leave', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${-x}px, ${-y}px)` }], { duration: 200, easing: 'cubic-bezier(.4, 0, .6, 1)', fill: 'forwards' });
  out._left = () => { out._left = null; out.classList.remove('leaving'); out.inert = false; for (const k in vars) out.style.removeProperty(k); a.cancel(); };
  a.finished.then(() => out._left?.(), () => {});
}

/** measure what's in the box, change it, then call what this returned: everything glides from where it was.
 *  key(el): for lists drawn again from scratch, what makes a row the same row */
export function flip(box, sel, key = (el) => el) {
  if (!box || still() || !box.getClientRects().length) return () => {};
  const was = new Map([...box.querySelectorAll(sel)].map((el) => [key(el), el.getBoundingClientRect()]));
  return () => {
    const all = [...box.querySelectorAll(sel)], k = zoomOf(box), v = box.getBoundingClientRect();
    for (const el of all) halt(el, 'flip');
    const seen = (r) => r.right > v.left - v.width / 2 && r.left < v.right + v.width / 2 && r.bottom > v.top - 200 && r.top < v.bottom + 200;
    const moves = all.map((el) => { const a = was.get(key(el)), b = el.getBoundingClientRect(); return a && b.width && (seen(a) || seen(b)) ? [el, (a.left - b.left) / k, (a.top - b.top) / k] : null; });
    for (const m of moves) if (m && Math.abs(m[1]) + Math.abs(m[2]) > 1) run(m[0], 'flip', [{ translate: `${m[1]}px ${m[2]}px` }, { translate: '0 0' }], { duration: 340 });
  };
}

/** change() makes el taller, shorter, wider or narrower: it grows or shrinks there, and its neighbours follow */
export function grow(el, change) {
  const h = el.offsetHeight, w = el.offsetWidth;
  change();
  if (still() || !el.offsetParent) return;
  const h2 = el.offsetHeight, w2 = el.offsetWidth, a = { flex: 'none', overflow: 'hidden', minHeight: '0', minWidth: '0' }, b = { ...a };
  if (Math.abs(h - h2) > 1) { a.height = `${h}px`; b.height = `${h2}px`; }
  if (Math.abs(w - w2) > 1) { a.width = `${w}px`; b.width = `${w2}px`; }
  if (a.height || a.width) run(el, 'grow', [a, b], { duration: 280 });
}

/** the whole window melts from one look to the next (the theme, the views). change() may run a moment later */
export function melt(change) {
  if (still() || !document.startViewTransition || document.visibilityState !== 'visible') return change();
  const t = document.startViewTransition(change);
  t.ready.catch(() => {}); t.finished.catch(() => {});
}

/* ---------- the highlight slides to what was picked ---------- */
// In these groups the picked button's highlight is its ::before (css/console.css), so sliding it needs nothing added
// to the page: when the pick moves, the new one's highlight starts where the old one was.
const GROUPS = '.seg, .ui-seg, .bb-seg, .dock, .rail, .set-side, .stock-topics, .cz-tabs, .tl-tabs, .cz-looks';
const gliding = new WeakMap(); // group → { from, to, a }
const mix = (a, b, p) => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, w: a.w + (b.w - a.w) * p, h: a.h + (b.h - a.h) * p });
function glide(group, from, to) {
  const k = zoomOf(group), g = group.getBoundingClientRect();
  const box = (b) => { const r = b.getBoundingClientRect(); return { x: (r.left - g.left) / k, y: (r.top - g.top) / k, w: r.width / k, h: r.height / k }; };
  const b = box(to), last = gliding.get(group);
  let a = box(from);
  const p = last?.a.playState === 'running' ? last.a.effect.getComputedTiming().progress : null;
  if (p !== null) a = mix(last.from, last.to, p); // picked again on the way: carry on from there
  if (!a.w || !b.w) return;
  const tall = Math.abs(a.h - b.h) > 1;
  const at = (r) => ({ translate: `${r.x - b.x}px ${r.y - b.y}px`, width: `${r.w}px`, ...(tall ? { height: `${r.h}px` } : {}) });
  gliding.set(group, { from: a, to: b, a: run(to, 'glide', [at(a), at(b)], { duration: 320, pseudoElement: '::before' }) });
}
new MutationObserver((all) => {
  let moves = null;
  for (const r of all) {
    const b = r.target;
    if (b.tagName !== 'BUTTON') continue;
    const cls = r.attributeName === 'class', was = cls ? /(^|\s)on(\s|$)/.test(r.oldValue || '') : r.oldValue === 'true', now = cls ? b.classList.contains('on') : b.getAttribute(r.attributeName) === 'true';
    if (was === now) continue;
    const g = b.closest(`.look, ${GROUPS}`);
    if (!g || g.className === 'look') continue;
    moves ||= new Map();
    const m = moves.get(g) || {};
    m[now ? 'to' : 'from'] = b; moves.set(g, m);
  }
  if (moves && !still()) for (const [g, m] of moves) if (m.from && m.to) glide(g, m.from, m.to);
}).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'aria-pressed', 'aria-checked'] });

/* ---------- pictures fade in when they arrive ---------- */
// <img class="pic">: one already in the browser's memory shows at once
export const pics = (box) => { for (const i of box.querySelectorAll('img.pic:not(.in)')) if (i.complete && i.naturalWidth) i.classList.add('in', 'now'); };
document.addEventListener('load', (e) => { if (e.target.matches?.('img.pic')) e.target.classList.add('in'); }, true);
document.addEventListener('error', (e) => { if (e.target.matches?.('img.pic')) e.target.classList.add('gone'); }, true);
