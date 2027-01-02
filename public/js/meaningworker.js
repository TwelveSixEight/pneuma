// Meaning search, off the main thread: a small sentence model (vendor/models) turns what the pastor just said into a
// meaning vector, which is compared with every idea in the Bible (data/embed/ideas.bin, tools/meaning/build_ideas.py). A verse
// has several: the verse as a whole, its KJV words, its plain meaning, and each way preachers say it, apart. One vector
// for all of them was a blur: "I will build my church" was near nothing, and is Matthew 16:18 at 0.84 now. A verse is as
// near as its nearest idea, less how near that idea is to ordinary talk ("you have received your good things", Luke
// 16:25, was near everything he said). No word is ever matched. Runs on the laptop: no network, no cost.
import { pipeline, env } from '../vendor/transformers/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('../vendor/models/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/transformers/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1; // no cross-origin isolation, so no threads; it's in a worker anyway
// The host serves files up to 25 MB, so a bigger model file is stored in parts (model_quantized.onnx.0, .1, …: see
// tools/meaning/build_ideas.py) and joined here. The browser's own cache keeps the parts between sermons.
env.useBrowserCache = false;
env.useCustomCache = true;
env.customCache = {
  async match(key) {
    const url = String(key?.url || key);
    if (!meta?.parts || !url.includes(`/${meta.local}/`) || !/\.onnx$/.test(url)) return undefined;
    const parts = await Promise.all(Array.from({ length: meta.parts }, (_, i) => fetch(`${url}.${i}`).then((r) => {
      if (!r.ok) throw new Error(`${url}.${i}: ${r.status}`);
      return r.arrayBuffer();
    })));
    return new Response(new Blob(parts), { headers: { 'content-type': 'application/octet-stream' } });
  },
  async put() {},
};

let meta, embed, basis, scan, mem, at; // at: where each array is in the scanner's memory

async function init() {
  const base = new URL('../data/embed/', import.meta.url).href, file = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u} ${r.status}`); return r; };
  meta = await (await file(`${base}ideas.json`)).json();
  const [buf, wasm, pipe] = await Promise.all([
    file(`${base}ideas.bin?${meta.stamp}`).then((r) => r.arrayBuffer()),
    file(new URL('../vendor/meaning/scan.wasm', import.meta.url).href).then((r) => r.arrayBuffer()),
    pipeline('feature-extraction', meta.local, { dtype: 'q8' }),
  ]);
  // ideas.bin: basis (model dims × D f32), then per idea its scale (f32), how near it is to any talk (f32), its verse (u16)
  // and D numbers of 4 bits
  const { full, dims: D, ideas: N, count } = meta;
  let o = full * D * 4;
  basis = new Float32Array(buf, 0, full * D);
  const scales = new Float32Array(buf, o, N), talk = new Float32Array(buf, o += N * 4, N), own = new Uint16Array(buf, o += N * 4, N), packed = new Uint8Array(buf, o + N * 2, N * D / 2);
  const STACK = 1 << 20, align = (x) => (x + 15) & ~15;
  at = { q: STACK }; at.vecs = align(at.q + D); at.scales = align(at.vecs + N * D); at.talk = align(at.scales + N * 4); at.own = align(at.talk + N * 4); at.best = align(at.own + N * 2);
  mem = new WebAssembly.Memory({ initial: Math.ceil((at.best + count * 4) / 65536) + 1 });
  scan = (await WebAssembly.instantiate(wasm, { env: { memory: mem } })).instance.exports.scan;
  const vecs = new Int8Array(mem.buffer, at.vecs, N * D);
  for (let i = 0; i < packed.length; i++) { vecs[i * 2] = (packed[i] & 15) - 8; vecs[i * 2 + 1] = (packed[i] >> 4) - 8; }
  new Float32Array(mem.buffer, at.scales, N).set(scales);
  new Float32Array(mem.buffer, at.talk, N).set(talk);
  new Uint16Array(mem.buffer, at.own, N).set(own);
  embed = pipe;
  await sims('warm up'); // the first run compiles; don't make a sermon wait
}

const said = new Map(); // text → how near each verse is, for the last few: the same words are asked about twice
/** how near every verse is to these words (0-1), by verse id */
async function sims(t) {
  if (said.has(t)) return said.get(t);
  const { full, dims: D, ideas: N, count } = meta;
  const x = (await embed((meta.query || '') + t, { pooling: meta.pooling, normalize: true })).data, q = new Float32Array(D);
  for (let i = 0; i < full; i++) for (let k = 0; k < D; k++) q[k] += x[i] * basis[i * D + k];
  const norm = Math.hypot(...q), max = Math.max(...q.map(Math.abs)) || 1;
  new Int8Array(mem.buffer, at.q, D).set(q.map((v) => Math.round((v / max) * 127)));
  const best = new Float32Array(mem.buffer, at.best, count).fill(-1e9);
  scan(at.q, at.vecs, at.scales, at.talk, max / 127 / norm, at.own, N, D, at.best);
  const out = best.slice();
  said.set(t, out);
  if (said.size > 12) said.delete(said.keys().next().value);
  return out;
}

/** For each text, for each scope ({ limit, lo, hi }: verse ids lo..hi, else the whole Bible), the verses nearest in
 *  meaning, as [[verseId, similarity 0-1], …] */
async function search(texts, scopes) {
  const all = [];
  for (const t of texts) { const s = await sims(t); all.push(scopes.map(({ limit = 8, lo = 0, hi = meta.count - 1 }) => nearest(s, limit, lo, hi))); }
  return all;
}
/** How near in meaning each of these verses is to each text, sims[text][verse] (0-1). */
async function near(texts, ids) {
  const all = [];
  for (const t of texts) { const s = await sims(t); all.push(ids.map((id) => +s[id].toFixed(4))); }
  return all;
}
function nearest(sim, limit, lo, hi) {
  const top = [];
  let floor = -1;
  for (let id = lo; id <= hi; id++) {
    const s = sim[id];
    if (s <= floor) continue;
    let i = top.length;
    while (i > 0 && top[i - 1][1] < s) i--;
    top.splice(i, 0, [id, s]);
    if (top.length > limit) top.pop();
    if (top.length === limit) floor = top[limit - 1][1];
  }
  return top.map(([id, s]) => [id, +s.toFixed(4)]);
}

const ready = init();
ready.then(() => postMessage({ ready: true }), (err) => postMessage({ failed: String(err?.message || err) }));
onmessage = async ({ data: { id, texts, scopes, ids } }) => {
  try { await ready; postMessage(ids ? { id, scores: await near(texts, ids) } : { id, hits: await search(texts, scopes) }); }
  catch (err) { postMessage({ id, error: String(err?.message || err) }); }
};
