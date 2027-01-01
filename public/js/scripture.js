// How scripture looks on the TVs: the templates, and which one this church uses. Kept in the church's setup
// (profile.scripture), so every computer signed in to the church shows the same slide:
//   { use: 'classic', edits: { <template id>: style }, mine: [{ id, name, style }] }
// A change made to a template is kept under that template, so trying another one never loses it.
//
// A style is what the projector reads (display.html, scriptureLook): everything a slide has (font, size, weight, text,
// accent, bg, bgImage, bgVideo, dim, logo, align, pos) plus
//   refAt   top | bottom | side | corner      where the reference goes ('' = top)
//   refLook plain | caps | pill | block       how it's drawn
//   refSize %                                 its size
//   ver     ref | corner | off                the version's name: beside the reference, in the corner, or left out
//   nums    auto | all | off                  verse numbers: only for several verses, always, never
//   valign  middle | top | bottom             where the words sit on the screen
//   panel   none | box | frame | band         a box behind them, a line around them, or a band across the bottom
//   shade %                                   how solid the box or band is
//   quotes  true                              “ ” around the verse

const loop = (name, dim) => ({ bgVideo: `/app/loops/${name}.mp4`, bgImage: `/app/loops/${name}.jpg`, dim });

export const TEMPLATES = [
  { id: 'classic', name: 'Classic', style: {} },
  { id: 'centre', name: 'Centred', style: { align: 'center', refAt: 'bottom', quotes: true } },
  { id: 'lower', name: 'Lower third', style: { panel: 'band', shade: 88, size: 80, refLook: 'caps', ...loop('light-from-above', 10) } },
  { id: 'living-water', name: 'Living water', style: { align: 'center', refAt: 'bottom', refLook: 'caps', weight: '500', text: '#ffffff', accent: '#a8ecf5', ...loop('deep-water', 35) } },
  { id: 'glory', name: 'Glory', style: { align: 'center', refLook: 'pill', valign: 'bottom', font: 'Cormorant Garamond', weight: '600', size: 110, text: '#fffaf0', accent: '#ffe3a3', ...loop('light-from-above', 30) } },
  { id: 'side', name: 'Side by side', style: { refAt: 'side', size: 95 } },
  { id: 'framed', name: 'Framed', style: { align: 'center', panel: 'frame', refLook: 'pill', size: 90 } },
  { id: 'card', name: 'Card', style: { panel: 'box', shade: 78, size: 88, refLook: 'block', bg: '#0a0a12', text: '#ffffff', accent: '#c9b2ff', ...loop('royal-silk', 10) } },
  { id: 'bold', name: 'Bold', style: { font: 'Montserrat', weight: '700', size: 92, refLook: 'block', ver: 'corner' } },
  { id: 'paper', name: 'Paper', style: { font: 'EB Garamond', weight: '500', size: 105, bg: '#f4eee2', text: '#221b12', accent: '#8a4b1f', ver: 'corner', ...loop('linen', 0) } },
  { id: 'quiet', name: 'Quiet', style: { refAt: 'corner', ver: 'corner', weight: '400', refSize: 75, size: 110 } },
  { id: 'night', name: 'Night sky', style: { align: 'center', refAt: 'bottom', quotes: true, font: 'Playfair Display', weight: '500', size: 94, text: '#f5f6ff', accent: '#b9c8ff', ...loop('stars', 25) } },
];

// what the previews show before the Bible has loaded (onboarding), and the editor's first sample
export const SAMPLE = { type: 'verse', label: 'John 3:16', translation: 'KJV', verses: [{ n: 16, t: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' }] };

const clean = (d) => ({ use: d?.use || 'classic', edits: { ...(d?.edits || {}) }, mine: [...(d?.mine || [])] });
export const all = (d) => [...TEMPLATES, ...(d?.mine || [])];
export const styleOf = (d, id) => d?.edits?.[id] || all(d).find((t) => t.id === id)?.style || {};
/** the style on the TVs right now */
export const inUse = (d) => styleOf(d, d?.use || 'classic');
export const nameOf = (d, id = d?.use || 'classic') => all(d).find((t) => t.id === id)?.name || 'Classic';
export const edited = (d, id) => !!d?.edits?.[id];

export const withUse = (d, id) => ({ ...clean(d), use: id });
export function withStyle(d, id, style) {
  const n = clean(d), i = n.mine.findIndex((t) => t.id === id);
  if (i >= 0) n.mine[i] = { ...n.mine[i], style }; // one of the church's own: changed itself
  else n.edits[id] = style;
  return n;
}
export function withoutEdits(d, id) { const n = clean(d); delete n.edits[id]; return n; }
export function withCopy(d, from, name) {
  const id = `my-${Date.now().toString(36)}`, n = clean(d);
  n.mine.push({ id, name, style: structuredClone(styleOf(d, from)) });
  return [n, id];
}
export function withName(d, id, name) { const n = clean(d); n.mine = n.mine.map((t) => (t.id === id ? { ...t, name } : t)); return n; }
export function without(d, id) { const n = clean(d); n.mine = n.mine.filter((t) => t.id !== id); if (n.use === id) n.use = 'classic'; return n; }
