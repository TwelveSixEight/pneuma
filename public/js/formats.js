// Reading other programs' files, for churches moving to Pneuma: songs from EasyWorship, ProPresenter, OpenLP,
// OpenSong, FreeShow, CCLI SongSelect, ChordPro and plain text, and the pictures and videos that come with them.
// Everything here runs in the browser: nothing is uploaded until the church picks what to bring across.
//
// readFiles(files) takes whatever was dropped or picked (single files, whole folders, zipped bundles) and returns
// { songs: [{ song, from, file }], media: [{ blob, name, kind, from }], skipped: [{ name, why }], missing: [names] }.
// A song is { name, category: 'song', author, copyright, ccli, parts: [{ group, lines }], lyrics, linesPer, style }.

export const IMAGE_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
export const VIDEO_EXT = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
// what a projector browser can't show: said plainly, with what to do about it
const NO_PLAY = {
  wmv: 'Windows Media video: convert it to MP4 first (HandBrake is free)', avi: 'AVI video: convert it to MP4 first (HandBrake is free)',
  mpg: 'MPEG-1/2 video: convert it to MP4 first (HandBrake is free)', mpeg: 'MPEG-1/2 video: convert it to MP4 first (HandBrake is free)',
  flv: 'Flash video: convert it to MP4 first', mkv: 'MKV video: convert it to MP4 first', '3gp': '3GP video: convert it to MP4 first',
  tif: 'TIFF picture: save it as JPG or PNG first', tiff: 'TIFF picture: save it as JPG or PNG first', bmp: 'BMP picture: save it as JPG or PNG first',
  heic: 'HEIC picture: save it as JPG first', psd: 'Photoshop file: save it as JPG or PNG first',
  ppt: 'PowerPoint: export the slides as pictures (File → Export → PNG) and add those', pptx: 'PowerPoint: export the slides as pictures (File → Export → PNG) and add those',
  key: 'Keynote: export the slides as pictures and add those', pdf: 'PDF: export the pages as pictures and add those',
  mp3: 'audio files aren’t used by Pneuma', wav: 'audio files aren’t used by Pneuma', m4a: 'audio files aren’t used by Pneuma',
};
const ext = (name) => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
const base = (path) => String(path || '').split(/[\\/]/).pop();
const stem = (name) => base(name).replace(/\.[^.]+$/, '');
export const mediaKind = (name, type = '') => (IMAGE_EXT[ext(name)] || /^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(type) ? 'image'
  : VIDEO_EXT[ext(name)] || /^video\/(mp4|webm|quicktime)$/.test(type) ? 'video' : '');

/* ---------------- song shape ---------------- */
// the part names the song editor understands ([Verse 2], [Chorus]…); anything else becomes an unnamed part
const PART = /^\s*\[?\s*((?:verse|chorus|pre-?chorus|bridge|tag|intro|outro|refrain|ending|hook|interlude|vamp)(?:\s*\d+)?)[a-z]?\s*\]?\s*:?\s*$/i;
const tidyGroup = (g) => { const m = PART.exec(String(g || '')); return m ? m[1].replace(/\s+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()).replace(/^Pre-?chorus/i, 'Pre-Chorus') : ''; };
const cleanLine = (t) => String(t || '').replace(/ /g, ' ').replace(/[\t ]+/g, ' ').trim();

// a song from its slides, each slide's lines kept together as they were in the old program
export function makeSong({ name, author = '', copyright = '', ccli = '', parts }) {
  const out = [];
  for (const p of parts || []) {
    const lines = (p.lines || []).map(cleanLine).filter(Boolean);
    if (!lines.length) continue;
    // a very long slide (a whole verse on one slide) is cut into pieces the projector can show at a readable size
    const per = lines.length > 8 ? 4 : lines.length;
    for (let i = 0; i < lines.length; i += per) out.push({ group: i ? '' : tidyGroup(p.group), lines: lines.slice(i, i + per) });
  }
  const linesPer = Math.min(6, Math.max(1, ...out.map((p) => p.lines.length))); // so the editor keeps each slide whole
  const lyrics = out.map((p) => `${p.group ? `[${p.group}]\n` : ''}${p.lines.join('\n')}`).join('\n\n');
  return { name: cleanLine(name) || 'Untitled song', category: 'song', author: cleanLine(author), copyright: cleanLine(copyright), ccli: String(ccli || '').trim(), parts: out, lyrics, linesPer, style: {} };
}

// lyrics as text: an empty line between slides, a line like "Verse 1" or "[Chorus]" names the part after it
export function textParts(text) {
  const parts = [];
  let pending = '';
  for (const block of String(text || '').replace(/\r\n?/g, '\n').split(/\n[\t ]*\n/)) {
    let lines = block.split('\n').map(cleanLine).filter(Boolean);
    if (!lines.length) continue;
    let group = pending;
    pending = '';
    if (PART.test(lines[0]) || /^(verse|chorus|bridge|pre-?chorus|tag|intro|ending|outro|refrain)\b.{0,6}$/i.test(lines[0])) { group = lines[0]; lines = lines.slice(1); }
    if (!lines.length) { pending = group; continue; }
    parts.push({ group, lines });
  }
  return parts;
}

/* ---------------- RTF (EasyWorship and ProPresenter keep their words as RTF) ---------------- */
const SKIP_DEST = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr',
  'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'expandedcolortbl', 'filetbl', 'revtbl', 'pgdsctbl']);
const SYMBOL = { emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', emspace: ' ', enspace: ' ' };
const cp1252 = new TextDecoder('windows-1252');
export function rtfToText(rtf) {
  let out = '', i = 0, skip = false, uc = 1, ucSkip = 0;
  const stack = [], bytes = [];
  const flush = () => { if (bytes.length) { out += cp1252.decode(new Uint8Array(bytes)); bytes.length = 0; } };
  const n = rtf.length;
  while (i < n) {
    const c = rtf[i];
    if (c === '{') { flush(); stack.push([skip, uc]); i++; continue; }
    if (c === '}') { flush(); const s = stack.pop(); if (s) [skip, uc] = s; i++; continue; }
    if (c === '\\') {
      const d = rtf[i + 1];
      if (d === "'") { i += 4; if (ucSkip > 0) { ucSkip--; continue; } if (!skip) bytes.push(parseInt(rtf.substr(i - 2, 2), 16) || 32); continue; }
      flush();
      if (d === '*') { skip = true; i += 2; continue; }
      if (d === '\\' || d === '{' || d === '}') { i += 2; if (ucSkip > 0) { ucSkip--; continue; } if (!skip) out += d; continue; }
      if (d === '~') { i += 2; if (!skip) out += ' '; continue; }
      if (d === '\n' || d === '\r') { i += 2; if (!skip) out += '\n'; continue; }
      const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(i + 1, i + 46));
      if (!m) { i += 2; continue; }
      i += 1 + m[0].length;
      const w = m[1], arg = m[2] == null ? null : +m[2];
      if (SKIP_DEST.has(w)) { skip = true; continue; }
      if (w === 'uc') { uc = arg ?? 1; continue; }
      if (skip) continue;
      if (w === 'par' || w === 'line' || w === 'sect' || w === 'page' || w === 'row') out += '\n';
      else if (w === 'tab' || w === 'cell') out += ' ';
      else if (w === 'u') { out += String.fromCharCode(arg < 0 ? arg + 65536 : arg); ucSkip = uc; }
      else if (SYMBOL[w]) out += SYMBOL[w];
      continue;
    }
    i++;
    if (c === '\r' || c === '\n') continue;
    if (ucSkip > 0) { ucSkip--; continue; }
    flush();
    if (!skip) out += c;
  }
  flush();
  return out.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n');
}
// every complete RTF document inside some bytes (a ProPresenter 7 file is protobuf with the slides' RTF inside it)
export function findRtf(text) {
  const out = [];
  let at = 0;
  while ((at = text.indexOf('{\\rtf', at)) >= 0) {
    let depth = 0, j = at;
    for (; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') { j++; continue; }
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    out.push(text.slice(at, j + 1));
    at = j + 1;
  }
  return out;
}

const latin1 = new TextDecoder('latin1'), utf8 = new TextDecoder('utf-8');
const b64bytes = (s) => { try { return Uint8Array.from(atob(String(s).replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(); } };

/* ---------------- zip (ProPresenter bundles, EasyWorship .ewsx, any .zip of songs and media) ---------------- */
// Reads the directory at the end and inflates one entry at a time: a 2 GB bundle of videos never sits in memory.
export async function unzip(blob) {
  const tailLen = Math.min(blob.size, 65557 + 20);
  const tailOff = blob.size - tailLen;
  const tail = new DataView(await blob.slice(tailOff).arrayBuffer());
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip file');
  let count = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
  if ((cdOff === 0xffffffff || count === 0xffff) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
    const z = new DataView(await blob.slice(Number(tail.getBigUint64(e - 12, true))).slice(0, 56).arrayBuffer());
    count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
  }
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const out = [];
  for (let p = 0, k = 0; k < count && p + 46 <= cd.byteLength; k++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), lho = cd.getUint32(p + 42, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen);
    const name = (flags & 0x800 ? utf8 : latin1).decode(nameBytes);
    // zip64 sizes and offsets live in the extra field
    for (let x = p + 46 + nlen, end = x + xlen; x + 4 <= end;) {
      const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (lho === 0xffffffff) { lho = Number(cd.getBigUint64(q, true)); }
      }
      x += 4 + len;
    }
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\.DS_Store)/.test(name)) continue;
    out.push({
      name, size: usize,
      async blob() {
        const h = new DataView(await blob.slice(lho, lho + 30).arrayBuffer());
        const start = lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        const raw = blob.slice(start, start + csize);
        if (method === 0) return raw;
        if (method !== 8) throw new Error(`${base(name)} is compressed in a way browsers can’t read`);
        return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return out;
}

/* ---------------- SQLite (EasyWorship 6/7 and OpenLP keep songs in databases) ---------------- */
let sqlP = null;
function sqlite() {
  return (sqlP ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/sqljs/sql-wasm.js', import.meta.url).href;
    s.onload = () => globalThis.initSqlJs({ locateFile: (f) => new URL(`../vendor/sqljs/${f}`, import.meta.url).href }).then(res, rej);
    s.onerror = () => rej(new Error('couldn’t load the database reader'));
    document.head.append(s);
  }));
}
const isSqlite = (bytes) => latin1.decode(bytes.subarray(0, 15)) === 'SQLite format 3';
const rows = (db, sql, params) => {
  const st = db.prepare(sql);
  if (params) st.bind(params);
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
};
const tables = (db) => new Map(rows(db, "select name from sqlite_master where type = 'table'").map((r) => [r.name.toLowerCase(), new Set(rows(db, `pragma table_info("${r.name.replace(/"/g, '')}")`).map((c) => c.name.toLowerCase()))]));

function easyWorshipSongs(songsDb, wordsDb) {
  const words = new Map(rows(wordsDb, 'select song_id, words from word').map((r) => [r.song_id, r.words]));
  const cols = tables(songsDb).get('song');
  const has = (c) => cols?.has(c);
  const list = rows(songsDb, `select rowid as id, title${has('author') ? ', author' : ''}${has('copyright') ? ', copyright' : ''}${has('reference_number') ? ', reference_number' : ''} from song`);
  return list.map((r) => {
    const w = words.get(r.id);
    const text = typeof w === 'string' ? (w.includes('{\\rtf') ? rtfToText(w) : w) : w instanceof Uint8Array ? rtfToText(latin1.decode(w)) : '';
    return makeSong({ name: r.title, author: r.author, copyright: r.copyright, ccli: r.reference_number, parts: textParts(text) });
  }).filter((s) => s.parts.length);
}

const OPENLP_TYPE = { v: 'Verse', c: 'Chorus', b: 'Bridge', p: 'Pre-Chorus', i: 'Intro', e: 'Ending', o: '' };
function openLpVerses(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return [...doc.querySelectorAll('verse')].map((v) => {
    const type = (v.getAttribute('type') || 'v')[0].toLowerCase(), label = v.getAttribute('label') || '1';
    const name = OPENLP_TYPE[type] ? `${OPENLP_TYPE[type]}${type === 'v' || type === 'c' || label !== '1' ? ` ${label}` : ''}`.replace(/^(Chorus) 1$/, '$1') : '';
    return { key: `${type}${label}`, group: name, slides: v.textContent.split(/\[---\]|\[--\}\{--\]/) };
  });
}
// verse_order "v1 c1 v2 c1": the order the parts are sung; the operator steps through the song in that order
function ordered(verses, order) {
  const keys = String(order || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!keys.length) return verses;
  const byKey = new Map(verses.map((v) => [v.key.toLowerCase(), v]));
  const seen = new Set(), out = [];
  for (const k of keys) { const v = byKey.get(k) || byKey.get(k + '1') || byKey.get(k.replace(/1$/, '')); if (v && !seen.has(v)) { seen.add(v); out.push(v); } }
  for (const v of verses) if (!seen.has(v)) out.push(v);
  return out;
}
const versesToParts = (verses) => verses.flatMap((v) => v.slides.map((s, i) => ({ group: i ? '' : v.group, lines: s.split('\n') })));

function openLpSongs(db) {
  const t = tables(db);
  const authors = t.has('authors_songs') && t.has('authors')
    ? rows(db, 'select s.song_id as id, a.display_name as name from authors_songs s join authors a on a.id = s.author_id') : [];
  const byId = new Map();
  for (const a of authors) byId.set(a.id, [...(byId.get(a.id) || []), a.name]);
  const cols = t.get('songs');
  return rows(db, `select id, title, lyrics${cols.has('verse_order') ? ', verse_order' : ''}${cols.has('copyright') ? ', copyright' : ''}${cols.has('ccli_number') ? ', ccli_number' : ''} from songs`).map((r) => {
    const lyrics = String(r.lyrics || '');
    const parts = lyrics.trim().startsWith('<') ? versesToParts(ordered(openLpVerses(lyrics), r.verse_order)) : textParts(lyrics);
    return makeSong({ name: r.title, author: (byId.get(r.id) || []).join(', '), copyright: r.copyright, ccli: r.ccli_number, parts });
  }).filter((s) => s.parts.length);
}

/* ---------------- XML: OpenLyrics (OpenLP export), OpenSong, ProPresenter 5/6 ---------------- */
function openLyrics(doc, file) {
  const q = (sel) => doc.getElementsByTagName(sel);
  const title = q('title')[0]?.textContent || stem(file);
  const author = [...q('author')].map((a) => a.textContent.trim()).join(', ');
  const verses = [...q('verse')].map((v) => {
    const name = (v.getAttribute('name') || '').toLowerCase();
    const m = /^([a-z])(\d*)/.exec(name);
    const type = m?.[1] || 'o';
    const group = OPENLP_TYPE[type] != null ? `${OPENLP_TYPE[type]}${m?.[2] && OPENLP_TYPE[type] ? ` ${m[2]}` : ''}` : '';
    const slides = [...v.getElementsByTagName('lines')].map((l) => {
      const c = l.cloneNode(true);
      for (const br of [...c.getElementsByTagName('br')]) br.replaceWith('\n');
      for (const x of [...c.getElementsByTagName('comment')]) x.remove();
      return c.textContent;
    });
    return { key: name, group, slides };
  });
  return makeSong({ name: title, author, copyright: q('copyright')[0]?.textContent, ccli: q('ccliNo')[0]?.textContent,
    parts: versesToParts(ordered(verses, q('verseOrder')[0]?.textContent)) });
}

const OPENSONG_TYPE = { v: 'Verse', c: 'Chorus', b: 'Bridge', p: 'Pre-Chorus', t: 'Tag', i: 'Intro', e: 'Ending' };
function openSong(doc, file) {
  const get = (t) => doc.getElementsByTagName(t)[0]?.textContent || '';
  const verses = [];
  let cur = null;
  const at = (key, n) => {
    const k = n ? `${key}${n}` : key;
    let v = verses.find((x) => x.key === k);
    if (!v) {
      const m = /^([a-z])(\d*)/i.exec(key);
      const type = OPENSONG_TYPE[m?.[1]?.toLowerCase()] || '';
      v = { key: k, group: type ? `${type}${(n || m?.[2]) ? ` ${n || m[2]}` : ''}` : '', slides: [''] };
      verses.push(v);
    }
    return v;
  };
  for (const raw of get('lyrics').replace(/\r/g, '').split('\n')) {
    const tag = /^\[([^\]]+)\]/.exec(raw);
    if (tag) { cur = tag[1].trim().toLowerCase(); continue; }
    if (/^[.;]/.test(raw)) continue; // chords, comments
    const num = /^(\d)(.*)$/.exec(raw);
    const v = at(cur || 'v1', num ? num[1] : '');
    const line = (num ? num[2] : raw).replace(/^\s/, '');
    if (/^\s*\|\|?\s*$/.test(line)) { v.slides.push(''); continue; }
    for (const [k, piece] of line.split(/\|\|?/).entries()) {
      if (k) v.slides.push('');
      v.slides[v.slides.length - 1] += `${piece.replace(/_/g, '')}\n`;
    }
  }
  return makeSong({ name: get('title') || stem(file), author: get('author'), copyright: get('copyright'), ccli: get('ccli'),
    parts: versesToParts(ordered(verses.map((v) => ({ ...v, slides: v.slides.filter((s) => s.trim()) })), get('presentation'))) });
}

function proPresenter6(doc, file, missing) {
  const root = doc.documentElement;
  const name = root.getAttribute('CCLISongTitle') || stem(file);
  const parts = [];
  const groups = [...doc.getElementsByTagName('RVSlideGrouping')];
  for (const g of groups.length ? groups : [root]) {
    let first = true;
    for (const slide of g.getElementsByTagName('RVDisplaySlide')) {
      if (slide.getAttribute('enabled') === 'false') continue;
      const lines = [];
      for (const el of slide.getElementsByTagName('RVTextElement')) {
        // ProPresenter 6.1+: <NSString rvXMLIvarName="PlainText">; earlier: the RTFData attribute or element (base64)
        const plain = [...el.children].find((c) => c.getAttribute('rvXMLIvarName') === 'PlainText')?.textContent;
        const rtfEl = [...el.children].find((c) => c.getAttribute('rvXMLIvarName') === 'RTFData')?.textContent || el.getAttribute('RTFData');
        const text = plain ? utf8.decode(b64bytes(plain)) : rtfEl ? rtfToText(latin1.decode(b64bytes(rtfEl))) : '';
        lines.push(...text.split(/\r?\n/));
      }
      if (lines.some((l) => l.trim())) { parts.push({ group: first ? g.getAttribute('name') || '' : '', lines }); first = false; }
    }
  }
  for (const m of doc.querySelectorAll('[source]')) { const s = m.getAttribute('source'); if (/\.\w{2,4}$/.test(s)) missing.add(base(decodeURIComponent(s))); }
  return makeSong({ name, author: root.getAttribute('CCLIAuthor') || root.getAttribute('artist'), copyright: [root.getAttribute('CCLICopyrightYear'), root.getAttribute('CCLIPublisher')].filter(Boolean).join(' '),
    ccli: root.getAttribute('CCLISongNumber'), parts });
}

// ProPresenter 7 (.pro): protobuf. Each slide's words are an RTF document inside it, in the order the cues are kept.
function proPresenter7(bytes, file, missing) {
  const text = latin1.decode(bytes);
  const parts = [];
  for (const rtf of findRtf(text)) {
    const lines = rtfToText(rtf).split('\n');
    if (!lines.some((l) => l.trim())) continue;
    const key = lines.join('\n').trim();
    if (parts.length && parts[parts.length - 1].lines.join('\n').trim() === key) continue; // the same words twice (a slide and its stage copy)
    parts.push({ group: '', lines });
  }
  for (const m of text.matchAll(/file:\/\/[^\x00-\x1f"]+?\.(?:mp4|m4v|mov|webm|jpe?g|png|gif|webp)/gi)) missing.add(base(decodeURIComponent(m[0])));
  return makeSong({ name: stem(file), parts });
}

/* ---------------- text formats: SongSelect, ChordPro, plain lyrics, FreeShow ---------------- */
function songSelectUsr(text, file) {
  const get = (k) => new RegExp(`^${k}=(.*)$`, 'mi').exec(text)?.[1]?.trim() || '';
  const fields = get('Fields').split('/t'), words = get('Words').split('/t');
  const parts = words.map((w, i) => ({ group: fields[i] || '', lines: w.split('/n') }));
  return makeSong({ name: get('Title') || stem(file), author: get('Author').split(/\s*\|\s*/).join(', '), copyright: get('Copyright'), ccli: /^\[S A?(\d+)\]/m.exec(text)?.[1] || '', parts });
}
function songSelectTxt(text, file) {
  const lines = text.replace(/\r/g, '').split('\n');
  const foot = lines.findIndex((l) => /^CCLI Song #/i.test(l.trim()));
  const body = foot >= 0 ? lines.slice(0, foot) : [...lines];
  const tail = foot >= 0 ? lines.slice(foot) : [];
  while (body.length && !body[body.length - 1].trim()) body.pop();
  // the writers' names sit alone on the line above "CCLI Song #", after an empty line
  const author = foot >= 0 && body.length > 2 && !body[body.length - 2].trim() ? body.pop().replace(/\s*\|\s*/g, ', ') : '';
  const title = body.shift()?.trim() || stem(file);
  return makeSong({ name: title, author, copyright: (tail.find((l) => /©|copyright/i.test(l)) || '').replace(/^©\s*/, '© '),
    ccli: /CCLI Song #\s*(\d+)/i.exec(tail[0] || '')?.[1] || '', parts: textParts(body.join('\n')) });
}
function chordPro(text, file) {
  let name = '', author = '', group = '';
  const out = [];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const d = /^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/i.exec(raw);
    if (d) {
      const k = d[1].toLowerCase(), v = d[2] || '';
      if (k === 't' || k === 'title') name = v;
      else if (k === 'st' || k === 'subtitle' || k === 'artist' || k === 'composer') author ||= v;
      else if (k === 'soc' || k === 'start_of_chorus') { out.push(''); group = 'Chorus'; }
      else if (k === 'sov' || k === 'start_of_verse') { out.push(''); group = v || 'Verse'; }
      else if (k === 'sob' || k === 'start_of_bridge') { out.push(''); group = 'Bridge'; }
      else if (/^(c|comment|ci|cb)$/.test(k)) { out.push('', v); }
      else if (/^(eoc|end_of_chorus|eov|end_of_verse|eob|end_of_bridge)$/.test(k)) out.push('');
      continue;
    }
    if (/^\s*#/.test(raw)) continue;
    const line = raw.replace(/\[[^\]]*\]/g, '');
    if (group && line.trim()) { out.push(group); group = ''; }
    out.push(line);
  }
  return makeSong({ name: name || stem(file), author, parts: textParts(out.join('\n')) });
}
function freeShow(data, file, missing) {
  const [, show] = Array.isArray(data) ? data : [null, data];
  if (!show?.slides) return null;
  const layouts = show.layouts || {};
  const layout = layouts[show.settings?.activeLayout] || Object.values(layouts)[0] || { slides: [] };
  const linesOf = (slide) => (slide.items || []).flatMap((it) => (it.lines || []).map((l) => (l.text || []).map((t) => t.value || '').join('')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')));
  const parts = [];
  for (const ref of layout.slides || []) {
    if (ref.disabled) continue;
    for (const id of [ref.id, ...(show.slides[ref.id]?.children || [])]) {
      const s = show.slides[id];
      if (s) parts.push({ group: s.group || '', lines: linesOf(s) });
    }
  }
  for (const m of Object.values(show.media || {})) if (m?.path) missing.add(base(m.path));
  const song = makeSong({ name: show.name || stem(file), author: show.meta?.artist || show.meta?.author, copyright: show.meta?.copyright, ccli: show.meta?.CCLI, parts });
  if (show.category && show.category !== 'song') song.category = show.category === 'presentation' ? 'presentation' : 'song';
  return song;
}

/* ---------------- everything that was dropped or picked ---------------- */
const NAME_OF = { ew: 'EasyWorship', pp6: 'ProPresenter 6', pp7: 'ProPresenter 7', openlp: 'OpenLP', openlyrics: 'OpenLP (OpenLyrics)', opensong: 'OpenSong', freeshow: 'FreeShow', songselect: 'CCLI SongSelect', chordpro: 'ChordPro', text: 'Text file' };
export const sourceName = (k) => NAME_OF[k] || k;

// files: File objects (a folder's carry webkitRelativePath), or { name, blob() } entries from inside a zip
export async function readFiles(files, onStep = () => {}) {
  const res = { songs: [], media: [], skipped: [], missing: new Set() };
  const dbs = [];
  const add = (song, from, file) => { if (song?.parts?.length) res.songs.push({ song, from, file }); else if (song) res.skipped.push({ name: file, why: 'no words found in it' }); };
  const queue = [...files].map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, blob: f.blob ? () => f.blob() : async () => f }));
  for (let k = 0; k < queue.length; k++) {
    const f = queue[k], name = base(f.name), x = ext(name);
    onStep(`Reading ${name}`, k, queue.length);
    if (/^(\._|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i.test(name)) continue;
    try {
      const kind = mediaKind(name);
      if (kind) { res.media.push({ blob: await f.blob(), name, kind }); continue; }
      if (NO_PLAY[x]) { res.skipped.push({ name, why: NO_PLAY[x] }); continue; }
      if (['zip', 'pro6x', 'probundle', 'ewsx', 'osz', 'pro5x'].includes(x)) {
        const inner = await unzip(await f.blob());
        queue.push(...inner.map((e) => ({ name: `${f.name}/${e.name}`, size: e.size, blob: () => e.blob() })));
        continue;
      }
      if (f.size > 64 * 1024 * 1024) { res.skipped.push({ name, why: 'too big to be a song file' }); continue; }
      const bytes = new Uint8Array(await (await f.blob()).arrayBuffer());
      if (isSqlite(bytes)) { dbs.push({ name, bytes }); continue; }
      if (x === 'pro') { add(proPresenter7(bytes, name, res.missing), 'pp7', name); continue; }
      let text = utf8.decode(bytes);
      if (text.includes('�')) text = cp1252.decode(bytes); // older Windows files
      text = text.replace(/^﻿/, '');
      const head = text.trimStart().slice(0, 400);
      if (x === 'show' || (head.startsWith('[') && /"slides"\s*:/.test(text.slice(0, 5000)))) { add(freeShow(JSON.parse(text), name, res.missing), 'freeshow', name); continue; }
      if (head.startsWith('<')) {
        const doc = new DOMParser().parseFromString(text, 'text/xml');
        if (doc.getElementsByTagName('parsererror').length) { res.skipped.push({ name, why: 'damaged XML' }); continue; }
        const root = doc.documentElement.localName;
        if (root === 'RVPresentationDocument') add(proPresenter6(doc, name, res.missing), 'pp6', name);
        else if (root === 'song' && doc.documentElement.namespaceURI?.includes('openlyrics')) add(openLyrics(doc, name), 'openlyrics', name);
        else if (root === 'song' && doc.getElementsByTagName('lyrics').length) add(openSong(doc, name), 'opensong', name);
        else res.skipped.push({ name, why: 'an XML file Pneuma doesn’t know' });
        continue;
      }
      if (x === 'usr' || /^\[File\][\s\S]*SongSelect/i.test(head)) { add(songSelectUsr(text, name), 'songselect', name); continue; }
      if (/^\s*\{\s*(t|title)\s*:/im.test(text) || ['cho', 'chordpro', 'chopro', 'crd'].includes(x)) { add(chordPro(text, name), 'chordpro', name); continue; }
      if (/CCLI Song #\s*\d+/i.test(text)) { add(songSelectTxt(text, name), 'songselect', name); continue; }
      if (x === 'txt' || x === 'lyrics' || x === '') { add(makeSong({ name: stem(name), parts: textParts(text) }), 'text', name); continue; }
      res.skipped.push({ name, why: `.${x} files aren’t something Pneuma can read` });
    } catch (err) {
      res.skipped.push({ name, why: err.message || 'couldn’t be read' });
    }
  }
  if (dbs.length) {
    onStep('Opening the song databases', queue.length, queue.length);
    let SQL;
    try { SQL = await sqlite(); } catch (err) { for (const d of dbs) res.skipped.push({ name: d.name, why: err.message }); }
    const open = SQL ? dbs.map((d) => { try { const db = new SQL.Database(d.bytes); return { ...d, db, t: tables(db) }; } catch { res.skipped.push({ name: d.name, why: 'damaged database' }); return null; } }).filter(Boolean) : [];
    const words = open.find((d) => d.t.get('word')?.has('words'));
    for (const d of open) {
      if (d.t.get('song')?.has('title')) {
        if (!words) { res.skipped.push({ name: d.name, why: 'add SongWords.db from the same folder: it has the words' }); continue; }
        for (const s of easyWorshipSongs(d.db, words.db)) add(s, 'ew', d.name);
      } else if (d.t.get('songs')?.has('lyrics')) {
        for (const s of openLpSongs(d.db)) add(s, 'openlp', d.name);
      } else if (d !== words) res.skipped.push({ name: d.name, why: 'a database without songs in it' });
    }
    for (const d of open) d.db.close();
  }
  for (const m of res.media) res.missing.delete(m.name);
  res.missing = [...res.missing];
  return res;
}
