// Finds verses by what they mean (js/meaningworker.js does the work, in the background). Starts loading when the
// console opens; until it's ready (or if this laptop can't run it) every search answers [] and the word searches
// carry on alone.
import { verseId, verseCount, refOfId, verseText } from './bible.js';
import { meaningOf } from './search.js';

let worker = null, ready = false, judging = false, problem = '', seq = 0;
const waiting = new Map();
const memo = new Map(); // the same words are searched twice in a row (interim and final, two checks on one breath)

export function startMeaningSearch() {
  if (worker) return;
  try { worker = new Worker(new URL('./meaningworker.js', import.meta.url), { type: 'module' }); }
  catch (err) { console.warn('meaning search unavailable:', err.message); problem = err.message; return; }
  worker.onmessage = ({ data }) => {
    if (data.ready) { ready = true; console.info('Meaning vectors ready'); return; }
    if (data.judge) { judging = true; console.info('Verse judge ready'); return; }
    if (data.noJudge) { console.warn('verse judge unavailable:', data.noJudge); problem = data.noJudge; return; }
    if (data.failed) { console.warn('meaning search unavailable:', data.failed); problem = data.failed; worker.terminate(); worker = null; return; }
    const done = waiting.get(data.id);
    if (done) { waiting.delete(data.id); done(data.scores || data.hits || []); }
  };
  worker.onerror = (e) => { console.warn('meaning search worker:', e.message); };
}
export const meaningSearchReady = () => ready;
export const verseJudgeReady = () => judging;
/** why this computer can't run it ('' while it can, or is still loading) */
export const verseJudgeProblem = () => problem;

/** How well each verse fits his words, scores[text][verse] (js/meaningworker.js weigh); null when it can't say in 3 s. */
export const judgeVerses = (texts, verses) => (judging ? ask(texts, { verses }, verses.length) : Promise.resolve(null));
/** How near in meaning each verse is to his words, sims[text][verse], 0-1; ids: verseId()s. Null when it can't say in 3 s. */
export const meaningOfVerses = (texts, ids) => (ready ? ask(texts, { ids }, ids.length) : Promise.resolve(null));
function ask(texts, what, n) {
  if (!texts.length || !n) return Promise.resolve(null);
  const id = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, 3000);
    waiting.set(id, (scores) => { clearTimeout(timer); resolve(scores.length === texts.length ? scores : null); });
    worker.postMessage({ id, texts, ...what });
  });
}

/**
 * Verses nearest in meaning to each of `texts` (what he said, cut a few ways): for each text [anywhere, inChapter],
 * each a list of { book, ch, v, sim } best first (sim: cosine similarity 0-1). chapter ({ book, ch }) is one he named;
 * without it inChapter is []. Never throws; empty lists when not ready,
 * when this laptop is still busy with earlier words (stale by now; not for a search typed in the search bar), or after 2 s.
 */
export function searchByMeaning(texts, { limit = 6, chapter = null, chapterLimit = 3, minWords = 3, typed = false } = {}) {
  texts = texts.filter((t) => t && t.split(/\s+/).length >= minWords);
  const none = texts.map(() => [[], []]);
  // typed in the search bar: the operator is waiting for it, so it queues behind the live checks instead of dropping
  if (!ready || !texts.length || (!typed && waiting.size >= 2)) return Promise.resolve(none);
  const key = `${texts.join('|')}|${limit}|${chapter ? `${chapter.book}.${chapter.ch}.${chapterLimit}` : ''}`;
  if (memo.has(key)) return memo.get(key);
  const scopes = [{ limit }];
  if (chapter) { const lo = verseId(chapter.book, chapter.ch, 1); scopes.push({ limit: chapterLimit, lo, hi: lo + verseCount(chapter.book, chapter.ch) - 1 }); }
  const msg = { id: ++seq, texts, scopes };
  const refs = (hits) => hits.map(([id, sim]) => { const r = refOfId(id); return { book: r.book, ch: r.ch, v: r.v1, sim }; });
  const p = new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(msg.id); memo.delete(key); resolve(none); }, 2000); // a slow laptop mustn't hold the AI up
    waiting.set(msg.id, (lists) => {
      clearTimeout(timer);
      if (lists?.length !== texts.length) { memo.delete(key); return resolve(none); }
      resolve(lists.map(([anywhere, inCh = []]) => [refs(anywhere), refs(inCh)]));
    });
    worker.postMessage(msg);
  });
  memo.set(key, p);
  if (memo.size > 40) memo.delete(memo.keys().next().value);
  return p;
}

/**
 * Verses by meaning for words typed in the search bar, best first: [{ book, ch, v }]. `lexical` is what the search of
 * the verses' plain meanings found (js/search.js searchMeaningText). Each of the two searches misses verses the other
 * puts first ("he created us for his pleasure": Revelation 4:11 was 1st in one, nowhere in the other's top 40), so
 * their places are added up and the judge weighs every verse, in the KJV's words and in its plain meaning.
 * `still()` says whether those words are still what's typed; null when they aren't or nothing was found.
 */
export async function searchTyped(text, lexical, { limit = 15, still = () => true } = {}) {
  const [[near] = [[]]] = await searchByMeaning([text], { limit: 20, minWords: 2, typed: true });
  if (!near.length || !still()) return null;
  const found = new Map();
  for (const list of [near, lexical]) list.forEach((h, place) => {
    const key = verseId(h.book, h.ch, h.v), was = found.get(key) || { book: h.book, ch: h.ch, v: h.v, place: 0 };
    was.place += 1 / (10 + place);
    found.set(key, was);
  });
  const hits = [...found.values()], n = hits.length;
  const scores = await judgeVerses([text], [...hits.map((h) => verseText(h.book, h.ch, h.v)), ...hits.map((h) => meaningOf(h.book, h.ch, h.v))]);
  if (!still()) return null;
  // three opinions on different scales: each counts by how far a verse stands out in it
  const spread = (xs) => { const mean = xs.reduce((a, x) => a + x, 0) / n, sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / n) || 1; return xs.map((x) => (x - mean) / sd); };
  const place = spread(hits.map((h) => h.place));
  const kjv = scores ? spread(scores[0].slice(0, n)) : place, plain = scores ? spread(scores[0].slice(n)) : place;
  return hits.map((h, i) => ({ book: h.book, ch: h.ch, v: h.v, score: place[i] + (kjv[i] + plain[i]) / 2 }))
    .sort((a, b) => b.score - a.score).slice(0, limit);
}
