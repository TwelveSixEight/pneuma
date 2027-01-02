// Turns live speech text into scripture references and Strong's lookups.
// Pure rule-based: no paid AI, runs entirely in the browser.
import { sayable } from './originals.js';
import { BOOKS, AMBIGUOUS, bookAliases, chapterCount, verseCount, isOT, allStrongs } from './bible.js';

/* ---------------- number words → digits ---------------- */
const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD = { first: '1', '1st': '1', second: '2', '2nd': '2', third: '3', '3rd': '3' };
const NUMBERED_BASES = new Set(['samuel', 'kings', 'chronicles', 'corinthians', 'thessalonians', 'timothy', 'peter', 'john']);
const isNumWord = (w) => w in UNITS || w in TEENS || w in TENS || w === 'hundred';

export function normalize(text) {
  let t = text.toLowerCase()
    .replace(/[–—]/g, '-')
    // "he did great miracles. Chapter 2, 3, about he changed water into wine": two chapters in a row, listed in
    // passing, not chapter 2 verse 3 of whatever was on screen (Dec 2026: put 2 Timothy 2:3 up)
    .replace(/\bchapters? (\d{1,3}),\s*(\d{1,3})\b(?!\s*[:.]\s*\d)/g, (m, a, b) => (+b === +a + 1 ? `chapter ${a} and ${b}` : m))
    .replace(/\b(vers(?:e|es|us) \d{1,3})\.\s+(?=\d)/g, '$1 ') // "verse 28. 14, 28": a verse number ends there, it is no chapter
    .replace(/(\d)\s*[:.]\s*(\d)/g, '$1:$2')
    .replace(/(\d)\s*-\s*(\d)/g, '$1 - $2')
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(\w+)/g, '$1 $2')
    .replace(/[^a-z0-9:' -]+/g, ' ');
  const words = t.split(/\s+/).filter(Boolean);
  const out = [];
  let cur = null;
  const flush = () => { if (cur !== null) { out.push(String(cur)); cur = null; } };
  for (let i = 0; i < words.length; i++) {
    let w = words[i];
    if (w in UNITS) {
      const v = UNITS[w];
      if (cur !== null && cur % 10 === 0 && (cur % 100 === 0 || cur % 100 >= 20)) cur += v; else { flush(); cur = v; }
    } else if (w in TEENS) {
      if (cur !== null && cur % 100 === 0) cur += TEENS[w]; else { flush(); cur = TEENS[w]; }
    } else if (w in TENS) {
      if (cur !== null && cur % 100 === 0) cur += TENS[w]; else { flush(); cur = TENS[w]; }
    } else if (w === 'hundred') {
      cur = (cur ?? 1) * 100;
    } else if (w === 'and' && cur !== null && cur % 100 === 0 && cur >= 100 && isNumWord(words[i + 1] || '')) {
      // "one hundred and nineteen"
    } else {
      flush();
      if (w in ORD && NUMBERED_BASES.has(words[i + 1])) w = ORD[w];
      if (w === 'versus' || w === 'verses' || w === 'vs') w = 'verse';
      if (w === 'chapters') w = 'chapter';
      out.push(w);
    }
  }
  flush();
  return out.join(' ').replace(/(\d+) : (\d+)/g, '$1:$2')
    // the listener's usual mishearings of verse calls: "verse ten" → "West End", "verse six" → "the best sex"
    .replace(/\bwest end\b/g, 'verse 10')
    .replace(/\b(from|to|for|go to|start(?: from| with)?|with) (?:the )?(?:defense|best|vest|first) (\d{1,3})\b/g, '$1 the verse $2').replace(/\bthe best sex\b/g, 'the verse 6').replace(/\bverse is (\d+)\b/g, 'verse $1')
    // "Solomon chapter 5" with "Song of" lost or said in the previous breath
    .replace(/(?<!(?:of|songs?) )\bsolomon(?= (?:chapter )?\d)/g, 'song of solomon');
}

/* ---------------- scripture references ---------------- */
const ALIASES = bookAliases();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BOOK_RE = [...ALIASES.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');
// "John 1, 1 John 1": a number right before one of these names is the book's number, not a verse
const NUMBERED = 'samuel|kings|chronicles|corinthians|thessalonians|timothy|peter|john';
const RANGE = String.raw`(?:(?:\s*,?\s*\d+)*\s*,?\s*(?:-|through to|thru to|down to|up to|right to|to|through|thru|and|till|until|unto)\s*(?:the\s+)?(?:verse\s+)?(\d+)(?!\s+(?:${NUMBERED})\b))?`;
const REF_RE = new RegExp(
  String.raw`\b(${BOOK_RE})\s+(?:chapter\s+)?(\d+)(?:(?::|\s+verse\s+|\s+and\s+verse\s+|\s+)(\d+)(?!\s+(?:${NUMBERED})\b)${RANGE})?\b`, 'g');
const CH_RE = new RegExp(String.raw`\bchapter\s+(\d+)(?:(?:\s+(?:and\s+)?(?:verse|is)\s+|\s+)(\d+)${RANGE})?\b`, 'g'); // "chapter 5 is 13" = 5:13
// spoken form only ("61 verse 5" = 61:5); never 1, because "one verse 5" is ordinary speech ("that's the one, verse 5")
const CHV_RE = new RegExp(String.raw`(?<!verse\s)\b([2-9]|\d{2,3})\s+verse\s+(\d{1,3})${RANGE}\b`, 'g'); // not "verse 4 verse 4"
// "we'll come back to the verse 1", "so that we come back to the verse 9": a verse for later, not now
const LATER_RE = /\b(?:(?:will|ll|shall|going to|gonna)\s+(?:come|go|get|return)\s+(?:back\s+)?to|(?:so that|so|then|before|until|when)\s+we\s+(?:can\s+)?(?:come|go)\s+back\s+to)\s+(?:the\s+)?$/;
// "Acts verse 43": the chapter wasn't heard. The verse is of that book, never of another one that is on screen
const OF_BOOK_RE = new RegExp(String.raw`\b(${BOOK_RE})\s+$`);
const VERSE_RE = new RegExp(String.raw`\b(?:verse|v)\s+(\d+)${RANGE}\b`, 'g');
export const NEXT_RE = /\b(next verse|following verse|verse after that|next slide|(?:turn|move|go|push) (?:the verse |it |the slide )?forward)\b/;

// "come to Hebrews", "turn with me to the book of Hebrews" with the chapter not said (or lost by the listener):
// he is sending everyone to a new book, so bare "verse 4" calls after it no longer belong to the old passage.
const CUE_RE = new RegExp(String.raw`\b(?:come|turn|go|open|flip|move|look|let's go|lets go)\s+(?:back\s+|over\s+|quickly\s+|with me\s+)*(?:to|at|in|into)\s+(?:the\s+)?(book\s+of\s+|epistle\s+(?:to\s+the\s+|of\s+)|letter\s+(?:to\s+the\s+|of\s+))?(${BOOK_RE})\b(?!\s+(?:chapter\s+)?\d)`, 'g');
function cueIn(t) {
  let last = null;
  for (const m of t.matchAll(CUE_RE)) {
    const book = ALIASES.get(m[2]);
    // "go to Acts", "look at Job" could be ordinary English: only trust those with "the book of"
    if (AMBIGUOUS.has(BOOKS[book]) && !m[1]) continue;
    last = { book, index: m.index + m[0].length };
  }
  return last;
}
/** Book the preacher just sent the congregation to without a chapter number, or null */
export function bookCue(text) { return cueIn(normalize(text))?.book ?? null; }

// "Leviticus 4, 5, 6 on to 21", "Leviticus 4 to 21": chapters listed while making a point, not a passage to read
function isSurvey(ref, after) {
  if (ref.v1 && !ref.v2 && ref.v1 === ref.ch + 1) {
    const next = after.match(/^\s*(\d+)/);
    if (next && +next[1] === ref.v1 + 1) return true;             // 4 5 6
    if (/^\s*(?:on to|onto|onwards|and so on)\b/.test(after)) return true; // 4 5 on to 21
  }
  if (!ref.v1) return /^\s*(?:\d+\s+)*(?:on to|onto|onwards|through to|to|through|till|until)\s+(?:chapter\s+)?\d+/.test(after);
  return false;
}

function validate(book, ch, v1, v2) {
  if (!ch || ch > chapterCount(book)) return null;
  const max = verseCount(book, ch);
  if (v1 && v1 > max) return null;
  if (v2 && (v2 <= v1 || v2 > max)) v2 = null;
  return { book, ch, v1: v1 || null, v2: v2 || null };
}

// "John 316" → try 3:16 then 31:6; "Hebrews 1010" is 10:10 (no verse is said "oh ten"); "Jude 14" is a verse
function splitGlued(book, digits, v2) {
  if (chapterCount(book) === 1) { const r = validate(book, 1, +digits, v2); if (r) return r; }
  for (let cut = 1; cut < digits.length; cut++) {
    if (digits[cut] === '0') continue;
    const r = validate(book, +digits.slice(0, cut), +digits.slice(cut), v2);
    if (r) return r;
  }
  return null;
}

/**
 * @param text  raw transcript chunk
 * @param ctx   { book, ch, v1 } of what's currently on screen (for "verse 18", "next verse")
 * @returns array of { ref, confidence: 'high'|'medium'|'low', heard }
 */
export function detectReferences(text, ctx = null) {
  let t = normalize(text);
  const found = [];
  for (const m of t.matchAll(REF_RE)) {
    const book = ALIASES.get(m[1]);
    const chRaw = m[2], v1 = m[3] ? +m[3] : null, v2 = m[4] ? +m[4] : null;
    let ref = validate(book, +chRaw, v1, v2);
    if (!ref && !v1 && chRaw.length >= 2) ref = splitGlued(book, chRaw, v2);
    if (!ref && v1) ref = validate(book, +chRaw, null, null); // keep chapter if verse bogus
    if (!ref) continue;
    let confidence = ref.v1 ? 'high' : 'medium';
    if (!ref.v1 && AMBIGUOUS.has(BOOKS[book])) confidence = 'low';
    // a survey of chapters waits in the Detected list for the operator instead of going on screen
    if (isSurvey(ref, t.slice(m.index + m[0].length))) {
      found.push({ ref, confidence: 'low', heard: `${m[0]} (in passing)`, passing: true, at: m.index });
      continue;
    }
    found.push({ ref, confidence, heard: m[0], at: m.index });
  }
  // blank out matched spans so contextual patterns don't re-match them
  t = t.replace(REF_RE, (s) => ' '.repeat(s.length));
  // "John 1 … from the verse 1 through to the verse 9": a chapter named in this same breath is the context for the
  // verse numbers that follow it, not whatever was on screen before
  // (handled by at() below, which looks only at what was named BEFORE each call)
  // "come to Hebrews … from the verse 1": verse calls after the cue belong to Hebrews (chapter still unknown,
  // so they wait), not to the passage before it
  const cue = cueIn(t);
  const cueCtx = cue && !found.some((f) => f.ref.book === cue.book) && ctx?.book !== cue.book ? { book: cue.book, ch: null, v1: null } : null;
  // "So 1 John 1:9 … come to chapter 3, go to verse 5" is 1 John 3:5: the book he named last before a bare
  // chapter/verse call is its book — not a book named later in the same breath, nor what was on screen
  // the one SAID last, by position: the list is in the order they were found, and a bare "verse 4" earlier in the
  // words is found after "Hebrews chapter 10" (it took "from verse 1" back to the previous chapter)
  const said = (i) => found.filter((f) => !f.passing && f.at < i).reduce((a, f) => (!a || f.at > a.at ? f : a), null);
  const at = (i) => {
    const f = said(i), cued = cueCtx && i >= cue.index;
    if (f && (!cued || f.at > cue.index)) return { book: f.ref.book, ch: f.ref.ch, v1: null };
    return cued ? cueCtx : ctx;
  };
  if (ctx || cueCtx || found.some((f) => !f.passing)) {
    // "come to chapter 3. Go to the verse 5": a chapter called on its own is where the verse numbers after it are
    const chapters = [];
    for (const m of t.matchAll(CH_RE)) {
      const c = at(m.index);
      const ref = c && validate(c.book, +m[1], m[2] ? +m[2] : null, m[3] ? +m[3] : null);
      if (ref) found.push({ ref, confidence: ref.v1 ? 'high' : 'medium', heard: m[0], at: m.index });
      if (ref && !ref.v1) chapters.push({ index: m.index, ctx: { book: ref.book, ch: ref.ch, v1: null } });
    }
    t = t.replace(CH_RE, (s) => ' '.repeat(s.length));
    // "61 verse 5" with the book said earlier: chapter 61 of the current book
    for (const m of t.matchAll(CHV_RE)) {
      const c = at(m.index);
      const ref = c && validate(c.book, +m[1], +m[2], m[3] ? +m[3] : null);
      if (ref) found.push({ ref, confidence: 'high', heard: m[0], at: m.index });
    }
    t = t.replace(CHV_RE, (s) => ' '.repeat(s.length));
    for (const m of t.matchAll(VERSE_RE)) {
      if (LATER_RE.test(t.slice(Math.max(0, m.index - 30), m.index))) continue; // "we'll come back to the verse 1" (later)
      const c = chapters.filter((x) => x.index < m.index).pop()?.ctx || at(m.index);
      if (!c) continue;
      const of = t.slice(0, m.index).match(OF_BOOK_RE);
      if (of && ALIASES.get(of[1]) !== c.book) continue;
      let ref = validate(c.book, c.ch, +m[1], m[2] ? +m[2] : null);
      if (!ref && +m[1] >= 20 && +m[1] <= 99) ref = validate(c.book, c.ch, 10 + Math.floor(+m[1] / 10), null);
      if (ref) found.push({ ref, confidence: ref.v1 === +m[1] ? 'high' : 'medium', heard: m[0], at: m.index });
    }
    // "Luke 4:2, verse 28. 14, 28": right after a call he says chapter and verse again without the book, its verse the one
    // just called, so the chapter was the misheard part. It is Luke 14:28 ("John 3:16, 17, 18" repeats no verse: not this)
    t = t.replace(VERSE_RE, (s) => ' '.repeat(s.length));
    for (const m of t.matchAll(/(?<![\d:-] ?)\b(\d{1,3})[ :](\d{1,3})\b(?! ?[:\d-])/g)) {
      const last = found.filter((f) => !f.passing && f.ref.v1 && f.at < m.index).reduce((a, f) => (!a || f.at > a.at ? f : a), null);
      if (!last || last.ref.v1 !== +m[2] || last.ref.ch === +m[1] || t.slice(last.at + last.heard.length, m.index).trim()) continue;
      const ref = validate(last.ref.book, +m[1], +m[2], null);
      if (ref) found.push({ ref, confidence: 'high', heard: m[0], at: m.index });
    }
    if (ctx && !cueCtx && NEXT_RE.test(t) && ctx.v1) {
      const ref = validate(ctx.book, ctx.ch, (ctx.v2 || ctx.v1) + 1, null);
      if (ref) found.push({ ref, confidence: 'high', heard: 'next verse' });
    }
  }
  return found.filter((f) => f.ref.v1 || !found.some((g) => g !== f && g.ref.v1 && g.ref.book === f.ref.book && g.ref.ch === f.ref.ch));
}

/** A reference ending on the newest word: may its number still be growing? Grey "verse 3" can turn out "verse 32", and "20"
 * "22"; but not "verse 7" of 1 John 1, which has 10 verses. Each longer number is tried as the whole call, so a range's end
 * ("5 to 1" → "5 to 10") and run-together numbers ("Acts 32" → "Acts 324") are judged the same way. A bare "verse 4" may
 * always grow: "verse 43" isn't in the chapter on screen, but he may have named another book the listener missed. So may a
 * verse 2 to 7 of any chapter, half of a "thirty-two" or "thirteen" whose chapter was misheard (John 12:32 began as "2:3"). */
export function mayGrow(text, r, ctx = null) {
  const t = normalize(text).trim(), n = t.match(/\d+$/)?.[0];
  if (!n) return false;
  if (n.length === 1 && (/^v(?:erse)?\s+\d$/.test(r.heard) || (r.ref.v1 === +n && n >= 2 && n <= 7))) return true;
  const before = t.slice(0, -n.length), same = (a) => a.book === r.ref.book && a.ch === r.ref.ch && a.v1 === r.ref.v1 && a.v2 === r.ref.v2;
  const longer = [...'0123456789'].map((d) => n + d);
  if (n >= 20 && n % 10 === 0) for (let i = 1; i < 10; i++) longer.push(String(+n + i));
  return longer.some((x) => detectReferences(before + x, ctx).some((f) => f.at === r.at && f.ref.v1 && !same(f.ref)));
}

/* ---------------- Strong's (Hebrew / Greek word studies) ---------------- */

// Famous word-study terms preachers say out loud. Spoken form → Strong's ids.
export const FAMOUS = {
  agape: ['G26'], agapao: ['G25'], phileo: ['G5368'], philia: ['G5373'], storge: [],
  logos: ['G3056'], rhema: ['G4487'], pneuma: ['G4151'], dunamis: ['G1411'], dynamis: ['G1411'],
  charis: ['G5485'], eirene: ['G1515'], pistis: ['G4102'], ekklesia: ['G1577'], ecclesia: ['G1577'],
  koinonia: ['G2842'], metanoia: ['G3341'], metanoeo: ['G3340'], parakletos: ['G3875'], paraclete: ['G3875'],
  kairos: ['G2540'], chronos: ['G5550'], zoe: ['G2222'], psuche: ['G5590'], psyche: ['G5590'],
  sozo: ['G4982'], soteria: ['G4991'], hagios: ['G40'], doxa: ['G1391'], kurios: ['G2962'], kyrios: ['G2962'],
  teleo: ['G5055'], tetelestai: ['G5055'], euangelion: ['G2098'], evangelion: ['G2098'], kerygma: ['G2782'],
  hamartia: ['G266'], dikaiosune: ['G1343'], dikaiosyne: ['G1343'], aletheia: ['G225'], elpis: ['G1680'],
  makarios: ['G3107'], splagchnizomai: ['G4697'], exousia: ['G1849'], apostolos: ['G652'], diakonos: ['G1249'],
  shalom: ['H7965'], chesed: ['H2617'], hesed: ['H2617'], ruach: ['H7307'], ruah: ['H7307'],
  elohim: ['H430'], adonai: ['H136'], yahweh: ['H3068'], jehovah: ['H3068'], shaddai: ['H7706'],
  nephesh: ['H5315'], torah: ['H8451'], emunah: ['H530'], kabod: ['H3519'], chabod: ['H3519'],
  barak: ['H1288'], baruch: ['H1288'], hallal: ['H1984'], halal: ['H1984'], yadah: ['H3034'], towdah: ['H8426'], todah: ['H8426'],
  shamar: ['H8104'], shama: ['H8085'], shema: ['H8085'], qadosh: ['H6918'], kadosh: ['H6918'], selah: ['H5542'],
  teshuvah: [], shuv: ['H7725'], shub: ['H7725'], tsedaqah: ['H6666'], tzedakah: ['H6666'], amen: ['H543', 'G281'],
  kai: ['G2532'], chi: ['G2532'], kye: ['G2532'], kesed: ['H2617'], hosanna: ['G5614'], abba: ['G5'], maranatha: ['G3134'], emmanuel: ['G1694'], immanuel: ['H6005'],
};

const EVERYDAY = new Set(['amen', 'hallelujah', 'halal', 'hallal', 'selah', 'hosanna', 'abba', 'maranatha', 'emmanuel',
  'immanuel', 'shalom', 'jehovah', 'yahweh', 'elohim', 'adonai', 'shaddai', 'barak', 'baruch', 'zoe', 'torah', 'logos',
  'kairos', 'ruach', 'todah', 'shema', 'chi', 'kye', 'kesed']);

// English concept → most-preached Strong's ids (boost when the pastor says "the Greek word for love")
const CONCEPT_BOOST = {
  love: ['G26', 'G25', 'G5368', 'H157', 'H2617'], grace: ['G5485', 'H2580'], faith: ['G4102', 'H530'],
  peace: ['G1515', 'H7965'], word: ['G3056', 'G4487', 'H1697'], spirit: ['G4151', 'H7307'],
  mercy: ['H2617', 'G1656', 'H7356'], power: ['G1411', 'G1849'], church: ['G1577'], fellowship: ['G2842'],
  repent: ['G3340', 'H7725'], repentance: ['G3341'], comforter: ['G3875'], time: ['G2540', 'G5550'],
  life: ['G2222', 'G5590'], soul: ['G5590', 'H5315'], saved: ['G4982'], salvation: ['G4991', 'H3444'],
  holy: ['G40', 'H6918'], glory: ['G1391', 'H3519'], lord: ['G2962', 'H3068', 'H136'], god: ['H430', 'G2316'],
  finished: ['G5055'], gospel: ['G2098'], sin: ['G266', 'H2403'], righteousness: ['G1343', 'H6666'],
  truth: ['G225', 'H571'], hope: ['G1680', 'H8615'], blessed: ['G3107', 'H835', 'H1288'], bless: ['H1288', 'G2127'],
  praise: ['H1984', 'H3034', 'H8416'], compassion: ['G4697', 'H7355'], authority: ['G1849'], joy: ['G5479', 'H8057'],
  worship: ['G4352', 'H7812'], hear: ['H8085', 'G191'], keep: ['H8104'], law: ['H8451', 'G3551'], believe: ['G4100', 'H539'],
  forgive: ['G863', 'H5545'], prayer: ['G4335', 'H8605'], pray: ['G4336', 'H6419'], heart: ['G2588', 'H3820'],
  servant: ['G1401', 'G1249', 'H5650'], kingdom: ['G932'], wisdom: ['G4678', 'H2451'], fear: ['G5401', 'H3374'],
};

const TRIGGER_RE = /\b(greek|hebrew|aramaic|original (?:language|text|word)|strong'?s|lexicon|transliterat\w*)\b/;
const STOP = new Set(('the a an of for in is was it this that word words here used means meaning translated rendered ' +
  'language original greek hebrew aramaic and to be we our you your he she they what which as at on by from with ' +
  'there their its strongs strong\'s number say says said literally actually really very so one two').split(' '));

// Closed-class English words: they can sit before "in the Greek" but are never the word being studied.
const GRAMMAR = new Set(('not no nor never are were be been being am has have had do does did can could will would shall ' +
  'should may might must also only just even still all any some every each both either neither none him her them me us ' +
  'his hers theirs mine ours yours if but or than then when where why how who whom whose not isnt arent wasnt werent dont ' +
  'doesnt didnt cant wont nowhere nothing anything something found appear appears appeared exist exists existed occur ' +
  'occurs occurred written there').split(' '));
const NEGATED = /\b(?:not|no|never|nowhere|(?:isn|aren|wasn|weren|don|doesn|didn)['\s]?t)\b(?:\s+\w+){0,3}\s+in\s+the\s+(?:greek|hebrew|aramaic|original)\b/;

// Phonetic key so "hesed", "chesed" and Strong's "chêçêd" all collide.
export function phon(s) {
  return s.toLowerCase().replace(/ç/g, 's').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z]/g, '').replace(/ch|kh/g, 'h').replace(/ph/g, 'f').replace(/th/g, 't')
    .replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/[cq]/g, 'k').replace(/(.)\1+/g, '$1');
}

function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

let phonIndex = null; // [{id, key}]
let englishIndex = null; // word → [{id, score}]
const stem = (w) => w.replace(/(ing|eth|est|ed|es|s)$/, '') || w;

function buildIndexes() {
  const all = allStrongs();
  phonIndex = [];
  englishIndex = new Map();
  for (const [id, e] of Object.entries(all)) {
    if (e.x) {
      const key = phon(e.x), said = phon(sayable(id, e.x)); // "rûwach" and the way it is said, "ruach"
      phonIndex.push({ id, key });
      if (said !== key) phonIndex.push({ id, key: said });
    }
    const kjvWords = e.k.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/).filter(Boolean);
    const defFirst = (e.d.toLowerCase().match(/[a-z]+/g) || []).slice(0, 4).filter((w) => !['to', 'a', 'an', 'the', 'be', 'i', 'e'].includes(w));
    const add = (w, s) => {
      const k = stem(w);
      if (!englishIndex.has(k)) englishIndex.set(k, []);
      const list = englishIndex.get(k);
      const ex = list.find((x) => x.id === id);
      if (ex) ex.score = Math.max(ex.score, s); else list.push({ id, score: s });
    };
    kjvWords.forEach((w, i) => add(w, i === 0 ? 2 : 1));
    if (defFirst[0]) add(defFirst[0], 3);
    defFirst.slice(1).forEach((w) => add(w, 1.5));
  }
}

function langFilter(id, lang) { return !lang || id[0] === lang; }

/**
 * @param text raw transcript chunk
 * @param ctx  current on-screen ref (used to guess Greek vs Hebrew)
 * @returns array of { id, score, why }
 */
export function detectStrongs(text, ctx = null) {
  if (!phonIndex) buildIndexes();
  const t = normalize(text);
  const words = t.split(' ');
  const results = new Map();
  const push = (id, score, why) => {
    const r = results.get(id);
    if (!r || r.score < score) results.set(id, { id, score, why });
  };

  const trig = t.match(TRIGGER_RE);
  // language = whichever was mentioned most recently ("…the Greek… now in the Hebrew…" → Hebrew)
  let lang = null;
  const lastG = t.lastIndexOf('greek'), lastH = Math.max(t.lastIndexOf('hebrew'), t.lastIndexOf('aramaic'));
  if (lastG >= 0 || lastH >= 0) lang = lastG > lastH ? 'G' : 'H';
  else if (ctx) lang = isOT(ctx.book) ? 'H' : 'G';

  // 1. Explicit "Strong's number 26" / "Strong's G26"
  for (const m of t.matchAll(/\bstrong'?s\s+(?:number\s+|concordance\s+)?([gh])?\s?(\d{1,4})\b/g)) {
    const L = m[1] ? m[1].toUpperCase() : (lang || 'G');
    const id = L + (+m[2]);
    if (allStrongs()[id]) push(id, 10, `Strong's ${id}`);
  }

  // 2. Famous transliterations (work even without the word "Greek"/"Hebrew").
  // Words churches use every day ("amen", "hallelujah", "Jehovah Jireh", "shalom") only count when he's
  // explaining the word: "Greek"/"Hebrew" said, or "the word amen", "amen means…".
  words.forEach((raw, i) => {
    const w = raw.replace(/'s$/, '');
    const ids = FAMOUS[w];
    if (!ids) return;
    if (EVERYDAY.has(w) && !trig && words[i - 1] !== 'word' && !/^(means?|meaning)$/.test(words[i + 1] || '')) return;
    ids.filter((id) => langFilter(id, trig ? lang : null)).forEach((id) => push(id, 9, `heard "${w}"`));
  });

  if (!trig) return [...results.values()];

  // Words close to a "Greek"/"Hebrew"/"original" mention (4 before, 8 after)
  const near = new Set();
  words.forEach((w, i) => {
    if (!/^(greek|hebrew|aramaic|original|strong's|strongs)$/.test(w)) return;
    if (lang && /^(greek|hebrew|aramaic)$/.test(w) && (w === 'greek') !== (lang === 'G')) return; // only near the active language
    for (let j = Math.max(0, i - 4); j <= Math.min(words.length - 1, i + 8); j++) near.add(words[j]);
  });

  // 3. Fuzzy transliteration match, only near the trigger (so "shall" elsewhere can't match shâʼal)
  for (const w of near) {
    if (w.length < 5 || STOP.has(w) || /\d/.test(w)) continue;
    const k = phon(w);
    if (k.length < 5) continue;
    const maxD = k.length >= 7 ? 1 : 0;
    for (const e of phonIndex) {
      if (!langFilter(e.id, lang)) continue;
      const d = e.key === k ? 0 : (maxD ? lev(k, e.key, maxD) : 9);
      if (d <= maxD) push(e.id, d === 0 ? 8 : 6, `sounds like "${w}"`);
    }
  }

  // 4. English concept: "the Greek word for love", "love in the Greek", "translated mercy"
  const concepts = new Set();
  const pats = [
    /\b(?:greek|hebrew|aramaic|original)\s+(?:word|term)\s+(?:used\s+)?(?:here\s+)?(?:for|translated|rendered|behind)\s+(?:as\s+|the\s+word\s+)?([a-z]+)/g,
    /\bword\s+(?:for\s+)?([a-z]+)\s+(?:here\s+)?(?:in\s+the\s+)?(?:greek|hebrew|aramaic|original)/g,
    /\b([a-z]+)\s+in\s+the\s+(?:greek|hebrew|aramaic|original)/g,
    /\b(?:translated|rendered)\s+(?:as\s+)?([a-z]+)/g,
  ];
  for (const re of pats) for (const m of t.matchAll(re)) {
    if (STOP.has(m[1]) || GRAMMAR.has(m[1])) continue; // "only in the Greek", "are in the Hebrew": no word is named
    // "…is not (found) in the original", "isn't in the Hebrew", "never appears in the Greek": he is saying words are
    // absent from the original (the translators added them), which names no word to study
    if (NEGATED.test(t.slice(Math.max(0, m.index - 24), m.index + m[0].length))) continue;
    concepts.add(m[1]);
  }
  for (const c of concepts) {
    (CONCEPT_BOOST[c] || CONCEPT_BOOST[stem(c)] || []).filter((id) => langFilter(id, lang))
      .forEach((id, i) => push(id, 7.5 - i * 0.3, `word for "${c}"`));
    const list = (englishIndex.get(stem(c)) || []).filter((x) => langFilter(x.id, lang));
    list.sort((a, b) => b.score - a.score).slice(0, 4)
      .forEach((x) => push(x.id, 3 + x.score, `KJV renders it "${c}"`));
  }

  // 5. Loose phrasing ("the Greek word he used there for love"): any known concept word nearby
  for (const w of near) {
    if (w === 'word' || concepts.has(w)) continue;
    const ids = CONCEPT_BOOST[w] || CONCEPT_BOOST[stem(w)];
    if (ids) ids.filter((id) => langFilter(id, lang)).forEach((id, i) => push(id, 5 - i * 0.2, `near "${w}"`));
  }

  return [...results.values()].sort((a, b) => b.score - a.score).slice(0, 6);
}
