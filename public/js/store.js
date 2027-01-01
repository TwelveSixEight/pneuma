// Where the church's own things are kept: its setup (name, logo, colours, giving details, how the pastor preaches),
// its slides and its songs. Everything else in the console goes through this file, so moving to an online database
// (Supabase or similar) means changing only load(), save() and upload() here.
//
//   local    the laptop server (server.py): library/profile.json, slides.json, songs.json, media.json and library/media/
//   cloud    the hosted site with accounts (Supabase): the church's row in "libraries", images in the "media" bucket,
//            videos in Cloudflare R2 through the Worker (/api/media/*, served from /m/<church>/<file>)
//   browser  hosted without accounts set up: this browser's storage, images kept as data URLs, no videos

import { acct, startAccounts } from './account.js';

const KEY = 'pneuma-library';
let mode = 'browser';

export const DEFAULT_COLORS = {
  dark: { bg: '#0e1116', text: '#f4f1ea', accent: '#e8c07a' },
  light: { bg: '#ffffff', text: '#15130f', accent: '#9a6a1f' },
};

export const DEFAULT_PROFILE = {
  name: '',
  logo: '',            // image address; '' = no logo
  logoOnDark: 'white', // 'white': show the logo in white on dark slides, 'original': its own colours
  colors: DEFAULT_COLORS,
  giving: [],          // [{ label: 'MTN MoMo', number: '024 000 0000', name: 'Account name', note: '' }]
  preaching: '',       // notes for the AI on how the pastor preaches
};

// a new church starts with these: plain, public-domain (KJV) text, nothing tied to any one church
export const SAMPLE_SLIDES = [
  { id: 'welcome', label: 'Welcome', layout: 'title', kicker: '', title: 'Welcome', sub: 'We’re glad you’re here.', style: { logo: true } },
  { id: 'worship', label: 'Worship', layout: 'verse', kicker: 'Worship', title: 'God is a Spirit: and they that worship him must worship him in spirit and in truth.', sub: 'John 4:24', style: {} },
  { id: 'prayer', label: 'Prayer', layout: 'verse', kicker: 'Prayer', title: 'Call unto me, and I will answer thee, and shew thee great and mighty things, which thou knowest not.', sub: 'Jeremiah 33:3', style: {} },
  { id: 'offering', label: 'Offering', layout: 'giving', kicker: 'Offering', title: 'God loveth a cheerful giver.', sub: '2 Corinthians 9:7', style: {} },
  { id: 'notices', label: 'Notices', layout: 'list', kicker: 'This week', title: 'Notices', items: ['Midweek service · Wednesday 6:30pm', 'Prayer meeting · Friday 7pm', 'Youth service · Saturday 4pm'], sub: '', style: {} },
];

const readBrowser = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

export async function load() {
  try {
    const r = await fetch('/api/library', { cache: 'no-cache' });
    if (r.ok) {
      const d = await r.json();
      if (d?.local) { mode = 'local'; return { mode, ...shape(d) }; }
    }
  } catch {}
  await startAccounts(); // signs in first when this site has accounts
  if (acct.on) {
    const { data, error } = await acct.sb.from('libraries').select('profile, slides, songs, media').eq('church_id', acct.church.id).maybeSingle();
    if (error) throw new Error(error.message);
    mode = 'cloud';
    const d = data || {};
    if (!d.profile?.name && acct.church.name) d.profile = { ...(d.profile || {}), name: acct.church.name };
    return { mode, ...shape(d) };
  }
  mode = 'browser';
  return { mode, ...shape(readBrowser()) };
}

function shape(d) {
  const profile = { ...DEFAULT_PROFILE, ...(d.profile || {}) };
  profile.colors = {
    dark: { ...DEFAULT_COLORS.dark, ...(profile.colors?.dark || {}) },
    light: { ...DEFAULT_COLORS.light, ...(profile.colors?.light || {}) },
  };
  const fresh = !(d.slides || []).length && !d.profile?.logo && !(d.songs || []).length;
  return { profile, slides: fresh ? structuredClone(SAMPLE_SLIDES) : d.slides || [], songs: d.songs || [], media: d.media || [] };
}

export const where = () => ({ local: 'on this computer', cloud: `to ${acct.church?.name || 'your church'}’s account` }[mode] || 'in this browser');

// part: 'profile' | 'slides' | 'songs' | 'media'
export async function save(part, value) {
  if (mode === 'local') {
    const r = await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [part]: value }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return;
  }
  if (mode === 'cloud') {
    const { error } = await acct.sb.from('libraries').update({ [part]: value, updated_at: new Date().toISOString() }).eq('church_id', acct.church.id);
    if (error) throw new Error(error.message);
    return;
  }
  const all = readBrowser();
  all[part] = value;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { throw new Error('this browser is out of space for images; use smaller ones'); }
}

// An image file → an address slides can use. Big photos are scaled down first (a projector is 1920 wide).
export async function upload(file, { maxW = 1920 } = {}) {
  if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) throw new Error('use a PNG, JPG, WebP, SVG or GIF image');
  const blob = /svg|gif/.test(file.type) ? file : await shrink(file, mode === 'browser' ? Math.min(maxW, 1280) : maxW);
  if (mode === 'local') {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d.url;
  }
  if (mode === 'cloud') {
    // named by its contents, in the church's own folder: the same picture uploaded twice is stored once
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif' }[blob.type] || 'png';
    const path = `${acct.church.id}/${hash}.${ext}`;
    const { error } = await acct.sb.storage.from('media').upload(path, blob, { contentType: blob.type, upsert: false });
    if (error && !/exists|duplicate/i.test(error.message)) throw new Error(error.message);
    return acct.sb.storage.from('media').getPublicUrl(path).data.publicUrl;
  }
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error('could not read the image')); fr.readAsDataURL(blob); });
}

/* ---------------- pictures and videos for the Media library ---------------- */
// A picture goes through upload() (scaled to the projector). A video is sent as it is: to the laptop, or online to
// R2 in 20 MB pieces, so a 2 GB video survives a shaky connection (each piece is tried three times).
// onProgress(fraction) as it goes. Returns the address the projector plays it from.
const VIDEO_TYPES = /^video\/(mp4|webm|quicktime)$/;
const PIECE = 20 * 1024 * 1024;
export const canStoreVideo = () => mode !== 'browser';
export async function uploadMedia(file, { onProgress = () => {} } = {}) {
  if (!VIDEO_TYPES.test(file.type)) { const url = await upload(file); onProgress(1); return url; }
  if (mode === 'browser') throw new Error('videos need a Pneuma account (or the laptop server): this browser can’t hold them');
  if (mode === 'local') {
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open('POST', '/api/upload');
      x.setRequestHeader('Content-Type', file.type);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch {} x.status < 300 && d.url ? res(d.url) : rej(new Error(d.error || `HTTP ${x.status}`)); };
      x.onerror = () => rej(new Error('the laptop server stopped answering'));
      x.send(file);
    });
  }
  const start = await api('/api/media/start', { church: acct.church.id, type: file.type, size: file.size, name: file.name });
  const tries = async (fn) => { for (let k = 0; ; k++) { try { return await fn(); } catch (err) { if (k >= 2 || /HTTP 4\d\d/.test(err.message)) throw err; await new Promise((r) => setTimeout(r, 1500 * (k + 1))); } } };
  const put = async (q, body) => {
    const r = await fetch(`/api/media/${q}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  };
  const key = encodeURIComponent(start.key);
  if (!start.uploadId) {
    await tries(() => put(`put?key=${key}`, file));
    onProgress(1);
    return start.url;
  }
  const parts = [];
  try {
    for (let n = 1, at = 0; at < file.size; n++, at += PIECE) {
      parts.push(await tries(() => put(`part?key=${key}&upload=${encodeURIComponent(start.uploadId)}&n=${n}`, file.slice(at, at + PIECE))));
      onProgress(Math.min(1, (at + PIECE) / file.size));
    }
    await tries(() => api('/api/media/finish', { key: start.key, upload: start.uploadId, parts }));
  } catch (err) {
    api('/api/media/abort', { key: start.key, upload: start.uploadId }).catch(() => {});
    throw err;
  }
  return start.url;
}
// Keep the church's own copy of something from the online library, so Sunday doesn't depend on the internet: a video is
// copied by the server straight into storage, a picture comes through here to be scaled for the projector.
export const canKeep = () => mode !== 'browser';
export async function keepRemote(url, kind, { maxW = 1920 } = {}) {
  if (kind === 'video') return api('/api/stock/save', { url, ...(mode === 'cloud' ? { church: acct.church.id } : {}) });
  const r = await fetch(url, { referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const blob = await r.blob();
  return { url: await upload(new File([blob], 'picture', { type: blob.type }), { maxW }), size: blob.size };
}
// take an uploaded picture or video (and its thumbnail) off the server; a failure here leaves a stray file, nothing worse
export async function removeMedia(url) {
  if (!url || url.startsWith('data:')) return;
  try {
    if (mode === 'local' && url.startsWith('/library/media/')) await api('/api/media/delete', { url });
    else if (mode === 'cloud' && url.startsWith('/m/')) await api('/api/media/delete', { key: url.slice(3) });
    else if (mode === 'cloud' && url.includes('/storage/v1/object/public/media/')) await acct.sb.storage.from('media').remove([decodeURIComponent(url.split('/storage/v1/object/public/media/')[1])]);
  } catch (err) { console.warn('media not removed from storage:', err.message); }
}

async function shrink(file, maxW) {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img || img.width <= maxW) return file;
  const c = document.createElement('canvas');
  c.width = maxW; c.height = Math.round(img.height * maxW / img.width);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return new Promise((res) => c.toBlob((b) => res(b || file), type, 0.86));
}

/* ---------------- past services (sessions) ----------------
   One record per service: when it ran, how long the mic was on, every line heard and everything put on screen.
   Laptop: library/sessions/<id>.json. Online: the church's `sessions` table. Browser only: the last 20, here. */
const SKEY = 'pneuma-sessions';
const readLocalSessions = () => { try { return JSON.parse(localStorage.getItem(SKEY) || '[]'); } catch { return []; } };
const summary = (s) => ({ ...s, lines: undefined, shown: (s.shown || []).length });
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

export async function listSessions() {
  if (mode === 'local') return api('/api/sessions');
  if (mode === 'cloud') {
    const { data, error } = await acct.sb.from('sessions').select('id, data').eq('church_id', acct.church.id).order('started_at', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return (data || []).map((r) => summary({ ...r.data, id: r.id }));
  }
  return readLocalSessions().map(summary);
}
export async function getSession(id) {
  if (mode === 'local') return api(`/api/sessions/${id}`);
  if (mode === 'cloud') {
    const { data, error } = await acct.sb.from('sessions').select('data').eq('id', id).single();
    if (error) throw new Error(error.message);
    return { ...data.data, id };
  }
  const s = readLocalSessions().find((x) => x.id === id);
  if (!s) throw new Error('That session isn’t saved in this browser');
  return s;
}
export async function putSession(s) {
  if (mode === 'local') return api(`/api/sessions/${s.id}`, s);
  if (mode === 'cloud') {
    const { error } = await acct.sb.from('sessions').upsert({ id: s.id, church_id: acct.church.id, started_at: new Date(s.startedAt).toISOString(), shared: !!s.shared, data: s });
    if (error) throw new Error(error.message);
    return;
  }
  const all = readLocalSessions().filter((x) => x.id !== s.id);
  all.unshift(s);
  all.sort((a, b) => b.startedAt - a.startedAt);
  try { localStorage.setItem(SKEY, JSON.stringify(all.slice(0, 20))); } catch { throw new Error('this browser is out of space for more sessions'); }
}
export async function deleteSession(id) {
  if (mode === 'local') return api(`/api/sessions/${id}`, { delete: true });
  if (mode === 'cloud') {
    const { data, error } = await acct.sb.from('sessions').delete().eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data.length && (await acct.sb.from('sessions').select('id').eq('id', id)).data?.length) throw new Error('only an owner or admin of this church can delete sessions');
    return;
  }
  try { localStorage.setItem(SKEY, JSON.stringify(readLocalSessions().filter((x) => x.id !== id))); } catch {}
}
export const storeMode = () => mode;
