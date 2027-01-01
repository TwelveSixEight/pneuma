// A stretch he has finished is heard a second time, in full (js/listenworker.js again()); this finds which of the words
// already in the transcript it hears differently, so only those change. No AI: two readings of the same seconds, lined up.
const bare = (w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, '');
const MOST = 14; // a longer stretch that differs isn't a few misheard words: something else was going on (singing, another voice)

/**
 * @param live   [{ text, … }] as first heard; fixed by a verse or an original word (heard): never changed back
 * @param fresh  [{ text }] the same seconds heard again
 * @param keep   (text) => true for a word left to others: numbers and references have their own reader (js/refs.js)
 * @returns [{ at, n, text, heard, before, after }], first to last: `n` live words from `at` become `text`
 */
export function heardDifferently(live, fresh, keep = () => false) {
  const a = live.map((w) => bare(w.text)), b = fresh.map((w) => bare(w.text)), W = b.length + 1;
  const cost = new Uint16Array((a.length + 1) * W);
  for (let i = a.length; i >= 0; i--) for (let j = b.length; j >= 0; j--) {
    const c = i * W + j;
    if (i === a.length) cost[c] = b.length - j;
    else if (j === b.length) cost[c] = a.length - i;
    else cost[c] = a[i] === b[j] ? cost[c + W + 1] : 1 + Math.min(cost[c + W + 1], cost[c + W], cost[c + 1]);
  }
  const runs = [];
  let run = null;
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    const c = i * W + j;
    if (i < a.length && j < b.length && a[i] === b[j]) { run = null; i++; j++; continue; }
    if (!run) runs.push(run = { at: i, n: 0, words: [], j });
    if (i < a.length && j < b.length && cost[c] === 1 + cost[c + W + 1]) { run.n++; run.words.push(fresh[j].text); i++; j++; }
    else if (i < a.length && cost[c] === 1 + cost[c + W]) { run.n++; i++; }
    else { run.words.push(fresh[j].text); j++; }
  }
  const out = [], now = live.map((w) => w.text);
  for (const r of runs) {
    // words only added, or only taken away: the word next to them goes along, so there is something to find and to leave
    if (!r.n || !r.words.length) {
      if (r.at > 0) { r.at--; r.n++; r.words.unshift(live[r.at].text); }
      else if (r.at + r.n < live.length) { r.words.push(live[r.at + r.n].text); r.n++; }
      else continue;
    }
    if (r.n - r.words.length > 1) continue; // it lost words he said ("John never went, he never went to…"): the first hearing stands
    const was = live.slice(r.at, r.at + r.n);
    if (r.n > MOST || r.words.length > MOST || was.some((w) => w.heard || w.verse) || [...was.map((w) => w.text), ...r.words].some(keep)) continue;
    out.push({ at: r.at, n: r.n, text: r.words.join(' '), heard: was.map((w) => w.text).join(' '),
      before: now.slice(0, r.at).join(' ').split(/\s+/).filter(Boolean).slice(-3).join(' '), after: live[r.at + r.n]?.text || '' });
    now.fill('', r.at, r.at + r.n);
    now[r.at] = out[out.length - 1].text;
  }
  return out;
}

/** lines (newest last) with the last `heard` words that stand after `lead` replaced, wherever the lines break; false if they aren't there */
export function swapAcross(lines, lead, heard, text) {
  const words = lines.flatMap((l, line) => l.split(/\s+/).filter(Boolean).map((w) => ({ w, line })));
  const find = [...lead, ...heard];
  for (let i = words.length - find.length; i >= 0; i--) {
    if (!find.every((h, k) => words[i + k].w === h)) continue;
    const at = i + lead.length, put = text.split(/\s+/);
    for (let k = 0; k < heard.length; k++) words[at + k].w = k === heard.length - 1 ? put.slice(k).join(' ') : put[k] || '';
    return lines.map((l, line) => words.filter((x) => x.line === line && x.w).map((x) => x.w).join(' '));
  }
  return null;
}
