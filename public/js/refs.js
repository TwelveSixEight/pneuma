// References the way they are heard. "Two thirteen" and "twenty-three" are nearly the same sound, "one nine" comes out
// as "19", and "Acts" as "Ask". So a number heard after a book is every chapter and verse it can stand for: the ones
// that aren't in the Bible fall away, and between those left, the words he reads next decide. On this computer, no AI.
import { BOOKS, bookAliases, chapterCount, verseCount } from './bible.js';
import { alike } from './originals.js';
import { fit, isSmall } from './reading.js';

const ALIASES = bookAliases();
const JOHN = BOOKS.indexOf('John'), FIRST_JOHN = BOOKS.indexOf('1 John');
const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const ORD = { first: '1', '1st': '1', one: '1', second: '2', '2nd': '2', two: '2', third: '3', '3rd': '3', three: '3' };
const NAMES = BOOKS.map((b, book) => ({ book, n: b.match(/^\d/)?.[0] || '', name: b.replace(/^\d /, '').toLowerCase() })).filter((x) => !x.name.includes(' '));

const bare = (w) => String(w ?? '').toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
const num = (w) => (/^\d{1,3}$/.test(w) ? +w : UNITS.indexOf(w));
const ends = (w) => /[.!?;]$/.test(w);
const real = (book, ch, v) => ch >= 1 && ch <= chapterCount(book) && v >= 1 && v <= verseCount(book, ch);
const same = (a, b) => a.book === b.book && a.ch === b.ch && (a.v1 || 0) === (b.v1 || 0);

// the numbers another number is taken for: thirteen ↔ thirty, and "…teen" lost altogether (two thirteen → twenty-three)
const swapped = (n) => (n >= 13 && n <= 19 ? [(n - 10) * 10] : n >= 30 && n <= 90 && n % 10 === 0 ? [10 + n / 10] : []);
const teen = (n) => (n >= 2 && n <= 9 ? [n + 10] : []);

const SOUNDS = 0.78;
// two consonants trade places easily ("ask" and "aks")
const turned = (w) => w.replace(/([b-df-hj-np-tv-z])([b-df-hj-np-tv-z])(?=(?:ed|s)?$)/, '$2$1');
const heardAs = new Map();
/** the book a word sounds like ("Salonians" → Thessalonians), or null */
function bookBySound(w, n) {
  if (w.length < 3 || isSmall(w) || /\d/.test(w)) return null;
  const key = `${n}${w}`;
  if (!heardAs.has(key)) {
    let best = null;
    for (const x of NAMES) {
      if (n ? x.n !== n : x.n) continue;
      const s = Math.max(alike(w, x.name), alike(x.name, w), alike(turned(w), x.name), alike(x.name, turned(w)));
      if (s >= SOUNDS && s > (best?.s || 0)) best = { s, book: x.book };
    }
    if (heardAs.size > 3000) heardAs.clear();
    heardAs.set(key, best ? best.book : null);
  }
  return heardAs.get(key);
}

const LONG = NAMES.filter((x) => x.n && x.name.length > 7).map((x) => ({ ...x, say: ['', 'first', 'second', 'third'][x.n] + x.name }));
/** the book named by the words ending just before `end` */
export function bookBefore(b, end) {
  for (let n = Math.min(4, end); n >= 1; n--) {
    const w = b.slice(end - n, end), book = ALIASES.get(w.join(' '));
    if (book !== undefined) {
      const o = n === 1 && NAMES.some((x) => x.n && x.name === w[0]); // "John" alone with the number before it said as a word
      if (!o || !ORD[b[end - 2]]) return { book, from: end - n };
    }
  }
  // ("the second is Salonians": the start of the name was heard as a small word)
  const w = b[end - 1], o = end > 2 && isSmall(b[end - 2]) ? end - 3 : end - 2, n = ORD[b[o]] || (/^[123]$/.test(b[o] || '') ? b[o] : '');
  const numbered = n ? bookBySound(w, n) : null;
  if (numbered !== null) return { book: numbered, from: o, sound: end - 1 };
  // number and name run together, cut in the wrong place ("secondary salonius")
  if (end > 1 && !isSmall(w)) {
    const run = b[end - 2] + w;
    for (const x of LONG) if (Math.max(alike(run, x.say), alike(x.say, run)) >= SOUNDS) return { book: x.book, from: end - 2, sound: end - 1, joined: x.n };
  }
  const book = bookBySound(w, '');
  return book === null ? null : { book, from: end - 1, sound: end - 1 };
}

/** every verse the number(s) heard after a book can be, the likeliest first; plain: as said, nothing taken as misheard */
function readings(book, ch, v, digits) {
  const pairs = [], plain = [], other = [];
  const add = (list, b, c, x) => { const r = { book: b, ch: c, v1: x, v2: null }; if (real(b, c, x) && ![...plain, ...other].some((y) => same(y, r))) list.push(r); };
  if (digits) {
    if (chapterCount(book) === 1) add(plain, book, 1, +digits); // "Jude 14" is a verse
    for (let cut = 1; cut < digits.length; cut++) if (digits[cut] !== '0') pairs.push([+digits.slice(0, cut), +digits.slice(cut)]);
  } else pairs.push([ch, v]);
  for (const [c, x] of pairs) add(plain, book, c, x);
  for (const [c, x] of pairs) for (const y of swapped(x)) add(other, book, c, y);
  if (digits) for (const [c, x] of pairs) for (const y of teen(x)) add(other, book, c, y);
  for (const [c, x] of pairs) for (const d of [...swapped(c), ...teen(c)]) add(other, book, d, x);
  if (book === JOHN) for (const [c, x] of pairs) { add(other, FIRST_JOHN, c, x); for (const y of teen(x)) add(other, FIRST_JOHN, c, y); }
  return { plain, other };
}

/**
 * The references in his words, and how they should be written.
 * @param words   the words heard, as written
 * @param known   (ref) → true for a verse already up in this service: said again, it is the likelier one
 * @returns [{ ref (null: not known yet), options: [refs it could be instead], edits: [{ at, text }], heard, at, end,
 *             num: { at, verse } (where its number stands), said: how it was put right, or '' }]
 */
export function hearReferences(words, known = () => false) {
  const b = words.map(bare), out = [];
  for (let i = 1; i < words.length; i++) {
    let k = i;
    if (b[k] === 'chapter') k++;
    const n = b[k] ?? '', prev = b[i - 1];
    if (ends(words[i - 1]) && !ALIASES.has(prev) && !NAMES.some((x) => x.name === prev)) continue;
    let ch = null, v = null, digits = null, end = k + 1, verseAt = k;
    const pair = n.match(/^(\d{1,3})[:.](\d{1,3})$/);
    let j = k + 1;
    while (j < k + 4 && /^(?:and|of|the)$/.test(b[j] || '')) j++;
    const verse = /^verses?$/.test(b[j] || '') && num(b[j + 1] || '') > 0;
    if (pair) { ch = +pair[1]; v = +pair[2]; }
    else if (num(n) > 0 && verse) { ch = num(n); v = num(b[j + 1]); verseAt = j + 1; end = j + 2; }
    else if (num(n) > 0 && !ends(words[k]) && num(b[k + 1] || '') > 0 && !NAMES.some((x) => x.n && x.name === b[k + 2])) { ch = num(n); v = num(b[k + 1]); verseAt = k + 1; end = k + 2; }
    else if (/^\d{2,5}$/.test(n)) digits = n;
    else if (k === i && /^verses?$/.test(n) && num(b[k + 1] || '') > 0) { v = num(b[k + 1]); verseAt = k + 1; end = k + 2; } // the chapter was lost
    else continue;
    const named = bookBefore(b, i);
    if (!named) continue;
    const { book } = named, heard = words.slice(named.from, end).join(' ');
    const hit = { at: named.from, end, heard, num: { at: verseAt, verse: verseAt !== k }, edits: [], options: [], ref: null, said: '' };
    if (named.sound !== undefined) hit.book = { at: named.sound, text: BOOKS[book].replace(/^\d /, ''), n: named.joined };
    if (ch === null && !digits) { // "Ask verse 43": any chapter with that verse; which, his next words (or an earlier 10:43) say
      if (chapterCount(book) === 1) { if (named.sound === undefined || !real(book, 1, v)) continue; hit.ref = { book, ch: 1, v1: v, v2: null }; }
      else {
        for (let c = 1; c <= chapterCount(book); c++) if (real(book, c, v)) hit.options.push({ book, ch: c, v1: v, v2: null });
        const before = hit.options.filter(known);
        if (before.length === 1) { [hit.ref] = before; hit.said = 'said earlier in this service'; }
        hit.lost = true;
      }
    } else {
      const { plain, other } = readings(book, ch, v, digits), all = [...plain, ...other];
      const chapter = digits && +digits <= chapterCount(book) && chapterCount(book) > 1; // "Acts 23": the chapter, unless his words say 2:13
      if (!all.length) continue;
      const before = digits ? all.filter(known) : [];
      if (before.length === 1 && !chapter) { [hit.ref] = before; if (!plain.length || !same(plain[0], before[0])) hit.said = 'said earlier in this service'; }
      else if (chapter) hit.chapter = +digits;
      else { hit.ref = all[0]; if (!plain.length) hit.said = 'there is no such verse: the nearest that sounds like it'; }
      // a sound-alike book is only believed with a chapter and verse
      if (named.sound !== undefined && chapter) continue;
      hit.options = all.filter((r) => !hit.ref || !same(r, hit.ref));
    }
    hit.edits = hit.ref ? editsFor(hit, hit.ref, words) : [];
    out.push(hit);
    i = end - 1;
  }
  return out;
}

const marks = (w) => w.match(/[^\w]*$/)[0];
/** what to change in the words for this reference to read as `ref` */
export function editsFor(hit, ref, words) {
  const out = [], put = (at, text) => { const t = text + marks(words[at]); if (t !== words[at]) out.push({ at, text: t }); };
  if (hit.book) {
    put(hit.book.at, hit.book.text);
    if (hit.book.n) out.push({ at: hit.at, text: hit.book.n });
    if (hit.book.at - hit.at === 2) out.push({ at: hit.at + 1, text: '' });
  }
  else if (ref.book === FIRST_JOHN && /^john$/i.test(bare(words[hit.at])) && !hit.num.verse) put(hit.at, '1 John');
  if (hit.lost) { put(hit.num.at - 1, String(ref.ch)); out[out.length - 1].text = `${ref.ch} verse`; return out; }
  if (hit.num.verse && chapterCount(ref.book) > 1) {
    let c = hit.num.at - 1;
    while (c > hit.at && num(bare(words[c])) < 0) c--;
    if (num(bare(words[c])) !== ref.ch) put(c, String(ref.ch));
    if (num(bare(words[hit.num.at])) !== ref.v1) put(hit.num.at, String(ref.v1));
  } else if (chapterCount(ref.book) > 1 || /[:.]\d/.test(words[hit.num.at])) put(hit.num.at, `${ref.ch}:${ref.v1}`);
  return out;
}
/** the words with those changes made */
export const rewrite = (words, edits) => { const w = words.slice(); for (const e of edits) w[e.at] = e.text; return w.filter(Boolean); };

// (he repeats himself while he reads: "we are bound, we are bound… to give thanks". At these, 9,000 stretches of a sermon
// set against two random verses of a chapter picked one about once in 750)
const FIT = 5.5, FIT_LOST = 9, LEAD = 4; // how much of a verse he must have read, and how much more than of the others
/** which of the verses his next words are from, or null while they don't say. texts(ref) → the verse in each version shown */
export function readFrom(hit, said, texts) {
  const w = said.map(bare).filter(Boolean);
  if (w.length < 4) return null;
  const all = [...(hit.ref ? [hit.ref] : []), ...hit.options];
  const s = all.map((ref) => ({ ref, s: Math.max(0, ...texts(ref).map((t) => fit(w, t))) })).sort((x, y) => y.s - x.s);
  if (!s.length || s[0].s < (hit.ref && !hit.lost ? FIT : FIT_LOST) || (s[1] && s[0].s - s[1].s < LEAD)) return null;
  return s[0].ref;
}
