import { BOOKS, loadData, versePayload, strongsPayload, refLabel, verseCount, chapterCount, strongsEntry, verseText, loadTags, verseWords, wordVersePayload, meaningsOf, findWord, loadXrefs, xrefsOf, verseId, refOfId } from './bible.js';
import { detectReferences, detectStrongs, NEXT_RE, normalize, bookCue } from './detect.js';
import { decide, ENGINES, onScreenWords, anticipate, askWord, WORD_CUE, setPreachingNotes } from './ai.js';
import * as store from './store.js';
import { initStudio, LAYOUTS } from './studio.js';
import { bibleBrowser } from './biblepane.js';
import { ask } from './confirm.js';
import { acct, signOut, switchChurch, projectorLink, newProjectorLink } from './account.js';
import { notify, dismiss, showProblem } from './notify.js';
import { buildSearchIndex, spokenTokens, searchVerses, buildMeaningIndex, meaningIndexReady, searchMeaningText } from './search.js';
import { VERSIONS, loadYouVersion, inVersion, preload, prefetchNext, spokenVersion, versionKeyFor, verseInEvery } from './versions.js';
import { ProListener, DeepgramListener, AssemblyAIListener, ElevenLabsListener, LISTENERS, safeCut, endsOpenNumber } from './listener.js';
import { searchAll, searchSongs, warmUp } from './lookup.js';
import { icon, paintIcons } from './icons.js';
import { enhanceSelects } from './dropdown.js';
import { focusVoice } from './voice.js';
import { initScreens } from './screens.js';
import { record, initSessions, sessionsReady } from './sessions.js';
import { initPages, renderChurch, go } from './pages.js';
import { initQuick } from './quick.js';
import { penLogo } from './logo.js';
import { openSec } from './layout.js'; // resizable / collapsible panels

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
};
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
      live: state.live, blank: state.blank, ctx: state.ctx, items: state.items, word: state.word || null,
      shown: [...state.shown], recentBooks: state.recentBooks, recent: [...state.recent],
      finals: ai.finals, auto: $('auto').checked, lang: $('lang').value,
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
  if (saved.lang) $('lang').value = saved.lang;
  if (saved.transcript) transcript.innerHTML = saved.transcript;
  if (saved.live) {
    if (saved.live.type === 'wordverse' && saved.word) state.word = saved.word; // show() leaves state.word alone for this type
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
  state.recent = new Map(); state.shown = new Map(); state.word = null;
  showSeq++; shownPayload = null; // the version-rewritten copy of the slide is what the TVs were still being sent
  lastWordBase = null;
  ai.finals = [];
  transcript.innerHTML = EMPTY_TRANSCRIPT; followTranscript = true;
  renderQueue();
  const q = $('queue'); if (q) q.innerHTML = EMPTY_QUEUE;
  if (version.temp) setVersion(version.base, { reshow: false });
  try { localStorage.removeItem(SESSION_KEY); } catch {}
  showError('');
  broadcast();
  renderQueue();
}
$('clearBtn').onclick = async () => {
  const title = await record.end();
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
  state.live = null; state.blank = false; state.word = null;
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
function show(payload, anchor = true) {
  // a verse in the book he just sent everyone to is the new passage, however it was found
  if (isVerseLike(payload) && activeCue()?.book === payload.ref?.book) anchor = true;
  if (isVerseLike(payload) && anchor) state.cue = null;
  state.live = payload;
  state.blank = false;
  record.shown(payload);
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
const version = { key: 'KJV', base: 'KJV', temp: false, askedAt: 0 };
let showSeq = 0, shownPayload = null;
function broadcast() {
  const payload = { ...(state.blank ? { blank: true } : (shownPayload || state.live || { blank: true })), theme: service.theme, font: service.font, brand: brand() };
  channel.postMessage({ kind: 'show', payload });
  // also through the server, so a projector screen on another device (TV, laptop, iPad output) gets it too
  // (pictures kept inside this browser are left out there: they're too big to send each time)
  const body = JSON.stringify({ payload }, (k, v) => (typeof v === 'string' && v.startsWith('data:') ? '' : v));
  // with accounts, each church has its own channel: only its TVs get its slides
  const ch = globalThis.PNEUMA_CHANNEL;
  fetch(ch ? `/api/display?ch=${ch}` : '/api/display', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
  updateWordViewBtn();
  $('blankBtn').classList.toggle('active', state.blank);
  saveSession(); // don't wait for the autosave interval/beforeunload: an automated/CDP-driven reload can skip those
}
channel.onmessage = (e) => { if (e.data?.kind === 'hello') broadcast(); };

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
  if (state.live?.type === 'song' && !state.blank) return stepSong(dir);
  const r = isVerseLike(state.live) ? (state.word?.base || state.live.ref) : state.ctx;
  if (!r) return;
  let { book, ch } = r;
  let v = (dir > 0 ? (r.v2 || r.v1) : r.v1) + dir;
  if (v < 1) { if (ch > 1) { ch--; v = verseCount(book, ch); } else return; }
  if (v > verseCount(book, ch)) { if (ch < chapterCount(book)) { ch++; v = 1; } else return; }
  show(versePayload({ book, ch, v1: v, v2: null }));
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
    show(strongsPayload(state.word.id));
  } else if (state.live?.type === 'strongs' && lastWordBase && verseHas(lastWordBase, state.live.id)) {
    wordMode.inVerse = true;
    const keep = lastWordView?.id === state.live.id ? lastWordView : {};
    showWord(lastWordBase, state.live.id, { swap: keep.swap || '', focus: keep.focus });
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
function showWord(base, id, { swap = '', said = '', focus } = {}) {
  const f = focus !== undefined ? focus : pickFocus(base, id, said);
  const p = wordVersePayload(base, id, { focus: f, swap });
  if (!p) return show(strongsPayload(id));
  state.word = { base, id, focus: f, swap };
  show(p);
}
// Word studies by meaning (js/ai.js askWord). The moment he says "Greek", "Hebrew", "the original"… with a verse on
// screen, an AI starts reading him: which word of the verse is he explaining, and what does he say it means
// ("workmanship… a Greek word poema, it means we are his masterpiece"). The word study and its meaning go up as soon
// as it knows, without waiting for the word study to be on screen first. It keeps reading for ~45 words after the
// cue, and for the first 2 minutes of a word study (he often gives the meaning a little later); one question at a time.
const SWAP_SURE = 0.6, SWAP_WINDOW_MS = 120000, SWAP_EVERY_WORDS = 3, CUE_WORDS = 45;
const swapCheck = { key: '', since: 0, cueAt: -1e9, words: -1, busy: false, again: false };
function wordSwapCheck(text = '') {
  const base = liveVerse();
  if (!base || !ai.hasKey || !$('auto').checked) return;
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
  swapCheck.words = total;
  swapCheck.busy = true;
  const verse = [];
  for (let v = base.v1; v <= Math.min(base.v2 || base.v1, base.v1 + 2); v++) verse.push(verseText(base.book, base.ch, v));
  const said = `${ai.finals.slice(-4).join(' ')} ${text}`.split(/\s+/).filter(Boolean).slice(-50).join(' ');
  const highlighted = study ? `${state.live.verses.flatMap((v) => v.parts.filter((x) => x.hl).map((x) => x.t)).join(' ')}=${state.word.id}${state.word.swap ? `, shown as "${state.word.swap}"` : ''}` : '';
  const asked = refLabel(base);
  askWord({ verse: `${asked}: ${verse.join(' ')}`, words: liveWordList(), highlighted, said })
    .then((r) => {
      const now = liveVerse();
      if (!now || refLabel(now) !== asked || r.confidence < SWAP_SURE || !strongsEntry(r.id) || !verseHas(now, r.id)) return;
      // the word he's explaining isn't up yet: put the word study up (the rules or the main AI may have got there first)
      // straight up, not through the Detected list: that list skips anything heard in the last 30 s, and the main AI's
      // pick of this same word is often heard during the hold after he named the verse, so it was only listed. A word
      // study of the verse on screen keeps that verse up, so the hold has nothing to protect here.
      if (state.live?.type !== 'wordverse' || state.word?.id !== r.id) {
        const it = { kind: 'strongs', id: r.id, confidence: 'high', why: `AI: the word he's explaining${r.english ? ` (“${r.english}”)` : ''}` };
        it.key = itemKey(it);
        state.recent.set(it.key, { at: Date.now(), confidence: 'high' });
        project(it, { auto: true });
      }
      if (r.english && state.word?.id === r.id) {
        const orig = state.live.verses.flatMap((v) => v.parts.filter((x) => x.hl).map((x) => x.t)).join(' ').toLowerCase();
        if (r.english.toLowerCase() !== orig) setSwap(r.english);
      }
    })
    .catch(() => {})
    .finally(() => { swapCheck.busy = false; if (swapCheck.again) { swapCheck.again = false; wordSwapCheck(); } });
}
function setSwap(word) {
  if (state.live?.type !== 'wordverse' || !state.word || !word || word === state.word.swap) return false;
  showWord(state.word.base, state.word.id, { swap: word, focus: state.word.focus });
  return true;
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
// Chrome only finishes a sentence when the speaker pauses; a pastor who never pauses stays grey for a minute, and
// everything waiting on finished text waits with him. So once ~25 words are pending, all but the last few (which
// Chrome may still correct) are taken as finished here; Chrome's own final then only adds the words after them.
const SOFT_AT = 10, SOFT_KEEP = 4;
let softDone = 0; // words of Chrome's current sentence already taken as finished
function chromeInterim(full) {
  const w = full.trim().split(/\s+/).filter(Boolean);
  if (w.length - softDone >= SOFT_AT) {
    const upto = softDone + safeCut(w.slice(softDone), w.length - SOFT_KEEP - softDone), piece = w.slice(softDone, upto).join(' ');
    if (upto > softDone) { // 0: only a reference so far, it stays grey until it's whole
      softDone = upto;
      clearTimeout(interimTimer);
      dropQueuedInterim();
      onFinal(piece, { soft: true });
    }
  }
  const rest = w.slice(softDone).join(' ');
  setInterim(rest);
  if (rest) queueInterim(rest);
}
function chromeFinal(full) {
  const rest = full.trim().split(/\s+/).filter(Boolean).slice(softDone).join(' ');
  softDone = 0;
  clearTimeout(interimTimer);
  dropQueuedInterim();
  setInterim('');
  if (rest) onFinal(rest);
}
// Live listeners that say themselves which words are finished (AssemblyAI): no guessing by word count
function liveInterim(text) {
  setInterim(text);
  if (text) queueInterim(text);
}
function liveFinal(text, { soft = false } = {}) {
  clearTimeout(interimTimer);
  dropQueuedInterim();
  setInterim('');
  if (text) onFinal(text, { soft });
}
// a finished sentence replaces its interim: never check the stale interim after it (a "next" in it would step twice)
function dropQueuedInterim() { clearTimeout(queuedTimer); queuedTimer = null; queuedInterim = null; }

// Mid-sentence detection. The listener streams "interim" words while the pastor talks.
// A full reference ("John 3:16") fires at once; a bare chapter waits for another word after it,
// so "John 3:1…" never fires before "…6" arrives. If the pastor pauses right after it, we fire after ~0.4s.
let interimTimer = null;
let tail = ''; // last few words of the previous piece: a reference is often split across two ("Song of" | "Solomon chapter five")
function handleInterim(text) {
  clearTimeout(interimTimer);
  ai.heardWords = ai.words + countWords(text);
  const words = text.trim().split(/\s+/);
  if (words.length > 1) handleText(`${tail} ${words.slice(0, -1).join(' ')}`, { interim: true, fresh: words.slice(0, -1).join(' '), settled: false });
  // "Acts ten forty…" may still get its "three": a tens number at the end waits a little longer
  interimTimer = setTimeout(() => handleText(`${tail} ${text}`, { interim: true, fresh: text }), endsOpenNumber(text) ? 1200 : 400);
  followAlong(text);
  quickQuote(text);
  meaningCheck(text);
  songFollow(text);
  nextCommand(text, ai.words);
  wordSwapCheck(text);
  translationCheck(text);
}

// "Next", "next", "next please": the pastor steps through the passage by voice and talks fast. This runs on the
// laptop the moment the word is heard (it used to wait for the AI, whose late answers each stepped once more: four
// "next"s on 1 John 1:9 ended on verse 14). Each spoken "next" counts once, though the listener reports it twice
// (while he speaks, then as the finished sentence); "next… next… next" said while he waits is one step.
const NEXT_WORD = /\b(?:next(?:\s+(?:verse|slide|one|please|quickly|again))*(?=\s*(?:[.,!?;:]|$|next\b|please\b|quickly\b|verse\b|slide\b|one\b))|following verse|verse after that|(?:turn|move|go|push) (?:the verse |it |the slide )?forward)/gi;
const NEXT_REPEAT_MS = 2500;
const SPOKEN_HOLD_MS = 6000;
// after he names a verse he reads or retells it, often with another verse's words mixed in ("Acts 10:43… through
// this man is preached unto you", which is Acts 13:38): for this many words a quote or meaning match only lists
const NAMED_HOLD_WORDS = 35;
const namedHold = (words) => words - (ai.namedAt ?? -1e9) < NAMED_HOLD_WORDS;
const nextSaid = { pos: -1, at: 0 };
function nextCommand(text, startWord) {
  const live = liveVerse();
  if (!live || !$('auto').checked || state.live?.whole) return;
  for (const m of text.matchAll(NEXT_WORD)) {
    const pos = startWord + countWords(text.slice(0, m.index)); // where in the sermon this "next" was said
    if (pos <= nextSaid.pos + 1) continue; // the same "next" again (the finished sentence repeats what we heard)
    nextSaid.pos = pos;
    if (Date.now() - nextSaid.at < NEXT_REPEAT_MS) continue; // still asking for the same step
    const end = live.v2 || live.v1;
    if (end >= verseCount(live.book, live.ch)) return;
    nextSaid.at = Date.now();
    const ref = { book: live.book, ch: live.ch, v1: end + 1, v2: null };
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

function handleText(text, { interim = false, fresh = text, settled = true } = {}) {
  if (!interim) askedVersion(fresh); // includes the end of the previous piece: "…here it means" | "even"
  let items = [];
  // the words carried over from the last piece only complete a reference split across the cut ("Song of" |
  // "Solomon 2"); a reference wholly inside them was already handled there, with the words before it
  const carried = text.length > fresh.length ? normalize(text.slice(0, text.length - fresh.length)).length : 0;
  const found = detectReferences(text, callCtx()).filter((r) => r.at == null || r.at + r.heard.length > carried);
  // a book cue ("come to Hebrews…") counts for what he says next, not for the verse calls earlier in this same piece
  const cue = bookCue(fresh);
  if (cue !== null && cue !== state.ctx?.book && cue !== activeCue()?.book && !found.some((r) => r.ref.book === cue)) state.cue = { book: cue, at: Date.now() };
  for (const r of found) {
    if (r.heard === 'next verse') continue; // stepping is handled by nextCommand(), once per spoken "next"
    // "teaching you from Leviticus 4, 5, 6 on to 21": a survey, nothing specific to show — not even in the list
    if (r.passing) continue;
    // "come to Hebrews chapter 10": no verse yet, so nothing to show. Remember the chapter: his next "from the
    // verse 1" is Hebrews 10:1 at once. The chapter waits in the list in case the operator wants it up.
    if (!r.ref.v1 && r.confidence !== 'low') {
      if (!interim) state.cue = { book: r.ref.book, ch: r.ref.ch, at: Date.now() };
      items.push({ kind: 'verse', ...r, confidence: 'low', heard: `${r.heard} (chapter)` });
      continue;
    }
    // said again just now ("let's go back to Hebrews 10:4"), not just re-read from the end of the last piece
    const again = !interim && r.confidence === 'high' && normalize(fresh).includes(r.heard);
    items.push({ kind: 'verse', ...r, ref: fixJohn(r.ref, r.heard), again });
  }
  // several verses in one breath: the one said last is where he's going ("So 1 John 1:9 can't mean that… come to
  // chapter 3, go to verse 5" → 1 John 3:5), so it goes first and is the one put on screen
  items.sort((x, y) => (y.at ?? -1) - (x.at ?? -1));
  let words = detectStrongs(text, state.ctx);
  // If we clearly heard the word itself, drop weaker guesses; never flood the queue
  if (words.some((s) => s.score >= 8)) words = words.filter((s) => s.score >= 6);
  for (const s of words.slice(0, 3)) {
    // only a famous word said outright or an explicit Strong's number goes straight on screen; sound-alikes wait for the AI/operator
    items.push({ kind: 'strongs', id: s.id, why: s.why, score: s.score, confidence: s.score >= 9 ? 'high' : s.score >= 6 ? 'medium' : 'low' });
  }
  const live = liveVerse();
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
  // Partial speech can still change, so only act on it when we're sure; the final text catches the rest
  if (interim) items = items.filter((it) => it.confidence === 'high');
  // still talking: a bare chapter with fewer than 2 words after it may still turn into a survey
  // ("Leviticus 4, 5" → ", 6 on to 21") or a range; it goes up once he's moved on, or after a short
  // pause (the 0.4s timer). A full reference ("John 3:16") goes up the instant it's heard.
  if (interim && !settled) {
    const said = normalize(text);
    const wordsAfter = (heard) => countWords(said.slice(said.lastIndexOf(heard) + heard.length));
    items = items.filter((it) => it.kind !== 'verse' || it.ref.v1 || !it.heard || wordsAfter(it.heard) >= 2);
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
    const holding = ['song', 'offering', 'logo', 'slide'].includes(state.live?.type) && !state.blank; // operator's slide stays up
    if ($('auto').checked && allowAuto && !autoDone && confident && !holding) {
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
      project(it, { auto: true });
      rec.shown = true;
      onProject();
    }
  }
  const freshKeys = new Set(fresh.map((x) => x.key));
  // newest utterance on top, best match first; a word or verse heard again moves up instead of appearing twice
  state.items = [...fresh, ...state.items.filter((x) => !freshKeys.has(x.key))].slice(0, 60);
  renderQueue();
  return fresh;
}

/* ---------------- AI step (quotes, paraphrases, word studies) ---------------- */
const ai = { heardWords: 0, projWords: 0, inFlight: 0, queue: [], seq: 0, lastProjectedSeq: 0, finals: [], words: 0, checkedAt: 0, hasKey: false, alt: [] };
const CHROME_FRESH_MS = 8000; // Chrome heard something this recently: it's the transcript, Whisper is the second opinion
let chromeHeardAt = 0;
const AI_MAX_PARALLEL = 3;
const AUTO_AT = 0.6;  // AI at least this sure → straight on screen
const LIST_AT = 0.4;
const HOME_AT = 0.45; // …or this sure, when the verse is in the chapter being preached or the main text  // at least this sure → waits in the Detected list
const JEV_CROSS_BOOK_AT = 0.7; // Jev naming a different book is only trusted straight to screen above this

// latest = what was just said (search runs on this); context = the sentences before it
// The listener sends short pieces (fast), but a quote is often split across two of them, so the AI always reads
// the last two pieces together ("in Isaiah 61 it says the spirit of the Lord is upon" + "me… to preach the gospel").
// A sliding window over the speech, not over the listener's pieces: Chrome hands over whole paragraphs, and a
// paragraph can hold four quotes ("David will say… Job will say… Joshua… Jeremiah…"). Looking at only its end missed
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
    alt: ai.alt.filter((x) => Date.now() - x.at < 20000).map((x) => x.t).join(' '),
    liveWords: liveWordList(),
    meaningHits: ahead.hits.map((h) => refLabel(h.ref)).join(', '),
    point: ahead.point,
    operator: operatorNotes(),
    ready: [...ahead.expected.keys()].slice(0, 15).map((id) => refLabel(refOfId(id))).join(', '),
  };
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
  return `${state.live.label} — "${state.live.verses.map((v) => v.t).join(' ').slice(0, 300)}"`;
}
function setAIStatus(text, isError = false) {
  $('aiStatus').textContent = text;
  $('aiStatus').classList.toggle('err', isError);
}
// Every finished sentence gets checked (never dropped); mid-sentence checks are extras, skipped when busy.
function scheduleAI(win, { final = false } = {}) {
  if ($('engine').value === 'off' || !ai.hasKey) return;
  const job = { win, seq: ++ai.seq };
  if (ai.inFlight < AI_MAX_PARALLEL) runAI(job);
  else if (final) { ai.queue.push(job); ai.queue = ai.queue.slice(-3); } // never fall far behind the pastor
}
async function runAI({ win, seq }) {
  ai.inFlight++;
  const engineKey = $('engine').value;
  // "Jev + Gemini": both look at the same words at once; the first confident answer goes on screen
  const engines = engineKey === 'both' ? ['jev', 'gemini'] : [engineKey];
  const onScreen = liveLabel(), ctx = state.ctx;
  try {
    await Promise.all(engines.map(async (k) => {
      try { handleAIResult(await decide(k, win, onScreen, ctx, { fallback: engines.length === 1 }), seq, k, win); }
      catch (err) { setAIStatus(`AI error (${k}): ${err.message.slice(0, 110)}`, true); showProblem(err, 'The AI didn’t answer', { key: 'ai', kind: 'warn' }); }
    }));
  } finally {
    ai.inFlight--;
    if (ai.queue.length) runAI(ai.queue.shift());
  }
}

function handleAIResult(r, seq, engineKey, win = null) {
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
        const inPassage = home(state.ctx) || home(activeCue());
        let c = inPassage && v.confidence >= HOME_AT ? 'high' : tag(v.confidence);
        if (!c) continue;
        // Jev only matches words; it can't tell he announced another book, so a borderline cross-book pick waits
        // in the list — but once it's this sure (quoting-ness × choice already folds both in), trust it like any other.
        if (engineKey === 'jev' && state.ctx && v.ref.book !== state.ctx.book && v.confidence < JEV_CROSS_BOOK_AT) c = 'low';
        if (reading && !insideLive(v.ref)) c = 'low'; // he's reading the verse on screen: suggest, don't replace it
        items.push({ kind: 'verse', ref: v.ref, confidence: c, anchor: named.has(v.ref.book) || activeCue()?.book === v.ref.book, heard: `AI ${Math.round(v.confidence * 100)}%` });
      }
      // "here kai means even": the AI heard which meaning he gave the word on screen
      if (r.swap && state.live?.type === 'wordverse' && (!r.word || r.word.id === state.word?.id)) setSwap(r.swap);
      if (r.word && tag(r.word.confidence)) {
        items.push({ kind: 'strongs', id: r.word.id, confidence: tag(r.word.confidence), why: `AI ${Math.round(r.word.confidence * 100)}%` });
      }
      // a late answer about older speech must not replace something newer on screen — but Jev and Gemini
      // share the same seq (they're answering the same utterance), so a tie must still be allowed to project,
      // or whichever of the two happens to resolve first permanently locks out the other's answer.
      const fresh = ingest(items, { allowAuto: seq >= ai.lastProjectedSeq && Date.now() >= (ai.holdUntil || 0), onProject: () => { ai.lastProjectedSeq = Math.max(ai.lastProjectedSeq, seq); } });
      if (fresh.length) addAILine(r.meant, fresh);
      setAIStatus(`${r.engine} · ${(r.ms / 1000).toFixed(1)}s${fresh.length ? ' · found ' + fresh.map(itemKey).join(', ') : ''}`);
      if (r.fallbackReason && !ai.warnedFallback) {
        ai.warnedFallback = true;
        notify('warn', 'Jev isn’t answering', `Using ${r.engine} instead for now.`, { key: 'jev', detail: r.fallbackReason });
      }
    }
}

// A finished sentence: rules first (instant), then the AI on the last ~30 words
function onFinal(text, { soft = false } = {}) {
  finalText = text;
  try {
    // references he said first: a quote check must know he just named a verse in these same words
    const found = handleText(`${tail} ${text}`, { fresh: text });
    followAlong(text);
    quickQuote(text);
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
  if (ahead.busy || !ai.hasKey || $('engine').value === 'off') return;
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
  const readyHit = hits.slice(0, 3).find((h) => ready.has(h.id) && h.score >= READY_AT && hits.every((x) => x === h || h.score >= x.score * 1.25));
  let item = null;
  if (readyHit) item = { ref: refOfId(readyHit.id), confidence: 'high', heard: `${ready.get(readyHit.id)} · meaning ${Math.round(readyHit.score)}` };
  else if ((clear && (a.score >= SURE_AT || (a.score >= CUED_AT && CUE.test(spoken))))
    || ((!b || a.score >= b.score * NAMED_CLEAR) && clear && a.score >= NAMED_AT && QUOTE.test(spoken))) item = { ref: refOfId(a.id), confidence: 'high', heard: `meaning ${Math.round(a.score)}` };
  else if (clear && a.score >= MEANING_LIST_AT) item = { ref: refOfId(a.id), confidence: 'low', heard: `meaning ${Math.round(a.score)}` };
  if (!item) return;
  if (namedHold(total) && item.confidence === 'high' && !insideLive(item.ref)) item.confidence = 'low';
  item.ref = fixJohn(item.ref, spoken);
  ingest([{ kind: 'verse', ...item }], { onProject: () => { ai.lastProjectedSeq = ai.seq + 1; thinkAhead({ soon: true }); } });
}

function project(it, { auto = false } = {}) {
  // whatever goes up (by him, the AI, or the operator's click) counts as shown: heard again later it never comes back
  // by itself (only a pick that was held back and never shown gets another chance, see ingest)
  { const k = itemKey(it), r = state.recent.get(k); if (r) r.shown = true; else state.recent.set(k, { at: Date.now(), confidence: 'high', shown: true }); }
  // a version the pastor asked for is temporary: a verse said in the same breath uses it, the next one goes back to KJV
  if (auto && it.kind === 'verse' && version.temp && Date.now() - version.askedAt > 8000) setVersion(version.base, { reshow: false });
  if (it.kind === 'strongs' && wordMode.inVerse && !it.asCard) {
    const base = liveVerse();
    if (base && verseHas(base, it.id)) {
      const r = showWord(base, it.id, { said: it.said || ai.finals.slice(-2).join(' ') });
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
  show(it.kind === 'verse' ? versePayload(it.ref) : strongsPayload(it.id), anchor);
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
  if (it.kind === 'verse') pro?.setKeyterms?.(originalWords(it.ref));
  addProjectLine(it, auto, before);
}
// "▶ 1 John 2:12 · he said it" in the transcript, right where it happened: which verse went up, and why
function projectReason(it, auto) {
  if (!auto) return 'you put it up';
  if (it.kind === 'strongs') return `word study: ${strongsEntry(it.id)?.x || it.id}${it.why ? ` (${it.why})` : ''}`;
  const h = it.heard || it.why || '';
  if (h === 'next') return 'he said “next”';
  if (h === 'quoted') return 'he quoted it word for word';
  if (h === 'reading on') return 'he read on';
  if (/^AI\b/.test(h)) return `AI understood it (${h.replace(/^AI\s*/, '')} sure)`;
  if (/meaning/.test(h)) return `matched what he said (${h})`;
  return `he said “${h}”`;
}
function addProjectLine(it, auto, before) {
  const label = it.kind === 'verse' ? refLabel(it.ref) : it.id;
  placeMark(`<span class="proj-tag">ON SCREEN</span> <b>${esc(label)}</b> · ${esc(projectReason(it, auto))}${before && before !== label ? ` <span class="proj-was">(was ${esc(before)})</span>` : ''}`,
    'proj-line', it.heard);
}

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
  while (transcript.children.length > 200) transcript.firstChild.remove();
  scrollTranscript();
}
// the word (count from the start of text) just after which `heard` ("1 john 1:9") was said, last occurrence; -1 if not found
function wordIndexOf(text, heard) {
  const words = text.split(/\s+/).filter(Boolean), n = heard.split(' ').length;
  for (let i = words.length - 1; i >= 0; i--) {
    for (let k = 1; k <= n + 3 && i - k + 1 >= 0; k++) {
      if (normalize(words.slice(i - k + 1, i + 1).join(' ')).includes(heard)) return i + 1;
    }
  }
  return -1;
}
// a finished sentence: the marks for its words go in where they happened
function sentenceHTML(text) {
  const words = text.split(/\s+/).filter(Boolean), start = ai.words, end = start + words.length;
  const here = pendingMarks.filter((m) => m.pos <= end || Date.now() - m.at > 60000).sort((a, b) => a.pos - b.pos);
  for (const m of here) pendingMarks.splice(pendingMarks.indexOf(m), 1);
  let html = '', w = 0;
  for (const m of here) {
    const upto = Math.max(0, Math.min(words.length, m.pos - start));
    if (upto > w) { html += `${esc(words.slice(w, upto).join(' '))} `; w = upto; }
    html += `<span class="mark ${m.cls}">${m.html}</span> `;
  }
  return html + esc(words.slice(w).join(' '));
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
    return `<div class="card k-verse ${live ? 'live' : ''}" data-i="${i}" data-key="${key}">
      <div class="top"><span class="chip">${icon('book', 13)}</span>
        <span class="title">${esc(it.ref.v1 ? p.label : `${BOOKS[it.ref.book]} ${it.ref.ch}`)}${badge}${liveTag}</span><span class="meta">${esc(meta)}</span></div>
      <div class="body">${esc(p.verses.map((v) => v.t).join(' '))}</div></div>`;
  }
  // Greek/Hebrew: the word, how it sounds and what it means in a few words; not the whole dictionary entry
  const e = strongsEntry(it.id), g = strongsPayload(it.id).g || e.d.split(/[;,]/)[0];
  const he = it.id[0] === 'H';
  return `<div class="card k-strongs word-card ${live ? 'live' : ''}" data-i="${i}" data-key="${key}">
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
  return `${state.items.map((it) => `${it.key}|${it.confidence}|${it.heard || it.why || ''}`).join('\n')}\n@${liveKey}`;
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
}
function addFinal(text, items, { soft = false } = {}) {
  transcript.querySelector('.muted')?.remove();
  let html = sentenceHTML(text);
  // the marks show what went on screen; after the sentence, only what was heard and left in the list (once each)
  const shownHere = new Set([...html.matchAll(/ON SCREEN<\/span> <b>([^<]+)<\/b>/g)].map((m) => m[1]));
  const label = (it) => (it.kind === 'verse' ? refLabel(it.ref) : it.id);
  items = items.filter((it, i) => !shownHere.has(label(it)) && !insideLive(it.ref || {}) && items.findIndex((x) => label(x) === label(it)) === i);
  if (items.length) html += ` <mark>listed: ${items.map((it) => esc(it.kind === 'verse' ? refLabel(it.ref) : it.id)).join(', ')}</mark>`;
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
  if (soft) p.classList.add('open');
  streamWords(p);
  transcript.insertBefore(p, interimEl?.parentNode === transcript ? interimEl : null);
  while (transcript.children.length > 200) transcript.firstChild.remove();
  scrollTranscript();
}
// Shows what the AI understood (mishearings fixed) and what it found, right in the transcript
function addAILine(meant, items) {
  const found = items.map((it) => `${esc(it.kind === 'verse' ? refLabel(it.ref) : it.id)} <span class="badge ${it.confidence}">${esc(it.heard || it.why || '')}</span>`).join(', ');
  placeMark(`<span class="ai-tag">AI</span> ${meant ? `heard as “${esc(meant)}” ` : ''}<mark>→ ${found}</mark>`, 'ai-line');
}
function setInterim(text) {
  if (!interimEl) { interimEl = document.createElement('p'); interimEl.className = 'interim'; transcript.appendChild(interimEl); }
  // grow the grey text: keep the settled prefix still, stream only the new tail
  const words = text.split(/\s+/).filter(Boolean);
  const prev = interimEl._words || [];
  let keep = 0;
  while (keep < prev.length && keep < words.length && prev[keep] === words[keep]) keep++;
  if (keep !== prev.length || keep !== words.length) {
    interimEl.innerHTML = '';
    words.forEach((w, i) => {
      if (i) interimEl.appendChild(document.createTextNode(' '));
      const s = document.createElement('span');
      s.textContent = w;
      if (i >= keep) s.className = 'tw fast';
      interimEl.appendChild(s);
    });
    interimEl._words = words;
  }
  scrollTranscript();
}
// Follow the newest words unless the operator scrolled up to read back. Whether they did is decided only by
// their own wheel/touch/drag, never by the gap at the moment text lands: a big sentence (or a smooth scroll
// still in flight) used to look like "reading back" and the transcript stopped following for good.
let scrollQueued = false, followTranscript = true;
const userScrolled = () => requestAnimationFrame(() => {
  followTranscript = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 60;
});
for (const ev of ['wheel', 'touchmove', 'pointerup', 'keyup']) transcript.addEventListener(ev, userScrolled, { passive: true });
function scrollTranscript() {
  if (!followTranscript || scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => { scrollQueued = false; transcript.scrollTop = transcript.scrollHeight; });
}

/* ---------------- speech recognition (free, built into Chrome/Edge) ---------------- */
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// On iPad/iPhone the built-in recognizer and the listener can't share the mic, so it's only used in Chrome-only mode there
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, lane = null, listening = false, restarts = [], gotSpeech = false;

// Chromium, Brave, Opera etc. expose the API but have no Google speech service behind it.
async function browserProblem() {
  if (IOS) return null; // iPad: the Whisper/Deepgram listener works in Safari
  if (!SR) return 'This browser has no speech recognition. Open the app in Google Chrome or Microsoft Edge.';
  if (navigator.brave && await navigator.brave.isBrave().catch(() => false)) return 'Brave can’t do speech recognition. Open the app in Google Chrome or Microsoft Edge.';
  const brands = (navigator.userAgentData?.brands || []).map((b) => b.brand).join(' ');
  if (navigator.userAgentData && !/Google Chrome|Microsoft Edge/.test(brands)) {
    return `This browser (${brands.replace(/Not.?A.?Brand\S*|\s+/g, ' ').trim() || 'unknown'}) probably can’t do speech recognition. Open the app in Google Chrome or Microsoft Edge.`;
  }
  return null;
}

const SR_ERRORS = {
  'network': 'Speech service unreachable. Either there’s no internet, or this browser isn’t Google Chrome/Edge (Chromium and Brave don’t include it).',
  'not-allowed': 'Microphone permission denied. Click the mic/lock icon in the address bar and allow the microphone.',
  'service-not-allowed': 'This browser won’t allow speech recognition. Use Google Chrome or Microsoft Edge.',
  'audio-capture': 'No microphone found. Check it’s plugged in and selected in your system sound settings.',
  'language-not-supported': 'That accent/language isn’t supported. Pick English (US) or English (UK).',
};

// "give it to me in NLT": switch the projector's version for that moment, then go back to KJV for the next verse.
let lastAsk = { abbr: '', at: 0 };
function askedVersion(text) {
  const abbr = spokenVersion(text);
  if (!abbr || (abbr === lastAsk.abbr && Date.now() - lastAsk.at < 15000)) return;
  lastAsk = { abbr, at: Date.now() };
  const key = versionKeyFor(abbr);
  if (!key) {
    const why = ['ESV', 'NKJV', 'MSG'].includes(abbr) ? " (YouVersion's developer platform doesn't offer it)"
      : ['CSB', 'TPT', 'GNT', 'NCV'].includes(abbr) ? ' (not enabled for your YouVersion app yet)' : '';
    notice(`Pastor asked for ${abbr}, but it isn't available here${why}. Still showing ${VERSIONS.get(version.key)?.abbr}.`);
    return;
  }
  if (key === version.key) { if (version.temp) version.askedAt = Date.now(); return; }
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
    placeMark(`<span class="proj-tag">ON SCREEN</span> <b>${esc(label)} (${esc(best.abbr)})</b> · the translation that says “${esc(shown)}”`, 'proj-line');
    noteOperator(`showed ${label} in ${best.abbr}: he quoted another translation`);
    if (best.key !== version.key) setVersion(best.key, { temp: true, reshow: state.live?.type === 'verse' });
    if (state.live?.type !== 'verse') show(versePayload(base), false); // a word study goes back to the verse, now in that version
  }).catch(() => {});
}
function setVersion(key, { temp = false, reshow = true } = {}) {
  version.key = key;
  version.temp = temp;
  if (temp) version.askedAt = Date.now();
  else { version.base = key; try { localStorage.setItem('pneuma-version', key); } catch {} } // only manual picks are remembered
  if ($('version')) $('version').value = key;
  preload(key);
  if (reshow && state.live && !state.blank) show(state.live, false); // re-show what's up in the new version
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

// Two ears: the pro listener (Whisper via OpenRouter, or a live listener) writes the transcript and feeds the AI;
// Chrome's free recognizer runs alongside only to catch spoken references ("John 3:16") instantly.
let pro = null, voice = null;
const liveKind = () => LISTENERS[$('listener').value]?.kind;
const dgMode = () => liveKind() === 'deepgram' && ai.hasDeepgram;
const asMode = () => liveKind() === 'assemblyai' && ai.hasAssembly;
const elMode = () => liveKind() === 'elevenlabs' && ai.hasElevenLabs;
const liveMode = () => dgMode() || asMode() || elMode();
const proMode = () => liveMode() || ($('listener').value !== 'chrome' && !liveKind() && ai.hasKey);

async function startListening() {
  showError('');
  gotSpeech = false;
  restarts = [];
  let stream;
  try {
    // no echo cancellation / noise suppression: they mangle a voice over music; the speech model copes better
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
    const want = $('audioIn').value;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: want ? { ...audio, deviceId: { exact: want } } : audio });
    } catch (err) {
      if (!want || err.name === 'NotAllowedError') throw err;
      // the chosen input was unplugged: keep the service going on the default one
      stream = await navigator.mediaDevices.getUserMedia({ audio });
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
  if ((liveMode() || proMode()) && $('voiceFocus').checked) {
    try { voice = await focusVoice(stream); heard = voice.stream; } catch (err) {
      voice = null;
      notice(`Voice focus couldn’t start (${String(err.message).slice(0, 80)}), listening to the plain feed.`);
    }
  }
  if ($('listener').value === 'deepgram' && !ai.hasDeepgram) {
    showError('Deepgram isn’t set up yet: add DEEPGRAM_API_KEY=... to the .env file, then reload this page (Ctrl+Shift+R). Using Chrome for now.', { kind: 'warn' });
  }
  if (liveKind() === 'assemblyai' && !ai.hasAssembly) {
    showError('AssemblyAI isn’t set up yet: add ASSEMBLYAI_API_KEY=... to the .env file, then reload this page (Ctrl+Shift+R). Using Chrome for now.', { kind: 'warn' });
  }
  if (liveKind() === 'elevenlabs' && !ai.hasElevenLabs) {
    showError('ElevenLabs isn’t set up yet: add ELEVENLABS_API_KEY=... to the .env file, then reload this page (Ctrl+Shift+R). Using Chrome for now.', { kind: 'warn' });
  }
  if (dgMode()) {
    // Deepgram live: stable words stream in as they settle (like AssemblyAI), so no Chrome helper is needed
    pro = new DeepgramListener({
      onInterim: (t) => liveInterim(t),
      onFinal: (t, o) => liveFinal(t, o),
      onStatus: () => setStatus('Listening · Deepgram live', true),
      onError: (msg) => setStatus(`Listening · Deepgram: ${msg.slice(0, 80)}`, true),
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start Deepgram', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  } else if (asMode()) {
    // AssemblyAI live: words arrive as they're spoken, so no Chrome helper is needed
    const L = LISTENERS[$('listener').value];
    const name = L.label.replace('Listener: ', '').replace(/ \(.*/, '');
    pro = new AssemblyAIListener({
      model: L.model, mode: L.mode,
      // the listener itself decides which words are finished (by when they were said), so no word counting here
      onInterim: (t) => liveInterim(t),
      onFinal: (t, o) => liveFinal(t, o),
      onStatus: (s) => setStatus(`Listening · ${name}${s === 'connected' ? '' : ` · ${s}`}`, true),
      onError: (msg) => setStatus(`Listening · AssemblyAI: ${msg.slice(0, 80)}`, true),
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start AssemblyAI', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  } else if (elMode()) {
    // ElevenLabs live: words arrive as they're spoken, so no Chrome helper is needed
    const L = LISTENERS[$('listener').value];
    const name = L.label.replace('Listener: ', '').replace(/ \(.*/, '');
    pro = new ElevenLabsListener({
      model: L.model,
      onInterim: (t) => liveInterim(t),
      onFinal: (t, o) => liveFinal(t, o),
      onStatus: (s) => setStatus(`Listening · ${name}${s === 'connected' ? '' : ` · ${s}`}`, true),
      onError: (msg) => setStatus(`Listening · ElevenLabs: ${msg.slice(0, 80)}`, true),
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start ElevenLabs', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  } else if (proMode()) {
    const L = LISTENERS[$('listener').value];
    pro = new ProListener({
      model: L.model,
      provider: L.provider,
      onText: (t) => {
        if (!gotSpeech) { gotSpeech = true; }
        // Chrome is hearing the speech: it writes the transcript, and Whisper's version of the same words goes to the AI
        // as a second opinion (and still catches a reference Chrome missed). Chrome gone quiet (loud music): Whisper takes over.
        if (rec && Date.now() - chromeHeardAt < CHROME_FRESH_MS) {
          ai.alt.push({ t, at: Date.now() });
          ai.alt = ai.alt.slice(-4);
          handleText(t);
        } else onFinal(t);
      },
      onStatus: (lat) => setStatus(`Listening · ${L.label.replace('Listener: ', '').replace(/ \(.*/, '')} · ${lat}`, true),
      onError: (msg) => setStatus(`Listening · speech service hiccup: ${msg.slice(0, 80)}`, true),
    });
    try { await pro.start(heard); } catch (err) { showError(err, { context: 'Couldn’t start listening', actions: [{ label: 'Try again', run: () => $('micBtn').click() }] }); stopListening(); return; }
  }
  if (liveMode() && SR && !IOS && $('fastRefs').checked) startFastLane(); // Chrome only listens for references here
  if (liveMode() || (IOS && proMode())) { /* Deepgram/AssemblyAI live, or iPad: the listener alone */ } else if (SR) startChrome(); else if (!proMode()) { showError(SR_ERRORS['service-not-allowed']); stopListening(); return; }
  setMic(true);
  setStatus('Listening', true);
  // Chrome's own recognizer can't be pointed at a device: it always hears the system default input
  if ((rec || lane) && $('audioIn').value && $('audioIn').value !== defaultInputId) {
    notice('Chrome’s instant reference catching still uses the system default input. Set the mixer as the default input in Sound settings too.');
  }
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
try { $('fastRefs').checked = localStorage.getItem('pneuma-fast-refs') !== 'off'; } catch {}
$('fastRefs').onchange = () => {
  try { localStorage.setItem('pneuma-fast-refs', $('fastRefs').checked ? 'on' : 'off'); } catch {}
  if (listening) { stopListening(); startListening(); }
};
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

function startChrome() {
  // With Whisper on, Chrome is the main ear (its text is usually closer to what was said) but never stops the listening:
  // Whisper keeps running underneath and fills in whenever Chrome goes quiet.
  const assist = proMode();
  rec = new SR();
  rec.lang = $('lang').value;
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (e) => {
    if (!gotSpeech && !assist) { gotSpeech = true; setStatus('Listening — hearing you', true); }
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        const t = r[0].transcript.trim();
        if (t) { chromeHeardAt = Date.now(); chromeFinal(t); }
      } else interim += r[0].transcript;
    }
    if (interim.trim()) chromeHeardAt = Date.now();
    chromeInterim(interim);
  };
  rec.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return; // harmless; onend restarts
    if (assist || (e.error === 'network' && gotSpeech)) return; // helper problems never stop the pro listener
    stopListening();
    showError(SR_ERRORS[e.error] ? `Listening stopped: ${SR_ERRORS[e.error]}` : `Listening stopped: Chrome’s speech recognition reported “${e.error}”.`);
    setStatus('Stopped — see the message above');
  };
  rec.onend = () => {
    if (!listening) return;
    // Chrome ends its session after silence and constantly with music: restart, slowing down if it keeps happening
    const now = Date.now();
    restarts = restarts.filter((t) => now - t < 10000);
    restarts.push(now);
    const delay = restarts.length > 5 ? 1500 : 250;
    if (restarts.length > 5 && !assist) setStatus('Listening — Chrome is struggling with the audio, retrying', true);
    setTimeout(() => { if (listening) { try { rec.start(); } catch {} } }, delay);
  };
  try { rec.start(); } catch {}
}

// Instant references: the live listeners send their words about once a second, Chrome's recognizer many times a
// second. Alongside a live listener, a second Chrome recognizer listens only for references: a full one it hears
// ("John three sixteen") goes up at once. Its text never enters the transcript, and the main listener's own
// detection still follows (and corrects it if Chrome misheard). A reference ending on "thirty"/"forty" waits for
// the next word, so "Ephesians four thirty… two" never shows 4:30 first.
function startFastLane() {
  lane = new SR();
  lane.lang = $('lang').value;
  lane.continuous = true;
  lane.interimResults = true;
  lane.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) laneCheck(e.results[i][0].transcript, e.results[i].isFinal);
  };
  lane.onerror = () => {}; // a helper: its problems never stop the listening
  lane.onend = () => { if (listening && lane) setTimeout(() => { try { lane?.start(); } catch {} }, 250); };
  try { lane.start(); } catch {}
}
function laneCheck(text, final) {
  if (!text?.trim()) return;
  const said = normalize(text);
  const items = [];
  for (const r of detectReferences(text, callCtx())) {
    if (!r.ref?.v1 || r.confidence !== 'high' || r.passing || r.heard === 'next verse') continue;
    const after = said.lastIndexOf(r.heard) >= 0 ? countWords(said.slice(said.lastIndexOf(r.heard) + r.heard.length)) : 1;
    if (!final && after < 1 && endsOpenNumber(text)) continue; // "…four thirty": the "two" may still be coming
    items.push({ kind: 'verse', ...r, ref: fixJohn(r.ref, r.heard), again: true, fast: true }); // he just said it
  }
  if (!items.length) return;
  items.sort((x, y) => (y.at ?? -1) - (x.at ?? -1)); // the one said last is where he's going
  ingest(items.slice(0, 1));
}

function stopListening() {
  listening = false;
  clearTimeout(interimTimer); // a held reference must not fire (and project) after stop
  dropQueuedInterim();
  softDone = 0;
  const l = lane; lane = null;
  try { l?.abort(); } catch {}
  try { rec?.abort(); } catch {}
  rec = null;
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
  meter = { stream, ctx, raf: 0, clips: [], warnedAt: -Infinity };
  $('meter').hidden = false;
  const tick = () => {
    an.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    $('meterBar').style.width = Math.min(100, (peak / 128) * 160) + '%';
    // a mixer into the laptop's mic jack is easily too hot: distorted audio is misheard, so warn when it keeps clipping
    const now = performance.now();
    if (peak >= 126) meter.clips.push(now);
    meter.clips = meter.clips.filter((t) => now - t < 3000);
    const hot = meter.clips.length > 20;
    $('meter').classList.toggle('clip', hot);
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
  $('meter').hidden = true;
}
function setMic(on) {
  record.mic(on);
  $('micBtn').innerHTML = `${icon(on ? 'micOff' : 'mic')}<span>${on ? 'Stop listening' : 'Start listening'}</span>`;
  $('micBtn').classList.toggle('live', on);
}
function setStatus(t, live = false) { if (live && !listening) return; // late callbacks from a stopped session never resurrect the indicator
  $('status').textContent = t; $('status').classList.toggle('listening', live); }

$('micBtn').onclick = () => (listening ? stopListening() : startListening());
$('lang').onchange = () => { if (listening) { stopListening(); startListening(); } };
for (const [k, l] of Object.entries(LISTENERS)) $('listener').add(new Option(l.label, k));
$('listener').onchange = () => {
  try { localStorage.setItem('pneuma-listener4', $('listener').value); } catch {}
  if (listening) { stopListening(); startListening(); }
};

/* ---------------- search bar ---------------- */
// One box for everything: references, Bible text, Hebrew/Greek words, songs, service slides (see js/lookup.js).
const omni = { q: '', filter: 'all', groups: [], flat: [], sel: 0, expanded: new Set(), timer: 0 };
const FILTERS = ['all', 'verse', 'word', 'song'];
const SVC_ICON = { welcome: 'wave', praise: 'clap', worship: 'sparkles', prayer: 'prayer', testimony: 'megaphone', offering: 'wallet', logo: 'image' };
const TIPS = [
  ['jn 3 16', 'a reference, any abbreviation'],
  ['ps 23', 'a whole chapter'],
  ['love one another', 'words anywhere in the Bible'],
  ['"faith without works"', 'an exact phrase'],
  ['grace in:romans', 'inside one book (or in:nt, in:ot, in:gospels)'],
  ['agape', 'a Hebrew or Greek word'],
  ['G26', "a Strong's number"],
  [':18', 'a verse in the chapter on screen'],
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
function doSearch() {
  omni.q = $('searchInput').value;
  $('searchClear').hidden = !omni.q;
  const r = searchAll(omni.q, { ctx: state.ctx, songs: service.songs, slides: searchSlidesList(), filter: omni.filter });
  omni.groups = r.groups;
  omni.sel = 0;
  renderSearch();
  $('searchResults').scrollTop = 0;
}
function isLiveItem(it) {
  const l = state.live;
  if (!l || state.blank) return false;
  if (it.kind === 'verse') return isVerseLike(l) && refLabel(versePayload(it.ref).ref) === refLabel(l.ref);
  if (it.kind === 'strongs') return (l.type === 'strongs' || l.type === 'wordverse') && l.id === it.id;
  if (it.kind === 'song') return l.type === 'song' && service.song?.si === it.si;
  if (it.kind === 'slide') return document.querySelector(`#svcBtns button.active`)?.dataset.id === it.id;
  return false;
}
function resultHTML(it, i) {
  let title, body, sans = true;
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
  } else {
    title = `${esc(it.label)} <small>service slide</small>`;
    body = esc(it.sub || '');
  }
  const ic = { verse: 'book', strongs: 'translate', song: 'music', slide: 'screen' }[it.kind];
  return `<div class="res k-${it.kind} ${i === omni.sel ? 'sel' : ''} ${isLiveItem(it) ? 'live' : ''}" data-r="${i}">
    <span class="chip">${icon(ic, 13)}</span><span class="t">${title}</span>
    <span class="go">${icon('enter', 14)}project</span>
    <span class="s ${sans ? 'sans' : ''}">${body}</span></div>`;
}
function renderSearch() {
  const box = $('searchResults');
  if (!box || $('omniPanel').hidden) return;
  omni.flat = [];
  document.querySelectorAll('#omniTabs button').forEach((b) => b.classList.toggle('on', b.dataset.f === omni.filter));
  if (!omni.q.trim()) {
    omni.flat = TIPS.map(([q]) => ({ kind: 'tip', q }));
    box.innerHTML = `<div class="g-head">Try</div><div class="tips">${TIPS.map(([q, what], i) =>
      `<div class="tip ${i === omni.sel ? 'sel' : ''}" data-r="${i}"><span class="chip k-verse">${icon('search', 12)}</span><code>${esc(q)}</code><span>${esc(what)}</span></div>`).join('')}</div>`;
    return;
  }
  if (!omni.groups.length) {
    box.innerHTML = `<div class="omni-empty">Nothing found for <b>${esc(omni.q.trim())}</b>${omni.filter !== 'all' ? ' in this filter. Try <b>All</b>.' : '.<br>Check the spelling, or try fewer words.'}</div>`;
    return;
  }
  let html = '';
  const cap = omni.filter === 'all' ? 6 : 80;
  for (const g of omni.groups) {
    const lim = omni.expanded.has(g.key) || g.items.length <= cap + 2 ? g.items.length : cap;
    const total = g.total ?? g.items.length;
    html += `<div class="g-head">${esc(g.label)} <span class="n">${total}</span>${g.note ? `<span class="note">${esc(g.note)}</span>` : ''}</div>`;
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
  if (it.kind === 'tip') { $('searchInput').value = it.q; doSearch(); $('searchInput').focus(); return; }
  if (it.kind === 'verse' || it.kind === 'strongs') noteOperator(`searched and put up ${it.kind === 'verse' ? refLabel(it.ref) : it.id} (screen had ${liveName()})`);
  if (it.kind === 'verse') project({ kind: 'verse', ref: it.ref, anchor: true });
  else if (it.kind === 'strongs') project({ kind: 'strongs', id: it.id });
  else if (it.kind === 'song') showSong(it.si, it.pi || 0);
  else if (it.kind === 'slide') { if (it.id === 'logo') showLogo(); else { const s = service.slides.find((x) => x.id === it.id); if (s) showSlide(s); } }
  closeOmni(true);
}
function openOmni() { $('omniPanel').hidden = false; renderSearch(); }
function closeOmni(blur = false) { $('omniPanel').hidden = true; if (blur) $('searchInput').blur(); }

$('searchInput').addEventListener('focus', openOmni);
$('searchInput').addEventListener('input', () => {
  omni.expanded.clear();
  $('omniPanel').hidden = false;
  clearTimeout(omni.timer);
  omni.timer = setTimeout(doSearch, 40);
});
$('searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Tab' && !$('omniPanel').hidden) {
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
  if ($('searchInput').value !== omni.q) doSearch();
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
  if (!t.startsWith('~')) { onFinal(t); return; }
  // "~ a long paragraph": replay it the way Chrome hears live speech, word by word (~3 words a second), then final
  const w = t.slice(1).trim().split(/\s+/);
  let i = 0;
  const tick = setInterval(() => {
    i++;
    const text = w.slice(0, i).join(' ');
    if (i < w.length) { chromeInterim(text); return; }
    clearInterval(tick);
    chromeFinal(text);
  }, 330);
});

/* ---------------- the church's setup, slides, songs, theme ---------------- */
// All kept through js/store.js: on this computer with the laptop server (library/), else in this browser.
const service = { profile: { ...store.DEFAULT_PROFILE }, slides: [], songs: [], song: null, theme: 'classic', mode: 'browser' };
// looks on the TVs: classic (gold on black), and the church's own colours, dark or light (Church setup)
const THEMES = { classic: ['sparkles', 'Classic slides'], dark: ['moon', 'Church dark'], light: ['sun', 'Church light'] };
try { const t = localStorage.getItem('pneuma-theme2'); if (THEMES[t]) service.theme = t; } catch {}
const brand = () => { const p = service.profile; return { name: p.name, logo: p.logo, logoOnDark: p.logoOnDark, colors: p.colors }; };

function setTheme(t) {
  service.theme = t;
  try { localStorage.setItem('pneuma-theme2', t); } catch {}
  $('themeBtn').innerHTML = `${icon(THEMES[t][0], 14)}${THEMES[t][1]}`;
  broadcast();
}
// slide font on the TVs (Newsreader, Thasadith or Instrument Serif), remembered on this computer
try { service.font = localStorage.getItem('pneuma-font') || ''; } catch { service.font = ''; }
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
  show(slidePayload(s));
  markService(s.id);
}
const isLiveSlide = (s) => !state.blank && state.live?.type === 'slide' && state.live.slide?.id === s.id;
const LAYOUT_ICON = Object.fromEntries(LAYOUTS.map(([v, , ic]) => [v, ic]));
const slideIcon = (s) => SVC_ICON[s.id] || LAYOUT_ICON[s.layout] || 'screen';
function renderServiceButtons() {
  $('svcBtns').innerHTML = service.slides.map((s, i) => `<button data-i="${i}" data-id="${esc(s.id)}" title="${esc(s.title || '')}">${icon(slideIcon(s), 20)}<span>${esc(s.label || 'Untitled')}</span></button>`).join('')
    + `<button data-logo="1" data-id="logo" title="L">${icon('image', 20)}<span>Logo</span></button>`;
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
  payloadFor: (s) => ({ ...slidePayload(s), theme: service.theme, font: service.font, brand: brand() }),
  lookName: () => THEMES[service.theme][1],
  songPayload: (song, i, st) => ({ ...songPayload(song, i, st), theme: service.theme, font: service.font, brand: brand() }),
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
  verseFontName: () => ({ thasadith: 'Thasadith', instrument: 'Instrument Serif' })[service.font] || 'Newsreader',
  lookColor: (k) => {
    if (service.theme === 'classic') return { text: '#f4f1ea', accent: '#e8c07a', bg: '#05070d' }[k];
    return service.profile.colors[service.theme][k];
  },
  onSlidesChanged: () => { renderServiceButtons(); renderChurch(); },
  onProfileChanged: () => { setPreachingNotes(service.profile.preaching); renderSetupNudge(); broadcast(); $('churchName').textContent = service.profile.name || 'Pneuma'; renderChurch(); },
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
});
// a whole chapter in another version, for reading in the Bible (blank where that version leaves a verse out)
async function bibleText(book, ch, key) {
  const p = await inVersion(versePayload({ book, ch, v1: 1, v2: verseCount(book, ch) }, 999), key);
  return p.verses.map((v) => (v.kjv ? '' : v.t));
}
$('biblePane').append(biblePane.el);
addEventListener('pneuma-sec', (e) => { if (e.detail.id === 'bible' && e.detail.open) { biblePane.refresh(); biblePane.focus(); } });
$('addSlideBtn').onclick = (e) => { e.stopPropagation(); studio.openSlides(state.live?.type === 'slide' ? state.live.slide?.id : null); };
$('nudgeBtn').onclick = () => studio.openSetup(!service.profile.name ? 'church' : !service.profile.logo ? 'logo' : 'colours');
initSessions({ church: () => service.profile.name || '', reshow: (p) => { noteOperator(`put ${p.label} back up from a past session`); show(p, false); } });
initPages({ service, where: store.where, plan: () => acct.church?.plan || 'free', openSetup: (section) => studio.openSetup(section), openSlides: () => studio.openSlides(), addSong: () => $('addSongBtn').click() });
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
  if (auto) placeMark(`<span class="proj-tag">ON SCREEN</span> <b>${esc(song.name)}</b> · ${esc(part.group || `part ${pi + 1}`)} · being sung`, 'proj-line');
  if (!auto && (state.live?.type !== 'song' || state.live?.title !== song.name)) noteOperator(`put up the song ${song.name}`);
  service.song = { si, pi };
  show(songPayload(song, pi));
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
  if (!$('auto').checked || !service.songs.length) return;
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
function stepSong(dir) {
  const s = service.song;
  if (!s) return;
  const n = s.pi + dir;
  if (n >= 0 && n < service.songs[s.si].parts.length) showSong(s.si, n);
}
function renderParts() {
  const s = service.song;
  $('songParts').innerHTML = s ? service.songs[s.si].parts.map((p, i) => `<button data-p="${i}" class="${i === s.pi ? 'active' : ''}"
    title="${esc(p.lines.join(' / '))}">${esc(p.group || 'Part')} ${i + 1}</button>`).join('') : '';
}
$('songParts').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b && service.song) showSong(service.song.si, +b.dataset.p); };
function renderSongs() {
  const q = $('songSearch').value.trim();
  const all = service.songs.map((s, si) => ({ kind: 'song', si, pi: 0, name: s.name, snippet: s.parts[0]?.lines.slice(0, 2).join(' / ') || '' }))
    .filter((x) => service.songs[x.si].category !== 'presentation' && service.songs[x.si].parts.length);
  const list = q ? searchSongs(q, service.songs, 200) : all.sort((a, b) => a.name.localeCompare(b.name));
  $('songCount').textContent = q ? `${list.length} of ${all.length}` : `${all.length}`;
  const live = service.song?.si;
  $('songList').innerHTML = list.length ? list.map((x) => `<div class="song ${x.si === live ? 'live' : ''}" data-si="${x.si}" data-pi="${x.pi || 0}">
    <span class="name">${highlight(x.name, x.marks)}</span><span class="n">${service.songs[x.si].parts.length} parts</span>
    <span class="snippet">${highlight(x.snippet, x.marks)}</span><button class="song-edit" data-edit="${x.si}" title="Edit the words">Edit</button></div>`).join('')
    : `<p class="none">${service.songs.length ? 'No songs match.' : 'No songs yet. Add one with + Song.'}</p>`;
}
$('songSearch').oninput = renderSongs;
$('songList').onclick = (e) => {
  const ed = e.target.closest('[data-edit]');
  if (ed) { studio.openSong(service.songs[+ed.dataset.edit]); return; }
  const c = e.target.closest('[data-si]');
  if (c) showSong(+c.dataset.si, +c.dataset.pi || 0);
};
const nextTheme = () => { const k = Object.keys(THEMES); return k[(k.indexOf(service.theme) + 1) % k.length]; };
$('themeBtn').onclick = () => setTheme(nextTheme());

async function loadService() {
  let d;
  try { d = await store.load(); } catch (err) { showError(err, { context: 'Couldn’t load your church’s slides', actions: [{ label: 'Try again', run: loadService }] }); return; }
  Object.assign(service, { mode: d.mode, profile: d.profile, slides: d.slides, songs: d.songs });
  setPreachingNotes(service.profile.preaching);
  renderServiceButtons();
  renderSongs();
  renderSetupNudge();
  renderAccount();
  setTheme(service.theme);
  $('churchName').textContent = service.profile.name || 'Pneuma';
  $('avatar').textContent = (acct.on ? acct.session.user.email : service.profile.name || 'P').trim()[0].toUpperCase();
  sessionsReady();
  if (document.body.dataset.view === 'church') renderChurch();
}
loadService();

// Settings → who's signed in, which church, the projector link for TVs elsewhere, sign out
function renderAccount() {
  const box = $('acctBox');
  box.hidden = !acct.on;
  $('acctLocal').hidden = acct.on;
  if (!acct.on) {
    const local = service.mode === 'local';
    $('acctBoxWrap').querySelector('h2').textContent = local ? 'This computer' : 'Not signed in';
    $('acctLocal').innerHTML = local
      ? `<p>Pneuma is running on this laptop for <b>${esc(service.profile.name || 'your church')}</b>. Slides, songs and sessions are saved in its <b>library</b> folder, and nobody needs to sign in.</p><p class="muted">Accounts are for the online version, where several people and computers share one church.</p>`
      : '<p>Everything is saved in this browser only. Sign-in arrives with the online version.</p>';
    return;
  }
  $('acctBoxWrap').querySelector('h2').textContent = 'Signed in';
  const others = acct.churches.filter((c) => c.id !== acct.church.id);
  box.innerHTML = `<div class="acct-who"><b>${esc(acct.church.name || 'Your church')}</b><em>${esc(acct.session.user.email)} · ${esc(acct.role)}</em></div>
    <label class="field"><span>Projector link <em>open it on any TV or computer</em></span>
      <span class="acct-link"><input readonly value="${esc(projectorLink())}"><button type="button" data-a="copy">Copy</button></span></label>
    <div class="acct-acts">${['owner', 'admin'].includes(acct.role) ? '<button type="button" data-a="rotate" title="Old TV links stop working">New link</button>' : ''}
      ${others.length ? `<select data-a="switch"><option value="">Switch church…</option>${others.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>` : ''}
      <span class="sp"></span><button type="button" data-a="out">Sign out</button></div>`;
}
$('acctBox').onclick = async (e) => {
  const btn = e.target.closest('[data-a]'), a = btn?.dataset.a;
  if (a === 'copy') { await navigator.clipboard?.writeText(projectorLink()).catch(() => {}); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy'; }, 1500); }
  if (a === 'out' && await ask(btn, { title: 'Sign out on this computer?', ok: 'Sign out', danger: false })) signOut();
  if (a === 'rotate' && await ask(btn, { title: 'Make a new projector link?', body: 'TVs using the old link stop showing slides until you open the new one on them.', ok: 'Make new link', danger: false })) {
    try { await newProjectorLink(); renderAccount(); broadcast(); notify('ok', 'New projector link made', 'Open it on each TV; the old link has stopped working.'); } catch (err) { showError(err, { context: 'Couldn’t make a new link' }); }
  }
};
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
  service.song = si >= 0 ? { si, pi: Math.min(service.song?.pi ?? 0, songs[si].parts.length - 1) } : null;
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

/* ---------------- buttons & keys ---------------- */
// "Show on TVs": screen picker (js/screens.js)
initScreens({ button: $('openDisplay'), pop: $('screensPop'), notice });
$('blankBtn').onclick = () => { state.blank = !state.blank; noteOperator(state.blank ? 'blanked the screen' : `unblanked (${liveName()})`); broadcast(); renderQueue(); };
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
  else if (e.key.toLowerCase() === 'v') { e.preventDefault(); openSec('bible', $('biblePane').closest('.sec').classList.contains('collapsed')); }
  else if (e.key === '/') { e.preventDefault(); $('searchInput').focus(); }
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('searchInput').focus(); $('searchInput').select(); }
});


// scale the 1600×900 preview iframe to the panel
const frame = $('preview');
new ResizeObserver(() => { frame.style.transform = `scale(${frame.parentElement.clientWidth / 1600})`; }).observe(frame.parentElement);

/* ---------------- boot ---------------- */
await loadData(setStatus);
biblePane.refresh();
setStatus('Indexing verses…');
await new Promise((r) => setTimeout(r));
buildSearchIndex();
warmUp(); // the search bar's indexes
setStatus('Ready');
if (omni.q) doSearch();
$('micBtn').disabled = false;
loadTags(); // word-by-word Strong's numbers (2 MB), in the background
loadXrefs(); // the map of linked verses (2 MB)
// meaning search: every verse's plain meaning and the ways preachers say it (6 MB), indexed in the background
fetch('data/meanings.json').then((r) => r.json()).then((d) => { buildMeaningIndex(d.v); console.info('Meaning search ready'); })
  .then(() => new Promise((r) => setTimeout(r, 50))).then(() => detectStrongs('warm up')) // its one-off index build (a second or more on a slow laptop) happens now, not mid-sermon
  .catch((err) => console.warn('meaning search unavailable:', err.message));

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
enhanceSelects();

// AI engine picker (remembered per computer)
for (const [k, e] of Object.entries(ENGINES)) $('engine').add(new Option(`AI: ${e.label}`, k));
let savedEngine = 'both';
try { savedEngine = localStorage.getItem('pneuma-engine') || 'both'; } catch {}
$('engine').value = ENGINES[savedEngine] ? savedEngine : 'both';
$('engine').onchange = () => { try { localStorage.setItem('pneuma-engine', $('engine').value); } catch {} ai.warnedFallback = false; setAIStatus(''); };
try {
  const st = await (await fetch('/api/status')).json();
  ai.hasKey = st.hasKey;
  ai.hasDeepgram = st.hasDeepgram;
  ai.hasAssembly = st.hasAssembly;
  ai.hasElevenLabs = st.hasElevenLabs;
  if (st.projectorUrl) $('openDisplay').title = `Projector on another screen: open ${globalThis.PNEUMA_CHANNEL ? projectorLink() : st.projectorUrl} there`;
  if (st.hasYouVersion) loadYouVersion().then((added) => { if (added.length) fillVersions(); });
} catch { ai.hasKey = false; }
if (!ai.hasKey) setAIStatus('AI off: start with start.sh and put your OpenRouter key in .env', true);
// listener: what this computer used last, else Whisper turbo on Groq
let savedListener = null;
try { savedListener = localStorage.getItem('pneuma-listener4'); } catch {}
$('listener').value = LISTENERS[savedListener] ? savedListener : 'whisper';
if ($('listener').value === 'deepgram' && !ai.hasDeepgram) $('listener').value = 'whisper';
if (LISTENERS[$('listener').value]?.kind === 'assemblyai' && !ai.hasAssembly) $('listener').value = 'whisper';
if (LISTENERS[$('listener').value]?.kind === 'elevenlabs' && !ai.hasElevenLabs) $('listener').value = 'whisper';
// The pro listener works in any modern browser; only Chrome-only mode needs Google Chrome/Edge
const problem = await browserProblem();
if (problem && !proMode()) showError(problem, { kind: 'warn', sticky: true });

loadSession(); // picks up the slide, transcript, Detected queue and passage context from before an accidental refresh
