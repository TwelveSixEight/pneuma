// Local full-text search over the KJV: finds verses the pastor may be quoting or paraphrasing.
// Free and instant; its top hits become the options the AI chooses from.
import { BOOKS, chapterCount, verseCount, verseText, verseId } from './bible.js';

const STOP = new Set(`a an the and or but of to in on at by for with from into unto upon as is are was were be been being am
i me my mine we us our you your ye thee thou thy thine he him his she her it its they them their this that these those
there here who whom which what when where why how not no nor so then than also all any some such shall will would should
can could may might must do did does doth hath have has had let o oh yea nay say said saith church amen hallelujah
just like know okay ok really very going gonna want today people somebody everybody something um uh`.split(/\s+/));

// Modern words pastors use for KJV wording
const MODERN = {
  everything: 'all things', everyone: 'whosoever', anyone: 'whosoever', strengthens: 'strengtheneth', strength: 'strengtheneth',
  gives: 'giveth', loves: 'loveth', believes: 'believeth', worry: 'careful', anxious: 'careful', forever: 'everlasting',
  eternal: 'everlasting', only: 'only begotten', shepherd: 'shepherd', lack: 'want', afraid: 'fear',
  // irregular forms the stemmer can't join ("I ate it" / "I did eat them")
  ate: 'eat', eaten: 'eat', drank: 'drink', drunk: 'drink', spoke: 'spake speak', spoken: 'speak', knew: 'know', known: 'know',
  taught: 'teach', brought: 'bring', thought: 'think', bought: 'buy', sought: 'seek', fought: 'fight', caught: 'catch',
  wrote: 'write', written: 'write', risen: 'rise', chose: 'choose', chosen: 'choose', forgave: 'forgive', forgiven: 'forgive',
  // (not came/went/saw/gave/took: those words are everywhere, and joining them pulled in the wrong verses)
};

const MODERN_RE = new RegExp(`\\b(?:${Object.keys(MODERN).join('|')})\\b`, 'g');
// modern phrases for one KJV word: "up to now you have not asked me anything" is John 16:24's "Hitherto have ye asked
// nothing" (Dec 2026 sermon: without this the verse never reached the options, and went up 35 s late)
const MODERN_PHRASES = [
  [/\b(?:up (?:un)?till? now|up to now|until now|till now|so far|up (?:un)?till? this (?:point|time)|up to this (?:point|time))\b/g, 'hitherto'],
  [/\bnot (\w+ ){0,3}(?:anything)\b/g, (m) => `${m} nothing`],
];

const stem = (w) => {
  const s = w.replace(/(ings|ing|eth|est|edst|ed|es|s)$/, '').replace(/e$/, '');
  return s.length >= 3 ? s : w;
};
const tokens = (text) => text.toLowerCase().replace(/[^a-z\s']/g, ' ').replace(/'/g, '').split(/\s+/)
  .filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

let index = null; // { refs: [[b,c,v]], postings: Map(token → Int32Array of verse ids), toks: [[]], idf: Map }
let mindex = null; // the same over each verse's KJV words + plain meaning + how preachers say it (data/meanings.json)

// Tokens become numbers and each verse a typed array, so a search touches no strings and allocates almost nothing:
// it runs on every few words while the pastor talks, and must never hold up the screen on a slow laptop.
function makeIndex(textOf) {
  const refs = [], toks = [], post = new Map(), vocab = new Map();
  const idOf = (w) => { let n = vocab.get(w); if (n === undefined) { n = vocab.size; vocab.set(w, n); } return n; };
  for (let b = 0; b < BOOKS.length; b++) {
    for (let c = 1; c <= chapterCount(b); c++) {
      for (let v = 1; v <= verseCount(b, c); v++) {
        const id = refs.length;
        refs.push([b, c, v]);
        const t = Int32Array.from(tokens(textOf(b, c, v, id)), idOf);
        toks.push(t);
        for (const w of new Set(t)) { if (!post.has(w)) post.set(w, []); post.get(w).push(id); }
      }
    }
  }
  const N = refs.length, idf = new Float64Array(vocab.size), uniq = new Uint16Array(N);
  for (const [w, list] of post) { idf[w] = Math.log(N / list.length); post.set(w, Int32Array.from(list)); }
  toks.forEach((t, i) => { uniq[i] = new Set(t).size; });
  return { refs, toks, post, idf, vocab, uniq, score: new Float64Array(N), matched: new Uint8Array(N), V: vocab.size, memo: { text: null, out: null } };
}
export function buildSearchIndex() { index = makeIndex((b, c, v) => verseText(b, c, v)); }

// "Paul said he delights in reproach": the KJV says "I take pleasure in … reproaches", but the verse's meaning says
// "Paul delights in weakness, insults…". Searching the words of the meanings finds verses he paraphrases.
let meaningText = null;
/** a verse's plain meaning, from data/meanings.json ('' until loaded) */
export const meaningOf = (b, c, v) => (meaningText ? (meaningText[verseId(b, c, v)] || '').split(' | ')[0] : '');
export function buildMeaningIndex(meanings) {
  meaningText = meanings;
  mindex = makeIndex((b, c, v, id) => `${verseText(b, c, v)} ${(meanings[id] || '').replace(/[|;]/g, ' ')}`);
}
export const meaningIndexReady = () => !!mindex;
export function searchMeaningText(text, limit = 8) { return mindex ? searchIn(mindex, text, limit, null) : []; }

/**
 * @param text recent transcript (last ~25 words works best)
 * @returns top matches: [{ book, ch, v, score, matched }]
 */
export const spokenTokens = (text) => new Set(tokens(text));

/** boost: { book, ch } of the passage being preached; its verses rank higher than look-alikes elsewhere */
export function searchVerses(text, limit = 12, boost = null) {
  if (!index) buildSearchIndex();
  return searchIn(index, text, limit, boost);
}

/** Only the verses of one chapter, by their KJV words and (once loaded) their meanings: he named "John 16" and is
 *  now saying a verse of it in his own words, which ranks too low against the whole Bible to be offered at all. */
export function searchChapter(text, book, ch, limit = 3) {
  if (!index) buildSearchIndex();
  const scope = { book, ch, only: true };
  const out = searchIn(index, text, limit, scope);
  const seen = new Set(out.map((v) => v.v));
  if (mindex) for (const h of searchIn(mindex, text, limit, scope)) if (!seen.has(h.v)) { seen.add(h.v); out.push({ ...h, byMeaning: true }); }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

function searchIn(index, text, limit, boost) {
  // the same words are often searched twice in a row (interim and final, two checks on one breath)
  const memoKey = `${text}|${limit}|${boost ? boost.book + '.' + boost.ch + (boost.only ? '!' : '') : ''}`;
  if (index.memo.text === memoKey) return index.memo.out.slice();
  let modern = text.toLowerCase();
  for (const [re, to] of MODERN_PHRASES) modern = modern.replace(re, typeof to === 'string' ? (m) => `${m} ${to}` : to);
  modern = modern.replace(MODERN_RE, (w) => `${w} ${MODERN[w]}`);
  const q = tokens(modern).map((w) => index.vocab.get(w) ?? -1);
  const qset = [...new Set(q)].filter((w) => w >= 0 && index.idf[w] > 1.2); // ignore words in most verses
  let out = [];
  if (qset.length >= 2) {
    const V = index.V, qbigrams = new Set();
    for (let i = 1; i < q.length; i++) if (q[i - 1] >= 0 && q[i] >= 0) qbigrams.add(q[i - 1] * V + q[i]);
    const { score, matched, toks, uniq, refs } = index;
    const touched = [];
    for (const w of qset) {
      const idf = index.idf[w];
      for (const id of index.post.get(w)) {
        if (!matched[id]) touched.push(id);
        score[id] += idf;
        matched[id]++;
      }
    }
    const found = [];
    for (const id of touched) {
      const m = matched[id], s = score[id];
      score[id] = 0; matched[id] = 0; // reset the shared scratch arrays as we go
      if (m < 2) continue;
      if (boost?.only && (refs[id][0] !== boost.book || refs[id][1] !== boost.ch)) continue;
      const t = toks[id];
      let bi = 0;
      if (qbigrams.size) for (let i = 1; i < t.length; i++) if (qbigrams.has(t[i - 1] * V + t[i])) bi += 1;
      const coverage = m / uniq[id]; // how much of the verse was said
      const home = boost && refs[id][0] === boost.book && refs[id][1] === boost.ch ? 1.6 : 1;
      found.push({ id, score: s * (1 + 0.35 * bi) * (0.6 + 0.4 * coverage) * home, matched: m, coverage, bi });
    }
    found.sort((a, b) => b.score - a.score);
    out = found.slice(0, limit).map((o) => {
      const [book, ch, v] = refs[o.id];
      return { book, ch, v, score: +o.score.toFixed(2), matched: o.matched, coverage: +o.coverage.toFixed(2), bigrams: o.bi };
    });
  }
  index.memo = { text: memoKey, out };
  return out;
}
