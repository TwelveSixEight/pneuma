// Console layout: an output column (the projector preview over the live transcript) and a workspace (the
// Detected strip pinned over whichever library the dock has open: Bible, Songs, Service or Media).
// Drag the gap between the two columns to resize them, or the gap under Detected to make it taller or shorter;
// collapse the transcript or Detected from the chevron in its header. Remembered on this computer.
import { icon } from './icons.js';
import { grow, swap } from './motion.js';

const KEY = 'pneuma-layout2';
const DEFAULT = { w: [0.9, 1.4], c: { transcript: false, detected: false }, dock: 'bible', h: 118 };
const MIN = [320, 420];            // narrowest a column may be dragged (px)
const MIN_H = 96;                  // shortest the Detected cards may be dragged (px)
const LIBRARY_H = 240;             // what dragging Detected taller always leaves for the library (px)
const GRID_H = 214;                // from this height there's room for two rows of cards: two per row, scrolling down
const WIDE = '(min-width: 1000px)'; // below this the columns stack (see console.css) and aren't draggable
const DOCK = ['bible', 'songs', 'service', 'media'];

let state = load();
const main = document.querySelector('main');
const cols = [main.querySelector('.outcol'), main.querySelector('.work')];

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.w?.length === 2) return { ...DEFAULT, ...s, c: { ...DEFAULT.c, ...s.c }, dock: DOCK.includes(s.dock) ? s.dock : 'bible' };
  } catch {}
  return structuredClone(DEFAULT);
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
const resized = () => dispatchEvent(new Event('resize')); // the projector preview rescales itself

/* ---------- columns ---------- */
function apply() {
  if (!matchMedia(WIDE).matches) { main.style.gridTemplateColumns = ''; main.classList.remove('resizable'); return; }
  main.classList.add('resizable');
  main.style.gridTemplateColumns = `minmax(${MIN[0]}px, ${state.w[0]}fr) 10px minmax(${MIN[1]}px, ${state.w[1]}fr)`;
}

// the gap between the columns: drag it (double-click: back to the standard widths)
const gutter = document.createElement('div');
gutter.className = 'gutter';
gutter.title = 'Drag to resize · double-click to reset';
gutter.setAttribute('role', 'separator');
gutter.setAttribute('aria-orientation', 'vertical');
cols[0].after(gutter);
gutter.addEventListener('pointerdown', (e) => {
  if (!matchMedia(WIDE).matches) return;
  e.preventDefault();
  gutter.setPointerCapture(e.pointerId);
  // the console is drawn scaled (--ui), so a pointer pixel isn't a layout pixel: work in layout pixels
  const k = cols[0].getBoundingClientRect().width / cols[0].offsetWidth || 1;
  const A = cols[0].offsetWidth, B = cols[1].offsetWidth;
  const x0 = e.clientX;
  document.body.classList.add('resizing');
  const move = (ev) => {
    const d = Math.max(MIN[0] - A, Math.min(B - MIN[1], (ev.clientX - x0) / k));
    state.w = [Math.round(A + d), Math.round(B - d)];
    apply();
  };
  const up = () => {
    gutter.removeEventListener('pointermove', move);
    gutter.removeEventListener('pointerup', up);
    gutter.removeEventListener('pointercancel', up);
    document.body.classList.remove('resizing');
    save();
    resized();
  };
  gutter.addEventListener('pointermove', move);
  gutter.addEventListener('pointerup', up);
  gutter.addEventListener('pointercancel', up);
});
gutter.addEventListener('dblclick', () => { state.w = [...DEFAULT.w]; apply(); save(); resized(); });

/* ---------- collapsing the transcript and Detected ---------- */
for (const id of ['transcript', 'detected']) {
  const p = main.querySelector(`.panel[data-panel="${id}"]`);
  const ph = p.querySelector(':scope > .ph');
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'collapse';
  b.innerHTML = icon('down', 14);
  ph.append(b);
  const set = (on) => { state.c[id] = on; p.classList.toggle('collapsed', on); b.title = on ? 'Expand' : 'Collapse'; };
  set(!!state.c[id]);
  const toggle = () => { grow(p, () => set(!state.c[id])); save(); resized(); };
  b.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  // a collapsed panel is a thin bar: click anywhere on it to open it again
  p.addEventListener('click', (e) => { if (state.c[id] && !e.target.closest('.collapse')) toggle(); });
}

/* ---------- how tall Detected is ---------- */
const queue = document.getElementById('queue');
const setHeight = (h) => { state.h = h; queue.style.setProperty('--det-h', `${h}px`); };
setHeight(Number(state.h) || DEFAULT.h);

const vgutter = document.createElement('div');
vgutter.className = 'vgutter';
vgutter.title = 'Drag to resize Detected · double-click to reset';
vgutter.setAttribute('role', 'separator');
vgutter.setAttribute('aria-orientation', 'horizontal');
queue.closest('.panel').after(vgutter);
vgutter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  vgutter.setPointerCapture(e.pointerId);
  const k = cols[1].getBoundingClientRect().width / cols[1].offsetWidth || 1;
  const from = queue.offsetHeight, y0 = e.clientY;
  const max = Math.max(MIN_H, from + document.querySelector('.deck').offsetHeight - LIBRARY_H);
  document.body.classList.add('resizing-v');
  const move = (ev) => setHeight(Math.round(Math.max(MIN_H, Math.min(max, from + (ev.clientY - y0) / k))));
  const up = () => {
    vgutter.removeEventListener('pointermove', move);
    vgutter.removeEventListener('pointerup', up);
    vgutter.removeEventListener('pointercancel', up);
    document.body.classList.remove('resizing-v');
    save();
    resized();
  };
  vgutter.addEventListener('pointermove', move);
  vgutter.addEventListener('pointerup', up);
  vgutter.addEventListener('pointercancel', up);
});
vgutter.addEventListener('dblclick', () => { setHeight(DEFAULT.h); save(); resized(); });

// a verse fills its card in whole lines: count what fits under the reference
function fitLines() {
  for (const body of queue.querySelectorAll(':scope > .card > .body')) {
    const card = body.parentElement, css = getComputedStyle(card);
    if (!card.clientHeight) continue;
    const room = card.clientHeight - parseFloat(css.paddingBottom) - body.offsetTop;
    const line = parseFloat(getComputedStyle(body).lineHeight);
    body.style.setProperty('--lines', Math.max(1, Math.floor((room + 1) / line)));
  }
}
new ResizeObserver(() => { queue.classList.toggle('grid', queue.offsetHeight >= GRID_H); fitLines(); }).observe(queue);
new MutationObserver(fitLines).observe(queue, { childList: true, subtree: true });
document.fonts?.ready.then(fitLines);

/* ---------- the dock: one library at a time fills the workspace ---------- */
const secs = Object.fromEntries([...document.querySelectorAll('.deck > .sec[data-sec]')].map((s) => [s.dataset.sec, s]));
const tabs = [...document.querySelectorAll('.dock [data-dock]')];
function show(id) {
  if (!secs[id]) return;
  const was = state.dock; state.dock = id;
  // the library coming in slides from its button's side of the dock
  swap(was === id ? null : secs[was], was === id ? null : secs[id], () => { for (const [k, s] of Object.entries(secs)) s.classList.toggle('on', k === id); }, { x: DOCK.indexOf(id) > DOCK.indexOf(was) ? 44 : -44 });
  for (const t of tabs) { const on = t.dataset.dock === id; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); }
}
tabs.forEach((t) => t.addEventListener('click', () => openSec(t.dataset.dock)));
show(state.dock);

/** open a library in the workspace (open = false is ignored: there is always one open) */
export function openSec(id, open = true) {
  if (!open || !secs[id]) return;
  show(id);
  save();
  dispatchEvent(new CustomEvent('pneuma-sec', { detail: { id, open: true } }));
}

// 1–4 switch the library (V still opens the Bible: js/app.js)
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input, select, textarea, [contenteditable]')) return;
  if (document.querySelector('dialog[open]')) return;
  const i = '1234'.indexOf(e.key);
  if (i >= 0 && !document.querySelector('main[hidden]')) { e.preventDefault(); openSec(DOCK[i]); }
});

apply();
matchMedia(WIDE).addEventListener('change', apply);
