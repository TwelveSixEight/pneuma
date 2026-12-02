#!/usr/bin/env node
// Builds data/meanings.json: for every KJV verse, what it means in plain words and how preachers put it in their own
// words ("delights in reproach" for "I take pleasure in … reproaches"); plus a one-line summary of each section of a
// chapter. This is what lets Pneuma find a verse by meaning when the pastor paraphrases instead of quoting.
//
// Usage: node tools/build_meanings.mjs [cacheDir]      (needs OPENROUTER_API_KEY in .env; resumable: rerun to continue)
// Output: { model, v: ["meaning | paraphrases", …one per verse, Genesis 1:1 = 0], s: [[firstId, lastId, "summary"], …] }
import fs from 'fs';
import path from 'path';

const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const MODEL = process.env.MODEL || 'anthropic/claude-haiku-5.5';
const CACHE = process.argv[2] || path.join(ROOT, 'tools', '.cache-meanings');
const PARALLEL = +(process.env.PARALLEL || 12);
const ONLY = process.env.ONLY; // "46.12" = just 2 Corinthians 12 (for a test)
const key = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^OPENROUTER_API_KEY=(.*)$/m)?.[1]?.trim();
if (!key) throw new Error('No OPENROUTER_API_KEY in .env');
const kjv = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'kjv.json'), 'utf8'));
const BOOKS = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'js', 'bible.js'), 'utf8')
  .match(/export const BOOKS = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));
fs.mkdirSync(CACHE, { recursive: true });

const SYS = `You prepare a Bible index for a church projection system. During live sermons it must recognise which
verse the preacher means even when he paraphrases from memory instead of quoting the KJV.
For EACH verse you are given, write one line:
N | meaning | sayings
- meaning: what the verse says, in plain modern English, max 20 words. Name the speaker or subject (Paul, David, Jesus…).
- sayings: 3 to 5 short ways a preacher might refer to or paraphrase this verse from memory, separated by ";"
  (modern wording, synonyms, how it is commonly quoted, e.g. "Paul delights in insults and weakness"; "when I am weak
  then I am strong"). For genealogies, lists and plain narrative, 1 or 2 sayings are enough.
After the verses, group them into sections (a story, an argument, a psalm stanza) and write one line per section:
SECTION first-last | what this passage is about and the point it makes, max 25 words
Output only these lines.`;

const jobs = [];
kjv.forEach((b, bi) => b.c.forEach((ch, ci) => {
  if (ONLY && ONLY !== `${bi}.${ci + 1}`) return;
  for (let s = 0; s < ch.length; s += 40) jobs.push({ bi, c: ci + 1, from: s + 1, to: Math.min(s + 40, ch.length) });
}));
const file = (j) => path.join(CACHE, `${j.bi}.${j.c}.${j.from}.txt`);

async function run(j) {
  if (fs.existsSync(file(j))) return 'cached';
  const verses = kjv[j.bi].c[j.c - 1];
  const lines = [];
  for (let v = j.from; v <= j.to; v++) lines.push(`${v} ${verses[v - 1]}`);
  const user = `${BOOKS[j.bi]} ${j.c}, verses ${j.from}-${j.to} (KJV):\n${lines.join('\n')}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Pneuma index' },
        body: JSON.stringify({ model: MODEL, temperature: 0, max_tokens: 8000, messages: [{ role: 'system', content: SYS }, { role: 'user', content: user }] }),
      });
      const d = await r.json();
      const text = d.choices?.[0]?.message?.content || '';
      const got = new Set(text.split('\n').map((l) => +l.split('|')[0]).filter(Boolean));
      const missing = [];
      for (let v = j.from; v <= j.to; v++) if (!got.has(v)) missing.push(v);
      if (!text || missing.length > 1) throw new Error(d.error?.message || `missing verses ${missing.slice(0, 5)}`);
      fs.writeFileSync(file(j), text);
      return d.usage?.cost || 0;
    } catch (e) {
      if (attempt === 4) { console.error(`${BOOKS[j.bi]} ${j.c}:${j.from}: ${e.message}`); return 'failed'; }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

let next = 0, done = 0, cost = 0, failed = 0;
const t0 = Date.now();
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const r = await run(j);
    done++;
    if (typeof r === 'number') cost += r; else if (r === 'failed') failed++;
    if (done % 50 === 0 || done === jobs.length) console.log(`${done}/${jobs.length} · $${cost.toFixed(2)} · ${Math.round((Date.now() - t0) / 1000)}s${failed ? ` · ${failed} failed` : ''}`);
  }
}));
if (ONLY) { for (const j of jobs) console.log(fs.readFileSync(file(j), 'utf8')); process.exit(0); }
if (failed) { console.log('Some parts failed: run again to finish them.'); process.exit(1); }

// assemble: one entry per verse, in Bible order
const v = [], s = [];
const clean = (t) => t.replace(/\s+/g, ' ').trim();
kjv.forEach((b, bi) => b.c.forEach((ch, ci) => {
  const first = v.length, got = new Map();
  for (const j of jobs.filter((x) => x.bi === bi && x.c === ci + 1)) {
    for (const line of fs.readFileSync(file(j), 'utf8').split('\n')) {
      const m = line.match(/^\s*(\d+)\s*\|\s*(.*?)\s*\|\s*(.*)$/);
      if (m) { got.set(+m[1], `${clean(m[2])} | ${clean(m[3])}`); continue; }
      const sm = line.match(/^\s*SECTION\s+(\d+)\s*[-–]\s*(\d+)\s*\|\s*(.*)$/i);
      if (sm && +sm[1] <= ch.length) s.push([first + +sm[1] - 1, first + Math.min(+sm[2], ch.length) - 1, clean(sm[3])]);
    }
  }
  for (let n = 1; n <= ch.length; n++) v.push(got.get(n) || '');
}));
const out = path.join(ROOT, 'public', 'data', 'meanings.json');
fs.writeFileSync(out, JSON.stringify({ model: MODEL, v, s }));
console.log(`${v.filter(Boolean).length}/${v.length} verses, ${s.length} sections → ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
