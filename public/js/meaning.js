// Finds verses by what they mean (js/meaningworker.js does the work, in the background). Starts loading when the
// console opens; until it's ready (or if this laptop can't run it) every search answers [].
import { verseId, verseCount, refOfId } from './bible.js';

let worker = null, ready = false, problem = '', seq = 0;
const waiting = new Map();
const memo = new Map(); // the same words are searched twice in a row (interim and final, two checks on one breath)

export function startMeaningSearch() {
  if (worker) return;
  try { worker = new Worker(new URL('./meaningworker.js', import.meta.url), { type: 'module' }); }
  catch (err) { console.warn('meaning search unavailable:', err.message); problem = err.message; return; }
  worker.onmessage = ({ data }) => {
    if (data.ready) { ready = true; console.info('Meaning vectors ready'); return; }
    if (data.failed) { console.warn('meaning search unavailable:', data.failed); problem = data.failed; worker.terminate(); worker = null; return; }
    const done = waiting.get(data.id);
    if (done) { waiting.delete(data.id); done(data.scores || data.hits || []); }
  };
  worker.onerror = (e) => { console.warn('meaning search worker:', e.message); };
}
export const meaningSearchReady = () => ready;
/** why this computer can't run it ('' while it can, or is still loading) */
export const meaningProblem = () => problem;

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
 * the verses' plain meanings found (js/search.js searchMeaningText): a verse both found comes a little ahead.
 * `still()` says whether those words are still what's typed; null when they aren't or nothing was found.
 */
export async function searchTyped(text, lexical, { limit = 15, still = () => true } = {}) {
  const [[near] = [[]]] = await searchByMeaning([text], { limit: 20, minWords: 2, typed: true });
  if (!near.length || !still()) return null;
  const sims = lexical.length ? await meaningOfVerses([text], lexical.map((h) => verseId(h.book, h.ch, h.v))) : null;
  if (!still()) return null;
  const found = new Map(near.map((h) => [verseId(h.book, h.ch, h.v), { ...h, score: h.sim }]));
  lexical.forEach((h, i) => { const sim = sims?.[0][i] ?? 0; found.set(verseId(h.book, h.ch, h.v), { book: h.book, ch: h.ch, v: h.v, score: sim + 0.03 / (1 + i / 3) }); });
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
