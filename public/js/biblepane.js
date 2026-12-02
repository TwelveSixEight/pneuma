// A Bible you can browse by hand: book → chapter → verses, or type "John 3:16" and press Enter.
// Used on the console (right column, in place of Service and Songs: click a verse to put it up) and in the slide
// editor (click a verse to put it on a slide). Shift-click a second verse to take the whole range.
// The words are shown in the version chosen for the projector (the chip beside the search box changes it);
// the KJV loaded by js/bible.js shows meanwhile and wherever another version can't be reached.

import { BOOKS, OT_COUNT, bookAliases, chapterCount, verseCount, verseText, refLabel } from './bible.js';

let aliases = null;
const compact = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** the book a typed name means: exact spoken forms first, then the first book it starts ("phil" → Philippians) */
function findBook(name) {
  const n = name.toLowerCase().trim().replace(/\s+/g, ' ').replace(/^([123])\s*/, '$1 ');
  if (!n) return -1;
  aliases ||= bookAliases();
  if (aliases.has(n)) return aliases.get(n);
  const c = compact(n);
  let i = BOOKS.findIndex((b) => compact(b).startsWith(c));
  if (i < 0) for (const [a, b] of aliases) if (compact(a).startsWith(c)) { i = b; break; }
  return i;
}
/** "john 3:16-18" → { book, ch, v1, v2 }; "rom 8" → { book, ch }; "ps" → { book } */
export function parseRef(q) {
  const m = String(q).trim().match(/^((?:[123]\s*)?[^\d\s:.][^\d:]*?)\s*(\d+)?(?:\s*[:.\s]\s*(\d+)(?:\s*[-–]\s*(\d+))?)?\s*$/);
  if (!m) return null;
  const book = findBook(m[1]);
  if (book < 0) return null;
  const out = { book, text: m[1] };
  if (m[2]) out.ch = Math.min(+m[2], chapterCount(book));
  if (m[2] && m[3]) {
    const n = verseCount(book, out.ch);
    out.v1 = Math.min(+m[3], n);
    out.v2 = m[4] ? Math.max(out.v1, Math.min(+m[4], n)) : out.v1;
  }
  return out;
}

export function bibleBrowser({ icon, esc, onPick, hint = () => '', liveRef = () => null, key = 'pneuma-bible1',
  version = () => ({ key: 'KJV', abbr: 'KJV' }), versions = () => [], setVersion = null, textOf = null }) {
  let st = { view: 'books', t: 'ot', book: 42, ch: 3 };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(key)) }; } catch {}
  let sel = null, anchor = 0, filter = '';
  const texts = new Map(); // "NIV|42|3" → that chapter's verses in that version (or 'loading' / 'failed')
  const tkey = (b, c) => `${version().key}|${b}|${c}`;
  function chapterText(b, c) {
    const v = version();
    if (v.key === 'KJV' || !textOf) return null;
    const k = tkey(b, c), have = texts.get(k);
    if (have) return have;
    texts.set(k, 'loading');
    textOf(b, c, v.key).then((t) => { texts.set(k, t || 'failed'); }).catch(() => texts.set(k, 'failed'))
      .finally(() => { if (st.view === 'verses' && tkey(st.book, st.ch) === k) render({ keepScroll: true }); });
    return 'loading';
  }
  const wordsOf = (b, c, v) => { const t = texts.get(tkey(b, c)); return (Array.isArray(t) && t[v - 1]) || verseText(b, c, v) || ''; };
  const save = () => { try { localStorage.setItem(key, JSON.stringify(st)); } catch {} };

  const el = document.createElement('div');
  el.className = 'bb';
  el.innerHTML = `
    <form class="bb-go" autocomplete="off">${icon('search', 15)}
      <input placeholder="Go to a verse: John 3:16" spellcheck="false" aria-label="Go to a book, chapter or verse"><kbd>↵</kbd>
      <button type="button" class="bb-ver" title="Bible version (also what goes on the screen)" aria-haspopup="true"><span></span>
        <svg width="9" height="6" viewBox="0 0 10 6" fill="none"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></form>
    <div class="bb-vpop" popover="auto"></div>
    <div class="bb-bar"></div>
    <p class="bb-hint"></p>
    <div class="bb-view" tabindex="-1"></div>`;
  const input = el.querySelector('input'), bar = el.querySelector('.bb-bar'), view = el.querySelector('.bb-view');

  function render({ keepScroll = false } = {}) {
    const top = view.scrollTop;
    try { chapterCount(0); } catch { view.innerHTML = '<p class="bb-empty">Loading the Bible…</p>'; bar.innerHTML = ''; return; }
    const live = liveRef();
    el.querySelector('.bb-ver span').textContent = version().abbr;
    el.querySelector('.bb-ver').hidden = !setVersion;
    el.querySelector('.bb-hint').textContent = hint() || '';
    el.querySelector('.bb-hint').hidden = !hint();
    const crumb = (label, to, on) => `<button type="button" class="bb-crumb ${on ? 'on' : ''}" data-to="${to}">${label}</button>`;
    if (st.view === 'books' || filter) {
      const books = BOOKS.map((b, i) => [b, i]).filter(([b, i]) => (filter ? compact(b).startsWith(compact(filter)) || compact(b).includes(compact(filter)) && filter.length > 2
        : (st.t === 'ot' ? i < OT_COUNT : i >= OT_COUNT)));
      bar.innerHTML = filter ? `<span class="bb-crumb on">Books matching “${esc(filter)}”</span>`
        : `<div class="bb-seg">${crumb('Old Testament', 'ot', st.t === 'ot')}${crumb('New Testament', 'nt', st.t === 'nt')}</div>`;
      view.innerHTML = `<div class="bb-books">${books.map(([b, i]) => `<button type="button" data-book="${i}" class="${i === st.book ? 'cur' : ''} ${live?.book === i ? 'live' : ''}">
        <span>${esc(b)}</span><small>${chapterCount(i)}</small></button>`).join('') || '<p class="bb-empty">No book by that name.</p>'}</div>`;
    } else if (st.view === 'chapters') {
      bar.innerHTML = `${crumb(icon('prev', 14) + 'Books', 'books')}<b class="bb-title">${esc(BOOKS[st.book])}</b>`;
      const n = chapterCount(st.book);
      view.innerHTML = `<div class="bb-chs">${Array.from({ length: n }, (_, k) => k + 1).map((c) => `<button type="button" data-ch="${c}"
        class="${c === st.ch ? 'cur' : ''} ${live?.book === st.book && live?.ch === c ? 'live' : ''}">${c}</button>`).join('')}</div>`;
    } else {
      const n = verseCount(st.book, st.ch), last = chapterCount(st.book);
      const tx = chapterText(st.book, st.ch);
      bar.innerHTML = `${crumb(icon('prev', 14) + esc(BOOKS[st.book]), 'chapters')}<b class="bb-title">Chapter ${st.ch}</b>
        <span class="bb-step"><button type="button" data-step="-1" title="Previous chapter" ${st.ch <= 1 && st.book <= 0 ? 'disabled' : ''}>${icon('prev', 14)}</button><button type="button" data-step="1" title="Next chapter" ${st.ch >= last && st.book >= BOOKS.length - 1 ? 'disabled' : ''}>${icon('next', 14)}</button></span>`;
      const isLive = (v) => live && live.book === st.book && live.ch === st.ch && v >= live.v1 && v <= (live.v2 || live.v1);
      const isSel = (v) => sel && sel.book === st.book && sel.ch === st.ch && v >= sel.v1 && v <= sel.v2;
      view.innerHTML = `${tx === 'loading' ? `<p class="bb-note">Getting ${esc(version().abbr)}… showing KJV for now</p>`
        : tx === 'failed' ? `<p class="bb-note">${esc(version().abbr)} isn’t reachable right now: showing KJV</p>` : ''}<ol class="bb-vs">${Array.from({ length: n }, (_, k) => k + 1).map((v) => `<li><button type="button" data-v="${v}" class="${isSel(v) ? 'sel' : ''} ${isLive(v) ? 'live' : ''}">
        <b>${v}</b><span>${esc(wordsOf(st.book, st.ch, v))}</span></button></li>`).join('')}</ol>
        <div class="bb-next">${st.ch < last ? `<button type="button" data-step="1">${esc(BOOKS[st.book])} ${st.ch + 1}${icon('next', 14)}</button>` : ''}</div>`;
    }
    view.scrollTop = keepScroll ? top : 0;
  }

  function pickSel() {
    const words = [];
    for (let v = sel.v1; v <= sel.v2; v++) words.push(wordsOf(sel.book, sel.ch, v));
    const t = texts.get(tkey(sel.book, sel.ch));
    onPick({ book: sel.book, ch: sel.ch, v1: sel.v1, v2: sel.v2 === sel.v1 ? null : sel.v2 }, { words, abbr: Array.isArray(t) ? version().abbr : 'KJV' });
  }
  // the version chip: a short list, in the top layer so it shows over dialogs
  const vpop = el.querySelector('.bb-vpop');
  el.querySelector('.bb-ver').addEventListener('click', (e) => {
    e.stopPropagation();
    const cur = version().key;
    vpop.innerHTML = versions().map((v) => `<button type="button" data-ver="${esc(v.key)}" class="${v.key === cur ? 'on' : ''}"><b>${esc(v.abbr)}</b><span>${esc(v.name)}</span></button>`).join('');
    vpop.showPopover();
    const z = parseFloat(getComputedStyle(document.body).zoom) || 1, r = e.currentTarget.getBoundingClientRect();
    vpop.style.top = `${r.bottom / z + 4}px`;
    vpop.style.left = `${Math.max(8, Math.min(r.right / z - vpop.offsetWidth, innerWidth / z - vpop.offsetWidth - 8))}px`;
  });
  vpop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return;
    vpop.hidePopover();
    setVersion?.(b.dataset.ver);
    render({ keepScroll: true });
  });

  function open(view_, patch = {}) { st = { ...st, ...patch, view: view_ }; filter = ''; save(); render(); }
  function goTo(r, { pick = false } = {}) {
    if (r.book == null) return;
    if (!r.ch) return chapterCount(r.book) === 1 ? goTo({ ...r, ch: 1 }) : open('chapters', { book: r.book, t: r.book < OT_COUNT ? 'ot' : 'nt' });
    open('verses', { book: r.book, ch: r.ch, t: r.book < OT_COUNT ? 'ot' : 'nt' });
    if (r.v1) {
      sel = { book: r.book, ch: r.ch, v1: r.v1, v2: r.v2 || r.v1 }; anchor = r.v1;
      render();
      view.querySelector(`[data-v="${r.v1}"]`)?.scrollIntoView({ block: 'center' });
      if (pick) pickSel();
    }
  }
  function step(d) {
    let { book, ch } = st;
    ch += d;
    if (ch < 1) { if (book <= 0) return; book--; ch = chapterCount(book); }
    if (ch > chapterCount(book)) { if (book >= BOOKS.length - 1) return; book++; ch = 1; }
    sel = null;
    open('verses', { book, ch, t: book < OT_COUNT ? 'ot' : 'nt' });
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.to === 'ot' || b.dataset.to === 'nt') { st.t = b.dataset.to; save(); render(); }
    else if (b.dataset.to) open(b.dataset.to);
    else if (b.dataset.book) { input.value = ''; const i = +b.dataset.book; chapterCount(i) === 1 ? open('verses', { book: i, ch: 1 }) : open('chapters', { book: i }); }
    else if (b.dataset.ch) open('verses', { ch: +b.dataset.ch });
    else if (b.dataset.step) step(+b.dataset.step);
    else if (b.dataset.v) {
      const v = +b.dataset.v;
      const same = sel && sel.book === st.book && sel.ch === st.ch;
      if (e.shiftKey && same && anchor) sel = { book: st.book, ch: st.ch, v1: Math.min(anchor, v), v2: Math.max(anchor, v) };
      else { sel = { book: st.book, ch: st.ch, v1: v, v2: v }; anchor = v; }
      window.getSelection()?.removeAllRanges(); // shift-click selects page text otherwise
      render({ keepScroll: true });
      pickSel();
    }
  });
  input.addEventListener('input', () => {
    const q = input.value.trim();
    const r = q ? (() => { try { return parseRef(q); } catch { return null; } })() : null;
    // still typing the book's name: narrow the list of books
    filter = q && !/\d\s*$/.test(q.replace(/^[123]\s*/, '')) && !(r && r.ch) ? q : '';
    render();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); e.preventDefault(); input.value = ''; filter = ''; render(); } });
  el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    let r = null;
    try { r = parseRef(input.value); } catch {}
    if (!r && filter) { const first = el.querySelector('[data-book]'); if (first) r = { book: +first.dataset.book }; }
    if (!r) { input.select(); return; }
    input.value = ''; filter = '';
    goTo(r, { pick: true });
  });

  render();
  return {
    el,
    refresh: () => render({ keepScroll: true }),
    focus: () => input.focus(),
    goTo,
    label: refLabel,
  };
}
