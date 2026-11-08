// Local full-text search over the KJV: finds verses the pastor may be quoting or paraphrasing.
// Free and instant; its top hits become the options the AI chooses from.
import { BOOKS, chapterCount, verseCount, verseText } from './bible.js';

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
};

const stem = (w) => {
  const s = w.replace(/(ings|ing|eth|est|edst|ed|es|s)$/, '').replace(/e$/, '');
  return s.length >= 3 ? s : w;
};
const tokens = (text) => text.toLowerCase().replace(/[^a-z\s']/g, ' ').replace(/'/g, '').split(/\s+/)
  .filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

let index = null; // { refs: [[b,c,v]], postings: Map(token → Int32Array of verse ids), toks: [[]], idf: Map }

export function buildSearchIndex() {
  const refs = [], toks = [], post = new Map();
  for (let b = 0; b < BOOKS.length; b++) {
    for (let c = 1; c <= chapterCount(b); c++) {
      for (let v = 1; v <= verseCount(b, c); v++) {
        const id = refs.length;
        refs.push([b, c, v]);
        const t = tokens(verseText(b, c, v));
        toks.push(t);
        for (const w of new Set(t)) { if (!post.has(w)) post.set(w, []); post.get(w).push(id); }
      }
    }
  }
  const N = refs.length, idf = new Map();
  for (const [w, list] of post) idf.set(w, Math.log(N / list.length));
  index = { refs, toks, post, idf };
}

/**
 * @param text recent transcript (last ~25 words works best)
 * @returns top matches: [{ book, ch, v, score, matched }]
 */
export const spokenTokens = (text) => new Set(tokens(text));

/** boost: { book, ch } of the passage being preached; its verses rank higher than look-alikes elsewhere */
export function searchVerses(text, limit = 12, boost = null) {
  if (!index) buildSearchIndex();
  let modern = text.toLowerCase();
  for (const [m, k] of Object.entries(MODERN)) modern = modern.replace(new RegExp(`\\b${m}\\b`, 'g'), `${m} ${k}`);
  const q = tokens(modern);
  const qset = [...new Set(q)].filter((w) => index.post.has(w) && index.idf.get(w) > 1.2); // ignore words in most verses
  if (qset.length < 2) return [];
  const qbigrams = new Set(q.slice(1).map((w, i) => q[i] + ' ' + w));
  const score = new Map(), matched = new Map();
  for (const w of qset) {
    const idf = index.idf.get(w);
    for (const id of index.post.get(w)) {
      score.set(id, (score.get(id) || 0) + idf);
      matched.set(id, (matched.get(id) || 0) + 1);
    }
  }
  const out = [];
  for (const [id, s] of score) {
    if (matched.get(id) < 2) continue;
    const t = index.toks[id];
    let bi = 0;
    for (let i = 1; i < t.length; i++) if (qbigrams.has(t[i - 1] + ' ' + t[i])) bi += 1;
    const coverage = matched.get(id) / new Set(t).size; // how much of the verse was said
    const [b, c] = index.refs[id];
    const home = boost && b === boost.book && c === boost.ch ? 1.6 : 1;
    out.push({ id, score: s * (1 + 0.35 * bi) * (0.6 + 0.4 * coverage) * home, matched: matched.get(id), coverage, bi });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit).map((o) => {
    const [book, ch, v] = index.refs[o.id];
    return { book, ch, v, score: +o.score.toFixed(2), matched: o.matched, coverage: +o.coverage.toFixed(2), bigrams: o.bi };
  });
}
