// Console layout: an output column (the projector preview over the live transcript) and a workspace (the
// Detected strip pinned over whichever library the dock has open: Bible, Songs, Service or Media).
// Drag the gap between the two columns to resize them; collapse the transcript or Detected from the chevron in its
// header. Remembered on this computer.
import { icon } from './icons.js';

const KEY = 'pneuma-layout2';
const DEFAULT = { w: [0.9, 1.4], c: { transcript: false, detected: false }, dock: 'bible' };
const MIN = [320, 420];            // narrowest a column may be dragged (px)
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
  const toggle = () => { set(!state.c[id]); save(); resized(); };
  b.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  // a collapsed panel is a thin bar: click anywhere on it to open it again
  p.addEventListener('click', (e) => { if (state.c[id] && !e.target.closest('.collapse')) toggle(); });
}

/* ---------- the dock: one library at a time fills the workspace ---------- */
const secs = Object.fromEntries([...document.querySelectorAll('.deck > .sec[data-sec]')].map((s) => [s.dataset.sec, s]));
const tabs = [...document.querySelectorAll('.dock [data-dock]')];
function show(id) {
  if (!secs[id]) return;
  state.dock = id;
  for (const [k, s] of Object.entries(secs)) s.classList.toggle('on', k === id);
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
