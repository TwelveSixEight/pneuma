// Pneuma's own listener, off the page's main thread: a small speech model (vendor/listener) that runs on this
// computer. The audio thread hands its 16 kHz chunks straight to this Worker (see AudioPipe in listener.js); each is
// heard once, in one streaming pass, and the words go to the page. No audio leaves the computer, and once the files
// are in the browser's cache it needs no internet.
import { numberSpans, decide, written } from './numbers.js';

const BASE = new URL('../vendor/listener/', import.meta.url).href;
const CACHE = 'pneuma-listener-1'; // a new model: raise the number, the old files are dropped
const ENGINE = '?5'; // a new engine: raise this one; the model, 34 of the 36 MB, stays
const now = () => performance.now() / 1000;

let x = null, models = 0, loading = null; // the engine's exports, the loaded model
let session = 0, heard = 0, base = Infinity;
let hints = ''; // what he may be about to say, a phrase a line (setHints)
let tape = []; // the last TAPE_S seconds of audio, [chunk, when it began (ms)], for hearing a stretch again (again())
const TAPE_S = 32;
let run = 0, from = null; // which start of the listener this is, and the port its audio comes through

const mem = () => new Uint8Array(x.memory.buffer);
const put = (b) => { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; };
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
const cstr = (s) => put(new TextEncoder().encode(`${s}\0`));
function str(p) {
  if (!p) return '';
  const m = mem(); let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

async function file(name, onBytes) {
  const url = BASE + name;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch {} // private windows may refuse
  const kept = await cache?.match(url);
  if (kept) { const b = new Uint8Array(await kept.arrayBuffer()); onBytes(b.length); return b; }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`the listener’s files couldn’t be downloaded (${r.status})`);
  const parts = [];
  for (const rd = r.body.getReader(); ;) {
    const { done, value } = await rd.read();
    if (done) break;
    parts.push(value); onBytes(value.length);
  }
  const blob = new Blob(parts);
  await cache?.put(url, new Response(blob)).catch(() => {}); // a full disk: it works, but downloads again next time
  return new Uint8Array(await blob.arrayBuffer());
}
const unzip = async (...parts) => new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

const TOTAL = 36.3e6; // what the files come to, for the progress shown while they download
async function load() {
  for (const k of await caches.keys().catch(() => [])) if (k.startsWith('pneuma-listener-') && k !== CACHE) caches.delete(k);
  const kept = await caches.open(CACHE).catch(() => null);
  for (const r of (await kept?.keys()) || []) if (/engine/.test(r.url) && !r.url.endsWith(ENGINE)) kept.delete(r);
  let got = 0, shown = -1;
  const onBytes = (n) => {
    got += n;
    const pct = Math.min(99, Math.floor((100 * got) / TOTAL));
    if (pct !== shown) { shown = pct; postMessage({ type: 'loading', pct }); }
  };
  const [relaxed, a, b, vad] = await Promise.all([file(`engine-relaxed.wasm${ENGINE}`, onBytes), file('en.bin.0', onBytes), file('en.bin.1', onBytes), file('vad.bin', onBytes)]);
  // the faster build where the browser can run it (not Safari)
  const wasm = WebAssembly.validate(relaxed) ? relaxed : await file(`engine.wasm${ENGINE}`, () => {});
  const [model, silero] = await Promise.all([unzip(a, b), unzip(vad)]);
  x = (await WebAssembly.instantiate(wasm, { env: { now } })).instance.exports;
  const m = put(model), v = put(silero), err = put(new Uint8Array(512));
  models = x.tinyasr_load(m[0], m[1], v[0], v[1], err[0], 512);
  const why = str(err[0]);
  free(m); free(v); free(err);
  if (!models) throw new Error(why || 'the speech model couldn’t be opened');
}
const ready = () => (loading ||= load().then(() => postMessage({ type: 'ready' }), (e) => { loading = null; postMessage({ type: 'failed', error: String(e.message || e) }); throw e; }));

function begin(port, id) {
  end();
  run = id; from = port;
  const lang = cstr('en'), err = put(new Uint8Array(512));
  session = x.tinyasr_session_new(models, lang[0], 0, 1, 1, err[0], 512);
  const why = str(err[0]);
  free(lang); free(err);
  if (!session) { postMessage({ type: 'failed', error: why || 'the listener couldn’t start' }); return; }
  x.tinyasr_session_set_single_pass(session, 1);
  // four wordings are kept alive and the likeliest wins, each word settled within half a second: on two stretches of a
  // sermon this got about a sixth fewer words wrong than taking the likeliest at every instant
  x.tinyasr_session_set_beam(session, 4, 12);
  // ...but silence is free and words aren't, so a short phrase ("someone say the innermost") could vanish and the words
  // stop for seconds while he spoke. After 1.6 s (40 frames) of sound without a word, silence costs a little too: the
  // lost lines come back and as many words are right as before. At 0.7 it began to hear words in plain music.
  x.tinyasr_session_set_quiet_cost(session, 0.4, 40);
  if (hints) setHints(hints);
  heard = 0; base = Infinity; tape = []; recent = []; told = new Map(); sounded = new Map();
  port.onmessage = (e) => { if (session && from === port) chunk(e.data); };
}
// The words of the verse he is reading weigh a little more ("cleanses" over "clear sets"), as long as he says them: on a
// 58-minute sermon, 7% fewer words wrong. At 1.6 it began to hear the verse where he said something else.
const HINT = 1;
function setHints(lines) {
  hints = lines;
  if (!session) return;
  const p = cstr(lines);
  x.tinyasr_session_set_hints(session, p[0], HINT);
  free(p);
}
function chunk(pcm) {
  const n = pcm.length, p = x.tinyasr_alloc(n * 4), f = new Float32Array(x.memory.buffer, p, n);
  for (let i = 0; i < n; i++) f[i] = pcm[i] / 32768;
  const ev = JSON.parse(str(x.tinyasr_session_push(session, p, n)) || '[]');
  x.tinyasr_dealloc(p, n * 4);
  tape.push([pcm, heard]);
  while (tape[0][1] < heard - TAPE_S * 1000) tape.shift();
  heard += n / 16;
  // the quickest chunk so far is "on time"; anything later than that is this computer falling behind
  const late = performance.now() - heard;
  base = Math.min(base, late);
  say(ev, Math.round(late - base));
}
function say(ev, behind, last = false) {
  const done = [];
  let tail = null;
  for (const e of ev) { if (e.type === 'commit') done.push(...e.words); else if (e.type === 'partial') tail = e.tail; }
  postMessage({ type: 'words', run, done, tail, heard, behind, last, refs: last || !(done.length || tail) ? [] : references(done, tail || []) });
}

// The numbers of the references he says, heard again as verses only (js/numbers.js). A number is gone over each time more
// of it has been heard, until the word after it: about 50 ms each, and only when he names a reference.
let bible = null, place = null; // how many verses each chapter of each book has; the book he is in
const RECENT = 28;
let recent = [], told = new Map(), sounded = new Map();
function references(done, tail) {
  recent = [...recent, ...done].slice(-RECENT);
  if (!bible) return [];
  const words = [...recent, ...tail], out = [];
  for (const s of numberSpans(words)) {
    if (s.to < heard / 1000 - 4 || (recent.length === RECENT && s.at < 4)) continue; // (gone over already; the words before it are going)
    const book = s.kind === 'chapter' ? place : s.book;
    if (s.kind !== 'verse' && book == null) continue;
    const counts = s.kind === 'verse' ? [176] : bible[book], until = Math.min(s.to, heard / 1000);
    // the sound of the last moments is still on its way through the model: until it is in (a second), a result is only good
    // for now
    const got = Math.min(heard / 1000, until + 1).toFixed(2), key = `${s.kind}${book}@${s.from.toFixed(2)}-${until.toFixed(2)}/${got} ${words.slice(s.num, s.end).map((w) => w.text).join(' ')}`;
    if (!told.has(key)) {
      const t = performance.now(), sound = `${s.kind}${book}@${s.from.toFixed(2)}-${until.toFixed(2)}/${got}`; // the same stretch is gone over once
      let ranked = sounded.get(sound);
      if (!ranked) {
        const p = x.tinyasr_alloc(counts.length * 4);
        new Uint32Array(x.memory.buffer, p, counts.length).set(counts);
        ranked = JSON.parse(str(x.tinyasr_session_refer(session, s.from, until, p, counts.length, s.kind === 'verse' ? 1 : 0, 5)) || '[]');
        x.tinyasr_dealloc(p, counts.length * 4);
        sounded.set(sound, ranked);
        if (sounded.size > 20) sounded.delete(sounded.keys().next().value);
      }
      const d = decide(s, words, ranked, counts, until >= s.to), text = d && written(s, words, d);
      told.set(key, d && { from: words[s.at].start, num: words[s.num].start, to: words[s.end - 1].start, heard: words.slice(s.at, s.end).map((w) => w.text).join(' '), kind: s.kind, book, sound: s.sound, closed: until >= s.to, ...d, words: text, ranked, ms: Math.round(performance.now() - t) });
      if (told.size > 60) told.delete(told.keys().next().value);
    }
    if (told.get(key)) out.push(told.get(key));
  }
  return out;
}
function end() {
  // audio still queued from before a stop must not be heard by the next start
  if (from) { from.onmessage = null; from.close(); from = null; }
  if (!session) return;
  const ev = JSON.parse(str(x.tinyasr_session_finish(session)) || '[]');
  x.tinyasr_session_free(session);
  session = 0;
  say(ev, 0, true);
}

// A stretch he has finished, heard again in full by a second copy of this Worker: live, each word is settled half a second
// after it is said; here the words before AND after it help ("he says he's black lenses as" → "Jesus' blood cleansers
// us"). On 10 minutes of a sermon (8 stretches) 345 wrong words became 272. Same model and engine, nothing more to
// download, and off this Worker so the live words never wait for it.
function cutTape(fromMs, toMs) {
  const parts = tape.filter(([c, at]) => at + c.length / 16 > fromMs && at < toMs);
  const pcm = new Int16Array(parts.reduce((n, [c]) => n + c.length, 0));
  let o = 0;
  for (const [c] of parts) { pcm.set(c, o); o += c.length; }
  return { pcm, at: parts[0]?.[1] ?? fromMs };
}
function again({ id, pcm, at }) {
  const t = performance.now(), n = pcm.length, lang = cstr('en'), err = put(new Uint8Array(512)), words = [];
  const f = x.tinyasr_file_new(models, lang[0], 4, err[0], 512);
  free(lang); free(err);
  if (f) {
    const p = x.tinyasr_alloc(n * 4), a = new Float32Array(x.memory.buffer, p, n);
    for (let i = 0; i < n; i++) a[i] = pcm[i] / 32768;
    x.tinyasr_file_push(f, p, n);
    x.tinyasr_dealloc(p, n * 4);
    x.tinyasr_file_finish(f);
    for (let s; (s = str(x.tinyasr_file_next(f)));) words.push(...JSON.parse(s).map((w) => ({ text: w.text, start: w.start + at / 1000, end: w.end + at / 1000 })));
    x.tinyasr_file_free(f);
  }
  postMessage({ type: 'again', id, words, ms: Math.round(performance.now() - t) });
}

let stopped = 0; // a start stopped before it got going (the model was still loading) never begins
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'load') ready().catch(() => {});
  else if (m.type === 'init') ready().then(() => { if (m.run > stopped) begin(m.port, m.run); }).catch(() => {});
  else if (m.type === 'hints') setHints(m.lines);
  else if (m.type === 'bible') bible = m.verses;
  else if (m.type === 'place') place = m.book;
  else if (m.type === 'cut') { const c = cutTape(m.from, m.to); postMessage({ type: 'cut', id: m.id, ...c }, [c.pcm.buffer]); }
  else if (m.type === 'again') ready().then(() => again(m)).catch(() => {});
  else if (m.type === 'stop') { stopped = Math.max(stopped, m.run); if (m.run === run) end(); }
};
