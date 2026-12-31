// Opening words: a verse known from how it begins, while he is still saying it. After every word, the last few words
// he said are lined up, in order, against the verses that share their rarer words (a word or two missing or misheard
// is fine), and the verses of the chapter he is in get a head start. On this computer, a few ms a word, no AI.
// Tried on a recorded sermon (Dec 2026): 1 John 1:1 was known 28% of the way in, Hebrews 10:10 at 37%.
import { BOOKS, chapterCount, verseCount, verseText } from './bible.js';

const WINDOW = 14;       // words looked back over
const MIN_WORDS = 4;     // words that must line up
const HOME = 5;          // head start for the chapter he is in, once three words line up
const COMMON = 4000;     // a word in more verses than this doesn't pick candidates (it still counts when lining up)
const CANDIDATES = 60;
const MISS = 1.5, SKIP = 1.2; // a wrong word, a word too many or too few
export const OPENING_LIST = { score: 17, lead: 3 }, OPENING_SURE = { score: 20, lead: 5 };

const tokens = (t) => t.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

let index = null; // { refs, words: [Int32Array], vocab, post, idf }
export function buildOpenings() {
  const refs = [], words = [], vocab = new Map(), post = [];
  for (let b = 0; b < BOOKS.length; b++) for (let c = 1; c <= chapterCount(b); c++) for (let v = 1; v <= verseCount(b, c); v++) {
    const id = refs.length;
    const w = Int32Array.from(tokens(verseText(b, c, v)), (t) => {
      let n = vocab.get(t);
      if (n === undefined) { n = vocab.size; vocab.set(t, n); post.push([]); }
      return n;
    });
    refs.push([b, c, v]); words.push(w);
    for (const n of new Set(w)) post[n].push(id);
  }
  index = { refs, words, vocab, post: post.map((l) => Int32Array.from(l)), idf: Float64Array.from(post, (l) => Math.log(refs.length / (1 + l.length))), pts: new Float64Array(refs.length) };
}

/**
 * @param text what he has said lately (only the last few words are used)
 * @param home { book, ch } he is in, or null
 * @returns the best verse, { book, ch, v, score, lead (over the next best verse), part (how far through it he is, 0-1) }, or null
 */
export function verseByOpening(text, home = null) {
  if (!index) return null;
  const { refs, words, vocab, post, idf, pts } = index;
  const said = tokens(text).slice(-WINDOW).map((t) => vocab.get(t) ?? -1), n = said.length;
  if (n < MIN_WORDS) return null;
  const inHome = (id) => !!home && refs[id][0] === home.book && refs[id][1] === home.ch;
  const touched = [];
  for (const w of new Set(said)) {
    if (w < 0 || post[w].length >= COMMON) continue;
    for (const id of post[w]) { if (!pts[id]) touched.push(id); pts[id] += idf[w]; }
  }
  const cands = touched.map((id) => [id, pts[id] + (inHome(id) ? HOME : 0)]).sort((a, b) => b[1] - a[1]).slice(0, CANDIDATES);
  for (const id of touched) pts[id] = 0;
  let best = null, second = 0;
  for (const [id] of cands) {
    const vw = words[id], m = vw.length;
    let up = new Float64Array(m + 1), upN = new Int16Array(m + 1), top = 0, topN = 0, end = 0;
    for (let i = 1; i <= n; i++) {
      const cur = new Float64Array(m + 1), curN = new Int16Array(m + 1);
      for (let j = 1; j <= m; j++) {
        const hit = said[i - 1] === vw[j - 1];
        const d = up[j - 1] + (hit ? idf[vw[j - 1]] : -MISS), u = up[j] - SKIP, l = cur[j - 1] - SKIP;
        let s = 0, k = 0;
        if (d > s) { s = d; k = upN[j - 1] + (hit ? 1 : 0); }
        if (u > s) { s = u; k = upN[j]; }
        if (l > s) { s = l; k = curN[j - 1]; }
        cur[j] = s; curN[j] = k;
        if (s > top && i >= n - 2) { top = s; topN = k; end = j; } // it must reach what he is saying now
      }
      up = cur; upN = curN;
    }
    const score = top + (inHome(id) && topN >= 3 ? HOME : 0);
    if (!best || score > best.score) { second = best?.score || 0; best = { id, score, n: topN, part: end / m }; } else if (score > second) second = score;
  }
  if (!best || best.n < MIN_WORDS) return null;
  const [book, ch, v] = refs[best.id];
  return { book, ch, v, score: best.score, lead: best.score - second, part: best.part };
}
