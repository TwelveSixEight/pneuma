// The numbers of a reference, listened to twice. The listener writes what sounds likeliest word by word, and a number is
// short: "four thirty-two" came out as "42", "ten forty-three" as "verse 43". The sound still holds the whole of it. So a
// number said after a book is heard once more, as a verse of that book and nothing else (the engine's `refer`), and what
// that gives is what the transcript says: always "Ephesians 4:32". Where two verses fit the sound about as well, it says
// so, and the console waits for his next words instead of putting one of them up. On this computer, no AI, no new audio.
import { BOOKS } from './bible.js';
import { bookBefore } from './refs.js';

const bare = (w) => String(w ?? '').toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
const NUMBER = /^\d{1,5}(?:[:.,]\d{1,3})?$/;
const BETWEEN = /^(?:verses?|and|of|the)$/;
const STOP = /[.!?;]\W*$/; // a sentence ends: a book's name doesn't run across it
const NUMBERED = new Set(BOOKS.filter((b) => /^\d/.test(b)).map((b) => b.replace(/^\d /, '').toLowerCase()));
const AFTER = 1.2; // s: what was said this long after the last number heard may still belong to it

/**
 * Where a reference's number was said.
 * words: [{ text, start, end }] in s
 * @returns [{ kind: 'book' | 'chapter' | 'verse', book, sound, at (first word), num (first word of the number), end, from, to }]
 */
export function numberSpans(words) {
  const b = words.map((w) => bare(w.text)), out = [];
  // the words of the sentence a name ends in, up to there
  const sentence = (i) => { let k = i - 1; while (k > 0 && !STOP.test(words[k - 1].text)) k--; return b.map((w, j) => (j < k ? '' : w)); };
  for (let i = 0; i < b.length; i++) {
    if (!NUMBER.test(b[i]) && !/^(?:chapter|verse)$/.test(b[i])) continue;
    let named = i > 0 && b[i - 1] ? bookBefore(sentence(i), i) : null;
    if (named?.sound !== undefined && STOP.test(words[i - 1].text)) named = null;
    const kind = named ? 'book' : NUMBER.test(b[i]) ? null : b[i];
    if (!kind) continue;
    // up to two numbers, and the words that go between them; "3:23 and 1 John" stops before the next book's number
    let j = i, n = 0, last = -1;
    for (; j < b.length && n < 2; j++) {
      if (NUMBER.test(b[j])) {
        if (NUMBERED.has(b[j + 1]) || (j === b.length - 1 && n && b[j - 1] === 'and')) break;
        n += /[:.,]/.test(b[j]) || (b[j].length > 2 && !(kind === 'book' && BOOKS[named.book] === 'Psalms')) ? 2 : 1;
        last = j;
        if (kind === 'verse') break;
      } else if (!BETWEEN.test(b[j]) && !(b[j] === 'chapter' && !n) && !(b[j] === 'is' && n && kind === 'chapter')) break;
    }
    if (last < 0) continue;
    const end = last + 1, next = words[end], stop = words[last].end;
    out.push({
      kind, book: named?.book ?? null, sound: named?.sound !== undefined, at: named ? named.from : i, num: i, end,
      from: i ? words[i - 1].end : Math.max(0, words[i].start - 0.2), to: next ? Math.max(stop, Math.min(next.start, stop + AFTER)) : stop + AFTER,
    });
    i = last;
  }
  return out;
}

const REACH = 3; // while he is still saying it, a longer number this close may be what it turns into
const SURE = 1.5, FAR = -9; // how much likelier than any other verse (log), and the least likely it may be at all
const digits = (words) => words.map((w) => bare(w.text)).filter((w) => NUMBER.test(w)).join(' ').split(/[^\d]+/).filter(Boolean).map(Number);

/**
 * What the number is, from the verses it sounds like.
 * counts: how many verses each chapter has
 * ranked: [[chapter, verse, log-likelihood]] best first; verse 0: a chapter alone; chapter 0: a verse alone
 * closed: all of it was heard; until then a number that fits poorly is half said ("verse thir…")
 * @returns { ch, v, sure, options: [[ch, v]] } or null (leave it as heard)
 */
export function decide(span, words, ranked, counts, closed = true) {
  const said = digits(words.slice(span.num, span.end)), wrote = said.join('');
  // more was heard than a chapter ("230"): a digit may be wrong, but it wasn't silence
  if (span.kind !== 'verse') ranked = ranked.filter((r) => r[1] || wrote.length <= `${r[0]}`.length);
  const [top, second] = ranked;
  if (!top) return span.sound || span.kind !== 'book' ? null : { ch: said[0], v: said[1] || 0, sure: false, options: [], leave: true };
  const near = ranked.filter((r) => top[2] - r[2] < SURE * 2);
  const asHeard = ranked.find((r) => (span.kind === 'verse' ? said.length === 1 && r[1] === said[0] : said.length === 2 ? r[0] === said[0] && r[1] === said[1] : said.length === 1 && !r[1] && r[0] === said[0]));
  const clear = top[2] >= FAR && (!second || top[2] - second[2] >= SURE);
  const size = (r) => `${r[0]}${r[1]}`.length;
  const pick = (r, sure) => ({ ch: r[0], v: r[1], sure, options: near.filter((x) => x !== r && x[1]).map((x) => [x[0], x[1]]) });
  if (span.sound && !top[1]) return null; // "the part 3" is no 2 Peter 3
  // "1 John 1" was heard, and a verse is only made out faintly after it: he named the chapter
  if (span.kind === 'book' && top[1] && wrote === `${top[0]}` && top[2] < FAR / 2) return null;
  // "John 2, verse 32" was heard, and there is no such verse: one of the numbers is wrong, and the sound can't say which
  if (said.length === 2 && !(said[1] <= counts[said[0] - 1]) && counts.length > 1 && (top[0] !== said[0] ? top[1] !== said[1] : true)) return span.sound ? null : { ...pick(top, false), leave: true };
  if (!closed && top[1] && (top[2] < FAR / 2 || ranked.some((r) => size(r) > size(top) && top[2] - r[2] < REACH))) return span.sound ? null : pick(top, false);
  // "Ask verse 4", and no verse of Acts fits well: the words stay, but it isn't verse 4 of what is on screen either
  const lost = span.sound && /^verse/.test(bare(words[span.num].text));
  // the listener loses digits, it doesn't make them up: "23" may be 2:13, and a faint 2:10 is only a guess
  const holds = (r) => { let at = 0; const full = `${r[0] || ''}${r[1] || ''}`; return [...wrote].every((n) => (at = full.indexOf(n, at) + 1) > 0); };
  if (top[2] >= FAR && top[2] < FAR / 2 && !holds(top)) {
    if (span.sound && !lost) return null;
    const held = ranked.find((r) => r[1] && holds(r));
    return held ? { ...pick(held, false), options: [[top[0], top[1]]], leave: lost } : { ...pick(top, false), leave: lost };
  }
  if (clear) return pick(top, true);
  if (top[2] < FAR) return (span.sound && !lost) || span.kind !== 'book' ? null : { ...pick(asHeard || top, false), options: [], leave: true };
  // both hearings say it, and what comes near isn't a longer number (the listener loses digits, it doesn't add them)
  if (asHeard === top && !(size(second) > size(top) && top[2] - second[2] < 1)) return pick(top, true);
  // (a book known by its sound: believed when the numbers fit it well)
  return (span.sound && !lost && top[2] < FAR / 2) || span.kind !== 'book' ? null : { ...pick(top, false), leave: lost };
}

/** the words with the reference written out: "first John 2, 12." → "1 John 2:12." */
export function written(span, words, d) {
  if (d.leave || (!d.v && digits(words.slice(span.num, span.end)).join() === `${d.ch}`)) return null;
  const marks = words[span.end - 1].text.match(/[^\w]*$/)[0], first = words[span.num], last = words[span.end - 1];
  const num = { ...last, text: '', start: first.start, end: last.end };
  if (span.kind === 'verse') return [{ ...first }, { ...num, start: last.start, text: `${d.v}${marks}` }];
  if (span.kind === 'chapter') return d.v ? [{ ...first }, { ...num, text: `${d.ch}` }, { ...num, text: 'verse' }, { ...num, text: `${d.v}${marks}` }] : null;
  const name = BOOKS[span.book].split(' '), at = words[span.at], before = words[span.num - 1];
  return [...name.map((text) => ({ ...at, text, end: before.end })), { ...num, text: `${d.v ? `${d.ch}:${d.v}` : d.ch}${marks}` }];
}
