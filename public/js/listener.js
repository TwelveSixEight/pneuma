// Listeners. PneumaListener hears on this computer; DeepgramListener and AssemblyAIListener stream to a service.
import { heardDifferently } from './again.js';
import { hearOriginals } from './originals.js';
import { readAlong, expected } from './reading.js';
import { BOOKS, chapterCount, verseCount } from './bible.js';

export const LISTENERS = {
  // Pneuma's own: a small speech model on this computer (js/listenworker.js). Tried on two stretches of a sermon (31 Dec
  // 2026) next to AssemblyAI: a word shows ~0.7 s after it's said (AssemblyAI ~0.9 s). Words that differ from the written
  // transcript, on the harder stretch: 16% (AssemblyAI 3.7 Realtime 8%, 3.6 Pro 10%).
  pneuma: { label: 'Listener: Pneuma (on this computer, free)', kind: 'local' },
  deepgram: { label: 'Listener: Deepgram live (instant)', kind: 'deepgram' },
  // Words streamed to a speech service, for a computer that can't run Pneuma's own
  assembly37: { label: 'Listener: AssemblyAI 3.7 Realtime', kind: 'assemblyai', model: 'assemblyai-stt-3-7-realtime' },
};

const RATE = 16000;          // what speech models want

/* ---------------- audio pipe: mic → 16 kHz chunks → WebSocket, all off the page's main thread ---------------- */
// The page's main thread also draws slides, finds verses and talks to the AI, and any hiccup there used to hold the
// audio back (the worklet handed it ~375 small pieces a second). Now the audio thread itself cuts 16 kHz, 16-bit
// chunks and hands them straight to a Worker that owns the WebSocket: the page can freeze for a second and the
// audio still goes out on time. The page only gets a small note per chunk (level, upload backlog) and the words.

// Runs on the audio thread. Interpolates down to 16 kHz when the browser couldn't open a 16 kHz context (a low-pass
// filter in front of it keeps the high notes from folding into speech), fills chunks, and passes each one on.
const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.size = (o.processorOptions && o.processorOptions.size) || 1600;
    this.step = sampleRate / 16000;
    this.pos = 0; this.prev = 0;
    this.buf = new Int16Array(this.size); this.n = 0;
    this.out = null;
    this.port.onmessage = (e) => { if (e.data && e.data.port) this.out = e.data.port; };
  }
  put(v) {
    this.buf[this.n++] = (v > 1 ? 1 : v < -1 ? -1 : v) * 0x7fff;
    if (this.n === this.size) {
      if (this.out) this.out.postMessage(this.buf, [this.buf.buffer]);
      this.buf = new Int16Array(this.size); this.n = 0;
    }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    if (this.step === 1) { for (let i = 0; i < ch.length; i++) this.put(ch[i]); return true; }
    let pos = this.pos;
    const last = ch.length - 1;
    while (pos < last) {
      const i = Math.floor(pos), f = pos - i;
      const a = i < 0 ? this.prev : ch[i];
      this.put(a + (ch[i + 1] - a) * f);
      pos += this.step;
    }
    this.pos = pos - ch.length;
    this.prev = ch[last];
    return true;
  }
}
registerProcessor('pneuma-tap', Tap);`;

// Runs in a Worker: owns the WebSocket(s), keeps the last few seconds of audio so a fresh connection can be given
// what the old one missed, and sends every chunk the moment it arrives.
const SOCKET_WORKER = `
const now = () => performance.timeOrigin + performance.now();
const socks = new Map();
let cur = null, ring = [], ringSec = 12, lastAt = 0, stopped = false;
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') { ringSec = m.ringSec; m.port.onmessage = (ev) => chunk(ev.data); }
  else if (m.type === 'open') open(m);
  else if (m.type === 'use') use(m);
  else if (m.type === 'text') { const s = socks.get(m.id); if (s && s.ws.readyState === 1) s.ws.send(m.data); }
  else if (m.type === 'close') closeSock(m);
  else if (m.type === 'stop') { stopped = true; ring = []; for (const id of [...socks.keys()]) closeSock({ id, delayMs: m.delayMs }); }
};
function open({ id, url, protocols, initText }) {
  let ws;
  try { ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url); }
  catch (err) { postMessage({ type: 'close', id, code: 0, reason: String(err.message), opened: false }); return; }
  ws.binaryType = 'arraybuffer';
  const s = { ws, sentMs: 0, opened: false };
  socks.set(id, s);
  ws.onopen = () => { s.opened = true; if (initText) ws.send(initText); postMessage({ type: 'open', id }); };
  ws.onmessage = (ev) => { if (typeof ev.data === 'string') postMessage({ type: 'msg', id, data: ev.data }); };
  ws.onerror = () => {};
  ws.onclose = (ev) => { socks.delete(id); if (cur === id) cur = null; postMessage({ type: 'close', id, code: ev.code, reason: ev.reason, opened: s.opened }); };
}
function closeSock({ id, text, code, reason, delayMs }) {
  const s = socks.get(id);
  if (!s) return;
  if (cur === id) cur = null;
  try { if (text && s.ws.readyState === 1) s.ws.send(text); } catch {}
  const shut = () => { try { s.ws.close(code || 1000, reason || ''); } catch {} };
  if (delayMs) setTimeout(shut, delayMs); else shut();
}
// start sending live audio to this connection, after the stretch it needs: what never went out (unsent) and/or
// everything since a moment (since), never more than maxSec, so a reconnect can't bury it in old audio
function use({ id, unsent, since, maxSec }) {
  const s = socks.get(id);
  if (!s || s.ws.readyState !== 1) return;
  cur = id;
  const floor = now() - maxSec * 1000;
  const list = ring.filter((c) => c.t >= floor && ((unsent && !c.sent) || (since != null && c.t >= since)));
  for (const c of list) send(s, c);
  if (list.length) postMessage({ type: 'replayed', id, sec: +(list.reduce((a, c) => a + c.ms, 0) / 1000).toFixed(1) });
}
function send(s, c) {
  s.ws.send(c.pcm);
  s.sentMs += c.ms; c.sent = true;
}
function chunk(pcm) {
  if (stopped) return;
  const t = now(), gap = lastAt ? t - lastAt : 0;
  lastAt = t;
  let e = 0;
  for (let i = 0; i < pcm.length; i++) { const v = pcm[i] / 32768; e += v * v; }
  const c = { t, pcm, ms: pcm.length / 16, sent: false };
  if (ringSec) { ring.push(c); while (ring[0].t < t - ringSec * 1000) ring.shift(); }
  const s = cur != null ? socks.get(cur) : null;
  if (s && s.ws.readyState === 1) send(s, c);
  postMessage({ type: 'chunk', ms: c.ms, rms: Math.sqrt(e / pcm.length), gap, sent: c.sent,
    buffered: s ? s.ws.bufferedAmount : 0, sentMs: s ? s.sentMs : 0 });
}`;

const blobURL = (code) => URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
// one clock for the page and the Worker (each has its own performance.now() starting point)
const clock = () => performance.timeOrigin + performance.now();

class AudioPipe {
  constructor({ chunkMs = 100, ringSec = 12, worker = null, run = 0, onChunk, onMessage, onClose, onReplayed }) {
    // worker: one that takes the audio itself instead of sending it off (Pneuma's own listener); it's kept when we stop
    Object.assign(this, { chunkMs, ringSec, own: worker, run, onChunk, onMessage, onClose, onReplayed });
    this.ids = 0; this.waiting = new Map();
  }

  async start(stream) {
    // ask for a 16 kHz context so the browser does the resampling properly; some browsers (Firefox) refuse to
    // connect a mic to it, so fall back to the device rate and let the worklet interpolate behind a low-pass
    try {
      this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.src = this.ctx.createMediaStreamSource(stream);
    } catch {
      try { this.ctx?.close(); } catch {}
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.src = this.ctx.createMediaStreamSource(stream);
    }
    const url = blobURL(WORKLET);
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.node = new AudioWorkletNode(this.ctx, 'pneuma-tap', { processorOptions: { size: Math.round((RATE * this.chunkMs) / 1000) } });
    let head = this.src;
    if (this.ctx.sampleRate !== RATE) {
      // 4th-order Butterworth low-pass at 7 kHz (two biquads; Web Audio takes a low-pass Q in dB)
      for (const q of [0.5412, 1.3066]) {
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 7000; f.Q.value = 20 * Math.log10(q);
        head.connect(f); head = f;
      }
    }
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    head.connect(this.node).connect(mute).connect(this.ctx.destination); // keeps the node running, silently
    this.filterHead = head;
    if (this.own) this.worker = this.own;
    else {
      const wurl = blobURL(SOCKET_WORKER);
      this.worker = new Worker(wurl);
      URL.revokeObjectURL(wurl);
      this.worker.onmessage = (e) => this.handle(e.data);
    }
    const ch = new MessageChannel();
    this.node.port.postMessage({ port: ch.port1 }, [ch.port1]);
    this.worker.postMessage({ type: 'init', port: ch.port2, ringSec: this.ringSec, run: this.run }, [ch.port2]);
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  handle(m) {
    if (m.type === 'chunk') return this.onChunk?.(m);
    if (m.type === 'msg') return this.onMessage?.(m.id, m.data);
    if (m.type === 'replayed') return this.onReplayed?.(m.id, m.sec);
    const w = this.waiting.get(m.id);
    if (m.type === 'open') { this.waiting.delete(m.id); return w?.ok(m.id); }
    if (m.type === 'close') {
      if (w) { this.waiting.delete(m.id); return w.fail(new Error(`could not connect (${m.code}${m.reason ? ' ' + m.reason : ''})`)); }
      if (m.opened) this.onClose?.(m.id, m.code, m.reason);
    }
  }

  /** opens a WebSocket in the Worker; resolves with its id once open (no audio goes to it until use()) */
  open(url, { protocols, initText } = {}) {
    const id = ++this.ids;
    return new Promise((ok, fail) => {
      this.waiting.set(id, { ok, fail });
      this.worker.postMessage({ type: 'open', id, url, protocols, initText });
    });
  }
  use(id, { unsent = true, since = null, maxSec = 5 } = {}) { this.worker?.postMessage({ type: 'use', id, unsent, since, maxSec }); }
  text(id, data) { this.worker?.postMessage({ type: 'text', id, data }); }
  close(id, opts = {}) { if (id != null) this.worker?.postMessage({ type: 'close', id, ...opts }); }

  stop({ delayMs = 0 } = {}) {
    try { this.src.disconnect(); this.filterHead?.disconnect(); this.node.disconnect(); this.ctx.close(); } catch {}
    const w = this.worker;
    this.worker = null;
    if (!w) return;
    if (this.own) { w.postMessage({ type: 'stop', run: this.run }); return; }
    w.onmessage = null;
    w.postMessage({ type: 'stop', delayMs });
    setTimeout(() => w.terminate(), delayMs + 500);
  }
}

// Tokens fetched ahead of time, so a reconnect doesn't wait on our server and the speech service's token desk
// (that wait was most of the ~2 s gap in the log). Each one is used at most once.
class TokenCache {
  constructor(url, maxAgeMs, name) { Object.assign(this, { url, maxAgeMs, name }); this.next = null; }
  async fetchOne() {
    const r = await fetch(this.url, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.token) throw new Error(d.error || `could not get a ${this.name} token`);
    return d.token;
  }
  refill() {
    if (this.stopped) return;
    const p = this.fetchOne();
    p.catch(() => {});
    this.next = { at: Date.now(), p };
  }
  /** keeps a fresh token waiting (call every few seconds) */
  warm() { if (!this.next || Date.now() - this.next.at > this.maxAgeMs) this.refill(); }
  async get() {
    const c = this.next;
    this.next = null;
    let token = null;
    if (c && Date.now() - c.at < this.maxAgeMs) token = await c.p.catch(() => null);
    if (!token) token = await this.fetchOne();
    this.refill();
    return token;
  }
  stop() { this.stopped = true; this.next = null; }
}

// keeps trying to reconnect (backing off up to 5 s) until it works or the listener stops
function reconnect(listener, delay = 100) {
  const go = (n) => {
    if (!listener.running || listener.sock != null) return;
    if (listener.connecting) { setTimeout(() => go(n), 200); return; }
    listener.connect().catch((err) => {
      listener.onError?.(err.message);
      if (n < 40) setTimeout(() => go(n + 1), Math.min(5000, 500 * (n + 1)));
    });
  };
  setTimeout(() => go(0), delay);
}

/* ---------------- Deepgram live streaming ---------------- */
// Bible words speech recognition tends to miss; Deepgram is told to listen for them (it allows up to ~100 terms)
const KEYTERMS = [
  'Genesis', 'Exodus', 'Leviticus', 'Deuteronomy', 'Joshua', 'Judges', 'Samuel', 'Chronicles', 'Nehemiah', 'Esther',
  'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel',
  'Hosea', 'Obadiah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi', 'Matthew',
  'Romans', 'Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians', 'Thessalonians', 'Timothy', 'Titus',
  'Philemon', 'Hebrews', 'Revelation', 'brethren', 'Hallelujah', 'Holy Ghost', 'tabernacle', 'righteousness',
  'lovingkindness', 'covenant', 'shall call', 'thee', 'thou', 'thy', 'unto', 'hath', 'verse', "Strong's",
  'chesed', 'agape', 'agapao', 'phileo', 'logos', 'rhema', 'pneuma', 'dunamis', 'exousia', 'charis', 'ekklesia',
  'koinonia', 'shalom', 'ruach', 'Elohim', 'Yahweh', 'Adonai', 'El Shaddai', 'Selah', 'zoe', 'kai', 'metanoia',
];

// Bible words speech recognition tends to miss; Deepgram is told to listen for them (it allows up to ~100 terms)

// Deepgram commits: stable chunks stream out at once, but if he talks on without a pause
// (no is_final yet) the tail is committed anyway after a few seconds, so white text never lags far.
const DG_COMMIT_MAX_MS = 2500, DG_COMMIT_MIN_WORDS = 4, DG_COMMIT_KEEP = 3, DG_HOLD_MAX = 14;
// self-recovery: this much speech-level audio with no words back means Deepgram may have gone blank. Music also
// looks like that (Deepgram rightly returns nothing for a song), and recovering every few seconds through a song
// buried the live audio under resent audio (log, Dec 2026: 8 recoveries in 3 min, up to 8.5 s stuck uploading).
// So each recovery that turns up no words doubles the wait before the next one (up to 30 s); any word resets it.
// A recovery resends at most RECOVER_MAX_SEC; after a dropped connection, at most DROP_MAX_SEC of unsent audio.
const BLANK_MS = 2500, BLANK_MAX_MS = 30000, VOICED_RMS = 0.02, RING_SEC = 12, RECOVER_GAP_MS = 6000;
const RECOVER_MAX_SEC = 2, DROP_MAX_SEC = 6;

// Where a running sentence may be cut into a finished piece. Never inside a spoken number or right after a
// reference word: "…Ephesians four thirty" | "two" made the finished piece say Ephesians 4:30 and pull 4:32 off
// the screen. The cut moves back until the words on both sides of it are ordinary words; 0 means wait.
const NUMBERISH = /^(?:\d+(?::\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|first|second|third|1st|2nd|3rd|chapter|chapters|verse|verses|and|to|through|thru|of)$/i;
const isNumberish = (w) => NUMBERISH.test(String(w).toLowerCase().replace(/[^a-z0-9:]/g, ''));
export function safeCut(words, cut) {
  while (cut > 0 && (isNumberish(words[cut - 1]) || isNumberish(words[cut] ?? ''))) cut--;
  return cut;
}
// the words end on a tens number ("Acts ten forty", "Ephesians four thirty"): the units may still be coming
export const endsOpenNumber = (text) => /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\W*$/i.test(text.trim());

// Listener log: every raw message from the speech service next to what the transcript was given, so a gap can
// be traced to the service (never sent the words) or to us (got them, lost them). In the browser console:
// pneumaLog() downloads it as a file.
const LISTEN_LOG = [];
let logSent = 0, logTimer = null;
export function logListen(kind, data) {
  LISTEN_LOG.push({ t: Math.round(performance.now()), at: new Date().toISOString().slice(11, 23), kind, ...data });
  if (LISTEN_LOG.length > 4000) { const cut = LISTEN_LOG.length - 4000; LISTEN_LOG.splice(0, cut); logSent = Math.max(0, logSent - cut); }
  // on the local server it's also written to logs/listen-log.jsonl every few seconds (the hosted app ignores it)
  if (!logTimer) logTimer = setTimeout(sendLog, 3000);
}
function sendLog() {
  logTimer = null;
  const fresh = LISTEN_LOG.slice(logSent);
  if (!fresh.length) return;
  logSent = LISTEN_LOG.length;
  fetch('/api/listen-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fresh), keepalive: fresh.length < 300 }).catch(() => {});
}
if (typeof window !== 'undefined') {
  window.pneumaLog = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(LISTEN_LOG, null, 1)], { type: 'application/json' }));
    a.download = `pneuma-listener-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    a.click();
    return `${LISTEN_LOG.length} entries`;
  };
}

export class DeepgramListener {
  constructor({ onInterim, onFinal, onStatus, onError, keyterms }) {
    Object.assign(this, { onStatus, onError, keyterms });
    this.onInterim = (t) => { logListen('grey', { text: t }); onInterim?.(t); };
    this.onFinal = (t, o) => {
      logListen('white', { text: t, soft: !!o?.soft });
      try { onFinal?.(t, o); } catch (err) { logListen('error', { text: t, error: String(err?.stack || err) }); throw err; }
    };
    this.running = false;
    this.pending = ''; // latest unstable tail (grey only, never committed)
    this.pendingSince = 0;
    this.chunkDone = 0; // words of Deepgram's current chunk already handed over
    this.held = []; // words Deepgram locked in since his last real pause (still grey)
    this.voicedBlank = 0; // ms of speech-level audio that actually left since Deepgram last returned any words
    this.blankMs = BLANK_MS; // how long that may run before a recovery (doubles after each one that finds nothing)
    this.lastTextAt = clock();
    this.lastRecover = 0;
    this.buffered = 0; // bytes still waiting in the upload
    this.sock = null; // the connection in use (an id in the audio Worker)
    this.recentWhite = []; // last words turned white: a resent stretch doesn't repeat them
  }

  async start(stream) {
    this.running = true;
    this.tokens = new TokenCache('/api/deepgram-token', 20000, 'Deepgram'); // Deepgram tokens last 30 s
    this.pipe = new AudioPipe({
      chunkMs: 100, ringSec: RING_SEC,
      onChunk: (c) => this.chunk(c),
      onMessage: (id, data) => {
        if (id !== this.sock) return; // a connection being replaced: its last words were already flushed
        const m = JSON.parse(data);
        logListen('dg', { type: m.type, final: m.is_final, speech_final: m.speech_final, start: m.start, dur: m.duration, text: m.channel?.alternatives?.[0]?.transcript });
        this.message(m);
      },
      onClose: (id, code, reason) => this.dropped(id, code, reason),
      onReplayed: (id, sec) => logListen('resent', { sec }),
    });
    await this.pipe.start(stream);
    await this.connect({ unsent: true, maxSec: DROP_MAX_SEC }); // also sends what he said while it was connecting
    this.keepAlive = setInterval(() => {
      for (const id of [this.sock, this.spare]) if (id != null) this.pipe.text(id, JSON.stringify({ type: 'KeepAlive' }));
    }, 4000);
    this.commitTimer = setInterval(() => {
      if (!this.running) return;
      this.maybeCommit(); this.watchBlank(); this.tokens.warm(); this.ensureSpare();
    }, 1000);
    logListen('start', { listener: 'deepgram', rate: this.pipe.ctx.sampleRate });
  }

  async openSocket() {
    const token = await this.tokens.get();
    const params = new URLSearchParams({
      model: 'nova-3', language: 'en', smart_format: 'true', punctuate: 'true', interim_results: 'true',
      endpointing: '300', utterance_end_ms: '1000', vad_events: 'true',
      encoding: 'linear16', sample_rate: String(RATE), channels: '1',
    });
    for (const k of this.keyterms ?? KEYTERMS) params.append('keyterm', k);
    return this.pipe.open(`wss://api.deepgram.com/v1/listen?${params}`, { protocols: ['bearer', token] })
      .catch(() => { throw new Error('could not connect to Deepgram'); });
  }

  // A second connection kept open (KeepAlive, no audio) next to the live one. Opening one takes a token (0.8–6 s
  // from a church network) and a handshake (~0.9 s); with a spare waiting, a drop or a recovery switches over at once.
  async ensureSpare() {
    if (!this.running || this.spare != null || this.spareOpening || clock() - (this.spareTried || 0) < 5000) return;
    this.spareOpening = true; this.spareTried = clock();
    try {
      const id = await this.openSocket();
      if (!this.running || this.spare != null) { this.pipe.close(id); return; }
      this.spare = id;
    } catch {} finally { this.spareOpening = false; }
  }

  // Switches to a new connection (the spare if one is waiting) only once it's open, so the old one keeps hearing
  // (and answering) meanwhile.
  async connect(replay = { unsent: true, maxSec: DROP_MAX_SEC }) {
    this.connecting = true;
    try {
      let id = this.spare;
      this.spare = null;
      if (id == null) id = await this.openSocket();
      if (!this.running) { this.pipe.close(id); return; }
      const old = this.sock;
      if (old != null) {
        this.flush(); // commit the old connection's tail before the seam
        this.pipe.close(old, { text: JSON.stringify({ type: 'CloseStream' }) });
        logListen('close', { code: 4000, reason: 'replaced' });
      }
      this.sock = id;
      this.chunkDone = 0; // a new connection starts a new chunk
      this.heardBest = null; this.flushed = null; // its audio timestamps start again from 0
      this.junction = this.recentWhite.slice(-8);
      // a fresh connection takes a couple of seconds to send its first words: that's not going blank
      this.voicedBlank = 0; this.graceUntil = clock() + 2000;
      this.pipe.use(id, replay);
      this.onStatus?.('connected');
    } finally {
      this.connecting = false;
    }
    this.spareTried = 0;
    this.ensureSpare();
  }

  dropped(id, code, reason) {
    if (id === this.spare) { this.spare = null; return; } // the standby closed: another opens on the next tick
    if (id !== this.sock) return; // one we replaced on purpose
    logListen('close', { code, reason, spare: this.spare != null });
    this.sock = null;
    if (!this.running) return;
    this.flush(); // commit the trailing tail so words aren't lost across the reconnect
    this.onError?.(`connection closed (${code}${reason ? ' ' + reason : ''}), reconnecting`);
    reconnect(this, this.spare != null ? 0 : 100);
  }

  // Deepgram locks in a few words at every short breath (is_final) and says when he has really paused
  // (speech_final). Everything since the last real pause stays on the grey line: the locked-in words plus
  // what's still being heard, so grey shows the whole sentence the instant it's spoken. It turns white
  // when he pauses, or once the line gets long (never cutting through "four thirty | two"), or if he
  // talks on for a few seconds with nothing locked in. What's been handed over is counted per Deepgram
  // chunk (not matched by word), so repeated words ("holy, holy, holy") are never swallowed.
  message(m) {
    if (m.type === 'UtteranceEnd') return this.flush();
    if (m.type !== 'Results') return;
    // how far behind him the words are: audio sent since the end of the audio these words are from (telemetry)
    if (this.sentMs != null && m.duration != null) this.lagMs = Math.max(0, Math.round(this.sentMs - (m.start + m.duration) * 1000));
    let words = (m.channel?.alternatives?.[0]?.transcript || '').trim().split(/\s+/).filter(Boolean);
    if (words.length) { this.voicedBlank = 0; this.lastTextAt = clock(); this.blankMs = BLANK_MS; }
    // first words after a reconnect: the resent audio starts a little before where the words stopped, so the
    // words already turned white at the seam are skipped once (only here, so a repeated "holy" is never eaten)
    if (words.length && this.junction?.length) {
      const j = this.junction.map(norm);
      let skip = 0;
      for (let n = Math.min(j.length, words.length); n > 0 && !skip; n--) {
        if (words.slice(0, n).every((w, i) => norm(w) === j[j.length - n + i])) skip = n;
      }
      this.junction = null;
      if (skip) { this.chunkDone = Math.max(this.chunkDone, skip); logListen('seam', { skipped: words.slice(0, skip).join(' ') }); }
    }
    // Deepgram sometimes takes back words it already sent: an interim "…teaching you first John one nine. What is"
    // came back as an empty final for the same audio, and the words were lost. A blank or much shorter result for
    // the same stretch of audio never erases what was heard; the longest version of it counts.
    const best = this.heardBest;
    if (best && best.start === m.start && words.length < best.words.length * 0.6) words = best.words;
    else if (!best || best.start !== m.start || words.length >= best.words.length) this.heardBest = { start: m.start, words };
    if (m.is_final) this.heardBest = null;
    // words of this stretch of audio already turned white at a pause (UtteranceEnd) are not handed over again
    if (this.flushed && this.flushed.start !== m.start) this.flushed = null;
    if (this.flushed) this.chunkDone = Math.max(this.chunkDone, this.flushed.n);
    if (m.is_final) this.flushed = null;
    if (!m.is_final) {
      const tail = words.slice(this.chunkDone);
      if (tail.length && !this.pending) this.pendingSince = Date.now();
      this.pending = tail.join(' ');
      this.showGrey();
      this.maybeCommit();
      return;
    }
    this.held.push(...words.slice(this.chunkDone));
    this.chunkDone = 0; // the next chunk's interims start from nothing
    this.pending = ''; this.pendingSince = 0;
    if (m.speech_final) this.commit(this.held.length);
    else if (this.held.length >= DG_HOLD_MAX) this.commit(safeCut(this.held, this.held.length - DG_COMMIT_KEEP));
    this.showGrey();
  }

  showGrey() {
    this.onInterim?.([...this.held, ...(this.pending ? this.pending.split(' ') : [])].join(' '));
  }

  // hand over the first n locked-in words as white text
  commit(n) {
    if (n <= 0) return;
    const piece = this.held.splice(0, n).join(' ');
    this.recentWhite = [...this.recentWhite, ...piece.split(/\s+/)].slice(-8);
    this.onFinal?.(piece, { soft: this.held.length > 0 || !!this.pending });
  }

  // he talks on and Deepgram locks nothing in for a few seconds: turn the older words white anyway (keeps the
  // last few grey), so white text is never far behind his voice
  maybeCommit() {
    if (!this.pending || Date.now() - this.pendingSince < DG_COMMIT_MAX_MS) return;
    const tail = this.pending.split(/\s+/).filter(Boolean);
    const line = [...this.held, ...tail];
    if (line.length < DG_COMMIT_MIN_WORDS) return;
    const cut = safeCut(line, line.length - DG_COMMIT_KEEP);
    if (cut <= 0) return; // only a reference so far: keep it grey until it's whole
    const fromTail = Math.max(0, cut - this.held.length);
    this.chunkDone += fromTail;
    this.pending = tail.slice(fromTail).join(' ');
    this.pendingSince = Date.now();
    this.held = line.slice(0, Math.max(cut, this.held.length));
    this.commit(cut);
    this.showGrey();
  }

  // he stopped, or the connection dropped: everything still grey turns white
  flush() {
    this.held.push(...(this.pending ? this.pending.split(/\s+/).filter(Boolean) : []));
    this.pending = ''; this.pendingSince = 0;
    // usually no final follows for these; if one does for the same audio, its words are skipped (only for that audio)
    if (this.heardBest) this.flushed = { start: this.heardBest.start, n: this.heardBest.words.length };
    this.heardBest = null;
    this.chunkDone = 0;
    if (this.held.length) this.commit(this.held.length);
    this.onInterim?.('');
  }

  // Deepgram sometimes goes blank: its voice detector hears him, but it returns no words for seconds on end (a
  // log showed 4 s of empty results right after "What is", taking "an anchor? 2 Thessalonians 2:13…" with it).
  // Then a fresh connection is opened next to the live one and given the last moments before the words stopped,
  // so that stretch is transcribed after all instead of lost. Never while the upload is backed up: audio still
  // waiting to leave isn't Deepgram going blank, and resending would only pile more on.
  watchBlank() {
    if (this.sock == null || this.connecting || this.voicedBlank < this.blankMs || this.buffered > 8000) return;
    const now = clock();
    if (now - this.lastRecover < RECOVER_GAP_MS) return;
    this.lastRecover = now;
    const since = Math.max(this.lastTextAt - 600, now - RECOVER_MAX_SEC * 1000);
    logListen('recover', { blankMs: Math.round(this.voicedBlank), waited: this.blankMs, resendSec: +((now - since) / 1000).toFixed(1) });
    this.voicedBlank = 0;
    this.blankMs = Math.min(BLANK_MAX_MS, this.blankMs * 2); // words coming back reset this
    this.connect({ unsent: true, since, maxSec: RECOVER_MAX_SEC }).catch((err) => this.onError?.(err.message));
  }

  // a note from the audio Worker for every ~100 ms chunk
  chunk(c) {
    const now = clock();
    // audio health for the log: the audio thread held the mic audio back (stall), or the upload is behind (queued)
    if (c.gap > 250) logListen('stall', { ms: Math.round(c.gap) });
    if (c.buffered > 64000 && now - (this.queuedLogAt || 0) > 2000) { this.queuedLogAt = now; logListen('queued', { bytes: c.buffered, sec: +(c.buffered / (RATE * 2)).toFixed(1) }); }
    if (!c.sent && now - (this.droppedLogAt || 0) > 1000) { this.droppedLogAt = now; logListen('audio-held', { connecting: !!this.connecting }); }
    this.buffered = c.buffered;
    if (c.sent) this.sentMs = c.sentMs;
    // only speech-level audio that has actually left counts towards "Deepgram went blank"
    if (c.sent && c.buffered < 8000 && c.rms > VOICED_RMS && now > (this.graceUntil || 0)) this.voicedBlank += c.ms;
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.keepAlive);
    clearInterval(this.commitTimer);
    this.flush();
    this.pipe?.close(this.sock, { text: JSON.stringify({ type: 'CloseStream' }) });
    this.pipe?.close(this.spare);
    this.sock = null; this.spare = null;
    this.pipe?.stop();
    this.tokens?.stop();
  }
}

/* ---------------- AssemblyAI live streaming (v3) ---------------- */
// AssemblyAI keeps a "turn" open until he pauses, and a pastor hardly does: on a recorded sermon a turn ran 25–35 s.
// Every ~1 s it re-sends the whole turn, revising earlier words (and their count: 61 → 66 → 62 words). Counting words
// to decide what's finished doubled some ("for for") and swallowed others, a "next" among them. So words are
// matched by when they were said: once a word is SETTLE_MS behind the newest one it's taken as finished, and
// anything that started before the last finished word is never handed over again.
const SETTLE_MS = 1400, SETTLE_MIN = 4;
// Shouts, "amen"s and extra voices fill the pauses, so AssemblyAI keeps the turn open and no newer word arrives to
// settle the last ones: they stayed grey (and the AI never saw them) until the noise stopped. Audio we have sent
// counts as time passing too, less this much for the trip to the server and back.
const SERVER_LAG_MS = 1000;
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9']/g, '');
export class AssemblyAIListener {
  constructor({ model, mode, onInterim, onFinal, onStatus, onError }) {
    Object.assign(this, { model, mode, onInterim, onFinal, onStatus, onError });
    this.running = false;
  }

  async start(stream) {
    this.running = true;
    this.sock = null; this.sentMs = 0; this.buffered = 0;
    this.tokens = new TokenCache('/api/assembly-token', 45000, 'AssemblyAI'); // tokens last 60 s
    // audio heard while (re)connecting stays in the Worker (last 5 s) and goes out once the connection is open
    this.pipe = new AudioPipe({
      chunkMs: 50, ringSec: 5, // AssemblyAI recommends 50–100 ms per message
      onChunk: (c) => { this.buffered = c.buffered; if (c.sent) this.sentMs = c.sentMs; },
      onMessage: (id, data) => { if (id === this.sock) this.message(JSON.parse(data)); },
      onClose: (id, code, reason) => {
        if (id !== this.sock) return;
        this.sock = null;
        if (!this.running) return;
        this.finishTurn(this.lastWords || []); // what was heard so far still counts
        this.onError?.(`connection closed (${code}${reason ? ' ' + reason : ''}), reconnecting`);
        reconnect(this);
      },
    });
    await this.pipe.start(stream);
    await this.connect();
    // the status used to update only when a Turn arrived, so a backed-up upload looked frozen at the last value
    this.statusTimer = setInterval(() => {
      if (!this.running) return;
      this.tokens.warm();
      // no new words for a while but audio still going: settle what is old enough (see SERVER_LAG_MS)
      if (this.turn != null && this.lastWords?.length && this.sentMs - this.newest > SETTLE_MS + SERVER_LAG_MS) this.settle(this.lastWords, true);
      const buffered = this.buffered;
      const behind = Math.max(0, this.sentMs - this.newest) / 1000;
      const msg = `${behind.toFixed(1)}s behind${buffered > 32000 ? ` · ${(buffered / 32000).toFixed(1)}s audio stuck uploading` : ''}`;
      this.onStatus?.(msg);
      logListen('as', { behind: +behind.toFixed(2), buffered, sentMs: Math.round(this.sentMs), newest: Math.round(this.newest) });
    }, 1000);
  }

  async connect() {
    this.connecting = true;
    try {
      const token = await this.tokens.get();
      const params = new URLSearchParams({ sample_rate: String(RATE), speech_model: this.model, token });
      if (this.mode) params.set('mode', this.mode);
      if (this.keyterms?.length) params.set('keyterms_prompt', JSON.stringify(this.keyterms));
      const id = await this.pipe.open(`wss://streaming.assemblyai.com/v3/ws?${params}`)
        .catch(() => { throw new Error('could not connect to AssemblyAI'); });
      if (!this.running) { this.pipe.close(id); return; }
      // a new connection counts time from zero again
      this.turn = null; this.closed = -1; this.done = []; this.doneEnd = -1; this.sentMs = 0; this.newest = 0; this.statusAt = 0;
      this.sock = id;
      this.pipe.use(id, { unsent: true, maxSec: 5 });
      this.onStatus?.('connected');
    } finally {
      this.connecting = false;
    }
  }

  /** words to expect: the Greek/Hebrew words of the verse on screen ("aphesis", not "a phrase… a degree") */
  setKeyterms(list) {
    const terms = [...new Set(list)].slice(0, 100);
    if (JSON.stringify(terms) === JSON.stringify(this.keyterms || [])) return;
    this.keyterms = terms;
    if (this.sock != null) this.pipe.text(this.sock, JSON.stringify({ type: 'UpdateConfiguration', keyterms_prompt: terms }));
  }

  message(m) {
    if (m.type === 'Begin') { this.served = m.configuration?.model || this.model; return; }
    if (m.type === 'Error' || (m.error && m.type !== 'Turn')) { this.onError?.(String(m.error || m.message || 'error')); return; }
    if (m.type !== 'Turn') return;
    const words = (m.words || []).filter((w) => w.text);
    if (m.turn_order <= this.closed) return; // a turn already handed over (a second, formatted end of the same turn)
    if (m.turn_order !== this.turn) { if (this.turn != null) this.finishTurn(this.lastWords || []); this.turn = m.turn_order; this.done = []; this.doneEnd = -1; }
    this.lastWords = words;
    const newest = words.length ? words[words.length - 1].end : 0;
    if (newest) { this.newest = newest; this.lagMs = Math.max(0, Math.round(this.sentMs - newest)); }
    logListen('as', { type: m.type, turn: m.turn_order, eot: !!m.end_of_turn, words: words.length, newest: Math.round(newest), sentMs: Math.round(this.sentMs), buffered: this.buffered, text: (m.transcript || '').slice(-80) });
    if (m.end_of_turn) { this.finishTurn(words); this.closed = m.turn_order; this.turn = null; return; }
    this.settle(words);
  }

  // hand over the words that are old enough to be sure of; the rest stay grey
  settle(words, idle = false) {
    const now = Math.max(this.newest, this.sentMs - SERVER_LAG_MS);
    let k = this.cut(words);
    const settled = [];
    while (k < words.length && words[k].end <= now - SETTLE_MS) settled.push(words[k++]);
    // a pause full of noise: the last few words go too, however few (normally 4 are needed so a sentence isn't cut up)
    if (settled.length >= SETTLE_MIN || (idle && settled.length)) this.handOver(settled, true);
    else k -= settled.length;
    this.onInterim?.(words.slice(k).map((w) => w.text).join(' '));
  }

  // Where the words not yet handed over begin in this revision of the turn. Times drift a little between revisions
  // and words get re-heard, so the last words handed over are looked for near where their time puts them.
  cut(words) {
    if (!this.done.length) return 0;
    let byTime = words.findIndex((w) => w.start >= this.doneEnd - 150);
    if (byTime < 0) byTime = words.length;
    const tail = this.done.slice(-5);
    let best = byTime, bestScore = -Infinity;
    for (let k = Math.max(0, byTime - 8); k <= Math.min(words.length, byTime + 8); k++) {
      let score = -Math.abs(k - byTime) * 0.1;
      for (let j = 1; j <= tail.length; j++) if (words[k - j] && norm(words[k - j].text) === tail[tail.length - j]) score++;
      if (score > bestScore) { bestScore = score; best = k; }
    }
    return best;
  }

  handOver(list, soft) {
    if (!list.length) return;
    this.done.push(...list.map((w) => norm(w.text)));
    this.doneEnd = list[list.length - 1].end;
    // how far behind him these words are as they turn white: audio sent since he said the last of them (telemetry)
    this.lagMs = Math.max(0, Math.round(this.sentMs - this.doneEnd));
    this.onFinal?.(list.map((w) => w.text).join(' '), { soft });
  }

  finishTurn(words) {
    if (words.length) this.handOver(words.slice(this.cut(words)), false);
    this.lastWords = []; this.done = []; this.doneEnd = -1;
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.statusTimer);
    this.finishTurn(this.lastWords || []);
    this.pipe?.close(this.sock, { text: JSON.stringify({ type: 'Terminate' }) });
    this.sock = null;
    this.pipe?.stop();
    this.tokens?.stop();
  }
}

/* ---------------- Pneuma's own listener, on this computer ---------------- */
// The model and engine (36 MB) download once and stay in the browser's cache; the Worker is kept between starts, so
// only the first start waits. It hears everything once: a word never changes after the next one has begun.
// the engine always listens for the books of the Bible ("Acts", not "Ask"; "John", not "join"), and for the words of the
// verse he may be reading
const BOOK_NAMES = [...new Set(BOOKS.map((b) => b.replace(/^\d /, '').replace('Psalms', 'Psalm')))];
const expectWords = (more = []) => ownWorker?.postMessage({ type: 'hints', lines: [...BOOK_NAMES, ...more].join('\n') });
let ownWorker = null, ownReady = null, ownLoaded = false, ownPct = 0, ownListener = null;
// WebAssembly with 128-bit SIMD and gzip in the browser: every Chrome, Edge, Firefox and Safari since 2023
const SIMD_CHECK = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
export function ownListenerWorks() {
  try { return typeof AudioWorkletNode === 'function' && typeof DecompressionStream === 'function' && WebAssembly.validate(SIMD_CHECK); } catch { return false; }
}
const ownWaiting = new Set(); // told how far the download is
export function loadOwnListener(onPct) {
  if (onPct && !ownLoaded) { ownWaiting.add(onPct); onPct(ownPct); }
  ownReady ||= new Promise((ok, fail) => {
    ownWorker = new Worker(new URL('./listenworker.js', import.meta.url), { type: 'module' });
    const failed = (msg) => { ownWorker?.terminate(); ownWorker = null; ownReady = null; ownLoaded = false; ownPct = 0; ownWaiting.clear(); ownListener?.lost(msg); fail(new Error(msg)); };
    ownWorker.onmessage = ({ data: m }) => {
      if (m.type === 'words') ownListener?.words(m);
      else if (m.type === 'cut') secondWorker?.postMessage({ type: 'again', id: m.id, pcm: m.pcm, at: m.at }, [m.pcm.buffer]);
      else if (m.type === 'loading') { ownPct = m.pct; for (const f of ownWaiting) f(m.pct); }
      else if (m.type === 'ready') { ownLoaded = true; ownWaiting.clear(); ok(); }
      else if (m.type === 'failed') failed(m.error);
    };
    ownWorker.onerror = (e) => failed(e.message || 'the listener stopped');
    ownWorker.postMessage({ type: 'load' });
    expectWords();
  });
  return ownReady;
}
// The second hearing (js/again.js): another copy of the same Worker, from the files already kept, started once he is being
// heard. If it fails, the live words carry on without it.
// Paused: it only tidies the transcript a few seconds later, so it never puts a verse up sooner, and it takes up to half a core.
const SECOND_HEARING = false;
let secondWorker = null, secondReady = false, secondOff = !SECOND_HEARING;
function startSecond() {
  if (secondWorker || secondOff) return;
  secondWorker = new Worker(new URL('./listenworker.js', import.meta.url), { type: 'module' });
  secondWorker.onmessage = ({ data: m }) => {
    if (m.type === 'ready') secondReady = true;
    else if (m.type === 'again') ownListener?.heardAgain(m);
    else if (m.type === 'failed') stopSecond(m.error);
  };
  secondWorker.onerror = (e) => stopSecond(e.message);
  secondWorker.postMessage({ type: 'load' });
}
function stopSecond(why) {
  console.warn('second hearing off:', why);
  secondWorker?.terminate();
  secondWorker = null; secondReady = false; secondOff = true;
}
const AGAIN_MS = 12000, AGAIN_LEAST = 8000, AGAIN_MOST = 24000; // he doesn't pause: a stretch this long, cut at his widest gap
const AGAIN_BEFORE = 2000, AGAIN_AFTER = 600; // heard with it, for the words at its ends
let ownRuns = 0; // each start has a number: words of the one before, still on their way, aren't this one's
const WORD_WAIT_MS = 3500;
const LOOK_BACK = 40, READ_WINDOW = 14; // white words a verse just put up may still correct; words looked at together
const BEHIND_MS = 3000; // this far behind for a while: the computer can't keep up
export class PneumaListener {
  constructor({ onInterim, onFinal, onStatus, onError, onSlow, onLoading, onFix, onHeard, onReference, bookOpen }) {
    Object.assign(this, { onInterim, onFinal, onStatus, onError, onSlow, onLoading, onFix, onHeard, onReference, bookOpen });
    this.running = false;
    this.buffered = 0; // nothing is uploaded
  }
  async start(stream) {
    this.running = true;
    await loadOwnListener((pct) => { if (this.running) this.onLoading?.(pct); });
    if (!this.running) return; // stopped while it downloaded
    Object.assign(this, { open: [], tail: [], past: [], numbers: [], given: null, heard: 0, grewAt: 0, slow: 0, run: ++ownRuns, said: [], againTo: 0, asked: null, restUntil: 0 });
    ownListener = this;
    ownWorker.postMessage({ type: 'bible', verses: BOOKS.map((_, b) => Array.from({ length: chapterCount(b) }, (_, c) => verseCount(b, c + 1))) });
    this.place = null;
    this.pipe = new AudioPipe({ chunkMs: 80, ringSec: 0, worker: ownWorker, run: this.run });
    await this.pipe.start(stream);
    if (!this.running) { this.pipe.stop(); return; }
    this.onStatus?.('connected');
    startSecond();
  }
  /** what to compare his words with by sound (js/originals.js): the Greek/Hebrew behind the verse on screen, and its English */
  setOriginals(expect, plain) { this.expect = expect; this.plain = plain; }
  /** the verses he may be reading (js/reading.js passage()): what he says next is heard with them in mind, and what he
   * has just said is gone over again */
  setReading(passages) {
    this.passages = passages;
    expectWords(expected(passages)); // and the engine listens for their words
    if (!this.running || !this.past) return;
    let changed = false;
    for (let back = LOOK_BACK; back >= READ_WINDOW; back -= READ_WINDOW / 2) if (back - READ_WINDOW / 2 < this.past.length) changed = this.readAlong(back) || changed;
    if (changed) this.onInterim?.(this.asSaid([...this.open, ...this.tail]).map((w) => w.text).join(' '));
  }
  // "give all the prophets weakness that through his name" → "witness", with Acts 10:43 up. Words that have only just
  // turned white are put right as well (late): often the verse goes up a moment after he began it.
  // back: how many white words to start from; the older ones are gone over a window at a time
  readAlong(back = READ_WINDOW) {
    if (!this.passages?.length || !this.past) return false;
    const from = Math.max(0, this.past.length - back), whites = this.past.slice(from), older = back > READ_WINDOW;
    const past = older ? whites.slice(0, READ_WINDOW) : whites, open = older ? [] : this.open;
    const keep = (w) => ({ ...w, fixed: true, was: w });
    const next = older ? whites.slice(READ_WINDOW, READ_WINDOW + 4).map(keep) : this.tail.map(keep);
    const had = new Set([...past, ...open]), white = past[past.length - 1];
    let now = readAlong([...past, ...open, ...next], this.passages);
    // half of it white already and half not: only what isn't white yet can change
    if (white && now.some((w) => !w.fixed && !had.has(w) && w.start <= white.start && w.end > white.end)) now = readAlong([...past.map(keep), ...open, ...next], this.passages);
    now = now.slice(0, now.length - next.length).map((w) => w.was || w);
    const fresh = now.filter((w) => !had.has(w));
    if (!fresh.length) return false;
    const isWhite = (w) => !!white && w.start <= white.start;
    for (const w of fresh) {
      const late = isWhite(w), i = now.indexOf(w);
      logListen('verse', { heard: w.heard, text: w.text, late });
      if (late) this.resaid(w);
      this.onFix?.({ heard: w.heard, text: w.text, late, before: now.slice(Math.max(0, i - 3), i).map((x) => x.text).join(' '), after: now[i + 1]?.text || '' });
    }
    this.past = [...this.past.slice(0, from), ...now.filter(isWhite), ...(older ? whites.slice(READ_WINDOW) : [])];
    if (!older) this.open = now.filter((w) => !isWhite(w));
    return true;
  }
  // "remission is our faces in the creek" → "remission is aphesis in the Greek"
  hearOriginals() {
    if (!this.expect?.length || !this.open.length) return;
    const fixed = (w) => ({ ...w, fixed: true }); // handed over already, or still growing: only read, not changed
    const now = hearOriginals([...this.past.slice(-8).map(fixed), ...this.open, ...this.tail.map(fixed)], this.expect, this.plain).filter((w) => !w.fixed);
    for (const w of now) if (w.heard && !this.open.includes(w)) logListen('original', { heard: w.heard, text: w.text });
    this.open = now;
  }
  // m.done: words that are final now; m.tail: the newest word, which may still grow
  words(m) {
    if (!this.running || m.last || m.run !== this.run) return; // (stop() has already handed everything over)
    this.heard = m.heard;
    const open = this.bookOpen?.() ?? null;
    if (open !== this.place) { this.place = open; ownWorker?.postMessage({ type: 'place', book: open }); }
    const done = m.done.map(tidy);
    // the newest word was handed over in a pause: here it is again, final
    if (this.given !== null && done.length) { if (norm(done[0].text) === this.given) done.shift(); this.given = null; }
    this.open.push(...done);
    if (m.tail) { this.tail = this.given === null ? m.tail.map(tidy) : []; this.grewAt = m.heard; }
    for (const r of m.refs || []) this.reference(r);
    if (m.done.length || m.tail) {
      const all = [...this.open, ...this.tail];
      if (all.length) logListen('own', { text: all.slice(-12).map((w) => w.text).join(' '), heard: Math.round(m.heard), behind: m.behind });
    }
    if (done.length) { this.readAlong(); this.hearOriginals(); }
    this.settle(!!(done.length || m.tail));
    this.onHeard?.(m.heard);
    if (this.asked) this.worst = Math.max(this.worst, m.behind);
    else if (m.behind < 300) this.hearAgain();
    this.slow = m.behind > BEHIND_MS ? this.slow + 1 : 0;
    if (this.slow === 25) this.onSlow?.(m.behind);
    if (m.heard - (this.saidAt || 0) >= 1000) { this.saidAt = m.heard; this.onStatus?.(m.behind > 500 ? `${(m.behind / 1000).toFixed(1)}s behind` : 'connected'); }
  }
  // A reference whose number was heard again (js/numbers.js). The words are kept as heard: what is shown and handed over
  // says the verse (asSaid), so a number still growing is never written over
  reference(r) {
    this.numbers = [...this.numbers.filter((x) => x.to < r.from - 0.001 || x.from > r.to + 0.001), r].slice(-8);
    const all = [...this.open, ...this.tail], k = all.findIndex((w) => w.start >= r.from - 0.001);
    // its book turned white before the number came, under another spelling: the transcript can't say it in one piece
    const split = r.kind === 'book' && r.sound && (k < 0 || all[k].start > r.from + 0.001);
    this.onReference?.({ ...r, split });
  }
  asSaid(list) {
    for (const r of this.numbers) {
      const within = (w) => w.start >= r.from - 0.001 && w.start <= r.to + 0.001, i = list.findIndex(within);
      if (i < 0 || !r.words) continue;
      let n = i;
      while (n < list.length && within(list[n])) n++;
      const old = list.slice(i, n), number = r.words.filter((w) => w.start >= r.num - 0.001);
      if (old[old.length - 1].start < r.to - 0.001 || old[0].start > r.num + 0.001) continue; // only part of it is here
      const now = old[0].start <= r.from + 0.001 ? r.words : old[0].start < r.num - 0.001 ? [{ ...old[0], text: r.words[r.words.length - number.length - 1].text }, ...number] : number;
      const was = old.map((w) => w.text).join(' '), text = now.map((w) => w.text).join(' ');
      if (was !== text && this.numberSaid !== was + text) { this.numberSaid = was + text; logListen('number', { heard: was, text, ms: r.ms, ranked: r.ranked.slice(0, 3) }); }
      list = [...list.slice(0, i), ...now, ...list.slice(n)];
    }
    return list;
  }
  // words old enough go over as finished (the rest stay grey), never cut inside a spoken reference; in a pause, all
  settle(changed) {
    if (this.heard - this.grewAt > SETTLE_MS && (this.open.length || this.tail.length)) {
      if (this.tail.length) this.given = norm(this.tail[this.tail.length - 1].text);
      this.handOver([...this.open, ...this.tail]);
      this.open = []; this.tail = [];
      this.onInterim?.('');
      return;
    }
    let k = 0;
    while (k < this.open.length && this.open[k].end * 1000 <= this.heard - SETTLE_MS) k++;
    // "the word …": what follows ("in the Greek") may yet say which word that was, so it stays open a little longer
    const word = this.open.findIndex((w) => /^words?$/.test(norm(w.text)) && w.end * 1000 > this.heard - WORD_WAIT_MS);
    if (word >= 0) k = Math.min(k, word);
    k = safeCut([...this.open, ...this.tail].map((w) => w.text), k);
    // nor inside one put right: its name may hold ordinary words ("second is Salonians")
    const all = [...this.open, ...this.tail];
    for (const r of this.numbers) if (k > 0 && k < all.length && all[k - 1].start >= r.from - 0.001 && all[k].start <= r.to + 0.001) k = Math.max(0, all.findIndex((w) => w.start >= r.from - 0.001));
    if (k >= SETTLE_MIN) { this.handOver(this.open.splice(0, k)); changed = true; }
    if (changed) this.onInterim?.(this.asSaid([...this.open, ...this.tail]).map((w) => w.text).join(' '));
  }
  handOver(list) {
    if (!list.length) return;
    list = this.asSaid(list);
    this.lagMs = Math.max(0, Math.round(this.heard - list[list.length - 1].end * 1000));
    this.past = [...this.past, ...list].slice(-LOOK_BACK);
    this.said = [...this.said, ...list].filter((w) => w.end * 1000 > this.heard - 30000);
    const text = list.map((w) => w.text).join(' ');
    logListen('white', { text, own: true });
    this.onFinal?.(text, { soft: !/[.?!]$/.test(text) });
  }
  // a white word put right since: the second hearing mustn't change it back
  resaid(w) {
    const i = this.said.findIndex((x) => x.start >= w.start - 0.01);
    this.said = this.said.filter((x) => x.start < w.start - 0.01 || x.start >= w.end);
    if (i >= 0) this.said.splice(i, 0, w);
  }
  // He paused, or has gone on for 12 s: what he said since the last time is heard again in full, in the background
  hearAgain() {
    if (!secondReady || this.asked || performance.now() < this.restUntil) return;
    let from = this.againTo;
    const fresh = this.said.filter((w) => w.start * 1000 >= from);
    if (fresh.length < 2) return;
    const last = fresh[fresh.length - 1], paused = !this.open.length && !this.tail.length;
    from = Math.max(from, fresh[0].start * 1000 - 100, last.end * 1000 - AGAIN_MOST);
    let to = last.end * 1000 + 100;
    if (!paused) {
      if (last.end * 1000 - from < AGAIN_MS) return;
      let widest = -1;
      fresh.forEach((w, i) => {
        const next = fresh[i + 1];
        if (!next || w.end * 1000 - from < AGAIN_LEAST || next.start - w.end <= widest) return;
        widest = next.start - w.end; to = ((w.end + next.start) / 2) * 1000;
      });
    }
    this.asked = { id: `${this.run}.${Math.round(from)}`, from, to };
    this.worst = 0;
    ownWorker?.postMessage({ type: 'cut', id: this.asked.id, from: from - AGAIN_BEFORE, to: to + AGAIN_AFTER });
  }
  heardAgain({ id, words, ms }) {
    const ask = this.asked;
    if (!this.running || ask?.id !== id) return; // of a start before this one
    this.asked = null; this.againTo = ask.to;
    // at most half of one core; and where the live words fell behind meanwhile, this computer is busy: each time that
    // happens it waits twice as long, up to two minutes, so the live words come first
    this.wait = this.worst > 500 ? Math.min(120000, Math.max(ms, this.wait || 0) * 2) : ms;
    this.restUntil = performance.now() + this.wait;
    const within = (w) => { const mid = ((w.start + w.end) / 2) * 1000; return mid >= ask.from && mid < ask.to; };
    const live = this.said.filter(within), fresh = words.map(tidy).filter((w) => within(w) && norm(w.text));
    if (!live.length || !fresh.length) return;
    const changes = heardDifferently(live, fresh, isNumberish);
    logListen('again', { ms, sec: +((ask.to - ask.from) / 1000).toFixed(1), changed: changes.length });
    for (const c of changes) this.onFix?.({ heard: c.heard, text: c.text, late: true, before: c.before, after: c.after, again: true });
  }
  lost(msg) { if (this.running) this.onError?.(msg); }
  stop() {
    if (!this.running) return;
    this.running = false;
    if (ownListener === this) ownListener = null;
    if (this.open) this.handOver([...this.open, ...this.tail]);
    this.pipe?.stop();
  }
}
// its quotation marks are guesses («»), and it writes "John 1,9" for 1:9
const tidy = (w) => ({ ...w, text: w.text.replace(/[«»„“”]/g, '').replace(/^(\d{1,3}),(\d{1,3})(?!\d)/, '$1:$2') });

/* ---------------- the free browser listener (Chapel, or when a church's live hours run out) ---------------- */
// The speech recognition built into Chrome, Edge and Safari: free and nothing to set up, but it hears the
// computer's default microphone (not the input picked above), struggles with music underneath, and stops by itself
// every so often, so it's restarted until stop(). Rules still catch spoken references; the AI stays off.
export const browserListenerWorks = () => !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
export class BrowserListener {
  constructor({ onInterim, onFinal, onStatus, onError, lang = 'en-GB' }) {
    Object.assign(this, { onInterim, onFinal, onStatus, onError, lang });
    this.running = false;
    this.buffered = 0;
  }
  async start() {
    const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (!SR) throw new Error('This browser has no built-in speech recognition. Use Chrome, Edge or Safari.');
    this.running = true;
    this.fails = 0;
    this.open(SR);
  }
  open(SR) {
    const r = new SR();
    r.lang = this.lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => { this.fails = 0; this.onStatus?.('connected'); };
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim();
        if (!t) continue;
        if (e.results[i].isFinal) { logListen('white', { text: t, browser: true }); this.onFinal?.(t, {}); } else interim += `${t} `;
      }
      this.onInterim?.(interim.trim());
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.running = false; this.onError?.('the microphone isn’t allowed for speech recognition'); return; }
      this.fails++;
      this.onError?.(e.error === 'network' ? 'reconnecting (no internet)' : e.error);
    };
    // it ends after a pause or a minute or so: start again (a little later if it keeps failing)
    r.onend = () => { if (this.running) setTimeout(() => this.running && this.open(SR), Math.min(5000, 250 * 2 ** this.fails)); };
    this.rec = r;
    try { r.start(); } catch {}
  }
  stop() {
    this.running = false;
    try { this.rec?.stop(); } catch {}
    this.rec = null;
  }
}
