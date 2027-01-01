import { BOOKS, loadData, versePayload, addedRanges, strongsPayload, refLabel, verseCount, chapterCount, strongsEntry, verseText, loadTags, verseWords, wordVersePayload, meaningsOf, findWord, loadXrefs, xrefsOf, verseId, refOfId, isOT } from './bible.js';
import { detectReferences, mayGrow, detectStrongs, FAMOUS, NEXT_RE, normalize, bookCue } from './detect.js';
import { sayable } from './originals.js';
import { decide, MEANS, ENGINES, onScreenWords, anticipate, askWord, WORD_CUE, setPreachingNotes } from './ai.js';
import * as store from './store.js';
import * as scripture from './scripture.js';
import { initNews, newsSeen } from './whatsnew.js';
import { initStudio, LAYOUTS } from './studio.js';
import { bibleBrowser, assistRef, offering, settle } from './biblepane.js';
import { ask } from './confirm.js';
import { flip } from './motion.js';
import { acct, signOut, switchChurch, projectorLink, newProjectorLink, serverStatus, signedIn, lease, startLease, stopLease, currentRoom, setRoom, addRoom, removeRoom } from './account.js';
import { obChurch, obLook, obVerse, obReady, obDone, ACCENTS } from './onboard.js';
import { notify, dismiss, showProblem } from './notify.js';
import { startMeaningSearch, searchTyped, meaningSearchReady, meaningOfVerses } from './meaning.js';
import { initTelemetry, tagTelemetry, heardMark, newCheck, step as traceStep, endCheck, verseShown } from './telemetry.js';
import { buildSearchIndex, spokenTokens, searchVerses, buildMeaningIndex, meaningIndexReady, searchMeaningText } from './search.js';
import { VERSIONS, loadYouVersion, inVersion, preload, prefetchNext, spokenVersion, versionKeyFor, verseInEvery } from './versions.js';
import { buildOpenings, verseByOpening, OPENING_LIST, OPENING_SURE } from './opening.js';
import { passage, swapWords } from './reading.js';
import { swapAcross } from './again.js';
import { hearReferences, editsFor, rewrite, readFrom } from './refs.js';
import { DeepgramListener, AssemblyAIListener, PneumaListener, loadOwnListener, ownListenerWorks, BrowserListener, browserListenerWorks, LISTENERS, endsOpenNumber } from './listener.js';
import { searchAll, searchSongs, searchSlides, warmUp } from './lookup.js';
import { findSongs, nameSong, songHeard, matches, songsOnline, setSongsOnline } from './lyrics.js';
import { icon, paintIcons } from './icons.js';
import { enhanceSelects } from './dropdown.js';
import { focusVoice } from './voice.js';
import { initScreens } from './screens.js';
import { record, initSessions, sessionsReady, currentRecord, findSessions, showSession } from './sessions.js';
import { initSummary, openSummary } from './summary.js';
import { initPages, renderChurch, go, paymentReturn } from './pages.js';
import { initQuick } from './quick.js';
import { penLogo } from './logo.js';
import { startTour, maybeTour, tourSeen } from './tour.js';
import { initMedia, droppedFiles } from './media.js';
import { initImporter } from './importer.js';
import { openSec } from './layout.js'; // resizable / collapsible panels
initTelemetry(); // errors and timings to Sentry (js/telemetry.js), as soon as the code has loaded

const $ = (id) => document.getElementById(id);
paintIcons();
penLogo(document.querySelector('.rail-logo .logo'));
const channel = new BroadcastChannel('pneuma-display');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  live: null,        // payload currently on the projector
  blank: false,
  ctx: null,         // the passage being preached: last verse the pastor named or read (for "verse 18", "next verse")
  recent: new Map(), // dedupe key → time
  items: [],         // detected queue
  shown: new Map(),  // verses put on screen this sermon → times (helps find the main text)
  recentBooks: [],   // books shown in the last 20 minutes (to tell "John 1" from "1 John 1")
  cue: null,         // { book, at }: "come to Hebrews" with the chapter not heard yet
  out: null,         // words of the verse he is reading that he ruled out ("not in the original"): { book, ch, verses: { n: [[start, end]] }, words }
};
let mediaCtl = null; // the Media tab (js/media.js), once the console is set up
const CUE_MS = 90000;
const activeCue = () => (state.cue && Date.now() - state.cue.at < CUE_MS ? state.cue : null);
// what bare "verse 4" / "chapter 10" calls refer to: the book he just sent everyone to, else the passage being preached
const callCtx = () => { const c = activeCue(); return c ? { book: c.book, ch: c.ch || null, v1: null } : state.ctx; };

/* ---------------- session persistence (survive an accidental refresh mid-sermon) ---------------- */
const SESSION_KEY = 'pneuma-session2';
let sessionLoaded = false; // broadcast()/renderQueue() can fire during boot (the preview iframe's early "hello")
function saveSession() {                  // before loadSession() runs — never let that early, still-empty state overwrite it
  if (!sessionLoaded) return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      live: state.live, blank: state.blank, ctx: state.ctx, items: state.items, word: state.word || null, out: state.out,
      shown: [...state.shown], recentBooks: state.recentBooks, recent: [...state.recent],
      finals: ai.finals, auto: $('auto').checked,
      transcript: transcript.innerHTML,
    }));
  } catch {} // storage full or blocked: the sermon keeps going either way
}
function loadSession() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(SESSION_KEY) || ''); } catch { saved = null; }
  sessionLoaded = true; // from here on, broadcast()/renderQueue() may save again (harmless — same data or a real update)
  if (!saved) return;
  state.ctx = saved.ctx || null;
  state.items = saved.items || [];
  state.shown = new Map(saved.shown || []);
  state.recentBooks = saved.recentBooks || [];
  state.recent = new Map(saved.recent || []);
  ai.finals = saved.finals || [];
  if (typeof saved.auto === 'boolean') $('auto').checked = saved.auto;
  if (saved.transcript) {
    transcript.innerHTML = saved.transcript;
    tidyMarks();
    // saved before the words settled (or by an older version): plain text again, and no half-finished grey line
    transcript.querySelectorAll('.tw').forEach((w) => w.replaceWith(w.textContent));
    transcript.querySelectorAll(':scope > .interim').forEach((p) => p.remove());
    transcript.normalize();
  }
  transcript.querySelectorAll('.interim').forEach((el) => el.remove()); // grey is transient: never restore it stale
  if (saved.live) {
    if (saved.live.type === 'wordverse' && saved.word) state.word = saved.word; // show() leaves state.word alone for this type
    state.out = saved.out || null;
    record.paused = true; // putting back what was already on screen isn't something new to record
    show(saved.live, false); // re-renders through the chosen version; anchor=false leaves ctx (already restored) alone
    record.paused = false;
    state.blank = !!saved.blank;
    broadcast();
  }
  renderQueue();
}
// wipe the session (transcript, detected list, history, projector screen) for a fresh start
const EMPTY_TRANSCRIPT = $('transcript').innerHTML, EMPTY_QUEUE = $('queue').innerHTML;
function wipeLive() {
  Object.assign(state, { live: null, blank: false, ctx: null, cue: null, items: [], recentBooks: [] });
  state.recent = new Map(); state.shown = new Map(); state.word = null; state.out = null; refs.waiting = []; refs.wrong.clear();
  showSeq++; shownPayload = null; // the version-rewritten copy of the slide is what the TVs were still being sent
  lastWordBase = null;
  ai.finals = [];
  transcript.innerHTML = EMPTY_TRANSCRIPT; setFollow(true);
  renderQueue();
  const q = $('queue'); if (q) q.innerHTML = EMPTY_QUEUE;
  if (version.temp) setVersion(version.base, { reshow: false });
  try { localStorage.removeItem(SESSION_KEY); } catch {}
  showError('');
  broadcast();
  renderQueue();
}
$('clearBtn').onclick = async () => {
  const title = record.end();
  if (title) notify('ok', 'Saved to Sessions', title, { actions: [{ label: 'Open', run: () => { location.hash = 'sessions'; } }] });
  wipeLive();
};
// trash icon in the transcript header: same wipe, but without saving to Sessions
$('clearLiveBtn').onclick = async () => {
  if (transcript.querySelector('.empty') && !state.live && !state.items.length) return;
  if (!(await ask($('clearLiveBtn'), { title: 'Clear without saving?', body: 'The transcript, detected list and screen are emptied. Nothing goes to Sessions.', ok: 'Clear' }))) return;
  wipeLive();
};
// trash icon in the "On screen now" header: projector back to empty, transcript untouched
$('clearScreenBtn').onclick = () => {
  if (!state.live && !state.blank) return;
  ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS;
  state.live = null; state.blank = false; state.word = null;
  record.event('screen', { did: 'cleared', by: 'operator' });
  showSeq++; shownPayload = null; lastWordBase = null;
  broadcast();
  renderQueue();
};
window.addEventListener('beforeunload', saveSession);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); });
setInterval(saveSession, 3000); // belt and suspenders: a crash/power loss skips beforeunload

/* ---------------- projector ---------------- */
// a verse slide, or a verse with a Greek/Hebrew word highlighted in it
const isVerseLike = (p) => p?.type === 'verse' || p?.type === 'wordverse';
// anchor=false: an AI guess from a paraphrase. It goes on screen but doesn't change the passage being preached,
// so a look-alike verse elsewhere (Revelation 3:20) can't pull "verse 3" / "chapter 5" away from the announced book.
/** why: who or what changed the screen, kept in the session record ({ by: 'operator' }, { by: 'AI', engine, confidence }…) */
function show(payload, anchor = true, why = { by: 'operator' }) {
  payload = withOut(payload);
  // a verse in the book he just sent everyone to is the new passage, however it was found
  if (isVerseLike(payload) && activeCue()?.book === payload.ref?.book) anchor = true;
  if (isVerseLike(payload) && anchor) state.cue = null;
  state.live = payload;
  state.blank = false;
  record.shown(payload, why);
  if (isVerseLike(payload) && (anchor || !state.ctx)) state.ctx = state.word && payload.type === 'wordverse' ? state.word.base : payload.ref;
  if (payload?.type !== 'wordverse') state.word = null;
  // a scripture or word study replaces the service slide or song: clear those highlights in the console
  if (['verse', 'wordverse', 'strongs'].includes(payload?.type) && typeof markService === 'function') markService(null);
  if (payload?.type === 'verse') {
    state.shown.set(payload.label, (state.shown.get(payload.label) || 0) + 1);
    state.recentBooks.push({ book: payload.ref.book, at: Date.now() });
    state.recentBooks = state.recentBooks.filter((x) => Date.now() - x.at < 20 * 60000).slice(-40);
  }
  const seq = ++showSeq;
  shownPayload = null;
  if (payload?.type === 'verse' && version.key !== 'KJV') {
    // wait for the other version's words (local: instant; YouVersion: ~0.3s), but never longer than 2.5s
    const fallback = setTimeout(() => { if (seq === showSeq) broadcast(); }, 2500);
    inVersion(payload, version.key).then((p) => {
      clearTimeout(fallback);
      if (seq !== showSeq) return;
      shownPayload = p;
      broadcast();
      const left = verseCount(payload.ref.book, payload.ref.ch) - (payload.ref.v2 || payload.ref.v1);
      prefetchNext(payload.ref, version.key, Math.min(4, left));
    }).catch((err) => {
      clearTimeout(fallback);
      if (seq !== showSeq) return;
      notify('warn', `${VERSIONS.get(version.key)?.abbr || 'That version'} isn’t available right now`, 'Showing the verse in KJV instead.', { key: 'version', detail: err.message });
      broadcast();
    });
    renderQueue();
    return;
  }
  broadcast();
  renderQueue();
}
// What the projector shows: the live slide, re-worded in the chosen version (state.live itself stays KJV, which
// detection, follow-along and the AI work from).
const version = { key: 'KJV', base: 'KJV', temp: false, askedAt: 0, home: null };
const TEMP_VERSION_MS = 10 * 60000; // an asked-for version lasts this long at most, even in the same chapter
let showSeq = 0, shownPayload = null;
function broadcast() {
  const payload = { ...(state.blank ? { blank: true } : (shownPayload || state.live || { blank: true })), ...look() };
  channel.postMessage({ kind: 'show', payload });
  // also through the server, so a projector screen on another device (TV, laptop, iPad output) gets it too
  // (pictures kept inside this browser are left out there: they're too big to send each time)
  const body = JSON.stringify({ payload }, (k, v) => (typeof v === 'string' && v.startsWith('data:') ? '' : v));
  // with accounts, each church has its own channel: only its TVs get its slides
  const ch = globalThis.PNEUMA_CHANNEL;
  fetch(ch ? `/api/display?ch=${ch}` : '/api/display', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
  updateWordViewBtn();
  mediaCtl?.mark();
  $('blankBtn').classList.toggle('active', state.blank);
  saveSession(); // don't wait for the autosave interval/beforeunload: an automated/CDP-driven reload can skip those
}
channel.onmessage = (e) => {
  if (e.data?.kind === 'hello') broadcast();
  // a projector window that hasn't been clicked yet: its browser won't play a video's sound
  if (e.data?.kind === 'media-muted') notify('warn', 'The video is playing without sound', 'The projector window’s browser holds back sound until that window has been clicked. Click once anywhere on the projector window and the sound comes on.', { key: 'media-muted' });
};

// What the operator did by hand in the last few minutes. The AIs read it: a verse the operator put up in place of
// the system's pick means the system was wrong there, and blanking or a song means the sermon isn't on screen now.
const operator = [];
function noteOperator(what) {
  operator.push({ at: Date.now(), what });
  while (operator.length > 10) operator.shift();
}
const operatorNotes = () => operator.filter((x) => Date.now() - x.at < 5 * 60000)
  .map((x) => `${Math.round((Date.now() - x.at) / 1000)}s ago ${x.what}`).join('; ');
const liveName = () => (state.blank ? 'blank screen' : state.live?.label || state.live?.slide?.label || state.live?.title || state.live?.type || 'nothing');

function step(dir) {
  noteOperator(`pressed ${dir > 0 ? 'next' : 'previous'} (was ${liveName()})`);
  ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS;
  if (state.live?.type === 'song' && !state.blank) return stepSong(dir);
  const r = isVerseLike(state.live) ? (state.word?.base || state.live.ref) : state.ctx;
  if (!r) return;
  let { book, ch } = r;
  let v = (dir > 0 ? (r.v2 || r.v1) : r.v1) + dir;
  if (v < 1) { if (ch > 1) { ch--; v = verseCount(book, ch); } else return; }
  if (v > verseCount(book, ch)) { if (ch < chapterCount(book)) { ch++; v = 1; } else return; }
  show(versePayload({ book, ch, v1: v, v2: null }), true, { by: 'operator', did: dir > 0 ? 'next verse' : 'previous verse' });
}

/* ---------------- detection pipeline ---------------- */
// a single verse (or smaller range) that's already part of the passage on screen
function insideLive(ref) {
  const l = isVerseLike(state.live) && !state.blank ? (state.word?.base || state.live.ref) : null;
  if (!l || l.book !== ref.book || l.ch !== ref.ch) return false;
  if (!ref.v1) return true; // "Isaiah 64" again while we're already in Isaiah 64
  if (state.live.whole) return false; // the chapter's opening verses were shown automatically: "verse 4" should focus on 4
  const base = state.live.type === 'wordverse' && state.word ? state.word.base : l;
  // "John 3 verse 3" again while John 3:3 is up (maybe with a word highlighted): leave it
  if (ref.v1 >= base.v1 && (ref.v2 || ref.v1) <= (base.v2 || base.v1)) return true;
  if (!l.v2) return false;
  return ref.v1 >= l.v1 && (ref.v2 || ref.v1) <= l.v2;
}
/* ---------------- word studies inside the verse ---------------- */
// One button flips the word on screen between the full card and the verse view.
let lastWordBase = null; // the verse a card was shown over, so we can go back into it
let lastWordView = null; // { id, swap, focus } of the verse view we left, to restore it
function updateWordViewBtn() {
  const b = $('wordViewBtn');
  if (!b) return;
  const t = state.live?.type;
  const canVerse = t === 'strongs' && lastWordBase && verseHas(lastWordBase, state.live.id);
  b.hidden = !(t === 'wordverse' || canVerse);
  b.textContent = t === 'wordverse' ? 'Show word as full card' : 'Show word in the verse';
}
function toggleWordView() {
  if (state.live?.type === 'wordverse' && state.word) {
    lastWordBase = state.word.base;
    lastWordView = { id: state.word.id, swap: state.word.swap, focus: state.word.focus };
    wordMode.inVerse = false; // keep using cards until switched back
    show(strongsPayload(state.word.id), true, { by: 'operator', did: 'word as a full card' });
  } else if (state.live?.type === 'strongs' && lastWordBase && verseHas(lastWordBase, state.live.id)) {
    wordMode.inVerse = true;
    const keep = lastWordView?.id === state.live.id ? lastWordView : {};
    showWord(lastWordBase, state.live.id, { swap: keep.swap || '', focus: keep.focus, why: { by: 'operator', did: 'word in the verse' } });
  }
}
const wordMode = { inVerse: true }; // operator toggle: show word studies in the verse (default) or as the full card
function verseHas(ref, id) {
  for (let v = ref.v1; v <= (ref.v2 || ref.v1); v++) if (findWord(ref.book, ref.ch, v, id).length) return true;
  return false;
}
// Several "and"s in the verse: highlight the one whose neighbours he just said ("Jesus answered AND said"), else all.
function pickFocus(ref, id, said) {
  const spoken = new Set((said.toLowerCase().match(/[a-z']+/g) || []).map((w) => w.replace(/'/g, '')));
  let best = null, bestScore = 0, tie = false, total = 0;
  for (let v = ref.v1; v <= (ref.v2 || ref.v1); v++) {
    const words = verseWords(ref.book, ref.ch, v);
    findWord(ref.book, ref.ch, v, id).forEach((g, gi) => {
      total++;
      let sc = 0;
      for (const k of [g[0] - 2, g[0] - 1, g[g.length - 1] + 1, g[g.length - 1] + 2]) {
        if (words[k] && spoken.has(words[k].w.toLowerCase().replace(/['’]/g, ''))) sc += k === g[0] - 1 || k === g[g.length - 1] + 1 ? 2 : 1;
      }
      if (sc > bestScore) { best = [v, gi]; bestScore = sc; tie = false; } else if (sc === bestScore && sc > 0) tie = true;
    });
  }
  return total > 1 && bestScore >= 2 && !tie ? best : null;
}
function showWord(base, id, { swap = '', said = '', focus, why } = {}) {
  const f = focus !== undefined ? focus : pickFocus(base, id, said);
  const p = wordVersePayload(base, id, { focus: f, swap });
  if (!p) return show(strongsPayload(id), true, why);
  state.word = { base, id, focus: f, swap };
  show(p, true, why);
}
// Word studies by meaning (js/ai.js askWord). The moment he says "Greek", "Hebrew", "the original"… with a verse on
// screen, an AI starts reading him: which word of the verse is he explaining, and what does he say it means
// ("workmanship… a Greek word poema, it means we are his masterpiece"). It keeps reading for ~45 words after the cue,
// and for the first 2 minutes of a word study, one question at a time. Each question is about the words he said since
// the last one: a rendering is something he says at one moment, and once it is on screen only a new translation of
// the word replaces it (never his explanation of the idea that follows: "the face is his tangible presence"). Every
// reading is kept in the session record, with his words, whether it changed the screen or not.
const SWAP_SURE = 0.6, SWAP_WINDOW_MS = 120000, SWAP_EVERY_WORDS = 3, CUE_WORDS = 45;
const FRESH_MIN = 12, FRESH_MAX = 40, FRESH_CONTEXT = 40;
const swapCheck = { key: '', since: 0, cueAt: -1e9, words: -1, busy: false, again: false };
const wordsOf = (t) => String(t || '').toLowerCase().match(/[a-z0-9']+/g) || [];
/** his quoted words really are in what he just said, and the rendering is in them (the answer is grounded in speech) */
function inHisWords(evidence, english, fresh) {
  const heard = new Set(wordsOf(fresh)), ev = wordsOf(evidence);
  if (!ev.length) return false;
  const found = ev.filter((w) => heard.has(w)).length / ev.length;
  const evSet = new Set(ev);
  return found >= 0.8 && wordsOf(english).every((w) => evSet.has(w));
}
// A translation ties two things together: the word (its English in the verse, or the original he names: "that word
// presence, paniym…") and what he says it means. Both must be in what he said. A word alone ("…as if it were of air",
// a mishearing of the verse he is reading) names nothing, so it renders nothing.
const plain = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
function namesTheWord(evidence, id, base, english) {
  const said = wordsOf(evidence).filter((w) => !wordsOf(english).includes(w)).map(plain);
  const english_ = new Set();
  for (let v = base.v1; v <= (base.v2 || base.v1); v++) for (const x of verseWords(base.book, base.ch, v)) if (x.id === id) english_.add(plain(x.w));
  const orig = plain(strongsEntry(id)?.x);
  const near = (a, b) => a.length >= 3 && b.length >= 3 && (a === b || (Math.abs(a.length - b.length) <= 1 && [...a].filter((c, i) => c === b[i]).length >= Math.max(a.length, b.length) - 1));
  return said.some((w) => english_.has(w) || near(w, orig));
}
function wordSwapCheck(text = '') {
  const base = liveVerse();
  if (!base || !aiOn() || !$('auto').checked) return;
  const total = ai.words + countWords(text);
  const recent = `${ai.finals.slice(-1).join(' ')} ${text}`;
  if (WORD_CUE.test(recent) && !TRANSLATION_CUE.test(recent)) swapCheck.cueAt = total;
  const study = state.live?.type === 'wordverse' && state.word ? `${state.word.id}@${refLabel(base)}` : '';
  if (study && study !== swapCheck.key) Object.assign(swapCheck, { key: study, since: Date.now() });
  const cued = total - swapCheck.cueAt <= CUE_WORDS;
  const studyOpen = study && Date.now() - swapCheck.since <= SWAP_WINDOW_MS;
  if (!cued && !studyOpen) return;
  if (total - swapCheck.words < SWAP_EVERY_WORDS) return;
  if (swapCheck.busy) { swapCheck.again = true; return; }
  const newWords = swapCheck.words < 0 ? FRESH_MAX : total - swapCheck.words;
  swapCheck.words = total;
  swapCheck.busy = true;
  const verse = [];
  for (let v = base.v1; v <= Math.min(base.v2 || base.v1, base.v1 + 2); v++) verse.push(verseText(base.book, base.ch, v));
  const all = `${ai.finals.slice(-12).join(' ')} ${text}`.split(/\s+/).filter(Boolean);
  const n = Math.min(FRESH_MAX, Math.max(FRESH_MIN, newWords));
  const fresh = all.slice(-n).join(' '), context = all.slice(-n - FRESH_CONTEXT, -n).join(' ');
  const highlighted = study ? `${state.live.verses.flatMap((v) => v.parts.filter((x) => x.hl).map((x) => x.t)).join(' ')}=${state.word.id}${state.word.swap ? `, shown as "${state.word.swap}"` : ''}` : '';
  const asked = refLabel(base);
  askWord({ verse: `${asked}: ${verse.join(' ')}`, words: liveWordList(), added: liveAdded(base), out: state.out?.words?.join(' | ') || '', highlighted, context, fresh })
    .then((r) => {
      const now = liveVerse();
      const note = (did) => record.event('word', { verse: asked, id: r.id, reading: r.kind, english: r.english, evidence: r.evidence, confidence: +r.confidence.toFixed(2), ms: r.ms, did });
      if (!now || refLabel(now) !== asked) return note('verse changed meanwhile');
      if (r.kind === 'idea' || r.kind === 'none') return note('nothing');
      if (r.confidence < SWAP_SURE) return note(`not sure enough (needs ${SWAP_SURE * 100}%)`);
      if (r.kind === 'not_in_original') {
        if (!inHisWords(r.evidence, '', fresh)) return note('ignored: not in what he just said');
        const gone = ruleOut(r.english, { by: 'word study', heard: 'he said these words are not in the original', confidence: r.confidence, evidence: r.evidence });
        return note(gone === true ? 'already ruled out' : gone ? `ruled out “${gone}”` : 'no added words of the verse there');
      }
      if (!strongsEntry(r.id) || !verseHas(now, r.id)) return note('not a word of this verse');
      if (!inHisWords(r.evidence, r.kind === 'translation' ? r.english : '', fresh)) return note('ignored: not in what he just said');
      if (r.kind === 'translation' && !namesTheWord(r.evidence, r.id, now, r.english)) return note('ignored: he did not say which word it translates');
      const why = { by: 'word study', heard: r.kind === 'translation' ? 'he translated the word' : 'he spoke of the original word', confidence: r.confidence, evidence: r.evidence };
      const did = [];
      // the word he's explaining isn't up yet: put the word study up (the rules or the main AI may have got there first)
      // straight up, not through the Detected list: that list skips anything heard in the last 30 s, and the main AI's
      // pick of this same word is often heard during the hold after he named the verse, so it was only listed. A word
      // study of the verse on screen keeps that verse up, so the hold has nothing to protect here.
      if (state.live?.type !== 'wordverse' || state.word?.id !== r.id) {
        const it = { kind: 'strongs', id: r.id, confidence: 'high', by: 'word study', heard: why.heard, aiConfidence: r.confidence, evidence: r.evidence,
          why: `AI: the word he's explaining${r.english ? ` (“${r.english}”)` : ''}` };
        it.key = itemKey(it);
        state.recent.set(it.key, { at: Date.now(), confidence: 'high' });
        project(it, { auto: true });
        did.push('word study up');
      }
      if (r.kind === 'translation' && r.english && state.word?.id === r.id) {
        const orig = state.live.verses.flatMap((v) => v.parts.filter((x) => x.hl).map((x) => x.t)).join(' ').toLowerCase();
        if (r.english.toLowerCase() !== orig && setSwap(r.english, why)) did.push(`shown as “${r.english}”`);
      }
      note(did.join(', ') || 'already on screen');
    })
    .catch((err) => record.event('word', { verse: asked, did: `error: ${String(err.message || err).slice(0, 80)}` }))
    .finally(() => { swapCheck.busy = false; if (swapCheck.again) { swapCheck.again = false; wordSwapCheck(); } });
}
/** something says he may be explaining a word of the verse on screen: read him now, from the last ~40 words */
function wakeWordReader(text = '') {
  swapCheck.cueAt = ai.words + countWords(text);
  swapCheck.words = -1;
  wordSwapCheck(text);
}
function setSwap(word, why) {
  if (state.live?.type !== 'wordverse' || !state.word || !word || word === state.word.swap) return false;
  showWord(state.word.base, state.word.id, { swap: word, focus: state.word.focus, why });
  return true;
}

// Words the KJV translators added (its italics: no Hebrew or Greek word stands behind them) that he rules out:
// "as if it were of… is not in the original, read it without". They leave the verse as he reads it, in every view of
// it (the verse, a word study in it), until the screen moves to another verse. Only words with nothing behind them in
// the original can go, and only where they touch the translators' italics: what is in the Hebrew or Greek stays.
/** the run of the live verse's words he names, made only of words with no original behind them, holding an added one */
function ruledOutRun(words) {
  const base = liveVerse(), said = new Set(wordsOf(words));
  if (!base || !said.size) return null;
  let best = null;
  for (let v = base.v1; v <= (base.v2 || base.v1); v++) {
    const ws = verseWords(base.book, base.ch, v);
    for (let i = 0; i < ws.length; i++) {
      let j = i;
      while (j < ws.length && !ws[j].id && said.has(ws[j].w.toLowerCase().replace(/['’]/g, ''))) j++;
      const run = ws.slice(i, j);
      if (run.some((x) => x.added) && (!best || run.length > best.run.length)) best = { v, run };
    }
  }
  if (!best) return null;
  const text = verseText(base.book, base.ch, best.v), a = best.run[0].start;
  let b = best.run[best.run.length - 1].end;
  while (/\s/.test(text[b] || '')) b++; // the space after it closes up with it
  return { book: base.book, ch: base.ch, v: best.v, range: [a, b], words: text.slice(a, b).trim() };
}
function ruleOut(words, why) {
  if (!isVerseLike(state.live) || !/^KJV/.test(state.live.translation || '')) return null; // only the KJV prints them
  const r = ruledOutRun(words);
  if (!r) return null;
  const o = state.out?.book === r.book && state.out?.ch === r.ch ? state.out : { book: r.book, ch: r.ch, verses: {}, words: [] };
  const have = o.verses[r.v] || [];
  if (have.some(([a, b]) => r.range[0] >= a && r.range[1] <= b)) return true; // already out
  state.out = { ...o, verses: { ...o.verses, [r.v]: [...have, r.range] }, words: [...o.words, r.words] };
  if (state.live?.type === 'wordverse' && state.word) showWord(state.word.base, state.word.id, { swap: state.word.swap, focus: state.word.focus, why });
  else show(versePayload(state.live.ref), false, why);
  return r.words;
}
/** a verse payload as he is reading it: without the words he ruled out (KJV text only: other versions have no italics) */
function withOut(p) {
  if (!isVerseLike(p)) return p;
  const o = state.out, here = (v) => o && p.ref?.book === o.book && p.ref?.ch === o.ch && o.verses[v.n];
  if (!p.verses.some(here)) {
    state.out = null; // the screen moved to another verse: the next one is read as printed
    return p;
  }
  const kjv = (v) => (v.t ?? v.parts.map((x) => x.t).join('')) === verseText(o.book, o.ch, v.n);
  return { ...p, verses: p.verses.map((v) => (here(v) && kjv(v) ? { ...v, out: o.verses[v.n] } : v)) };
}

// "John 1 from verse 1 to 9" while preaching 1 John: the "1"/"first" is easily lost by the listener (and the AI),
// so a bare John 1–5 means 1 John when the sermon has been in 1 John (passage on screen or recent verses).
const JOHN = 42, FIRST_JOHN = 61;
function inFirstJohn() {
  let one = 0, gospel = 0;
  for (const x of state.recentBooks) { if (x.book === FIRST_JOHN) one++; else if (x.book === JOHN) gospel++; }
  if (state.ctx?.book === FIRST_JOHN) one += 2;
  return one >= 1 && one > gospel; // one 1 John verse in the last 20 minutes and none from the Gospel is enough
}
function fixJohn(ref, heard = '') {
  if (!ref || ref.book !== JOHN || ref.ch > 5 || /\b(gospel|1|2|3|first|second|third)\s+john|john'?s gospel/i.test(heard)) return ref;
  if (!inFirstJohn()) return ref;
  const max = verseCount(FIRST_JOHN, ref.ch);
  if (!max || (ref.v1 && ref.v1 > max)) return ref;
  return { ...ref, book: FIRST_JOHN, v2: ref.v2 && ref.v2 <= max ? ref.v2 : null };
}

// "Isaiah sixty-one" heard as "Isaiah fifty-one": tens that sound alike (fifty/sixty, forty/fifty) and teens vs tens
// (fifteen/fifty) are the listener's commonest number slip. While a chapter of this book is being preached, a call
// to its sound-alike chapter with no "turn to / go to" is taken as the chapter he is in. Said again within 90s, it
// is believed: he really is going there.
const soundAlike = (a, b) => {
  if (a === b) return false;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  if (lo >= 13 && lo <= 19 && hi === (lo - 10) * 10) return true; // fifteen ↔ fifty
  return lo >= 20 && lo % 10 === hi % 10 && Math.floor(hi / 10) - Math.floor(lo / 10) === 1; // fifty-one ↔ sixty-one
};
let misheard = null;
function fixSoundAlike(ref, fresh = '', heard = '') {
  const here = liveVerse() || callCtx();
  // only a call that says the chapter number counts as hearing it ("Isaiah 51 verse 5"); a bare "verse 4" just
  // borrows the chapter from the words before it, which may be the slip itself
  const saidCh = ref && new RegExp(`\\b${ref.ch}\\b`).test(heard);
  if (saidCh && here && ref.book === here.book && ref.ch === here.ch) misheard = null; // he said the right one again
  if (!ref || !here?.ch || ref.book !== here.book || !soundAlike(ref.ch, here.ch) || (saidCh && MOVE_CUE.test(fresh))) return ref;
  const max = verseCount(here.book, here.ch);
  if (!max || (ref.v1 && ref.v1 > max)) return ref;
  const key = `${ref.book}:${ref.ch}`;
  if (saidCh) {
    if (misheard?.key === key && Date.now() - misheard.at < 90000) { misheard = null; return ref; }
    misheard = { key, at: Date.now() };
  }
  return { ...ref, ch: here.ch, v2: ref.v2 && ref.v2 <= max ? ref.v2 : null };
}

function itemKey(it) {
  if (it.kind === 'verse') return refLabel(it.ref);
  const base = liveVerse(); // the same word in a new verse is a new word study
  return base && verseHas(base, it.id) ? `${it.id} in ${refLabel(base)}` : it.id;
}

// The listener sends a new interim several times per word. The grey text is painted at once; the checks run just
// after, on the newest text only, so on a slow laptop they can never pile up and freeze the live transcript.
let queuedInterim = null, queuedTimer = null;
function queueInterim(text) {
  queuedInterim = text;
  if (queuedTimer) return;
  queuedTimer = setTimeout(() => {
    queuedTimer = null;
    const t = queuedInterim;
    queuedInterim = null;
    if (t) { handleInterim(t); onInterimForAI(t); }
  }, 0);
}
// Live listeners that say themselves which words are finished (AssemblyAI): no guessing by word count
// when he said the words that just arrived (telemetry: the listener says how far behind him it is)
let lastHeard = null;
function liveInterim(text) {
  lastHeard = heardMark(pro?.lagMs);
  if (text) { readOn(text); text = writeRefs(text, { interim: true }); }
  setInterim(text);
  if (text) queueInterim(text);
}
function liveFinal(text, { soft = false } = {}) {
  lastHeard = heardMark(pro?.lagMs);
  clearTimeout(interimTimer); interimTimer = null;
  dropGrowing();
  dropQueuedInterim();
  setInterim('');
  if (!text) return;
  readOn(text, { final: true });
  onFinal(writeRefs(text), { soft });
}

// The references he says, written as chapter and verse ("1 John 19" → 1 John 1:9), with a number or book that was
// misheard put right (js/refs.js). One that can be two verses ("2 Thessalonians 23": 2:3 or 2:13) goes up as heard and
// waits here for his next words: the verse they are from is the one he named.
const REF_WAIT = 45; // words
const refs = { waiting: [], written: new Map(), wrong: new Set() }; // wrong: went up as heard, and wasn't what he named
const upBefore = (ref) => state.shown.has(refLabel(ref)) && !refs.wrong.has(refLabel(ref));
function writeRefs(text, { interim = false } = {}) {
  const lead = tail.split(/\s+/).filter(Boolean).slice(-6), fresh = text.split(/\s+/).filter(Boolean), n = lead.length;
  let words = [...lead, ...fresh];
  const hits = hearReferences(words, upBefore).filter((h) => h.end > n && !(interim && h.end === words.length)); // (its last number may still be growing)
  if (!hits.length) return text;
  const edits = hits.flatMap((h) => h.edits.map((e) => ({ ...e, h }))).filter((e) => e.at >= n);
  if (!interim) {
    for (const h of hits) {
      const mine = edits.filter((e) => e.h === h);
      for (const e of mine) refs.written.set(words[e.at], e.text);
      if (mine.length) record.event('misheard', { heard: h.heard, text: rewrite(words, mine).slice(h.at, h.end).join(' '), verse: refLabel(h.ref), by: h.said || 'how the reference is written' });
    }
    while (refs.written.size > 40) refs.written.delete(refs.written.keys().next().value);
  }
  const now = words.slice();
  for (const e of edits) now[e.at] = e.text;
  for (const h of hits) {
    const r = h.ref && notSure(h.ref);
    if (!r) continue;
    h.unsure = true;
    const more = r.options.map(([ch, v1]) => ({ book: r.book, ch, v1, v2: null })).filter((o) => !sameVerse(o, h.ref) && !h.options.some((x) => sameVerse(x, o)));
    h.options = [...more, ...h.options];
  }
  if (!interim) for (const h of hits) if (h.options.length) {
    refs.waiting = [...refs.waiting, { hit: h, words: now.slice(0, h.end), said: now.slice(h.end) }].slice(-4);
  }
  return now.slice(n).filter(Boolean).join(' ');
}
// What the listener says of a number it has heard twice (js/numbers.js). Sure: the words already say that verse. Not sure
// which of two it was: the verse is listed, and goes up once his next words are from one of them; a wrong verse on the
// projector is worse than one a moment later.
const NUMBER_KEPT_MS = 20000;
let numbersHeard = [];
function referenceHeard(r) {
  const was = numbersHeard.find((x) => x.r.from === r.from), now = Date.now();
  numbersHeard = [...numbersHeard.filter((x) => x !== was && now - x.at < NUMBER_KEPT_MS), { r, at: was?.at ?? now, done: was?.done }];
  const mine = numbersHeard[numbersHeard.length - 1];
  if (!r.closed || mine.done || r.kind !== 'book') return;
  mine.done = true;
  const ref = r.v ? { book: r.book, ch: r.ch, v1: r.v, v2: null } : null, label = ref && refLabel(ref);
  if (ref && (!r.sure || (r.words && r.heard !== r.words.map((w) => w.text).join(' ')))) record.event('number', { heard: r.heard, verse: label, sure: r.sure, or: r.options.map(([ch, v1]) => refLabel({ book: r.book, ch, v1 })) });
  // its book was white already, spelled as it sounded: the words can't say it, so it goes up from here
  if (ref && r.sure && r.split) ingest([{ kind: 'verse', ref, confidence: 'high', heard: r.heard, again: false }], { onProject: () => { ai.lastProjectedSeq = ai.seq + 1; } });
}
const nameOnly = (book) => BOOKS[book].replace(/^\d /, '');
/** the two or more verses a named one could be by its sound, or null when it is clear */
function notSure(ref) {
  const now = Date.now(), lately = numbersHeard.filter((x) => now - x.at < NUMBER_KEPT_MS);
  for (const { r } of lately.reverse()) {
    if (r.kind !== 'book') continue;
    const mine = nameOnly(r.book) === nameOnly(ref.book) && r.ch === ref.ch && r.v === ref.v1;
    if (mine && r.sure) return null;
    if (!r.sure && (mine || (r.leave && (nameOnly(r.book) === nameOnly(ref.book) || ref.v1 === +(r.heard.match(/(\d+)\D*$/)?.[1] ?? -1))))) return r;
  }
  return null;
}
const verseWordsOf = (ref) => [passage([verseText(ref.book, ref.ch, ref.v1), ref.v1 < verseCount(ref.book, ref.ch) && verseText(ref.book, ref.ch, ref.v1 + 1)])];
const sameVerse = (a, b) => !!a && !!b && a.book === b.book && a.ch === b.ch && a.v1 === b.v1;
/** what he says after a reference that could be two verses: once it's words of one of them, that is the one */
function readOn(text, { final = false } = {}) {
  for (const w of refs.waiting.slice()) {
    const said = [...w.said, ...text.split(/\s+/).filter(Boolean)].slice(0, REF_WAIT), to = readFrom(w.hit, said, verseWordsOf);
    if (final) w.said = said;
    if (!to) { if (final && said.length >= REF_WAIT) refs.waiting = refs.waiting.filter((x) => x !== w); continue; }
    if (sameVerse(to, w.hit.ref)) {
      refs.waiting = refs.waiting.filter((x) => x !== w);
      if (!w.hit.unsure) continue;
      numbersHeard = numbersHeard.filter((x) => notSure(to) !== x.r);
    } else refIs(w, to, 'the words he read next are from it');
    ingest([{ kind: 'verse', ref: to, confidence: 'high', heard: `“${w.hit.heard}”, and he is reading it` }], { onProject: () => { ai.lastProjectedSeq = ai.seq + 1; } });
  }
}
/** the verse he named is known now: the transcript says so too, wherever it was written down */
function refIs(w, ref, by) {
  refs.waiting = refs.waiting.filter((x) => x !== w);
  if (w.hit.ref) refs.wrong.add(refLabel(w.hit.ref));
  refs.wrong.delete(refLabel(ref));
  const words = w.words, from = words.slice(w.hit.at).join(' ');
  for (const e of editsFor(w.hit, ref, words)) {
    const lead = words.slice(0, e.at).filter(Boolean).slice(-2), old = [words[e.at]];
    refs.written.set(old[0], e.text);
    record.fixLine(lead, old, e.text);
    for (let i = ai.finals.length - 1; i >= 0; i--) { const now = swapWords(ai.finals[i], lead, old, e.text); if (now) { ai.finals[i] = now; break; } }
    fixWhite(lead, old, e.text, '');
    words[e.at] = e.text;
  }
  record.event('misheard', { heard: w.hit.heard, before: from, text: words.slice(w.hit.at).filter(Boolean).join(' '), verse: refLabel(ref), by });
}
// the reference that ends on the newest grey word, up now or as soon as its number can't grow any more
function numberHeard(text) {
  const all = `${tail} ${text}`, said = normalize(all).trim(), ctx = callCtx();
  const last = /\d$/.test(said) && detectReferences(all, ctx).find((r) => r.ref.v1 && !r.passing && r.at != null && r.at + r.heard.trimEnd().length >= said.length);
  const key = last && `${refLabel(last.ref)} ${ai.words}`;
  if (growing && growing.key !== key) dropGrowing();
  if (!last || growing) return;
  const go = () => handleText(all, { interim: true, fresh: text, settled: false, atEnd: true });
  if (!mayGrow(all, last, ctx)) { go(); return; }
  // counted in sermon heard, not by the clock: words that come a little late can't beat the wait. (A listener that
  // doesn't say how much it has heard: by the clock.)
  const at = pro?.heard;
  growing = at ? { key, go, until: at + GROW_MS } : { key, timer: setTimeout(go, GROW_MS) };
  // its words in the version on screen are fetched meanwhile, so the wait isn't followed by another
  if (version.key !== 'KJV') prefetchNext({ ...last.ref, v1: last.ref.v1 - 1, v2: null }, version.key, 1);
}
// this much of the sermon is heard, and the words in it are handled (or queued just before this)
function numberStands(heard) {
  if (!growing?.go || heard < growing.until) return;
  setTimeout(() => { if (growing?.go && heard >= growing.until) { const { go } = growing; growing.go = null; go(); } }, 0);
}
// a finished sentence replaces its interim: never check the stale interim after it (a "next" in it would step twice)
function dropQueuedInterim() { clearTimeout(queuedTimer); queuedTimer = null; queuedInterim = null; }

// Mid-sentence detection. The listener streams "interim" words while the pastor talks.
// A full reference goes up the moment its number is heard, still grey and still the last word, unless that number could
// yet become another verse ("John 3:1" → "3:16"): then it has GROW_MS to do so (js/detect.js mayGrow). Over 32 stretches
// of grey text the next digit always came one step of the listener later, 0.32 s. Everything else (a bare chapter, a word
// study) waits for another word after it, or for 0.4 s without a new one.
const GROW_MS = 320;
let interimTimer = null, interimSaid = '', growing = null; // growing: { key, timer } the reference given that time
function dropGrowing() { clearTimeout(growing?.timer); growing = null; }
const spokenProj = { pos: null, at: 0 }; // where in the sermon the reference now on screen was said
let tail = ''; // last few words of the previous piece: a reference is often split across two ("Song of" | "Solomon chapter five")
function handleInterim(text) {
  ai.heardWords = ai.words + countWords(text);
  const words = text.trim().split(/\s+/);
  if (words.length > 1) handleText(`${tail} ${words.slice(0, -1).join(' ')}`, { interim: true, fresh: words.slice(0, -1).join(' '), settled: false, ahead: words[words.length - 1] });
  numberHeard(text);
  // the listener sends the same words again every 0.3 s while nothing new is said: that doesn't start the wait over
  const said = normalize(text);
  if (said !== interimSaid || !interimTimer) {
    clearTimeout(interimTimer);
    interimSaid = said;
    // "Acts ten forty…" may still get its "three": a tens number at the end waits a little longer
    // (in sermon heard, where the listener says how much: words delivered a moment late aren't a pause. "Acts 17, 4" went
    // up 0.01 s before its "43")
    const wait = endsOpenNumber(text) ? 1200 : 400, mine = pro, from = mine?.heard;
    const go = () => {
      if (from != null && pro === mine && mine.running && mine.heard - from < wait) { interimTimer = setTimeout(go, 50); return; }
      handleText(`${tail} ${text}`, { interim: true, fresh: text });
    };
    interimTimer = setTimeout(go, wait);
  }
  followAlong(text);
  quickQuote(text);
  openingWords(text);
  meaningCheck(text);
  songFollow(text);
  nextCommand(text, ai.words, { interim: true });
  wordSwapCheck(text);
  translationCheck(text);
}

// "Next", "next", "next please": the pastor steps through the passage by voice and talks fast. This runs on the
// laptop the moment the word is heard (it used to wait for the AI, whose late answers each stepped once more: four
// "next"s on 1 John 1:9 ended on verse 14). Each spoken "next" counts once, though the listener reports it twice
// (while he speaks, then as the finished sentence); "next… next… next" said while he waits is one step.
const NEXT_WORD = /\b(?:next(?:\s+(?:verse|slide|one|please|quickly|again))*(?=\s*(?:[.,!?;:]|$|next\b|please\b|quickly\b|verse\b|slide\b|one\b))|following verse|verse after that|(?:turn|move|go|push) (?:the verse |it |the slide )?forward)/gi;
// a "next" said again this soon, before he has read anything of the verse it went to, asks for the same step
// (Dec 13: "See the next verse. Behold, I— oh no, the next verse." is one step, not two)
const NEXT_SAME_MS = 8000;
// the operator stepped (or undid a step) this recently: they already did what he asked, before the listener heard it
// (Dec 13: the operator went 5:2 → 5:3 on "The next verse", then Pneuma went on to 5:4)
const NEXT_OPERATOR_MS = 4000;
const SPOKEN_HOLD_MS = 6000;
// after the operator picks/steps/blanks, the system may still list what it hears but must not change the screen
const OPERATOR_HOLD_MS = 12000;
// he is sending them somewhere ("turn to", "go to", "come with me to"): a chapter call in the same book may jump at once
const MOVE_CUE = /\b(?:turn|go|come|look|open|flip|move|back|let'?s go|now to)\b/i;
// after he names a verse he reads or retells it, often with another verse's words mixed in ("Acts 10:43… through
// this man is preached unto you", which is Acts 13:38): for this many words a quote or meaning match only lists
const NAMED_HOLD_WORDS = 35;
const namedHold = (words) => words - (ai.namedAt ?? -1e9) < NAMED_HOLD_WORDS;
const nextSaid = { pos: -1, at: 0, ref: null };
// "Next verse" is the next verse of the passage he is reading. A verse the AI or the meaning search recognised
// elsewhere (Revelation 3:20 while he preaches Song of Solomon 5:3) is a reference, not where his Bible is open:
// "See the next verse" there is Song of Solomon 5:4. A verse of his chapter on screen (read on, put up by anyone) is.
function nextBase() {
  const live = liveVerse(), ctx = state.ctx;
  if (!live) return null;
  return ctx?.v1 && (live.book !== ctx.book || live.ch !== ctx.ch) ? ctx : live;
}
function nextCommand(text, startWord, { interim = false } = {}) {
  if (!$('auto').checked || state.live?.whole) return;
  const base = nextBase();
  if (!base?.v1) return;
  const all = (interim ? [...ai.finals, text] : ai.finals).join(' ').split(/\s+/).filter(Boolean);
  const endPos = startWord + countWords(text);
  const between = (a, b) => all.slice(Math.max(0, all.length - (endPos - a)), Math.max(0, all.length - (endPos - b))).join(' ');
  const note = (did, ref) => record.event('next', { verse: ref ? refLabel(ref) : undefined, did });
  for (const m of text.matchAll(NEXT_WORD)) {
    // the last word heard so far may still become another: "going to next…" was "next semester", "why. Next…" was
    // "Exodus" (both stepped on Dec 13). It waits for the word after it, or the finished sentence.
    if (interim && !text.slice(m.index + m[0].length).trim()) continue;
    const pos = startWord + countWords(text.slice(0, m.index)); // where in the sermon this "next" was said
    if (pos <= nextSaid.pos + 1) continue; // the same "next" again (the finished sentence repeats what we heard)
    nextSaid.pos = pos;
    const now = Date.now();
    if (now - (ai.operatorHoldUntil - OPERATOR_HOLD_MS) < NEXT_OPERATOR_MS) { note('nothing: the operator stepped just before'); continue; }
    if (nextSaid.ref && now - nextSaid.at < NEXT_SAME_MS) {
      const said = spokenTokens(between(nextSaid.wordAt, pos));
      let read = 0;
      for (const w of spokenTokens(verseText(nextSaid.ref.book, nextSaid.ref.ch, nextSaid.ref.v1))) if (said.has(w)) read++;
      if (read < 2) { note(`nothing: same step as the "next" ${Math.round((now - nextSaid.at) / 1000)}s ago`, nextSaid.ref); continue; }
    }
    const end = base.v2 || base.v1;
    if (end >= verseCount(base.book, base.ch)) return;
    const ref = { book: base.book, ch: base.ch, v1: end + 1, v2: null };
    Object.assign(nextSaid, { at: now, ref, wordAt: pos });
    note(base === state.ctx && base !== liveVerse() ? `stepped from ${refLabel(base)}, the passage he is reading` : 'stepped', ref);
    state.recent.set(refLabel(ref), { at: Date.now(), confidence: 'high' }); // the AI saying "next verse" late adds nothing
    ai.lastProjectedSeq = ai.seq + 1; // nor may a late answer pull the screen back
    project({ kind: 'verse', ref, confidence: 'high', heard: 'next' }, { auto: true });
    return;
  }
}

// Quoting word for word: the local KJV search sees it while the words are still being said, seconds before the AI
// answers. Only near-verbatim quotes go straight up (3+ word pairs in the verse's own order, well ahead of any
// other verse); anything looser is left to the AI. On a full recorded sermon this caught 6 quotes and nothing wrong.
function quickQuote(text) {
  if (!$('auto').checked) return;
  const since = ai.words + countWords(text) - ai.projWords; // words since the screen last changed
  if (since < 6) return;
  const said = `${ai.finals.slice(-1).join(' ')} ${text}`.split(/\s+/).filter(Boolean).slice(-Math.min(16, since)).join(' ');
  const [a, b] = searchVerses(said, 2);
  if (a && readingLive(said) && !insideLive({ book: a.book, ch: a.ch, v1: a.v })) return;
  if (!a || a.bigrams < 3 || a.coverage < 0.3 || a.score < 25 || (b && a.score < b.score * 1.3)) return;
  const ref = fixJohn({ book: a.book, ch: a.ch, v1: a.v, v2: null }, said);
  if (namedHold(ai.words + countWords(text)) && !insideLive(ref)) {
    ingest([{ kind: 'verse', ref, confidence: 'low', heard: 'quoted (he named another verse just now)' }]);
    return;
  }
  // a slower AI answer about what came before must not pull an older verse back over this one
  ingest([{ kind: 'verse', ref, confidence: 'high', heard: 'quoted' }], { onProject: () => { ai.lastProjectedSeq = ai.seq + 1; } });
}

// Opening words (js/opening.js): the verse goes up while he is still saying it. With Pneuma's own listener only, whose
// words come sooner and rougher. A strong match goes up; a weaker one waits in Detected. On a recorded sermon the
// wrong ones all scored under OPENING_SURE.
// what his last words begin, whatever the screen shows: only for reading along, so it needn't wait for more words
function readingOpening(text) {
  const a = verseByOpening(`${ai.finals.slice(-3).join(' ')} ${text}`.split(/\s+/).filter(Boolean).slice(-14).join(' '), state.ctx);
  if (a && a.score >= OPENING_LIST.score && a.lead >= OPENING_LIST.lead) reading.opening = { book: a.book, ch: a.ch, v1: a.v, v2: null };
  giveReading();
}
function openingWords(text) {
  if (!localMode()) return;
  readingOpening(text);
  if (!$('auto').checked) return;
  const since = ai.words + countWords(text) - ai.projWords; // words since the screen last changed
  if (since < 4) return;
  const said = `${ai.finals.slice(-2).join(' ')} ${text}`.split(/\s+/).filter(Boolean).slice(-Math.min(14, since)).join(' ');
  const a = verseByOpening(said, state.ctx);
  if (!a || a.score < OPENING_LIST.score || a.lead < OPENING_LIST.lead) return;
  const ref = fixJohn({ book: a.book, ch: a.ch, v1: a.v, v2: null }, said);
  if (insideLive(ref) || readingLive(said)) return;
  const sure = a.score >= OPENING_SURE.score && a.lead >= OPENING_SURE.lead;
  const held = namedHold(ai.words + countWords(text));
  ingest([{ kind: 'verse', ref, confidence: sure && !held ? 'high' : 'low', heard: sure && held ? 'opening words (he named another verse just now)' : 'opening words' }],
    { onProject: () => { ai.lastProjectedSeq = ai.seq + 1; } });
}

// Follow along: the pastor keeps reading (or retelling) the verses after the one on screen.
// Reading is caught here, locally and instantly; retelling in his own words is left to the AI ("Next verses").
function followAlong(text) {
  const r = isVerseLike(state.live) && !state.blank ? (state.word?.base || state.live.ref) : null;
  if (!r || !$('auto').checked) return;
  const said = spokenTokens(`${ai.finals.slice(-1).join(' ')} ${text}`.split(/\s+/).slice(-40).join(' '));
  const end = r.v2 || r.v1;
  let best = null;
  for (let v = end + 1; v <= Math.min(end + 3, verseCount(r.book, r.ch)); v++) {
    const words = spokenTokens(verseText(r.book, r.ch, v));
    let hits = 0;
    for (const w of words) if (said.has(w)) hits++;
    if ((hits >= 3 && hits / words.size >= 0.5) || (words.size <= 3 && hits >= 2 && hits === words.size)) best = v;
  }
  if (best) ingest([{ kind: 'verse', ref: { book: r.book, ch: r.ch, v1: best, v2: null }, confidence: 'high', heard: 'reading on' }]);
}

function handleText(text, { interim = false, fresh = text, settled = true, ahead = '', open = false, atEnd = false } = {}) {
  if (!interim) askedVersion(fresh, text.slice(0, text.length - fresh.length));
  let items = [];
  // the words carried over from the last piece only complete a reference split across the cut ("Song of" |
  // "Solomon 2"); a reference wholly inside them was already handled there, with the words before it
  const carried = text.length > fresh.length ? normalize(text.slice(0, text.length - fresh.length)).length : 0;
  const found = detectReferences(text, callCtx()).filter((r) => r.at == null || r.at + r.heard.length > carried);
  // a book cue ("come to Hebrews…") counts for what he says next, not for the verse calls earlier in this same piece
  const cue = bookCue(fresh);
  if (cue !== null && cue !== state.ctx?.book && cue !== activeCue()?.book && !found.some((r) => r.ref.book === cue)) state.cue = { book: cue, at: Date.now() };
  const live = liveVerse();
  // where in the sermon each reference was said (in words), to tell older words from newer ones
  const said = normalize(text), carriedWords = countWords(said.slice(0, carried));
  const posOf = (r) => (r.at == null ? null : ai.words + countWords(said.slice(0, r.at + r.heard.length)) - carriedWords);
  for (const r of found) {
    if (r.heard === 'next verse') continue; // stepping is handled by nextCommand(), once per spoken "next"
    // "teaching you from Leviticus 4, 5, 6 on to 21": a survey, nothing specific to show — not even in the list
    if (r.passing) continue;
    // "come to Hebrews chapter 10": no verse yet, so nothing to show. Remember the chapter: his next "from the
    // verse 1" is Hebrews 10:1 at once. The chapter waits in the list in case the operator wants it up.
    if (!r.ref.v1 && r.confidence !== 'low') {
      if (!interim) r.ref = fixSoundAlike(r.ref, fresh, r.heard);
      // "He told you in chapter 4, right, that thou hast ravished my heart": a chapter of the book he is preaching,
      // named without sending them there, looks back; his Bible stays open where it was. (Dec 13: it became where
      // bare verses pointed, so "verse 3" in Song of Solomon 5 went up as 4:3.)
      const lookBack = r.ref.book === state.ctx?.book && r.ref.ch !== state.ctx?.ch && !MOVE_CUE.test(fresh);
      if (!interim && !lookBack) state.cue = { book: r.ref.book, ch: r.ref.ch, at: Date.now() };
      items.push({ kind: 'verse', ...r, confidence: 'low', heard: `${r.heard} (chapter)` });
      continue;
    }
    // said again just now ("let's go back to Hebrews 10:4"), not just re-read from the end of the last piece
    const again = !interim && r.confidence === 'high' && normalize(fresh).includes(r.heard);
    // An interim is only a guess at the words. A chapter that sounds like the one being preached ("Isaiah sixty-one" →
    // "Isaiah fifty-one") is almost always that one misheard, unless he is sending them there: let the finished words
    // decide, so one bad guess can't anchor every bare "verse 4" after it to the wrong chapter.
    if (interim && live && r.ref.v1 && r.ref.book === live.book && soundAlike(r.ref.ch, live.ch) && !MOVE_CUE.test(fresh)) continue;
    const pos = posOf(r);
    // The finished copy of earlier words can arrive after the grey words already put a newer verse up ("That's the
    // verse 1. Why the verse 4?": 4 went up mid-speech, then the finished "verse 1" pulled 1 back, then 4 again —
    // a flash). A verse said before the one he put up last only waits in the list.
    const older = !interim && pos != null && spokenProj.pos != null && pos < spokenProj.pos - 1 && Date.now() - spokenProj.at < 20000;
    items.push({ kind: 'verse', ...r, ref: fixJohn(interim ? r.ref : fixSoundAlike(r.ref, fresh, r.heard), r.heard), again, pos, older });
  }
  // several verses in one breath: the one said last is where he's going ("So 1 John 1:9 can't mean that… come to
  // chapter 3, go to verse 5" → 1 John 3:5), so it goes first and is the one put on screen
  items.sort((x, y) => (y.at ?? -1) - (x.at ?? -1));
  let words = atEnd ? [] : detectStrongs(text, state.ctx);
  // If we clearly heard the word itself, drop weaker guesses; never flood the queue
  if (words.some((s) => s.score >= 8)) words = words.filter((s) => s.score >= 6);
  for (const s of words.slice(0, 3)) {
    // only a famous word said outright or an explicit Strong's number goes straight on screen; sound-alikes wait for the AI/operator
    items.push({ kind: 'strongs', id: s.id, why: s.why, score: s.score, confidence: s.score >= 9 ? 'high' : s.score >= 6 ? 'medium' : 'low' });
  }
  // a word he named that also stands in the verse on screen (Israel in Genesis 32:28): sure enough to show
  if (live) {
    const inVerse = new Set();
    for (let v = live.v1; v <= (live.v2 || live.v1); v++) verseWords(live.book, live.ch, v).forEach((x) => x.id && inVerse.add(x.id));
    for (const it of items) if (it.kind === 'strongs' && it.score >= 6 && inVerse.has(it.id)) it.confidence = 'high';
  }
  // "the Greek word for draw" while John 12:32 is up: the verse's own tag says which word (G1670).
  // Wins over weak dictionary guesses, but not over a word he clearly named ("Israel" → H3478).
  // Only the new words count: a "Greek" left over from the previous sentence doesn't.
  // …or "that word remission is…" pointing at a word of the verse on screen (the Greek itself is often misheard:
  // aphesis came out as "a phrase… a degree"), so the word is picked from the verse, not from the sound
  const pointed = live && !/\b(greek|hebrew|aramaic|original)\b/i.test(fresh) && fresh.match(/\b(?:that|this|the)\s+word\s+["“']?([a-z]{3,})/i);
  const pointedId = pointed && verseHasWord(live, pointed[1]) ? onScreenWords(live, `the word ${pointed[1]}`)[0] : null;
  if (pointedId && !words.some((s) => s.score >= 8)) {
    items = items.filter((x) => x.kind !== 'strongs');
    items.push({ kind: 'strongs', id: pointedId, why: `“the word ${pointed[1].toLowerCase()}” in the verse on screen`, confidence: 'high' });
  }
  if (live && /\b(greek|hebrew|aramaic|original)\b/i.test(fresh) && !words.some((s) => s.score >= 8)) {
    const [best, ...rest] = onScreenWords(live, fresh);
    if (best) {
      items = items.filter((x) => x.kind !== 'strongs');
      items.push({ kind: 'strongs', id: best, why: 'word in the verse on screen', confidence: 'high' });
      for (const id of rest.slice(0, 1)) items.push({ kind: 'strongs', id, why: 'word in the verse on screen', confidence: 'low' });
    }
  }
  // With a verse on screen, which of its words he is explaining, and what he says it means, is the word reader's call
  // (wordSwapCheck: it reads him for exactly that). A sound or "original" near a word only says he may be: those go
  // to Detected and wake the reader now. With no verse up there is nothing to read against, and the card can go up.
  const inLive = (it) => it.kind === 'strongs' && live && verseHas(live, it.id);
  if (!atEnd && items.some(inLive)) {
    for (const it of items) if (inLive(it)) Object.assign(it, { confidence: 'low', waited: 'the word reader decides' });
    wakeWordReader(interim ? text : '');
  }
  // Partial speech can still change, so only act on it when we're sure; the final text catches the rest
  if (interim) items = items.filter((it) => it.confidence === 'high' && (!atEnd || it.kind === 'verse')); // (atEnd: its last word may be half said, only the number counts)
  // still talking: a bare chapter with fewer than 2 words after it may still turn into a survey
  // ("Leviticus 4, 5" → ", 6 on to 21") or a range; it goes up once he's moved on, or after a short
  // pause (the 0.4s timer). A full reference ("John 3:16") goes up the instant it's heard.
  if (interim && !settled) {
    const said = normalize(text);
    const wordsAfter = (heard) => countWords(said.slice(said.lastIndexOf(heard) + heard.length));
    // "Leviticus 4, 5" (two bare numbers in a row, no "verse" or colon) may be the start of "4, 5, 6 on to 21": it waits too
    const bare = (h, r) => r.v1 === r.ch + 1 && /\d+ \d+$/.test(h) && !/[:.]|verse|chapter/.test(h);
    items = items.filter((it) => it.kind !== 'verse' || ((it.ref.v1 && !bare(it.heard || '', it.ref)) || !it.heard || wordsAfter(it.heard) >= 2));
  }
  // "…from verse 5 to (verse)" with the rest still to come (grey words, or a piece cut mid-speech): the range ends
  // in what follows — showing 5 now would flash 5, then 5–9
  if (interim || open) {
    const all = `${normalize(text)} ${interim ? normalize(ahead) : ''}`;
    const dangling = (h) => /^\s*(?:to|through|thru|till|until|and)(?:\s+(?:the\s+)?verses?)?\s*$/.test(all.slice(all.lastIndexOf(h) + h.length));
    items = items.filter((it) => it.kind !== 'verse' || !it.heard || !dangling(it.heard));
  }
  ingest(items);
  return items;
}

// Adds detections to the queue (skipping repeats) and auto-projects the first confident one.
function ingest(items, { allowAuto = true, onProject = () => {} } = {}) {
  const now = Date.now();
  let autoDone = false;
  const fresh = [];
  // a Greek/Hebrew word named clearly: leave out the weaker look-alikes heard in the same breath
  if (items.some((it) => it.kind === 'strongs' && it.confidence === 'high')) {
    items = items.filter((it) => it.kind !== 'strongs' || it.confidence === 'high');
  }
  for (const it of items) {
    const key = itemKey(it);
    const prev = state.recent.get(key);
    const confident = it.confidence === 'high' || (it.kind === 'verse' && it.confidence === 'medium');
    // a confident pick that was only listed because it came during a hold (just after he named a verse) or behind a
    // newer answer: heard again once it's allowed, it may go up now instead of waiting out the 30 s
    const blockedBefore = prev && prev.confidence === 'high' && !prev.shown && confident && allowAuto
      && !(it.kind === 'verse' && insideLive(it.ref)) && !(it.kind === 'strongs' && state.word?.id === it.id && state.live?.type === 'wordverse');
    if (prev && now - prev.at < 30000 && !(it.again && !insideLive(it.ref)) && !blockedBefore) {
      // heard it in the last 30s: skip, unless a confident answer upgrades an earlier guess. Verses come newest
      // first: if the one he said last is a repeat, the older ones in the same breath must not go up instead
      // ("teaching 1 John 1:9… 2 Thessalonians 2:13… today 1 John 1:9" re-read: 1 John 1:9 stays, no flip back)
      if (!(it.confidence === 'high' && prev.confidence !== 'high')) { if (confident && it.kind === 'verse') autoDone = true; continue; }
      state.items = state.items.filter((x) => x.key !== key);
    }
    if (blockedBefore) state.items = state.items.filter((x) => x.key !== key);
    const rec = { at: now, confidence: it.confidence, shown: false };
    state.recent.set(key, rec);
    it.key = key;
    it.at = new Date();
    fresh.push(it);
    // Auto-project the first confident hit (verses win over word studies said in the same breath)
    // the operator's slide stays up; a song only while it's being sung (singingHolds)
    const songOn = state.live?.type === 'song' && !state.blank;
    const holding = songOn ? singingHolds(it) : ['offering', 'logo', 'slide'].includes(state.live?.type) && !state.blank;
    // a confident pick that stays in the list says why, so the operator (and we) can see which rule held it back
    // A verse he names himself ("Verse 4.") is him moving the screen, not the system guessing better than the operator:
    // the operator's hands-off time doesn't hold it back. (Dec 13: "Verse 4", "Verse 9", "Verse 11" each said
    // seconds after the operator stepped, and each waited in the list while he read it.)
    const his = it.kind === 'verse' && 'again' in it && it.confidence === 'high' && !state.blank;
    if ($('auto').checked && confident && !(it.kind === 'verse' && insideLive(it.ref))) {
      const opLeft = his ? 0 : Math.ceil((ai.operatorHoldUntil - Date.now()) / 1000);
      const why = holding ? (songOn ? 'the song is still being sung' : `${state.live.type} is on screen`)
        : opLeft > 0 ? `you chose something, hands off ${opLeft}s more`
        : !allowAuto ? (Date.now() < (ai.holdUntil || 0) ? 'he just named a verse' : 'a newer verse went up first')
        : autoDone ? 'another verse from the same words went up' : '';
      if (why) it.waited = why;
      else if (it.older) it.waited = 'said before the verse now up';
    }
    const doubt = it.kind === 'verse' && 'again' in it && notSure(it.ref);
    if (doubt) it.waited = 'the number wasn’t clear: it goes up when he reads from it';
    if ($('auto').checked && allowAuto && !autoDone && !doubt && confident && !holding && !it.older && (his || Date.now() >= ai.operatorHoldUntil)) {
      // "42 to 45" is up and he says "42" again: keep the range. Verses come newest first (the last one he said),
      // so when that one is already up, nothing older from the same breath may replace it ("chapter 3… verse 9…
      // go to verse 5": with 3:5 up, the 3:9 he mentioned before it stays in the list).
      if (it.kind === 'verse' && insideLive(it.ref)) {
        // he names the verse on screen again ("Verse 14, for by one offering…"): he's about to read it, so the hold
        // starts again (a look-alike, Hebrews 10:11, went up over 10:14 while he read it)
        if ('again' in it) { ai.namedAt = finalText !== null ? ai.words + countWords(finalText) : ai.heardWords; ai.holdUntil = Date.now() + SPOKEN_HOLD_MS; }
        autoDone = true; continue;
      }
      autoDone = true;
      if (songOn && service.song) songAside = { song: service.songs[service.song.si], at: Date.now() };
      project(it, { auto: true });
      if (it.pos != null) Object.assign(spokenProj, { pos: it.pos, at: Date.now() });
      rec.shown = true;
      onProject(it);
    }
  }
  const freshKeys = new Set(fresh.map((x) => x.key));
  // newest utterance on top, best match first; a word or verse heard again moves up instead of appearing twice
  state.items = [...fresh, ...state.items.filter((x) => !freshKeys.has(x.key))].slice(0, 60);
  renderQueue();
  if (fresh.length) $('queue').scrollTo({ left: 0, top: 0, behavior: 'smooth' }); // back to the newest card
  // the Bible opens at the newest verse detected (the one said last comes first), so the operator has its chapter to hand
  const newest = fresh.find((x) => x.kind === 'verse');
  if (newest) biblePane?.follow(newest.ref);
  return fresh;
}

/* ---------------- AI step (quotes, paraphrases, word studies) ---------------- */
// the AI runs on the server's key: on the hosted version only while listening live, within the church's hours
const aiOn = () => ai.hasKey && (!acct.on || !!lease.id);
const ai = { heardWords: 0, projWords: 0, inFlight: 0, queue: [], seq: 0, lastProjectedSeq: 0, finals: [], words: 0, checkedAt: 0, hasKey: false, operatorHoldUntil: 0 };
const AI_MAX_PARALLEL = 3;
const AUTO_AT = 0.6;  // AI at least this sure → straight on screen
const LIST_AT = 0.4;
const HOME_AT = 0.45; // …or this sure, when the verse is in the chapter being preached or the main text  // at least this sure → waits in the Detected list
const CROSS_BOOK_AT = { jev: 0.7, local: 0.75 }; // these naming a different book are only trusted straight to screen above this

// latest = what was just said (search runs on this); context = the sentences before it
// The listener sends short pieces (fast), but a quote is often split across two of them, so the AI always reads
// the last two pieces together ("in Isaiah 61 it says the spirit of the Lord is upon" + "me… to preach the gospel").
// A sliding window over the speech, not over the listener's pieces: a long paragraph can hold four quotes
// ("David will say… Job will say… Joshua… Jeremiah…"). Looking at only its end missed
// the rest, so every check reads just the last ~35 words, and checks run every ~10 words (see AI_STEP).
const AI_WINDOW = 35, AI_CONTEXT = 40, AI_STEP = 10;
function aiWindow(interimText = '') {
  const words = [...ai.finals, interimText.trim()].join(' ').split(/\s+/).filter(Boolean);
  const latest = words.slice(-AI_WINDOW);
  const earlier = words.slice(0, -AI_WINDOW);
  return {
    latest: latest.join(' ').trim(),
    context: earlier.slice(-AI_CONTEXT).join(' ').trim(),
    passage: activeCue() ? `${BOOKS[activeCue().book]} (he just sent the congregation there; chapter not heard yet)`
      : state.ctx ? refLabel({ book: state.ctx.book, ch: state.ctx.ch, v1: state.ctx.v1 }) : '',
    next: nextVerses(),
    liveRef: liveVerse(),
    liveWords: liveWordList(),
    meaningHits: ahead.hits.map((h) => refLabel(h.ref)).join(', '),
    point: ahead.point,
    operator: operatorNotes(),
    ready: [...ahead.expected.keys()].slice(0, 15).map((id) => refLabel(refOfId(id))).join(', '),
  };
}
// Did he actually explain an original word? "in the Greek", "the Hebrew word", "that word remission is…", or the word
// itself said aloud ("agape"). "Hebrews" is a book, never the cue. A Hebrew word for a New Testament verse on screen
// (or Greek for the Old) only counts when he says the language outright.
const LANG_CUE = /\b(greek|hebrew|aramaic|original (?:word|language|text)|transliterat\w*|lexicon|strong'?s)\b/i;
function wordStudyCue(text, id) {
  const said = String(text || '');
  const lang = LANG_CUE.test(said);
  const live = liveVerse();
  const wrongLang = !!live && (id[0] === 'H') !== isOT(live.book) && !new RegExp(`\\b${id[0] === 'H' ? '(hebrew|aramaic)' : 'greek'}\\b`, 'i').test(said);
  if (wrongLang) return { ok: false, wrongLang };
  const pointed = /\b(?:that|this|the)\s+word\s+["“']?[a-z]{3,}["”']?\s+(?:means?|is|here|there|in)\b/i.test(said);
  const named = detectStrongs(said).some((x) => x.id === id && x.score >= 6);
  return { ok: lang || pointed || named, wrongLang: false };
}
function liveVerse() { return isVerseLike(state.live) && !state.blank ? (state.word?.base || state.live.ref) : null; }
// "draw=G1670 helkuo, all=G3956 pas, …" so the AI knows which original word is behind each English word on screen
function liveWordList() {
  const r = liveVerse();
  if (!r) return '';
  const seen = new Set(), out = [];
  for (let v = r.v1; v <= Math.min(r.v2 || r.v1, r.v1 + 2); v++) {
    for (const x of verseWords(r.book, r.ch, v)) {
      const e = x.id && strongsEntry(x.id);
      if (e && !seen.has(x.id)) { seen.add(x.id); out.push(`${x.w}=${x.id} ${e.x}`); }
    }
  }
  return out.join(', ');
}
/** the KJV's italics in the verse on screen: "if it were of" (Lamentations 2:6) */
function liveAdded(r) {
  const out = [];
  for (let v = r.v1; v <= Math.min(r.v2 || r.v1, r.v1 + 2); v++) {
    const t = verseText(r.book, r.ch, v);
    for (const [a, b] of addedRanges(r.book, r.ch, v)) out.push(`"${t.slice(a, b)}"`);
  }
  return out.join(', ');
}
function nextVerses() {
  const r = isVerseLike(state.live) && !state.blank ? (state.word?.base || state.live.ref) : null;
  if (!r) return '';
  const out = [];
  for (let v = (r.v2 || r.v1) + 1; v <= Math.min((r.v2 || r.v1) + 2, verseCount(r.book, r.ch)); v++) {
    out.push(`${refLabel({ book: r.book, ch: r.ch, v1: v })} "${verseText(r.book, r.ch, v)}"`);
  }
  return out.join(' | ');
}
function liveLabel() {
  if (!state.live || state.blank) return '';
  if (['song', 'service', 'offering', 'logo', 'slide'].includes(state.live.type)) return '';
  if (state.live.type === 'strongs') return `Strong's ${state.live.id}`;
  if (state.live.type === 'wordverse') return `${state.live.label}, with the word ${state.live.id} (${state.live.x}) highlighted${state.live.swap ? `, shown as "${state.live.swap}"` : ''}`;
  return `${state.live.label} — "${state.live.verses.map((v) => v.t).join(' ').slice(0, 300)}"${state.out?.words?.length ? ` (read without "${state.out.words.join('", "')}")` : ''}`;
}
function setAIStatus(text, isError = false) {
  $('aiStatus').textContent = text;
  $('aiStatus').classList.toggle('err', isError);
}
// Every finished sentence gets checked (never dropped); mid-sentence checks are extras, skipped when busy.
function scheduleAI(win, { final = false } = {}) {
  if ($('engine').value === 'off' || ($('engine').value !== 'local' && !aiOn())) return; // the one on this computer needs no key
  const job = { win, seq: ++ai.seq, heard: lastHeard || heardMark(null) };
  if (ai.inFlight < AI_MAX_PARALLEL) runAI(job);
  else if (final) { ai.queue.push(job); ai.queue = ai.queue.slice(-3); } // never fall far behind the pastor
}
async function runAI({ win, seq, heard }) {
  ai.inFlight++;
  const engineKey = $('engine').value;
  tagTelemetry({ church: acct.church?.id, listener: $('listener')?.value, engine: engineKey });
  // one trace per check, from when he said it to the verse on screen (js/telemetry.js)
  const check = newCheck(heard || heardMark(null), { 'pneuma.engine': engineKey, 'pneuma.words': countWords(win.latest), 'pneuma.session': currentRecord()?.id || '' });
  if (heard) traceStep(check, 'pneuma.queue', 'waiting for a free check', heard.at, Date.now());
  const outcome = { 'pneuma.shown': false, 'pneuma.asked': false };
  // "Jev + Gemini": both look at the same words at once; the first confident answer goes on screen
  const engines = engineKey === 'both' ? ['jev', 'gemini'] : [engineKey];
  const onScreen = liveLabel(), ctx = state.ctx;
  // "In John 16, he says…": the chapter he just named (else the one being preached) is searched on its own as well
  const cue = activeCue();
  const named = cue?.ch ? { book: cue.book, ch: cue.ch, said: true } : ctx?.ch ? { book: ctx.book, ch: ctx.ch, said: false } : null;
  try {
    await Promise.all(engines.map(async (k) => {
      try {
        const r = await decide(k, win, onScreen, ctx, { fallback: engines.length === 1, named, cue, check });
        if (r && !r.skipped) Object.assign(outcome, { 'pneuma.asked': true, [`pneuma.${k}.engine`]: r.engine, [`pneuma.${k}.ms`]: r.ms ?? null,
          [`pneuma.${k}.verse`]: r.verses?.[0] ? refLabel(r.verses[0].ref) : '', [`pneuma.${k}.confidence`]: r.verses?.[0]?.confidence ?? 0 });
        const shown = handleAIResult(r, seq, k, win, check);
        if (shown) Object.assign(outcome, { 'pneuma.shown': true, 'pneuma.verse': shown, 'pneuma.by': k });
        // the session keeps every answer, shown or not, so a wrong verse (or a right one held back) can be traced later
        if (r && !r.skipped) record.event('ai', { engine: r.engine, verses: (r.verses || (r.verse ? [r.verse] : [])).map((v) => `${refLabel(v.ref)} ${Math.round(v.confidence * 100)}%`).join(', '),
          word: r.word ? `${r.word.id} ${Math.round(r.word.confidence * 100)}%` : undefined, ms: r.ms, shown: shown || undefined, onScreen: onScreen.split(' — ')[0] || undefined });
      }
      catch (err) { outcome['pneuma.error'] = String(err.message || err).slice(0, 80); setAIStatus(`AI error (${k}): ${err.message.slice(0, 110)}`, true); showProblem(err, 'The AI didn’t answer', { key: 'ai', kind: 'warn' }); }
    }));
  } finally {
    endCheck(check, outcome);
    ai.inFlight--;
    if (ai.queue.length) runAI(ai.queue.shift());
  }
}

/** returns the label of the verse it put on screen, if it did */
function handleAIResult(r, seq, engineKey, win = null, check = null) {
    let shown = null;
    if (r && !r.skipped) {
      const tag = (c) => (c >= AUTO_AT ? 'high' : c >= LIST_AT ? 'low' : null);
      const items = [];
      // books the preacher actually named (in the AI's cleaned-up reading of his words)
      const named = new Set(detectReferences(r.meant || '').filter((x) => !x.passing).map((x) => x.ref.book));
      // books he only listed in passing ("Leviticus 4, 5, 6 on to 21"): the AI may still tidy that into "Leviticus 4:6"
      const passing = new Set(win ? detectReferences(win.latest).filter((x) => x.passing).map((x) => x.ref.book) : []);
      // several verses in one stretch of speech: newest first, so the last one mentioned is what goes on screen
      // "next…": the console already stepped; a late "next verse" from the AI would step a second time
      const live = liveVerse(), saidNext = win && new RegExp(NEXT_WORD.source, 'i').test(win.latest.split(/\s+/).slice(-12).join(' '));
      const reading = win && readingLive(win.latest.split(/\s+/).slice(-15).join(' '));
      for (const v of [...(r.verses || (r.verse ? [r.verse] : []))].reverse()) {
        if (saidNext && live && v.ref.book === live.book && v.ref.ch === live.ch && v.ref.v1 >= live.v1 && v.ref.v1 <= (live.v2 || live.v1) + 2) continue;
        v.ref = fixJohn(v.ref, r.meant || '');
        // a verse in the passage being preached is likely: 45% is enough to show it
        const home = (x) => x && x.book === v.ref.book && x.ch === v.ref.ch;
        if (passing.has(v.ref.book)) continue; // "Leviticus 4, 5, 6 on to 21": a survey, nothing to show
        // the lower bar is for where he is reading: a few verses either side of the one on screen. Elsewhere in the
        // chapter, shared words are enough for a weak pick (Hebrews 10:11 at 53% because he said "take away sins"
        // while preaching 10:4) — those need the full 60% like any other verse.
        const near = !live || !home(live) || (v.ref.v1 >= live.v1 - 3 && v.ref.v1 <= (live.v2 || live.v1) + 3);
        const inPassage = (home(state.ctx) || home(activeCue())) && near;
        let c = inPassage && v.confidence >= HOME_AT ? 'high' : tag(v.confidence);
        if (!c) continue;
        let waited = c === 'low' ? `needs ${Math.round((inPassage ? HOME_AT : AUTO_AT) * 100)}%` : '';
        // Jev and the judge on this computer only match words; they can't tell he announced another book, so a borderline cross-book pick waits
        // in the list — but once it's this sure (quoting-ness × choice already folds both in), trust it like any other.
        if (v.confidence < (CROSS_BOOK_AT[engineKey] || 0) && state.ctx && v.ref.book !== state.ctx.book && v.ref.book !== activeCue()?.book) {
          if (c === 'high') waited = `another book, needs ${Math.round(CROSS_BOOK_AT[engineKey] * 100)}%`;
          c = 'low';
        }
        if (reading && !insideLive(v.ref)) { if (c === 'high') waited = 'he’s reading the verse on screen'; c = 'low'; } // suggest, don't replace it
        items.push({ kind: 'verse', ref: v.ref, confidence: c, waited, anchor: named.has(v.ref.book) || activeCue()?.book === v.ref.book, heard: `AI ${Math.round(v.confidence * 100)}%`, by: 'AI', engine: r.engine, aiConfidence: v.confidence });
      }
      // "here kai means even": the AI heard which meaning he gave the word on screen
      if (r.word && tag(r.word.confidence) && liveVerse() && verseHas(liveVerse(), r.word.id)) {
        // a word of the verse on screen: whether he is explaining it is the word reader's call (wordSwapCheck),
        // which reads him for exactly that; this answer only lists it and wakes the reader
        items.push({ kind: 'strongs', id: r.word.id, confidence: 'low', why: `AI ${Math.round(r.word.confidence * 100)}%`, waited: 'the word reader decides' });
        wakeWordReader();
      } else if (r.word && tag(r.word.confidence)) {
        const study = win ? wordStudyCue(win.latest, r.word.id) : { ok: true };
        // no word study in what he said ("in the context of the Hebrews…" is the book, not the language): it stays
        // off screen, and a word from the wrong testament (a Hebrew word for a verse of Hebrews) isn't shown at all
        if (study.ok) items.push({ kind: 'strongs', id: r.word.id, confidence: tag(r.word.confidence), why: `AI ${Math.round(r.word.confidence * 100)}%` });
        else if (!study.wrongLang) items.push({ kind: 'strongs', id: r.word.id, confidence: 'low', why: `AI ${Math.round(r.word.confidence * 100)}%`, waited: 'he didn’t mention Hebrew or Greek' });
      }
      // a late answer about older speech must not replace something newer on screen — but Jev and Gemini
      // share the same seq (they're answering the same utterance), so a tie must still be allowed to project,
      // or whichever of the two happens to resolve first permanently locks out the other's answer.
      const fresh = ingest(items, { allowAuto: seq >= ai.lastProjectedSeq && Date.now() >= (ai.holdUntil || 0), onProject: (it) => {
        ai.lastProjectedSeq = Math.max(ai.lastProjectedSeq, seq);
        shown = it?.kind === 'verse' ? refLabel(it.ref) : it?.id || 'word';
        traceStep(check, 'pneuma.screen', `on screen: ${shown}`, Date.now(), Date.now());
      } });
      if (fresh.length) addAILine(r.meant, fresh);
      setAIStatus(`${r.engine} · ${(r.ms / 1000).toFixed(1)}s${fresh.length ? ' · found ' + fresh.map(itemKey).join(', ') : ''}`);
      if (r.fallbackReason && !ai.warnedFallback) {
        ai.warnedFallback = true;
        notify('warn', 'Jev isn’t answering', `Using ${r.engine} instead for now.`, { key: 'jev', detail: r.fallbackReason });
      }
    }
    return shown;
}

// A finished sentence: rules first (instant), then the AI on the last ~30 words
function onFinal(text, { soft = false } = {}) {
  finalText = text;
  try {
    // references he said first: a quote check must know he just named a verse in these same words
    const found = handleText(`${tail} ${text}`, { fresh: text, open: soft });
    followAlong(text);
    quickQuote(text);
    openingWords(text);
    addFinal(text, found, { soft });
  } finally { finalText = null; }
  tail = `${tail} ${text}`.trim().split(/\s+/).slice(-8).join(' '); // across short pieces: "so that we come back to the | verse 9"
  ai.finals.push(text);
  ai.finals = ai.finals.slice(-12);
  record.line(text);
  ai.words += countWords(text);
  ai.heardWords = ai.words;
  nextCommand(text, ai.words - countWords(text));
  wordSwapCheck();
  translationCheck();
  followSermon(text);
  meaningCheck('', { final: true });
  songFollow('');
  songHunt();
  // the end of the piece: check whatever the mid-speech checks haven't covered yet
  // a real end of sentence is checked once 4+ new words are in; a piece cut mid-speech (soft) on the usual ~10-word step
  if (ai.words - ai.checkedAt >= (soft ? AI_STEP : 4) || ai.words < AI_STEP) { ai.checkedAt = ai.words; scheduleAI(aiWindow(), { final: true }); }
}
// Mid-speech: check every ~10 new words, so each quote in a long paragraph gets looked at while it's being said.
// These checks are queued, never dropped: skipping one could skip a whole quote.
function onInterimForAI(text) {
  const total = ai.words + countWords(text);
  if (total - ai.checkedAt >= AI_STEP) { ai.checkedAt = total; scheduleAI(aiWindow(text), { final: true }); }
}
const countWords = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

/* ---------------- thinking ahead + meaning search ---------------- */
// A good operator is instant because the verse is already in their head before the pastor finishes: they follow the
// argument and know where he's going. Pneuma does the same in two parts:
//  - ahead: every ~20s, in the background, an AI reads the sermon so far and writes down his point and the verses he
//    is likely to bring up next; with the next verses of the passage and the verses linked to the one on screen
//    (the Bible's own cross references) they make the "ready" list, waiting on this laptop.
//  - meaning search: every few words, what he just said is searched against every verse's KJV words, its plain
//    meaning and the ways preachers say it (data/meanings.json), on this laptop in milliseconds: "Paul said he
//    delights in reproach" finds 2 Corinthians 12:10 ("I take pleasure in … reproaches"). A ready verse goes up on a
//    good match; an unexpected one needs a much stronger, clearer match.
// Thresholds come from replaying a full recorded sermon (scores are the search's own: ordinary talk stays under ~25).
const ahead = { sermon: [], point: '', expected: new Map(), hits: [], busy: false, at: 0, wordsAt: 0, words: 0, mWordsAt: 0 };
const AHEAD_MS = 20000, AHEAD_WORDS = 25, EXPECTED_MS = 4 * 60000;
const READY_AT = 15;    // a ready verse matched this well (and well ahead of the rest) → on screen
const CUED_AT = 30;     // any verse this strong, with a "he's quoting" cue → on screen
const SURE_AT = 40;     // …this strong, even without one (he's reading it out)
const CLEAR = 1.6;      // the top verse must beat the next one by this much
const NAMED_AT = 15, NAMED_CLEAR = 1.9; // a paraphrase is short: a weaker match is enough when he says who said it
                                        // ("Paul said he delights in reproach") and nothing else comes close
const MEANING_LIST_AT = 20; // → Detected, for the operator to choose
const QUOTE = /\b(paul|david|jesus|christ|moses|peter|john|james|solomon|isaiah|jeremiah|job|abraham|joshua|god|the lord|the bible|scripture|the word)\s+(will\s+|would\s+|also\s+)?(said|says|say|saith|wrote|writes|tells us|told us)\b|\bit is written\b|\baccording to\b/i;
const CUE = /\b(bible|scripture|written|says?|said|saith|verse|according|remember|paul|david|jesus|christ|moses|peter|john|solomon|isaiah|jeremiah|job|abraham|joshua|lord|god)\b/i;

function followSermon(text) {
  const w = text.split(/\s+/).filter(Boolean);
  ahead.sermon.push(...w);
  ahead.sermon = ahead.sermon.slice(-1500);
  ahead.words += w.length;
  thinkAhead();
}
// shown verses this sermon, newest last (the AI shouldn't keep expecting what's been read)
const shownLabels = () => [...state.shown.keys()].slice(-12).join(', ');
async function thinkAhead({ soon = false } = {}) {
  if (ahead.busy || !aiOn() || ['off', 'local'].includes($('engine').value)) return; // it asks the AI online
  const since = Date.now() - ahead.at;
  if (!(since >= AHEAD_MS || (soon && since >= 6000)) || ahead.words - ahead.wordsAt < (soon ? 5 : AHEAD_WORDS)) return;
  ahead.busy = true; ahead.at = Date.now(); ahead.wordsAt = ahead.words;
  try {
    const r = await anticipate({ sermon: ahead.sermon.join(' '), passage: aiWindow().passage, onScreen: liveLabel(), shown: shownLabels(), operator: operatorNotes() });
    ahead.point = r.point;
    const now = Date.now();
    for (const [id, x] of ahead.expected) if (now - x.at > EXPECTED_MS) ahead.expected.delete(id);
    const fresh = new Map(r.refs.map((ref) => [verseId(ref.book, ref.ch, ref.v1), { at: now }])); // newest first
    for (const [id, x] of ahead.expected) if (!fresh.has(id)) fresh.set(id, x);
    ahead.expected = new Map([...fresh].slice(0, 30));
    $('aheadPoint').innerHTML = r.point ? `<b>Following:</b> ${esc(r.point)}` : '';
  } catch (err) { console.warn('think-ahead:', err.message); }
  finally { ahead.busy = false; }
}
/** verse ids waiting on the laptop, with why each one is there */
function readyList() {
  const ready = new Map();
  for (const id of ahead.expected.keys()) ready.set(id, 'expected');
  const live = liveVerse();
  if (live) {
    const end = live.v2 || live.v1;
    for (let v = end + 1; v <= Math.min(end + 3, verseCount(live.book, live.ch)); v++) ready.set(verseId(live.book, live.ch, v), 'next verse');
    for (let v = live.v1; v <= end; v++) for (const x of xrefsOf(live.book, live.ch, v).slice(0, 8)) if (!ready.has(x.id)) ready.set(x.id, 'linked');
  }
  return ready;
}
// He's reading the verse that's on screen ("through this man is preached unto you…" with Acts 10:43 up): those
// words also fit look-alikes (Acts 13:38 says nearly the same), but nothing replaces the verse he's reading.
/** the Greek/Hebrew words of a passage as he'd say them ("aphesis"), plus the famous ones, for the listener to expect */
function originalWords(ref) {
  const out = [];
  for (let v = ref.v1 || 1; v <= Math.min(ref.v2 || ref.v1 || 1, (ref.v1 || 1) + 5); v++) {
    for (const x of verseWords(ref.book, ref.ch, v)) {
      const e = x.id && strongsEntry(x.id);
      const said = e?.x && e.x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z ]/g, '').trim();
      if (said && said.length >= 4) out.push(said.toLowerCase());
    }
  }
  return [...new Set(out)].slice(0, 60);
}
/** Pneuma's own listener compares what it hears with these by sound: the words behind the verse, and the famous ones */
function giveOriginals(ref) {
  if (!pro?.setOriginals) return;
  const by = new Map(), plain = new Set();
  for (let v = ref?.v1 || 1; ref && v <= Math.min(ref.v2 || ref.v1 || 1, (ref.v1 || 1) + 5); v++) {
    for (const x of verseWords(ref.book, ref.ch, v)) {
      const en = x.w.toLowerCase(), say = x.id && sayable(x.id, strongsEntry(x.id)?.x);
      plain.add(en);
      if (!say || say.length < 3) continue;
      if (!by.has(say)) by.set(say, { say, en: [], lang: x.id[0] });
      by.get(say).en.push(en);
    }
  }
  for (const [say, ids] of Object.entries(FAMOUS)) if (ids.length && !by.has(say)) by.set(say, { say, en: [], lang: ids[0][0], famous: true });
  pro.setOriginals([...by.values()], plain);
}
// The verses he may be reading right now: the one on screen (in the KJV and in the version shown) and the one his last
// words begin, each with the verse after it. Pneuma's own listener puts misheard words right from them (js/reading.js).
const reading = { key: '', opening: null };
function giveReading() {
  if (!pro?.setReading) return;
  const live = liveVerse(), refs = [live, reading.opening].filter(Boolean);
  const shown = live && shownPayload?.type === 'verse' && shownPayload.translation && shownPayload.translation !== 'KJV' ? shownPayload : null;
  const key = refs.map(refLabel).join('|') + (shown ? shown.label + shown.translation : '');
  if (key === reading.key && reading.pro === pro) return;
  Object.assign(reading, { key, pro });
  const texts = refs.map((r) => {
    const out = [], from = r.v1 || 1;
    for (let v = from; v <= Math.min((r.v2 || from) + 1, from + 6, verseCount(r.book, r.ch)); v++) out.push(verseText(r.book, r.ch, v));
    return out;
  });
  if (shown) texts.push(shown.verses.map((x) => x.t));
  pro.setReading(texts.map(passage));
}
// A word was put right from the verse: kept in the service's record with what was heard, and changed in the transcript
// if it had already turned white.
function verseFixed({ heard, text, late, before, after, again }) {
  record.event('misheard', { heard, text, before, by: again ? 'heard again once he had finished' : `the verse he is reading (${[...new Set([liveVerse(), reading.opening].filter(Boolean).map(refLabel))].join(' or ')})` });
  if (!late) return;
  // found by the words around it, so another "work" nearby isn't touched
  const old = heard.split(/\s+/), lead = before.split(/\s+/).filter(Boolean).slice(-2);
  // (a reference just before it may be written differently now: "John 19." → "John 1:9.")
  const leads = [lead, lead.map((w) => refs.written.get(w) ?? w)];
  if (leads[1].join(' ') === leads[0].join(' ')) leads.pop();
  for (const l of leads) {
    record.fixLine(l, old, text);
    const now = swapAcross(ai.finals, l, old, text);
    if (now) ai.finals = now;
    if (fixWhite(l, old, text, after)) break;
  }
}
// the last place in the newest paragraphs where these words stand after those (marks between them don't count)
function fixWhite(lead, heard, text, after) {
  const ps = [...transcript.children].filter((p) => p.tagName === 'P' && !p.matches('.interim, .muted, .up, .ai')).slice(-40), words = [];
  for (const p of ps) {
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('.mark, .ts, time, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    while (walk.nextNode()) for (const m of walk.currentNode.data.matchAll(/\S+/g)) words.push({ node: walk.currentNode, at: m.index, w: m[0] });
  }
  const find = [...lead, ...heard, ...(after ? [after] : [])];
  for (let i = words.length - lead.length - heard.length; i >= 0; i--) {
    if (!find.every((h, k) => (words[i + k]?.w ?? h) === h)) continue; // (the word after may still be grey)
    for (let k = heard.length - 1; k >= 0; k--) { const x = words[i + lead.length + k]; x.node.replaceData(x.at, x.w.length, k ? '' : text); }
    return true;
  }
  return false;
}
/** "remission" is one of the English words of the verse(s) on screen */
function verseHasWord(live, word) {
  const re = new RegExp(`\\b${word.toLowerCase()}\\b`, 'i');
  for (let v = live.v1; v <= (live.v2 || live.v1); v++) if (re.test(verseText(live.book, live.ch, v))) return true;
  return false;
}
function readingLive(said) {
  const live = liveVerse();
  if (!live) return false;
  const verse = new Set();
  for (let v = live.v1; v <= (live.v2 || live.v1); v++) spokenTokens(verseText(live.book, live.ch, v)).forEach((t) => verse.add(t));
  const heard = spokenTokens(said);
  let hits = 0;
  for (const t of heard) if (verse.has(t)) hits++;
  return hits >= 3 && hits / heard.size >= 0.4;
}
// stemmed words he's said 6+ times in the last ~600 words
const THEME_WORDS = 600, THEME_MIN = 6;
let themeCache = { at: -1, set: new Set() };
function themeWords() {
  if (ahead.words - themeCache.at < 20 && themeCache.at >= 0) return themeCache.set;
  const n = new Map();
  for (const w of ahead.sermon.slice(-THEME_WORDS)) { const t = [...spokenTokens(w)][0]; if (t) n.set(t, (n.get(t) || 0) + 1); }
  themeCache = { at: ahead.words, set: new Set([...n].filter(([, c]) => c >= THEME_MIN).map(([t]) => t)) };
  return themeCache.set;
}
function meaningCheck(text, { final = false } = {}) {
  if (!meaningIndexReady() || !$('auto').checked) return;
  const total = ai.words + (final ? 0 : countWords(text));
  if (!final && total - ahead.mWordsAt < 3) return;
  ahead.mWordsAt = total;
  // only what he said since the screen last changed: the tail of the old quote mustn't bring the old verse back
  const words = `${ai.finals.slice(final ? -2 : -1).join(' ')} ${text}`.split(/\s+/).filter(Boolean).slice(-Math.min(18, Math.max(0, total - ai.projWords)));
  if (words.length < 5) return;
  // the sermon's theme words ("forgiveness", "sins" all through a sermon on forgiveness) say nothing about WHICH
  // verse: left out, every forgiveness verse would match whenever he explains his point (Colossians 1:14 three times)
  const theme = themeWords();
  const said = words.filter((w) => { const t = [...spokenTokens(w)][0]; return !t || !theme.has(t); }).join(' ');
  if (said.split(' ').length < 4) return;
  const spoken = words.join(' ');
  if (readingLive(spoken)) return;
  const refs = detectReferences(spoken);
  if (refs.some((x) => x.passing)) return; // a survey of books, not a quote
  const ready = readyList();
  // he named the book ("Psalm 23, he leads me…"): its verses win over look-alikes elsewhere; so do the verses of the
  // chapter being preached ("I shall not want, he makes me lie down" with Psalm 23 up is Psalm 23, not Ezekiel 34)
  const named = new Set(refs.map((x) => x.ref.book));
  const home = state.ctx;
  const boost = (h) => (named.has(h.book) ? 1.5 : 1) * (home && h.book === home.book && h.ch === home.ch ? 1.3 : 1);
  const hits = searchMeaningText(said, 12).map((h) => ({ ...h, id: verseId(h.book, h.ch, h.v), score: h.score * boost(h) }))
    .sort((a, b) => b.score - a.score);
  ahead.hits = hits.filter((h) => h.score >= MEANING_LIST_AT * 0.75).slice(0, 5).map((h) => ({ ref: refOfId(h.id), score: h.score }));
  const [a, b] = hits;
  if (!a) return;
  // while he's in a chapter, a verse from elsewhere must clearly beat that chapter's best match to go up by itself
  const inHome = (h) => home && h.book === home.book && h.ch === home.ch;
  const homeBest = hits.find(inHome);
  const clear = (!b || a.score >= b.score * CLEAR) && (inHome(a) || !homeBest || a.score >= homeBest.score * 2);
  // a weak ready match (under 20) only from a book he has been in this sermon: "your sins are forgiven you" put
  // Luke 6:37 up at 15 in the middle of 1 John (1 John 3:5 at 16, the right one, still goes up)
  const preached = (h) => h.score >= READY_AT + 5 || state.recentBooks.some((x) => x.book === h.book) || state.ctx?.book === h.book;
  const readyHit = hits.slice(0, 3).find((h) => ready.has(h.id) && h.score >= READY_AT && preached(h) && hits.every((x) => x === h || h.score >= x.score * 1.25));
  let item = null;
  if (readyHit) item = { ref: refOfId(readyHit.id), confidence: 'high', heard: `${ready.get(readyHit.id)} · meaning ${Math.round(readyHit.score)}` };
  else if ((clear && (a.score >= SURE_AT || (a.score >= CUED_AT && CUE.test(spoken))))
    || ((!b || a.score >= b.score * NAMED_CLEAR) && clear && a.score >= NAMED_AT && QUOTE.test(spoken))) item = { ref: refOfId(a.id), confidence: 'high', heard: `meaning ${Math.round(a.score)}` };
  else if (clear && a.score >= MEANING_LIST_AT) item = { ref: refOfId(a.id), confidence: 'low', heard: `meaning ${Math.round(a.score)}` };
  if (!item) return;
  item.ref = fixJohn(item.ref, spoken);
  // A matching score says his words are close to a verse's words; whether he is quoting it ("the Bible says so many
  // glorious things about Job" is not Psalm 87:3) takes reading him, which is the AI's job (it is offered these same
  // matches). So the meaning check never puts a verse up itself: a clear match goes to Detected for the operator and
  // asks the AI to read his words now, instead of waiting for the next check.
  const strong = item.confidence === 'high';
  // These matches are of words (the verse's own and its description's), and one rare word can be enough: the verse is
  // listed only if its meaning is near what he said too.
  const score = Math.round((readyHit || a).score), id = verseId(item.ref.book, item.ref.ch, item.ref.v1);
  meaningOfVerses([words.slice(-12).join(' '), spoken], [id]).then((sims) => {
    const near = sims ? Math.max(...sims.map(([s]) => s)) : 0, listed = near >= MEANS;
    record.event('meaning', { verse: refLabel(item.ref), score, near, expected: readyHit ? true : undefined, did: `${listed ? 'listed' : 'not listed: another meaning'}${strong ? ', AI asked now' : ''}` });
    if (listed) ingest([{ kind: 'verse', ...item, confidence: 'low' }]);
  });
  if (strong && total > ai.checkedAt) { ai.checkedAt = total; scheduleAI(aiWindow(final ? '' : text), { final: true }); }
}

function project(it, { auto = false } = {}) {
  const why = auto ? { by: it.by || (/^AI /.test(it.heard || '') ? 'AI' : /meaning/.test(it.heard || '') ? 'meaning check' : 'he named it'),
    engine: it.engine, confidence: it.aiConfidence ?? it.confidence, heard: it.heard || it.why, evidence: it.evidence } : { by: 'operator', did: 'picked from Detected' };
  // telemetry: a verse that went up by itself without the AI (a reference he named, the meaning check, "next verse")
  if (auto && !/^AI /.test(it.heard || '')) verseShown(lastHeard, { 'pneuma.verse': it.kind === 'verse' ? refLabel(it.ref) : it.id || '', 'pneuma.session': currentRecord()?.id || '',
    'pneuma.by': /meaning/.test(it.heard || '') ? 'meaning check' : /opening words/.test(it.heard || '') ? 'opening words' : /next|previous/i.test(it.heard || '') ? 'next verse' : 'reference he named' });
  // the operator chose something: give them the screen for a while, even if the system thinks it heard better
  if (!auto) ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS;
  // whatever goes up (by him, the AI, or the operator's click) counts as shown: heard again later it never comes back
  // by itself (only a pick that was held back and never shown gets another chance, see ingest)
  { const k = itemKey(it), r = state.recent.get(k); if (r) r.shown = true; else state.recent.set(k, { at: Date.now(), confidence: 'high', shown: true }); }
  // a version the pastor asked for is temporary: a verse said in the same breath uses it, and so does the rest of the
  // passage he is reading in it; a verse elsewhere goes back to KJV. (Dec 2026: "NIV says what?" on Philippians 3:12,
  // then 3:14 came up in KJV; "No. Go back to the NIV", and the next verse dropped it again.)
  if (auto && it.kind === 'verse' && version.temp) {
    const h = version.home, same = h && h.book === it.ref.book && h.ch === it.ref.ch;
    if (Date.now() - version.askedAt <= 8000) version.home = { book: it.ref.book, ch: it.ref.ch };
    else if (!same || Date.now() - version.askedAt > TEMP_VERSION_MS) setVersion(version.base, { reshow: false });
  }
  // the word study already on screen: nothing changes (rebuilding it would drop the English he gave the word)
  if (it.kind === 'strongs' && state.live?.type === 'wordverse' && state.word?.id === it.id && !it.asCard) return true;
  if (it.kind === 'strongs' && wordMode.inVerse && !it.asCard) {
    const base = liveVerse();
    if (base && verseHas(base, it.id)) {
      const r = showWord(base, it.id, { said: it.said || ai.finals.slice(-2).join(' '), why });
      addProjectLine(it, auto, '');
      return r;
    }
  }
  if (it.kind === 'strongs') lastWordBase = liveVerse() || lastWordBase;
  const before = state.live && !state.blank ? (isVerseLike(state.live) ? refLabel(liveVerse()) : state.live.id || state.live.label || '') : '';
  // Which chapter "verse 5" means afterwards: the one he called ("come to Hebrews chapter 10", "Hebrews 10:4") or the
  // operator put up. A verse he quoted from memory or the AI/meaning search recognised (1 John 3:5 recalled in the
  // middle of Hebrews 10) is a reference, not where his Bible is open: "verse 10" after it is still Hebrews 10:10.
  const anchor = !auto || 'again' in it || it.anchor === true;
  show(it.kind === 'verse' ? versePayload(it.ref) : strongsPayload(it.id), anchor, why);
  if (auto && it.kind === 'verse') biblePane?.follow(it.ref); // "next verse" and the like: the Bible keeps up
  // Whatever goes up — said, quoted, "next", or the operator's click — an AI answer about the words before it
  // must not pull the screen back to an older verse (that's the "it showed the right verse, then switched back").
  if (!/^AI\b/.test(it.heard || '')) ai.lastProjectedSeq = Math.max(ai.lastProjectedSeq, ai.seq + 1);
  // he named this verse himself: for a few seconds the AI, still reading the words around it ("we come back to the
  // verse 9… go to the verse 5"), may only suggest, not replace it
  const named = auto && it.kind === 'verse' && 'again' in it; // ('again': only references he said carry it)
  ai.holdUntil = named ? Date.now() + SPOKEN_HOLD_MS : 0;
  if (named) ai.namedAt = finalText !== null ? ai.words + countWords(finalText) : ai.heardWords;
  else if (!auto) ai.namedAt = -1e9; // the operator chose: no hold
  ai.projWords = ai.heardWords; // the meaning and quote checks start afresh from here
  if (it.kind === 'verse') for (const w of refs.waiting.slice()) if (w.hit.options.some((o) => sameVerse(o, it.ref))) refIs(w, it.ref, auto ? `it went up: ${it.heard || 'he said it'}` : 'you put it up');
  if (it.kind === 'verse') { pro?.setKeyterms?.(originalWords(it.ref)); giveOriginals(it.ref); giveReading(); }
  addProjectLine(it, auto, before);
}
// "▶ 1 John 2:12 · he said it" in the transcript, right where it happened: which verse went up, and why
function projectReason(it, auto) {
  if (!auto) return 'you put it up';
  if (it.kind === 'strongs') return `word study: ${strongsEntry(it.id)?.x || it.id}${it.why ? ` (${it.why})` : ''}`;
  const h = it.heard || it.why || '';
  if (h === 'next') return 'he said “next”';
  if (h === 'quoted') return 'he quoted it word for word';
  if (h === 'opening words') return 'he began to say it';
  if (h === 'reading on') return 'he read on';
  if (/^AI\b/.test(h)) return `AI understood it (${h.replace(/^AI\s*/, '')} sure)`;
  if (/meaning/.test(h)) return `matched what he said (${h})`;
  return `he said “${h}”`;
}
function addProjectLine(it, auto, before) {
  const label = it.kind === 'verse' ? refLabel(it.ref) : it.id, why = projectReason(it, auto);
  placeMark(markChip({ kind: 'up', label, why: why[0].toUpperCase() + why.slice(1), was: before && before !== label ? before : '', it }), 'up', it.heard);
}
// A mark in the transcript is one small chip at the word where it happened: up = went on screen, ai = the AI found
// it, heard = left in Detected. It says only what it is; the rest (why, the words, what was up before) is on the
// chip for the card that opens over it (js/view.js).
function markChip({ kind, label, why = '', was = '', words = '', it = null }) {
  const go = it && (it.kind === 'verse' ? { ref: it.ref } : { id: it.id });
  try { words ||= it?.kind === 'verse' ? versePayload(it.ref).verses.map((v) => v.t).join(' ') : it ? strongsPayload(it.id)?.g || '' : ''; } catch {}
  const at = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const data = Object.entries({ label, why, was, words, at, go: go ? JSON.stringify(go) : '' }).filter(([, v]) => v).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  return `<button type="button" class="mk ${kind}"${data}><span class="proj-tag">${kind === 'up' ? 'ON SCREEN' : ''}</span> <b>${esc(label)}</b></button>`;
}
function addAILine(meant, items) {
  const why = meant ? `The AI took it as “${meant}”` : 'The AI found it';
  for (const it of items) placeMark(markChip({ kind: 'ai', label: it.kind === 'verse' ? refLabel(it.ref) : it.id, why, it }), 'ai');
}
// one chip for one verse in a sentence: where it went on screen, the AI finding it as well says nothing new
function oneEach(marks) {
  const name = (m) => m.html.match(/data-label="([^"]*)"/)?.[1], up = new Set(marks.filter((m) => m.cls === 'up').map(name)), seen = new Set();
  return marks.filter((m) => { if (m.cls === 'up') return true; const n = name(m); if (up.has(n) || seen.has(n)) return false; seen.add(n); return true; });
}
// the time beside a paragraph, once a minute
function stampTime(p) {
  const t = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[ap]m$/i, '');
  if ([...transcript.querySelectorAll('p[data-t]')].at(-1)?.dataset.t !== t) p.dataset.t = t;
}
// a transcript kept from before the chips: its long lines become chips too
function tidyMarks() {
  for (const el of transcript.querySelectorAll('.proj-line, .ai-line')) {
    if (el.querySelector('.mk')) continue;
    const up = el.classList.contains('proj-line'), was = el.querySelector('.proj-was')?.textContent.replace(/^\(was |\)$/g, '') || '';
    el.querySelectorAll('.badge, .proj-was').forEach((x) => x.remove());
    const label = (up ? el.querySelector('b')?.textContent : el.querySelector('mark')?.textContent.replace(/^→\s*/, '').trim()) || '';
    if (!label) { el.remove(); continue; }
    const why = up ? el.textContent.split(' · ').slice(1).join(' · ').trim() : 'The AI found it';
    el.className = `${el.tagName === 'SPAN' ? 'mark ' : ''}${up ? 'up' : 'ai'}`;
    el.innerHTML = markChip({ kind: up ? 'up' : 'ai', label, why: why && why[0].toUpperCase() + why.slice(1), was });
  }
  for (const m of transcript.querySelectorAll('mark')) m.outerHTML = m.textContent.replace(/^listed:\s*/, '').split(', ').map((label) => `<span class="mark">${markChip({ kind: 'heard', label, why: 'Heard, and waiting in Detected' })}</span>`).join(' ');
  joinMarks();
}
// chips kept on lines of their own go back to the end of the line before them
function joinMarks() {
  for (const el of [...transcript.querySelectorAll(':scope > .up, :scope > .ai')]) {
    const prev = el.previousElementSibling;
    if (!prev || prev.matches('.empty, .interim')) continue;
    prev.insertAdjacentHTML('beforeend', ` <span class="mark ${el.className}">${el.innerHTML}</span>`);
    el.remove();
  }
}
// "Show again" on a chip's card
addEventListener('pneuma-put', (e) => { const g = e.detail; noteOperator(`put up ${g.id || refLabel(g.ref)} from the transcript (screen had ${liveName()})`); project(g.id ? { kind: 'strongs', id: g.id } : { kind: 'verse', ref: g.ref, anchor: true }); });

// Marks (what went on screen, what the AI found) sit inside the transcript at the word where it happened. While he's
// mid-sentence the words are still grey, so the mark waits and is written into the sentence when it's finished.
const pendingMarks = [];
let finalText = null; // the finished sentence being processed right now (its marks are placed by the words they name)
function placeMark(html, cls, heard = '') {
  let pos = ai.heardWords;
  if (finalText !== null && heard) {
    const at = wordIndexOf(finalText, heard);
    if (at >= 0) pos = ai.words + at;
    else pos = ai.words + countWords(finalText);
  } else if (finalText !== null && pos <= ai.words) pos = ai.words + countWords(finalText);
  const live = finalText !== null || (interimEl && interimEl.textContent.trim());
  if (live) { pendingMarks.push({ pos, html, cls, at: Date.now() }); return; }
  const p = document.createElement('p');
  p.className = cls;
  p.innerHTML = html;
  transcript.insertBefore(p, interimEl?.parentNode === transcript ? interimEl : null);
  joinMarks();
  while (transcript.children.length > 200) transcript.firstChild.remove();
  scrollTranscript();
}
// the word (count from the start of text) just after which `heard` ("1 john 1:9") was said, last occurrence; -1 if not found
function wordIndexOf(text, heard) {
  const words = text.split(/\s+/).filter(Boolean), n = heard.split(' ').length;
  for (let i = words.length - 1; i >= 0; i--) {
    for (let k = 1; k <= n + 3 && i - k + 1 >= 0; k++) {
      const from = i - k + 1;
      if (!normalize(words.slice(from, i + 1).join(' ')).includes(heard)) continue;
      while (i > from && normalize(words.slice(from, i).join(' ')).includes(heard)) i--;
      return i + 1;
    }
  }
  return -1;
}
// a finished sentence: the marks for its words go in where they happened
function sentenceHTML(text) {
  const words = text.split(/\s+/).filter(Boolean), start = ai.words, end = start + words.length;
  let here = pendingMarks.filter((m) => m.pos <= end || Date.now() - m.at > 60000).sort((a, b) => a.pos - b.pos);
  for (const m of here) pendingMarks.splice(pendingMarks.indexOf(m), 1);
  here = oneEach(here);
  let html = '', w = 0;
  for (const m of here) {
    const upto = Math.max(0, Math.min(words.length, m.pos - start));
    if (upto > w) { html += `${esc(words.slice(w, upto).join(' '))} `; w = upto; }
    html += `<span class="mark ${m.cls}">${m.html}</span> `;
  }
  return html + esc(words.slice(w).join(' '));
}

// the Detected cards read in the projector's version (KJV until that version's words arrive, or if it can't be reached)
const cardTexts = new Map(); // "NIV|John 3:16" → its words ('' while they're on the way)
let cardTextsIn = 0;
function cardWords(p) {
  const kjv = p.verses.map((v) => v.t).join(' ');
  if (version.key === 'KJV') return kjv;
  const k = `${version.key}|${p.label}`;
  if (!cardTexts.has(k)) {
    cardTexts.set(k, '');
    inVersion(p, version.key).then((v) => {
      if (!v) { cardTexts.delete(k); return; }
      cardTexts.set(k, v.verses.map((x) => x.t).join(' '));
      cardTextsIn++;
      renderQueue();
    }).catch(() => setTimeout(() => cardTexts.delete(k), 30000)); // try again later
  }
  return cardTexts.get(k) || kjv;
}
function cardHTML(it, i) {
  const liveKey = state.live && (state.live.type === 'verse' ? refLabel(state.live.ref) : state.live.id);
  const live = !state.blank && liveKey && (it.kind === 'verse' ? refLabel(versePayload(it.ref).ref) === liveKey : it.id === liveKey);
  const badge = it.confidence ? `<span class="badge ${it.confidence}">${it.confidence}</span>` : '';
  const liveTag = live ? '<span class="live-tag">LIVE</span>' : '';
  const key = esc(it.key ?? itemKey(it));
  if (it.kind === 'verse') {
    const p = versePayload(it.ref);
    const meta = it.heard ? `heard “${it.heard}”` : '';
    const wait = it.waited && !live && !state.recent.get(it.key ?? itemKey(it))?.shown ? `<span class="waited" data-tip-all title="Waited: ${esc(it.waited)}">⏸</span>` : '';
    const tip = [meta, it.waited && wait ? `waited: ${it.waited}` : ''].filter(Boolean).join(' · ');
    return `<div class="card k-verse ${live ? 'live' : ''}" data-i="${i}" data-key="${key}"${tip ? ` data-tip-all title="${esc(tip)}"` : ''}>
      <div class="top"><span class="chip">${icon('book', 13)}</span>
        <span class="title">${esc(it.ref.v1 ? p.label : `${BOOKS[it.ref.book]} ${it.ref.ch}`)}${badge}${wait}${liveTag}</span><span class="meta">${esc(meta)}</span></div>
      <div class="body">${esc(cardWords(p))}</div></div>`;
  }
  // Greek/Hebrew: the word, how it sounds and what it means in a few words; not the whole dictionary entry
  const e = strongsEntry(it.id), g = strongsPayload(it.id).g || e.d.split(/[;,]/)[0];
  const he = it.id[0] === 'H';
  return `<div class="card k-strongs word-card ${live ? 'live' : ''}" data-i="${i}" data-key="${key}"${it.why ? ` data-tip-all title="${esc(it.why)}"` : ''}>
    <div class="top"><span class="chip">${icon('translate', 13)}</span>
      <span class="title">${he ? 'Hebrew' : 'Greek'} · ${esc(it.id)}${badge}${liveTag}</span><span class="meta">${esc(it.why || '')}</span></div>
    <div class="wrow"><span class="lemma ${he ? 'he' : 'gr'}" dir="${he ? 'rtl' : 'ltr'}">${esc(e.l)}</span>
      <span class="wtxt"><i>${esc(e.x)}</i><b>${esc(g)}</b></span></div></div>`;
}

// The queue used to rewrite innerHTML on every call — several times per second while he talks —
// which restarted the card entry animation on every card (the "flashing"). Now the DOM is only
// touched when something visible actually changed, and existing cards are kept so only new ones animate.
let lastQueueSig = null;
function queueSig() {
  if (!state.items.length) return 'empty';
  const liveKey = state.blank ? 'blank' : state.live
    ? (state.live.type === 'verse' ? refLabel(state.live.ref) : state.live.id || state.live.label || state.live.type) : '';
  return `${state.items.map((it) => `${it.key}|${it.confidence}|${it.heard || it.why || ''}|${it.waited || ''}|${state.recent.get(it.key)?.shown ? 1 : 0}`).join('\n')}\n@${liveKey}\n${version.key}.${cardTextsIn}`;
}
function renderQueue() {
  const q = $('queue');
  const sig = queueSig();
  if (sig !== lastQueueSig) {
    lastQueueSig = sig;
    const st = q.scrollTop;
    if (!state.items.length) {
      if (q.dataset.empty !== '1') { q.innerHTML = EMPTY_QUEUE; q.dataset.empty = '1'; }
    } else {
      q.dataset.empty = '';
      const glide = flip(q, ':scope > .card'); // the others make room for a new one
      const existing = new Map();
      q.querySelectorAll('.card').forEach((el) => { if (el.dataset.key) existing.set(el.dataset.key, el); });
      // drop nodes from a previous version without keys (or duplicates, keeping the first)
      q.querySelectorAll('.card').forEach((el) => { if (!el.dataset.key) el.remove(); });
      const seen = new Set();
      state.items.forEach((it, i) => {
        const key = it.key ?? itemKey(it);
        if (seen.has(key)) return;
        seen.add(key);
        const html = cardHTML(it, i);
        // data-i is just the click index, not visible content: ignore it when deciding whether to update
        const norm = html.replace(/ data-i="[^"]*"/, '');
        let el = existing.get(key);
        if (el) {
          existing.delete(key);
          if (el._html !== norm) {
            const tmp = document.createElement('template');
            tmp.innerHTML = html.trim();
            const fresh = tmp.content.firstChild;
            if (fresh) { el.className = fresh.className; el.innerHTML = fresh.innerHTML; }
            el._html = norm;
          }
          el.dataset.i = String(i);
          if (el.dataset.key !== key) el.dataset.key = key;
        } else {
          const tmp = document.createElement('template');
          tmp.innerHTML = html.trim();
          el = tmp.content.firstChild;
          if (!el) return;
          el._html = norm;
          el.dataset.i = String(i);
          el.dataset.key = key;
        }
        if (el.parentNode !== q || q.children[i] !== el) q.insertBefore(el, q.children[i] || null);
      });
      for (const el of existing.values()) el.remove();
      glide();
    }
    q.scrollTop = st;
  }
  biblePane?.refresh(); // the verse on screen is marked in the Bible too
  renderSearch();
  saveSession();
}
$('queue').addEventListener('click', (e) => {
  const c = e.target.closest('.card');
  if (!c) return;
  const it = (c.dataset.key && state.items.find((x) => (x.key ?? itemKey(x)) === c.dataset.key)) || state.items[+c.dataset.i];
  noteOperator(`picked ${itemKey(it)} from Detected (screen had ${liveName()})`);
  project({ ...it, anchor: true }); // the operator chose it: that is the passage now
});

/* ---------------- transcript ---------------- */
const transcript = $('transcript');
let interimEl = null;
// final sentences bloom word by word (marks like ON SCREEN appear at once)
function streamWords(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (n.parentElement === root) nodes.push(n);
  }
  let i = 0;
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    n.textContent.split(/(\s+)/).forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
      const s = document.createElement('span');
      s.className = 'tw';
      s.style.setProperty('--i', Math.min(i++, 32));
      s.textContent = part;
      frag.appendChild(s);
    });
    n.replaceWith(frag);
  }
  // once they've landed, the words go back to being plain text: a sermon is thousands of words, and thousands of
  // animated boxes made scrolling the transcript crawl (and froze the page while it did)
  setTimeout(() => {
    if (!root.isConnected) return;
    root.querySelectorAll('.tw').forEach((w) => w.replaceWith(w.textContent));
    root.normalize();
  }, 32 * 12 + 600);
}
function addFinal(text, items, { soft = false } = {}) {
  transcript.querySelector('.muted')?.remove();
  let html = sentenceHTML(text);
  // the marks show what went on screen; after the sentence, only what was heard and left in the list (once each)
  const shownHere = new Set([...html.matchAll(/ON SCREEN<\/span> <b>([^<]+)<\/b>/g)].map((m) => m[1]));
  const label = (it) => (it.kind === 'verse' ? refLabel(it.ref) : it.id);
  items = items.filter((it, i) => !shownHere.has(label(it)) && !insideLive(it.ref || {}) && items.findIndex((x) => label(x) === label(it)) === i);
  for (const it of items) html += ` <span class="mark">${markChip({ kind: 'heard', label: label(it), why: 'Heard, and waiting in Detected', it })}</span>`;
  // pieces of one long sentence (taken as finished every few words) continue the same paragraph
  const last = (interimEl?.parentNode === transcript ? interimEl.previousElementSibling : transcript.lastElementChild);
  if (last?.classList.contains('open')) {
    const add = document.createElement('span');
    add.innerHTML = ` ${html}`;
    last.appendChild(add);
    streamWords(add);
    last.classList.toggle('open', soft);
    scrollTranscript();
    return;
  }
  const p = document.createElement('p');
  p.innerHTML = html;
  stampTime(p);
  if (soft) p.classList.add('open');
  streamWords(p);
  transcript.insertBefore(p, interimEl?.parentNode === transcript ? interimEl : null);
  while (transcript.children.length > 200) transcript.firstChild.remove();
  scrollTranscript();
}
// Shows what the AI understood (mishearings fixed) and what it found, right in the transcript
function setInterim(text) {
  // Clear empties the transcript, the grey line with it: a line that is no longer in the page is never written to
  if (interimEl?.parentNode !== transcript) { interimEl = document.createElement('p'); interimEl.className = 'interim'; transcript.appendChild(interimEl); }
  // grow the grey text: keep the settled prefix still, stream only the new tail
  const words = text.split(/\s+/).filter(Boolean);
  const prev = interimEl._words || [];
  let keep = 0;
  while (keep < prev.length && keep < words.length && prev[keep] === words[keep]) keep++;
  if (keep < prev.length) { // front trimmed (those words just turned white): only truly new words animate
    for (let d = 1; d < prev.length; d++) {
      let i = 0;
      while (d + i < prev.length && i < words.length && prev[d + i] === words[i]) i++;
      if (d + i === prev.length && i > keep) { keep = i; break; }
    }
  }
  if (keep !== prev.length || keep !== words.length) {
    interimEl.innerHTML = '';
    words.forEach((w, i) => {
      if (i) interimEl.appendChild(document.createTextNode(' '));
      const s = document.createElement('span');
      s.textContent = w;
      if (i >= keep) { s.className = 'tw fast'; s.style.setProperty('--i', Math.min(i - keep, 8)); }
      interimEl.appendChild(s);
    });
    interimEl._words = words;
  }
  scrollTranscript();
}
// Follow the newest words unless the operator scrolled up to read back. Only their own scrolling counts (wheel,
// finger, scrollbar, keys): the view also moves by itself when text lands, off-screen paragraphs are measured or the
// panel changes size, and none of that may stop it following. Scrolling back to the bottom, or the "Latest" pill,
// follows again.
let scrollQueued = false, followTranscript = true, userUntil = 0, held = false;
const latestBtn = document.createElement('button');
latestBtn.type = 'button';
latestBtn.className = 'latest-pill';
latestBtn.hidden = true;
latestBtn.textContent = '↓ Latest';
transcript.after(latestBtn);
function setFollow(on) {
  followTranscript = on;
  latestBtn.hidden = on;
}
const atBottom = () => transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 24;
const touched = () => { userUntil = performance.now() + 500; };
// scrolling up stops following at once, before the next word can pull the view back down
const readBack = () => { if (transcript.scrollHeight > transcript.clientHeight) setFollow(false); };
// the last flick can go on rolling after "Latest" was tapped: until it has stopped, it isn't them scrolling
let rolling = 0, rollEnd = 0;
transcript.addEventListener('wheel', (e) => {
  const now = e.timeStamp; // when it happened: a busy page can get to it late
  if (now < rolling) { rolling = Math.min(rollEnd, now + 250); return; }
  touched(); if (e.deltaY < 0) readBack();
}, { passive: true });
transcript.addEventListener('touchmove', touched, { passive: true });
transcript.addEventListener('keydown', (e) => {
  if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) return;
  touched();
  if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) readBack();
});
transcript.addEventListener('pointerdown', () => { held = true; });
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { if (held) { held = false; touched(); } });
transcript.addEventListener('scroll', () => {
  if (!held && performance.now() > userUntil) { scrollTranscript(); return; } // not them: stay on the latest
  touched(); // a flick keeps gliding after the finger lifts
  setFollow(atBottom());
}, { passive: true });
// at the press, not the release; click is for the keyboard
function toLatest(e) {
  userUntil = 0; held = false; rolling = e.timeStamp + 300; rollEnd = rolling + 1200;
  setFollow(true);
  transcript.scrollTop = transcript.scrollHeight;
  scrollTranscript();
}
latestBtn.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); toLatest(e); } });
latestBtn.addEventListener('click', toLatest);
function scrollTranscript() {
  if (!followTranscript || scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    if (!followTranscript) return;
    transcript.scrollTop = transcript.scrollHeight;
    // paragraphs just drawn can turn out taller than estimated: go again until it really is the bottom
    if (transcript.clientHeight && !atBottom()) scrollTranscript();
  });
}
new ResizeObserver(scrollTranscript).observe(transcript);
new MutationObserver(scrollTranscript).observe(transcript, { childList: true, subtree: true, characterData: true });

/* ---------------- speech input (mic) ---------------- */
let listening = false;

// "give it to me in NLT": switch the projector's version for that moment, then go back to KJV for the next verse.
let lastAsk = { abbr: '', at: 0 };
// before: the end of the last piece. The listener's pieces are a few words long: "friendship, give me the" | "NIV."
async function askedVersion(text, before = '') {
  const abbr = spokenVersion(text, before);
  if (!abbr || (abbr === lastAsk.abbr && Date.now() - lastAsk.at < 15000)) return;
  const ask = lastAsk = { abbr, at: Date.now() };
  if (!versionKeyFor(abbr)) await onlineVersions(); // the list may still be on its way (or have failed when Pneuma opened)
  if (ask !== lastAsk) return; // he has asked for another one since
  const key = versionKeyFor(abbr);
  if (!key) {
    const why = ['ESV', 'NKJV', 'MSG'].includes(abbr) ? " (YouVersion's developer platform doesn't offer it)"
      : ['CSB', 'TPT', 'GNT', 'NCV'].includes(abbr) ? ' (not enabled for your YouVersion app yet)' : '';
    notice(`Pastor asked for ${abbr}, but it isn't available here${why}. Still showing ${VERSIONS.get(version.key)?.abbr}.`);
    return;
  }
  if (key === version.key) {
    if (version.temp) { version.askedAt = Date.now(); const l = liveVerse(); if (l) version.home = { book: l.book, ch: l.ch }; }
    return;
  }
  setVersion(key, { temp: true });
}
// "Other translations will say goodness": the verse on screen is looked up in every version this computer has, and
// the one that has his words (where the KJV doesn't) goes up, like a version he named. The lookups start the moment
// he says "other translations…", so they're usually back by the time he says the word.
const TRANSLATION_CUE = /\b(?:other|another|some|many|most|modern|newer|recent|different|certain|one of the)\s+(?:english\s+|modern\s+)?(?:translations?|versions?|bibles?)\b|\b(?:translations?|versions?)\s+(?:say|says|put|puts|render|renders|read|reads|use|uses|have|has|translate)\b|\bsome (?:translate|render|put|read) it\b|\btranslated (?:it )?as\b/i;
const CUE_NOISE = spokenTokens('other another some many most modern newer recent different certain english translation translations version versions bible bibles say says put puts render renders read reads use uses have has translate translated will would it as one of the word');
const tcheck = { ref: '', cueAt: -1e9, done: false };
function translationCheck(text = '') {
  const base = liveVerse();
  if (!base || !$('auto').checked) return;
  const total = ai.words + countWords(text);
  const recent = `${ai.finals.slice(-1).join(' ')} ${text}`;
  const m = recent.match(TRANSLATION_CUE);
  const label = refLabel(base);
  if (m && (tcheck.ref !== label || total - tcheck.cueAt > 20)) Object.assign(tcheck, { ref: label, cueAt: total, done: false });
  if (tcheck.done || tcheck.ref !== label || total - tcheck.cueAt > 20) return;
  const payload = versePayload(base);
  verseInEvery(payload).then((list) => {
    if (tcheck.done || refLabel(liveVerse() || {}) !== label) return;
    // his words after the cue that the KJV doesn't have
    const after = `${ai.finals.slice(-2).join(' ')} ${text}`;
    const cut = after.search(TRANSLATION_CUE);
    const said = [...spokenTokens(cut >= 0 ? after.slice(cut) : after.split(/\s+/).slice(-12).join(' '))];
    const kjv = spokenTokens(payload.verses.map((x) => x.t).join(' '));
    const words = said.filter((w) => !CUE_NOISE.has(w) && !kjv.has(w));
    if (!words.length) return;
    let best = null;
    for (const v of list) {
      const has = spokenTokens(v.text);
      const n = words.filter((w) => has.has(w)).length;
      if (n && (!best || n > best.n)) best = { ...v, n }; // ties: the more popular version (the list is in menu order)
    }
    if (!best) return;
    tcheck.done = true;
    const has = spokenTokens(best.text);
    const shown = [...new Set((cut >= 0 ? after.slice(cut) : after).split(/\s+/).map((w) => w.replace(/[^\w']/g, ''))
      .filter((w) => { const t = [...spokenTokens(w)][0]; return t && words.includes(t) && has.has(t); }))].join(', ');
    placeMark(markChip({ kind: 'up', label: `${label} (${best.abbr})`, why: `The translation that says “${shown}”` }), 'up');
    noteOperator(`showed ${label} in ${best.abbr}: he quoted another translation`);
    if (best.key !== version.key) setVersion(best.key, { temp: true, reshow: state.live?.type === 'verse' });
    if (state.live?.type !== 'verse') show(versePayload(base), false, { by: 'he quoted another translation', heard: best.abbr }); // a word study goes back to the verse, now in that version
  }).catch(() => {});
}
function setVersion(key, { temp = false, reshow = true } = {}) {
  version.key = key;
  version.temp = temp;
  if (temp) { version.askedAt = Date.now(); const l = liveVerse(); version.home = l ? { book: l.book, ch: l.ch } : null; }
  else { version.base = key; try { localStorage.setItem('pneuma-version', key); } catch {} } // only manual picks are remembered
  if ($('version')) $('version').value = key;
  preload(key);
  if (reshow && state.live && !state.blank) show(state.live, false); // re-show what's up in the new version
  renderQueue(); // so do the Detected cards
  biblePane?.refresh(); // the Bible's words follow the version
}
// Messages for the operator (js/notify.js). A message's first sentence (or the part before a colon) is its title.
function split(msg) {
  const m = String(msg).match(/^(.{6,70}?)(?:: |\. )(.+)$/s);
  return m ? [m[1], m[2]] : [String(msg), ''];
}
// a passing warning; it fades on its own
function notice(msg, opts = {}) {
  const [title, text] = split(msg);
  notify('warn', title, text, opts);
}
// the current problem (one at a time: a new one replaces it; '' clears it). An Error is worded by friendly().
function showError(msg, opts = {}) {
  if (!msg) { dismiss('main'); return; }
  if (msg instanceof Error) { showProblem(msg, opts.context || '', { key: 'main', ...opts }); return; }
  const [title, text] = split(msg);
  notify(opts.kind || 'error', title, text, { key: 'main', ...opts });
}

// The listener writes the transcript and feeds the AI.
let pro = null, voice = null;
const liveKind = () => LISTENERS[$('listener').value]?.kind;
const dgMode = () => liveKind() === 'deepgram' && ai.hasDeepgram;
const asMode = () => liveKind() === 'assemblyai' && ai.hasAssembly;
const localMode = () => liveKind() === 'local';

async function startListening() {
  showError('');
  let stream;
  try {
    // no echo cancellation / noise suppression: they mangle a voice over music; the speech model copes better.
    // Auto gain only for the computer's own mic (far from the pulpit, it needs the boost). A mixer feed is already
    // levelled, and on it a shout or a loud "amen" made the browser turn everything down for seconds after, so
    // the pastor came through faint and the listener slowed right when it mattered.
    const want = $('audioIn').value;
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: !want };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: want ? { ...audio, deviceId: { exact: want } } : audio });
    } catch (err) {
      if (!want || err.name === 'NotAllowedError') throw err;
      // the chosen input was unplugged: keep the service going on the default one
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, autoGainControl: true } });
      notice('The chosen audio input isn’t connected, so Pneuma is using the system default. Check the mixer cable.');
    }
    fillInputs(); // labels only appear once the mic is allowed
  } catch (err) {
    showError(err, { context: 'Couldn’t open the microphone', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] });
    return;
  }
  listening = true;
  startMeter(stream); // the meter watches the raw feed, so clipping is still caught
  // the listener hears a cleaned copy (keyboard filtered out); the raw input itself is left alone for Audacity
  let heard = stream;
  if ($('voiceFocus').checked) {
    try { voice = await focusVoice(stream); heard = voice.stream; } catch (err) {
      voice = null;
      notice(`Voice focus couldn’t start (${String(err.message).slice(0, 80)}), listening to the plain feed.`);
    }
  }
  // hosted: live hours and rooms are checked by the server; out of hours, the free browser listener takes over
  freeMode = false;
  if (acct.on) {
    const r = await startLease();
    if (!listening) { stopLease(); return; } // stopped while we waited
    if (r.ok) {
      lease.onEnd = leaseEnded;
      if (r.left < 1800) notice(`${Math.max(1, Math.round(r.left / 60))} minutes of live listening left this month. Add hours in Account so it doesn’t switch to the free listener.`);
    } else if (r.reason === 'no_hours') {
      freeMode = !localMode(); // Pneuma's own listener costs nothing: it carries on
      outOfHours(r.plan);
    } else if (localMode() && navigator.onLine === false) {
      // no internet: it listens anyway, without the AI
    } else {
      showError(r.reason === 'room_busy' ? `${r.room} is already listening: Someone is running it on another computer. Pick another room in Settings, or stop it there first.`
        : r.reason === 'rooms_full' ? `All rooms are busy: Your plan listens in ${r.rooms} room${r.rooms === 1 ? '' : 's'} at once${r.rooms === 1 ? '. Ministry listens in up to 4.' : '. Stop one first.'}`
        : `Couldn’t start listening: ${r.error || 'try again in a moment'}`, { actions: r.reason === 'rooms_full' && r.rooms === 1 ? [{ label: 'See plans', run: () => go('account') }] : [] });
      stopListening(); return;
    }
  }
  if (freeMode) {
    if (!(await startBrowserListener())) { stopListening(); return; }
    setMic(true);
    netWatch(true);
    return;
  }
  if ($('listener').value === 'deepgram' && !ai.hasDeepgram) {
    showError('Deepgram isn’t set up yet: add DEEPGRAM_API_KEY=... to the .env file, then reload this page (Ctrl+Shift+R).');
    stopListening(); return;
  }
  if (liveKind() === 'assemblyai' && !ai.hasAssembly) {
    showError('AssemblyAI isn’t set up yet: add ASSEMBLYAI_API_KEY=... to the .env file, then reload this page (Ctrl+Shift+R).');
    stopListening(); return;
  }
  if (localMode()) {
    // Pneuma's own listener: the words are worked out on this computer
    if (!(await startOwnListener(heard))) return;
  } else if (dgMode()) {
    // Deepgram live: stable words stream in as they settle (like AssemblyAI)
    pro = new DeepgramListener({
      onInterim: (t) => liveInterim(t),
      onFinal: (t, o) => liveFinal(t, o),
      onStatus: (s) => { if (s === 'connected') netSay('connected'); setStatus('Listening · Deepgram live', true); },
      onError: (msg) => { if (/reconnecting/.test(msg)) netSay('lost'); setStatus(`Listening · Deepgram: ${msg.slice(0, 80)}`, true); },
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start Deepgram', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  } else if (asMode()) {
    // AssemblyAI live: words arrive as they're spoken
    const L = LISTENERS[$('listener').value];
    const name = L.label.replace('Listener: ', '').replace(/ \(.*/, '');
    pro = new AssemblyAIListener({
      model: L.model, mode: L.mode,
      // the listener itself decides which words are finished (by when they were said), so no word counting here
      onInterim: (t) => liveInterim(t),
      onFinal: (t, o) => liveFinal(t, o),
      onStatus: (s) => { if (s === 'connected') netSay('connected'); setStatus(`Listening · ${name}${s === 'connected' ? '' : ` · ${s}`}`, true); },
      onError: (msg) => { if (/reconnecting/.test(msg)) netSay('lost'); setStatus(`Listening · AssemblyAI: ${msg.slice(0, 80)}`, true); },
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start AssemblyAI', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  }
  setMic(true);
  setStatus('Listening', true);
  netWatch(true);
}

async function startOwnListener(heard) {
  numbersHeard = []; // its clock starts again
  const mine = pro = new PneumaListener({
    onInterim: (t) => liveInterim(t),
    onFinal: (t, o) => liveFinal(t, o),
    onHeard: numberStands,
    onReference: referenceHeard,
    bookOpen: () => callCtx()?.book ?? null,
    onFix: verseFixed,
    onLoading: (pct) => setStatus(pct ? `Getting the listener ready · ${pct}%` : 'Getting the listener ready', true),
    onStatus: (s) => { if (s === 'connected') netSay('connected'); setStatus(`Listening · Pneuma, on this computer${s === 'connected' ? '' : ` · ${s}`}`, true); },
    onSlow: (ms) => notify('warn', 'This computer is falling behind', `Words are ${(ms / 1000).toFixed(0)}s late. Close other programs, or pick another listener in quick settings.`, { key: 'slow' }),
    onError: (msg) => { stopListening(); showError(new Error(msg), { context: 'The listener stopped', actions: [{ label: 'Start again', run: () => $('micBtn').click() }] }); },
  });
  giveOriginals(liveVerse());
  try { await mine.start(heard); } catch (err) {
    if (pro === mine) { showError(err, { context: 'Couldn’t start Pneuma’s listener', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); }
    return false;
  }
  return pro === mine; // false: stopped while it downloaded
}

/* ---------------- live hours: the free browser listener when they run out ---------------- */
let freeMode = false;
function outOfHours(plan) {
  const paid = plan === 'church' || plan === 'ministry';
  notify('warn', paid ? 'Live hours used up' : 'Free live hours used up',
    `${localMode() ? 'Pneuma keeps listening on this computer' : 'Pneuma switched to the free browser listener'}: spoken references still go up; quotes, paraphrases and word studies wait. ${paid ? 'Add hours' : 'Choose a plan'} in Account to switch back.`,
    { key: 'hours', sticky: true, actions: [{ label: paid ? 'Add hours' : 'See plans', run: () => go('account') }] });
}
async function startBrowserListener() {
  if (!browserListenerWorks()) {
    showError('Out of live hours: This browser has no free listener. Open Pneuma in Chrome, Edge or Safari, or add hours in Account.', { actions: [{ label: 'Account', run: () => go('account') }] });
    return false;
  }
  pro = new BrowserListener({
    onInterim: (t) => liveInterim(t),
    onFinal: (t, o) => liveFinal(t, o),
    onStatus: () => { netSay('connected'); setStatus('Listening · free browser listener', true); },
    onError: (msg) => setStatus(`Listening · browser listener: ${msg.slice(0, 80)}`, true),
  });
  try { await pro.start(); } catch (err) { showError(err, { context: 'Couldn’t start the browser listener' }); return false; }
  setStatus('Listening · free browser listener', true);
  return true;
}
// the server ended the lease mid-service: hours ran out (switch listeners), or it lapsed (a sleeping laptop: try again)
async function leaseEnded(reason) {
  if (!listening) return;
  if (reason !== 'no_hours') {
    const r = await startLease();
    if (!listening) { stopLease(); return; }
    if (r.ok) { lease.onEnd = leaseEnded; return; }
    if (r.reason !== 'no_hours') {
      notify('warn', 'Live listening stopped', r.reason === 'room_busy' ? `${r.room} was taken over on another computer.` : (r.error || 'Pneuma lost track of this listening session.'), { key: 'hours' });
    }
  }
  const was = lease.plan;
  if (localMode()) { if (reason === 'no_hours') outOfHours(was); return; } // it needs no hours
  pro?.stop();
  pro = null;
  freeMode = true;
  if (await startBrowserListener()) { if (mic.mode === 'live') renderMic('free'); if (reason === 'no_hours') outOfHours(was); } else stopListening();
}

/* ---------------- connection watch: say so when the internet drops or crawls ---------------- */
// The operator can't see the WebSocket. When the line goes, or audio piles up waiting to upload, a card in the
// corner says what is happening and what still works; when it recovers, a short "back" replaces it.
const net = { down: false, slow: 0, slowShown: false, lostAt: 0, lostShown: false, timer: 0 };
const OFFLINE_TEXT = 'Check the Wi-Fi or cable. Search, the Bible and verses you click keep working; listening and the AI wait until it’s back.';
addEventListener('offline', () => {
  net.down = true;
  notify('error', 'This computer is offline', localMode() ? 'Pneuma keeps listening on this computer: verses he names or begins to say still go up. The AI waits until the internet is back.' : OFFLINE_TEXT, { key: 'net', sticky: true });
});
addEventListener('online', () => {
  if (!net.down) return;
  net.down = false;
  notify('ok', 'Back online', listening ? 'Listening picks up where it left off.' : '', { key: 'net' });
});
if (navigator.onLine === false) dispatchEvent(new Event('offline'));
function netSay(what) {
  if (what === 'lost' && !net.lostAt) net.lostAt = Date.now();
  if (what === 'connected') {
    if (net.lostShown && !net.down) notify('ok', 'Reconnected', 'The speech service is hearing the pastor again.', { key: 'net' });
    net.lostAt = 0; net.lostShown = false;
  }
}
function netWatch(on) {
  clearInterval(net.timer);
  Object.assign(net, { slow: 0, slowShown: false, lostAt: 0, lostShown: false });
  if (!on) { if (!net.down) dismiss('net'); return; }
  net.timer = setInterval(() => {
    if (!pro || net.down) return;
    // a reconnect that takes more than a moment (a blip under 3 s goes unnoticed: the audio is replayed)
    if (net.lostAt && !net.lostShown && Date.now() - net.lostAt > 3000) {
      net.lostShown = true;
      notify('warn', 'Connection to the speech service lost', 'Reconnecting… The audio is kept and sent once it’s back, so the words may arrive late.', { key: 'net', sticky: true });
      return;
    }
    // audio waiting to upload: 16 kHz × 2 bytes = 32000 bytes a second
    const stuck = (pro.buffered || 0) / 32000;
    net.slow = stuck >= 1.5 ? net.slow + 1 : 0;
    if (net.slow >= 2 && !net.slowShown && !net.lostShown) {
      net.slowShown = true;
      notify('warn', 'The internet is slow', `Audio is ${stuck.toFixed(1)}s behind getting to the speech service, so verses may go up late. Pneuma catches up by itself when the line clears.`, { key: 'net', sticky: true });
    } else if (net.slowShown && stuck < 0.5) {
      net.slowShown = false;
      notify('ok', 'Connection is back to normal', '', { key: 'net' });
    }
  }, 1500);
}

/* ---------------- audio input picker (mixer feed vs laptop mic) ---------------- */
let defaultInputId = '';
async function fillInputs() {
  let devs = [];
  try { devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'); } catch { return; }
  const sel = $('audioIn');
  let saved = '';
  try { saved = localStorage.getItem('pneuma-audio-in') || ''; } catch {}
  const def = devs.find((d) => d.deviceId === 'default');
  // "Default - Built-in Audio": the real device behind the default entry
  defaultInputId = def ? (devs.find((d) => d.deviceId !== 'default' && d.groupId === def.groupId && def.label.includes(d.label))?.deviceId || '') : '';
  const real = devs.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const opts = [['', def?.label ? `System default (${def.label.replace(/^Default\s*-\s*/, '')})` : 'System default'],
    ...real.map((d, i) => [d.deviceId, d.label || `Input ${i + 1}`])];
  const sig = JSON.stringify(opts);
  if (sel.dataset.sig === sig) return;
  sel.dataset.sig = sig;
  sel.innerHTML = '';
  for (const [v, t] of opts) sel.add(new Option(t, v));
  sel.value = opts.some(([v]) => v === saved) ? saved : '';
}
try { $('voiceFocus').checked = localStorage.getItem('pneuma-voice-focus') !== 'off'; } catch {}
$('songOnline').checked = songsOnline();
$('songOnline').onchange = () => setSongsOnline($('songOnline').checked);
$('voiceFocus').onchange = () => {
  try { localStorage.setItem('pneuma-voice-focus', $('voiceFocus').checked ? 'on' : 'off'); } catch {}
  if (listening) { stopListening(); startListening(); }
};
$('audioIn').onchange = () => {
  try { localStorage.setItem('pneuma-audio-in', $('audioIn').value); } catch {}
  if (listening) { stopListening(); startListening(); }
};
navigator.mediaDevices?.addEventListener?.('devicechange', fillInputs);
fillInputs();

function stopListening() {
  listening = false;
  lease.onEnd = null;
  stopLease();
  freeMode = false;
  netWatch(false);
  clearTimeout(interimTimer); interimTimer = null; // a held reference must not fire (and project) after stop
  dropGrowing();
  dropQueuedInterim();
  pro?.stop();
  pro = null;
  voice?.stop();
  voice = null;
  stopMeter();
  setInterim('');
  setMic(false);
  setStatus('Ready');
}

/* ---------------- mic level meter (proves the mic is actually picking you up) ---------------- */
let meter = null;
function startMeter(stream) {
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  meter = { stream, ctx, raf: 0, clips: [], warnedAt: -Infinity, lv: [0, 0, 0, 0, 0] };
  const tick = () => {
    an.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    // five bars in the listen button: they rise and fall with his voice (flat while he talks = the feed is gone)
    const lvl = Math.min(1, (peak / 128) * 1.6);
    meter.lv = meter.lv.map((v, i) => Math.max(lvl * [0.55, 0.85, 1, 0.8, 0.6][i] * (0.75 + Math.random() * 0.25), v * 0.82));
    $('micBtn').querySelectorAll('.bars i').forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0.12, meter.lv[i]).toFixed(3)})`; });
    // a mixer into the laptop's mic jack is easily too hot: distorted audio is misheard, so warn when it keeps clipping
    const now = performance.now();
    if (peak >= 126) meter.clips.push(now);
    meter.clips = meter.clips.filter((t) => now - t < 3000);
    const hot = meter.clips.length > 20;
    $('micBtn').classList.toggle('clip', hot);
    if (hot && now - meter.warnedAt > 60000) {
      meter.warnedAt = now;
      notice('The audio is too loud and distorting. Turn down the mixer’s output to the laptop (or the input level in Sound settings).');
    }
    meter.raf = requestAnimationFrame(tick);
  };
  tick();
}
function stopMeter() {
  if (!meter) return;
  cancelAnimationFrame(meter.raf);
  meter.stream.getTracks().forEach((t) => t.stop());
  meter.ctx.close();
  meter = null;
}

/* ---------------- the listen button ----------------
   One button that is the listening state: Start listening → Connecting… → live (level bars and a timer) or
   Browser listening (out of live hours) → Paused. While it listens a click opens a menu (Pause, Stop, End service),
   so one stray click mid-sermon can't make Pneuma deaf. */
const mic = { mode: 'idle', ms: 0, since: 0, timer: 0 };
const fmtTime = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
const micElapsed = () => mic.ms + (mic.since ? Date.now() - mic.since : 0);
function renderMic(mode = mic.mode) {
  mic.mode = mode;
  const b = $('micBtn');
  b.className = `listen ${mode}`;
  const label = { idle: 'Start', wait: 'Connecting…', paused: 'Paused', live: '', free: 'Browser' }[mode];
  const bars = '<span class="bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
  b.innerHTML = mode === 'idle' ? `${icon('mic', 14)}<span>${label}</span>`
    : mode === 'wait' ? `<span class="spin" aria-hidden="true"></span><span>${label}</span>`
    : mode === 'paused' ? `<span class="mm-ic pause" aria-hidden="true"></span><span>${label}</span><span class="tm">${fmtTime(micElapsed())}</span><span class="resume">Resume</span>`
    : `${bars}${label ? `<span class="lbl">${label}</span>` : ''}<span class="tm">${fmtTime(micElapsed())}</span>`;
  b.title = { idle: 'Start listening', wait: 'Connecting to the listener…', paused: 'Paused: click to listen again',
    live: 'Listening: click for Pause, Stop and End service', free: 'Browser listening: out of live hours, so with the browser’s own speech recognition. Click for Pause and Stop' }[mode];
  b.setAttribute('aria-label', mode === 'live' || mode === 'free' ? `Listening, ${fmtTime(micElapsed())}. Open listening menu` : b.title);
  const pm = $('micMenu').querySelector('[data-m="pause"]');
  if (pm) pm.hidden = !(mode === 'live' || mode === 'free');
}
function micTimer(on) {
  clearInterval(mic.timer);
  if (on) mic.timer = setInterval(() => { const t = $('micBtn').querySelector('.tm'); if (t) t.textContent = fmtTime(micElapsed()); }, 1000);
}
function setMic(on) {
  record.mic(on);
  if (on) { mic.since = Date.now(); renderMic(freeMode ? 'free' : 'live'); micTimer(true); return; }
  if (mic.since) { mic.ms += Date.now() - mic.since; mic.since = 0; }
  micTimer(false);
  if (mic.pausing) { mic.pausing = false; renderMic('paused'); return; }
  renderMic('idle'); // the time is kept: switching listener or input stops and starts again mid-service
}
function micMenu(open) {
  const m = $('micMenu');
  m.hidden = !open;
  $('micBtn').setAttribute('aria-expanded', open);
  if (open) m.querySelector('button:not([hidden])')?.focus();
}
async function micStart() {
  micMenu(false);
  if (mic.mode === 'idle') mic.ms = 0; // a fresh start (Resume carries on the time)
  renderMic('wait');
  await startListening();
  if (!listening && mic.mode === 'wait') renderMic(mic.ms ? 'paused' : 'idle'); // it couldn't start
}
$('micMenu').addEventListener('click', (e) => {
  const a = e.target.closest('[data-m]')?.dataset.m;
  if (!a) return;
  micMenu(false);
  if (a === 'pause') { mic.pausing = true; stopListening(); setStatus('Paused · the transcript is kept'); noteOperator('paused listening'); }
  else if (a === 'stop') { stopListening(); mic.ms = 0; renderMic('idle'); }
  else if (a === 'end') { if (listening) stopListening(); mic.ms = 0; renderMic('idle'); $('clearBtn').click(); }
  else if (a === 'input') $('quickBtn').click();
});
document.addEventListener('pointerdown', (e) => { if (!$('micMenu').hidden && !e.target.closest('.listen-wrap')) micMenu(false); });
$('micMenu').addEventListener('keydown', (e) => {
  const items = [...$('micMenu').querySelectorAll('button:not([hidden])')], i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { micMenu(false); $('micBtn').focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
});
function setStatus(t, live = false) { if (live && !listening) return; // late callbacks from a stopped session never resurrect the indicator
  $('status').textContent = t; $('status').classList.toggle('listening', live); }

$('micBtn').onclick = () => {
  if (mic.mode === 'wait') return;
  if (listening) micMenu($('micMenu').hidden);
  else micStart();
};
for (const [k, l] of Object.entries(LISTENERS)) $('listener').add(new Option(l.label, k));
$('listener').onchange = () => {
  try { localStorage.setItem('pneuma-listener4', $('listener').value); } catch {}
  readyOwnListener();
  if (listening) { stopListening(); startListening(); }
};

// picked: its files download now, not when the service starts
function readyOwnListener() {
  if (!localMode()) return;
  loadOwnListener().catch((err) => console.warn('Pneuma’s listener:', err.message)); // said to the operator when they start it
  setTimeout(buildOpenings, 300);
}

/* ---------------- search bar ---------------- */
// One box for everything: references (with the Bible box's typing help and a look at the verses around), Bible text,
// Hebrew/Greek words, songs (the church's own, then online), slides, pictures and videos, past services.
const omni = { q: '', filter: 'all', groups: [], flat: [], sel: 0, expanded: new Set(), timer: 0, sessions: [], online: { q: '', status: '', items: [], by: '' }, run: 0, onlineTimer: 0, open: null };
const FILTERS = ['all', 'verse', 'word', 'song', 'media', 'session'];
const SVC_ICON = { welcome: 'wave', praise: 'clap', worship: 'worship', prayer: 'prayer', testimony: 'megaphone', offering: 'wallet', logo: 'image' };
const TIPS = [
  ['jn 3 16', 'a reference, any abbreviation'],
  ['ps 23', 'a whole chapter'],
  ['love one another', 'words anywhere in the Bible'],
  ['"faith without works"', 'an exact phrase'],
  ['grace in:romans', 'inside one book (or in:nt, in:ot, in:gospels)'],
  ['agape', 'a Hebrew or Greek word'],
  ['G26', "a Strong's number"],
  [':18', 'a verse in the chapter on screen'],
  ['way maker by sinach', 'a song: yours, or its words from online'],
];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function markRe(marks) {
  const parts = [...new Set(marks || [])].filter((m) => m && m.length >= 2).sort((a, b) => b.length - a.length)
    .map((m) => reEsc(m).replace(/ /g, '[^a-z0-9]+'));
  return parts.length ? new RegExp(`\\b(?:${parts.join('|')})[a-z]*`, 'gi') : null;
}
function highlight(text, marks) {
  const re = markRe(marks);
  return re ? esc(text).replace(re, '<mark>$&</mark>') : esc(text);
}
// long verse: start a little before the first match so it's visible in two lines
function clip(text, marks) {
  const re = markRe(marks);
  const m = re && re.exec(text);
  if (!m || m.index < 90) return text;
  const from = text.lastIndexOf(' ', m.index - 35);
  return '…' + text.slice(from + 1);
}

function searchSlidesList() {
  return [...service.slides.map((s) => ({ ...s, title: s.title || s.label })), { id: 'logo', label: 'Logo', title: service.profile.name || 'Church logo' }];
}
// what was really typed: not the letters of a book's name being offered, nor a colon waiting for its verse
function omniText() { const i = $('searchInput'); return settle(offering(i) ? i.value.slice(0, i.selectionStart) : i.value); }
function doSearch() {
  const f = omni.filter;
  omni.q = omniText();
  $('searchClear').hidden = !$('searchInput').value;
  const r = searchAll(omni.q, { ctx: state.ctx, songs: service.songs, slides: [], filter: f });
  omni.groups = r.groups;
  const refs = omni.groups.find((g) => g.key === 'ref');
  if (refs && offering($('searchInput'))) { // the book being offered comes first, so Enter opens that one
    const at = refs.items.findIndex((x) => x.book && BOOKS[x.ref.book] === $('searchInput').value);
    if (at > 0) refs.items.unshift(...refs.items.splice(at, 1));
  }
  if (refs?.items[0]?.ref.v1) omni.groups.splice(1, 0, ...around(refs.items[0].ref));
  omni.sel = 0;
  omni.open = null;
  byMeaning(omni.q);
  lookOnlineSoon();
  loadSessions();
  renderSearch();
  $('searchResults').scrollTop = 0;
}
// the verses either side of the one typed, to check it's the right place before it goes up (and to click a neighbour)
function around({ book, ch, v1, v2 }) {
  const items = [];
  for (let v = Math.max(1, v1 - 1); v <= Math.min(verseCount(book, ch), (v2 || v1) + 3); v++) {
    if (v !== v1 || v2) items.push({ kind: 'verse', ref: { book, ch, v1: v, v2: null }, inside: v >= v1 && v <= (v2 || v1), marks: [] });
  }
  return items.length ? [{ key: 'around', label: `In ${BOOKS[book]} ${ch}`, items }] : [];
}
const omniWants = (k) => omni.filter === 'all' || omni.filter === k;
async function loadSessions() {
  const q = omni.q.trim(), run = omni.run = omni.run + 1;
  if (!omniWants('session') || (omni.filter === 'all' && q.length < 3)) { omni.sessions = []; return; }
  let found = [];
  try { found = await findSessions(q); } catch {}
  if (run !== omni.run) return;
  omni.sessions = found;
  keepSel(renderSearch);
}
// songs online: looked up by itself when what's typed is neither a reference nor words of the Bible; otherwise one press away
const refTyped = () => omni.groups.some((g) => g.key === 'ref' && g.items.some((x) => !x.book));
function lookOnlineSoon() {
  clearTimeout(omni.onlineTimer);
  const q = omni.q.trim(), text = omni.groups.find((g) => g.key === 'text');
  if (!omniWants('song') || q.length < 4 || !/[a-z]{3}/i.test(q) || refTyped() || omni.online.q === q) return;
  const own = omni.groups.some((g) => g.key === 'song');
  if (omni.filter === 'song' ? own : own || (text && !/closest/.test(text.note || ''))) return;
  omni.onlineTimer = setTimeout(lookOnline, 900);
}
async function lookOnline({ focus = false } = {}) {
  clearTimeout(omni.onlineTimer);
  const q = omni.q.trim(), on = omni.online = { q, status: 'busy', items: [], by: '' };
  keepSel(renderSearch);
  try { const r = await songsFor(q, () => omni.online === on); Object.assign(on, { status: 'done', items: r.items, by: r.by }); } catch { on.status = 'failed'; }
  if (omni.online !== on || omni.q.trim() !== q) return;
  const none = !omni.flat.length || omni.flat.every((x) => x.kind === 'find' || x.kind === 'session');
  keepSel(renderSearch);
  const i = omni.flat.findIndex((x) => x.kind === 'online');
  if ((focus || none) && i >= 0) moveSel(i - omni.sel);
}
// draw again with the operator's highlighted result kept highlighted, so Enter never does something they didn't see
const resultKey = (x) => [x.kind, x.kind === 'verse' ? refLabel(x.ref) : x.id ?? x.si ?? x.hit?.id ?? x.q].join('|');
function keepSel(draw) {
  const sel = omni.flat[omni.sel];
  draw();
  const i = sel ? omni.flat.findIndex((x) => x === sel || resultKey(x) === resultKey(sel)) : -1;
  if (i >= 0 && i !== omni.sel) { omni.sel = i; $('searchResults').querySelectorAll('[data-r]').forEach((el) => el.classList.toggle('sel', +el.dataset.r === i)); }
}
/** everything to list, in order: what js/lookup.js found, then slides, media and past services, with online songs beside them */
function omniGroups() {
  const q = omni.q.trim(), f = omni.filter, out = omni.groups.filter((g) => f !== 'song' || g.key !== 'slide');
  const words = lyricWords(q), add = (key, label, items, at = out.length, note = '') => { if (items.length || note) out.splice(at, 0, { key, label, items, note }); };
  if (f === 'song' && !q) add('song', 'Your songs', service.songs.map((s, si) => ({ kind: 'song', si, pi: 0, name: s.name, snippet: s.parts[0]?.lines.slice(0, 2).join(' / ') || '', marks: [] }))
    .filter((x) => service.songs[x.si].category !== 'presentation' && service.songs[x.si].parts.length).sort((a, b) => a.name.localeCompare(b.name)));
  if (omniWants('media') && !refTyped()) {
    const slides = searchSlidesList();
    const sl = q ? searchSlides(q, slides) : f === 'media' ? slides.map((s) => ({ kind: 'slide', id: s.id, label: s.label, sub: s.title })) : [];
    const first = sl.length && lyricWords(sl[0].label).join(' ').startsWith(words.join(' ')) && words.length;
    add('slide', 'Service slides', sl, first && f === 'all' ? 0 : out.length);
    const md = (service.media || []).filter((m) => (q.length > 1 ? q.toLowerCase().split(/\s+/).every((w) => m.name.toLowerCase().includes(w)) : f === 'media' && !q));
    add('media', 'Pictures and videos', md.slice().sort((a, b) => (b.added || 0) - (a.added || 0)).map((m) => ({ kind: 'media', id: m.id, m })));
  }
  if (omniWants('song') && q.length > 1 && /[a-z]{2}/i.test(q) && !refTyped()) {
    const on = omni.online.q === q ? omni.online : null, find = { kind: 'find', q };
    if (!on) add('online', 'Songs online', [find], out[0]?.key === 'ref' ? out.length : Math.min(1, out.length));
    else if (on.status === 'busy') add('online', 'Songs online', [], Math.min(1, out.length), 'looking…');
    else if (on.status === 'failed') add('online', 'Songs online', [{ ...find, again: true }], Math.min(1, out.length), 'couldn’t reach the online lyrics');
    else if (!on.items.length) add('online', 'Songs online', [], out.length, 'none by that title or singer');
    else { // the song's own title was typed: it comes first
      const exact = sameName(on.items[0].name, q.replace(/\s+by\s.+$/i, '')) || sameName(on.items[0].name, q);
      add('online', 'Songs online', on.items.map((hit) => ({ kind: 'online', hit })), exact && !out.some((g) => g.key === 'song') ? 0 : Math.min(1, out.length), on.by ? `closest to those words: “${on.by}”` : 'read the words first');
    }
  }
  if (omniWants('session')) add('session', 'Past services', omni.sessions);
  return out;
}
// Verses by what they mean, typed in the search bar: "God is not a man that he should lie", "joy comes in the morning",
// "they that wait on the Lord get new strength". The word search finds only verses that hold the words typed; this finds
// the ones that say the same thing in the KJV's words. Two sources: each verse's plain meaning searched by its words
// (instant), and the meaning vectors on this laptop (a moment later, once the model has loaded).
let meaningTimer = null;
function byMeaning(q) {
  clearTimeout(meaningTimer);
  const text = q.trim();
  const words = text.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  if (!['all', 'verse'].includes(omni.filter) || words.length < 2 || omni.groups.some((g) => g.key === 'ref')) return;
  const item = (h) => ({ kind: 'verse', ref: { book: h.book, ch: h.ch, v1: h.v, v2: null }, marks: [] });
  const place = (items, note) => {
    omni.groups = omni.groups.filter((g) => g.key !== 'meaning');
    if (!items.length) return;
    // when the words typed are in no verse (or only some of them are), what they mean is the better answer
    const text = omni.groups.find((g) => g.key === 'text');
    const first = !text || /closest/.test(text.note || '');
    const at = first ? omni.groups.findIndex((g) => g.key !== 'ref') : omni.groups.indexOf(text) + 1;
    omni.groups.splice(at < 0 ? omni.groups.length : at, 0, { key: 'meaning', label: 'By meaning', items, note });
  };
  const lexical = searchMeaningText(text, 12);
  place(lexical.map(item), meaningSearchReady() ? '' : 'meaning model still loading');
  if (!meaningSearchReady()) return;
  meaningTimer = setTimeout(async () => {
    const hits = await searchTyped(text, lexical, { still: () => omni.q === q });
    if (!hits) return;
    place(hits.map(item), '');
    keepSel(renderSearch);
  }, 180);
}
function isLiveItem(it) {
  const l = state.live;
  if (!l || state.blank) return false;
  if (it.kind === 'verse') return isVerseLike(l) && refLabel(versePayload(it.ref).ref) === refLabel(l.ref);
  if (it.kind === 'strongs') return (l.type === 'strongs' || l.type === 'wordverse') && l.id === it.id;
  if (it.kind === 'song') return l.type === 'song' && service.song?.si === it.si;
  if (it.kind === 'online') return l.type === 'song' && !!service.song && service.songs[service.song.si]?.source?.id === it.hit.id;
  if (it.kind === 'media') return l.type === 'media' && l.id === it.id;
  if (it.kind === 'slide') return document.querySelector(`#svcBtns button.active`)?.dataset.id === it.id;
  return false;
}
function resultHTML(it, i) {
  let title, body, sans = true, go_ = 'project', acts = '', more = '';
  if (it.kind === 'verse') {
    const p = versePayload(it.ref);
    if (it.book) title = `${esc(BOOKS[it.ref.book])} <small>${chapterCount(it.ref.book)} chapters · opens chapter 1</small>`;
    else if (it.chapter) title = `${esc(BOOKS[it.ref.book])} ${it.ref.ch} <small>whole chapter · ${verseCount(it.ref.book, it.ref.ch)} verses</small>`;
    else title = esc(p.label);
    body = highlight(clip(p.verses.map((v) => v.t).join(' '), it.marks), it.marks);
    sans = false;
  } else if (it.kind === 'strongs') {
    const e = strongsEntry(it.id), g = strongsPayload(it.id).g;
    title = `${esc(e.l)} <small>${esc(e.x)}${g ? ` · “${esc(g)}”` : ''} · ${it.id}${it.why ? ` · ${esc(it.why)}` : ''}</small>`;
    body = esc(e.d);
  } else if (it.kind === 'song') {
    title = `${highlight(it.name, it.marks)} <small>song · ${service.songs[it.si].parts.length} parts</small>`;
    body = highlight(it.snippet, it.marks);
  } else if (it.kind === 'online') {
    const have = service.songs.some((sg) => sg.source?.id === it.hit.id), open = omni.open === it.hit.id;
    title = `${esc(it.hit.name)} <small>${esc(it.hit.artist)}</small>`;
    body = esc(it.hit.lyrics.replace(/^\[Chorus\]\n/, '').split('\n').slice(0, 2).join(' / '));
    acts = `<span class="res-acts"><button type="button" data-oread="${i}" aria-expanded="${open}">${open ? 'Close' : 'Read'}</button>${have ? '<em>In your songs</em>' : `<button type="button" data-oadd="${i}">${icon('plus', 14)}Add</button>`}</span>`;
    if (open) more = `<div class="on-words" data-words>${esc(it.hit.lyrics)}</div>`;
  } else if (it.kind === 'find') {
    title = it.again ? 'Try again' : `Find “${esc(it.q.slice(0, 40))}” online`;
    body = it.again ? 'Check the internet first' : 'Look up a song’s words by its title or singer';
    go_ = 'search';
  } else if (it.kind === 'media') {
    title = `${esc(it.m.name.replace(/\.[a-z0-9]{2,4}$/i, ''))} <small>${it.m.kind === 'video' ? 'video' : 'picture'}</small>`;
    body = '';
    if (it.m.thumb || it.m.kind === 'image') acts = `<span class="res-thumb" style="background-image:url('${esc(String(it.m.thumb || it.m.url).replace(/'/g, '%27'))}')"></span>`;
  } else if (it.kind === 'session') {
    title = `${esc(it.title)} <small>${esc(it.when)}</small>`;
    body = `${it.shown} on screen`;
    go_ = 'open';
  } else {
    title = `${esc(it.label)} <small>service slide</small>`;
    body = esc(it.sub || '');
  }
  const ic = { verse: 'book', strongs: 'translate', song: 'music', slide: 'screen', online: 'music', find: 'search', media: 'image', session: 'clock' }[it.kind];
  return `<div class="res k-${it.kind} ${it.inside ? 'inside' : ''} ${i === omni.sel ? 'sel' : ''} ${isLiveItem(it) ? 'live' : ''}" data-r="${i}">
    <span class="chip">${icon(ic, 13)}</span><span class="t">${title}</span>
    <span class="go">${icon('enter', 14)}${go_}</span>
    ${body ? `<span class="s ${sans ? 'sans' : ''}">${body}</span>` : ''}${acts}${more}</div>`;
}
function renderSearch() {
  const box = $('searchResults');
  if (!box || $('omniPanel').hidden) return;
  omni.flat = [];
  document.querySelectorAll('#omniTabs button').forEach((b) => b.classList.toggle('on', b.dataset.f === omni.filter));
  if (!omni.q.trim() && !['song', 'media', 'session'].includes(omni.filter)) {
    omni.flat = TIPS.map(([q]) => ({ kind: 'tip', q }));
    box.innerHTML = `<div class="g-head">Try</div><div class="tips">${TIPS.map(([q, what], i) =>
      `<div class="tip ${i === omni.sel ? 'sel' : ''}" data-r="${i}"><span class="chip k-verse">${icon('search', 12)}</span><code>${esc(q)}</code><span>${esc(what)}</span></div>`).join('')}</div>`;
    return;
  }
  const groups = omniGroups();
  if (!groups.length) {
    if (!omni.q.trim()) { box.innerHTML = `<div class="omni-empty">${{ song: 'No songs yet. Type a title to find one online.', media: 'No slides, pictures or videos yet.', session: 'No past services yet.' }[omni.filter]}</div>`; return; }
    box.innerHTML = `<div class="omni-empty">Nothing found for <b>${esc(omni.q.trim())}</b>${omni.filter !== 'all' ? ' in this filter. Try <b>All</b>.' : '.<br>Check the spelling, or try fewer words.'}</div>`;
    return;
  }
  let html = '';
  const cap = omni.filter === 'all' ? 6 : 80;
  for (const g of groups) {
    const lim = omni.expanded.has(g.key) || g.items.length <= cap + 2 ? g.items.length : cap;
    const total = g.total ?? g.items.length;
    html += `<div class="g-head">${esc(g.label)} ${total && g.items[0].kind !== 'find' ? `<span class="n">${total}</span>` : ''}${g.note ? `<span class="note">${esc(g.note)}</span>` : ''}</div>`;
    for (const it of g.items.slice(0, lim)) { const i = omni.flat.push(it) - 1; html += resultHTML(it, i); }
    if (lim < g.items.length) html += `<button type="button" class="more" data-more="${esc(g.key)}">Show ${g.items.length - lim} more</button>`;
    else if (total > g.items.length) html += `<div class="g-head" style="position:static"><span class="note" style="color:var(--muted)">top ${g.items.length} of ${total} · add a word to narrow it</span></div>`;
  }
  box.innerHTML = html;
}
function moveSel(d) {
  if (!omni.flat.length) return;
  omni.sel = (omni.sel + d + omni.flat.length) % omni.flat.length;
  const box = $('searchResults');
  box.querySelectorAll('[data-r]').forEach((el) => el.classList.toggle('sel', +el.dataset.r === omni.sel));
  box.querySelector(`[data-r="${omni.sel}"]`)?.scrollIntoView({ block: 'nearest' });
}
function activate(it) {
  if (!it) return;
  if (it.kind === 'find') { lookOnline({ focus: true }); return; }
  if (it.kind === 'tip') { $('searchInput').value = it.q; doSearch(); $('searchInput').focus(); return; }
  if (it.kind === 'verse' || it.kind === 'strongs') noteOperator(`searched and put up ${it.kind === 'verse' ? refLabel(it.ref) : it.id} (screen had ${liveName()})`);
  if (it.kind === 'verse') { project({ kind: 'verse', ref: it.ref, anchor: true }); biblePane?.goTo(it.ref); } // the Bible tab opens there too
  else if (it.kind === 'strongs') project({ kind: 'strongs', id: it.id });
  else if (it.kind === 'song') showSong(it.si, it.pi || 0);
  else if (it.kind === 'online') takeOnline(it.hit, true);
  else if (it.kind === 'media') mediaCtl?.putUp(it.m);
  else if (it.kind === 'session') { go('sessions'); showSession(it.id); }
  else if (it.kind === 'slide') { if (it.id === 'logo') showLogo(); else { const s = service.slides.find((x) => x.id === it.id); if (s) showSlide(s); } }
  closeOmni(true);
}
function openOmni() { $('omniPanel').hidden = false; renderSearch(); }
function closeOmni(blur = false) { $('omniPanel').hidden = true; if (blur) $('searchInput').blur(); }

$('searchInput').addEventListener('focus', openOmni);
$('searchInput').addEventListener('input', (e) => {
  if (['all', 'verse'].includes(omni.filter)) assistRef(e.target, e, { loose: true }); // the Bible box's typing help
  omni.expanded.clear();
  $('omniPanel').hidden = false;
  clearTimeout(omni.timer);
  omni.timer = setTimeout(doSearch, 40);
});
$('searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Tab' && !e.shiftKey && offering(e.target)) { // take the book being offered, ready for the chapter
    e.preventDefault();
    e.target.value += ' ';
    e.target.setSelectionRange(e.target.value.length, e.target.value.length);
    doSearch();
  } else if (e.key === 'Tab' && !$('omniPanel').hidden) {
    e.preventDefault();
    omni.filter = FILTERS[(FILTERS.indexOf(omni.filter) + (e.shiftKey ? -1 : 1) + FILTERS.length) % FILTERS.length];
    doSearch();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (!$('omniPanel').hidden) closeOmni(); else if (omni.q) { $('searchInput').value = ''; doSearch(); } else $('searchInput').blur();
  }
});
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(omni.timer);
  if (omniText() !== omni.q) doSearch();
  activate(omni.flat[omni.sel]);
});
$('searchClear').onclick = () => { $('searchInput').value = ''; doSearch(); $('searchInput').focus(); };
$('omniTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  omni.filter = b.dataset.f;
  doSearch();
  $('searchInput').focus();
});
$('searchResults').addEventListener('mousemove', (e) => {
  const r = e.target.closest('[data-r]');
  if (r && +r.dataset.r !== omni.sel) { omni.sel = +r.dataset.r; $('searchResults').querySelectorAll('[data-r]').forEach((el) => el.classList.toggle('sel', el === r)); }
});
$('searchResults').addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box
$('searchResults').addEventListener('click', (e) => {
  const more = e.target.closest('[data-more]');
  if (more) { omni.expanded.add(more.dataset.more); renderSearch(); return; }
  const read = e.target.closest('[data-oread]'), add = e.target.closest('[data-oadd]');
  if (read) { const id = omni.flat[+read.dataset.oread].hit.id; omni.open = omni.open === id ? null : id; keepSel(renderSearch); return; }
  if (add) { add.disabled = true; takeOnline(omni.flat[+add.dataset.oadd].hit, false).then(() => keepSel(renderSearch)); return; }
  if (e.target.closest('[data-words]')) return;
  const r = e.target.closest('[data-r]');
  if (r) activate(omni.flat[+r.dataset.r]);
});
$('omniPanel').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#omni')) closeOmni(); });

/* ---------------- test box ---------------- */
$('simForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = $('simInput').value.trim();
  $('simInput').value = '';
  if (!t) return;
  if (!t.startsWith('~')) { liveFinal(t); return; }
  // "~ a long paragraph": replay it the way live speech streams in, word by word (~3 words a second), then final
  const w = t.slice(1).trim().split(/\s+/);
  let i = 0;
  const tick = setInterval(() => {
    i++;
    const text = w.slice(0, i).join(' ');
    if (i < w.length) { liveInterim(text); return; }
    clearInterval(tick);
    liveFinal(text);
  }, 330);
});

/* ---------------- the church's setup, slides, songs, theme ---------------- */
// All kept through js/store.js: on this computer with the laptop server (library/), else in this browser.
const service = { profile: { ...store.DEFAULT_PROFILE }, slides: [], songs: [], song: null, theme: 'classic', mode: 'browser' };
// looks on the TVs: classic (gold on black), and the church's own colours, dark or light (Church setup)
const THEMES = { classic: ['slides', 'Classic slides'], dark: ['moon', 'Church dark'], light: ['sun', 'Church light'] };
try { const t = localStorage.getItem('pneuma-theme2'); if (THEMES[t]) service.theme = t; } catch {}
const brand = () => { const p = service.profile; return { name: p.name, logo: p.logo, logoOnDark: p.logoOnDark, colors: p.colors }; };

// what goes with every slide: the look, the verse font, the church's logo and colours, and the scripture design
const look = () => ({ theme: service.theme, font: service.font, brand: brand(), scripture: scripture.inUse(service.profile.scripture) });
// the verses the scripture design is tried with in the editor
function sampleVerse(kind) {
  const at = (book, ch, v1, v2 = null) => versePayload({ book, ch, v1, v2 });
  if (kind === 'now' && isVerseLike(state.live)) return shownPayload || state.live;
  if (kind === 'long') return at(16, 8, 9); // Esther 8:9, the longest verse
  if (kind === 'many') return at(18, 23, 1, 4);
  return (kind === 'word' && wordVersePayload({ book: 42, ch: 3, v1: 16 }, 'G25')) || scripture.SAMPLE;
}

function setTheme(t) {
  service.theme = t;
  try { localStorage.setItem('pneuma-theme2', t); } catch {}
  $('themeBtn').innerHTML = `${icon(THEMES[t][0], 14)}${THEMES[t][1]}`;
  broadcast();
}
// verse font on the TVs (any typeface in js/fonts.js; '' is Newsreader), remembered on this computer
try { service.font = localStorage.getItem('pneuma-font') || ''; } catch { service.font = ''; }
// 'thasadith' and 'instrument' are the names saved by earlier versions
const OLD_FONT_KEY = { Thasadith: 'thasadith', 'Instrument Serif': 'instrument' };
const fontName = (key) => Object.keys(OLD_FONT_KEY).find((n) => OLD_FONT_KEY[n] === key) || key || 'Newsreader';
for (const group of ['Serif', 'Sans', 'Display']) {
  const g = document.createElement('optgroup');
  g.label = group;
  for (const [name, , of] of globalThis.PNEUMA_FONTS) if (of === group) g.append(new Option(name, name === 'Newsreader' ? '' : OLD_FONT_KEY[name] || name));
  $('slideFont').append(g);
}
$('slideFont').value = service.font;
$('slideFont').onchange = () => {
  service.font = $('slideFont').value;
  try { localStorage.setItem('pneuma-font', service.font); } catch {}
  broadcast();
};
function showLogo() { show({ type: 'logo', name: service.profile.name || '' }); markService('logo'); }
function markService(id) {
  document.querySelectorAll('#svcBtns button').forEach((b) => b.classList.toggle('active', b.dataset.id === id));
  document.querySelectorAll('#songList .song').forEach((c) => c.classList.remove('live'));
  if (id !== 'song') { service.song = null; renderParts(); }
}
const slidePayload = (s) => ({ type: 'slide', label: s.label, slide: s, giving: (s.layout === 'giving' && service.profile.giving) || undefined });
function showSlide(s, { quiet = false } = {}) {
  if (!quiet) noteOperator(`put up the ${s.label || s.title} slide`);
  show(slidePayload(s), true, { by: quiet ? 'service order' : 'operator' });
  markService(s.id);
}
const isLiveSlide = (s) => !state.blank && state.live?.type === 'slide' && state.live.slide?.id === s.id;
const LAYOUT_ICON = Object.fromEntries(LAYOUTS.map(([v, , ic]) => [v, ic]));
const slideIcon = (s) => SVC_ICON[s.id] || LAYOUT_ICON[s.layout] || 'screen';
function renderServiceButtons() {
  const glide = flip($('svcBtns'), 'button', (b) => b.dataset.id);
  $('svcBtns').innerHTML = service.slides.map((s, i) => `<button data-i="${i}" data-id="${esc(s.id)}" title="${esc(s.title || '')}">${icon(slideIcon(s), 20)}<span>${esc(s.label || 'Untitled')}</span></button>`).join('')
    + `<button data-logo="1" data-id="logo" title="L">${icon('image', 20)}<span>Logo</span></button>`;
  glide();
  if (isVerseLike(state.live) || !state.live) return;
  if (state.live.type === 'slide') markService(state.live.slide?.id);
}
function renderSetupNudge() { $('setupNudge').hidden = !!(service.profile.name || service.profile.logo); }
$('svcBtns').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.logo) showLogo(); else showSlide(service.slides[+b.dataset.i]);
};
// the slide editor and Church setup (js/studio.js)
const studio = initStudio({
  service, store, icon, esc, slideIcon, showSlide, isLive: isLiveSlide,
  payloadFor: (s) => ({ ...slidePayload(s), ...look() }),
  scripturePayload: (kind, style) => ({ ...sampleVerse(kind), ...look(), scripture: style }),
  hasLiveVerse: () => !state.blank && isVerseLike(state.live),
  onScriptureChanged: () => { broadcast(); renderChurch(); },
  scriptureUsed: (name) => { noteOperator(`changed the scripture design to ${name}`); record.event('design', { did: 'scripture template', name, by: 'operator' }); },
  addStock: (x) => mediaCtl.addStock(x),
  lookName: () => THEMES[service.theme][1],
  songPayload: (song, i, st) => ({ ...songPayload(song, i, st), ...look() }),
  parseLyrics, lyricsText,
  lyricsOffset: (text, per, i) => lyricSlides(text, per)[i]?.range,
  saveSong, deleteSong,
  hasSong: (song) => service.songs.includes(song),
  showSong: (song, i) => { const si = service.songs.indexOf(song); if (si >= 0) showSong(si, i); },
  songLiveAt: (song) => (service.song && service.songs[service.song.si] === song && state.live?.type === 'song' && !state.blank ? service.song.pi : -1),
  bible: {
    version: () => ({ key: version.key, abbr: VERSIONS.get(version.key)?.abbr || 'KJV' }),
    versions: () => [...VERSIONS.values()],
    setVersion: (key) => setVersion(key),
    textOf: (book, ch, key) => bibleText(book, ch, key),
  },
  verseFontName: () => fontName(service.font),
  lookColor: (k) => {
    if (service.theme === 'classic') return { text: '#f4f1ea', accent: '#e8c07a', bg: '#05070d' }[k];
    return service.profile.colors[service.theme][k];
  },
  onSlidesChanged: () => { renderServiceButtons(); renderChurch(); },
  onProfileChanged: () => { setPreachingNotes(service.profile.preaching); renderSetupNudge(); broadcast(); $('churchName').textContent = service.profile.name || 'Pneuma'; renderChurch(); renderAccount(); },
});
// the Bible under the preview: browse by hand, click a verse to put it up (shift-click for several). Songs and
// scripture never go up at the same time, so opening it folds Service and Songs away, and they fold it (js/layout.js).
// Its words are in the projector's version; the chip in it changes that version.
var biblePane = bibleBrowser({
  icon, esc,
  liveRef: () => (state.blank ? null : liveVerse()),
  onPick: (r) => { noteOperator(`put up ${refLabel(r)} from the Bible (screen had ${liveName()})`); project({ kind: 'verse', ref: r, anchor: true }); },
  version: () => ({ key: version.key, abbr: VERSIONS.get(version.key)?.abbr || 'KJV' }),
  versions: () => [...VERSIONS.values()],
  setVersion: (key) => { showError(''); setVersion(key); },
  textOf: (book, ch, key) => bibleText(book, ch, key),
  followable: true,
});
// a whole chapter in another version, for reading in the Bible (blank where that version leaves a verse out)
async function bibleText(book, ch, key) {
  const p = await inVersion(versePayload({ book, ch, v1: 1, v2: verseCount(book, ch) }, 999), key);
  return p.verses.map((v) => (v.kjv ? '' : v.t));
}
$('biblePane').append(biblePane.el);
addEventListener('pneuma-sec', (e) => { if (e.detail.id === 'bible' && e.detail.open) { biblePane.refresh(); biblePane.reveal(); biblePane.focus(); } });
$('addSlideBtn').onclick = (e) => { e.stopPropagation(); studio.newSlide(); };
$('editSlidesBtn').onclick = (e) => { e.stopPropagation(); studio.openSlides(state.live?.type === 'slide' ? state.live.slide?.id : null); };
$('verseBtn').onclick = () => studio.openScripture();
// what's new since this computer last opened Pneuma (js/whatsnew.js)
const news = initNews({ look, go(where) {
  if (where === 'slides') return studio.openSlides();
  if (where === 'verse') return studio.openScripture();
  go('live'); openSec('media'); mediaCtl.openTab('online');
} });
$('nudgeBtn').onclick = () => studio.openSetup(!service.profile.name ? 'church' : !service.profile.logo ? 'logo' : 'colours');
initSessions({ church: () => service.profile.name || '', reshow: (p) => { noteOperator(`put ${p.label} back up from a past session`); show(p, false, { by: 'operator', did: 'from a past session' }); },
  summarise: (s, save) => openSummary(s, save) });
// the sermon summary: title, key points and references by the AI, a slide, and a QR code to the sermon page
initSummary({
  show: (p) => { noteOperator(`put the ${p.label.toLowerCase()} on screen`); show(p, false, { by: 'operator', did: 'sermon summary' }); },
  church: () => service.profile.name || acct.church?.name || '',
  accent: () => service.profile.colors?.dark?.accent || '',
  hasKey: () => ai.hasKey,
});
$('sumBtn').onclick = () => {
  const r = currentRecord();
  if (!r?.lines?.length) {
    notify('warn', 'Nothing to summarise yet', 'Pneuma writes the summary from what it hears. Start listening during the sermon, then press this at the end.', { key: 'summary' });
    return;
  }
  openSummary(r, (sum) => record.setSummary(sum), { auto: true });
};
initPages({ service, where: store.where, plan: () => acct.church?.plan || 'free', openSetup: (section) => studio.openSetup(section), openSlides: () => studio.openSlides(), openVerse: () => studio.openScripture(), verseName: () => scripture.nameOf(service.profile.scripture), addSong: () => $('addSongBtn').click(),
  openSlide: (id) => studio.openSlides(id), openSong: (s) => studio.openSong(s), setTheme, slidePayload, versePayload, books: BOOKS,
  look: (p, theme) => ({ ...p, ...look(), theme: theme || service.theme }) });
initQuick({ go });

// what a song part looks like on the TVs: its words, the song's own look, and whether its name / part labels show
function songPayload(song, pi, style) {
  const part = song.parts[pi] || { lines: [] };
  const group = !song.hideParts && /^(chorus|bridge|pre-?chorus)$/i.test(part.group || '') ? part.group : '';
  const st = style || song.style;
  return { type: 'song', title: song.name, group, lines: part.lines, hideTitle: !!song.hideTitle, ...(st && Object.keys(st).length ? { style: st } : {}) };
}
// songs: click a song to show its first part; ← → (or click a part) to move through it
function showSong(si, pi = 0, { auto = false } = {}) {
  const song = service.songs[si];
  const part = song?.parts[pi];
  if (!part) return;
  if (auto) placeMark(markChip({ kind: 'up', label: song.name, why: `${part.group || `Part ${pi + 1}`}, being sung`, words: part.lines.join(' / ') }), 'up');
  if (!auto && (state.live?.type !== 'song' || state.live?.title !== song.name)) noteOperator(`put up the song ${song.name}`);
  // by: who put this song up. One Pneuma heard may give way to the next song it hears; the operator's own never does
  const same = state.live?.type === 'song' && service.song?.si === si;
  service.song = { ...(same ? service.song : { sungAt: ai.words, followed: false }), si, pi, by: !auto ? 'operator' : same ? service.song.by : 'heard' };
  songAside = null;
  show(songPayload(song, pi), true, { by: auto ? 'song being sung' : 'operator' });
  markService('song');
  document.querySelectorAll('#songList .song').forEach((c) => c.classList.toggle('live', +c.dataset.si === si));
  renderParts();
}
// Following the singing: the last words heard are matched against each part's lines by word pairs ("let it", "it
// rain", "is raining"), so Chorus 1 ("let it rain") and Chorus 2 ("it is raining") are told apart. While a song is up
// it moves to the part being sung; with the logo, a service slide or nothing up, a song he starts singing goes up.
// Never over a verse or word study: the sermon is never interrupted by a lyric-like sentence.
const SONG_PAIRS_TO_SWITCH = 3, SONG_PAIRS_TO_START = 5;
let songIndex = null;
const lyricWords = (t) => t.toLowerCase().replace(/[’']/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
const pairsOf = (w) => { const p = new Set(); for (let i = 1; i < w.length; i++) p.add(`${w[i - 1]} ${w[i]}`); return p; };
function songFollow(text) {
  if (!service.songs.length) return;
  noteSinging(text);
  if (!$('auto').checked) return;
  if (backToSong(text)) return;
  const live = state.blank ? null : state.live;
  const songUp = live?.type === 'song' && service.song;
  if (live && !songUp && !['logo', 'service', 'offering', 'slide'].includes(live.type)) return;
  if (!songIndex || songIndex.songs !== service.songs) {
    songIndex = { songs: service.songs, parts: service.songs.map((sg) => (sg.category === 'presentation' ? [] : sg.parts.map((pt) => pairsOf(lyricWords(pt.lines.join(' ')))))) };
  }
  const heard = pairsOf(lyricWords(`${ai.finals.slice(-1).join(' ')} ${text}`).slice(-10));
  if (heard.size < 3) return;
  const score = (si, pi) => { let n = 0; for (const p of heard) if (songIndex.parts[si][pi].has(p)) n++; return n; };
  if (songUp) {
    const { si, pi } = service.song;
    let best = pi, bestScore = score(si, pi);
    // on a tie, the part that comes next in the song wins (both verses open with "O Lord our God")
    const count = songIndex.parts[si].length;
    for (let k = 1; k < count; k++) { const i = (pi + k) % count, n = score(si, i); if (n > bestScore) { best = i; bestScore = n; } }
    if (best !== pi && bestScore >= SONG_PAIRS_TO_SWITCH && bestScore > score(si, pi) + 1) showSong(si, best, { auto: true });
    return;
  }
  let top = null;
  songIndex.parts.forEach((parts, si) => parts.forEach((_, pi) => { const n = score(si, pi); if (n >= SONG_PAIRS_TO_START && (!top || n > top.n)) top = { si, pi, n }; }));
  if (top) showSong(top.si, top.pi, { auto: true });
}
// A song that isn't in the church's list: when singing is heard that matches none of it, the AI names the song, its
// words come from LRCLIB (js/lyrics.js), and they go up only if they really are the words being sung. Same rules as
// above: only with Auto on, never over a verse or word study, never over a song the operator chose.
const HUNT_WORDS = 14, HUNT_GAP_MS = 8000, HUNT_GAP_MAX_MS = 60000;
const hunt = { busy: false, at: 0, words: 0, gap: HUNT_GAP_MS, told: new Set(), refused: new Set() };
const lastWords = (n) => ai.finals.join(' ').split(/\s+/).filter(Boolean).slice(-n).join(' ');
const songWords = (sg) => sg.parts.map((p) => p.lines.join(' ')).join('\n');
const sameName = (a, b) => lyricWords(a).join(' ') === lyricWords(b).join(' ');
const reallySung = (m) => m.n >= SONG_PAIRS_TO_START && m.share >= 0.4;
// After worship the last song is often still on the screen. Lyrics are full of scripture, so a verse must not replace a
// song that's being sung; but once the words in the room have left the song behind, verses go up as in the sermon.
//   he names the verse ("turn to John 3:16"): at once, unless the song itself says that reference
//   he quotes it, or the AI finds it:         once SONG_OVER_WORDS have gone by without a word of the song
const SONG_OVER_WORDS = 25;
let songAside = null; // the song a verse just replaced: if they sing on, it comes back
function noteSinging(text) {
  const s = service.song;
  if (!s || state.blank || state.live?.type !== 'song') return;
  const heard = [...ai.finals.slice(-2), text].join(' ').split(/\s+/).filter(Boolean).slice(-12).join(' ');
  const m = matches(heard, songWords(service.songs[s.si]));
  if (m.n >= SONG_PAIRS_TO_SWITCH && m.share >= 0.3) Object.assign(s, { sungAt: ai.words + countWords(text), followed: true });
}
function singingHolds(it) {
  const s = service.song;
  if (!s) return true;
  if (it.kind === 'verse' && 'again' in it && it.confidence === 'high') {
    return detectReferences(songWords(service.songs[s.si])).some((r) => r.ref.book === it.ref.book && r.ref.ch === it.ref.ch && r.ref.v1 === it.ref.v1);
  }
  // a song the listener never made out (another language, loud music) gives no sign of ending: only a named verse replaces it
  return !s.followed || Math.max(ai.words, ai.heardWords) - s.sungAt < SONG_OVER_WORDS;
}
// a verse was read between two choruses and they sing on: the song returns (only that song, and only for a short while)
function backToSong(text) {
  if (!songAside || !isVerseLike(state.live) || state.blank) return false;
  if (Date.now() - songAside.at > 90000) { songAside = null; return false; }
  const si = service.songs.indexOf(songAside.song);
  if (si < 0 || Date.now() < ai.operatorHoldUntil) return false;
  const heard = [...ai.finals.slice(-1), text].join(' ').split(/\s+/).filter(Boolean).slice(-10).join(' ');
  let best = -1, top = 0;
  service.songs[si].parts.forEach((p, i) => { const m = matches(heard, p.lines.join(' ')); if (m.share >= 0.5 && m.n > top) { top = m.n; best = i; } });
  if (top < SONG_PAIRS_TO_START) return false;
  showSong(si, best, { auto: true });
  return true;
}
function songMayStart() {
  if (!$('auto').checked) return false;
  const live = state.blank ? null : state.live;
  if (!live || ['logo', 'service', 'offering', 'slide'].includes(live.type)) return true;
  if (live.type !== 'song' || service.song?.by !== 'heard') return false;
  return matches(lastWords(20), songWords(service.songs[service.song.si])).share < 0.2; // they've gone on to another song
}
// the part being sung now, from the last words heard
function partSung(song) {
  const heard = lastWords(12);
  let best = 0, top = 0;
  song.parts.forEach((p, i) => { const { n } = matches(heard, p.lines.join(' ')); if (n > top) { top = n; best = i; } });
  return best;
}
async function songHunt() {
  if (hunt.busy || ai.words - hunt.words < HUNT_WORDS || countWords(lastWords(24)) < HUNT_WORDS || !songMayStart()) return;
  if (state.live?.type === 'song' && !state.blank) { // from one song straight into another of the church's own
    const si = service.songs.findIndex((sg, i) => i !== service.song?.si && sg.category !== 'presentation' && reallySung(matches(lastWords(12), songWords(sg))));
    if (si >= 0) { hunt.words = ai.words; return showSong(si, partSung(service.songs[si]), { auto: true }); }
  }
  if (!songsOnline() || !aiOn() || navigator.onLine === false || Date.now() - hunt.at < hunt.gap) return;
  Object.assign(hunt, { busy: true, at: Date.now(), words: ai.words });
  try {
    const heard = lastWords(24);
    const named = await nameSong(lastWords(45));
    // ordinary talk: ask less and less often, until singing is heard again
    if (!named.singing || !named.title || named.confidence < 0.4) { hunt.gap = Math.min(hunt.gap * 1.6, HUNT_GAP_MAX_MS); return; }
    hunt.gap = HUNT_GAP_MS;
    const mayShow = () => songMayStart() && Date.now() >= ai.operatorHoldUntil;
    // the church's own copy of the song comes first, even when it was heard too badly to match by itself
    const own = service.songs.findIndex((sg) => sameName(sg.name, named.title) && matches(heard, songWords(sg)).n >= SONG_PAIRS_TO_SWITCH);
    if (own >= 0) { if (mayShow()) showSong(own, partSung(service.songs[own]), { auto: true }); return; }
    const hit = await songHeard(named, heard, reallySung);
    if (hit && hunt.refused.has(hit.id)) return;
    if (hit) {
      const song = await addOnlineSong(hit);
      if (!song) return;
      if (mayShow()) showSong(service.songs.indexOf(song), partSung(song), { auto: true });
      notify('ok', `Found “${song.name}” online`, `${hit.artist}. The words are in your songs now. Check them against what’s being sung.`, { key: 'song-found', ms: 9000,
        actions: [{ label: 'Remove it', run: () => { hunt.refused.add(hit.id); if (state.live?.type === 'song' && service.songs[service.song?.si] === song) $('clearScreenBtn').click(); deleteSong(song); } }] });
    } else if (named.confidence >= 0.75 && !hunt.told.has(named.title)) {
      hunt.told.add(named.title);
      notify('info', `This may be “${named.title}”`, 'The words heard don’t match closely enough to put it up by itself.', { key: 'song-maybe',
        actions: [{ label: 'Look it up', run: () => { openSec('songs'); $('songSearch').value = named.title; searchOnline(); } }] });
    }
  } catch (err) { console.warn('song search', err); hunt.gap = Math.min(hunt.gap * 2, HUNT_GAP_MAX_MS); } // no internet, or LRCLIB is busy: try again later, quietly
  finally { hunt.busy = false; }
}
// a song found online joins the church's own list, so it's there next Sunday, offline too, and can be edited
async function addOnlineSong(hit) {
  const have = service.songs.find((sg) => sg.source?.id === hit.id);
  if (have) return have;
  const taken = service.songs.some((sg) => sameName(sg.name, hit.name));
  const song = { name: taken ? `${hit.name} (${hit.artist.split(/,|&|\bfeat/)[0].trim()})` : hit.name, category: 'song', author: '', copyright: '', ccli: '', artist: hit.artist,
    source: { from: 'LRCLIB', id: hit.id }, lyrics: hit.lyrics, linesPer: 2, parts: parseLyrics(hit.lyrics, 2), hideParts: true, style: {} };
  return (await saveSong(song)) ? song : null;
}
function stepSong(dir) {
  const s = service.song;
  if (!s) return;
  const n = s.pi + dir;
  if (n >= 0 && n < service.songs[s.si].parts.length) showSong(s.si, n);
}
function renderParts() {
  const s = service.song;
  $('songParts').innerHTML = s ? service.songs[s.si].parts.map((p, i) => `<button data-p="${i}" class="${i === s.pi ? 'active' : ''}"
    data-tip-all title="${esc(p.lines.join(' / '))}">${esc(p.group || 'Part')} ${i + 1}</button>`).join('') : '';
}
$('songParts').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b && service.song) showSong(service.song.si, +b.dataset.p); };
// "Find online": what the search box says, looked up on LRCLIB, listed under the church's own songs
const online = { q: '', status: '', items: [], open: null, by: '' };
let onlineRun = 0, onlineTimer = 0;
/** songs online for what was typed (the Songs tab and the box in the top bar): { items, by } */
async function songsFor(q, still) {
  let items = await findSongs(q), by = '';
  // LRCLIB only knows titles and singers: for a line out of the song, the AI names it first
  if (!items.length && q.split(/\s+/).length >= 4 && aiOn() && still()) {
    const named = await nameSong(q, { typed: true }).catch(() => null);
    if (named?.title) {
      items = await findSongs(named.artist ? `${named.title} by ${named.artist}` : named.title);
      if (!items.length && named.artist) items = await findSongs(named.title);
      by = named.title;
    }
  }
  return { items, by };
}
async function searchOnline() {
  const q = $('songSearch').value.trim(), run = ++onlineRun;
  clearTimeout(onlineTimer);
  if (q.length < 2) return;
  Object.assign(online, { q, status: 'busy', items: [], open: null, by: '' });
  renderSongs();
  try {
    const r = await songsFor(q, () => run === onlineRun);
    if (run !== onlineRun) return;
    Object.assign(online, { status: 'done', items: r.items, by: r.by });
  } catch (err) {
    if (run !== onlineRun) return;
    online.status = 'failed';
  }
  renderSongs();
}
function onlineHTML(q) {
  if (!q) return '';
  const head = (t) => `<div class="on-head"><b>Online</b><span>${t}</span></div>`;
  if (online.q !== q) return `<button type="button" class="on-find" data-online>${icon('search', 16)}<span>Find “${esc(q.slice(0, 40))}” online</span><kbd>↵</kbd></button>`;
  if (online.status === 'busy') return `${head('')}<p class="on-note" role="status">Looking for “${esc(q.slice(0, 40))}”…</p>`;
  if (online.status === 'failed') return `${head('')}<p class="on-note" role="status">Couldn’t reach the online lyrics. Check the internet, then try again. <button type="button" class="link-btn" data-online>Try again</button></p>`;
  if (!online.items.length) return `${head('')}<p class="on-note" role="status">Nothing online for “${esc(q.slice(0, 40))}”. Try the song’s title and singer, like “Way Maker by Sinach”.</p>`;
  return `${head(online.by ? `closest to those words: “${esc(online.by)}”` : 'words added by the public, so read them first')}${online.items.map((x, i) => {
    const have = service.songs.some((sg) => sg.source?.id === x.id), open = online.open === i;
    return `<div class="song on-song ${open ? 'open' : ''}" data-on="${i}"><button type="button" class="on-name" data-onopen="${i}" aria-expanded="${open}"><span class="name">${esc(x.name)}</span><span class="snippet">${esc(x.artist)} · ${esc(x.lyrics.replace(/^\[Chorus\]\n/, '').split('\n')[0])}</span></button>
      <span class="on-acts">${have ? '<em>In your songs</em>' : `<button type="button" data-onadd="${i}">${icon('plus', 14)}Add</button>`}<button type="button" class="primary" data-onshow="${i}" title="Add and show: adds it to your songs and puts it on the screen">Show</button></span>
      ${open ? `<div class="on-words" tabindex="0" aria-label="Words of ${esc(x.name)}">${esc(x.lyrics)}</div>` : ''}</div>`; }).join('')}`;
}
const pickOnline = (i, show_) => takeOnline(online.items[i], show_);
async function takeOnline(hit, show_) {
  const song = hit && await addOnlineSong(hit);
  if (!song) return;
  if (show_) { ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS; showSong(service.songs.indexOf(song), 0); }
  else notify('ok', `Added “${song.name}”`, 'It’s in your songs now.', { key: 'song-added' });
}
function renderSongs() {
  const q = $('songSearch').value.trim();
  const all = service.songs.map((s, si) => ({ kind: 'song', si, pi: 0, name: s.name, snippet: s.parts[0]?.lines.slice(0, 2).join(' / ') || '' }))
    .filter((x) => service.songs[x.si].category !== 'presentation' && service.songs[x.si].parts.length);
  const list = q ? searchSongs(q, service.songs, 200) : all.sort((a, b) => a.name.localeCompare(b.name));
  $('songCount').textContent = q ? `${list.length} of ${all.length}` : `${all.length}`;
  const live = service.song?.si;
  $('songList').innerHTML = (list.length ? list.map((x) => `<div class="song ${x.si === live ? 'live' : ''}" data-si="${x.si}" data-pi="${x.pi || 0}">
    <span class="name">${highlight(x.name, x.marks)}</span><span class="n">${service.songs[x.si].parts.length} parts</span>
    <span class="snippet">${highlight(x.snippet, x.marks)}</span><button class="song-edit" data-edit="${x.si}" title="Edit the words">Edit</button></div>`).join('')
    : q ? `<p class="on-own">${all.length ? 'None of your songs match. ' : ''}<button type="button" class="link-btn" data-addsong>Type the words in yourself</button></p>`
    : all.length ? '' : `<div class="song-empty">
        <span class="song-empty-art" aria-hidden="true"><i></i><i></i><i></i>${icon('music', 22)}</span>
        <p><b>Your songs live here</b>Search a title above to bring the words in, or paste them once. During worship, click a song and step through it with ← and →.</p>
        <div class="se-acts"><button type="button" class="primary" data-addsong>${icon('plus', 14)}Add your first song</button></div>
        <small>Coming from EasyWorship, ProPresenter, OpenLP or FreeShow? <button type="button" class="link-btn" data-import>Bring your songs across</button></small></div>`) + onlineHTML(q);
}
$('songSearch').oninput = () => {
  clearTimeout(onlineTimer);
  renderSongs();
  // nothing of the church's own fits: look online by itself once the typing stops
  const q = $('songSearch').value.trim();
  if (q.length >= 4 && q !== online.q && !$('songList').querySelector('[data-si]')) onlineTimer = setTimeout(searchOnline, 900);
};
$('songSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchOnline(); } });
$('songList').onclick = (e) => {
  if (e.target.closest('[data-clear]')) { $('songSearch').value = ''; renderSongs(); $('songSearch').focus(); return; }
  if (e.target.closest('[data-import]')) { importer.open(); return; }
  if (e.target.closest('[data-online]')) { searchOnline(); return; }
  const on = e.target.closest('[data-onadd], [data-onshow]');
  if (on) { on.disabled = true; pickOnline(+(on.dataset.onadd ?? on.dataset.onshow), on.dataset.onshow != null); return; }
  if (e.target.closest('.on-words')) return;
  const op = e.target.closest('[data-on]');
  if (op) { const i = +op.dataset.on; online.open = online.open === i ? null : i; renderSongs(); $('songList').querySelector(`[data-onopen="${i}"]`)?.focus({ preventScroll: true }); return; }
  if (e.target.closest('[data-addsong]')) { const name = $('songSearch').value.trim(); studio.openSong(name ? { category: 'song', name, lyrics: '', linesPer: 2, parts: [], style: {} } : undefined); return; }
  const ed = e.target.closest('[data-edit]');
  if (ed) { studio.openSong(service.songs[+ed.dataset.edit]); return; }
  const c = e.target.closest('[data-si]');
  if (c) showSong(+c.dataset.si, +c.dataset.pi || 0);
};
const nextTheme = () => { const k = Object.keys(THEMES); return k[(k.indexOf(service.theme) + 1) % k.length]; };
$('themeBtn').onclick = () => setTheme(nextTheme());

// A new church (a new account, or a laptop that's never been named) finishes setting up on the onboarding page
// before the console appears: its name (laptop only; accounts named it already), logo and colour, then the
// projector link and how to start.
async function welcome() {
  const saveProfile = async (patch) => { Object.assign(service.profile, patch); await store.save('profile', service.profile); };
  if (!service.profile.name) await obChurch({ save: (name) => saveProfile({ name }) });
  const p = service.profile;
  const picked = await obLook({
    name: p.name, logo: p.logo, accent: p.colors.dark.accent,
    upload: (f) => store.upload(f, { maxW: 1200 }),
    save: ({ logo, accent }) => saveProfile({ logo, colors: { ...p.colors, dark: { ...p.colors.dark, accent } } }),
  });
  // they made it their own: show slides in the church's colours rather than the classic gold
  if (picked && (picked.logo || picked.accent.toLowerCase() !== ACCENTS[0][0])) service.theme = 'dark';
  await obVerse({ look: look(), save: async (id) => { if (id !== 'classic') await saveProfile({ scripture: scripture.withUse(p.scripture, id) }); } });
  newsSeen(); // all of it is new to them: the tour shows it
  const st = await serverStatus();
  await obReady({ name: p.name, projectorUrl: acct.on ? projectorLink() : st.projectorUrl || `${location.origin}/display.html` });
}

async function loadService() {
  let d;
  try { d = await store.load(); } catch (err) { obDone(); showError(err, { context: 'Couldn’t load your church’s slides', actions: [{ label: 'Try again', run: loadService }] }); return; }
  Object.assign(service, { mode: d.mode, profile: d.profile, slides: d.slides, songs: d.songs, media: d.media });
  if (acct.on ? acct.isNew : !service.profile.name) {
    try { await welcome(); } catch (err) { showProblem(err, 'Setup didn’t finish'); }
    acct.isNew = false;
  }
  setPreachingNotes(service.profile.preaching);
  renderServiceButtons();
  renderSongs();
  mediaCtl.render();
  renderSetupNudge();
  renderAccount();
  paymentReturn(); // back from Polar’s checkout (?paid=<checkout id>)
  setTheme(service.theme);
  $('churchName').textContent = service.profile.name || 'Pneuma';
  $('avatar').textContent = (acct.on ? acct.session.user.email : service.profile.name || 'P').trim()[0].toUpperCase();
  sessionsReady();
  if (document.body.dataset.view === 'church') renderChurch();
  obDone(); // everything is in place: fade the splash / onboarding away
  mediaCtl.keepCopies();
  if (document.body.dataset.view === 'live' || !document.body.dataset.view) {
    // first time here: a short walk through the console; otherwise what's new, unless a service is under way
    if (!tourSeen()) { newsSeen(); maybeTour(); } else setTimeout(() => { if (!state.live && !listening) news.maybe(); }, 900);
  }
}
loadService();

// Account → who's signed in and for which church (a profile header), and the projector link for TVs elsewhere
const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', operator: 'Operator', member: 'Member' };
function renderAccount() {
  const p = service.profile, local = service.mode === 'local';
  const name = (acct.on ? acct.church.name : p.name) || 'Your church';
  const badge = p.logo
    ? `<span class="acct-badge has-logo${p.logoOnDark === 'white' ? ' white' : ''}"><img src="${esc(p.logo)}" alt=""></span>`
    : `<span class="acct-badge">${esc(name.trim()[0]?.toUpperCase() || 'P')}</span>`;
  if (!acct.on) {
    $('acctBox').innerHTML = `<div class="acct-head">${badge}
      <div class="acct-id"><b>${esc(name)}</b><span>${local ? 'Running on this computer' : 'Saved in this browser only'}</span></div></div>
      <p class="acct-note">${local
        ? 'Slides, songs and past services are saved in the <b>library</b> folder on this laptop, and nobody needs to sign in. Accounts are for the online version, where several people and computers share one church.'
        : 'Everything you set up is kept in this browser. Use the online version to share it across computers.'}</p>`;
    $('projBox').hidden = true;
    return;
  }
  const others = acct.churches.filter((c) => c.id !== acct.church.id);
  const role = ROLE_NAMES[acct.role] || acct.role;
  $('acctBox').innerHTML = `<div class="acct-head">${badge}
      <div class="acct-id"><b>${esc(name)}</b><span>${esc(acct.session.user.email)}<i class="acct-role">${esc(role)}</i></span></div>
      <div class="acct-head-acts">
        ${others.length ? `<select data-a="switch" aria-label="Switch church"><option value="">Switch church…</option>${others.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>` : ''}
        <button type="button" data-a="out">Sign out</button></div></div>`;
  const canEdit = ['owner', 'admin'].includes(acct.role);
  const short = (link, key) => link.replace(/^https?:\/\//, '').replace(key, key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key);
  const many = acct.rooms.length > 1;
  const rows = acct.rooms.map((r) => {
    const link = projectorLink(r);
    return `<div class="proj-room" data-room="${esc(r.id)}">${many ? `<b>${esc(r.name)}${r.id === acct.room ? ' <i class="acct-role">This computer</i>' : ''}</b>` : ''}
      <div class="proj-link"><code data-tip-all title="${esc(link)}">${esc(short(link, r.display_key || ''))}</code>
        <button type="button" class="primary" data-a="copy">Copy link</button>
        <a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Open</a>
        ${canEdit && r.id !== 'main' ? '<button type="button" class="ghost-danger" data-a="unroom">Remove</button>' : ''}</div></div>`;
  }).join('');
  $('projBox').hidden = false;
  $('projBox').innerHTML = `<div class="proj-head"><span class="proj-icon">${icon('tv', 18)}</span>
      <div><h3>${many ? 'Rooms and projector links' : 'Projector link'}</h3><p>Open it on the computer connected to the TV, then press F11 for full screen. Any number of screens can open the same link${many ? '; each room shows only what its own console puts up' : ''}.</p></div></div>
    ${rows}
    ${canEdit ? `<div class="proj-foot"><span>Another service at the same time, like a youth church or overflow? Add a room: it gets its own link and listens on its own. Ministry runs up to 4 rooms.</span>
      <span class="room-add"><input type="text" id="roomName" maxlength="60" placeholder="Youth church" aria-label="New room name"><button type="button" data-a="room">Add room</button></span></div>
    <div class="proj-foot"><span>Link shared with the wrong person? Make a new one; TVs on the old link stop showing slides.</span>
      <button type="button" class="ghost-danger" data-a="rotate">Make a new link</button></div>` : ''}`;
  fillRooms();
}
// Settings → Room: which room this computer runs (only shown once the church has more than one)
function fillRooms() {
  const sel = $('roomPick');
  $('roomRow').hidden = !acct.on || acct.rooms.length < 2;
  if (!acct.on) return;
  sel.innerHTML = '';
  for (const r of acct.rooms) sel.add(new Option(r.name, r.id));
  sel.value = acct.room;
}
$('roomPick').onchange = () => {
  const was = listening;
  if (was) stopListening();
  setRoom($('roomPick').value);
  broadcast();
  renderAccount();
  notify('ok', `This computer runs ${currentRoom().name}`, 'Slides now go to that room’s projector link.');
  if (was) startListening();
};
async function accountAction(e) {
  const btn = e.target.closest('[data-a]'), a = btn?.dataset.a;
  const room = acct.rooms.find((r) => r.id === btn?.closest('[data-room]')?.dataset.room) || currentRoom();
  if (a === 'copy') {
    await navigator.clipboard?.writeText(projectorLink(room)).catch(() => {});
    btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1500);
  }
  if (a === 'out' && await ask(btn, { title: 'Sign out on this computer?', ok: 'Sign out', danger: false })) signOut();
  if (a === 'room') {
    const name = $('roomName').value;
    if (!name.trim()) { $('roomName').focus(); return; }
    {
      try { await addRoom(name.trim()); renderAccount(); notify('ok', `${name.trim()} added`, 'Open its projector link on that room’s TV, and pick the room in Settings on the computer that runs it.'); } catch (err) {
        showError(err, { context: 'Couldn’t add the room', actions: /plan/i.test(err.message) ? [{ label: 'See plans', run: () => go('account') }] : [] });
      }
    }
  }
  if (a === 'unroom' && await ask(btn, { title: `Remove ${room.name}?`, body: 'Its projector link stops working. Past services are kept.', ok: 'Remove room', danger: true })) {
    try { await removeRoom(room.id); renderAccount(); broadcast(); } catch (err) { showError(err, { context: 'Couldn’t remove the room' }); }
  }
  if (a === 'rotate' && await ask(btn, { title: 'Make a new projector link?', body: `${acct.rooms.length > 1 ? `For ${currentRoom().name} (this computer’s room). ` : ''}TVs using the old link stop showing slides until you open the new one on them.`, ok: 'Make new link', danger: true })) {
    try { await newProjectorLink(); renderAccount(); broadcast(); notify('ok', 'New projector link made', 'Open it on each TV; the old link has stopped working.'); } catch (err) { showError(err, { context: 'Couldn’t make a new link' }); }
  }
}
$('acctBox').onclick = accountAction;
$('projBox').onclick = accountAction;
$('projBox').onkeydown = (e) => { if (e.key === 'Enter' && e.target.id === 'roomName') $('projBox').querySelector('[data-a="room"]').click(); };
$('acctBox').onchange = (e) => { if (e.target.dataset.a === 'switch' && e.target.value) switchChurch(e.target.value); };

/* ---------------- your own songs and slides ---------------- */
// Added and edited here, saved by the laptop server into media/songs.json and media/slides.json (they stay on this
// computer). Lyrics are typed the way they're sung: an empty line between slides, a line like "Chorus" or "[Verse 2]"
// names the part, and a long part is cut into two lines per slide like the imported songs.

const PART_NAME = /^\[?\s*((?:verse|chorus|pre-?chorus|bridge|tag|intro|outro|refrain|ending|hook|interlude|vamp)(?:\s*\d+)?)\s*\]?\s*:?$/i;
// the slides a song's words make, each with where its words are in the text (so the editor can point at them)
function lyricSlides(text, per = 2) {
  text = String(text || '').replace(/\r/g, '');
  const blocks = [];
  let pos = 0;
  for (const m of text.matchAll(/\n\s*\n/g)) { blocks.push([pos, m.index]); pos = m.index + m[0].length; }
  blocks.push([pos, text.length]);
  const parts = [];
  let pending = ''; // a part name typed on its own, before an empty line: it names the slide after it
  for (const [a, b] of blocks) {
    let lines = [], off = a;
    for (const raw of text.slice(a, b).split('\n')) { const t = raw.trim(); if (t) lines.push({ t, s: off, e: off + raw.length }); off += raw.length + 1; }
    let group = pending;
    pending = '';
    const m = lines[0]?.t.match(PART_NAME);
    if (m) { group = m[1].replace(/^\w/, (c) => c.toUpperCase()); lines = lines.slice(1); }
    if (!lines.length) { pending = group; continue; }
    for (let i = 0; i < lines.length; i += per) {
      const sl = lines.slice(i, i + per);
      parts.push({ group: i ? '' : group, lines: sl.map((x) => x.t), range: [sl[0].s, sl[sl.length - 1].e] });
    }
  }
  return parts;
}
function parseLyrics(text, per = 2) { return lyricSlides(text, per).map(({ group, lines }) => ({ group, lines })); }
function lyricsText(song) { return song.parts.map((p) => `${p.group ? `[${p.group}]\n` : ''}${p.lines.join('\n')}`).join('\n\n'); }

async function saveLibrary(body) {
  try {
    for (const [part, value] of Object.entries(body)) await store.save(part, value);
    return true;
  } catch (err) {
    showProblem(err, 'Song not saved', { key: 'library' });
    return false;
  }
}
async function commitSongs(songs, liveSong) {
  if (!(await saveLibrary({ songs }))) return false;
  service.songs = songs; // a new list: song search and singing-along rebuild their index from it
  const si = liveSong ? songs.indexOf(liveSong) : -1;
  service.song = si >= 0 ? { ...service.song, si, pi: Math.min(service.song?.pi ?? 0, songs[si].parts.length - 1) } : null;
  renderParts();
  renderSongs();
  return true;
}
// songs are made and edited in the slide editor (js/studio.js), with the same canvas and look controls as slides
async function saveSong(song) {
  const liveSong = service.song ? service.songs[service.song.si] : null;
  const isNew = !service.songs.includes(song);
  const songs = isNew ? [...service.songs, song] : [...service.songs];
  if (!(await commitSongs(songs, liveSong))) return false;
  if (isNew) noteOperator(`added the song ${song.name}`);
  if (liveSong === song && service.song && !state.blank && state.live?.type === 'song') showSong(service.song.si, service.song.pi); // the TVs show the new words and look
  return true;
}
async function deleteSong(song) {
  if (!service.songs.includes(song)) return true;
  const liveSong = service.song ? service.songs[service.song.si] : null;
  return commitSongs(service.songs.filter((x) => x !== song), liveSong === song ? null : liveSong);
}
$('addSongBtn').onclick = (e) => { e.stopPropagation(); studio.openSong(); };
$('importSongsBtn').onclick = (e) => { e.stopPropagation(); importer.open(); };
// songs brought across from another program (js/importer.js): one save for all of them. A song with the same name
// as one already here is kept as it is, or with replace, swapped for the new words (keeping its look).
async function importSongs(incoming, { replace = false } = {}) {
  const liveSong = service.song ? service.songs[service.song.si] : null;
  const songs = [...service.songs];
  const at = new Map(songs.map((s, i) => [s.name.trim().toLowerCase(), i]));
  const r = { added: 0, replaced: 0, skipped: 0 };
  for (const s of incoming) {
    const k = s.name.trim().toLowerCase();
    if (at.has(k)) {
      if (!replace) { r.skipped++; continue; }
      const i = at.get(k);
      songs[i] = { ...s, style: songs[i].style && Object.keys(songs[i].style).length ? songs[i].style : s.style };
      r.replaced++;
      continue;
    }
    at.set(k, songs.length);
    songs.push(s);
    r.added++;
  }
  if ((r.added || r.replaced) && !(await commitSongs(songs, liveSong))) return null;
  if (r.added || r.replaced) noteOperator(`imported ${r.added + r.replaced} songs`);
  return r;
}
// the Media tab: pictures and videos (js/media.js); the importer for churches coming from other programs
mediaCtl = initMedia({
  service, store, esc, icon, ask, notify, showProblem, noteOperator,
  live: () => (!state.blank && state.live?.type === 'media' ? state.live : null),
  putUp: (p) => { ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS; show(p, true, { by: 'operator', did: 'media' }); markService('media'); },
  update: (p) => { state.live = p; broadcast(); },
  clear: () => $('clearScreenBtn').click(),
  openImport: (files) => importer.open(files),
  // a picture or video's own copy is saved at a new address: slides, songs and the scripture design using it follow
  moved: async (to) => {
    const walk = (v) => {
      let n = 0;
      for (const k of Object.keys(v || {})) { if (typeof v[k] === 'string') { if (Object.hasOwn(to, v[k])) { v[k] = to[v[k]]; n++; } } else if (v[k] && typeof v[k] === 'object') n += walk(v[k]); }
      return n;
    };
    if (walk(service.slides)) await store.save('slides', service.slides);
    if (walk(service.songs)) await store.save('songs', service.songs);
    if (walk(service.profile.scripture)) { await store.save('profile', service.profile); broadcast(); }
  },
});
const importer = initImporter({
  service, esc, icon, importSongs, media: mediaCtl,
  canVideo: () => store.canStoreVideo(),
  showSec: (id) => openSec(id),
});
paintIcons(document.querySelector('.deck [data-sec="media"]'));
// dropping another program's song files on the Songs tab opens the importer with them
{
  const songsSec = document.querySelector('.deck [data-sec="songs"]');
  songsSec.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  songsSec.addEventListener('drop', async (e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); importer.open(await droppedFiles(e.dataTransfer)); });
}

/* ---------------- buttons & keys ---------------- */
// "Show on TVs": screen picker (js/screens.js)
initScreens({ button: $('openDisplay'), pop: $('screensPop'), notice });
$('blankBtn').onclick = () => {
  ai.operatorHoldUntil = Date.now() + OPERATOR_HOLD_MS;
  const paused = mediaCtl?.blankChanged(!state.blank, state.live); // a video pauses while the screen is blank
  if (paused) state.live = paused;
  state.blank = !state.blank; noteOperator(state.blank ? 'blanked the screen' : `unblanked (${liveName()})`);
  record.event('screen', { did: state.blank ? 'blanked' : 'unblanked', by: 'operator' }); broadcast(); renderQueue(); };
$('prevBtn').onclick = () => step(-1);
$('wordViewBtn').onclick = toggleWordView;
$('nextBtn').onclick = () => step(1);
document.addEventListener('keydown', (e) => {
  if (e.target.matches?.('input, select, textarea')) { if (e.key === 'Escape') e.target.blur(); return; }
  if (document.querySelector('dialog[open]')) return; // the slide editor / song editor has its own keys
  if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key.toLowerCase() === 'b') $('blankBtn').click();
  else if (e.key.toLowerCase() === 'w') toggleWordView();
  else if (e.key.toLowerCase() === 'l') showLogo();
  else if (e.key.toLowerCase() === 't') setTheme(nextTheme());
  else if (e.key.toLowerCase() === 'v') { e.preventDefault(); openSec('bible'); }
  else if (e.key === '/') { e.preventDefault(); $('searchInput').focus(); }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); }
});


// scale the 1600×900 preview iframe to the panel
const frame = $('preview');
new ResizeObserver(() => { frame.style.transform = `scale(${frame.parentElement.clientWidth / 1600})`; }).observe(frame.parentElement);

/* ---------------- boot ---------------- */
// Bible version picker (remembered per computer)
function fillVersions() {
  const sel = $('version');
  sel.innerHTML = '';
  for (const v of VERSIONS.values()) sel.add(new Option(`${v.abbr} · ${v.name}${v.kind === 'yv' ? ' (YouVersion)' : ''}`, v.key));
  sel.value = VERSIONS.has(version.key) ? version.key : 'KJV';
}
try { version.key = version.base = localStorage.getItem('pneuma-version') || 'KJV'; } catch {}
fillVersions();
preload(version.key);
$('version').onchange = () => { showError(''); setVersion($('version').value); };
// What this server can do, and the YouVersion Bibles, are asked for now: indexing the verses keeps the page busy for a
// moment, and a list asked for after it reached the picker late.
const serverCan = fetch('/api/status').then((r) => r.json());
// The server only answers someone signed in, so the list is asked for once they are; and asked for again until it comes.
let versionsAsked = null;
function onlineVersions() {
  return (versionsAsked ||= serverCan.catch(() => fetch('/api/status').then((r) => r.json())).then(async (st) => {
    if (!st.hasYouVersion) return;
    await signedIn;
    if ((await loadYouVersion()).length) fillVersions();
  }).catch((err) => { versionsAsked = null; console.warn('Online Bible versions:', err.message); }));
}
(async function keepAsking(wait = 2000) {
  await onlineVersions();
  if (!versionsAsked) setTimeout(() => keepAsking(Math.min(60000, wait * 2)), wait);
}());
addEventListener('online', () => onlineVersions());

// Start fills up as the Bible comes in, and is ready to press when it's full
const micWrap = $('micBtn').parentElement;
const loaded = (part) => { micWrap.classList.toggle('loading', part < 1); micWrap.style.setProperty('--loaded', part); };
let part = 0.08;
loaded(part);
await loadData((t) => { setStatus(t === 'Ready' ? 'Indexing verses…' : t); loaded(part += 0.26); });
biblePane.refresh();
loaded(0.95);
await new Promise((r) => setTimeout(r, 60)); // time for that to be drawn: indexing keeps the page busy
buildSearchIndex();
warmUp(); // the search bar's indexes
setStatus('Ready');
if (omni.q) doSearch();
$('micBtn').disabled = false;
loaded(1);
loadTags(); // word-by-word Strong's numbers (2 MB), in the background
loadXrefs(); // the map of linked verses (2 MB)
// meaning search: every verse's plain meaning and the ways preachers say it (6 MB), indexed in the background
startMeaningSearch(); // meaning vectors: a small model on this laptop, in the background (js/meaning.js)
fetch('data/meanings.json').then((r) => r.json()).then((d) => { buildMeaningIndex(d.v); console.info('Meaning search ready'); })
  .then(() => new Promise((r) => setTimeout(r, 50))).then(() => detectStrongs('warm up')) // its one-off index build (a second or more on a slow laptop) happens now, not mid-sermon
  .catch((err) => console.warn('meaning search unavailable:', err.message));

enhanceSelects();
$('tourBtn').onclick = () => { go('live'); setTimeout(() => startTour(), 250); };

// Listening: Pneuma's own listener for everyone since 31 Dec 2026 (free, on this computer), applied once to every
// computer; a listener picked after that stays. A browser that can't run it takes AssemblyAI 3.7 Realtime.
// Deciding: Jev and Gemini both deciding (14 Dec 2026): Jev answers in ~0.75s when
// the searches offer the verse, Gemini knows the verses they don't ("now all that I know I've told you… you are my
// friend", John 15:15); the first confident answer goes up. On 14 of Dec 13's moments Jev alone got 12, Gemini 13,
// each missing one the other had. Applied once to computers that had other choices saved; after that, whatever the
// operator picks in Settings is remembered.
// Since 1 Jan 2027 the verses are decided on this computer (js/ai.js askLocal: free, ~0.3 s), applied once to every
// computer; only the word reader (Greek and Hebrew meanings) still asks the AI online.
const DEFAULT_ENGINE = 'local', DEFAULT_LISTENER = ownListenerWorks() ? 'pneuma' : 'assembly37';
try {
  const had = localStorage.getItem('pneuma-defaults') || '';
  if (had !== '2027-01-01') {
    if (had !== '2026-12-31') localStorage.setItem('pneuma-listener4', DEFAULT_LISTENER); // the listener picked since stays
    localStorage.setItem('pneuma-engine', DEFAULT_ENGINE);
    localStorage.setItem('pneuma-defaults', '2027-01-01');
  }
} catch {}
// AI engine picker (remembered per computer)
for (const [k, e] of Object.entries(ENGINES)) $('engine').add(new Option(`AI: ${e.label}`, k));
let savedEngine = DEFAULT_ENGINE;
try { savedEngine = localStorage.getItem('pneuma-engine') || DEFAULT_ENGINE; } catch {}
$('engine').value = ENGINES[savedEngine] ? savedEngine : DEFAULT_ENGINE;
$('engine').onchange = () => { try { localStorage.setItem('pneuma-engine', $('engine').value); } catch {} ai.warnedFallback = false; setAIStatus(''); };
try {
  const st = await serverCan;
  ai.hasKey = st.hasKey;
  ai.hasDeepgram = st.hasDeepgram;
  ai.hasAssembly = st.hasAssembly;
  if (st.projectorUrl) $('openDisplay').title = `Projector link: open ${globalThis.PNEUMA_CHANNEL ? projectorLink() : st.projectorUrl} there`;
} catch { ai.hasKey = false; }
if (!ai.hasKey && $('engine').value !== 'local') setAIStatus('AI off: start with start.sh and put your OpenRouter key in .env', true);
// listener: what this computer used last, else Pneuma's own (also for one that's gone from the list, or whose key is missing)
let savedListener = null;
try { savedListener = localStorage.getItem('pneuma-listener4'); } catch {}
$('listener').value = LISTENERS[savedListener] ? savedListener : DEFAULT_LISTENER;
if ($('listener').value === 'deepgram' && !ai.hasDeepgram) $('listener').value = DEFAULT_LISTENER;
if (LISTENERS[$('listener').value]?.kind === 'assemblyai' && !ai.hasAssembly) $('listener').value = 'pneuma';
readyOwnListener();
// The listener works in any modern browser.
loadSession(); // picks up the slide, transcript, Detected queue and passage context from before an accidental refresh
