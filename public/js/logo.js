// The πα logo writing itself: the frame draws, the corner handles pop in, then a pen writes π and α in stroke order.
// The pen strokes are a mask over the real GFS Didot glyphs, so the animation lands exactly on the logo.
const INK = [
  ['M19.4 27.8 C19.8 25, 22 24.2, 25 24.3 L37.8 23.6', 0.74, 0.38],
  ['M25.4 24.8 C25.2 29, 24.8 33.5, 22.1 37.2', 1.1, 0.28],
  ['M32.5 24.4 C32.2 28, 32.3 32, 33.5 34.2 C34.1 35.3, 35.4 35, 36.2 34.2', 1.36, 0.34],
  ['M52 28 C50.5 23.5, 46.5 21.8, 44.2 24.8 C41.6 28, 41.2 34.5, 43.3 37 C45.6 39.2, 49.5 36, 52 30.5', 1.74, 0.52],
  ['M56.6 23.2 C54.5 27, 52.6 31, 53.6 35 C54.2 37.2, 56 37.4, 57.4 36.4', 2.24, 0.36],
];
let n = 0;
export function penLogo(svg, { color = '#e8c07a' } = {}) {
  if (!svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const id = `pa-ink-${n++}`;
  svg.classList.add('pen');
  svg.innerHTML = `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="76" height="52"><g fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${INK.map(([d, at, dur]) => `<path class="ink" pathLength="1" style="--at:${at}s;--d:${dur}s" d="${d}"/>`).join('')}</g></mask></defs>
    <rect class="fr" pathLength="1" x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/>
    <text x="38" y="37.5" text-anchor="middle" font-family="'GFS Didot', Didot, Georgia, serif" font-size="31" fill="${color}" mask="url(#${id})">πα</text>
    <g class="hd" fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/><rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g>`;
  const parts = svg.querySelectorAll('.fr, .ink, .hd rect');
  parts.forEach((el) => { if (el.closest('.hd')) el.style.transform = 'scale(0)'; else el.style.strokeDashoffset = 1; if (el.classList.contains('ink')) el.style.opacity = 0; });
  const play = () => { parts.forEach((el) => { el.style.strokeDashoffset = el.style.opacity = el.style.transform = ''; }); svg.classList.remove('play'); svg.getBoundingClientRect(); svg.classList.add('play'); };
  let busy = false;
  svg.parentElement?.addEventListener('mouseenter', () => { if (busy || !svg.classList.contains('play')) return; busy = true; play(); setTimeout(() => { busy = false; }, 2700); });
  Promise.race([document.fonts.load("31px 'GFS Didot'"), new Promise((r) => setTimeout(r, 1500))]).then(play);
}
