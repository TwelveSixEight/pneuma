// The operator's search bar: one box for references, Bible text, Hebrew/Greek words, songs and service slides.
//   john 3:16 · jn 3 16 · 1cor 13:4-7 · rev 22 · ps 23        references (abbreviations, typos, "first john")
//   :18 · v18                                                 a verse in the chapter being preached
//   love one another · "faith without works"                 words anywhere in the KJV (quotes = exact phrase)
//   faith in:romans · grace in:nt · -word                     limit to a book / testament, leave a word out
//   G26 · H2617 · agape · chesed · ἀγάπη                       Strong's numbers, transliterations, lemmas, English glosses
//   amazing grace                                             song titles and lyrics, service slides
import { BOOKS, chapterCount, verseCount, verseText, strongsEntry, allStrongs, OT_COUNT } from './bible.js';
import { detectReferences } from './detect.js';

/* ---------------- text helpers ---------------- */
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const norm = (s) => fold(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9Ͱ-Ͽ֐-׿\s]/g, ' ').replace(/\s+/g, ' ').trim();

// a word's root, so "love" finds loved, loveth, loving and "believes" finds believeth
const stem = (w) => {
  if (w.length <= 3) return w;
  const s = w.replace(/(ings|ing|eth|est|edst|ed|ies|es|s|ly)$/, '').replace(/e$/, '');
  return s.length >= 3 ? s : w;
};
// modern words pastors and operators type for KJV wording
const ARCHAIC = {
  you: ['ye', 'thee', 'thou'], your: ['thy', 'thine'], yours: ['thine'], has: ['hath'], does: ['doth'], did: ['didst'],
  everyone: ['whosoever', 'every man'], anyone: ['whosoever', 'any man'], whoever: ['whosoever'], everything: ['all things'],
  worry: ['careful', 'thought'], anxious: ['careful'], forever: ['ever', 'everlasting'], eternal: ['everlasting', 'eternal'],
  afraid: ['afraid', 'fear'], lack: ['want'], strengthens: ['strengtheneth'], gives: ['giveth'], says: ['saith'],
  said: ['said', 'saith', 'spake'], spoke: ['spake'], before: ['before', 'ere'], sees: ['seeth'], knows: ['knoweth'],
};
const SKIP = new Set('a an the and of to in or'.split(' ')); // too common to narrow anything on their own

function lev(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev[j - 2] + 1); // swapped letters
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/* ---------------- books ---------------- */
// Common abbreviations (SBL + what people actually type)
const ABBR = {
  Genesis: 'gen ge gn', Exodus: 'ex exo exod', Leviticus: 'lev le lv', Numbers: 'num nu nm nb', Deuteronomy: 'deut de dt deu',
  Joshua: 'josh jos jsh', Judges: 'judg jdg jg jdgs', Ruth: 'ru rth', '1 Samuel': 'sam sa sm', '2 Samuel': 'sam sa sm',
  '1 Kings': 'kgs ki kin', '2 Kings': 'kgs ki kin', '1 Chronicles': 'chr ch chron', '2 Chronicles': 'chr ch chron',
  Ezra: 'ezr', Nehemiah: 'neh ne', Esther: 'esth est es', Job: 'jb', Psalms: 'ps psa psm pss psalm', Proverbs: 'prov pro prv pr',
  Ecclesiastes: 'eccl ecc ec qoh', 'Song of Solomon': 'song sos so ss sng canticles songofsongs', Isaiah: 'isa is', Jeremiah: 'jer je jr',
  Lamentations: 'lam la', Ezekiel: 'ezek eze ezk', Daniel: 'dan da dn', Hosea: 'hos ho', Joel: 'jl', Amos: 'am', Obadiah: 'obad ob',
  Jonah: 'jon jnh', Micah: 'mic mc', Nahum: 'nah na', Habakkuk: 'hab hb', Zephaniah: 'zeph zep zp', Haggai: 'hag hg',
  Zechariah: 'zech zec zc', Malachi: 'mal ml', Matthew: 'matt mt mat', Mark: 'mk mrk mar', Luke: 'lk luk', John: 'jn jhn joh',
  Acts: 'ac act', Romans: 'rom ro rm', '1 Corinthians': 'cor co', '2 Corinthians': 'cor co', Galatians: 'gal ga',
  Ephesians: 'eph ephes', Philippians: 'phil php pp', Colossians: 'col co', '1 Thessalonians': 'thess th thes',
  '2 Thessalonians': 'thess th thes', '1 Timothy': 'tim ti tm', '2 Timothy': 'tim ti tm', Titus: 'tit ti', Philemon: 'phlm phm philem',
  Hebrews: 'heb he', James: 'jas jm jam', '1 Peter': 'pet pe pt', '2 Peter': 'pet pe pt', '1 John': 'jn jhn jo joh',
  '2 John': 'jn jhn jo joh', '3 John': 'jn jhn jo joh', Jude: 'jud jd', Revelation: 'rev re rv revelations apocalypse',
};
const NUMS = { 1: ['1', 'i', 'first', '1st'], 2: ['2', 'ii', 'second', '2nd'], 3: ['3', 'iii', 'third', '3rd'] };
let bookKeys = null; // [{ key: 'john', book }]: every way of writing each book, without spaces
function buildBooks() {
  bookKeys = [];
  const add = (key, book, exact) => bookKeys.push({ key, book, exact });
  BOOKS.forEach((name, b) => {
    const m = name.match(/^([123]) (.+)$/);
    const base = (m ? m[2] : name).toLowerCase().replace(/\s+/g, '');
    const forms = [base, ...(ABBR[name] || '').split(' ').filter(Boolean)];
    if (m) for (const p of NUMS[m[1]]) for (const f of forms) add(p + f, b, f === base);
    else for (const f of forms) add(f, b, f === base);
  });
}
/** the one book an abbreviation stands for ("jn", "mt", "1cor"), or -1 */
export function abbreviated(text) {
  if (!bookKeys) buildBooks();
  const k = norm(text).replace(/\s+/g, '');
  const books = new Set(bookKeys.filter((e) => e.key === k).map((e) => e.book));
  return books.size === 1 ? [...books][0] : -1;
}
/** "1cor" / "first corinthians" / "revalation" / "phil" → [book indexes], best first */
export function findBooks(text) {
  if (!bookKeys) buildBooks();
  const k = norm(text).replace(/\s+/g, '');
  if (!k || /^\d+$/.test(k)) return [];
  const hits = new Map();
  const hit = (b, s) => { if (!hits.has(b) || hits.get(b) < s) hits.set(b, s); };
  for (const e of bookKeys) {
    if (e.key === k) hit(e.book, e.exact ? 100 : 90);
    else if (k.length >= 2 && e.key.startsWith(k)) hit(e.book, 60 - (e.key.length - k.length) * 0.5);
  }
  if (!hits.size && k.length >= 4) {
    for (const e of bookKeys) {
      if (e.key.length < 4) continue;
      const d = lev(k, e.key, k.length >= 7 ? 2 : 1);
      if (d <= (k.length >= 7 ? 2 : 1)) hit(e.book, 40 - d * 10);
    }
  }
  // "jo" could be Joshua, Job, Joel, John, Jonah: book order breaks ties so it's predictable
  return [...hits].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([b]) => b);
}

/* ---------------- references ---------------- */
// "john 3:16", "jn 3 16-18", "1 cor 13.4–7", "ps 23", "romans"
const REF_RE = /^(.*?[a-zÀ-ɏ].*?)\s*(\d{1,3})?(?:\s*[:.\s]\s*(\d{1,3}))?(?:\s*[-–—]\s*(\d{1,3}))?\s*$/i;
function parseRefs(q, ctx) {
  const out = [];
  const m = q.match(REF_RE);
  if (m && m[1].trim()) {
    const books = findBooks(m[1]).slice(0, 4);
    const ch = m[2] ? +m[2] : null, v1 = m[3] ? +m[3] : null, v2 = m[4] ? +m[4] : null;
    for (const b of books) {
      if (!ch) { out.push({ kind: 'book', book: b }); continue; }
      if (ch > chapterCount(b)) {
        // one-chapter books: "jude 3" means verse 3
        if (chapterCount(b) === 1 && ch <= verseCount(b, 1) && !v1) out.push(ref(b, 1, ch, null));
        continue;
      }
      if (!v1) { out.push({ kind: 'chapter', book: b, ch }); continue; }
      if (v1 > verseCount(b, ch)) continue;
      out.push(ref(b, ch, v1, v2 && v2 > v1 ? Math.min(v2, verseCount(b, ch)) : null));
    }
  }
  // spoken style the parser above doesn't cover ("john three sixteen", "romans chapter eight verse 28")
  if (!out.length) for (const { ref: r } of detectReferences(q, ctx)) {
    if (!r.ch) out.push({ kind: 'book', book: r.book });
    else out.push(r.v1 ? ref(r.book, r.ch, r.v1, r.v2) : { kind: 'chapter', book: r.book, ch: r.ch });
  }
  return out;
}
const ref = (book, ch, v1, v2 = null) => ({ kind: 'verse', ref: { book, ch, v1, v2 } });

/* ---------------- verse text ---------------- */
let verses = null; // [{ b, c, v, hay: ' normalized text ' }]
let vocab = null;  // word → number of verses it's in
let inVerses = null; // word → the verses it's in, so a search looks only at those and keeps up with the typing
function buildVerses() {
  verses = [];
  vocab = new Map();
  inVerses = new Map();
  for (let b = 0; b < BOOKS.length; b++) for (let c = 1; c <= chapterCount(b); c++) for (let v = 1; v <= verseCount(b, c); v++) {
    const hay = ' ' + norm(verseText(b, c, v)) + ' ';
    for (const w of new Set(hay.trim().split(' '))) {
      vocab.set(w, (vocab.get(w) || 0) + 1);
      if (!inVerses.has(w)) inVerses.set(w, []);
      inVerses.get(w).push(verses.length);
    }
    verses.push({ b, c, v, hay });
  }
}
// closest real KJV word for a typo ("rightousness" → righteousness)
function correct(w) {
  if (w.length < 4 || vocab.has(w)) return null;
  if (!lex) buildLex();
  if (lex.some((e) => e.x === sound(w))) return null; // agape, chesed: a word study, not a typo
  for (const k of vocab.keys()) if (k.startsWith(w)) return null; // still typing it
  let best = null, bestD = 3, bestN = 0;
  const max = w.length >= 8 ? 2 : 1;
  for (const [k, n] of vocab) {
    if (k[0] !== w[0] || Math.abs(k.length - w.length) > max) continue;
    const d = lev(w, k, max);
    if (d <= max && (d < bestD || (d === bestD && n > bestN))) { best = k; bestD = d; bestN = n; }
  }
  return best;
}

// One search term: the forms that count as a match (each matched at the start of a word)
// root forms only match with an ending (love → loved, loveth, loving) so "amazing" can't find Amaziah
const ENDING = /^(e|s|es|d|ed|eth|est|edst|ing|ings|ly|y|ies|ied|ier|iest|er|ers|ness|th|st|n|en)?$/;
function term(w, isLast) {
  const forms = [{ f: w, free: isLast && w.length >= 2 }];
  const s = stem(w);
  if (s !== w && s.length >= 3) forms.push({ f: s, root: true });
  for (const a of ARCHAIC[w] || []) forms.push({ f: a, whole: true });
  return { w, forms };
}
// position of the first word that matches the term, or -1
function matchAt(hay, t) {
  let best = -1;
  for (const { f, free, root, whole } of t.forms) {
    let i = hay.indexOf(' ' + f);
    while (i >= 0 && (best < 0 || i < best)) {
      const end = hay.indexOf(' ', i + 1 + f.length);
      const rest = hay.slice(i + 1 + f.length, end);
      if (free || (root ? ENDING.test(rest) : whole || f.includes(' ') ? rest === '' : ENDING.test(rest))) { best = i; break; }
      i = hay.indexOf(' ' + f, i + 1);
    }
  }
  return best;
}

// the verses that hold the term, found from the words the Bible uses (the same rules as matchAt)
function versesWith(t) {
  const ids = new Set();
  for (const { f, free, whole } of t.forms) {
    if (f.includes(' ')) { // "every man": two words, in that order
      for (const id of inVerses.get(f.split(' ')[0]) || []) if (verses[id].hay.includes(` ${f} `)) ids.add(id);
      continue;
    }
    for (const [w, list] of inVerses) {
      if (w.startsWith(f) && (free || (whole ? w === f : ENDING.test(w.slice(f.length))))) for (const id of list) ids.add(id);
    }
  }
  return ids;
}

function parseText(q) {
  const scope = { books: null, label: '' };
  const phrases = [], excl = [];
  q = q.replace(/\bin:(\S+)/i, (_, s) => {
    s = s.trim().toLowerCase();
    if (s === 'ot' || s === 'old') { scope.books = (b) => b < OT_COUNT; scope.label = 'Old Testament'; }
    else if (s === 'nt' || s === 'new') { scope.books = (b) => b >= OT_COUNT; scope.label = 'New Testament'; }
    else if (/^gospels?$/.test(s)) { scope.books = (b) => b >= 39 && b <= 42; scope.label = 'the Gospels'; }
    else if (/^(wisdom|poetry)$/.test(s)) { scope.books = (b) => b >= 17 && b <= 21; scope.label = 'Job–Song of Solomon'; }
    else if (/^(paul|epistles|letters)$/.test(s)) { scope.books = (b) => b >= 44 && b <= 56; scope.label = 'Paul’s letters'; }
    else {
      const bs = findBooks(s);
      if (bs.length) { const b = bs[0]; scope.books = (x) => x === b; scope.label = BOOKS[b]; }
    }
    return ' ';
  });
  q = q.replace(/"([^"]+)"?/g, (_, p) => { const n = norm(p); if (n) phrases.push(n); return ' '; });
  q = q.replace(/(^|\s)-(\S+)/g, (_, s, w) => { const n = norm(w); if (n) excl.push(n); return ' '; });
  const words = norm(q).split(' ').filter(Boolean);
  return { scope, phrases, excl, words };
}

/**
 * Full-text search over the KJV.
 * @returns { items, total, corrected, partial, scope }
 */
export function searchText(q, { ctx = null, limit = 60, scopeBook = null } = {}) {
  if (!verses) buildVerses();
  let { scope, phrases, excl, words } = parseText(q);
  if (scopeBook != null && !scope.books) { scope = { books: (b) => b === scopeBook, label: BOOKS[scopeBook] }; }
  // fix typos the operator made
  let corrected = null;
  const fixed = words.map((w) => correct(w) || w);
  if (fixed.join(' ') !== words.join(' ')) { corrected = fixed.join(' '); words = fixed; }
  const sig = words.filter((w) => !SKIP.has(w));
  const terms = (sig.length ? sig : words).map((w, i, a) => term(w, i === a.length - 1 && !/\s$/.test(q)));
  if (!terms.length && !phrases.length) return { items: [], total: 0 };
  const whole = words.length > 1 ? ' ' + words.join(' ') : null; // the words in order, as typed

  const held = new Map(); // verse → how many of the terms it holds
  for (const t of terms) for (const id of versesWith(t)) held.set(id, (held.get(id) || 0) + 1);
  const run = (need) => {
    const hits = [];
    const ids = terms.length ? [...held].filter(([, n]) => n >= need).map(([id]) => id).sort((a, b) => a - b) : verses.keys();
    for (const id of ids) {
      const vs = verses[id];
      if (scope.books && !scope.books(vs.b)) continue;
      const hay = vs.hay;
      let ok = true;
      for (const p of phrases) if (!hay.includes(' ' + p)) { ok = false; break; }
      if (!ok) continue;
      for (const e of excl) if (hay.includes(' ' + e)) { ok = false; break; }
      if (!ok) continue;
      let n = 0, pos = [];
      for (const t of terms) { const i = matchAt(hay, t); if (i >= 0) { n++; pos.push(i); } else pos.push(-1); }
      if (n < need) continue;
      hits.push({ id, n, pos });
    }
    return hits;
  };
  let hits = run(terms.length), partial = false;
  if (!hits.length && terms.length > 1) { hits = run(Math.max(1, Math.ceil(terms.length * 0.6))); partial = true; }

  // rarer words count for more
  const df = terms.map((_, ti) => hits.reduce((a, h) => a + (h.pos[ti] >= 0 ? 1 : 0), 0) || 1);
  const N = verses.length;
  for (const h of hits) {
    const vs = verses[h.id];
    let s = 0;
    h.pos.forEach((p, ti) => { if (p >= 0) s += 1 + Math.log(N / df[ti]); });
    if (whole && vs.hay.includes(whole)) s *= 2.2;                         // said in this order
    else {
      const ps = h.pos.filter((p) => p >= 0);
      const inOrder = ps.every((p, i) => !i || p > ps[i - 1]);
      const span = Math.max(...ps) - Math.min(...ps);
      if (ps.length > 1 && inOrder) s *= 1.25;
      if (ps.length > 1 && span < 40) s *= 1.2;
    }
    for (const t of terms) if (t.forms.some(({ f }) => vs.hay.includes(' ' + f + ' '))) s *= 1.08; // whole-word, not just a prefix
    s *= 1.15 - Math.min(0.3, vs.hay.length / 1200);                       // tighter verses first
    if (ctx && vs.b === ctx.book) s *= vs.c === ctx.ch ? 1.35 : 1.12;       // the passage being preached
    if (phrases.length) s += 2;
    h.score = s;
  }
  hits.sort((a, b) => b.score - a.score || a.id - b.id);
  const marks = [...terms.flatMap((t) => t.forms.map(({ f }) => f)), ...phrases];
  const items = hits.slice(0, limit).map((h) => {
    const vs = verses[h.id];
    return { kind: 'verse', ref: { book: vs.b, ch: vs.c, v1: vs.v, v2: null }, marks, score: h.score };
  });
  return { items, total: hits.length, corrected, partial, scope: scope.label };
}

/* ---------------- Hebrew / Greek words ---------------- */
let lex = null; // [{ id, x, l, k, d }] normalized
// how a transliteration is typed: shâlôwm → shalom, chêçêd → chesed, nᵉçak → nesak
const sound = (s) => norm(String(s).replace(/ç/g, 's').replace(/ᵉ/g, 'e')).replace(/\s/g, '').replace(/ow/g, 'o').replace(/iy/g, 'i').replace(/uw/g, 'u');
function buildLex() {
  lex = [];
  for (const [id, e] of Object.entries(allStrongs())) {
    lex.push({ id, x: sound(e.x), l: norm(e.l).replace(/\s/g, ''), k: ' ' + norm(e.k) + ' ', d: ' ' + norm(e.d) + ' ' });
  }
}
export function searchWords(q, limit = 12) {
  const raw = q.trim();
  // G26, H 2617, strongs 26, #26
  const m = raw.match(/^(?:strong'?s\s*)?(?:([gh])\s*)?#?(\d{1,4})$/i);
  if (m && (m[1] || /strong/i.test(raw))) {
    const ids = m[1] ? [m[1].toUpperCase() + +m[2]] : ['G' + +m[2], 'H' + +m[2]];
    return ids.filter((id) => strongsEntry(id)).map((id) => ({ kind: 'strongs', id, why: "Strong's number" }));
  }
  if (!lex) buildLex();
  const n = norm(raw);
  if (n.length < 3 || /\d/.test(n) || n.split(' ').length > 3) return [];
  const k = sound(n);
  const out = [];
  for (const e of lex) {
    let s = 0, why = '';
    if (e.x === k || e.l === k) { s = 100; why = 'exact word'; }
    else if (k.length >= 4 && (e.x.startsWith(k) || e.l.startsWith(k))) { s = 70 - (e.x.length - k.length); why = 'sounds like'; }
    else if (k.length >= 5 && lev(k, e.x, 1) <= 1) { s = 55; why = 'sounds like'; }
    else if (e.k.includes(' ' + n + ' ')) { s = 40 + Math.max(0, 10 - e.k.length / 20); why = `KJV “${n}”`; }
    else if (n.length >= 4 && e.d.includes(' ' + n + ' ')) { s = 20; why = `means “${n}”`; }
    if (s) out.push({ kind: 'strongs', id: e.id, why, score: s });
  }
  out.sort((a, b) => b.score - a.score || +a.id.slice(1) - +b.id.slice(1));
  return out.slice(0, limit);
}

/* ---------------- songs & slides ---------------- */
let songIdx = null, songSrc = null;
function buildSongs(songs) {
  songSrc = songs;
  songIdx = songs.map((s, si) => ({
    si, name: ' ' + norm(s.name) + ' ',
    parts: s.parts.map((p, pi) => ({ pi, hay: ' ' + norm(p.lines.join(' ')) + ' ', lines: p.lines })),
  }));
}
export function searchSongs(q, songs, limit = 20) {
  if (songSrc !== songs) buildSongs(songs);
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const whole = ' ' + words.join(' ');
  const out = [];
  for (const s of songIdx) {
    const src = songs[s.si];
    if (src.category === 'presentation' || !src.parts.length) continue;
    let score = 0, best = null;
    const inName = words.every((w) => s.name.includes(' ' + w));
    if (inName) score += s.name.includes(whole) ? 60 : 40;
    for (const p of s.parts) {
      const n = words.filter((w) => p.hay.includes(' ' + w)).length;
      if (n < words.length) continue;
      const ps = (p.hay.includes(whole) ? 25 : 12);
      if (!best || ps > best.ps) best = { ...p, ps };
    }
    if (best) score += best.ps;
    if (!score) continue;
    out.push({ kind: 'song', si: s.si, pi: best && !inName ? best.pi : 0, name: src.name,
      snippet: (best ? best.lines : src.parts[0].lines).slice(0, 2).join(' / '), marks: words, score });
  }
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}
export function searchSlides(q, slides) {
  const n = norm(q);
  if (n.length < 2) return [];
  return slides.filter((s) => norm(`${s.label} ${s.title} ${s.kicker || ''}`).split(' ').some((w) => w.startsWith(n)) || norm(s.label).startsWith(n))
    .map((s) => ({ kind: 'slide', id: s.id, label: s.label, sub: s.title }));
}

/* ---------------- everything at once ---------------- */
/**
 * @returns { groups: [{ key, label, items, total, note }] }
 * ctx: passage being preached (for ":18" and ranking). filter: 'all' | 'verse' | 'word' | 'song'
 */
export function searchAll(q, { ctx = null, songs = [], slides = [], filter = 'all' } = {}) {
  q = q.replace(/^\s+/, '');
  const groups = [];
  if (!q.trim()) return { groups };
  const want = (k) => filter === 'all' || filter === k;

  // ":18", "v18", "verse 18-20": in the chapter on screen
  const rel = q.trim().match(/^(?::|v(?:erse)?\s*|vv\s*)(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?$/i);
  if (rel && ctx && want('verse')) {
    const v1 = +rel[1], v2 = rel[2] ? +rel[2] : null;
    if (v1 <= verseCount(ctx.book, ctx.ch)) groups.push({ key: 'ref', label: 'In this chapter', items: [ref(ctx.book, ctx.ch, v1, v2 > v1 ? v2 : null)] });
  }

  // references
  let refs = [], scopeBook = null;
  if (want('verse') && !rel) {
    refs = parseRefs(q.trim(), ctx);
    const items = [];
    for (const r of refs) {
      if (r.kind === 'verse') items.push(r);
      else if (r.kind === 'chapter') {
        items.push({ kind: 'verse', ref: { book: r.book, ch: r.ch, v1: null, v2: null }, chapter: true });
        if (refs.length === 1) for (let v = 1; v <= verseCount(r.book, r.ch); v++) items.push(ref(r.book, r.ch, v));
      } else if (r.kind === 'book') {
        if (items.length < 8) items.push({ kind: 'verse', ref: { book: r.book, ch: 1, v1: null, v2: null }, chapter: true, book: true });
      }
    }
    if (items.length) groups.push({ key: 'ref', label: refs.length === 1 && refs[0].kind === 'chapter' ? 'Chapter' : 'References', items });
    // "romans faith": the first word is a book, the rest are words → search inside that book
    const words = q.trim().split(/\s+/);
    if (words.length >= 2 && !/\d/.test(q)) {
      for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
        const head = norm(words.slice(0, n).join(' ')).replace(/\s/g, '');
        const bs = findBooks(head);
        if (bs.length && bookKeys.some((e) => e.key === head)) { scopeBook = { book: bs[0], rest: words.slice(n).join(' ') }; break; }
      }
    }
  }

  // Bible text
  const textQ = q.trim();
  const isRef = refs.some((r) => r.kind !== 'book');
  if (want('verse') && !rel && !isRef && /[a-z"]/i.test(textQ) && norm(textQ).length >= 2) {
    if (scopeBook) {
      const r = searchText(scopeBook.rest, { ctx, scopeBook: scopeBook.book, limit: 40 });
      if (r.items.length) groups.push({ key: 'text-in', label: `In ${BOOKS[scopeBook.book]}`, items: r.items, total: r.total, note: noteOf(r) });
    }
    const r = searchText(textQ, { ctx });
    if (r.items.length) groups.push({ key: 'text', label: r.scope ? `In ${r.scope}` : 'Bible text', items: r.items, total: r.total, note: noteOf(r) });
  }

  // Hebrew / Greek
  if (want('word') && !rel && !isRef) {
    const w = searchWords(textQ, filter === 'word' ? 40 : 6);
    if (w.length) groups.push({ key: 'word', label: 'Hebrew & Greek', items: w });
  }

  // songs and slides
  if (want('song') && !rel && !isRef) {
    const s = searchSongs(textQ, songs, filter === 'song' ? 60 : 6);
    const sl = searchSlides(textQ, slides);
    if (sl.length) groups.push({ key: 'slide', label: 'Service slides', items: sl });
    if (s.length) groups.push({ key: 'song', label: 'Songs', items: s });
  }

  // a reference beats everything; otherwise put the strongest kind first
  const order = { ref: 0, 'text-in': 1, text: 2, word: 3, song: 4, slide: 5 };
  const top = (k) => groups.find((g) => g.key === k)?.items[0];
  if (top('word')?.score >= 70) order.word = 0.5;            // agape, chesed
  if (top('song')?.score >= 40) order.song = 0.6;            // the song's title
  if (top('slide') && norm(top('slide').label).startsWith(norm(textQ))) order.slide = 0.4;
  groups.sort((a, b) => order[a.key] - order[b.key]);
  return { groups };
}
const noteOf = (r) => [r.corrected && `showing results for “${r.corrected}”`, r.partial && 'closest matches'].filter(Boolean).join(' · ');

/** build the indexes ahead of time so the first search is instant */
export function warmUp() { if (!verses) buildVerses(); if (!lex) buildLex(); }
