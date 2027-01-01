// A Bible you can browse by hand: book → chapter → verses, or type "John 3:16" and press Enter.
// Used on the console (right column, in place of Service and Songs: click a verse to put it up) and in the slide
// editor (click a verse to put it on a slide). Shift-click a second verse to take the whole range.
// The words are shown in the version chosen for the projector (the chip beside the search box changes it);
// the KJV loaded by js/bible.js shows meanwhile and wherever another version can't be reached.

import { BOOKS, OT_COUNT, bookAliases, chapterCount, verseCount, verseText, refLabel } from './bible.js';
import { uiScale, placePopover } from './scale.js';
import { abbreviated } from './lookup.js';
import { enter } from './motion.js';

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

// ---- typing help for the search box: "joh" offers John, a space after the chapter puts the colon, a space after the
// verse puts the hyphen ("joh", space, "3", space, "16", space, "18" → "John 3:16-18") ----
/** where several books start the same way, the ones opened most often are offered first ("jo" → John, not Joshua) */
const OFTEN = ['John', 'Psalms', 'Matthew', 'Romans', 'Luke', 'Hebrews', 'Isaiah', 'Genesis', 'Acts', '1 Corinthians', '2 Corinthians', 'Ephesians', 'Philippians'];
/** the book a half-typed name most likely means, or -1. Spoken forms ("psalm", "first john") only count when complete. */
function guessBook(typed) {
  const c = compact(typed);
  if (!/[a-z]/.test(c)) return -1;
  aliases ||= bookAliases();
  const exact = aliases.get(typed.toLowerCase().trim().replace(/\s+/g, ' ').replace(/^([123])\s*/, '$1 '));
  if (exact != null) return exact;
  const abbr = abbreviated(typed); // jn, mt, 1 cor
  if (abbr >= 0) return abbr;
  const often = OFTEN.find((b) => compact(b).startsWith(c));
  return often ? BOOKS.indexOf(often) : BOOKS.findIndex((b) => compact(b).startsWith(c));
}
/** how far into the book's full name the typed letters reach, or -1 when they aren't its beginning */
function reach(name, typed) {
  const c = compact(typed);
  if (!compact(name).startsWith(c)) return -1;
  let i = 0;
  for (let n = 0; n < c.length; i++) if (/[a-z0-9]/i.test(name[i])) n++;
  return i;
}
/** what the box should hold after a key: { value, from } (from = where the offered letters start), or null to leave it be */
// loose: the search box in the top bar, where the words may be anything ("he is risen", "way maker"): the name is offered,
// but a space never takes it, and only a number after a book makes it a reference
export function completeRef(raw, { loose = false } = {}) {
  const m = raw.match(/^\s*((?:[123]\s*)?[a-z][a-z\s]*?)(\s*)(\d[\d\s:.–-]*)?$/i);
  if (!m) return null;
  const book = guessBook(m[1]);
  if (book < 0) return null;
  const name = BOOKS[book];
  // "a mighty fortress" isn't "a m…" for Amos: words with a space in them must be the start of the name as it's written
  const spaced = m[1].trim().toLowerCase().replace(/\s+/g, ' ');
  if (loose && / /.test(spaced.replace(/^[123] /, '')) && !name.toLowerCase().startsWith(spaced) && !aliases.has(spaced)) return null;
  if (loose && (m[3] ? compact(m[1]).length < 3 && abbreviated(m[1]) < 0 : m[2] || compact(m[1]).length < 2)) return null;
  if (!m[3]) {
    const at = reach(name, m[1]);
    if (!m[2]) return at < 0 || at === name.length ? null : { value: name, from: at };
    if (m[2].length === 1 && at > 0 && name[at] === ' ') return { value: name, from: at + 1 }; // "song " is still on its way to Song of Solomon
    return { value: `${name} `, from: name.length + 1 };
  }
  const n = ['', '', '']; // chapter, verse, last verse
  let at = 0, sep = '';
  for (const ch of m[3]) {
    if (/\d/.test(ch)) { n[at] += ch; sep = ''; }
    else if (at < 2 && n[at]) {
      // a book with one chapter: "Jude 5" can only mean verse 5
      if (at === 0 && +n[0] > 1 && chapterCount(book) === 1) { n[1] = n[0]; n[0] = '1'; at = 1; }
      at++; sep = at === 1 ? ':' : '-';
    }
  }
  const value = `${name} ${n[0]}${n[1] ? `:${n[1]}` : ''}${n[2] ? `-${n[2]}` : ''}${sep}`;
  return { value, from: value.length };
}
/** a reference that stops at the colon or hyphen ("John 3:", "John 3:16-") means the part before it */
export const settle = (q) => q.replace(/(\d)[\s:.–-]+$/, '$1').trim();

/** the same typing help for any search box, on its input event. Returns what was really typed, without the letters offered. */
export function assistRef(input, e, opts = {}) {
  const typed = input.value;
  // help only while typing at the end of the box: never while deleting, pasting or correcting the middle
  if ((e.inputType && !/^insert(Composition)?Text$/.test(e.inputType)) || input.selectionStart !== typed.length) return typed;
  let c = null;
  if (opts.loose && /\d[:-][a-z]$/i.test(typed)) c = { value: typed.replace(/[:-]([a-z])$/i, ' $1'), from: typed.length }; // "luke 2 birth": words after all
  else try { c = completeRef(typed, opts); } catch {}
  if (!c) return typed;
  if (input.value !== c.value) input.value = c.value;
  input.setSelectionRange(c.from, c.value.length); // the offered letters are selected, so the next key types over them
  return c.value.slice(0, c.from);
}
/** a book's name is being offered in the box: its last letters are filled in and selected */
export const offering = (input) => input.selectionStart > 0 && input.selectionStart < input.selectionEnd && input.selectionEnd === input.value.length && BOOKS.includes(input.value);

export function bibleBrowser({ icon, esc, onPick, hint = () => '', liveRef = () => null, key = 'pneuma-bible1',
  version = () => ({ key: 'KJV', abbr: 'KJV' }), versions = () => [], setVersion = null, textOf = null, followable = false }) {
  let st = { view: 'books', t: 'ot', book: 42, ch: 3, follow: true };
  try { st = { ...st, ...JSON.parse(localStorage.getItem(key)) }; } catch {}
  let sel = null, anchor = 0, filter = '';
  // While a reference is being typed, the page below shows it: peek = the verses to mark there (nothing goes on the
  // screen until Enter), back = the page that was open before, for when the box is emptied again.
  let peek = null, back = null;
  // Following: the newest verse Pneuma detects opens here, in its chapter, so the operator has it to hand.
  // Browsing by hand pauses it for a little while, so it never pulls the page away from what they're reading.
  const PAUSE_MS = 20000;
  let det = null, pausedUntil = 0, resumeTimer = 0;
  const following = () => followable && st.follow && Date.now() >= pausedUntil;
  const texts = new Map(); // "NIV|42|3" → that chapter's verses in that version (or 'loading' / 'failed')
  const tkey = (b, c) => `${version().key}|${b}|${c}`;
  function chapterText(b, c) {
    const v = version();
    if (v.key === 'KJV' || !textOf) return null;
    const k = tkey(b, c), have = texts.get(k);
    if (have) return have;
    texts.set(k, 'loading');
    textOf(b, c, v.key).then((t) => { texts.set(k, t || 'failed'); }).catch(() => texts.set(k, 'failed'))
      .finally(() => { if (st.view === 'verses' && tkey(st.book, st.ch) === k) { render({ keepScroll: true }); showPeek(); } });
    return 'loading';
  }
  const wordsOf = (b, c, v) => { const t = texts.get(tkey(b, c)); return (Array.isArray(t) && t[v - 1]) || verseText(b, c, v) || ''; };
  const save = () => { try { localStorage.setItem(key, JSON.stringify(st)); } catch {} };

  const el = document.createElement('div');
  el.className = 'bb';
  el.innerHTML = `
    <form class="bb-go" autocomplete="off">${icon('search', 15)}
      <input placeholder="Go to a verse: John 3:16" spellcheck="false" aria-label="Go to a book, chapter or verse"><kbd>↵</kbd>
      ${followable ? '<button type="button" class="bb-follow" aria-pressed="true"><i></i><span>Follow</span></button>' : ''}
      <button type="button" class="bb-ver" title="Bible version (also what goes on the screen)" aria-haspopup="true"><span></span>
        <svg width="9" height="6" viewBox="0 0 10 6" fill="none"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button></form>
    <div class="bb-vpop" popover="auto"></div>
    <div class="bb-bar"></div>
    <p class="bb-hint"></p>
    <div class="bb-view" tabindex="-1"></div>`;
  const input = el.querySelector('input'), bar = el.querySelector('.bb-bar'), view = el.querySelector('.bb-view');

  function paintFollow() {
    const fb = el.querySelector('.bb-follow');
    if (fb) {
      const paused = st.follow && !following();
      fb.classList.toggle('on', st.follow);
      fb.classList.toggle('paused', paused);
      fb.setAttribute('aria-pressed', String(st.follow));
      fb.querySelector('span').textContent = paused ? 'Paused' : 'Follow';
      fb.title = !st.follow ? 'Follow is off: click to open each detected verse here'
        : paused ? 'Paused while you browse: click to jump back to the detected verse'
        : 'Following: each detected verse opens here. Click to stop';
    }
  }
  const LEVEL = { books: 0, chapters: 1, verses: 2 };
  let at = null; // where the page was: going deeper or further on comes in from the right, going back from the left
  function render({ keepScroll = false } = {}) {
    const top = view.scrollTop;
    try { chapterCount(0); } catch { view.innerHTML = '<p class="bb-empty">Loading the Bible…</p>'; bar.innerHTML = ''; return; }
    const live = liveRef();
    el.querySelector('.bb-ver span').textContent = version().abbr;
    el.querySelector('.bb-ver').hidden = !setVersion;
    el.querySelector('.bb-hint').textContent = hint() || '';
    el.querySelector('.bb-hint').hidden = !hint();
    paintFollow();
    const crumb = (label, to, on) => `<button type="button" class="bb-crumb ${on ? 'on' : ''}" data-to="${to}">${label}</button>`;
    if (st.view === 'books' || filter) {
      const books = BOOKS.map((b, i) => [b, i]).filter(([b, i]) => (filter ? compact(b).startsWith(compact(filter)) || compact(b).includes(compact(filter)) && filter.length > 2
        : (st.t === 'ot' ? i < OT_COUNT : i >= OT_COUNT)));
      const seg = filter ? null : bar.querySelector('.bb-seg');
      if (seg) for (const b of seg.children) b.classList.toggle('on', b.dataset.to === st.t);
      else bar.innerHTML = filter ? `<span class="bb-crumb on">Books matching “${esc(filter)}”</span>`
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
      const isDet = (v) => det && det.book === st.book && det.ch === st.ch && v >= det.v1 && v <= (det.v2 || det.v1);
      const isPeek = (v) => peek && v >= peek.v1 && v <= peek.v2;
      view.innerHTML = `${tx === 'loading' ? `<p class="bb-note">Getting ${esc(version().abbr)}… showing KJV for now</p>`
        : tx === 'failed' ? `<p class="bb-note">${esc(version().abbr)} isn’t reachable right now: showing KJV</p>` : ''}<ol class="bb-vs">${Array.from({ length: n }, (_, k) => k + 1).map((v) => `<li><button type="button" data-v="${v}" class="${isSel(v) ? 'sel' : ''} ${isLive(v) ? 'live' : ''} ${isDet(v) ? 'det' : ''} ${isPeek(v) ? 'peek' : ''}">
        <b>${v}</b><span>${esc(wordsOf(st.book, st.ch, v))}</span></button></li>`).join('')}</ol>
        <div class="bb-next">${st.ch < last ? `<button type="button" data-step="1">${esc(BOOKS[st.book])} ${st.ch + 1}${icon('next', 14)}</button>` : ''}</div>`;
    }
    view.scrollTop = keepScroll ? top : 0;
    const now = filter ? null : [LEVEL[st.view], ...(st.view === 'books' ? [st.t === 'ot' ? 0 : 1, 0] : st.view === 'chapters' ? [st.book, 0] : [st.book, st.ch])];
    if (now && at && now.join() !== at.join()) { const i = now.findIndex((n, k) => n !== at[k]); enter(view.firstElementChild, { x: now[i] > at[i] ? 30 : -30 }); if (view.children[1]?.matches('ol')) enter(view.children[1], { x: now[i] > at[i] ? 30 : -30 }); }
    at = now;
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
    const z = uiScale(), r = e.currentTarget.getBoundingClientRect();
    placePopover(vpop, r.bottom / z + 4, Math.max(8, Math.min(r.right / z - vpop.offsetWidth, innerWidth / z - vpop.offsetWidth - 8)));
  });
  vpop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ver]'); if (!b) return;
    vpop.hidePopover();
    setVersion?.(b.dataset.ver);
    render({ keepScroll: true });
  });

  function open(view_, patch = {}) { st = { ...st, ...patch, view: view_ }; filter = ''; peek = back = null; save(); render(); }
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
  /** what's typed so far, shown below: the book's chapters, then the chapter, then the verses marked in it */
  function preview(r, bookDone) {
    peek = null;
    if (!r || !(r.ch || bookDone)) return;
    back ||= st;
    const t = r.book < OT_COUNT ? 'ot' : 'nt', ch = r.ch || (chapterCount(r.book) === 1 ? 1 : 0);
    st = ch ? { ...st, view: 'verses', book: r.book, ch, t } : { ...st, view: 'chapters', book: r.book, ch: 0, t };
    if (r.v1) peek = { v1: r.v1, v2: r.v2 };
  }
  function endPreview() { if (back) st = back; peek = back = null; }
  // the typed verses in view: centred when they fit, otherwise from the first one
  function showPeek() {
    if (!peek || st.view !== 'verses') return;
    const a = view.querySelector(`[data-v="${peek.v1}"]`), z = view.querySelector(`[data-v="${peek.v2}"]`);
    if (!a || !z) return;
    const top = a.offsetTop - view.offsetTop, room = view.clientHeight - (z.offsetTop + z.offsetHeight - a.offsetTop);
    view.scrollTop = Math.max(0, top - Math.max(4, room / 2));
  }
  function step(d) {
    let { book, ch } = st;
    ch += d;
    if (ch < 1) { if (book <= 0) return; book--; ch = chapterCount(book); }
    if (ch > chapterCount(book)) { if (book >= BOOKS.length - 1) return; book++; ch = 1; }
    sel = null;
    open('verses', { book, ch, t: book < OT_COUNT ? 'ot' : 'nt' });
  }

  // the detected verse in view: centred when it's off screen, left alone when it's already visible
  function reveal({ smooth = false } = {}) {
    if (!det || st.view !== 'verses' || det.book !== st.book || det.ch !== st.ch) return;
    const b = view.querySelector(`[data-v="${det.v1}"]`);
    if (!b || !view.clientHeight) return;
    const top = b.offsetTop - view.offsetTop, vis = top >= view.scrollTop && top + b.offsetHeight <= view.scrollTop + view.clientHeight;
    if (!vis) view.scrollTo({ top: Math.max(0, top - view.clientHeight / 2 + b.offsetHeight / 2), behavior: smooth ? 'smooth' : 'auto' });
  }
  function follow(r) {
    if (!r || r.book == null || !r.ch || !r.v1) return;
    det = { book: r.book, ch: r.ch, v1: r.v1, v2: r.v2 || r.v1 };
    if (!following() || filter || input.value) return render({ keepScroll: true });
    const same = st.view === 'verses' && st.book === r.book && st.ch === r.ch;
    if (same) { render({ keepScroll: true }); reveal({ smooth: true }); }
    else { st = { ...st, view: 'verses', book: r.book, ch: r.ch, t: r.book < OT_COUNT ? 'ot' : 'nt' }; save(); render(); reveal(); }
  }
  // the operator is browsing: hold following for a little while, then pick up the newest detected verse again
  function pause() {
    if (!followable || !st.follow) return;
    const was = following();
    pausedUntil = Date.now() + PAUSE_MS;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => { if (det) follow(det); else paintFollow(); }, PAUSE_MS + 50);
    if (was) paintFollow(); // just the chip: redrawing the verses now would swallow the click
  }
  if (followable) {
    el.addEventListener('pointerdown', (e) => { if (!e.target.closest('.bb-follow, .bb-ver, .bb-vpop')) pause(); });
    view.addEventListener('wheel', pause, { passive: true });
    view.addEventListener('touchmove', pause, { passive: true });
    input.addEventListener('input', pause);
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.classList.contains('bb-follow')) {
      if (st.follow && !following()) { pausedUntil = 0; clearTimeout(resumeTimer); input.value = ''; filter = ''; endPreview(); if (det) return follow(det); return render({ keepScroll: true }); }
      st.follow = !st.follow; pausedUntil = 0; save();
      if (st.follow && det) return follow(det);
      return render({ keepScroll: true });
    }
    if (back && (b.dataset.to || b.dataset.step)) input.value = ''; // turning pages by hand from what was typed
    if (b.dataset.to === 'ot' || b.dataset.to === 'nt') { st.t = b.dataset.to; save(); render(); }
    else if (b.dataset.to) open(b.dataset.to);
    else if (b.dataset.book) { input.value = ''; const i = +b.dataset.book; chapterCount(i) === 1 ? open('verses', { book: i, ch: 1 }) : open('chapters', { book: i }); }
    else if (b.dataset.ch) { input.value = ''; open('verses', { ch: +b.dataset.ch }); }
    else if (b.dataset.step) step(+b.dataset.step);
    else if (b.dataset.v) {
      const v = +b.dataset.v;
      if (peek || back) { input.value = ''; filter = ''; peek = back = null; save(); }
      const same = sel && sel.book === st.book && sel.ch === st.ch;
      if (e.shiftKey && same && anchor) sel = { book: st.book, ch: st.ch, v1: Math.min(anchor, v), v2: Math.max(anchor, v) };
      else { sel = { book: st.book, ch: st.ch, v1: v, v2: v }; anchor = v; }
      window.getSelection()?.removeAllRanges(); // shift-click selects page text otherwise
      render({ keepScroll: true });
      pickSel();
    }
  });
  input.addEventListener('input', (e) => {
    const typed = assistRef(input, e);
    const q = settle(typed);
    const r = q ? (() => { try { return parseRef(q); } catch { return null; } })() : null;
    // still typing the book's name: narrow the list of books
    const bookDone = /\s$/.test(typed) && BOOKS.includes(typed.trim());
    filter = q && !bookDone && !/\d\s*$/.test(q.replace(/^[123]\s*/, '')) && !(r && r.ch) ? q : '';
    if (q) preview(r, bookDone); else endPreview();
    render();
    showPeek();
  });
  // Tab takes the offered book, ready for the chapter
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || !offering(input)) return;
    e.preventDefault();
    input.value += ' ';
    input.setSelectionRange(input.value.length, input.value.length);
    filter = ''; preview(parseRef(input.value), true); render();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); e.preventDefault(); input.value = ''; filter = ''; endPreview(); render(); } });
  el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    let r = null;
    try { r = parseRef(settle(input.value)); } catch {}
    if (!r && filter) { const first = el.querySelector('[data-book]'); if (first) r = { book: +first.dataset.book }; }
    if (!r) { input.select(); return; }
    input.value = ''; filter = ''; peek = back = null;
    goTo(r, { pick: true });
  });

  render();
  return {
    el,
    refresh: () => render({ keepScroll: true }),
    follow,
    reveal,
    focus: () => input.focus(),
    goTo,
    label: refLabel,
  };
}
