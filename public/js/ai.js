// AI step: decides whether the pastor is quoting/paraphrasing a verse or discussing a Hebrew/Greek word.
// Gemini (default) reads the raw, often misheard transcript and works out what was meant from its own Bible
// knowledge; local search results are passed along as hints. Jev (optional) can only choose among search results.
// Every answer is checked against the local KJV/Strong's data before it can reach the screen.
import { refLabel, verseText, strongsEntry, allStrongs, verseWords } from './bible.js';
import { searchVerses, spokenTokens } from './search.js';
import { detectReferences, detectStrongs, phon } from './detect.js';

export const ENGINES = {
  both: { label: 'Jev + Gemini (fastest)', kind: 'both' },
  gemini: { label: 'Gemini 3.5 Flash Lite', model: 'google/gemini-3.5-flash-lite', kind: 'chat' },
  jev: { label: 'Jev 1.14', model: 'typesafe/jev-1.14', kind: 'jev' },
  haiku: { label: 'Claude Haiku 5.5', model: 'anthropic/claude-haiku-5.5', kind: 'chat' },
  off: { label: 'Off (rules only)', kind: 'off' },
};
const FALLBACK = 'gemini';
const MIN_SEARCH_SCORE = 8.5; // below this nothing in the KJV really matches what was said

const WORD_TRIGGER = /\b(greek|hebrew|aramaic|original|strong'?s|lexicon|the word (?:for|used|here|translated)|transliterat)/i;

/** Search hints from the transcript. `strong` = the KJV clearly matches what was said (Jev needs this). */
export function buildCandidates(win, ctx, onScreen) {
  // verses: search only what was just said, so an earlier quote can't crowd out a new one
  const verses = searchVerses(win.latest, 10, ctx ? { book: ctx.book, ch: ctx.ch } : null)
    .filter((v) => v.score >= MIN_SEARCH_SCORE * 0.5);
  const strongVerse = verses.length && verses[0].score >= MIN_SEARCH_SCORE;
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
    verses: verses.slice(0, strongVerse ? 10 : 5).map((v) => ({ key: refLabel({ book: v.book, ch: v.ch, v1: v.v }), ref: { book: v.book, ch: v.ch, v1: v.v, v2: null }, text: verseText(v.book, v.ch, v.v) })),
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

export async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

/* ---------------- Jev: Choice over candidates + companion Noul ---------------- */
async function askJev(engine, win, onScreen, cands) {
  const questions = {};
  if (cands.verses.length) {
    questions.verse = {
      type: 'choice',
      instructions: 'Which Bible verse is the preacher quoting, paraphrasing or referring to in just_said?',
      criteria: Object.fromEntries(cands.verses.map((v) => [v.key, v.text])),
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
  });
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

/* ---------------- Chat models: structured JSON, validated locally ---------------- */
const SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'sermon_detection', strict: true,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['meant', 'verses', 'transliteration', 'strongs', 'word_confidence', 'swap_word'],
      properties: {
        meant: { type: 'string', description: "ONLY if you found a verse or word: what the preacher actually said, mishearings fixed, at most 35 words. Otherwise ''" },
        verses: {
          type: 'array', description: 'verses quoted or referred to in Just said, in the order spoken (usually 0 or 1, at most 3)',
          items: { type: 'object', additionalProperties: false, required: ['ref', 'confidence'],
            properties: { ref: { type: 'string', description: "'Book C:V'" }, confidence: { type: 'number' } } },
        },
        transliteration: { type: 'string', description: "the Hebrew/Greek word being explained, e.g. 'agape', or ''" },
        strongs: { type: 'string', description: "its Strong's number, e.g. G26 or H2617; required whenever transliteration is given" },
        word_confidence: { type: 'number' },
        swap_word: { type: 'string', description: "if he says what the highlighted word means or should read in this verse ('here kai means even'), that English word; else ''" },
      },
    },
  },
};

async function askChat(engine, win, onScreen, cands) {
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
  quickly", "next verse"), sometimes misheard ("press four", "the best sex" = verse six). Return those as verses in the
  current passage's chapter, with high confidence when the number is clear.
- transliteration + strongs: if the preacher is explaining a Hebrew/Greek word, give the word AND its Strong's number
  (G#### / H####). Always give both or neither.
  If the screen shows a verse with a word highlighted and he says what that word means or should read here ("that and
  is kai, here it means even", "better translated 'also'"), put the English word in swap_word.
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
The KJV search hints below may help but may be wrong or irrelevant.`;
  const user = `Passage being preached: ${win.passage || 'unknown'}
Currently on screen: ${onScreen || 'nothing'}
Next verses: ${win.next || '(none)'}
Earlier: "${win.context}"
Just said: "${win.latest}"${win.alt ? `
Second recognizer (Whisper) heard around the same time: "${win.alt}"` : ''}
KJV search hints: ${cands.verses.map((v) => v.key).join(', ') || '(none)'}
Strong's hints: ${cands.words.map((w) => `${w.key} ${w.e.x}`).join(', ') || '(none)'}${win.liveWords ? `
Original words in the verse on screen: ${win.liveWords}` : ''}`;
  const res = await post('/api/ai', { model: engine.model, max_tokens: 300, response_format: SCHEMA, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] });
  let j;
  try { j = JSON.parse(res.content.replace(/^```(json)?|```$/g, '').trim()); } catch { j = {}; }
  const out = { ms: res.ms, served: res.model, verse: null, word: null, meant: j.meant || "", raw: j, swap: (j.swap_word || '').trim().slice(0, 30) };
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

/** Runs one AI decision. Falls back to Gemini if Jev is unavailable. */
export async function decide(engineKey, win, onScreen, ctx, { fallback = true } = {}) {
  const engine = ENGINES[engineKey];
  if (!engine || engine.kind === 'off') return null;
  if (win.latest.split(/\s+/).length < 3) return { skipped: true }; // "amen", "hallelujah"
  const cands = buildCandidates(win, ctx, onScreen);
  if (engine.kind === 'jev' && !cands.strong) return { skipped: true }; // Jev needs good search results
  try {
    const r = engine.kind === 'jev' ? await askJev(engine, win, onScreen, cands) : await askChat(engine, win, onScreen, cands);
    return { ...r, engine: engine.label };
  } catch (err) {
    if (engine.kind === 'jev' && fallback) {
      const fb = ENGINES[FALLBACK];
      const r = await askChat(fb, win, onScreen, cands);
      return { ...r, engine: fb.label, fallbackReason: err.message };
    }
    throw err;
  }
}
