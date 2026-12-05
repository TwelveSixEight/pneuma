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

/** put a top-layer popover at (top, left), given in the console's style pixels */
export function placePopover(el, top, left) {
  const z = uiScale();
  el.style.top = `${top * z}px`;
  el.style.left = `${left * z}px`;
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
  if (w < 700) return clamp(w / 440, 0.78, 0.88);                 // phones: the one-column layout
  if (w < 1000) return clamp(Math.min(w / 1000, h / 760), 0.7, 0.88); // tablets upright: panels stacked
  return clamp(Math.min(w / 1400, h / 860), 0.62, 0.9);             // laptops, desktops, tablets sideways
}

function insets() {
  const cs = getComputedStyle(document.documentElement);
  const px = (n) => parseFloat(cs.getPropertyValue(n)) || 0;
  return { t: px('--sa-t'), r: px('--sa-r'), b: px('--sa-b'), l: px('--sa-l') };
}

let last = '';
export function fitScreen(pref = uiPref()) {
  const root = document.documentElement, i = insets();
  const w = Math.max(320, Math.round(innerWidth - i.l - i.r)), h = Math.max(320, Math.round(innerHeight - i.t - i.b));
  const ui = pref === 'auto' ? autoScale(w, h) : clamp(Number(pref) || 0.9, 0.5, 1);
  const key = `${w}x${h}@${ui}`;
  if (key === last) return ui;
  last = key;
  root.style.setProperty('--app-w', `${w}px`);
  root.style.setProperty('--app-h', `${h}px`);
  root.style.setProperty('--ui', String(Math.round(ui * 1000) / 1000));
  return ui;
}
export function setUiPref(v) {
  try { localStorage.setItem(PREF, v); } catch {}
  last = '';
  fitScreen(v);
}

fitScreen();
addEventListener('resize', () => fitScreen());
addEventListener('orientationchange', () => setTimeout(() => fitScreen(), 250)); // iOS reports the new size late
visualViewport?.addEventListener('resize', () => fitScreen());
