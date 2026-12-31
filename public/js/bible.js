// Bible + Strong's data access. All data is public domain (KJV, Strong's 1890).

export const BOOKS = [
  'Genesis','Exodus','Leviticus','Numbers','Deuteronomy','Joshua','Judges','Ruth','1 Samuel','2 Samuel',
  '1 Kings','2 Kings','1 Chronicles','2 Chronicles','Ezra','Nehemiah','Esther','Job','Psalms','Proverbs',
  'Ecclesiastes','Song of Solomon','Isaiah','Jeremiah','Lamentations','Ezekiel','Daniel','Hosea','Joel','Amos',
  'Obadiah','Jonah','Micah','Nahum','Habakkuk','Zephaniah','Haggai','Zechariah','Malachi',
  'Matthew','Mark','Luke','John','Acts','Romans','1 Corinthians','2 Corinthians','Galatians','Ephesians',
  'Philippians','Colossians','1 Thessalonians','2 Thessalonians','1 Timothy','2 Timothy','Titus','Philemon',
  'Hebrews','James','1 Peter','2 Peter','1 John','2 John','3 John','Jude','Revelation'
];

// Extra spoken forms and common speech-recognition mishearings.
const EXTRA = {
  'Psalms': ['psalm', 'psalms', 'salm', 'salms'],
  'Song of Solomon': ['song of songs', 'songs of solomon', 'song of solomon', 'canticles'],
  'Revelation': ['revelations', 'revelation'],
  'Philippians': ['philippines', 'phillipians', 'philippians'],
  'Ecclesiastes': ['ecclesiastics', 'ecclesiastes'],
  'Habakkuk': ['habakuk', 'habbakuk', 'habakkuk'],
  'Matthew': ['mathew', 'matthew'],
  'Ezekiel': ['ezekiel', 'ezikiel'],
  'Deuteronomy': ['deuteronomy', 'deutoronomy'],
  'Zechariah': ['zachariah', 'zechariah'],
  'Philemon': ['philemon', 'philamon'],
  'Colossians': ['colossians', 'collosians'],
  'Thessalonians': [],
  'Lamentations': ['lamentation', 'lamentations'],
  'Proverbs': ['proverb', 'proverbs'],
  'Hebrews': ['hebrews'],
  'Acts': ['acts', 'act', 'acts of the apostles'],
};
const NUM_PREFIX = { '1': ['1', '1st', 'first'], '2': ['2', '2nd', 'second'], '3': ['3', '3rd', 'third'] };

// Single-word book names that are also everyday words → need a verse to be trusted.
export const AMBIGUOUS = new Set(['Job', 'Acts', 'Numbers', 'Mark', 'Judges', 'James', 'John', 'Ruth', 'Jude', 'Amos', 'Joel', 'Titus']);

export const OT_COUNT = 39;

export function bookAliases() {
  const map = new Map(); // alias → book index
  BOOKS.forEach((name, i) => {
    const m = name.match(/^([123]) (.+)$/);
    const bases = [name.toLowerCase(), ...(EXTRA[name] || [])];
    if (m) {
      const base = m[2].toLowerCase();
      for (const p of NUM_PREFIX[m[1]]) { map.set(`${p} ${base}`, i); }
    } else {
      for (const b of bases) map.set(b, i);
    }
  });
  return map;
}

let kjv = null, strongs = null, lexicon = {}, tags = null, renderings = {};

export async function loadData(onProgress = () => {}) {
  onProgress('Loading Bible…');
  kjv = await (await fetch('data/kjv.json')).json();
  onProgress("Loading Strong's lexicon…");
  strongs = await (await fetch('data/strongs.json')).json();
  try { lexicon = await (await fetch('data/lexicon.json')).json(); } catch { lexicon = {}; } // numbered meanings (STEPBible)
  // how the KJV actually translates each word (tools/build_renderings.py); loads in the background
  fetch('data/renderings.json').then((r) => r.json()).then((d) => { renderings = d; }).catch(() => {});
  onProgress('Ready');
}

/* ---------------- verse numbers through the whole Bible (Genesis 1:1 = 0), used by the map and meaning search ---------------- */
let firstOf = null; // firstOf[b][c-1] = number of that chapter's first verse
function numbering() {
  if (firstOf) return;
  firstOf = []; let n = 0;
  for (const b of kjv) { firstOf.push(b.c.map((ch) => { const f = n; n += ch.length; return f; })); }
  firstOf.total = n;
}
export const verseId = (b, c, v) => { numbering(); return firstOf[b][c - 1] + v - 1; };
export function refOfId(id) {
  numbering();
  let b = 0;
  while (b < 65 && firstOf[b + 1][0] <= id) b++;
  let c = firstOf[b].length;
  while (c > 1 && firstOf[b][c - 1] > id) c--;
  return { book: b, ch: c, v1: id - firstOf[b][c - 1] + 1, v2: null };
}

// The Bible's own map: verses linked to each other (OpenBible.info cross references, CC-BY; tools/build_xrefs.py)
let xr = null;
export async function loadXrefs() {
  if (!xr) { try { xr = (await (await fetch('data/xrefs.json')).json()).x; } catch { xr = null; } }
  return !!xr;
}
/** verse ids linked to a verse, strongest first: [{ id, votes }] */
export function xrefsOf(b, c, v) {
  const row = xr?.[verseId(b, c, v)] || [];
  const out = [];
  for (let i = 0; i < row.length; i += 2) out.push({ id: row[i], votes: row[i + 1] });
  return out;
}

export const chapterCount = (b) => kjv[b].c.length;
export const verseCount = (b, c) => (kjv[b].c[c - 1] || []).length;
export const verseText = (b, c, v) => (kjv[b].c[c - 1] || [])[v - 1];
export const isOT = (b) => b < OT_COUNT;
export const strongsEntry = (id) => strongs[id];
export const allStrongs = () => strongs;

export function refLabel({ book, ch, v1, v2 }) {
  let s = `${BOOKS[book]} ${ch}`;
  if (v1) s += `:${v1}`;
  if (v2 && v2 !== v1) s += `–${v2}`;
  return s;
}

// Build the payload sent to the projector for a verse reference.
export function versePayload(ref, maxVerses = 6) {
  const v1 = ref.v1 || 1;
  const v2 = Math.min(ref.v2 || v1, v1 + maxVerses - 1, verseCount(ref.book, ref.ch));
  const verses = [];
  for (let v = v1; v <= v2; v++) {
    const add = addedRanges(ref.book, ref.ch, v); // printed in italics, as the KJV prints them
    verses.push({ n: v, t: verseText(ref.book, ref.ch, v), ...(add.length ? { add } : {}) });
  }
  // whole: a bare chapter ("Hebrews 10") shown from its first verses; a verse he names next replaces it
  return { type: 'verse', ref: { ...ref, v1, v2 }, label: refLabel({ ...ref, v1, v2 }), verses, translation: 'KJV', whole: !ref.v1 };
}

export function strongsPayload(id) {
  const e = strongs[id];
  if (!e) return null;
  const lx = lexicon[id];
  const g = lx?.g || '';
  return { type: 'strongs', id, lang: id[0] === 'G' ? 'Greek' : 'Hebrew', ...e, ...(lx ? { g, n: lx.n, m: lx.m } : {}), also: alsoTranslated(id, g) }; // (Strong's own `r` is the word's derivation)
}

// Other English words the KJV uses for this word, most used first: kai → also, even, both, but, then.
// Leaves out the headline meaning, plain word forms of a word already listed (loved, words) and stray little words.
const LITTLE = new Set('a an the of to in on at by for from with is are was were be been did do does doth hath have had he she it they them him her his its this that these those which who whom what me my thee thy ye you we us our'.split(' '));
const root = (w) => {
  w = w.toLowerCase().replace(/'s$/, '');
  const m = w.match(/^(.{3,}?)(ings|ing|eth|est|ies|ed|es|s|ly)$/);
  if (m && !/ss$/.test(w)) w = m[2] === 'ies' ? m[1] + 'y' : m[1];
  return w.replace(/e$/, '');
};
export function alsoTranslated(id, gloss = '', max = 5) {
  const list = renderings[id];
  if (!list) return [];
  const seen = new Set(String(gloss).toLowerCase().split(/[\s,;/]+/).filter(Boolean).map(root)), out = [];
  for (const [w] of list) {
    const parts = w.split(' ');
    if (new Set(parts).size < parts.length) continue;                 // "peace peace"
    if (parts.length === 1 && LITTLE.has(w)) continue;                 // a stray "the", "did", "of"
    const r = root(parts[parts.length - 1]);
    if (seen.has(r) || seen.has(root(w))) continue;
    seen.add(r);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/* ---------------- which Greek/Hebrew word is behind each English word (KJV with Strong's) ---------------- */
// data/tags.json: tags[book][ch][v] = "1063,2316,…", one entry per word of the verse (see tools/build_tags.py)
export const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
export async function loadTags() {
  if (!tags) { try { tags = await (await fetch('data/tags.json')).json(); } catch { tags = null; } }
  return !!tags;
}
/** words of a verse with their Strong's ids: [{ w: 'And', id: 'G2532', start, end, added }]
 * added: the KJV translators supplied the word (printed in italics): no Hebrew or Greek word stands behind it */
export function verseWords(book, ch, v) {
  const text = verseText(book, ch, v) || '';
  const nums = (tags?.[book]?.[ch - 1]?.[v - 1] || '').split(',');
  const L = isOT(book) ? 'H' : 'G';
  return [...text.matchAll(WORD_RE)].map((m, i) => {
    const n = nums[i] || '', num = n.replace('+', '');
    return { w: m[0], id: num ? L + num : null, start: m.index, end: m.index + m[0].length, added: n.startsWith('+') };
  });
}
/** the translators' added words of a verse as character ranges of its text, one per run: [[start, end]] */
export function addedRanges(book, ch, v) {
  const out = [];
  verseWords(book, ch, v).forEach((x, i, all) => {
    if (!x.added) return;
    if (i > 0 && all[i - 1].added) out[out.length - 1][1] = x.end; else out.push([x.start, x.end]);
  });
  return out;
}
/** where a Strong's word appears in a verse: groups of word indexes (a phrase like "only begotten" is one group) */
export function findWord(book, ch, v, id) {
  const words = verseWords(book, ch, v), groups = [];
  words.forEach((x, i) => {
    if (x.id !== id) return;
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i); else groups.push([i]);
  });
  return groups;
}

/* ---------------- verse with a Greek/Hebrew word highlighted (and optionally swapped) ---------------- */
/**
 * @param ref    the verse(s) on screen
 * @param id     Strong's id being explained (e.g. G2532)
 * @param focus  which occurrence to highlight: [verse, groupIndex] or null for every occurrence
 * @param swap   English word to show in its place ("even"), or ''
 * Only the verses that contain the word are kept (at most 2).
 */
export function wordVersePayload(ref, id, { focus = null, swap = '' } = {}) {
  const e = strongs[id];
  if (!e) return null;
  const lx = lexicon[id];
  const verses = [];
  for (let v = ref.v1; v <= (ref.v2 || ref.v1) && verses.length < 2; v++) {
    const groups = findWord(ref.book, ref.ch, v, id);
    if (!groups.length) continue;
    const words = verseWords(ref.book, ref.ch, v), text = verseText(ref.book, ref.ch, v);
    const parts = [];
    let pos = 0;
    groups.forEach((g, gi) => {
      if (focus && (focus[0] !== v || focus[1] !== gi)) return;
      const start = words[g[0]].start, end = words[g[g.length - 1]].end;
      parts.push({ t: text.slice(pos, start) }, { t: text.slice(start, end), hl: true });
      pos = end;
    });
    parts.push({ t: text.slice(pos) });
    const add = addedRanges(ref.book, ref.ch, v);
    verses.push({ n: v, parts, count: groups.length, ...(add.length ? { add } : {}) });
  }
  if (!verses.length) return null;
  const vs = verses.map((x) => x.n);
  const shown = { ...ref, v1: vs[0], v2: vs.length > 1 ? vs[vs.length - 1] : null };
  // the meaning line that mentions the swapped word, else the first one
  const lines = lx?.m || [];
  // the short Strong's definition reads best under a verse ("and, also, even, so then, too"); with a swap, the line that has it
  const shortDef = e.d.split(/;/)[0].trim();
  const has = (l) => swap && new RegExp(`\\b${swap.replace(/[^a-z ]/gi, '')}\\b`, 'i').test(l);
  const note = (has(shortDef) && shortDef) || lines.find(has) || (shortDef.length <= 120 ? shortDef : lines[0]) || e.d;
  return {
    type: 'wordverse', id, ref: shown, label: refLabel(shown), translation: 'KJV',
    lang: id[0] === 'G' ? 'Greek' : 'Hebrew', l: e.l, x: e.x, p: e.p, g: lx?.g || '', k: e.k, note,
    verses: verses.map(({ n, parts, add }) => ({ n, parts, ...(add ? { add } : {}) })), swap,
  };
}
/** English words this Strong's word can mean (KJV renderings + lexicon + definition), for checking a spoken swap */
export function meaningsOf(id) {
  const e = strongs[id], lx = lexicon[id];
  if (!e) return '';
  return `${e.k} ${e.d} ${(lx?.m || []).join(' ')} ${lx?.g || ''}`.toLowerCase();
}
