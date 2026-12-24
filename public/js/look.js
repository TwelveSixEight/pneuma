// Dark (the default) or light: the sun / moon button in the top bar and Settings → Display. Remembered on this computer.
// The first paint is set by the small script at the top of index.html, so there's no flash of the wrong one.
const KEY = 'pneuma-look', root = document.documentElement;
export const look = () => (root.dataset.look === 'light' ? 'light' : 'dark');
export function setLook(v) {
  root.dataset.look = v === 'light' ? 'light' : 'dark';
  try { localStorage.setItem(KEY, look()); } catch {}
  paint();
}
function paint() {
  const b = document.getElementById('lookBtn'), t = look() === 'dark' ? 'Light screen' : 'Dark screen, for a dim room';
  if (b) { b.title = t; b.setAttribute('aria-label', t); }
  document.querySelectorAll('#lookSeg button').forEach((x) => { const on = x.dataset.v === look(); x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
}
document.getElementById('lookBtn')?.addEventListener('click', () => setLook(look() === 'dark' ? 'light' : 'dark'));
document.getElementById('lookSeg')?.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLook(b.dataset.v); });
paint();
