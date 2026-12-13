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
  if (!cur || Date.now() - cur.endedAt > GAP) { if (cur) flush(true); begin(); }
  cur.endedAt = Date.now();
  dirty = true;
  return cur;
}
// drop empty fields so the record stays small
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
function keepLocal() { try { localStorage.setItem(CUR, JSON.stringify(cur)); } catch {} }

// the main text: the verse put up most (ties: the first one)
function titleOf(s) {
  if (s.title) return s.title;
  const n = new Map();
  for (const x of s.shown || []) if (x.type === 'verse' || x.type === 'wordverse') n.set(x.label, (n.get(x.label) || 0) + 1);
  let best = '', most = 0;
  for (const [k, v] of n) if (v > most) { best = k; most = v; }
  return best || (s.lines?.[0]?.text ? `“${s.lines[0].text.split(/\s+/).slice(0, 7).join(' ')}…”` : 'Service');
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
}
export const sessionsThisMonth = async () => {
  const from = new Date(); from.setDate(1); from.setHours(0, 0, 0, 0);
  const all = list.length ? list : await store.listSessions().catch(() => []);
  return all.filter((s) => s.startedAt >= +from);
};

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
