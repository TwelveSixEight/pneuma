// Bible versions shown on the projector. Detection, search and word studies always run on the KJV underneath;
// a version only changes the text people see.
//   local: stored in data/ (public domain: KJV, BSB, WEB), instant and offline
//   yv:    YouVersion Platform, fetched through server.py (the key stays on this computer), needs internet
//   nlt:   New Living Translation from Tyndale's NLT API (api.nlt.to), through server.py, needs internet
import { verseText, BOOKS } from './bible.js';

const USFM = ['GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH', 'EZR',
  'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG', 'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS', 'JOL', 'AMO', 'OBA', 'JON',
  'MIC', 'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL', 'MAT', 'MRK', 'LUK', 'JHN', 'ACT', 'ROM', '1CO', '2CO', 'GAL', 'EPH',
  'PHP', 'COL', '1TH', '2TH', '1TI', '2TI', 'TIT', 'PHM', 'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV'];

export const VERSIONS = new Map([
  ['KJV', { key: 'KJV', abbr: 'KJV', name: 'King James Version', kind: 'kjv' }],
  ['NLT', { key: 'NLT', abbr: 'NLT', name: 'New Living Translation', kind: 'nlt' }],
  ['BSB', { key: 'BSB', abbr: 'BSB', name: 'Berean Standard Bible', kind: 'local', file: 'data/versions/bsb.json' }],
  ['WEB', { key: 'WEB', abbr: 'WEB', name: 'World English Bible', kind: 'local', file: 'data/versions/web.json' }],
]);
const SAME_AS_LOCAL = new Set(['BSB', 'ENGWEBUS', 'WEB']); // YouVersion copies of Bibles we already store
const NICE = { ENGGNV: 'GNV', TOJB2011: 'OJB', NIV11: 'NIV', NIVUK11: 'NIV UK', NASB2020: 'NASB', NASB1995: 'NASB95', NIRV: 'NIrV' };

/** adds the Bibles this YouVersion app key may use (NIV, ESV… appear here once their publishers approve the app) */
export async function loadYouVersion() {
  const r = await fetch('/api/yv/bibles');
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  const { data = [] } = await r.json();
  const added = [];
  for (const b of data) {
    const ab = String(b.abbreviation || '').toUpperCase();
    if (SAME_AS_LOCAL.has(ab) || (b.books || []).length < 66) continue; // whole Bibles only
    const key = `yv:${b.id}`;
    VERSIONS.set(key, { key, abbr: NICE[ab] || b.abbreviation, name: b.title, kind: 'yv', id: b.id });
    added.push(key);
  }
  // popular versions first in the menu
  const ORDER = ['KJV', 'NIV', 'NLT', 'ESV', 'NKJV', 'AMP', 'NASB', 'BSB', 'WEB'];
  const rank = (v) => { const i = ORDER.indexOf(v.abbr.toUpperCase()); return i < 0 ? 99 : i; };
  const sorted = [...VERSIONS.values()].sort((a, b) => rank(a) - rank(b));
  VERSIONS.clear();
  for (const v of sorted) VERSIONS.set(v.key, v);
  return added;
}

const local = new Map(); // key → books (loaded the first time the version is picked)
async function loadLocal(v) {
  if (!local.has(v.key)) local.set(v.key, fetch(v.file).then((r) => r.json()).then((d) => d.books));
  return local.get(v.key);
}
export function preload(key) { const v = VERSIONS.get(key); if (v?.kind === 'local') loadLocal(v); }

/**
 * A verse payload (KJV) re-worded in another version. Verses a version leaves out keep the KJV text, marked.
 * Resolves to null if the version can't be reached (the caller then keeps the KJV).
 */
export async function inVersion(payload, key) {
  const v = VERSIONS.get(key);
  if (!v || v.kind === 'kjv' || payload?.type !== 'verse') return payload;
  const { book, ch } = payload.ref;
  let texts;
  if (v.kind === 'local') {
    const books = await loadLocal(v);
    texts = payload.verses.map((x) => books[book]?.c[ch - 1]?.[x.n - 1] || '');
  } else if (v.kind === 'nlt') {
    // one request for the whole range: "John.3.16-18"
    const first = payload.verses[0].n, last = payload.verses[payload.verses.length - 1].n;
    const r = await fetch(`/api/nlt/passage?ref=${encodeURIComponent(nltRef(book, ch, first, last))}`);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    texts = payload.verses.map((x) => data.verses?.[x.n] || '');
  } else {
    texts = await Promise.all(payload.verses.map(async (x) => {
      const r = await fetch(`/api/yv/passage?bible=${v.id}&ref=${USFM[book]}.${ch}.${x.n}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      return ((await r.json()).content || '').trim();
    }));
  }
  let kjvFill = false;
  const verses = payload.verses.map((x, i) => {
    if (texts[i]) return { n: x.n, t: texts[i] };
    kjvFill = true;
    return { n: x.n, t: verseText(book, ch, x.n), kjv: true, ...(x.add ? { add: x.add } : {}) };
  });
  return { ...payload, verses, translation: kjvFill ? `${v.abbr} · KJV where ${v.abbr} omits a verse` : v.abbr };
}

const nltRef = (book, ch, a, b) => `${BOOKS[book] === 'Song of Solomon' ? 'Song' : BOOKS[book]}.${ch}.${a}${b && b !== a ? `-${b}` : ''}`;

/** warm the server's cache with the next verses, so reading along stays instant in an online translation */
export function prefetchNext(ref, key, count) {
  const v = VERSIONS.get(key);
  if (!ref || !count) return;
  const end = ref.v2 || ref.v1;
  if (v?.kind === 'nlt') {
    for (let n = end + 1; n <= end + count; n++) fetch(`/api/nlt/passage?ref=${encodeURIComponent(nltRef(ref.book, ref.ch, n, n))}`).catch(() => {});
    return;
  }
  if (v?.kind !== 'yv') return;
  for (let n = end + 1; n <= end + count; n++) fetch(`/api/yv/passage?bible=${v.id}&ref=${USFM[ref.book]}.${ref.ch}.${n}`).catch(() => {});
}

/* ---------------- "give it to me in NLT": the pastor asks for a version out loud ---------------- */
// spoken name (after lower-casing and dropping dots: "n.l.t." → "nlt") → standard abbreviation
const SPOKEN = [
  ['new king james|nkjv|n k j v', 'NKJV'],
  ['king james|kjv|k j v|authori[sz]ed version', 'KJV'],
  ['new living(?: translation)?|nlt|n l t', 'NLT'],
  ['new international(?: version)?|niv|n i v', 'NIV'],
  ['english standard(?: version)?|esv|e s v', 'ESV'],
  ['new american standard|nasb|nas|n a s b', 'NASB'],
  ['amplified(?: bible| version)?|amp', 'AMP'],
  ['(?:the )?message (?:translation|bible|version)|msg', 'MSG'],
  ['christian standard|csb|hcsb', 'CSB'],
  ['good news(?: translation| bible)?|gnt', 'GNT'],
  ['new century(?: version)?|ncv', 'NCV'],
  ['passion translation|tpt', 'TPT'],
  ['berean(?: standard)?(?: bible)?|bsb', 'BSB'],
  ['world english(?: bible)?|web (?:bible|version|translation)', 'WEB'],
  ['american standard(?: version)?|asv', 'ASV'],
  ['literal standard(?: version)?|lsv', 'LSV'],
  ['geneva(?: bible)?', 'GNV'],
];
const NAMES = SPOKEN.map(([p]) => p).join('|');
// only when he's asking for it: "in the NLT", "give me the NIV", "read it from the Amplified", "the ESV says"
const ASK_RE = new RegExp(String.raw`\b(?:in|from|with|use|using|try|switch to|go to|change to|back to|go back to|let'?s (?:see|have|read|use|try)|let me (?:see|have|read|use)|(?:give|show|get|read|put|bring) (?:it|that|me|us|up)(?: (?:it|that|up))?(?: (?:to|for) (?:me|us))?(?: (?:in|from))?|(?:i want|i need|can i have|can we have|do you have|do we have|who has|(?:if )?you have))\s+(?:the\s+|an?\s+)?(${NAMES})\b|\b(?:the\s+)?(${NAMES})\s+(?:says?|puts it|reads|renders|translates|version|translation)\b`, 'gi');
// its letters or its full name as a sentence of their own ("NIV." · "The Amplified, please"): nothing else that could mean.
// Not "amp" or "geneva", which are also ordinary words.
const ALONE_RE = new RegExp(String.raw`(?:^|[.?!,]\s+)(?:the\s+)?(${SPOKEN.map(([p, a]) => (a === 'GNV' ? 'geneva bible' : p.replace('|amp', ''))).join('|')})(?:[,\s]+please)?(?=\s*[.?!])`, 'gi');

/**
 * The version abbreviation he asked for in these words, or null. before: the words just before them, which may hold the
 * first half of it ("give me the" | "NIV"); a request that was already complete in there isn't his asking again.
 */
export function spokenVersion(text, before = '') {
  // "N.I.V.", "n i v" → "niv"
  const flat = (s) => s.toLowerCase().replace(/’/g, "'").replace(/\b([a-z])\.\s?(?=[a-z]\b)/g, '$1 ').replace(/\s+/g, ' ')
    .replace(/\b([a-z]) ([a-z]) ([a-z])(?: ([a-z]))?\b/g, (m, a, b, c, d) => a + b + c + (d || ''));
  const said = flat(`${before} ${text}`).trim(), fresh = flat(text).trim().length;
  let last = null;
  for (const re of [ASK_RE, ALONE_RE]) {
    for (const m of said.matchAll(re)) {
      if (m.index + m[0].length <= said.length - fresh) continue;
      if (!last || m.index > last.at) last = { at: m.index, name: (m[1] || m[2]).trim() };
    }
  }
  if (last) for (const [p, abbr] of SPOKEN) if (new RegExp(`^(?:${p})$`).test(last.name)) return abbr;
  return null;
}

/** our version key for an abbreviation ("NLT" → "yv:116"), or null if this computer can't show it */
export function versionKeyFor(abbr) {
  for (const v of VERSIONS.values()) if (v.abbr.toUpperCase() === abbr) return v.key;
  for (const v of VERSIONS.values()) if (v.abbr.toUpperCase().startsWith(abbr)) return v.key; // NIV2011, NLT2015…
  return null;
}

/* ---------------- "other translations say goodness": which one? ---------------- */
// The verse in every version this computer can show, fetched at once (local ones instantly, online ones through the
// server's cache), so the one he quoted can be found by its words. Each answer is remembered for the verse.
const everyCache = new Map();
export function verseInEvery(payload) {
  const id = payload.label;
  if (!everyCache.has(id)) {
    if (everyCache.size > 40) everyCache.clear();
    everyCache.set(id, Promise.all([...VERSIONS.values()].filter((v) => v.kind !== 'kjv').map((v) => Promise.race([
      inVersion(payload, v.key).then((p) => ({ key: v.key, abbr: v.abbr, text: p.verses.filter((x) => !x.kjv).map((x) => x.t).join(' ') })),
      new Promise((ok) => setTimeout(() => ok(null), 4000)),
    ]).catch(() => null))).then((list) => list.filter((x) => x?.text)));
  }
  return everyCache.get(id);
}
