// Console layout: drag the gaps between the three columns to resize them, and collapse any panel (or the
// Service / Songs sections) from the chevron in its header. Remembered on this computer.
import { icon } from './icons.js';

const KEY = 'pneuma-layout1';
const DEFAULT = { w: [1, 1, 1.1], c: [false, false, false], s: {} };
const MIN = [220, 220, 320];       // narrowest a column may be dragged (px)
const WIDE = '(min-width: 1301px)'; // below this the layout stacks (see console.css) and the columns aren't draggable

let state = load();
const main = document.querySelector('main');
const panels = [...main.querySelectorAll(':scope > .panel')];

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.w?.length === 3 && s.c?.length === 3) return { ...DEFAULT, ...s, s: s.s || {} };
  } catch {}
  return structuredClone(DEFAULT);
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }

/* ---------- columns ---------- */
function apply() {
  panels.forEach((p, i) => p.classList.toggle('collapsed', state.c[i]));
  gutters.forEach((g, i) => g.classList.toggle('off', state.c[i] || state.c[i + 1]));
  if (!matchMedia(WIDE).matches) { main.style.gridTemplateColumns = ''; main.classList.remove('resizable'); return; }
  main.classList.add('resizable');
  const cols = [];
  panels.forEach((_, i) => {
    cols.push(state.c[i] ? '42px' : `minmax(${MIN[i]}px, ${state.w[i]}fr)`);
    if (i < panels.length - 1) cols.push('10px');
  });
  main.style.gridTemplateColumns = cols.join(' ');
}

// a gap you can drag between each pair of columns (double-click: back to the standard widths)
const gutters = panels.slice(0, -1).map((p, i) => {
  const g = document.createElement('div');
  g.className = 'gutter';
  g.title = 'Drag to resize · double-click to reset';
  g.setAttribute('role', 'separator');
  g.setAttribute('aria-orientation', 'vertical');
  p.after(g);
  g.addEventListener('pointerdown', (e) => {
    if (g.classList.contains('off') || !matchMedia(WIDE).matches) return;
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    const a = panels[i].getBoundingClientRect().width, b = panels[i + 1].getBoundingClientRect().width;
    const widths = panels.map((x) => x.getBoundingClientRect().width);
    const x0 = e.clientX;
    document.body.classList.add('resizing');
    const move = (ev) => {
      let d = ev.clientX - x0;
      d = Math.max(MIN[i] - a, Math.min(b - MIN[i + 1], d));
      widths[i] = a + d; widths[i + 1] = b - d;
      // keep proportions as fr so the layout still stretches with the window
      state.w = widths.map((w, k) => (state.c[k] ? state.w[k] : Math.round(w)));
      apply();
    };
    const up = () => {
      g.removeEventListener('pointermove', move);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing');
      save();
      dispatchEvent(new Event('resize')); // the projector preview rescales itself
    };
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
  g.addEventListener('dblclick', () => { state.w = [...DEFAULT.w]; apply(); save(); });
  return g;
});

/* ---------- collapsing ---------- */
function chevron(title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'collapse';
  b.title = title;
  b.innerHTML = icon('down', 14);
  return b;
}
panels.forEach((p, i) => {
  const ph = p.querySelector(':scope > .ph');
  const b = chevron('Collapse');
  ph.append(b);
  const toggle = () => { state.c[i] = !state.c[i]; b.title = state.c[i] ? 'Expand' : 'Collapse'; apply(); save(); dispatchEvent(new Event('resize')); };
  b.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  // a collapsed column is a thin strip: click anywhere on it to open it again
  p.addEventListener('click', (e) => { if (state.c[i] && !e.target.closest('.collapse')) toggle(); });
  b.title = state.c[i] ? 'Expand' : 'Collapse';
});
// The Bible and Service/Songs take turns: scripture and songs never go up at the same time, so opening one side
// folds the other away. (First run: the Bible starts folded.)
const RIVALS = { bible: ['service', 'songs'], service: ['bible'], songs: ['bible'] };
if (!('bible' in state.s)) state.s.bible = true;
const secs = {};
document.querySelectorAll('.sec[data-sec]').forEach((sec) => {
  const id = sec.dataset.sec, ph = sec.querySelector(':scope > .ph');
  const b = chevron('Collapse');
  ph.append(b);
  ph.classList.add('clickable');
  const set = (on) => { state.s[id] = on; sec.classList.toggle('collapsed', on); b.title = on ? 'Expand' : 'Collapse'; };
  secs[id] = set;
  set(!!state.s[id]);
  ph.addEventListener('click', (e) => {
    if (e.target.closest('button:not(.collapse), input, select, a')) return;
    openSec(id, !!state.s[id]);
  });
});
/** open (or fold) a section of the right column; opening folds its rivals */
export function openSec(id, open = true) {
  if (!secs[id]) return;
  secs[id](!open);
  if (open) for (const r of RIVALS[id] || []) secs[r]?.(true);
  save();
  dispatchEvent(new CustomEvent('pneuma-sec', { detail: { id, open } }));
}
apply();
matchMedia(WIDE).addEventListener('change', apply);
