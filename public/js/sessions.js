// Past services. While Pneuma runs it keeps a record of the service: every line it heard (with the time), everything
// put on screen, and how long the microphone was on. The record is saved as it goes (a refresh or a crash loses at
// most a few seconds) and closed by "New session", or by itself when nothing has happened for 4 hours (next Sunday).
// The Sessions page lists them, opens one to read back, shows any verse again, exports the transcript, or deletes it.

import * as store from './store.js';
import { icon } from './icons.js';
import { notify, showProblem } from './notify.js';
import { ask } from './confirm.js';

const CUR = 'pneuma-current-session';
const GAP = 4 * 3600e3;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (id) => document.getElementById(id);

let cur = null;      // the service being recorded
let dirty = false;
let micAt = 0;       // when the microphone was switched on (0: off)
let ready = false;   // the store knows where to save (after store.load())
let opts = {};

const newId = () => `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
const shareOn = () => { try { return localStorage.getItem('pneuma-share') !== 'off'; } catch { return true; } };

function begin() {
  cur = { id: newId(), startedAt: Date.now(), endedAt: Date.now(), title: '', church: opts.church?.() || '', listenedMs: 0, lines: [], shown: [], v: 1 };
}
function touch() {
  if (!cur || Date.now() - cur.endedAt > GAP) {
    if (cur) { const old = cur; flush(true).then(() => nameSaved(old)); } // closed by the gap: named from all of it
    begin();
  }
  cur.endedAt = Date.now();
  dirty = true;
  return cur;
}
// drop empty fields so the record stays small
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
function keepLocal() { try { localStorage.setItem(CUR, JSON.stringify(cur)); } catch {} }

// What a service is called: the name the operator typed, else the AI's name for what was preached, else the
// summary's title, else (no AI yet, or too little heard) the verse put up most, else the first words heard.
function titleOf(s) {
  if (s.title) return s.title;
  if (s.name) return s.name;
  if (s.summary?.title) return s.summary.title;
  const n = new Map();
  for (const x of s.shown || []) if (x.type === 'verse' || x.type === 'wordverse') n.set(x.label, (n.get(x.label) || 0) + 1);
  let best = '', most = 0;
  for (const [k, v] of n) if (v > most) { best = k; most = v; }
  return best || (s.lines?.[0]?.text ? `“${s.lines[0].text.split(/\s+/).slice(0, 7).join(' ')}…”` : 'Service');
}

/* ---------------- naming (the AI, from what was preached) ---------------- */
// Like a chat app titling a conversation: a short name once enough has been heard, named again as the sermon grows
// (each time the transcript has doubled), and a last time from the whole service when it ends. The words go to
// /api/name (server.py or the Worker, src/sermon.js), which holds the prompt.
const NAME_FROM = 250;  // words heard before there's a message to name
const wordsOf = (s) => (s.lines || []).reduce((n, l) => n + String(l.text || '').split(/\s+/).filter(Boolean).length, 0);
const transcriptOf = (s) => (s.lines || []).map((l) => l.text).join(' ');
const versesOf = (s) => [...new Set((s.shown || []).filter((x) => x.type === 'verse' || x.type === 'wordverse').map((x) => x.label))].slice(0, 40);
async function askName(s) {
  const r = await fetch('/api/name', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript: transcriptOf(s), shown: versesOf(s), church: s.church || '' }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return String(d.name || '').trim();
}
// name s if it has grown enough since it was last named (always, with final); true when the name changed
async function nameIt(s, { final = false } = {}) {
  const words = wordsOf(s);
  if (s.title || words < NAME_FROM / 3 || (!final && (words < NAME_FROM || words < 2 * (s.namedWords || 0))) || (final && words === s.namedWords)) return false;
  s.namedWords = words; // set first: a slow answer mustn't let the next line ask again
  try {
    const name = await askName(s);
    if (!name || name === s.name) return false;
    s.name = name;
    if (s === cur) record.event('named', { name, words, by: 'ai' });
    return true;
  } catch (err) {
    console.warn('session not named:', err.message);
    return false;
  }
}
let naming = null;
function nameLive() {
  if (naming || !cur) return;
  const s = cur;
  naming = nameIt(s).then((changed) => { if (changed && s === cur) { dirty = true; keepLocal(); flush(); } }).finally(() => { naming = null; });
}
// a closed service (saved already): name it from all of it and save it again
async function nameSaved(s) {
  if (await nameIt(s, { final: true })) {
    try { await store.putSession({ ...s, auto: titleOf(s) }); } catch {}
    const row = list.find((x) => x.id === s.id);
    if (row) { row.name = s.name; row.auto = titleOf(s); renderRows(); }
  }
}
// services saved before they had names (or closed while offline): named one at a time in the background
const tried = new Set();
let backfilling = false;
async function backfill() {
  if (backfilling) return;
  backfilling = true;
  try {
    for (const row of list) {
      if (row.title || row.name || tried.has(row.id) || (cur && row.id === cur.id)) continue;
      tried.add(row.id);
      let s;
      try { s = await store.getSession(row.id); } catch { continue; }
      if (wordsOf(s) < NAME_FROM / 3) continue; // too little was heard: the verse or first words name it
      await nameSaved(s);
      if (open === row.id && !s.title) { const t = $('sdTitle'); if (t && document.activeElement !== t) t.value = titleOf(s); }
    }
  } finally { backfilling = false; }
}

async function flush(final = false) {
  if (!cur || !dirty || !ready) return;
  if (!cur.lines.length && !cur.shown.length) return;
  const rec = { ...cur, listenedMs: cur.listenedMs + (micAt ? Date.now() - micAt : 0), shared: shareOn(), auto: titleOf(cur) };
  dirty = false;
  try { await store.putSession(rec); } catch (err) {
    dirty = true;
    if (final) showProblem(err, 'Couldn’t save the session', { key: 'session' });
  }
  if (!$('sesRows')?.closest('[hidden]')) refreshList();
}

// "H6440 shown as “face”" · "by the AI (Jev, 91%): he said “…”"
const wordText = (w) => `${w.id}${w.swap ? ` shown as “${w.swap}”` : ''}`;
function whyText(w) {
  const bits = [w.by];
  if (w.engine) bits.push(w.engine);
  if (w.confidence != null && w.confidence !== '') bits.push(typeof w.confidence === 'number' ? `${Math.round(w.confidence * 100)}%` : w.confidence);
  if (w.heard && w.heard !== w.by) bits.push(w.heard);
  if (w.evidence) bits.push(`he said “${w.evidence}”`);
  return bits.filter(Boolean).join(' · ');
}

/* ---------------- recording (called from app.js) ---------------- */
export const record = {
  line(text) {
    const t = String(text || '').trim();
    if (!t) return;
    touch().lines.push({ t: Date.now(), text: t });
    keepLocal();
    nameLive();
  },
  paused: false,
  // Every change of the screen, with why it happened (`why`: who or what put it up: the operator, a reference he
  // named, the AI and how sure it was, a word he explained…). A change inside the same verse counts: a word study's
  // English swapped for his rendering keeps the label "Genesis 3:8" but is a different screen.
  shown(p, why = null) {
    if (!p || p.blank || record.paused) return;
    const label = p.label || p.slide?.label || p.title || (p.type === 'logo' ? 'Logo' : p.type);
    if (!label) return;
    const s = touch(), last = s.shown[s.shown.length - 1];
    const part = p.type === 'song' ? (p.group || p.part || '') : '';
    const word = p.type === 'wordverse' || p.type === 'strongs' ? { id: p.id, ...(p.swap ? { swap: p.swap } : {}) } : undefined;
    // words he ruled out of the verse ("not in the original"): the same verse read without them is a new screen
    const out = (p.verses || []).flatMap((v) => (v.out || []).map(([a, b]) => (v.t ?? v.parts.map((x) => x.t).join('')).slice(a, b).trim())).join(' | ');
    const key = [p.type, label, part, word?.id, word?.swap, out].join('|');
    if (last && last.key === key) return;
    const keep = ['verse', 'wordverse', 'strongs'].includes(p.type) ? p : null; // enough to put it up again
    s.shown.push({ t: Date.now(), type: p.type, label, part, key, ...(word ? { word } : {}), ...(out ? { out } : {}), ...(why ? { why: clean(why) } : {}), payload: keep });
    keepLocal();
  },
  // Everything the console decided, shown or not: each AI answer, each word-study reading, each meaning-check pick,
  // the screen blanked or cleared. What went wrong in a service can always be read back from here.
  event(kind, data = {}) {
    if (record.paused) return;
    const s = touch();
    (s.events ||= []).push({ ...clean(data), t: Date.now(), kind });
    keepLocal();
  },
  mic(on) {
    if (on && !micAt) { micAt = Date.now(); touch(); }
    if (!on && micAt) { touch().listenedMs += Date.now() - micAt; micAt = 0; keepLocal(); }
  },
  // the sermon summary (js/summary.js) is kept with the service it belongs to
  setSummary(sum) {
    if (!cur) return;
    cur.summary = sum;
    dirty = true;
    keepLocal();
  },
  // "New session": save this one and start clean
  async end() {
    const had = cur && (cur.lines.length || cur.shown.length);
    if (micAt) { cur.listenedMs += Date.now() - micAt; micAt = Date.now(); }
    // its last name, from the whole service (a few seconds at most; the old name stays if the AI is slow or away)
    if (had) await Promise.race([nameIt(cur, { final: true }), new Promise((r) => setTimeout(r, 8000))]);
    dirty = true;
    await flush(true);
    const title = had ? titleOf(cur) : '';
    cur = null;
    try { localStorage.removeItem(CUR); } catch {}
    return title;
  },
};

/** the service being recorded right now (null before anything was heard or shown) */
export const currentRecord = () => cur;

/* ---------------- the Sessions page ---------------- */
let list = [], open = null;
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const clock = (t, t0) => { const s = Math.max(0, Math.round((t - t0) / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export async function refreshList() {
  try { list = await store.listSessions(); } catch (err) { list = []; showProblem(err, 'Couldn’t load your sessions', { key: 'sessions' }); }
  if (cur && (cur.lines.length || cur.shown.length) && !list.some((s) => s.id === cur.id)) list.unshift({ ...cur, lines: undefined, shown: cur.shown.length, auto: titleOf(cur) });
  renderRows();
  if (!open && list.length) openSession(list[0].id);
  if (!list.length) renderEmpty();
  backfill();
}
export const sessionsThisMonth = async () => {
  const from = new Date(); from.setDate(1); from.setHours(0, 0, 0, 0);
  const all = list.length ? list : await store.listSessions().catch(() => []);
  return all.filter((s) => s.startedAt >= +from);
};

/** past services for the search box in the top bar: the ones whose name or date has every word of q, newest first */
let listedAt = 0;
export async function findSessions(q) {
  if (Date.now() - listedAt > 60000) { listedAt = Date.now(); list = await store.listSessions(); }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => { const hay = `${s.title || ''} ${s.auto || ''} ${fmtDate(s.startedAt)}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    .map((s) => ({ kind: 'session', id: s.id, title: s.title || s.auto || 'Service', when: `${fmtDate(s.startedAt)} · ${fmtTime(s.startedAt)}`, shown: s.shown || 0 }));
}
export function showSession(id) { $('sesFilter').value = ''; return openSession(id); }

function renderRows() {
  const q = ($('sesFilter').value || '').trim().toLowerCase();
  const rows = list.filter((s) => !q || `${s.title || ''} ${s.auto || ''} ${fmtDate(s.startedAt)}`.toLowerCase().includes(q));
  const totalMs = list.reduce((n, s) => n + (s.listenedMs || 0), 0);
  $('sesWhere').textContent = list.length
    ? `${list.length} service${list.length === 1 ? '' : 's'} · ${fmtDur(totalMs) || '0 min'} listening`
    : 'Every service, saved with its transcript.';
  $('sesRows').innerHTML = rows.map((s) => {
    const live = cur && s.id === cur.id;
    const d = new Date(s.startedAt);
    return `<button type="button" class="ses-row${open === s.id ? ' on' : ''}" data-id="${esc(s.id)}">
      <span class="ses-cal"><b>${d.getDate()}</b><span>${d.toLocaleString(undefined, { month: 'short' })}</span></span>
      <span class="ses-main"><span class="ses-date">${esc(fmtDate(s.startedAt))} · ${esc(fmtTime(s.startedAt))}${live ? '<em class="live-tag">NOW</em>' : ''}</span>
      <b>${esc(s.title || s.auto || 'Service')}</b>
      <span class="ses-meta">${esc(fmtDur((s.endedAt || s.startedAt) - s.startedAt))} · ${s.shown || 0} on screen${s.listenedMs ? ` · ${esc(fmtDur(s.listenedMs))} listening` : ''}</span></span>
      <span class="ses-go">${icon('next', 14)}</span>
    </button>`;
  }).join('') || (q ? `<p class="muted pad">Nothing matches “${esc(q)}”.</p>` : '');
}
function renderEmpty() {
  $('sesDetail').innerHTML = `<div class="ses-empty">${icon('clock', 28)}<h2>No sessions yet</h2>
    <p>When you start listening or put something on screen, Pneuma keeps a record of the service here: the full transcript, every verse shown and when. Press <b>New session</b> above the transcript to close one and start the next.</p></div>`;
}

async function openSession(id) {
  open = id;
  renderRows();
  let s;
  try { s = cur && cur.id === id ? cur : await store.getSession(id); } catch (err) { return showProblem(err, 'Couldn’t open that session'); }
  if (open !== id) return;
  const t0 = s.startedAt;
  const words = (s.lines || []).reduce((n, l) => n + l.text.split(/\s+/).length, 0);
  const live = cur && cur.id === id;
  $('sesDetail').innerHTML = `
    <div class="sd-head">
      <div class="sd-title"><span class="ses-date">${esc(fmtDate(t0))} · ${esc(fmtTime(t0))}${live ? '<em class="live-tag">RECORDING</em>' : ''}</span>
        <input id="sdTitle" value="${esc(s.title || titleOf(s))}" aria-label="Session name" spellcheck="false" ${live ? 'disabled title="Name it after it ends"' : ''}></div>
      <div class="sd-acts">
        ${(s.lines || []).length ? `<button type="button" data-a="summary" title="${s.summary ? 'Open the sermon summary, its slide and QR code' : 'Let the AI write a title and key points, with a slide and a QR code for the congregation'}">${icon('sparkles', 15)}${s.summary ? 'Summary' : 'Summarise'}</button>` : ''}
        <button type="button" data-a="export" title="Download the transcript as a text file">${icon('download', 15)}Export</button>
        ${live ? '' : `<button type="button" data-a="delete" class="danger-ghost" title="Delete this session">${icon('trash', 15)}</button>`}
      </div>
    </div>
    <div class="sd-stats">
      <div><span>Length</span><b>${esc(fmtDur((s.endedAt || t0) - t0))}</b></div>
      <div><span>Listening</span><b>${esc(fmtDur(s.listenedMs || 0))}</b></div>
      <div><span>Words heard</span><b>${words.toLocaleString()}</b></div>
      <div><span>On screen</span><b>${(s.shown || []).length}</b></div>
    </div>
    <div class="sd-cols">
      <section class="sd-col"><h3>Transcript</h3><div class="sd-tr">${(s.lines || []).map((l) => `<p><time>${clock(l.t, t0)}</time><span>${esc(l.text)}</span></p>`).join('') || '<p class="muted">Nothing was heard in this session.</p>'}</div></section>
      <section class="sd-col"><h3>On screen</h3><div class="sd-shown">${(s.shown || []).map((x, i) => `<div class="sd-item k-${esc(x.type)}"><time>${clock(x.t, t0)}</time>
        <span class="sd-what"><b>${esc(x.label)}</b>${x.part ? ` <em>${esc(x.part)}</em>` : ''}${x.word ? ` <em>${esc(wordText(x.word))}</em>` : ''}${x.out ? ` <em>without “${esc(x.out)}”</em>` : ''}${x.why ? `<small class="sd-why">${esc(whyText(x.why))}</small>` : ''}</span>
        ${x.payload ? `<button type="button" class="chip-btn" data-show="${i}" title="Put this on the screen again">Show</button>` : ''}</div>`).join('') || '<p class="muted">Nothing went on screen.</p>'}</div></section>
    </div>`;
  const det = $('sesDetail');
  det.querySelector('#sdTitle').onchange = async (e) => {
    s.title = e.target.value.trim();
    try { await store.putSession(s); const r = list.find((x) => x.id === id); if (r) r.title = s.title; renderRows(); } catch (err) { showProblem(err, 'Couldn’t rename it'); }
  };
  det.onclick = async (e) => {
    const show = e.target.closest('[data-show]');
    if (show) { opts.reshow?.(s.shown[+show.dataset.show].payload); notify('ok', 'On screen', s.shown[+show.dataset.show].label); return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'export') exportText(s);
    if (a === 'summary') {
      opts.summarise?.(s, async (sum) => {
        if (cur && cur.id === s.id) { record.setSummary(sum); return; }
        s.summary = sum;
        try { await store.putSession(s); } catch (err) { showProblem(err, 'Couldn’t save the summary', { key: 'summary-save' }); }
      });
    }
    if (a === 'delete') {
      if (!(await ask(e.target.closest('[data-a]'), { title: `Delete “${s.title || titleOf(s)}”?`, body: 'Its transcript can’t be brought back.' }))) return;
      try { await store.deleteSession(id); } catch (err) { return showProblem(err, 'Couldn’t delete it'); }
      list = list.filter((x) => x.id !== id);
      open = null;
      renderRows();
      if (list.length) openSession(list[0].id); else renderEmpty();
    }
  };
}

function exportText(s) {
  const t0 = s.startedAt;
  const head = `${s.title || titleOf(s)}\n${fmtDate(t0)}, ${fmtTime(t0)}${s.church ? ` · ${s.church}` : ''}\n\n`;
  const shown = (s.shown || []).map((x) => `${clock(x.t, t0)}  ${x.label}${x.part ? ` (${x.part})` : ''}${x.word ? ` [${wordText(x.word)}]` : ''}${x.out ? ` [without “${x.out}”]` : ''}${x.why ? `  · ${whyText(x.why)}` : ''}`).join('\n');
  const events = (s.events || []).map((e) => `${clock(e.t, t0)}  ${e.kind}: ${Object.entries(e).filter(([k]) => k !== 't' && k !== 'kind').map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ')}`).join('\n');
  const body = (s.lines || []).map((l) => `[${clock(l.t, t0)}] ${l.text}`).join('\n');
  const blob = new Blob([`${head}ON SCREEN\n${shown || '(nothing)'}\n\nTRANSCRIPT\n${body || '(nothing heard)'}\n${events ? `\nWHAT THE CONSOLE DECIDED\n${events}\n` : ''}`], { type: 'text/plain' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${(s.title || titleOf(s)).replace(/[^\w\s:-]+/g, '').trim() || 'session'} ${new Date(t0).toISOString().slice(0, 10)}.txt` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- start ---------------- */
// opts: { church: () => name, reshow: (payload) => void, summarise: (session, save) => void }
export function initSessions(o) {
  opts = o;
  try { const saved = JSON.parse(localStorage.getItem(CUR) || 'null'); if (saved?.id) { cur = saved; dirty = true; } } catch {}
  $('sesRows').onclick = (e) => { const r = e.target.closest('.ses-row'); if (r) openSession(r.dataset.id); };
  $('sesFilter').oninput = renderRows;
  setInterval(() => flush(), 15000);
  addEventListener('pagehide', () => { keepLocal(); flush(); });
}
// call once the store knows where things are saved
export function sessionsReady() {
  ready = true;
  if (cur && Date.now() - cur.endedAt > GAP) { flush(true).then(() => { cur = null; try { localStorage.removeItem(CUR); } catch {} }); } else flush();
}
