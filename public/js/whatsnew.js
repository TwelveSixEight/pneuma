// "What's new": what Pneuma has gained since this computer last opened it, a page for each thing, shown with the real
// slides and videos. Opens by itself once per update for a church that already knows the console (a new one gets the
// tour, js/tour.js), never over a service in progress, and any time from the rail. Add the next update on top, with a
// new id, and it shows again.
import { icon } from './icons.js';
import { enter } from './motion.js';
import { LOOPS } from './stock.js';
import { TEMPLATES, SAMPLE } from './scripture.js';

const KEY = 'pneuma-news';
const loopOf = (id) => LOOPS.find((l) => l.id === `loop-${id}`);
const NEWS = {
  id: '2027-01',
  pages: [
    { title: 'An online library of videos and pictures', go: 'media', act: 'Open the library',
      text: 'Moving backgrounds made for Pneuma, and thousands of free videos and pictures, right in the Media tab.',
      how: ['Open <b>Media</b>, then <b>Online library</b>.', 'Pick a topic or search for anything: sky, water, candles.', 'Click one and it’s on the TVs. It’s saved to your Media too, so it plays without internet.'] },
    { title: 'Design how your verses look', go: 'verse', act: 'Design your verses',
      text: 'Twelve templates for scripture, and everything about them can be changed.',
      how: ['Press <b>Verse design</b> above the projector preview.', 'Pick a template. Set where the reference, the version and the verse numbers go, or drag them.', 'Add a picture or moving background, then press <b>Use for scripture</b>.'] },
    { title: 'Moving backgrounds behind songs and slides', go: 'slides', act: 'Edit your slides',
      text: 'The same library is in the slide and song editors, so lyrics and notices can have a background in two clicks.',
      how: ['Open a song with <b>Edit</b>, or press <b>Edit slides</b>.', 'Under <b>Background</b>, press <b>Library</b>.', 'Slide <b>Darken</b> until the words stand out.'] },
  ],
};
const seen = () => { try { return localStorage.getItem(KEY) === NEWS.id; } catch { return true; } };
const btn = () => document.getElementById('newsBtn');
export function newsSeen() { try { localStorage.setItem(KEY, NEWS.id); } catch {} btn()?.classList.remove('fresh'); }

/** d: { look() → { theme, font, brand }, go(where) } */
export function initNews(d) {
  const dlg = document.createElement('dialog');
  dlg.className = 'news';
  dlg.setAttribute('aria-labelledby', 'newsTitle');
  dlg.innerHTML = `<div class="news-show" aria-hidden="true"></div>
    <div class="news-copy"><div class="tour-count"></div><h2 id="newsTitle"></h2><p></p><ol></ol>
      <div class="news-acts"><button type="button" data-try></button><span></span><button type="button" data-back>Back</button><button type="button" class="primary" data-next></button></div></div>
    <button type="button" class="icon-btn news-x" data-close title="Close (Esc)">${icon('close', 16)}</button>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  let i = 0, timer = 0;

  // the projector page itself, showing one payload after another
  function slides(list) {
    $('.news-show').innerHTML = '<div class="news-slide"><iframe src="display.html?still" tabindex="-1"></iframe></div><b class="news-tag"></b>';
    const f = $('iframe'), box = f.parentElement;
    const fit = new ResizeObserver(() => { f.style.transform = `scale(${box.clientWidth / 1600})`; });
    fit.observe(box);
    let k = 0;
    const show = () => {
      if (!f.isConnected) { clearInterval(timer); fit.disconnect(); return; }
      const [name, p] = list[k++ % list.length];
      try { f.contentWindow.receive({ ...d.look(), ...p }); } catch {}
      $('.news-tag').textContent = name;
    };
    f.addEventListener('load', () => { show(); clearInterval(timer); timer = setInterval(show, 2600); });
  }
  const SHOW = {
    media() {
      $('.news-show').innerHTML = `<div class="news-loops">${['light-from-above', 'deep-water', 'aurora', 'sunrise', 'royal-silk', 'embers'].map((n) => { const l = loopOf(n); return `<video src="${l.url}" poster="${l.thumb}" muted loop autoplay playsinline></video>`; }).join('')}</div>`;
    },
    verse: () => slides(['living-water', 'framed', 'glory', 'side', 'card', 'paper', 'lower'].map((id) => TEMPLATES.find((t) => t.id === id)).map((t) => [t.name, { ...SAMPLE, scripture: t.style }])),
    slides: () => slides(['stars', 'gold-dust', 'pasture'].map((n) => { const l = loopOf(n); return [l.name, { type: 'song', title: 'Amazing Grace', group: '', lines: ['Amazing grace! How sweet the sound', 'That saved a wretch like me!'], style: { bgVideo: l.url, bgImage: l.thumb, dim: 30, logo: false, text: '#ffffff' } }]; })),
  };
  function page(n) {
    clearInterval(timer);
    const was = i; i = n;
    const p = NEWS.pages[i], last = i === NEWS.pages.length - 1;
    $('.tour-count').textContent = `What’s new · ${i + 1} of ${NEWS.pages.length}`;
    $('h2').textContent = p.title;
    $('.news-copy > p').textContent = p.text;
    $('ol').innerHTML = p.how.map((h) => `<li><span>${h}</span></li>`).join('');
    $('[data-try]').textContent = p.act;
    $('[data-back]').hidden = !i;
    $('[data-next]').textContent = last ? 'Done' : 'Next';
    SHOW[p.go]();
    if (was !== n) for (const s of ['.news-show', 'h2', '.news-copy > p', 'ol']) enter($(s), { x: n > was ? 28 : -28 });
    $('[data-next]').focus({ preventScroll: true });
  }
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    if (e.target.closest('[data-back]')) return page(i - 1);
    if (e.target.closest('[data-next]')) return i < NEWS.pages.length - 1 ? page(i + 1) : dlg.close();
    if (e.target.closest('[data-try]')) { const w = NEWS.pages[i].go; dlg.close(); d.go(w); }
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && i < NEWS.pages.length - 1) page(i + 1);
    if (e.key === 'ArrowLeft' && i) page(i - 1);
  });
  dlg.addEventListener('close', () => { clearInterval(timer); newsSeen(); setTimeout(() => { if (!dlg.open) $('.news-show').innerHTML = ''; }, 300); }); // emptied once it has closed
  const open = () => { if (!dlg.open) { dlg.showModal(); page(0); } };
  btn().onclick = open;
  btn().classList.toggle('fresh', !seen());
  return { open, maybe: () => { if (!seen() && !document.querySelector('dialog[open]')) open(); } };
}
