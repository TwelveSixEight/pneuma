// Typefaces a slide can use (Google Fonts). Loaded by the projector only when a slide asks for one.
// A plain script (not a module) so the projector page and the console can both read it.
globalThis.PNEUMA_FONTS = [
  // [name, Google Fonts family spec, group]
  ['Newsreader', 'Newsreader:opsz,wght@6..72,400;6..72,500;6..72,600;6..72,700', 'Serif'],
  ['Playfair Display', 'Playfair+Display:wght@400;500;600;700', 'Serif'],
  ['EB Garamond', 'EB+Garamond:wght@400;500;600;700', 'Serif'],
  ['Cormorant Garamond', 'Cormorant+Garamond:wght@400;500;600;700', 'Serif'],
  ['Lora', 'Lora:wght@400;500;600;700', 'Serif'],
  ['PT Serif', 'PT+Serif:wght@400;700', 'Serif'],
  ['Instrument Serif', 'Instrument+Serif', 'Serif'],
  ['Inter', 'Inter:wght@400;500;600;700', 'Sans'],
  ['Inter Tight', 'Inter+Tight:wght@400;500;600;700', 'Sans'],
  ['Montserrat', 'Montserrat:wght@400;500;600;700', 'Sans'],
  ['Poppins', 'Poppins:wght@400;500;600;700', 'Sans'],
  ['Sora', 'Sora:wght@400;500;600;700', 'Sans'],
  ['Thasadith', 'Thasadith:wght@400;700', 'Sans'],
  ['Oswald', 'Oswald:wght@400;500;600;700', 'Display'],
  ['Bebas Neue', 'Bebas+Neue', 'Display'],
];
globalThis.loadPneumaFont = (name) => {
  const f = globalThis.PNEUMA_FONTS.find((x) => x[0] === name);
  if (!f || document.querySelector(`link[data-font="${f[0]}"]`)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.dataset.font = f[0];
  l.href = `https://fonts.googleapis.com/css2?family=${f[1]}&display=swap`;
  document.head.appendChild(l);
};
