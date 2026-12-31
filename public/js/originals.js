// Greek and Hebrew words by their sound. The listener on this computer knows English: it hears "aphesis in the Greek"
// right and spells it "our faces in the creek", "the word kai" as "the word kind". But the words he can mean are
// known: those behind the verse on screen, and the ones every church knows (agape, logos). So where he is talking
// about a word ("the word …", "… in the Greek", "remission is …"), what was heard is compared by sound with those,
// and the original word goes into the transcript in place of its sound-alike. On this computer, no AI.

/* ---------------- sounds ---------------- */
// English or transliterated spelling → rough sounds: vowels run together as one, spelling differences gone
const known = new Map(); // the same few words are asked for over and over
export function sounds(text) {
  let s = known.get(text);
  if (s === undefined) { s = spell(text); if (known.size > 5000) known.clear(); known.set(text, s); }
  return s;
}
function spell(text) {
  let s = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
  s = s.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^ps/, 's').replace(/ph/g, 'f').replace(/th/g, 't').replace(/sh/g, 'S').replace(/tch/g, 'C')
    .replace(/ch/g, 'C').replace(/ck/g, 'k').replace(/gh/g, '').replace(/qu/g, 'kw').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k')
    .replace(/z/g, 's').replace(/j/g, 'J').replace(/([bcdfgklmnprstv])\1/g, '$1').replace(/([^aeiouy])e$/, '$1');
  s = s.replace(/^y(?=[aeiou])/, 'Y').replace(/[aeiouy]+h?(?=[aeiouy])/g, '');
  return s.replace(/y/g, 'i').replace(/([aeiou])h(?![aeiou])/g, '$1');
}
const VOWEL = /[aeiou]/;
const KIN = ['pb', 'fvp', 'td', 'kgCh', 'sSCJ', 'mn', 'lr', 'wv']; // consonants easily taken for each other
const STOPS = 'pbtdkg';
const swap = (a, b) => {
  if (a === b) return 0;
  const va = VOWEL.test(a), vb = VOWEL.test(b);
  if (va && vb) return 0.2;
  if (va || vb) return 1.2;
  if (KIN.some((k) => k.includes(a) && k.includes(b))) return 0.35;
  return STOPS.includes(a) && STOPS.includes(b) ? 0.6 : 1;
};
const weight = (c) => (VOWEL.test(c) ? 0.35 : c === 'h' ? 0.25 : /[rwY]/.test(c) ? 0.45 : 0.9);
/** how alike two spellings sound, 0-1 */
export function alike(a, b) {
  const x = sounds(a), y = sounds(b), n = x.length, m = y.length;
  if (!n || !m) return 0;
  // stray consonants heard at the very end cost little ("kind" for "kai")
  const lone = (s, i) => (i > 0 && !/[aeiou]/.test(s.slice(i)) ? 0.3 : weight(s[i]));
  let up = [0];
  for (let j = 1; j <= m; j++) up[j] = up[j - 1] + weight(y[j - 1]);
  for (let i = 1; i <= n; i++) {
    const cur = [up[0] + lone(x, i - 1)];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(up[j - 1] + swap(x[i - 1], y[j - 1]), up[j] + lone(x, i - 1), cur[j - 1] + weight(y[j - 1]));
    up = cur;
  }
  const size = (s) => [...s].reduce((t, c) => t + weight(c), 0);
  return Math.max(0, 1 - up[m] / ((size(x) + size(y)) / 2));
}

/** a Strong's transliteration the way it is said and written in a sentence: "rûwach" → "ruach", "áphesis" → "aphesis" */
export function sayable(id, x) {
  const s = String(x || '').toLowerCase().normalize('NFC').replace(/ç/g, 's').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, '').trim();
  return id[0] === 'H' ? s.replace(/iy/g, 'i').replace(/ow/g, 'o').replace(/uw/g, 'u').replace(/ey(?=[^aeiou]|$)/g, 'e') : s;
}

/* ---------------- where he is talking about a word ---------------- */
const bare = (w) => String(w ?? '').toLowerCase().replace(/^(\W*it)[’']s/, '$1s').replace(/[’']s$/, '').replace(/[^a-z0-9]/g, '');
const LANG = /^(greek|hebrew|aramaic|original)$/, LANGISH = /^(greek|creek|hebrew|aramaic|original)$/;
const LINK = new Set(['is', 'was', 'as', 'for', 'it', 'its', 'here', 'a', 'the', 'also', 'means', 'called', 'say', 'said', 'our', 'an', 'that', 'in', 'use', 'used']);
const NAMES = new Set(['is', 'was', 'as', 'for', 'it', 'its', 'here', 'also', 'means', 'called']); // between "the word" and the word
const stem = (w) => w.replace(/(ings|ing|ness|eth|est|ed|es|s)$/, '');
const strong = (s) => [...sounds(s)].filter((c) => !VOWEL.test(c) && !'hrwY'.includes(c)).length; // how much there is to go by

/**
 * @param words   [{ text, … }] as heard, in order (fixed: only there for what they say about the others)
 * @param expect  [{ say, en: [English words of the verse it stands behind], lang: 'G'|'H', famous }]
 * @param plain   Set of the English words of the verse on screen: never taken for a Greek or Hebrew word
 * @returns the words, with sound-alikes replaced by { …, text: 'aphesis', heard: 'our faces' }
 */
export function hearOriginals(words, expect, plain = new Set()) {
  if (!expect.length || !words.length) return words;
  const w = words.map((x) => bare(x.text)), hits = [];
  for (let i = 0; i < w.length; i++) {
    if (words[i].heard || words[i].fixed) continue; // already done, or no longer ours to change
    const before = w.slice(Math.max(0, i - 6), i);
    for (let len = 1; len <= 3 && i + len <= w.length; len++) {
      const win = w.slice(i, i + len);
      if (!win[0] || !win[len - 1] || win.some((t, k) => /\d/.test(t) || words[i + k].heard || words[i + k].fixed || LANGISH.test(t) || t === 'word' || (t.length > 2 && plain.has(t)))) continue;
      if (len > 1 && ((LINK.has(win[len - 1]) && win[len - 1] !== 'its') || // "our face, it's": the end of aphesis
         (LINK.has(win[0]) && win[0] !== 'our' && win[0] !== 'a' && win[0] !== 'an'))) continue;
      if (len === 1 && LINK.has(win[0])) continue;
      const after = w.slice(i + len, i + len + 5), said = win.join('');
      // "the word …", "that word remission is …"
      const k = before.lastIndexOf('word'), named = k >= 0 && before.length - k <= 4 && before.slice(k + 1).every((t) => NAMES.has(t) || (t.length > 3 && plain.has(t)));
      // "… in the Greek", "… the Greek", "in the original is …"
      const next = after.slice(0, 3).findIndex((t) => LANGISH.test(t)), langNext = next >= 0 && after.slice(0, next).every((t) => LINK.has(t));
      const p = before.findLastIndex((t) => LANG.test(t)), langBefore = p >= 0 && before.length - p <= 3 && before.slice(p + 1).every((t) => LINK.has(t) || t === 'word');
      const lang = langNext || langBefore, linked = LINK.has(before[before.length - 1]);
      if (!named && !lang && !linked) continue; // he isn't talking about a word: nothing is compared
      const near = linked ? before.slice(-3).filter((t) => t.length > 3).map(stem) : [];
      for (const e of expect) {
        // "remission is …": the English word it stands behind, just before
        const gloss = near.length > 0 && e.en.some((g) => near.includes(stem(g)));
        if (!named && !lang && !gloss) continue;
        const n = strong(e.say);
        if (sounds(said)[0] !== sounds(e.say)[0] && n < 2) continue;
        if (len === 1 && said === e.say) { hits.push({ i, len, s: 9, e, right: true }); continue; } // heard right: nothing to change, and not to be taken for another
        const s = alike(said, e.say);
        if (s < 0.55) continue;
        const cues = (named ? 1 : 0) + (lang ? 1 : 0) + (gloss ? 1 : 0);
        const need = n < 2 ? (lang ? (named || s >= 0.8 ? 0.6 : 0.72) : 2) : n < 3 ? (cues > 1 ? 0.72 : 0.82) : cues > 1 ? 0.6 : 0.7;
        if (cues && s >= Math.max(need, e.famous ? 0.82 : 0)) hits.push({ i, len, s: s + cues * 0.05 + (gloss ? 0.15 : 0) + len * 0.01, e });
      }
    }
  }
  if (!hits.length) return words;
  hits.sort((a, b) => b.s - a.s);
  const used = new Uint8Array(w.length), at = new Map();
  for (const h of hits) {
    // "our faces": the "our" is the a- of aphesis
    if (h.len < 3 && /^(our|a|an|are|or|her|i)$/.test(w[h.i - 1] || '') && VOWEL.test(sounds(h.e.say)[0]) && !VOWEL.test(sounds(w[h.i])[0])) { h.i--; h.len++; }
    if (used.subarray(h.i, h.i + h.len).some(Boolean)) continue;
    used.fill(1, h.i, h.i + h.len);
    at.set(h.i, h);
  }
  const out = [];
  for (let i = 0; i < words.length;) {
    const h = at.get(i);
    if (!h || h.right) { out.push(words[i++]); continue; }
    const span = words.slice(i, i + h.len), last = span[h.len - 1];
    out.push({ ...span[0], ...(last.end != null && { end: last.end }), text: h.e.say + (last.text.match(/[.,?!]+$/)?.[0] || ''), heard: span.map((x) => x.text).join(' ') });
    i += h.len;
    // "… in the creek": the language itself, misheard the same way
    const name = h.e.lang === 'H' ? 'Hebrew' : 'Greek';
    if (bare(words[i]?.text) === 'in' && bare(words[i + 1]?.text) === 'the' && words[i + 2] && !words[i + 2].fixed && !LANG.test(w[i + 2]) && alike(w[i + 2], name) >= 0.3) {
      out.push(words[i], words[i + 1], { ...words[i + 2], text: name + (words[i + 2].text.match(/[.,?!]+$/)?.[0] || ''), heard: words[i + 2].text });
      i += 3;
    }
  }
  return out;
}
