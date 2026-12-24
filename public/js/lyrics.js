// Song words from the internet: LRCLIB (https://lrclib.net), a free, open database of lyrics added by its users.
//   findSongs(q)      a title (and the singer, if you like) → songs, one entry each, the tidiest copy of its words
//   nameSong(words)   the AI names the song from words heard in the room or half-remembered (js/app.js, songHunt)
//   matches(...)      how much of what was heard is really in a song's words: nothing goes on the screen on the AI's word alone
// LRCLIB searches titles, singers and albums, never the words themselves, so a song that is being sung has to be named
// first. Only the title and singer are sent to LRCLIB. No key; any page may call it, so it works on the laptop and online.
import { post, ENGINES } from './ai.js';

const URL_ = 'https://lrclib.net/api/search';
const KEY = 'pneuma-songs-online';
/** the operator's switch: look for a song online while it's being sung */
export const songsOnline = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
export const setSongsOnline = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch {} };

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// "SINACH | WAY MAKER - OFFICIAL VIDEO", "Bo Noo Ni (feat. Luigi Maclean)" → the song's own name
function cleanTitle(title, artist) {
  let t = String(title || '').replace(/\0/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\s*[-–|(\[]*\s*(?:www\.)?[\w-]+\.(?:com|net|org|ng|co|info)(?:\.\w+)?\b.*$/i, ''); // "Way Maker || TrendyBeatz.com"
  t = t.replace(/\s*[([][^)\]]*\b(?:feat|ft|featuring|official|lyrics?|video|audio|live|remaster(?:ed)?|version|radio edit|acoustic|visuali[sz]er)\b[^)\]]*[)\]]/gi, '')
    .replace(/\s*(?:[-–|]\s*)?\b(?:official (?:music )?(?:video|audio)|(?:official )?lyrics? video|live video)\b.*$/i, '')
    .replace(/\s+(?:feat|ft|featuring)\b\.?\s.*$/i, '');
  const bits = t.split(/\s+[-–|]\s+|\s*\|\s*|(?<=\S)[-–]\s+/), who = plain(artist);
  if (bits.length > 1 && plain(bits[0]) && who.includes(plain(bits[0]))) t = bits.slice(1).join(' - ');
  else if (bits.length > 1 && plain(bits.at(-1)) && who.includes(plain(bits.at(-1)))) t = bits.slice(0, -1).join(' - ');
  const lead = cleanArtist(artist);
  if (lead && t.toLowerCase().startsWith(`${lead.toLowerCase()}-`)) t = t.slice(lead.length + 1); // "Joe Mettle-Give Me Oil"
  t = t.replace(/\s+-\s+(?:live|acoustic|radio edit|remaster(?:ed)?|single version|studio version)\b.*$/i, '');
  t = t.trim() || String(title || '').trim();
  return t.length > 3 && t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s(-])\p{L}/gu, (c) => c.toUpperCase()) : t;
}
const cleanArtist = (a) => String(a || '').replace(/\0/g, ', ').replace(/\s+-\s+Topic$/i, '').replace(/\s+/g, ' ').trim();
const leadArtist = (a) => plain(cleanArtist(a).split(/\s*(?:,|;|\/|&|\bfeat\b|\bft\b|\bfeaturing\b|\bx\b)\.?\s*/i)[0]);

/** the words in stanzas: tidied, with the stanza that keeps coming back named as the chorus */
export function tidyLyrics(text) {
  const blocks = String(text || '').replace(/\r\n?/g, '\n').replace(/^\s*(?:\[\d+:\d+(?:\.\d+)?\]\s*)+/gm, '').split(/\n[\t ]*\n+/)
    .map((b) => b.split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim()).filter((l) => l && !/^[♪♫\s.\-–*]+$/.test(l))).filter((b) => b.length);
  const times = new Map();
  for (const b of blocks) if (b.length > 1) { const k = plain(b.join(' ')); times.set(k, (times.get(k) || 0) + 1); }
  let chorus = null;
  for (const [k, n] of times) if (n > 1 && n > (times.get(chorus) || 1)) chorus = k;
  return blocks.map((b) => (chorus && plain(b.join(' ')) === chorus && !/^\W*chorus/i.test(b[0]) ? ['[Chorus]', ...b] : b).join('\n')).join('\n\n');
}

async function ask(params, tries = 2) {
  const r = await fetch(`${URL_}?${new URLSearchParams(params)}`, { headers: { 'Lrclib-Client': 'Pneuma (church projection)' }, signal: AbortSignal.timeout(10000) });
  if (r.status === 503 && tries > 1) { await new Promise((go) => setTimeout(go, 1200)); return ask(params, tries - 1); } // it's busy: once more
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  return Array.isArray(d) ? d : [];
}

// LRCLIB holds many copies of a song, one for each recording: one entry per title and singer, with the copy whose
// words are laid out in stanzas (some are one long block)
function group(rows, wanted) {
  const by = new Map(), want = plain(wanted);
  rows.forEach((x, i) => {
    if (x.instrumental || !x.plainLyrics || x.plainLyrics.trim().split(/\s+/).length < 12) return;
    const artist = cleanArtist(x.artistName), name = cleanTitle(x.trackName || x.name, artist);
    const key = `${plain(name)}|${leadArtist(artist)}`;
    const stanzas = x.plainLyrics.trim().split(/\n[\t ]*\n/).length;
    const cand = { id: x.id, name, artist, words: x.plainLyrics, stanzas, at: i };
    const g = by.get(key);
    if (!g) by.set(key, { ...cand, copies: 1 });
    else {
      g.copies++;
      if (artist.length < g.artist.length) g.artist = artist;
      if (g.stanzas === 1 && stanzas > 1) Object.assign(g, { id: cand.id, words: cand.words, stanzas });
    }
  });
  // the wording most of the copies agree on comes before a translation or another song of the same name
  const all = [...by.values()], opening = (g) => words(g.words).slice(0, 40).join(' ');
  for (const g of all) g.agree = all.filter((o) => o !== g && matches(opening(g), o.words).share >= 0.4).length;
  const rank = (g) => (plain(g.name) === want ? 100 : want && want.includes(plain(g.name)) ? 60 : plain(g.name).startsWith(want) ? 40 : 0) + Math.min(g.copies, 8) * 3 + Math.min(g.agree, 6) * 6 + (g.stanzas > 1 ? 6 : 0) - g.at * 0.2;
  return all.sort((a, b) => rank(b) - rank(a)).map(({ id, name, artist, words }) => ({ id, name, artist, lyrics: tidyLyrics(words) }));
}

/** songs whose title / singer match; [] when there are none; throws when LRCLIB can't be reached */
export async function findSongs(q, { limit = 12 } = {}) {
  const text = String(q || '').replace(/[“”"]/g, '').trim();
  // "way maker by sinach". But "Stand by Me" is a title: the words after "by" only count as the singer when a song
  // called just that, by them, is really there
  const m = text.match(/^(.+?)\s+(?:by|-|–)\s+(.+)$/i);
  if (m) {
    const by = group(await ask({ track_name: m[1], artist_name: m[2] }), m[1]).filter((x) => plain(x.name) === plain(m[1]) && ` ${plain(x.artist)} `.includes(` ${plain(m[2])} `));
    if (by.length) return by.slice(0, limit);
  }
  // both ways at once: as an exact title ("holy holy holy": the plain search drops repeated words, and finds every
  // song with one "holy") and as any words of the title, singer or album
  const [titled, loose] = await Promise.all([ask({ track_name: text }), ask({ q: text })]);
  const got = new Set(titled.map((x) => x.id)), rows = [...titled, ...loose.filter((x) => !got.has(x.id))];
  return group(rows.length || !m ? rows : await ask({ q: `${m[1]} ${m[2]}` }), text).slice(0, limit);
}

const SONG_SCHEMA = { type: 'json_schema', json_schema: { name: 'song_heard', strict: true, schema: { type: 'object', additionalProperties: false,
  required: ['singing', 'title', 'artist', 'confidence'],
  properties: {
    singing: { type: 'boolean', description: 'true only when these are the words of a song, not speech, prayer or preaching' },
    title: { type: 'string', description: "the song's usual title, or ''" },
    artist: { type: 'string', description: "who is best known for it, or '' for a hymn or when unsure" },
    confidence: { type: 'number', description: '0-1: how sure you are of the title' },
  } } } };
/** the song these words come from, by the AI: { singing, title, artist, confidence } */
export async function nameSong(words, { typed = false } = {}) {
  const sys = `You name worship songs, hymns and gospel songs (African, British, American and others, in any language) for a church's projection operator.
${typed ? 'The operator typed words they remember from a song.' : `The text is a microphone in a church, through speech recognition, which mishears singing: words are wrong, missing or repeated. Decide first whether a song is being sung. Preaching, prayer, announcements and Bible reading are not songs, even when they use words that are also in songs.`}
Give the title the song is usually listed under. If you don't recognise it, leave the title empty; never make one up.`;
  const res = await post('/api/ai', { model: ENGINES.gemini.model, max_tokens: 120, response_format: SONG_SCHEMA,
    messages: [{ role: 'system', content: sys }, { role: 'user', content: `${typed ? 'Words' : 'Heard'}: "${words}"` }] });
  let j = {};
  try { j = JSON.parse(res.content.replace(/^```(json)?|```$/g, '').trim()); } catch {}
  return { singing: typed || j.singing === true, title: String(j.title || '').trim().slice(0, 100), artist: String(j.artist || '').trim().slice(0, 80), confidence: +j.confidence || 0 };
}

const words = (t) => plain(t).split(' ').filter(Boolean);
const pairs = (w) => { const p = new Set(); for (let i = 1; i < w.length; i++) p.add(`${w[i - 1]} ${w[i]}`); return p; };
/** how much of what was heard is in these words: { n: word pairs found, share: 0-1 } */
export function matches(heard, lyrics) {
  const h = pairs(words(heard)), l = pairs(words(String(lyrics).replace(/^\[.*\]$/gm, '')));
  let n = 0;
  for (const p of h) if (l.has(p)) n++;
  return { n, share: h.size ? n / h.size : 0 };
}

/** the song a title (and singer) names whose words really are the ones heard, or null */
export async function songHeard({ title, artist }, heard, enough) {
  const seen = new Set();
  let best = null;
  for (const params of [artist && { track_name: title, artist_name: artist }, { track_name: title }, { q: title }]) {
    if (!params) continue;
    for (const s of group(await ask(params), title)) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      const m = matches(heard, s.lyrics);
      if (enough(m) && (!best || m.n > best.m.n)) best = { ...s, m };
    }
    if (best) return best;
  }
  return null;
}
