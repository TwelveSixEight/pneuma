// Listeners. DeepgramListener streams live (words as they're spoken). ProListener records the mic, cuts the audio at natural pauses (every ~3–6 s), sends each piece to a
// speech-to-text model through the local server (OpenRouter), and hands back the text in order.
// Copes with background music far better than Chrome's built-in recognition.

export const LISTENERS = {
  deepgram: { label: 'Listener: Deepgram live (~26¢/hr, instant)', kind: 'deepgram' },
  // AssemblyAI, tried on a recorded sermon (Nov 2026): all three show a word ~0.9 s after it's said. 3.7 Agent's first
  // words come soonest and it reads about as well as 3.6 Pro; 3.7 Realtime misheard most ("goats and bulls" → "God and Bush").
  assembly: { label: 'Listener: AssemblyAI 3.7 Agent (~45¢/hr, fastest)', kind: 'assemblyai', model: 'assemblyai-stt-3-7-realtime-agent', mode: 'min_latency' },
  assembly36: { label: 'Listener: AssemblyAI 3.6 Pro (~30¢/hr)', kind: 'assemblyai', model: 'universal-3-6-pro', mode: 'min_latency' },
  assembly37: { label: 'Listener: AssemblyAI 3.7 Realtime (~30¢/hr)', kind: 'assemblyai', model: 'assemblyai-stt-3-7-realtime' },
  // Backup. Tried on the same sermon (Dec 2026) in 3 s pieces: ~22% of words differ from 3.7 Agent ("forgiving" for
  // "forgiven"), drops ~11% of words, text 2.7–5.7 s late. Got "goats and bulls" right where Parakeet didn't.
  // ElevenLabs, same sermon streamed live (Dec 2026): v3 Live differs from 3.7 Agent on ~9% of words (v2: ~14%),
  // finished text 0.3–1.1 s after the words. Both still write "forgiving" for "forgiven" in places.
  elevenlabs: { label: 'Listener: ElevenLabs Scribe v3 Live', kind: 'elevenlabs', model: 'scribe_v3_live' },
  elevenlabs2: { label: 'Listener: ElevenLabs Scribe v2 Realtime', kind: 'elevenlabs', model: 'scribe_v2_realtime' },
  azure: { label: 'Listener: Azure LLM Speech (~36¢/hr, backup)', model: 'microsoft/azure-llm-speech' },
  // NVIDIA Parakeet TDT 0.6B v3 through OpenRouter's speech-to-text (Dec 2026): send a clip, get text; ~2.4–3 s per
  // request whatever the clip length (it doesn't stream), ~6¢/hr. Got "2 Thessalonians 2 13… We are bound" right.
  parakeet: { label: 'Listener: Parakeet v3 on OpenRouter (~6¢/hr)', model: 'nvidia/parakeet-tdt-0.6b-v3' },
  whisper: { label: 'Listener: Whisper turbo on Groq (~4¢/hr)', model: 'openai/whisper-large-v3-turbo', provider: { order: ['groq'], allow_fallbacks: true } },
  chrome: { label: 'Listener: Chrome only (free)', model: null },
};

const RATE = 16000;          // what speech models want
const BLOCK = 320;           // 20 ms energy blocks
const MIN_SEC = 1.2, TRY_SEC = 1.8, MAX_SEC = 3.2; // short pieces = text sooner
const MAX_IN_FLIGHT = 3;

// Phrases Whisper-style models invent over music or silence
const HALLUCINATION = /^\W*(thank you( (so much|very much|for watching|for listening))?|thanks for watching|you|bye|okay|so|music|\[[^\]]*\]|\([^)]*\))[\W]*$/i;

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
}
registerProcessor('pneuma-tap', Tap);`;

export class ProListener {
  constructor({ model, provider, onText, onStatus, onError }) {
    Object.assign(this, { model, provider, onText, onStatus, onError });
    this.samples = [];       // Float32Array pieces at 16 kHz
    this.length = 0;
    this.energies = [];      // one RMS per 20 ms block
    this.pending = new Float32Array(0); // leftover for the energy blocks
    this.seq = 0; this.nextEmit = 1; this.results = new Map();
    this.inFlight = 0; this.queue = []; this.latencies = [];
    this.running = false;
  }

  async start(stream) {
    this.running = true;
    this.ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'pneuma-tap');
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination); // keeps the node running, silently
    this.ratio = this.ctx.sampleRate / RATE;
    this.carry = 0;
    this.node.port.onmessage = (e) => this.push(e.data);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.flush(true);
    try { this.node.port.onmessage = null; this.src.disconnect(); this.node.disconnect(); this.ctx.close(); } catch {}
  }

  // downsample (box filter) to 16 kHz and keep 20 ms energy values for finding pauses
  push(frame) {
    const out = [];
    let pos = this.carry;
    while (pos + this.ratio <= frame.length) {
      let s = 0; const a = Math.floor(pos), b = Math.floor(pos + this.ratio);
      for (let i = a; i < b; i++) s += frame[i];
      out.push(s / Math.max(1, b - a));
      pos += this.ratio;
    }
    this.carry = pos - frame.length;
    if (!out.length) return;
    const chunk = Float32Array.from(out);
    this.samples.push(chunk);
    this.length += chunk.length;
    const joined = new Float32Array(this.pending.length + chunk.length);
    joined.set(this.pending); joined.set(chunk, this.pending.length);
    let i = 0;
    for (; i + BLOCK <= joined.length; i += BLOCK) {
      let e = 0;
      for (let j = i; j < i + BLOCK; j++) e += joined[j] * joined[j];
      this.energies.push(Math.sqrt(e / BLOCK));
    }
    this.pending = joined.slice(i);
    this.flush(false);
  }

  // cut at the quietest moment (a pause between words) once we have 3.5 s; always cut by 6 s
  flush(force) {
    const sec = this.length / RATE;
    if (!force && sec < TRY_SEC) return;
    let cutBlock = this.energies.length;
    if (!force) {
      const from = Math.floor((MIN_SEC * RATE) / BLOCK), to = this.energies.length - 3;
      const mean = this.energies.reduce((a, b) => a + b, 0) / this.energies.length || 1e-9;
      let best = -1, bestE = Infinity;
      for (let b = from; b < to; b++) {
        const e = (this.energies[b] + this.energies[b + 1] + this.energies[b + 2]) / 3; // 60 ms window
        if (e < bestE) { bestE = e; best = b + 1; }
      }
      const isPause = best > 0 && bestE < mean * 0.45;
      if (!isPause && sec < MAX_SEC) return; // keep listening for a pause
      cutBlock = best > 0 ? best : this.energies.length;
    }
    const cut = Math.min(this.length, cutBlock * BLOCK);
    const all = new Float32Array(this.length);
    let o = 0;
    for (const s of this.samples) { all.set(s, o); o += s.length; }
    const piece = all.slice(0, cut);
    const rest = all.slice(cut);
    this.samples = rest.length ? [rest] : [];
    this.length = rest.length;
    const pieceEnergies = this.energies.slice(0, cutBlock);
    this.energies = this.energies.slice(cutBlock);
    // skip pure silence (no point paying for it)
    const loud = pieceEnergies.reduce((a, b) => Math.max(a, b), 0);
    if (piece.length < RATE * 0.5 || loud < 0.01) return;
    this.send(piece);
  }

  send(piece) {
    const job = { seq: ++this.seq, piece };
    if (this.inFlight < MAX_IN_FLIGHT) this.run(job); else this.queue.push(job);
  }

  async run({ seq, piece }) {
    this.inFlight++;
    const t0 = performance.now();
    let text = '';
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch('/api/stt', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ model: this.model, provider: this.provider, language: 'en', input_audio: { data: wavBase64(piece), format: 'wav' } }),
      });
      clearTimeout(timer);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      text = (d.text || '').replace(/\s+/g, ' ').trim();
      if (HALLUCINATION.test(text)) text = '';
      if (!this.running) return; // stopped while this piece was being transcribed: drop it silently
      this.latencies = [...this.latencies.slice(-9), performance.now() - t0];
      const avg = this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length;
      this.onStatus?.(`${(avg / 1000).toFixed(1)}s`);
    } catch (err) {
      if (this.running) this.onError?.(err.name === 'AbortError' ? 'speech service took too long' : err.message);
    } finally {
      this.inFlight--;
      if (!this.running) { this.results.clear(); this.queue.length = 0; return; } // nothing more after stop
      this.results.set(seq, text);
      while (this.results.has(this.nextEmit)) { // keep the transcript in spoken order
        const t = this.results.get(this.nextEmit);
        this.results.delete(this.nextEmit++);
        if (t) this.onText?.(t);
      }
      if (this.queue.length) this.run(this.queue.shift());
    }
  }
}

function wavBase64(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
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
// self-recovery: this much speech-level audio with no words back means Deepgram went blank
const BLANK_MS = 2500, VOICED_RMS = 0.02, RING_SEC = 12, RECOVER_GAP_MS = 6000;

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
    this.ring = []; // the last ~12 s of audio sent, so a fresh connection can be given what the old one missed
    this.voicedBlank = 0; // ms of speech-level audio sent since Deepgram last returned any words
    this.lastTextAt = performance.now();
    this.lastRecover = 0;
    this.recentWhite = []; // last words turned white: a resent stretch doesn't repeat them
  }

  async start(stream) {
    this.running = true;
    this.ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'pneuma-tap');
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
    this.ratio = this.ctx.sampleRate / RATE;
    this.carry = 0;
    this.out = [];
    this.node.port.onmessage = (e) => this.push(e.data);
    await this.connect();
    this.keepAlive = setInterval(() => { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 4000);
    this.commitTimer = setInterval(() => { if (this.running) { this.maybeCommit(); this.watchBlank(); } }, 1000);
    logListen('start', { listener: 'deepgram' });
  }

  async connect() {
    const r = await fetch('/api/deepgram-token');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.token) throw new Error(d.error || 'could not get a Deepgram token');
    const params = new URLSearchParams({
      model: 'nova-3', language: 'en', smart_format: 'true', punctuate: 'true', interim_results: 'true',
      endpointing: '300', utterance_end_ms: '1000', vad_events: 'true',
      encoding: 'linear16', sample_rate: String(RATE), channels: '1',
    });
    for (const k of this.keyterms ?? KEYTERMS) params.append('keyterm', k);
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, ['bearer', d.token]);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.chunkDone = 0; // a new connection starts a new chunk
    this.heardBest = null; this.flushed = null; // its audio timestamps start again from 0
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = () => fail(new Error('could not connect to Deepgram'));
    });
    this.onStatus?.('connected');
    this.replay();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      logListen('dg', { type: m.type, final: m.is_final, speech_final: m.speech_final, start: m.start, dur: m.duration, text: m.channel?.alternatives?.[0]?.transcript });
      this.message(m);
    };
    ws.onerror = () => {};
    ws.onclose = (e) => {
      logListen('close', { code: e.code, reason: e.reason });
      if (!this.running) return;
      this.flush(); // commit the trailing tail so words aren't lost across the reconnect
      const recovering = e.code === 4000;
      if (!recovering) this.onError?.(`connection closed (${e.code}${e.reason ? ' ' + e.reason : ''}), reconnecting`);
      if (this.replayFrom == null) this.replayFrom = -1; // a dropped connection: resend just what never went out
      this.junction = this.recentWhite.slice(-8);
      const retry = (n) => this.running && this.ws?.readyState !== 1 && this.connect().catch((err) => {
        this.onError?.(err.message);
        if (n < 20) setTimeout(() => retry(n + 1), Math.min(5000, 500 * (n + 1)));
      });
      setTimeout(() => retry(0), recovering ? 0 : 300);
    };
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
    let words = (m.channel?.alternatives?.[0]?.transcript || '').trim().split(/\s+/).filter(Boolean);
    if (words.length) { this.voicedBlank = 0; this.lastTextAt = performance.now(); }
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
  // After 4 s of speech with no words back, a fresh connection is opened and given the audio from where the
  // words stopped, so that stretch is transcribed after all (a second or two late) instead of lost.
  watchBlank() {
    if (this.ws?.readyState !== 1 || this.voicedBlank < BLANK_MS) return;
    const now = performance.now();
    if (now - this.lastRecover < RECOVER_GAP_MS) return;
    this.lastRecover = now;
    this.replayFrom = this.lastTextAt - 600;
    logListen('recover', { blankMs: Math.round(this.voicedBlank), resendSec: +((now - this.replayFrom) / 1000).toFixed(1) });
    this.voicedBlank = 0;
    try { this.ws.close(4000, 'blank'); } catch {}
  }

  // a new connection is open: send it the audio it needs before the live audio carries on
  replay() {
    const from = this.replayFrom;
    this.replayFrom = null;
    if (from == null) return;
    const since = performance.now() - RING_SEC * 1000;
    const list = this.ring.filter((c) => c.t >= since && (from === -1 ? !c.sent : c.t >= from || !c.sent));
    for (const c of list) { this.ws.send(c.pcm.buffer); c.sent = true; }
    if (list.length) logListen('resent', { sec: +(list.length / 10).toFixed(1) });
  }

  push(frame) {
    // audio health for the log: the page held the mic audio back (stall), or the upload is falling behind (queued)
    const now = performance.now();
    if (this.lastFrameAt && now - this.lastFrameAt > 250) logListen('stall', { ms: Math.round(now - this.lastFrameAt) });
    this.lastFrameAt = now;
    if (this.ws?.bufferedAmount > 64000 && now - (this.queuedLogAt || 0) > 2000) { this.queuedLogAt = now; logListen('queued', { bytes: this.ws.bufferedAmount, sec: +(this.ws.bufferedAmount / (RATE * 2)).toFixed(1) }); }
    if (this.ws && this.ws.readyState !== 1 && now - (this.droppedLogAt || 0) > 1000) { this.droppedLogAt = now; logListen('audio-dropped', { state: this.ws.readyState }); }
    let pos = this.carry;
    while (pos + this.ratio <= frame.length) {
      let s = 0; const a = Math.floor(pos), b = Math.floor(pos + this.ratio);
      for (let i = a; i < b; i++) s += frame[i];
      this.out.push(s / Math.max(1, b - a));
      pos += this.ratio;
    }
    this.carry = pos - frame.length;
    if (this.out.length < RATE / 10) return; // send every ~100 ms
    const pcm = new Int16Array(this.out.length);
    for (let i = 0; i < this.out.length; i++) pcm[i] = Math.max(-1, Math.min(1, this.out[i])) * 0x7fff;
    this.out = [];
    let e = 0; for (let i = 0; i < pcm.length; i += 4) e += (pcm[i] / 32768) ** 2;
    const chunk = { t: performance.now(), pcm, sent: false };
    this.ring.push(chunk);
    if (this.ring.length > RING_SEC * 10) this.ring.shift();
    if (this.ws?.readyState === 1 && this.replayFrom == null) {
      this.ws.send(pcm.buffer); chunk.sent = true;
      if (Math.sqrt(e / (pcm.length / 4)) > VOICED_RMS) this.voicedBlank += pcm.length / (RATE / 1000);
    }
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.keepAlive);
    clearInterval(this.commitTimer);
    this.flush();
    try { this.ws?.send(JSON.stringify({ type: 'CloseStream' })); } catch {}
    try { this.ws?.close(); } catch {}
    try { this.node.port.onmessage = null; this.src.disconnect(); this.node.disconnect(); this.ctx.close(); } catch {}
  }
}

/* ---------------- AssemblyAI live streaming (v3) ---------------- */
// AssemblyAI keeps a "turn" open until he pauses, and a pastor hardly does: on a recorded sermon a turn ran 25–35 s.
// Every ~1 s it re-sends the whole turn, revising earlier words (and their count: 61 → 66 → 62 words). Counting words
// to decide what's finished doubled some ("for for") and swallowed others, a "next" among them. So words are
// matched by when they were said: once a word is SETTLE_MS behind the newest one it's taken as finished, and
// anything that started before the last finished word is never handed over again.
const SETTLE_MS = 1400, SETTLE_MIN = 4;
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9']/g, '');
export class AssemblyAIListener {
  constructor({ model, mode, onInterim, onFinal, onStatus, onError }) {
    Object.assign(this, { model, mode, onInterim, onFinal, onStatus, onError });
    this.running = false;
  }

  async start(stream) {
    this.running = true;
    this.ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'pneuma-tap');
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
    this.ratio = this.ctx.sampleRate / RATE;
    this.carry = 0;
    this.out = [];
    this.backlog = []; // audio heard while (re)connecting: sent once the connection is open, so his first words aren't lost
    this.node.port.onmessage = (e) => this.push(e.data);
    await this.connect();
  }

  async connect() {
    const r = await fetch('/api/assembly-token');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.token) throw new Error(d.error || 'could not get an AssemblyAI token');
    const params = new URLSearchParams({ sample_rate: String(RATE), speech_model: this.model, token: d.token });
    if (this.mode) params.set('mode', this.mode);
    if (this.keyterms?.length) params.set('keyterms_prompt', JSON.stringify(this.keyterms));
    const ws = new WebSocket(`wss://streaming.assemblyai.com/v3/ws?${params}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = () => fail(new Error('could not connect to AssemblyAI'));
    });
    // a new connection counts time from zero again
    this.turn = null; this.closed = -1; this.done = []; this.doneEnd = -1; this.sentMs = 0; this.statusAt = 0;
    for (const b of this.backlog.splice(0)) this.send(b);
    this.onStatus?.('connected');
    ws.onmessage = (e) => this.message(JSON.parse(e.data));
    ws.onerror = () => {};
    ws.onclose = (e) => {
      if (!this.running) return;
      this.finishTurn(this.lastWords || []); // what was heard so far still counts
      this.onError?.(`connection closed (${e.code}${e.reason ? ' ' + e.reason : ''}), reconnecting`);
      setTimeout(() => this.running && this.connect().catch((err) => this.onError?.(err.message)), 300);
    };
  }

  /** words to expect: the Greek/Hebrew words of the verse on screen ("aphesis", not "a phrase… a degree") */
  setKeyterms(list) {
    const terms = [...new Set(list)].slice(0, 100);
    if (JSON.stringify(terms) === JSON.stringify(this.keyterms || [])) return;
    this.keyterms = terms;
    if (this.ws?.readyState === 1) {
      try { this.ws.send(JSON.stringify({ type: 'UpdateConfiguration', keyterms_prompt: terms })); } catch {}
    }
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
    if (newest && performance.now() - this.statusAt > 1000) {
      this.statusAt = performance.now();
      const behind = Math.max(0, this.sentMs - newest) / 1000;
      this.onStatus?.(`${behind.toFixed(1)}s behind`);
    }
    if (m.end_of_turn) { this.finishTurn(words); this.closed = m.turn_order; this.turn = null; return; }
    let k = this.cut(words);
    const settled = [];
    while (k < words.length && words[k].end <= newest - SETTLE_MS) settled.push(words[k++]);
    if (settled.length >= SETTLE_MIN) this.handOver(settled, true);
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
    this.onFinal?.(list.map((w) => w.text).join(' '), { soft });
  }

  finishTurn(words) {
    if (words.length) this.handOver(words.slice(this.cut(words)), false);
    this.lastWords = []; this.done = []; this.doneEnd = -1;
  }

  send(pcm) {
    this.ws.send(pcm);
    this.sentMs += (pcm.byteLength / 2 / RATE) * 1000;
  }

  push(frame) {
    let pos = this.carry;
    while (pos + this.ratio <= frame.length) {
      let s = 0; const a = Math.floor(pos), b = Math.floor(pos + this.ratio);
      for (let i = a; i < b; i++) s += frame[i];
      this.out.push(s / Math.max(1, b - a));
      pos += this.ratio;
    }
    this.carry = pos - frame.length;
    if (this.out.length < RATE / 20) return; // send every ~50 ms (AssemblyAI recommends 50–100 ms)
    const pcm = new Int16Array(this.out.length);
    for (let i = 0; i < this.out.length; i++) pcm[i] = Math.max(-1, Math.min(1, this.out[i])) * 0x7fff;
    this.out = [];
    if (this.ws?.readyState === 1) this.send(pcm.buffer);
    else { this.backlog.push(pcm.buffer); if (this.backlog.length > 100) this.backlog.shift(); } // keep the last ~5 s
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.finishTurn(this.lastWords || []);
    try { this.ws?.send(JSON.stringify({ type: 'Terminate' })); } catch {}
    try { this.ws?.close(); } catch {}
    try { this.node.port.onmessage = null; this.src.disconnect(); this.node.disconnect(); this.ctx.close(); } catch {}
  }
}

/* ---------------- ElevenLabs Scribe live streaming ---------------- */
// Audio goes up as base64 JSON every ~100 ms. ElevenLabs sends the words of the open segment as partial_transcript
// (the whole segment each time) and a committed_transcript once the segment is closed. It closes a segment when he
// pauses (VAD); a pastor hardly pauses, so after COMMIT_TRY_S we close it ourselves at the next quiet moment, and
// always by COMMIT_MAX_S, so finished text never waits long.
const COMMIT_TRY_S = 4, COMMIT_MAX_S = 7;
export class ElevenLabsListener {
  constructor({ model, onInterim, onFinal, onStatus, onError }) {
    Object.assign(this, { model, onInterim, onFinal, onStatus, onError });
    this.running = false;
  }

  async start(stream) {
    this.running = true;
    this.ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'pneuma-tap');
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
    this.ratio = this.ctx.sampleRate / RATE;
    this.carry = 0;
    this.out = [];
    this.backlog = [];
    this.node.port.onmessage = (e) => this.push(e.data);
    await this.connect();
  }

  async connect() {
    const r = await fetch('/api/elevenlabs-token');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.token) throw new Error(d.error || 'could not get an ElevenLabs token');
    const params = new URLSearchParams({
      model_id: this.model, token: d.token, audio_format: 'pcm_16000', language_code: 'en',
      commit_strategy: 'vad', vad_silence_threshold_secs: '0.5',
    });
    for (const t of this.keyterms || KEYTERMS) params.append('keyterms', t);
    const ws = new WebSocket(`wss://api.elevenlabs.io/v1/speech-to-text/realtime?${params}`);
    this.ws = ws;
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = () => fail(new Error('could not connect to ElevenLabs'));
    });
    this.openSec = 0; this.partial = '';
    for (const b of this.backlog.splice(0)) this.send(b, false);
    this.onStatus?.('connected');
    ws.onmessage = (e) => this.message(JSON.parse(e.data));
    ws.onerror = () => {};
    ws.onclose = (e) => {
      if (!this.running) return;
      if (this.partial) this.onFinal?.(this.partial, { soft: false }); // what was heard so far still counts
      this.partial = '';
      this.onError?.(`connection closed (${e.code}${e.reason ? ' ' + e.reason : ''}), reconnecting`);
      setTimeout(() => this.running && this.connect().catch((err) => this.onError?.(err.message)), 300);
    };
  }

  /** words to expect (the verse on screen); ElevenLabs takes them when connecting, so they apply from the next connection */
  setKeyterms(list) {
    this.keyterms = [...new Set([...KEYTERMS, ...list])].slice(0, 100);
  }

  message(m) {
    const t = m.message_type;
    if (t === 'partial_transcript') { this.partial = (m.text || '').trim(); this.onInterim?.(this.partial); return; }
    if (t === 'committed_transcript') {
      const text = (m.text || '').trim();
      this.partial = ''; this.openSec = 0;
      this.onInterim?.('');
      if (text) this.onFinal?.(text, { soft: false });
      return;
    }
    if (t === 'session_started' || t === 'committed_transcript_with_timestamps') return;
    if (t && /error|exceeded|limited|throttled|overflow|exhausted|unaccepted/.test(t)) this.onError?.(`${t}: ${m.error || m.message || ''}`.trim());
  }

  send(pcm, commit) {
    let bin = '';
    const bytes = new Uint8Array(pcm);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    this.ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: btoa(bin), commit, sample_rate: RATE }));
    this.openSec += pcm.byteLength / 2 / RATE;
    if (commit) this.openSec = 0;
  }

  push(frame) {
    let pos = this.carry;
    while (pos + this.ratio <= frame.length) {
      let s = 0; const a = Math.floor(pos), b = Math.floor(pos + this.ratio);
      for (let i = a; i < b; i++) s += frame[i];
      this.out.push(s / Math.max(1, b - a));
      pos += this.ratio;
    }
    this.carry = pos - frame.length;
    if (this.out.length < RATE / 10) return; // ~100 ms per message
    let e = 0;
    const pcm = new Int16Array(this.out.length);
    for (let i = 0; i < this.out.length; i++) { pcm[i] = Math.max(-1, Math.min(1, this.out[i])) * 0x7fff; e += this.out[i] * this.out[i]; }
    const quiet = Math.sqrt(e / this.out.length) < 0.01;
    this.out = [];
    if (this.ws?.readyState === 1) {
      const commit = !!this.partial && (this.openSec >= COMMIT_MAX_S || (this.openSec >= COMMIT_TRY_S && quiet));
      this.send(pcm.buffer, commit);
    } else { this.backlog.push(pcm.buffer); if (this.backlog.length > 50) this.backlog.shift(); } // keep the last ~5 s
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.partial) this.onFinal?.(this.partial, { soft: false });
    try { this.ws?.close(); } catch {}
    try { this.node.port.onmessage = null; this.src.disconnect(); this.node.disconnect(); this.ctx.close(); } catch {}
  }
}
