// AI step: decides whether the pastor is quoting/paraphrasing a verse or discussing a Hebrew/Greek word.
// Gemini (default) reads the raw, often misheard transcript and works out what was meant from its own Bible
// knowledge; local search results are passed along as hints. Jev (optional) can only choose among search results.
// Every answer is checked against the local KJV/Strong's data before it can reach the screen.
import { refLabel, verseText, verseId, strongsEntry, allStrongs, verseWords } from './bible.js';
import { searchVerses, spokenTokens, searchMeaningText, meaningOf, searchChapter } from './search.js';
import { detectReferences, detectStrongs, phon } from './detect.js';
import { searchByMeaning, judgeVerses, meaningOfVerses, verseJudgeProblem } from './meaning.js';
import { step, request } from './telemetry.js';

export const ENGINES = {
  local: { label: 'On this computer (free)', kind: 'local' },
  both: { label: 'Jev + Gemini (fastest)', kind: 'both' },
  gemini: { label: 'Gemini 3.5 Flash Lite', model: 'google/gemini-3.5-flash-lite', kind: 'chat' },
  jev: { label: 'Jev 1.14', model: 'typesafe/jev-1.14', kind: 'jev' },
  off: { label: 'Off (rules only)', kind: 'off' },
};
const FALLBACK = 'gemini';
// he is pointing at a verse, not just talking: "there's a verse that…", "the Bible says", "Jesus said", "that verse",
// "the scripture says", "it is written", "can you put it up / project it"
const ASKS_FOR_VERSE = /\b(?:(?:a|the|that|this|one|another) (?:verse|scripture)s?|(?:bible|scripture|word of god|jesus|paul|it) (?:says?|said|tells us)|it is written|(?:put|project|bring) (?:it|that|the verse) (?:up|on)|project it)\b/i;
const MIN_SEARCH_SCORE = 8.5; // below this nothing in the KJV really matches what was said
// meaning-vector similarity (0-1, from replaying the 6 Dec 2026 sermon: see tools/build_embeddings.mjs)
// bge-small: his ordinary talk's best match is ~0.74 (median), 0.80 one check in ten; at 0.82 and clearly ahead, 8 in 10
// were a verse that went up within a minute
const SIM_HINT = 0.76, SIM_SURE = 0.82, SIM_GAP = 0.03, SIM_IN_CHAPTER = 0.7, SIM_NAMED = 0.74;
const MEANING_HINT_AT = 12;  // meaning-search score worth offering as a choice (ordinary talk stays well under ~20)

const WORD_TRIGGER = /\b(greek|hebrew|aramaic|original|strong'?s|lexicon|the word (?:for|used|here|translated)|transliterat)/i;

/** Search hints from the transcript. `strong` = the KJV clearly matches what was said (Jev needs this). */
export function buildCandidates(win, ctx, onScreen, named = null, sem = {}) {
  // a chapter he just named ("In John 16, he says, up to now you have not asked me anything") is where his next
  // words most likely come from: its verses get the search's home boost, and its best matches are always offered
  const home = named?.said ? named : ctx;
  // verses: search only what was just said, so an earlier quote can't crowd out a new one
  const verses = searchVerses(win.latest, 10, home ? { book: home.book, ch: home.ch } : null)
    .filter((v) => v.score >= MIN_SEARCH_SCORE * 0.5);
  let strongVerse = verses.length && verses[0].score >= MIN_SEARCH_SCORE;
  // …and by meaning: a paraphrase shares few words with the KJV ("Paul delights in reproach" → 2 Corinthians 12:10),
  // so verses whose meaning and usual paraphrases match go in too. Jev can only choose among these, so this is what
  // lets it catch paraphrases at its speed.
  const meant = searchMeaningText(win.latest, 6).filter((h) => h.score >= MEANING_HINT_AT);
  const seen = new Set(verses.map((v) => `${v.book}.${v.ch}.${v.v}`));
  const byMeaning = meant.filter((h) => !seen.has(`${h.book}.${h.ch}.${h.v}`));
  // the word-search hits Jev always had (10 when the KJV clearly matches, else 5), then up to 5 more by meaning
  const kept = verses.splice(0, strongVerse ? 10 : 5);
  verses.length = 0;
  verses.push(...kept, ...byMeaning.slice(0, 5));
  if (named?.ch) {
    const have = new Set(verses.map((v) => `${v.book}.${v.ch}.${v.v}`));
    const inCh = searchChapter(win.latest, named.book, named.ch, 3).filter((h) => h.score >= MIN_SEARCH_SCORE * 0.5);
    verses.unshift(...inCh.filter((h) => !have.has(`${h.book}.${h.ch}.${h.v}`)));
    // he named the chapter and his words fit one of its verses: worth asking Jev, even with no strong match elsewhere
    // (the chapter on screen needs a real match: he talks around it all sermon)
    const clear = inCh[0] && (!inCh[1] || inCh[0].score >= inCh[1].score * 1.3);
    if (clear && (named.said || inCh[0].score >= MIN_SEARCH_SCORE)) strongVerse = true;
  }
  if (meant[0] && (!meant[1] || meant[0].score >= meant[1].score * 1.5)) strongVerse = true; // one verse clearly fits
  // …and by meaning vectors (js/meaning.js): his words compared with each verse's meaning, not its words, so a verse
  // in his own words is found though they share nothing ("up until this point you have not asked me anything" is
  // John 16:24). The chapter he named comes first; then the closest verses anywhere.
  const vec = [...(sem.inCh || []).filter((h) => h.sim >= SIM_IN_CHAPTER), ...(sem.hits || []).filter((h) => h.sim >= SIM_HINT)];
  const have = new Set(verses.map((v) => `${v.book}.${v.ch}.${v.v}`));
  const fresh = vec.filter((h) => { const k = `${h.book}.${h.ch}.${h.v}`; if (have.has(k)) return false; have.add(k); return true; });
  verses.unshift(...fresh.slice(0, 4));
  const [v1, v2] = sem.hits || [];
  if (v1 && v1.sim >= SIM_SURE && (!v2 || v1.sim - v2.sim >= SIM_GAP)) strongVerse = true; // one verse clearly meant
  const [c1, c2] = sem.inCh || [];
  if (named?.said && c1 && c1.sim >= SIM_NAMED && (!c2 || c1.sim - c2.sim >= 0.02)) strongVerse = true;
  // words: "Greek" may be in one sentence and the word itself in the next
  const both = `${win.context} ${win.latest}`;
  let words = WORD_TRIGGER.test(win.latest) ? detectStrongs(win.latest, ctx).slice(0, 8)
    : WORD_TRIGGER.test(both) ? detectStrongs(both, ctx).slice(0, 8) : [];
  // "the Greek word for draw" with John 12:32 on screen: the verse itself says draw = G1670
  if (WORD_TRIGGER.test(both) && win.liveRef) {
    const fromVerse = onScreenWords(win.liveRef, win.latest);
    words = [...fromVerse.map((id) => ({ id })), ...words.filter((w) => !fromVerse.includes(w.id))].slice(0, 8);
  }
  return {
    strong: !!(strongVerse || words.length),
    verses: verses.map((v) => ({ key: refLabel({ book: v.book, ch: v.ch, v1: v.v }), ref: { book: v.book, ch: v.ch, v1: v.v, v2: null },
      text: verseText(v.book, v.ch, v.v), meaning: meaningOf(v.book, v.ch, v.v) })),
    words: words.map((w) => ({ key: w.id, e: strongsEntry(w.id) })),
  };
}

/** Strong's ids of on-screen verse words the preacher is pointing at ("that word draw in the Greek"), nearest first */
const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'is', 'in', 'here', 'there', 'that', 'this', 'these', 'word', 'greek',
  'hebrew', 'aramaic', 'original', 'it', 'i', 'he', 'she', 'you', 'we', 'they', 'and', 'but', 'for', 'so', 'to', 'unto', 'be',
  'him', 'me', 'my', 'his', 'her', 'them', 'not', 'was', 'were', 'are', 'as', 'at', 'by', 'with', 'from', 'on', 'or', 'if', 'means']);
export function onScreenWords(ref, said) {
  const all = (said.toLowerCase().match(/[a-z']+/g) || []).map((w) => w.replace(/'/g, ''));
  const triggers = all.map((w, i) => (/^(greek|hebrew|aramaic|original|word)$/.test(w) ? i : -1)).filter((i) => i >= 0);
  if (!triggers.length) return [];
  const dist = new Map(); // spoken word → closest distance to "Greek"/"the word"
  all.forEach((w, i) => {
    if (SMALL_WORDS.has(w)) return;
    const d = Math.min(...triggers.map((t) => Math.abs(t - i)));
    if (d <= 6 && (!dist.has(w) || d < dist.get(w))) dist.set(w, d);
  });
  // he said the original word itself ("the Greek is kai", "in the Hebrew, chesed"): match it by sound
  const sounds = new Set(all.filter((w) => w.length >= 3 && !SMALL_WORDS.has(w)).map(phon));
  for (let v = ref.v1; v <= (ref.v2 || ref.v1); v++) {
    for (const x of verseWords(ref.book, ref.ch, v)) {
      const e = x.id && strongsEntry(x.id);
      if (e && phon(e.x).length >= 3 && sounds.has(phon(e.x))) return [x.id];
    }
  }
  const found = new Map();
  for (let v = ref.v1; v <= (ref.v2 || ref.v1); v++) {
    for (const x of verseWords(ref.book, ref.ch, v)) {
      const w = x.w.toLowerCase().replace(/['’]/g, '');
      if (x.id && dist.has(w) && strongsEntry(x.id) && !found.has(x.id)) found.set(x.id, dist.get(w));
    }
  }
  return [...found].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/** check: the verse check this call belongs to (telemetry: the request joins its trace, and the worker's joins it) */
// A live answer is only worth having while he is still on those words. On a bad line a request can hang for
// minutes without failing; three hung checks filled every slot and the AI went quiet for the rest of the service
// (Dec 13, from 62 minutes in: "there's a verse that Jesus spoke… you are my friend", John 15:15, never asked).
// So every request has a deadline, and the slot is freed whether the answer came or not.
const DEADLINE_MS = { '/api/jev': 8000, '/api/ai': 12000 };
export async function post(path, body, check = null, { deadline = DEADLINE_MS[path] } = {}) {
  const req = request(check, `POST ${path}`, { 'pneuma.model': body?.model || '' });
  const stop = deadline ? AbortSignal.timeout(deadline) : undefined;
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...req.headers }, body: JSON.stringify(body), signal: stop });
    const data = await r.json().catch(() => ({}));
    req.end({ 'http.response.status_code': r.status, 'pneuma.server_ms': data.ms ?? null });
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  } catch (err) {
    if (err?.name === 'TimeoutError') err = new Error(`no answer in ${deadline / 1000}s`);
    req.end({ 'pneuma.error': String(err.message || err).slice(0, 80) }); throw err;
  }
}

/* ---------------- On this computer: TinyBERT judges the shortlist (js/meaningworker.js) ---------------- */
// Each verse is read against his last 12 words, his last 24 and all of them (a quote is short, a paraphrase runs longer);
// its best fit counts. It costs nothing to ask, so it sees every verse the meaning search offers, not only the sure ones.
export async function weighVerses(win, cands, hits) {
  const verses = cands.verses.map(({ key, ref, text }) => ({ key, ref, text }));
  const have = new Set(verses.map((v) => v.key));
  for (const h of hits) {
    const ref = { book: h.book, ch: h.ch, v1: h.v, v2: null }, key = refLabel(ref);
    if (!have.has(key)) { have.add(key); verses.push({ key, ref, text: verseText(h.book, h.ch, h.v) }); }
  }
  // the verse on screen is weighed too: see askLocal
  const live = win.liveRef;
  for (let v = live?.v1; live && v <= Math.min(live.v2 || live.v1, live.v1 + 5); v++) {
    const ref = { book: live.book, ch: live.ch, v1: v, v2: null }, key = refLabel(ref);
    if (!have.has(key)) { have.add(key); verses.push({ key, ref, text: verseText(live.book, live.ch, v) }); }
  }
  const w = win.latest.split(/\s+/);
  const texts = [...new Set([w.slice(-12).join(' '), w.slice(-24).join(' '), w.join(' ')])];
  const [scores, sims] = await Promise.all([judgeVerses(texts, verses.map((v) => v.text)),
    meaningOfVerses(texts, verses.map(({ ref }) => verseId(ref.book, ref.ch, ref.v1)))]);
  return { verses, texts, scores, sims };
}
// The judge was taught on web searches, so words in common win it over: "dominion over all the things he'd made" put
// Judges 5:13 ("have dominion over the nobles") up, and "the spirit of man entered man's body" listed Acts 11:12. So
// the verse must also MEAN what he says: how near its meaning is to his words (js/meaningworker.js near). On a service
// of 1 Jan 2027, the verse he was on was 0.80 or nearer and mostly the nearest of all; words in common alone gave
// 0.62 to 0.77. Further away than MEANS it isn't listed at all; short of MEANS_IT it can only be listed. In the
// chapter he is preaching, or the book he just named, a little further will do.
export const MEANS = 0.78;
const MEANS_IT = 0.80, MEANS_HOME = 0.74, NEARNESS = 50;
/** the one verse his words fit best, by both, or null: { ref, score, sure } (score: the judge's, moved by the meaning) */
export function pick(verses, scores, sims, home = () => false) {
  const nearness = verses.map((v, i) => Math.max(...sims.map((row) => row[i])));
  const ranked = verses.map(({ ref }, i) => {
    const sim = nearness[i], near = home(ref);
    return { ref, sim, means: sim >= (near ? MEANS_HOME : MEANS), sure: sim >= (near ? MEANS_HOME : MEANS_IT),
      score: Math.max(...scores.map((row) => row[i])) + (sim - MEANS_IT) * NEARNESS };
  }).filter((x) => x.means).sort((a, b) => b.score - a.score);
  return ranked.length ? { ...ranked[0], next: ranked[1]?.score } : null;
}
// The judge's number as the 0-1 the console works in (60% goes up, 45% in the passage he is preaching, 40% is listed).
// From replaying a whole service (12 Dec 2026, 292 moments): the verse he was on scored mostly 6 to 11; talk on a theme
// ("the tribe of Levi", "the dwelling place of God") found look-alikes up to 6.1, so 6.2 is 60%.
// Two verses that fit almost equally: it can't tell which, so the pick waits in the list.
// The verse on screen stays while his last words still fit it: neighbours share its words ("we have fellowship… the
// blood of Jesus" with 1 John 1:7 up also fits 1:6 and 1:9), so another must fit clearly better to take its place.
const JUDGE_SURE = 6.2, JUDGE_SPREAD = 2.2, JUDGE_TIE = 0.5, JUDGE_STAY = 2;
export function judged(score, next = -Infinity) {
  const c = 1 / (1 + Math.exp(-(score - JUDGE_SURE) / JUDGE_SPREAD - Math.log(0.6 / 0.4)));
  return score - next < JUDGE_TIE ? Math.min(c, 0.44) : c;
}
async function askLocal(win, cands, hits, home) {
  const t = Date.now();
  const { verses, scores, sims } = await weighVerses(win, cands, hits);
  if (!scores || !sims) {
    if (verseJudgeProblem()) throw new Error(`this computer can't run the verse judge: ${verseJudgeProblem()}`);
    return { skipped: true }; // still loading, or nothing to weigh
  }
  const top = pick(verses, scores, sims, home);
  if (!top) return { ms: Date.now() - t, verse: null, word: null };
  const live = win.liveRef, onScreen = (r) => live && r.book === live.book && r.ch === live.ch && r.v1 >= live.v1 && r.v1 <= (live.v2 || live.v1);
  const now = Math.max(-Infinity, ...verses.flatMap((v, i) => (onScreen(v.ref) ? scores.slice(0, 2).map((row) => row[i]) : []))); // his last 24 words
  if (now >= JUDGE_SURE - JUDGE_STAY && now >= top.score - JUDGE_STAY) return { ms: Date.now() - t, verse: null, word: null };
  const confidence = judged(top.score, top.next);
  return { ms: Date.now() - t, verse: { ref: top.ref, confidence: top.sure ? confidence : Math.min(confidence, 0.44), sim: top.sim }, word: null };
}

/* ---------------- Jev: Choice over candidates + companion Noul ---------------- */
async function askJev(engine, win, onScreen, cands, check = null) {
  const questions = {};
  if (cands.verses.length) {
    questions.verse = {
      type: 'choice',
      instructions: 'Which Bible verse is the preacher quoting, paraphrasing or referring to in just_said?',
      criteria: Object.fromEntries(cands.verses.map((v) => [v.key, v.meaning ? `${v.text} (In plain words: ${v.meaning})` : v.text])),
    };
    questions.quoting = {
      type: 'noul',
      instructions: 'In just_said, is the preacher quoting, paraphrasing or clearly referring to one of these verses?',
      criteria: {
        true: `just_said quotes, paraphrase or point to one of: ${cands.verses.map((v) => v.key).join(', ')}.`,
        false: 'The preacher is speaking generally, or is talking about a different passage; none of these verses is being quoted.',
      },
    };
  }
  if (cands.words.length) {
    questions.word = {
      type: 'choice',
      instructions: 'Which Hebrew or Greek word is the preacher explaining?',
      criteria: Object.fromEntries(cands.words.map((w) => [w.key, `${w.e.x} (${w.e.l}): ${w.e.d}. KJV: ${w.e.k}`])),
    };
    questions.word_study = {
      type: 'noul',
      instructions: 'Is the preacher doing a word study on one of the candidate Hebrew/Greek words right now?',
      criteria: {
        true: 'The preacher is talking about what a Hebrew or Greek word means (a word study), and it is one of the candidate words.',
        false: 'No word study: the preacher is not discussing the meaning of an original-language word, or means a word not among the candidates.',
      },
    };
  }
  const res = await post('/api/jev', {
    model: engine.model,
    state: { earlier_in_sermon: win.context || '(start)', just_said: win.latest, currently_on_screen: onScreen || 'nothing' },
    questions,
  }, check);
  const a = res.answers || {};
  const out = { ms: res.ms, served: res.model, verse: null, word: null };
  if (a.verse) {
    const pick = cands.verses.find((v) => v.key === a.verse.choice);
    const p = a.verse.probabilities?.[a.verse.choice] ?? 0;
    // both must agree: "is a verse being quoted" AND "it's this one"
    if (pick) out.verse = { ref: pick.ref, confidence: Math.min(a.quoting?.noul ?? 0, p) };
  }
  if (a.word) {
    const p = a.word.probabilities?.[a.word.choice] ?? 0;
    const study = a.word_study?.noul ?? 0;
    // "is this a word study" is naturally less certain than "which word"; a clear pick + likely study is enough
    if (strongsEntry(a.word.choice)) out.word = { id: a.word.choice, confidence: study >= 0.7 ? p : Math.min(study, p) };
  }
  return out;
}

// What every preacher tends to do, plus the church's own notes on its pastor (set in Church setup)
const PREACHERS = `How preachers call verses: they often have the congregation repeat words ("say forgiven", "say all sin"):
those echoes are not new quotes. They call verses for the screen in short bursts ("give me 1 Corinthians 2:10",
"go to the verse 5" = verse 5 of the chapter being preached) and correct themselves ("give me John 12:32… John 16:32,
sorry" means John 16:32). "We'll come back to verse 9" announces a verse for LATER, not one to show now. A bare
"the verse 4" belongs to the chapter last called, even after a verse from elsewhere in between.`;
let preaching = '';
export function setPreachingNotes(t) { preaching = String(t || '').trim().slice(0, 1500); }
const pastorNotes = () => (preaching ? `${PREACHERS}\nThis church's notes on its pastor: ${preaching}` : PREACHERS);

/* ---------------- Chat models: structured JSON, validated locally ---------------- */
const SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'sermon_detection', strict: true,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['meant', 'verses', 'transliteration', 'strongs', 'word_confidence'],
      properties: {
        meant: { type: 'string', description: "ONLY if you found a verse or word: what the preacher actually said, mishearings fixed, at most 20 words. Otherwise ''" },
        verses: {
          type: 'array', description: 'verses quoted or referred to in Just said, in the order spoken (usually 0 or 1, at most 3)',
          items: { type: 'object', additionalProperties: false, required: ['ref', 'confidence'],
            properties: { ref: { type: 'string', description: "'Book C:V'" }, confidence: { type: 'number' } } },
        },
        transliteration: { type: 'string', description: "the Hebrew/Greek word being explained, e.g. 'agape', or ''" },
        strongs: { type: 'string', description: "its Strong's number, e.g. G26 or H2617; required whenever transliteration is given" },
        word_confidence: { type: 'number' },
      },
    },
  },
};

async function askChat(engine, win, onScreen, cands, check = null) {
  const sys = `You help a church projection operator during a live sermon. The text comes from speech recognition, which
often mishears Bible words ("brethren" → "brain drill", "law" → "Lord", "staff" → "stuff", "wine" → "money",
"chesed" → "cassette", "Ephesians" → "efficients", "Isaiah" → "Hazard", "verse six" → "the best sex",
"verse ten" → "the West End", "verse fourteen" → "verse forty-four", "the verse three" → "the best three",
"the verse one" → "Defense 1"). The number in "1 John", "2 Corinthians" etc. is often lost: "John 1" while 1 John is
being preached means 1 John 1.
Sometimes a second recognizer's version of the same speech is given too: the two make different mistakes, so where
they differ use whichever makes sense (names of books, numbers and quoted words often survive in only one of them).
First work out what the preacher actually said in "Just said" ("Earlier" is only context), using the passage being
preached to resolve misheard book names and quotes, then decide:
- verses: each Bible verse quoted, paraphrased or referred to in "Just said", as "Book C:V" (KJV numbering), in the
  order spoken; usually none or one. A spoken reference ("Genesis 3:12") counts, but if the words quoted clearly
  belong to a different verse, give that verse.
  Preachers often call out verse numbers of the passage being read for the operator ("give me verse 4", "verse three
  quickly"), sometimes misheard ("press four", "the best sex" = verse six). Return those as verses in the
  current passage's chapter, with high confidence when the number is clear. "Next", "next verse" need nothing from you:
  the console steps the screen itself the moment he says it, so don't return the next verse just for that.
- transliteration + strongs: if the preacher is explaining a Hebrew/Greek word, give the word AND its Strong's number
  (G#### / H####). Always give both or neither.
  If it is a word of the verse on screen, use the number listed for it under "Original words in the verse on screen"
  (that list says which Greek/Hebrew word stands behind each English word of that verse).
- The passage being preached is the one the preacher announced. If he names a different book/chapter now, that is
  the new passage: never rewrite a book name he clearly says into another book. When he describes the announced
  passage, prefer its verses over similar-sounding verses elsewhere (e.g. Song of Solomon 5:2 over Revelation 3:20
  for "knocking" when Song of Solomon 5 was announced).
- Preachers often keep reading or retelling the verses after the one on screen. If "Just said" reads, paraphrases
  or narrates one of the "Next verses", return that verse so the screen moves along with him.
- Passing mentions are not verses. While building an argument, preachers name books and chapters to survey or
  summarise ("he taught them from Leviticus 4, 5, 6 on to 21, going to Exodus, coming to Isaiah and Jeremiah",
  "from Genesis to Malachi", "Paul says it somewhere in Romans"). Return nothing for those, even when numbers were
  heard, and don't turn a list of chapters ("Leviticus 4 5 6") into a verse ("Leviticus 4:6"). Return a verse only
  when he quotes or reads it, calls its number for the screen, or sends the congregation to it ("turn to",
  "come to", "look at", "it says"). The passage he sends them to is the one to show, not the books he listed on
  the way there.
- If "Passage being preached" says he just sent the congregation to a book without a chapter, the verses he
  quotes or calls out next are in that book.
- confidences 0-1. Be strict: general talk about God, greetings and stories are not verses. A vague mention
  ("a word Paul used in Ephesians") is not enough for a confident answer.
${pastorNotes()}
The KJV search hints, meaning matches and likely verses below may help but may be wrong or irrelevant: they are
candidates, not answers. A paraphrase ("Paul delights in reproach") counts as referring to its verse.
The operator watches the pastor: a verse the operator put up by hand is where the sermon is, and if they replaced the
system's pick, that pick was wrong; don't send the screen back to it.`;
  const user = `Passage being preached: ${win.passage || 'unknown'}
Currently on screen: ${onScreen || 'nothing'}
Next verses: ${win.next || '(none)'}
Earlier: "${win.context}"
Just said: "${win.latest}"
KJV search hints: ${cands.verses.map((v) => v.key).join(', ') || '(none)'}${win.meaningHits ? `
Verses close in meaning to "Just said": ${win.meaningHits}` : ''}${win.point ? `
His point right now (from following the whole sermon): ${win.point}` : ''}${win.ready ? `
Verses he is likely to bring up (from following the whole sermon): ${win.ready}` : ''}${win.operator ? `
What the operator did by hand: ${win.operator}` : ''}
Strong's hints: ${cands.words.map((w) => `${w.key} ${w.e.x}`).join(', ') || '(none)'}${win.liveWords ? `
Original words in the verse on screen: ${win.liveWords}` : ''}`;
  const res = await post('/api/ai', { model: engine.model, max_tokens: 300, response_format: SCHEMA, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }, check);
  let j;
  try { j = JSON.parse(res.content.replace(/^```(json)?|```$/g, '').trim()); } catch { j = {}; }
  const out = { ms: res.ms, served: res.model, verse: null, word: null, meant: j.meant || "", raw: j };
  out.verses = [];
  for (const v of (Array.isArray(j.verses) ? j.verses : []).slice(0, 3)) {
    const r = detectReferences(v.ref || '')[0]; // validated against the real KJV
    if (r?.ref.v1) out.verses.push({ ref: r.ref, confidence: +v.confidence || 0 });
  }
  if (!j.strongs && j.transliteration) j.strongs = byTransliteration(j.transliteration, win.latest) || ''; // model gave the word but no number
  if (j.strongs) {
    let id = j.strongs.toUpperCase().replace(/\s/g, '');
    const e = strongsEntry(id);
    // guard against a wrong number: transliteration must sound like the entry, else look it up by sound
    if (!e || (j.transliteration && phon(e.x) !== phon(j.transliteration) && !cands.words.some((w) => w.key === id))) {
      const lang = id[0] === 'H' ? 'hebrew' : 'greek';
      id = detectStrongs(`${lang} word ${j.transliteration}`).find((x) => x.score >= 8)?.id;
    }
    if (id && strongsEntry(id)) out.word = { id, confidence: +j.word_confidence || 0 };
  }
  return out;
}

// Find a Strong's entry from a spoken word ("kai" → G2532). Several entries can sound alike; the everyday word
// (the one the KJV translates in the most ways) is almost always the one a preacher means.
function byTransliteration(word, text) {
  const key = phon(word);
  if (!key) return null;
  const lang = /hebrew|aramaic/i.test(text) ? 'H' : /greek/i.test(text) ? 'G' : null;
  let best = null;
  for (const [id, e] of Object.entries(allStrongs())) {
    if ((lang && id[0] !== lang) || phon(e.x) !== key) continue;
    if (!best || e.k.length > best.k.length) best = { id, k: e.k };
  }
  if (best) return best.id;
  // spelling differs from the dictionary's (shalom/shâlôwm, dunamis/dýnamis): use the famous-words list and fuzzy match
  const hit = detectStrongs(`${lang === 'H' ? 'hebrew' : 'greek'} word ${word}`).find((x) => x.score >= 8);
  return hit?.id || null;
}

/* ---------------- Thinking ahead: follows the whole sermon in the background ---------------- */
// Not on the way to the screen: every ~20s it reads the sermon so far and writes down the point he is making and the
// verses he is likely to bring up next. Those wait on the laptop, so when his words touch one it goes up at once.
const AHEAD_MODEL = 'google/gemini-3.5-flash-lite'; // measured on real sermon moments: ~0.8s and 6/8 right; Haiku 5.5 took 2-3s, got 2-3/8 and often spent its whole answer thinking
const AHEAD_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'sermon_ahead', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['point', 'verses'],
      properties: {
        point: { type: 'string', description: 'the point he is making right now, max 15 words' },
        verses: { type: 'array', description: 'verses he is likely to quote, read or allude to next, most likely first (up to 15)', items: { type: 'string', description: "'Book C:V'" } },
      },
    },
  },
};
export async function anticipate({ sermon, passage, onScreen, shown, operator }) {
  const sys = `You follow a live sermon for the church's projection operator, like an experienced operator who knows
the whole Bible. The transcript comes from speech recognition and has mishearings. Understand the sermon: its main
text, the argument he is building, the point he is making now and where he is heading. Then list the verses he is
most likely to quote, read, paraphrase or allude to in the next minute or two: verses that make his current point,
the next verses of the passage he is reading, verses he named but hasn't read yet, and well-known verses preachers
use for this point. Most likely first. KJV numbering, "Book C:V".
${pastorNotes()}`;
  const user = `Passage being preached: ${passage || 'unknown'}
On screen now: ${onScreen || 'nothing'}
Already shown: ${shown || 'nothing yet'}${operator ? `
What the operator did by hand (they watch the pastor; trust their choices): ${operator}` : ''}
Sermon so far (most recent last):
"${sermon}"`;
  const res = await post('/api/ai', { model: AHEAD_MODEL, max_tokens: 300, response_format: AHEAD_SCHEMA, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] });
  let j = {};
  try { j = JSON.parse(res.content.replace(/^```(json)?|```$/g, '').trim()); } catch {}
  const refs = [];
  for (const s of (Array.isArray(j.verses) ? j.verses : []).slice(0, 15)) {
    const r = detectReferences(String(s))[0]; // validated against the real KJV
    if (r?.ref.v1) refs.push(r.ref);
  }
  return { point: String(j.point || '').slice(0, 120), refs, ms: res.ms };
}

/** What he said, compared by meaning: once without the references he named ("In John 16, he says, up to now you
 *  have not asked me anything": "John 16" in it pulled 1 John 3:22 ahead of John 16:24), as his last 12 and 24 words
 *  and as all he said after the last reference; the best of each verse counts. [anywhere, in the chapter he named] */
export async function meaningHits(said, named = null) {
  let plain = said;
  for (const r of detectReferences(said).sort((a, b) => b.at - a.at)) {
    const heard = r.heard.replace(/ \(in passing\)$/, '');
    if (said.slice(r.at, r.at + heard.length) === heard) plain = `${plain.slice(0, r.at)} | ${plain.slice(r.at + heard.length)}`;
  }
  plain = plain.replace(/\b(?:chapters?|verses?)\s+\d+(?:\s*[:,-]\s*\d+)?|\d+/gi, ' | ');
  const words = (t) => t.split(/\s+/).filter((w) => /\w/.test(w));
  const after = words(plain.slice(plain.lastIndexOf('|') + 1));
  const all = words(plain.replace(/\|/g, ' '));
  const texts = [all.slice(-12).join(' '), all.slice(-24).join(' ')]; // a quote is short; a paraphrase may run longer
  if (after.length >= 5 && after.length < 24) texts.push(after.join(' '));
  const best = (lists) => {
    const m = new Map();
    for (const h of lists.flat()) { const k = `${h.book}.${h.ch}.${h.v}`; if (!m.has(k) || m.get(k).sim < h.sim) m.set(k, h); }
    return [...m.values()].sort((a, b) => b.sim - a.sim);
  };
  const res = await searchByMeaning(texts, { limit: 6, chapter: named?.ch ? { book: named.book, ch: named.ch } : null });
  return [best(res.map((r) => r[0])).slice(0, 6), best(res.map((r) => r[1])).slice(0, 3)];
}

/** Runs one AI decision. Falls back to Gemini if Jev is unavailable. */
export async function decide(engineKey, win, onScreen, ctx, { fallback = true, named = null, cue = null, check = null } = {}) {
  const engine = ENGINES[engineKey];
  if (!engine || engine.kind === 'off') return null;
  if (win.latest.split(/\s+/).length < 3) return { skipped: true }; // "amen", "hallelujah"
  let t = Date.now();
  const [hits, inCh] = await meaningHits(win.latest, named);
  step(check, 'pneuma.meaning', 'meaning search', t, Date.now(), { 'pneuma.top': hits[0] ? refLabel({ book: hits[0].book, ch: hits[0].ch, v1: hits[0].v }) : '', 'pneuma.top_sim': hits[0]?.sim ?? 0, 'pneuma.in_chapter': !!named?.ch });
  t = Date.now();
  const cands = buildCandidates(win, ctx, onScreen, named, { hits, inCh });
  step(check, 'pneuma.search', 'word search + options', t, Date.now(), { 'pneuma.options': cands.verses.length, 'pneuma.strong': cands.strong });
  if (engine.kind === 'local') return { ...await askLocal(win, cands, [...hits, ...inCh], (r) => (!!ctx && r.book === ctx.book && r.ch === ctx.ch) || (!!cue && r.book === cue.book)), engine: engine.label };
  // Jev can only choose among the verses the searches offer. When none fits well it is not asked, except when he is
  // plainly calling for a verse ("there's a verse that Jesus spoke…", "you know that verse?"): then the model that
  // knows the whole Bible is asked, since his words may share nothing with the KJV's ("now all that I know I've told
  // you… you are my friend" is John 15:15, "all things that I have heard of my Father I have made known unto you").
  const asking = engine.kind === 'jev' && fallback && ASKS_FOR_VERSE.test(win.latest);
  const wholeBible = async () => {
    const fb = ENGINES[FALLBACK];
    const r = await askChat(fb, win, onScreen, cands, check);
    return { ...r, engine: fb.label, fallbackReason: 'he called for a verse the searches did not offer' };
  };
  if (engine.kind === 'jev' && !cands.strong) return asking ? wholeBible() : { skipped: true };
  try {
    const r = engine.kind === 'jev' ? await askJev(engine, win, onScreen, cands, check) : await askChat(engine, win, onScreen, cands, check);
    // Jev found nothing among the options, but he is calling for a verse: the one he means wasn't offered
    if (asking && !r.verses?.length && !r.verse) return wholeBible();
    return { ...r, engine: engine.label };
  } catch (err) {
    if (engine.kind === 'jev' && fallback) {
      const fb = ENGINES[FALLBACK];
      const r = await askChat(fb, win, onScreen, cands, check);
      return { ...r, engine: fb.label, fallbackReason: err.message };
    }
    throw err;
  }
}

/* ---------------- Word study: which word is he explaining, and what does he say it means? ---------------- */
// Starts the moment he says "Greek", "Hebrew", "the original"… with a verse on screen, without waiting for the word
// study to go up: it finds which word of the verse he's explaining and the English he gives for it
// ("workmanship… a Greek word poema, it means we are his masterpiece" → G4161, masterpiece), so both can go up together.
// It works on meaning, not dictionary words: preachers give renderings no lexicon lists. Runs whatever engine is
// chosen (Jev can only pick among search results, so it can't do this).
// The cue that starts it: "Greek"/"Hebrew" and their usual mishearings, "the original", "literally"…
// ("Hebrews" the book doesn't count; "other translations say…" is the translation search in app.js, not this)
export const WORD_CUE = /\b(greek|greece|creek|hebrew(?!s)|aramaic|original(?:ly)?|italics?|slanted|inserted|transliterat\w*|literally|lexicon|strong'?s|root word|the word\b[^.?!]{0,30}\b(?:means?|is|speaks?)|in the (?:greek|hebrew|original))/i;
const WORD_MODEL = 'google/gemini-3.5-flash-lite';
const WORD_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'word_study', strict: true,
    schema: {
      type: 'object', additionalProperties: false, required: ['strongs', 'kind', 'english', 'evidence', 'confidence'],
      properties: {
        strongs: { type: 'string', description: "the Strong's number (from the list) of the verse word his NEW words are about, or ''" },
        kind: { type: 'string', enum: ['translation', 'original_word', 'not_in_original', 'idea', 'none'], description: 'what his NEW words do (see the rules)' },
        english: { type: 'string', description: "translation: the English he gives the word, in his words, to stand in the verse in its place; not_in_original: the verse's words he rules out, exactly as the verse reads them; else ''" },
        evidence: { type: 'string', description: "his exact words from NEW where he does it (copied, at most 20 words); for translation the whole statement, with where he names the word (its English or the original) and what it means; '' for idea/none" },
        confidence: { type: 'number', description: '0-1: how sure you are of kind (and of strongs and english when given)' },
      },
    },
  },
};

/**
 * A word study, read the way it happens in speech: at some moment he says what the original word behind one of the
 * verse's English words means ("that word presence, panim, is the Hebrew for face"). That is an event in his words,
 * so the question is only ever about what he said since the last look (`fresh`), with the words before it as context,
 * and whatever is already on screen (`highlighted`) stays unless the new words translate the word again. Talking about
 * the thing itself ("the garden is God's dwelling place", "the face is his tangible presence") is not translating the
 * word. The answer quotes his words (`evidence`), so it can be checked against what he actually said.
 */
export async function askWord({ verse, words, added = '', out = '', highlighted, context, fresh }) {
  const sys = `You help a church projection operator during a live sermon. A verse is on screen. A word in it may be
highlighted with the Hebrew/Greek word behind it, sometimes already shown in the English the preacher gave for it.
Read only his NEW words (the earlier ones are context) and say what they do:
- translation: he says what the ORIGINAL word (the Hebrew/Greek behind an English word of this verse) means or should
  read: "that word presence, panim, is the same Hebrew word for face" → face; "the Greek is poiema, his masterpiece"
  → masterpiece; "the and here is kai, it should be even" → even; "brethren there means brothers and sisters" →
  brothers and sisters. english is that rendering in his words, as it would stand in the verse in place of the English
  word (keep his plurals and pairs, never a dictionary meaning he didn't say).
- original_word: he is talking about the original word of one of the verse's words (names it, says "in the Hebrew",
  "the Greek word here") but gives no rendering in these words.
- not_in_original: he says words of this verse are not in the original: the translators added them, they are in
  italics, read the verse without them ("as if it were of… is not in the original, read it straight: his tabernacle,
  a garden"). strongs is ''; english is the verse's words he rules out, exactly as the verse has them ("as if it were
  of"). Only words he rules out, never a word he keeps reading.
- idea: he is explaining or preaching about the thing or idea, not the original word: "the garden is God's dwelling
  place", "the face means his tangible presence", "God was manifestly present". A description of what something is,
  or where his point goes next, is not a translation of the word, even right after a word study.
- none: anything else.
If a rendering is already shown, it was his: only a new translation in the NEW words replaces it. Words already ruled
out stay out: saying so again is idea. Repeating it, or
explaining what it means, is idea. Reading the verse aloud is never a translation, even when a word of it is
misheard. The transcript comes from speech recognition and has mishearings ("panim" →
"by him", "agape" → "a garbage").`;
  const user = `Verse on screen: ${verse}
Words of the verse and the original behind each: ${words}${added ? `
In italics in the KJV (added by the translators, nothing behind them in the original): ${added}` : ''}${out ? `
Already ruled out (not shown): ${out}` : ''}${highlighted ? `
Highlighted on screen: ${highlighted}` : ''}
Earlier (context): "${context}"
NEW: "${fresh}"`;
  const res = await post('/api/ai', { model: WORD_MODEL, max_tokens: 140, response_format: WORD_SCHEMA, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] });
  let j = {};
  try { j = JSON.parse(res.content.replace(/^```(json)?|```$/g, '').trim()); } catch {}
  return {
    id: String(j.strongs || '').toUpperCase().replace(/\s/g, ''),
    kind: ['translation', 'original_word', 'not_in_original', 'idea', 'none'].includes(j.kind) ? j.kind : 'none',
    english: String(j.english || '').trim().replace(/^["'“]|["'”.]$/g, '').slice(0, 40),
    evidence: String(j.evidence || '').trim().slice(0, 200),
    confidence: +j.confidence || 0, ms: res.ms,
  };
}
