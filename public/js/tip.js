// The console's tooltips, in place of the browser's own. Any title="…" becomes one, written now or later, so the rest of
// the code goes on using title. The text says its own shape:
//   "Blank the screen (B)"   the key is drawn as a key
//   "Export: the transcript as a text file"   only the name shows; the rest is for screen readers
// data-tip-cut: only when the words are cut short. data-tip-all: someone's own words, shown whole.
// The first waits a moment; moving on to the next shows it at once.
import { uiScale, placePopover } from './scale.js';

const KEY = /^(esc|space|enter|tab|[a-z]|\d|[←→↑↓])( or (esc|space|enter|tab|[a-z]|\d|[←→↑↓]))*$/i;
const WAIT = 420, WARM = 350;
const tip = Object.assign(document.createElement('div'), { className: 'tip-pop', id: 'tip', popover: 'manual' });
tip.setAttribute('role', 'tooltip');
let on = null, timer = 0, hidAt = 0;

function take(el) {
  if (el.tagName === 'IFRAME' || !el.hasAttribute('title')) return;
  const t = el.getAttribute('title');
  el.removeAttribute('title');
  if (!t) { delete el.dataset.tip; return; }
  el.dataset.tip = t;
  // a screen reader still hears it: as the name of a button with only an icon, or as more about one with words
  const said = t.replace(/\s*\n\s*/g, '. ');
  if (el.dataset.tipName || (!el.hasAttribute('aria-label') && !el.textContent.trim())) { el.dataset.tipName = '1'; el.setAttribute('aria-label', said); }
  else el.setAttribute('aria-description', said);
  if (el === on) fill(el);
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function read(el) {
  let s = el.dataset.tip.trim(), keys = [], m;
  if ('tipCut' in el.dataset || 'tipAll' in el.dataset) return { name: s, keys };
  if ((m = s.match(/^([A-Z]) · (.+)$/s))) { keys = [m[1]]; s = m[2]; }
  else if ((m = s.match(/^(.+?)\s*\(([^()]+)\)$/s)) && KEY.test(m[2])) { keys = m[2].split(' or ').slice(0, 1); s = m[1]; }
  return { name: cap(s.split(/\n| · |: | \(/)[0]), keys };
}
function fill(el) {
  const { name, keys } = read(el);
  tip.replaceChildren(name, ...keys.map((k) => Object.assign(document.createElement('kbd'), { textContent: cap(k) })));
}
function show(el) {
  if (!el.isConnected || !el.dataset.tip || (el.hasAttribute('aria-expanded') && el.getAttribute('aria-expanded') === 'true' && el.id !== 'railBtn')) return;
  if ('tipCut' in el.dataset && el.scrollWidth <= el.clientWidth) return;
  on = el;
  fill(el);
  if (tip.matches(':popover-open')) tip.hidePopover(); // shown again, it goes above any dialog opened since
  if (!tip.isConnected) document.body.append(tip);
  tip.showPopover();
  const z = uiScale(), b = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, gap = 6;
  const r = { l: b.left / z, t: b.top / z, r: b.right / z, b: b.bottom / z };
  const side = el.closest('.rail') && innerWidth >= 700;
  const up = !side && r.b + gap + h > innerHeight / z - 6;
  tip.dataset.at = side ? 'right' : up ? 'top' : 'bottom';
  if (side) placePopover(tip, (r.t + r.b) / 2 - h / 2, Math.max(r.r, el.closest('.rail').getBoundingClientRect().right / z) + gap);
  else placePopover(tip, up ? r.t - gap - h : r.b + gap, (r.l + r.r) / 2 - w / 2);
}
function hide() {
  clearTimeout(timer);
  if (!on) return;
  on = null; hidAt = performance.now();
  if (tip.matches(':popover-open')) tip.hidePopover();
}

document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const el = e.target.closest?.('[title], [data-tip]');
  if (el?.hasAttribute('title')) take(el);
  if (el === on) return;
  const warm = on || performance.now() - hidAt < WARM;
  hide();
  if (el && !e.buttons) timer = setTimeout(show, warm ? 0 : WAIT, el);
});
document.addEventListener('focusin', (e) => { const el = e.target.closest?.('[data-tip]'); if (el && el === e.target && el.matches(':focus-visible') && !el.matches('input, textarea')) { hide(); timer = setTimeout(show, WAIT, el); } });
document.documentElement.addEventListener('pointerleave', hide);
for (const k of ['pointerdown', 'focusout', 'keydown', 'wheel']) document.addEventListener(k, hide, { capture: true, passive: true });
addEventListener('blur', hide);

document.querySelectorAll('[title]').forEach(take);
new MutationObserver((ms) => {
  for (const m of ms) {
    if (m.type === 'attributes') take(m.target);
    else for (const n of m.addedNodes) if (n.nodeType === 1) { take(n); if (n.firstElementChild) n.querySelectorAll('[title]').forEach(take); }
  }
  if (on && !on.isConnected) hide();
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
