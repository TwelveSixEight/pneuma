// Finds verses by what they mean (js/meaningworker.js does the work, in the background). Starts loading when the
// console opens; until it's ready (or if this laptop can't run it) every search answers [] and the word searches
// carry on alone.
import { verseId, verseCount, refOfId } from './bible.js';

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
export function judgeVerses(texts, verses) {
  if (!judging || !texts.length || !verses.length) return Promise.resolve(null);
  const id = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, 3000);
    waiting.set(id, (scores) => { clearTimeout(timer); resolve(scores.length === texts.length ? scores : null); });
    worker.postMessage({ id, texts, verses });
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
