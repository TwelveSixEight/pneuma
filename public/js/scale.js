// The console's interface size (Auto, or 70–100% from Settings → Display) is a transform: scale(var(--ui)) on <body>
// (css/console.css), not CSS zoom: Safari lays out a zoomed page differently from Chrome (the left rail slid off the
// edge), while a transform is drawn the same everywhere.
//
// Inside <body>, a style length of 1px shows as `uiScale()` screen pixels, and getBoundingClientRect() / clientX are
// in screen pixels: divide screen pixels by uiScale() to get style pixels.
//
// Popovers and dialogs live in the browser's top layer, outside <body>'s transform. The CSS scales each one by itself
// (popovers from their top-left corner), so work out a popover's position in style pixels as for anything in <body>,
// then hand it to placePopover(), which turns it into the screen position the top layer needs.

export const uiScale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui')) || 1;

/** the part of the window that's safe to draw in, in screen pixels */
export function safeBox() {
  const i = insets();
  return { left: i.l, top: i.t, right: innerWidth - i.r, bottom: innerHeight - i.b, width: innerWidth - i.l - i.r, height: innerHeight - i.t - i.b };
}

/** put a top-layer popover at (top, left), given in the console's style pixels; it's kept wholly inside the safe box,
 *  and scrolls inside itself when it's taller than that */
export function placePopover(el, top, left) {
  const z = uiScale(), s = safeBox(), m = 6;
  const room = (s.height - m * 2) / z;
  if (el.offsetHeight > room) { el.style.maxHeight = `${room}px`; el.style.overflowY = 'auto'; }
  const wide = (s.width - m * 2) / z;
  if (el.offsetWidth > wide) { el.style.minWidth = '0'; el.style.width = `${wide}px`; }
  const fit = (v, size, lo, hi) => Math.max(lo + m, Math.min(v, hi - m - size));
  el.style.top = `${fit(top * z, el.offsetHeight * z, s.top, s.bottom)}px`;
  el.style.left = `${fit(left * z, el.offsetWidth * z, s.left, s.right)}px`;
}

/* ---------------- fitting the screen ---------------- */
// The console is laid out in the part of the screen that's really visible (inside the notch, rounded corners and
// home bar, above the browser's toolbars: window.innerWidth/innerHeight minus the safe areas), then scaled.
// Auto picks the scale from that size, so the whole console fits: the three-panel layout wants about 1400 × 860 to
// itself, so a laptop at 125–150% display scaling or a tablet is drawn smaller rather than spilling over the edges.
const PREF = 'pneuma-ui-scale2';
export const uiPref = () => { try { return localStorage.getItem(PREF) || 'auto'; } catch { return 'auto'; } };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function autoScale(w, h) {
  if (w < 700) return clamp(Math.min(w / 440, h / 640), 0.62, 0.88);           // phones: the one-column layout
  if (w < 1000) return clamp(Math.min(w / 1000, h / 760), 0.6, 0.88);          // stacked panels: tablets upright, phones sideways
  return clamp(Math.min(w / 1400, h / 860), 0.6, 0.9);                         // laptops, desktops, tablets sideways
}

// Auto's size is then checked against the real page: if the left rail (or bottom bar) or the top bar still doesn't
// hold all of its buttons, step the size down until it does.
const FLOOR = 0.5;
const holds = (el) => !el || !el.clientWidth || (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
const allFits = () => [document.querySelector('.rail'), document.querySelector('header.top')].every(holds);

// the safe areas as numbers: read off a hidden probe, because a custom property holding env() isn't a length yet
let probe;
function insets() {
  if (!probe) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--sa-t) var(--sa-r) var(--sa-b) var(--sa-l)';
    document.documentElement.append(probe);
  }
  const cs = getComputedStyle(probe);
  const px = (v) => parseFloat(v) || 0;
  return { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) };
}

let last = '';
export function fitScreen(pref = uiPref()) {
  const root = document.documentElement, i = insets();
  // never larger than what's really there: a short phone held sideways has less than 320px of height
  const w = Math.floor(innerWidth - i.l - i.r), h = Math.floor(innerHeight - i.t - i.b);
  if (w <= 0 || h <= 0) return uiScale();
  let ui = pref === 'auto' ? autoScale(w, h) : clamp(Number(pref) || 0.9, FLOOR, 1);
  const key = `${w}x${h}@${ui}`;
  if (key === last) return uiScale();
  last = key;
  const set = (v) => root.style.setProperty('--ui', String(Math.round(v * 1000) / 1000));
  root.style.setProperty('--app-w', `${w}px`);
  root.style.setProperty('--app-h', `${h}px`);
  set(ui);
  while (pref === 'auto' && ui > FLOOR && !allFits()) set(ui = Math.max(FLOOR, ui - 0.02));
  return ui;
}
export function setUiPref(v) {
  try { localStorage.setItem(PREF, v); } catch {}
  last = '';
  fitScreen(v);
}

const refit = () => { last = ''; fitScreen(); };
fitScreen();
addEventListener('load', refit);               // everything's in place: measure again
document.fonts?.ready.then(refit);             // and once the real typefaces have replaced the stand-ins
addEventListener('resize', () => fitScreen());
addEventListener('orientationchange', () => setTimeout(() => fitScreen(), 250)); // iOS reports the new size late
visualViewport?.addEventListener('resize', () => fitScreen());
