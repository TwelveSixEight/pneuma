// The verse he is reading corrects the listener. While a verse is on screen its words are known, so where he is reading
// it ("give all the prophets … that through his name") and one word in between was heard as something that sounds like
// the verse's own ("weakness" for "witness"), the verse's word goes into the transcript. Only a sound-alike, and only
// between words that already match: his own words, another translation or a paraphrase stay as he said them. On this
// computer, no AI, well under a millisecond a word.
import { alike, sounds } from './originals.js';

const bare = (w) => String(w ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// the same word in another form ("goat" for "goats", "believe" for "believeth") is his way of saying it, not a mishearing
const ENDING = /^(?:|s|es|e|d|ed|ing|ings|eth|th|est|st|ness|ly)$/;
const sameWord = (a, b) => {
  if (a === b) return true;
  let k = 0;
  while (k < a.length && a[k] === b[k]) k++;
  return k > 2 && ENDING.test(a.slice(k)) && ENDING.test(b.slice(k));
};
// small words are easily swapped by the speaker himself ("in" for "on", "that" for "which"): never corrected on their own
const SMALL = new Set(('a an the and or but nor for so if as at by in on of to unto into from with not no is are was were be been am art do did does ' +
  'have has had hath shall will would should could may might can i me my we us our you your ye thee thou thy he him his she her it its they them their ' +
  'this that these those which who whom whose what when then there here how all also even now up out').split(' '));

// who he is speaking of is his to choose ("the Spirit himself" for "itself", "you" for "ye"): never corrected
const WHO = /^(?:i|me|my|mine|we|us|our|ours|ye|you|your|yours|thee|thou|thy|thine|he|him|his|she|her|hers|it|its|they|them|their|theirs|\w+sel(?:f|ves))$/;

const LEFT = 2, AROUND = 4;     // matching words needed just before, and on both sides together
const ALIKE = 0.62, ALIKE_FAR = 0.72; // how alike it must sound; and with only words before it to go by
const ALIKE_SURE = 0.5, AROUND_SURE = 8;    // deep into the verse, word after word: less is enough
const ALIKE_SMALL = 0.8, AROUND_SMALL = 6; // "until" for "unto": a small word needs to be surer
const SPAN = 3;                 // words heard for one, or one for several ("answer ones" for "as I was")

/** a passage's verses, in reading order, as one run of words ready for readAlong() (end: the last word of a verse) */
export const passage = (verses) => verses.filter(Boolean).flatMap((t) => {
  const w = t.replace(/[¶[\]]/g, '').split(/[\s—–]+/).filter((x) => bare(x)).map((text) => ({ text: text.replace(/^[^\w]+|[^\w]+$/g, ''), k: bare(text) }));
  if (w.length) w[w.length - 1].end = true;
  return w;
});

/**
 * What the engine should expect while these verses are read: their words, and each two that follow one another. Small
 * words only count next to a bigger one: "we have" and "is the" fit anywhere, and put the verse where it isn't said.
 */
export function expected(passages) {
  const out = new Set();
  for (const p of passages || []) p.forEach((w, i) => {
    const next = w.end ? null : p[i + 1];
    if (!SMALL.has(w.k)) out.add(w.text);
    if (next && !(SMALL.has(w.k) && SMALL.has(next.k))) out.add(`${w.text} ${next.text}`);
  });
  return [...out];
}

export const isSmall = (w) => SMALL.has(w);
/** how much of a verse these words read: 2 for each of its words in order, 1 for a small one, a little less for what's between (he repeats himself) */
export const fit = (said, verse) => lineUp(said, verse, 0.25).top;

/** lines the heard words up with the passage: for each heard word, the passage word it is (or -1) */
function lineUp(said, verse, extra = 0.7) { // extra: what a word of his own in between costs
  const n = said.length, m = verse.length, W = m + 1;
  const s = new Float32Array((n + 1) * W), from = new Uint8Array((n + 1) * W);
  let top = 0, at = 0;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const same = sameWord(said[i - 1], verse[j - 1].k), c = i * W + j;
    let v = 0, f = 0;
    const d = s[c - W - 1] + (same ? (SMALL.has(verse[j - 1].k) ? 1 : 2) : -0.8), u = s[c - W] - extra, l = s[c - 1] - 0.7;
    if (d > v) { v = d; f = same ? 1 : 2; }
    if (u > v) { v = u; f = 3; }
    if (l > v) { v = l; f = 4; }
    s[c] = v; from[c] = f;
    if (v >= top && f === 1) { top = v; at = c; }
  }
  const to = new Int32Array(n).fill(-1);
  for (let c = at; from[c];) {
    const f = from[c];
    if (f === 1) to[Math.floor(c / W) - 1] = (c % W) - 1;
    c -= f === 3 ? W : f === 4 ? 1 : W + 1;
  }
  to.top = top;
  return to;
}

// either may have lost its ending ("here" for "heard")
const near = (a, b) => Math.max(alike(a, b), alike(b, a));
/** how alike the heard words and the verse's are, 0-1: as one run of sound, or word for word (his small words may differ) */
function likeness(h, v) {
  const whole = near(h.join(''), v.map((x) => x.k).join(''));
  if (h.length < 2 || h.length !== v.length) return whole;
  let least = 1;
  for (let i = 0; i < h.length; i++) {
    if (SMALL.has(v[i].k) ? SMALL.has(h[i]) : sameWord(h[i], v[i].k)) continue;
    least = Math.min(least, near(h[i], v[i].k));
  }
  return Math.max(whole, least < 1 ? least : 0);
}

/**
 * @param words    [{ text, … }] as heard, in order (fixed: only read, not changed)
 * @param passages from passage(): the verses he may be reading
 * @returns the words, misheard ones replaced by { …, text: 'witness', heard: 'weakness', verse: true }
 */
export function readAlong(words, passages) {
  if (words.length < AROUND || !passages?.length) return words;
  const said = words.map((w) => bare(w.text)), fixes = [];
  for (const verse of passages) {
    const to = lineUp(said, verse);
    for (let i = 1; i < words.length; i++) {
      if (to[i] >= 0 || to[i - 1] < 0) continue; // a stretch that doesn't match, just after one that does
      let e = i;
      while (e < words.length && to[e] < 0) e++;
      const right = e < words.length, a = to[i - 1] + 1, b = right ? to[e] : a + 1;
      // (only a verse's last word may go without a matching word after it: he may stop there, or say something of his own)
      if (!right && !verse[a]?.end) continue;
      if (!right) e = i + 1;
      if (e - i > SPAN || b - a < 1 || b - a > SPAN) continue;
      if (words.slice(i, e).some((w) => w.fixed || w.heard || /\d/.test(w.text))) continue;
      let left = 0, after = 0;
      for (let k = i - 1; k >= 0 && to[k] >= 0 && to[k] === a - (i - k); k--) left++;
      for (let k = e; k < words.length && to[k] === b + (k - e); k++) after++;
      if (left < LEFT || left + after < AROUND) continue;
      const h = said.slice(i, e);
      let v = verse.slice(a, b), like = likeness(h, v);
      // a small word he left out at either end isn't put in his mouth
      while (v.length > h.length && (SMALL.has(v[0].k) || SMALL.has(v[v.length - 1].k))) {
        v = SMALL.has(v[v.length - 1].k) ? v.slice(0, -1) : v.slice(1);
        like = likeness(h, v);
      }
      if (sounds(h.join('')).length < 2 || h.join('') === v.map((x) => x.k).join('')) continue;
      if (v.some((x, k) => WHO.test(x.k) && !(h.length === v.length && h[k] === x.k)) || h.some((x) => /sel(?:f|ves)$/.test(x))) continue;
      const small = v.every((x) => SMALL.has(x.k));
      if (small && left + after < AROUND_SMALL) continue;
      if (like >= (small ? ALIKE_SMALL : left + after >= AROUND_SURE ? ALIKE_SURE : right ? ALIKE : ALIKE_FAR)) {
        // word for word: his own small words stay ("has suffered" → "has offered"), unless misheard with the rest ("are here" → "have heard")
        if (h.length === v.length && h.length > 1) v = v.map((x, k) => (SMALL.has(x.k) && SMALL.has(h[k]) && !small && near(h[k], x.k) >= 0.5 ? { text: words[i + k].text, k: h[k] } : x));
        fixes.push({ i, e, v, like });
      }
    }
  }
  if (!fixes.length) return words;
  const out = words.slice(), done = [];
  for (const f of fixes.sort((x, y) => y.like - x.like)) if (!done.some((d) => f.i < d.e && d.i < f.e)) done.push(f);
  for (const { i, e, v } of done.sort((x, y) => y.i - x.i)) {
    const span = words.slice(i, e), first = span[0], last = span[span.length - 1];
    let text = v.map((x) => x.text).join(' ');
    if (/[.?!]$/.test(words[i - 1].text)) text = text[0].toUpperCase() + text.slice(1);
    out.splice(i, e - i, { ...first, ...(last.end != null && { end: last.end }), text: text + (last.text.match(/[.,;:?!]+$/)?.[0] || ''), heard: span.map((x) => x.text).join(' '), verse: true });
  }
  return out;
}

/** a line with the last `heard` words that stand after `lead` replaced, or null (at a line's start, fewer of `lead` will do) */
export function swapWords(line, lead, heard, text) {
  const w = line.split(/\s+/).filter(Boolean);
  for (let i = w.length - heard.length; i >= 0; i--) {
    if (!heard.every((h, k) => w[i + k] === h)) continue;
    const had = w.slice(Math.max(0, i - lead.length), i);
    if (!had.every((x, k) => x === lead[lead.length - had.length + k])) continue;
    w.splice(i, heard.length, text);
    return w.join(' ');
  }
  return null;
}
