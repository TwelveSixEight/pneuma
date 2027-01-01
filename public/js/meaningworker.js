// Meaning search, off the main thread: a small sentence model (vendor/models) turns what the pastor just said into a
// meaning vector, which is compared with every verse's (data/embed/verses.bin, tools/build_embeddings.mjs). It finds
// a verse he says in his own words even when they share no word with it: "up until this point you have not asked me
// anything" → John 16:24, "Hitherto have ye asked nothing in my name". Runs on the laptop: no network, no cost.
// Then a second, tiny model (TinyBERT, 4.5 MB) judges the shortlist: how well does each verse answer to his words?
import { pipeline, AutoTokenizer, AutoModelForSequenceClassification, env } from '../vendor/transformers/transformers.min.js';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('../vendor/models/', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/transformers/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1; // no cross-origin isolation, so no threads; it's in a worker anyway
// The host serves files up to 25 MB, so a bigger model file is stored in parts (model_quantized.onnx.0, .1, …: see
// tools/build_embeddings.mjs) and joined here. The browser's own cache keeps the parts between sermons.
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

let meta, scales, vecs, embed;

async function init() {
  const base = new URL('../data/embed/', import.meta.url).href;
  meta = await (await fetch(`${base}verses.json`)).json();
  const [buf, pipe] = await Promise.all([
    fetch(`${base}verses.bin`).then((r) => { if (!r.ok) throw new Error(`verses.bin ${r.status}`); return r.arrayBuffer(); }),
    pipeline('feature-extraction', meta.local, { dtype: 'q8' }),
  ]);
  scales = new Float32Array(buf, 0, meta.count);
  vecs = new Int8Array(buf, meta.count * 4, meta.count * meta.dims);
  embed = pipe;
  await embed('warm up', { pooling: meta.pooling, normalize: true }); // the first run compiles; don't make a sermon wait
}

/** For each text, for each scope ({ limit, lo, hi }: verse ids lo..hi, else the whole Bible), the verses nearest in
 *  meaning, as [[verseId, similarity 0-1], …]. One text at a time: batched, the short ones are padded to the longest,
 *  which made it slower on a laptop. */
async function search(texts, scopes) {
  const all = [];
  for (const t of texts) {
    const q = await vector(t);
    all.push(scopes.map(({ limit = 8, lo = 0, hi = meta.count - 1 }) => nearest(q, limit, lo, hi)));
  }
  return all;
}
const said = new Map(); // text → its vector, for the last few: the same words are searched, then compared with the shortlist
async function vector(t) {
  if (!said.has(t)) said.set(t, (await embed((meta.query || '') + t, { pooling: meta.pooling, normalize: true })).data);
  if (said.size > 12) said.delete(said.keys().next().value);
  return said.get(t);
}
/** How near in meaning each of these verses is to each text, sims[text][verse] (0-1). */
async function near(texts, ids) {
  const all = [], D = meta.dims;
  for (const t of texts) {
    const q = await vector(t);
    all.push(ids.map((id) => { let s = 0; for (let k = 0; k < D; k++) s += q[k] * vecs[id * D + k]; return +(s * scales[id]).toFixed(4); }));
  }
  return all;
}
function nearest(q, limit, lo, hi) {
  const D = meta.dims, top = [];
  let floor = -1;
  for (let id = lo; id <= hi; id++) {
    let s = 0;
    const o = id * D;
    for (let k = 0; k < D; k++) s += q[k] * vecs[o + k];
    s *= scales[id];
    if (s <= floor) continue;
    let i = top.length;
    while (i > 0 && top[i - 1][1] < s) i--;
    top.splice(i, 0, [id, s]);
    if (top.length > limit) top.pop();
    if (top.length === limit) floor = top[limit - 1][1];
  }
  return top.map(([id, s]) => [id, +s.toFixed(4)]);
}

// The judge: reads his words and a verse together and gives one number, high when he is quoting or retelling that
// verse, low when he is only talking near it. One pair at a time (~5 ms): batching pads the short ones to the longest.
const JUDGE = 'ms-marco-TinyBERT-L2-v2';
let tok, judge;
async function initJudge() {
  [tok, judge] = await Promise.all([AutoTokenizer.from_pretrained(JUDGE), AutoModelForSequenceClassification.from_pretrained(JUDGE, { dtype: 'q8' })]);
  await weigh(['warm up'], ['warm up']);
}
/** scores[text][verse] */
async function weigh(texts, verses) {
  const all = [];
  for (const t of texts) {
    const row = [];
    for (const v of verses) row.push(+(await judge(tok(t, { text_pair: v, truncation: true, max_length: 160 }))).logits.data[0].toFixed(3));
    all.push(row);
  }
  return all;
}

const ready = init();
const judgeReady = ready.then(initJudge); // after the search: it is the one the first words need
ready.then(() => postMessage({ ready: true }), (err) => postMessage({ failed: String(err?.message || err) }));
judgeReady.then(() => postMessage({ judge: true }), (err) => postMessage({ noJudge: String(err?.message || err) }));
onmessage = async ({ data: { id, texts, scopes, verses, ids } }) => {
  try {
    if (ids) { await ready; postMessage({ id, scores: await near(texts, ids) }); return; }
    if (verses) { await judgeReady; postMessage({ id, scores: await weigh(texts, verses) }); return; }
    await ready; postMessage({ id, hits: await search(texts, scopes) }); }
  catch (err) { postMessage({ id, error: String(err?.message || err) }); }
};
