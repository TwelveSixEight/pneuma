import { enter, pics } from './motion.js';

// The online library: Pneuma's own moving backgrounds (public/loops), shelves of hand-picked free videos and pictures
// (data/stock.json: each was looked at; add one by copying its entry from a search), and a search: Pexels through the server when it has a key
// (src/stock.js), otherwise Wikimedia Commons, asked from here.
// Used in the Media tab (js/media.js) and for choosing a background in the slide editor (js/studio.js).
//   item: { id, kind: 'video' | 'image', name, url, thumb, preview, w, h, dur, credit, license, page }

const LOOP_NAMES = [['light-from-above', 'Light from above'], ['gold-dust', 'Gold dust'], ['deep-water', 'Deep water'], ['sunrise', 'Sunrise'], ['aurora', 'Aurora'], ['stars', 'Stars'],
  ['royal-silk', 'Royal silk'], ['crimson-silk', 'Crimson silk'], ['midnight-silk', 'Midnight silk'], ['embers', 'Embers'], ['pasture', 'Green pasture'], ['linen', 'White linen']];
export const LOOPS = LOOP_NAMES.map(([f, name]) => ({ id: `loop-${f}`, kind: 'video', own: true, name, url: `/app/loops/${f}.mp4`, preview: `/app/loops/${f}.mp4`, thumb: `/app/loops/${f}.jpg`, w: 1920, h: 1080, dur: 12, credit: 'Pneuma', license: '' }));
const MOTION = 'Motion backgrounds';

// ---- Wikimedia Commons: only what's given away with no conditions (CC0 or public domain), so nothing needs a credit on
// screen. https://commons.wikimedia.org/w/api.php
const COMMONS = { name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org' };
const plain = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
const nice = (s) => plain(s).replace(/^File:/, '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ').slice(0, 90);
const FREE = /^(CC0|Public domain)/i;
export function fromCommons(d, kind) {
  return Object.values(d.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => {
    const v = (p.videoinfo || p.imageinfo)?.[0], meta = v?.extmetadata || {}, license = plain(meta.LicenseShortName?.value);
    if (!v || !FREE.test(license) || v.width < v.height * 1.2) return null;
    const x = { id: `commons-${p.pageid}`, kind, name: nice(p.title), credit: plain(meta.Artist?.value).slice(0, 80), license, page: v.descriptionurl };
    if (kind === 'image') {
      if (!/^image\/(jpeg|png|webp)$/.test(v.mime) || !v.thumburl) return null;
      const url = v.thumburl.split('?')[0]; // 1920 wide, which is all a projector needs
      return { ...x, url, thumb: url.replace('/1920px-', '/500px-'), w: v.thumbwidth, h: v.thumbheight };
    }
    if (!(v.duration >= 4 && v.duration <= 240)) return null;
    // the file as it was uploaded may be too old a kind for a browser (.ogv): use the WebM copies Commons makes
    const webm = (v.derivatives || []).filter((f) => /^video\/webm/.test(f.type || '') && f.height <= 1080).sort((a, b) => a.height - b.height);
    const best = webm[webm.length - 1];
    if (!best || best.height < 720) return null;
    return { ...x, url: best.src.split('?')[0], preview: webm[0].src.split('?')[0], thumb: (v.thumburl || '').split('?')[0], w: best.width, h: best.height, dur: Math.round(v.duration) };
  }).filter(Boolean);
}
export async function askCommons(kind, what) {
  const k = kind === 'video' ? 'vi' : 'ii';
  const url = `https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ origin: '*', action: 'query', format: 'json', ...what, prop: kind === 'video' ? 'videoinfo' : 'imageinfo',
    [`${k}prop`]: `url|size|mime|extmetadata${kind === 'video' ? '|derivatives' : ''}`, [`${k}urlwidth`]: kind === 'video' ? 500 : 1920, [`${k}extmetadatafilter`]: 'LicenseShortName|Artist' })}`;
  // Commons says it's too busy now and then, and answers a moment later
  for (const wait of [2000, 5000, 0]) {
    const r = await fetch(url, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000) });
    const d = r.ok ? await r.json() : null;
    if (d && !d.error) return d;
    if (wait) await new Promise((done) => setTimeout(done, wait));
  }
  throw new Error('The online library is busy right now. Try again in a moment.');
}
// Commons is also full of things nobody wants behind a verse: weather satellites, military footage, nudes in paintings
const NOT = { video: ['satellite', 'GOES', 'marines', 'army', 'navy', 'soldiers', 'troops', 'airmen', 'rocket', 'nude'], image: ['nude', 'naked', 'erotic', 'marines', 'army', 'navy', 'soldiers', 'airmen', 'chocolate', 'logo', 'car', 'bus', 'airport'] };
export async function searchCommons(kind, q, page = 1) {
  const words = q.replace(/[^\p{L}\p{N} '-]/gu, ' ').trim();
  const d = await askCommons(kind, { generator: 'search', gsrnamespace: 6, gsrlimit: 40, gsroffset: (page - 1) * 40,
    gsrsearch: `filetype:${kind === 'video' ? 'video' : 'bitmap'} ${words} filew:>${kind === 'video' ? 1200 : 1920} ${NOT[kind].filter((w) => !words.toLowerCase().includes(w.toLowerCase())).map((w) => `-${w}`).join(' ')} haswbstatement:P275=Q6938433|P6216=Q19652` });
  return { items: fromCommons(d, kind), more: !!d.continue, source: COMMONS };
}
// past a topic's own shelf come searches, one phrase after another: the topic's bare name also finds cars, logos and
// tower blocks with "sky" in the title
const ASK = {
  video: { 'Waterfalls & streams': ['waterfall', 'stream water', 'creek'], Sky: ['clouds time lapse', 'sunset', 'clouds'], Water: ['sea waves', 'ocean waves', 'lake water'], 'Stars & earth': ['milky way', 'aurora', 'earth orbit night'],
    Flowers: ['flowers', 'blossom', 'meadow'], Candlelight: ['candle', 'fire flames'], Snow: ['snowfall', 'snow forest', 'winter landscape'], Harvest: ['wheat field', 'grass wind', 'field sunset'] },
  image: { Sky: ['sunset clouds', 'sunrise clouds', 'dramatic clouds'], 'Light rays': ['crepuscular rays', 'sunbeams forest', 'sun rays clouds'], Water: ['sea sunset', 'lake reflection', 'waterfall', 'ocean waves'], Mountains: ['mountain landscape', 'snow mountains', 'alps panorama'],
    Forest: ['forest path', 'misty forest', 'autumn forest'], 'Stars & earth': ['milky way', 'starry sky', 'aurora borealis', 'nebula'], Cross: ['cross sunset', 'summit cross', 'wooden cross'], Church: ['church interior', 'stained glass window', 'cathedral interior'],
    Harvest: ['wheat field', 'barley field', 'harvest field'], Candles: ['candles', 'candle flame', 'votive candles'], Christmas: ['christmas lights', 'christmas tree', 'nativity scene'], Spring: ['spring blossom', 'cherry blossom', 'spring flowers', 'tulips'], Bible: ['bible', 'open book', 'old bible'] },
};
let viaServer = true; // until it says it has no key
async function search(kind, q, page) {
  if (viaServer) {
    const r = await fetch(`/api/stock/search?${new URLSearchParams({ kind, q, page })}`, { signal: AbortSignal.timeout(12000) }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (d?.items) return d;
    if (d?.free) viaServer = false;
  }
  return searchCommons(kind, q, page);
}

let shelvesP = null;
const shelves = () => (shelvesP ||= fetch('data/stock.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).catch(() => { shelvesP = null; return { video: {}, image: {} }; }));
export const secs = (n) => `${Math.floor(n / 60)}:${String(Math.round(n) % 60).padStart(2, '0')}`;

/** opts: { icon, esc, has(item), onPick(item), onAdd(item)?, hint, liveId()? } → { el, refresh } */
// It fills the space it has, and brings more as you near the end of it. New tiles are added after the ones already
// there, which stay as they are; where more are on their way, empty tiles hold their places.
export function stockBrowser(o) {
  const { icon, esc } = o;
  const el = document.createElement('div');
  el.className = 'stock';
  el.innerHTML = `
    <div class="stock-bar"><form class="filter" role="search">${icon('search', 15)}<input placeholder="Search free videos" autocomplete="off" spellcheck="false" aria-label="Search the online library"><button type="submit" class="stock-go">Search</button></form>
      <div class="seg" role="group" aria-label="Kind"><button type="button" data-kind="video" class="on" aria-pressed="true">${icon('video', 14)}Videos</button><button type="button" data-kind="image" aria-pressed="false">${icon('image', 14)}Pictures</button></div></div>
    <div class="stock-topics"></div>
    <div class="media-grid stock-grid"></div>
    <div class="stock-foot"></div>`;
  const $ = (s) => el.querySelector(s), input = $('input'), grid = $('.stock-grid');
  const st = { kind: 'video', topic: MOTION, q: '', items: [], page: 0, more: false, busy: false, error: '', source: null, empty: 0, phrase: 0 };
  let ask = 0; // the newest request: an older answer that arrives late is dropped
  let topics = { video: {}, image: {} };

  const WAIT = '<div class="mtile wait" aria-hidden="true"><span class="mthumb"></span><span class="mname"></span></div>';
  const tile = (x) => `<div class="mtile" data-sid="${esc(x.id)}" data-tip-all role="button" tabindex="0" title="${esc(x.name)}${x.own ? '' : ` · ${esc([x.credit, x.license].filter(Boolean).join(' · '))}`}${o.hint ? `\n${esc(o.hint)}` : ''}">
      <span class="mthumb"><img class="pic" src="${esc(x.thumb)}" alt="" decoding="async" draggable="false">${x.kind === 'video' ? `<b class="mdur">${icon('play', 10)}${secs(x.dur)}</b>` : ''}</span>
      <span class="mname">${esc(x.name)}</span></div>`;
  // on screen, and in your Media: put on the tiles that are already there
  function mark() {
    const at = new Map(st.items.map((x) => [x.id, x]));
    for (const t of grid.querySelectorAll('[data-sid]')) {
      const x = at.get(t.dataset.sid); if (!x) continue;
      const mine = o.has?.(x), live = !!mine && o.liveId?.() === mine.id, was = t.querySelector('.mlive'), add = t.querySelector('.sadd'), want = !o.onAdd ? '' : mine ? 'in' : 'add';
      t.classList.toggle('live', live);
      if (live && !was) t.querySelector('.mthumb').insertAdjacentHTML('beforeend', '<b class="mlive"><i class="mn-dot"></i>On screen</b>');
      if (!live) was?.remove();
      if (t.dataset.add === want) continue;
      t.dataset.add = want; add?.remove();
      if (want) t.insertAdjacentHTML('beforeend', mine ? '<span class="sadd in" title="In your Media">✓</span>' : `<button type="button" class="sadd icon-btn" data-add title="Add to your Media without showing it">${icon('plus', 13)}</button>`);
    }
  }
  function paintTopics() {
    const names = [...(st.kind === 'video' ? [MOTION] : []), ...Object.keys(topics[st.kind] || {})], box = $('.stock-topics');
    if (box.dataset.names !== names.join('|')) {
      box.dataset.names = names.join('|');
      box.innerHTML = names.map((t) => `<button type="button" data-topic="${esc(t)}">${esc(t)}</button>`).join('');
    }
    for (const b of box.children) b.classList.toggle('on', !st.q && b.dataset.topic === st.topic);
  }
  function paint() {
    for (const b of el.querySelectorAll('[data-kind]')) { b.classList.toggle('on', b.dataset.kind === st.kind); b.setAttribute('aria-pressed', String(b.dataset.kind === st.kind)); }
    input.placeholder = st.kind === 'video' ? 'Search free videos' : 'Search free pictures';
    paintTopics();
    const found = !st.busy && !st.error && !st.items.length && !st.more;
    $('.stock-foot').innerHTML = st.error ? `<p>${esc(st.error)}</p><button type="button" data-again>Try again</button>`
      : found ? `<p>Nothing found for “${esc(st.q || st.topic)}”. Try a simpler word, like <b>sky</b> or <b>water</b>.</p>`
      : st.busy || st.more ? '' : `<p>${st.source ? `From <a href="${esc(st.source.url)}" target="_blank" rel="noopener">${esc(st.source.name)}</a>, free to use` : 'Free to use, no credit needed'}</p>`;
    mark();
  }
  const columns = () => getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const scroller = () => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p; return document.body; };
  // empty tiles: the rest of the last row, and on for as long as there's space in view (two rows at least)
  function hold() {
    grid.querySelectorAll('.wait').forEach((w) => w.remove());
    if (!st.more || st.error || !grid.offsetWidth) return;
    const n = columns(), tiles = grid.querySelectorAll('.mtile'), after = [...grid.children].reverse().findIndex((c) => c.matches('.stock-head'));
    const last = after < 0 ? tiles.length : after, row = (grid.clientWidth / n) * 9 / 16 + 40, box = scroller().getBoundingClientRect(), k = el.getBoundingClientRect().width / el.offsetWidth || 1;
    const room = (box.bottom - grid.getBoundingClientRect().bottom) / k;
    grid.insertAdjacentHTML('beforeend', WAIT.repeat(((n - (last % n)) % n) + n * Math.min(8, Math.max(2, Math.ceil(room / row)))));
  }
  function add(list, head = '') {
    grid.querySelectorAll('.wait').forEach((w) => w.remove());
    const from = grid.children.length;
    grid.insertAdjacentHTML('beforeend', (head ? `<h3 class="stock-head">${esc(head)}</h3>` : '') + list.map(tile).join(''));
    st.items.push(...list);
    pics(grid);
    [...grid.children].slice(from).forEach((t, i) => enter(t, { y: 10, ms: 260 + Math.min(i, 12) * 25 }));
    hold(); paint();
  }
  // near the end of what's there (within a screen of it)? bring the next lot
  function near() {
    if (st.busy || st.error || !st.more || !el.getClientRects().length) return;
    const box = scroller().getBoundingClientRect(), first = grid.querySelector('.wait');
    if ((first || $('.stock-foot')).getBoundingClientRect().top < box.bottom + box.height) more();
  }
  async function more() {
    const me = ++ask;
    // after Pneuma's own backgrounds come the shelves, one after another
    if (!st.q && st.topic === MOTION) {
      const next = Object.keys(topics.video)[st.page];
      st.more = st.page + 1 < Object.keys(topics.video).length;
      st.page += 1;
      if (next) add(topics.video[next], next);
      return near();
    }
    const page = st.page + 1, phrases = st.q ? [st.q] : ASK[st.kind][st.topic] || [st.topic];
    Object.assign(st, { busy: true, error: '' });
    hold(); paint();
    let list = [];
    try {
      const d = await search(st.kind, phrases[st.phrase], page);
      if (me !== ask) return;
      const seen = new Set(st.items.map((x) => x.id));
      list = d.items.filter((x) => !seen.has(x.id));
      st.empty = list.length ? 0 : st.empty + 1;
      const on = d.more && st.empty < 4 && (st.q || page < 4); // four pages running with none we can use is the end of a search; a topic's phrase gives its best four
      Object.assign(st, on ? { page, more: true } : { page: 0, phrase: st.phrase + 1, more: st.phrase + 1 < phrases.length, empty: 0 }, { source: d.source });
    } catch (err) {
      if (me !== ask) return;
      st.error = navigator.onLine === false || ['TypeError', 'TimeoutError', 'AbortError'].includes(err.name) ? 'The online library can’t be reached. The motion backgrounds and your own media still work.' : err.message;
    }
    st.busy = false;
    add(list);
    near();
  }
  addEventListener('online', () => { if (st.error) { st.error = ''; near(); } }); // the internet is back: carry on
  let soon = 0;
  const look = () => { soon ||= requestAnimationFrame(() => { soon = 0; near(); }); };
  document.addEventListener('scroll', (e) => { if (e.target !== document && e.target.contains(el)) look(); }, { capture: true, passive: true });
  let wide = 0;
  new ResizeObserver(() => { const w = grid.offsetWidth ? columns() : 0; if (w !== wide) { wide = w; if (w) hold(); } look(); }).observe(el); // shown, or the window changed size

  // another topic, kind or search: what was there goes, the new one starts at the top
  function start(next, list, x = 0) {
    ask++;
    Object.assign(st, { q: '', items: [], page: 0, more: false, busy: false, error: '', source: null, empty: 0, phrase: 0 }, next);
    grid.innerHTML = '';
    const box = scroller(), top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (el.isConnected && top < 0) box.scrollTop += top / (box.getBoundingClientRect().width / box.offsetWidth || 1);
    if (list.length) add(list); else { hold(); paint(); }
    enter(grid, { x, ms: 300 });
    near();
  }
  function openTopic(t) {
    const names = ['', ...[...$('.stock-topics').children].map((b) => b.dataset.topic)], way = names.indexOf(t) - names.indexOf(st.topic);
    input.value = '';
    start({ topic: t, more: t !== MOTION || Object.keys(topics.video).length > 0 }, t === MOTION ? LOOPS : topics[st.kind]?.[t] || [], Math.sign(way) * 28);
  }
  $('form').onsubmit = (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return openTopic(st.topic);
    start({ q, more: true }, []);
  };
  const byId = (e) => st.items.find((x) => x.id === e.target.closest('[data-sid]')?.dataset.sid);
  el.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]')?.dataset.kind;
    if (k) {
      if (k === st.kind) return;
      st.kind = k;
      paintTopics();
      const q = input.value.trim();
      if (st.q && q) return $('form').requestSubmit();
      return openTopic(k === 'video' ? MOTION : Object.keys(topics.image)[0] || 'Nature');
    }
    const t = e.target.closest('[data-topic]');
    if (t) return openTopic(t.dataset.topic);
    if (e.target.closest('[data-again]')) return more();
    const x = byId(e);
    if (!x) return;
    if (e.target.closest('[data-add]')) o.onAdd(x); else o.onPick(x);
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.sid) { e.preventDefault(); o.onPick(byId(e)); } });
  // a video plays (small and silent) while the pointer rests on it
  let playing = null, hoverT = 0;
  const stop = () => { clearTimeout(hoverT); playing?.remove(); playing = null; };
  el.addEventListener('pointerover', (e) => {
    const t = e.target.closest('.mtile[data-sid]');
    if (!t || e.pointerType === 'touch' || t.contains(e.relatedTarget)) return;
    stop();
    const x = byId(e);
    if (!x?.preview) return;
    hoverT = setTimeout(() => {
      playing = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, src: x.preview });
      t.querySelector('.pic').after(playing);
      playing.play().catch(() => {});
    }, 220);
  });
  el.addEventListener('pointerout', (e) => { const t = e.target.closest('.mtile[data-sid]'); if (t && !t.contains(e.relatedTarget)) stop(); });

  openTopic(MOTION);
  shelves().then((d) => { topics = d; if (st.topic === MOTION && !st.q && !st.page) st.more = true; hold(); paint(); near(); });
  return { el, refresh: mark, focus: () => input.focus() };
}
