// Builds data/embed/verses.bin: one meaning vector per KJV verse, so the console can find the verse a preacher
// paraphrases by what it MEANS, not by shared words ("up until this point you have not asked me anything" is John
// 16:24's "Hitherto have ye asked nothing in my name" though they share no word that counts).
// Each verse is embedded from its KJV words + its plain meaning + the ways preachers say it (data/meanings.json).
// The console embeds what the pastor just said with the same small model, on the laptop, and compares.
//
// Needs (once): npm i --no-save @huggingface/transformers@3 (the console's copy is public/vendor/transformers, 3.8.1)
// Chosen from replaying the 6 Dec 2026 sermon: bge-small found more of the verses that went up than all-MiniLM-L6-v2
// and snowflake-arctic-embed-xs, and the paraphrased ones (John 16:24, Revelation 5:10) only it found. ~35 min on 4 cores.
// Run:          node tools/build_embeddings.mjs [model] [outDir]
// Output:       <outDir>/verses.bin = [Float32 scale × N][Int8 vector × N × dims], verse id order (Genesis 1:1 = 0)
//               <outDir>/verses.json = { model, local, dims, count, query, pooling, parts }
//               The model's files go in public/vendor/models/<local>/ (config, tokenizer, onnx/model_quantized.onnx,
//               in 20 MB parts .0 .1 … when bigger: the host serves files up to 25 MB).
import fs from 'node:fs';
import path from 'node:path';
import { pipeline, env } from '@huggingface/transformers';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const MODEL = process.argv[2] || 'Xenova/bge-small-en-v1.5';
const OUT = process.argv[3] || path.join(ROOT, 'public', 'data', 'embed');
// what the console puts before the pastor's words when it embeds them: bge's own prefix for a search (verses as they are)
const QUERY = process.env.QUERY_PREFIX ?? (/bge|arctic/.test(MODEL) ? 'Represent this sentence for searching relevant passages: ' : '');
env.allowLocalModels = false;

const kjv = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'kjv.json'), 'utf8'));
const meanings = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'meanings.json'), 'utf8')).v;
const docs = [];
kjv.forEach((b) => b.c.forEach((ch) => ch.forEach((t) => {
  docs.push(`${t} | ${meanings[docs.length] || ''}`.replace(/\s+/g, ' ').trim());
})));
if (docs.length !== meanings.length) throw new Error(`verses ${docs.length} ≠ meanings ${meanings.length}`);

const embed = await pipeline('feature-extraction', MODEL, { dtype: 'q8' });
const BATCH = 32, t0 = Date.now();
let dims = 0, scales, vecs;
for (let i = 0; i < docs.length; i += BATCH) {
  const out = await embed(docs.slice(i, i + BATCH), { pooling: /MiniLM|mpnet/.test(MODEL) ? 'mean' : 'cls', normalize: true });
  if (!dims) { dims = out.dims[1]; scales = new Float32Array(docs.length); vecs = new Int8Array(docs.length * dims); }
  const d = out.data;
  for (let r = 0; r < out.dims[0]; r++) {
    let max = 1e-9;
    for (let k = 0; k < dims; k++) max = Math.max(max, Math.abs(d[r * dims + k]));
    const id = i + r;
    scales[id] = max / 127;
    for (let k = 0; k < dims; k++) vecs[id * dims + k] = Math.round((d[r * dims + k] / max) * 127);
  }
  if (i % (BATCH * 50) === 0) process.stdout.write(`\r${i}/${docs.length} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'verses.bin'), Buffer.concat([Buffer.from(scales.buffer), Buffer.from(vecs.buffer)]));
fs.writeFileSync(path.join(OUT, 'verses.json'), JSON.stringify({ model: MODEL, local: MODEL.split('/').pop(), dims, count: docs.length, query: QUERY,
  pooling: /MiniLM|mpnet/.test(MODEL) ? 'mean' : 'cls' }));
// the model's files, for the console (public/vendor/models/<name>/); a file over the host's 25 MB limit goes in parts
const local = MODEL.split('/').pop(), from = path.join(env.cacheDir, MODEL), to = path.join(ROOT, 'public', 'vendor', 'models', local);
fs.mkdirSync(path.join(to, 'onnx'), { recursive: true });
for (const f of ['config.json', 'tokenizer.json', 'tokenizer_config.json']) fs.copyFileSync(path.join(from, f), path.join(to, f));
const onnx = fs.readFileSync(path.join(from, 'onnx', 'model_quantized.onnx')), PART = 20 * 1024 * 1024;
let parts = 0;
for (const f of fs.readdirSync(path.join(to, 'onnx'))) fs.rmSync(path.join(to, 'onnx', f));
if (onnx.length <= PART) fs.writeFileSync(path.join(to, 'onnx', 'model_quantized.onnx'), onnx);
else for (let o = 0; o < onnx.length; o += PART) fs.writeFileSync(path.join(to, 'onnx', `model_quantized.onnx.${parts++}`), onnx.subarray(o, o + PART));
const metaPath = path.join(OUT, 'verses.json');
fs.writeFileSync(metaPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(metaPath, 'utf8')), parts }));
console.log(`\n${docs.length} verses × ${dims} in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${OUT}`);
