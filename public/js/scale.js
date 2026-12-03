// The console's interface size (80 / 90 / 100%, Settings → Display) is a transform: scale(var(--ui)) on <body>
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
