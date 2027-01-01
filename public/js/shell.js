// The console's frame: the theme switch, the sidebar's open/close button, and the voice wave on the listen button.
import { icon } from './icons.js';
import './wave.js';
import './tip.js';
import { melt } from './motion.js';
import { setUiPref, uiPref } from './scale.js';
const root = document.documentElement;

// the theme: light, the computer's own, or night. Open, the sidebar shows all three; closed, one button steps through them
const look = document.getElementById('look'), PREFS = ['light', 'system', 'dark'], NAME = { light: 'Light', system: 'Same as this computer', dark: 'Night' }, night = matchMedia('(prefers-color-scheme: dark)');
let pref = root.dataset.pref || 'dark';
look.innerHTML = PREFS.map((k) => `<button type="button" role="radio" data-pref="${k}" title="${NAME[k]}" aria-label="${NAME[k]}">${icon({ light: 'sun', system: 'system', dark: 'moon' }[k], 20)}</button>`).join('');
function setLook(p) {
  pref = p; root.dataset.pref = p; root.dataset.look = p === 'system' ? (night.matches ? 'dark' : 'light') : p;
  look.style.setProperty('--at', PREFS.indexOf(p));
  for (const b of look.children) { const on = b.dataset.pref === p; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
}
const choose = (p, focus) => { try { localStorage.setItem('pneuma-look', p); } catch {} melt(() => { setLook(p); if (focus) look.querySelector(`[data-pref="${p}"]`).focus(); }); };
const step = (n) => PREFS[(PREFS.indexOf(pref) + n + 3) % 3];
look.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) choose(b.dataset.pref === pref && !root.classList.contains('rail-open') ? step(1) : b.dataset.pref, true); });
look.addEventListener('keydown', (e) => { const n = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (n) { e.preventDefault(); e.stopPropagation(); choose(step(n), true); } });
night.addEventListener('change', () => { if (pref === 'system') melt(() => setLook('system')); });
setLook(pref);

// the sidebar opens and closes with its own button, and stays how it was left
const rail = document.getElementById('railBtn');
const paintRail = () => { const open = root.classList.contains('rail-open'); rail.setAttribute('aria-expanded', open); rail.title = open ? 'Close the sidebar' : 'Open the sidebar'; rail.setAttribute('aria-label', rail.title); };
rail.addEventListener('click', () => { const open = root.classList.toggle('rail-open'); try { localStorage.setItem('pneuma-rail', open ? 'open' : 'closed'); } catch {} paintRail(); });
document.querySelector('.rail').addEventListener('transitionend', (e) => { if (e.propertyName === 'width') setUiPref(uiPref()); }); // Auto size checks again that the top bar holds all its buttons
paintRail();
