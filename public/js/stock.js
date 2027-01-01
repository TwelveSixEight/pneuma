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
  const r = await fetch(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ origin: '*', action: 'query', format: 'json', ...what, prop: kind === 'video' ? 'videoinfo' : 'imageinfo',
    [`${k}prop`]: `url|size|mime|extmetadata${kind === 'video' ? '|derivatives' : ''}`, [`${k}urlwidth`]: kind === 'video' ? 500 : 1920, [`${k}extmetadatafilter`]: 'LicenseShortName|Artist' })}`, { referrerPolicy: 'no-referrer' });
  const d = r.ok ? await r.json() : null;
  if (!d || d.error) throw new Error('The online library is busy right now. Try again in a moment.');
  return d;
}
// Commons is also full of things nobody wants behind a verse: weather satellites, military footage, nudes in paintings
const NOT = { video: ['satellite', 'GOES', 'marines', 'army', 'navy', 'soldiers', 'troops', 'airmen', 'rocket', 'nude'], image: ['nude', 'naked', 'erotic', 'marines', 'army', 'navy', 'soldiers', 'airmen', 'chocolate'] };
export async function searchCommons(kind, q, page = 1) {
  const words = q.replace(/[^\p{L}\p{N} '-]/gu, ' ').trim();
  const d = await askCommons(kind, { generator: 'search', gsrnamespace: 6, gsrlimit: 40, gsroffset: (page - 1) * 40,
    gsrsearch: `filetype:${kind === 'video' ? 'video' : 'bitmap'} ${words} filew:>${kind === 'video' ? 1200 : 1920} ${NOT[kind].filter((w) => !words.toLowerCase().includes(w.toLowerCase())).map((w) => `-${w}`).join(' ')} haswbstatement:P275=Q6938433|P6216=Q19652` });
  return { items: fromCommons(d, kind), more: !!d.continue, source: COMMONS };
}
let viaServer = true; // until it says it has no key
async function search(kind, q, page) {
  if (viaServer) {
    const r = await fetch(`/api/stock/search?${new URLSearchParams({ kind, q, page })}`).catch(() => null);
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
export function stockBrowser(o) {
  const { icon, esc } = o;
  const el = document.createElement('div');
  el.className = 'stock';
  el.innerHTML = `
    <div class="stock-bar"><form class="filter" role="search">${icon('search', 15)}<input placeholder="Search free videos" autocomplete="off" spellcheck="false" aria-label="Search the online library"><button type="submit" class="stock-go">Search</button></form>
      <div class="seg" role="group" aria-label="Kind"><button type="button" data-kind="video" class="on">${icon('video', 14)}Videos</button><button type="button" data-kind="image">${icon('image', 14)}Pictures</button></div></div>
    <div class="stock-topics"></div>
    <div class="media-grid stock-grid"></div>
    <div class="stock-foot"></div>`;
  const $ = (s) => el.querySelector(s), input = $('input');
  const st = { kind: 'video', topic: MOTION, q: '', items: [], page: 0, more: false, busy: false, error: '', source: null };
  let ask = 0; // the newest request: an older answer that arrives late is dropped
  let topics = { video: {}, image: {} };

  function tile(x) {
    const mine = o.has?.(x), live = mine && o.liveId?.() === mine.id;
    return `<div class="mtile ${live ? 'live' : ''}" data-sid="${esc(x.id)}" data-tip-all role="button" tabindex="0" title="${esc(x.name)}${x.own ? '' : ` · ${esc([x.credit, x.license].filter(Boolean).join(' · '))}`}${o.hint ? `\n${esc(o.hint)}` : ''}">
      <span class="mthumb" style="background-image:url('${esc(String(x.thumb).replace(/'/g, '%27'))}')">
        ${x.kind === 'video' ? `<b class="mdur">${icon('play', 10)}${secs(x.dur)}</b>` : ''}${live ? '<b class="mlive"><i class="mn-dot"></i>On screen</b>' : ''}</span>
      <span class="mname">${esc(x.name)}</span>
      ${!o.onAdd ? '' : mine ? '<span class="sadd in" title="In your Media">✓</span>' : `<button type="button" class="sadd icon-btn" data-add title="Add to your Media without showing it">${icon('plus', 13)}</button>`}</div>`;
  }
  function render() {
    for (const b of el.querySelectorAll('[data-kind]')) { b.classList.toggle('on', b.dataset.kind === st.kind); b.setAttribute('aria-pressed', String(b.dataset.kind === st.kind)); }
    input.placeholder = st.kind === 'video' ? 'Search free videos' : 'Search free pictures';
    const names = [...(st.kind === 'video' ? [MOTION] : []), ...Object.keys(topics[st.kind] || {})];
    $('.stock-topics').innerHTML = names.map((t) => `<button type="button" data-topic="${esc(t)}" class="${!st.q && t === st.topic ? 'on' : ''}">${esc(t)}</button>`).join('');
    $('.stock-grid').innerHTML = st.items.map(tile).join('') + (st.busy ? '<div class="mtile wait"><span class="mthumb"></span></div>'.repeat(st.items.length ? 3 : 9) : '');
    const found = !st.busy && !st.error && !st.items.length;
    $('.stock-foot').innerHTML = st.error ? `<p>${esc(st.error)}</p><button type="button" data-again>Try again</button>`
      : found ? `<p>Nothing found for “${esc(st.q || st.topic)}”. Try a simpler word, like <b>sky</b> or <b>water</b>.</p>`
      : st.busy ? '' : `${st.more ? '<button type="button" data-more>Show more</button>' : ''}<p>${st.source ? `From <a href="${esc(st.source.url)}" target="_blank" rel="noopener">${esc(st.source.name)}</a>, free to use` : st.topic === MOTION && !st.q ? 'Made by Pneuma: they loop without a jump' : 'Free to use, no credit needed'}</p>`;
  }
  async function more() {
    const me = ++ask, page = st.page + 1;
    Object.assign(st, { busy: true, error: '' });
    render();
    try {
      const d = await search(st.kind, st.q || st.topic, page);
      if (me !== ask) return;
      const seen = new Set(st.items.map((x) => x.id));
      st.items.push(...d.items.filter((x) => !seen.has(x.id)));
      Object.assign(st, { page, more: d.more, source: d.source });
      if (!d.items.length && d.more && page < 4) { st.busy = false; return more(); } // this page held none we can use: look on
    } catch (err) {
      if (me !== ask) return;
      st.error = navigator.onLine === false ? 'No internet. The motion backgrounds and your own media still work.' : err.message;
    }
    st.busy = false;
    render();
  }
  function openTopic(t) {
    ask++;
    const list = t === MOTION ? LOOPS : topics[st.kind]?.[t] || [];
    Object.assign(st, { topic: t, q: '', items: [...list], page: 0, more: t !== MOTION, busy: false, error: '', source: null });
    input.value = '';
    render();
  }
  $('form').onsubmit = (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return openTopic(st.topic);
    Object.assign(st, { q, items: [], page: 0, more: false, source: null });
    more();
  };
  const byId = (e) => st.items.find((x) => x.id === e.target.closest('[data-sid]')?.dataset.sid);
  el.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]')?.dataset.kind;
    if (k) {
      if (k === st.kind) return;
      st.kind = k;
      const q = input.value.trim();
      if (st.q && q) return $('form').requestSubmit();
      return openTopic(k === 'video' ? MOTION : Object.keys(topics.image)[0] || 'Nature');
    }
    const t = e.target.closest('[data-topic]');
    if (t) return openTopic(t.dataset.topic);
    if (e.target.closest('[data-more], [data-again]')) return more();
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
      t.querySelector('.mthumb').prepend(playing);
      playing.play().catch(() => {});
    }, 220);
  });
  el.addEventListener('pointerout', (e) => { const t = e.target.closest('.mtile[data-sid]'); if (t && !t.contains(e.relatedTarget)) stop(); });

  openTopic(MOTION);
  shelves().then((d) => { topics = d; render(); });
  return { el, refresh: render, focus: () => input.focus() };
}
