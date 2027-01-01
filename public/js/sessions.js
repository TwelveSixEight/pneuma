// Past services. While Pneuma runs it keeps a record of the service: every line it heard (with the time), everything
// put on screen, and how long the microphone was on. The record is saved as it goes (a refresh or a crash loses at
// most a few seconds) and closed by "New", or by itself when nothing has happened for 4 hours (next Sunday).
// The Sessions page lists them, opens one to read back, shows any verse again, exports the transcript, and archives or
// deletes them, one or several at a time.

import * as store from './store.js';
import { icon } from './icons.js';
import { notify, showProblem } from './notify.js';
import { ask } from './confirm.js';
import { enter, flip } from './motion.js';
import { uiScale, placePopover } from './scale.js';
import { swapAcross } from './again.js';

const CUR = 'pneuma-current-session';
const CLOSING = 'pneuma-closing-sessions';
const GAP = 4 * 3600e3;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (id) => document.getElementById(id);

let cur = null;      // the service being recorded
let dirty = false;
let micAt = 0;       // when the microphone was switched on (0: off)
let ready = false;   // the store knows where to save (after store.load())
let nowReady;
const whenReady = new Promise((r) => { nowReady = r; });
let closing = [];    // services that have ended and aren't saved yet; kept in this browser until they are
const gone = new Set(); // deleted here: a late answer must not save one again
let opts = {};

const newId = () => `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
const shareOn = () => { try { return localStorage.getItem('pneuma-share') !== 'off'; } catch { return true; } };

function begin() {
  cur = { id: newId(), startedAt: Date.now(), endedAt: Date.now(), title: '', church: opts.church?.() || '', listenedMs: 0, lines: [], shown: [], v: 1 };
}
function touch() {
  if (cur && Date.now() - cur.endedAt > GAP) close();
  if (!cur) begin();
  cur.endedAt = Date.now();
  dirty = true;
  return cur;
}
// drop empty fields so the record stays small
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
function keepLocal() { try { if (cur) localStorage.setItem(CUR, JSON.stringify(cur)); else localStorage.removeItem(CUR); } catch {} }
const keepClosing = () => { try { if (closing.length) localStorage.setItem(CLOSING, JSON.stringify(closing)); else localStorage.removeItem(CLOSING); } catch {} };
// one save at a time, in order: an earlier copy can't land on top of a later one
let saving = Promise.resolve();
const put = (s) => { const p = saving.then(() => (gone.has(s.id) ? null : store.putSession(s))); saving = p.catch(() => {}); return p; };

// End the service being recorded. It stops being the current one at once; saving and its last name follow behind.
function close() {
  const old = cur;
  cur = null; dirty = false;
  keepLocal();
  if (old && (old.lines.length || old.shown.length)) { closing.push(old); keepClosing(); saveClosed(); }
  changed();
  return old;
}
let savingClosed = false;
async function saveClosed() {
  if (!ready || savingClosed) return;
  savingClosed = true;
  for (const s of [...closing]) {
    try { await put({ ...s, shared: shareOn(), auto: titleOf(s) }); } catch (err) { showProblem(err, 'Couldn’t save the session. Trying again', { key: 'session' }); break; }
    closing = closing.filter((x) => x !== s);
    keepClosing();
    if (onPage()) refreshList();
    nameSaved(s);
  }
  savingClosed = false;
}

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
    const row = list.find((x) => x.id === s.id);
    if (row) { if (row.title) s.title = row.title; s.archived = !!row.archived; } // renamed or archived while the AI was thinking
    try { await put({ ...s, auto: titleOf(s) }); } catch {}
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

async function flush() {
  saveClosed();
  if (!cur || !dirty || !ready) return;
  if (!cur.lines.length && !cur.shown.length) return;
  const rec = { ...cur, listenedMs: cur.listenedMs + (micAt ? Date.now() - micAt : 0), shared: shareOn(), auto: titleOf(cur) };
  dirty = false;
  try { await put(rec); } catch { dirty = true; }
  if (onPage()) refreshList();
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
    changed();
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
    changed();
  },
  // Everything the console decided, shown or not: each AI answer, each word-study reading, each meaning-check pick,
  // the screen blanked or cleared. What went wrong in a service can always be read back from here.
  event(kind, data = {}) {
    if (record.paused) return;
    const s = touch();
    (s.events ||= []).push({ ...clean(data), t: Date.now(), kind });
    keepLocal();
  },
  // a word of the last few lines, put right after it was written down (what was heard is kept in `events`)
  fixLine(lead, heard, text) {
    const last = (cur?.lines || []).slice(-40), now = swapAcross(last.map((l) => l.text), lead, heard, text);
    if (!now) return;
    last.forEach((l, i) => { l.text = now[i]; });
    cur.lines = cur.lines.filter((l) => l.text);
    dirty = true; keepLocal(); changed();
  },
  mic(on) {
    if (on && !micAt) { micAt = Date.now(); touch(); }
    if (!on && micAt) { touch().listenedMs += Date.now() - micAt; micAt = 0; keepLocal(); }
    changed();
  },
  // the sermon summary (js/summary.js) is kept with the service it belongs to
  setSummary(sum) {
    if (!cur) return;
    cur.summary = sum;
    dirty = true;
    keepLocal();
  },
  // "New": this one is over, and the next line heard starts a clean one
  end() {
    if (cur && micAt) { cur.listenedMs += Date.now() - micAt; micAt = Date.now(); }
    const had = cur && (cur.lines.length || cur.shown.length), old = close();
    return had ? titleOf(old) : '';
  },
};

/** the service being recorded right now (null before anything was heard or shown) */
export const currentRecord = () => cur;

/* ---------------- the Sessions page ---------------- */
let list = [], open = null, loaded = false;
let archive = false;          // looking at the archived ones
let picking = false, lastPick = '';
const picked = new Set();
const onPage = () => !$('sesRows')?.closest('[hidden]');
/** 'rec' while the microphone is on for it, 'now' while it's the current service with the microphone off, '' once it's over */
const stateOf = (id) => (cur && cur.id === id ? (micAt ? 'rec' : 'now') : '');
const nameOf = (s) => s.title || s.auto || 'Service';
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const clock = (t, t0) => { const s = Math.max(0, Math.round((t - t0) / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export async function refreshList() {
  if (!loaded) { $('sesRows').innerHTML = '<i class="ses-sk"></i>'.repeat(7); }
  await whenReady; // opened straight from a reload: where sessions are kept isn't known yet
  let got;
  try { got = await store.listSessions(); } catch (err) { showProblem(err, 'Couldn’t load your sessions', { key: 'sessions' }); }
  if (got) { list = got.filter((s) => !gone.has(s.id)); loaded = true; }
  withUnsaved();
  renderRows();
  if (!onPage()) return;
  const seen = shownRows();
  if (!open && seen.length) openSession(seen[0].id);
  if (!list.length) renderEmpty();
  backfill();
}
// the current service, and any that ended a moment ago, are listed before they're saved
function withUnsaved() {
  for (const s of [...closing, cur]) if (s && (s.lines.length || s.shown.length) && !list.some((x) => x.id === s.id)) list.unshift({ ...s, lines: undefined, shown: s.shown.length, auto: titleOf(s) });
}
// something was heard or shown, the microphone went on or off, or a service ended: the page follows as it happens
let soon = 0;
function changed() {
  if (!loaded || soon || !onPage()) return;
  soon = setTimeout(() => {
    soon = 0;
    withUnsaved();
    const row = cur && list.find((x) => x.id === cur.id);
    if (row) row.auto = titleOf(cur);
    renderRows();
    const was = $('sesDetail').dataset.state;
    if (open && (stateOf(open) || was)) openSession(open, true);
  }, 200);
}
export const sessionsThisMonth = async () => {
  const from = new Date(); from.setDate(1); from.setHours(0, 0, 0, 0);
  await whenReady;
  const all = loaded ? list : await store.listSessions().catch(() => []);
  return all.filter((s) => s.startedAt >= +from);
};

/** past services for the search box in the top bar: the ones whose name or date has every word of q, newest first */
let listedAt = 0;
export async function findSessions(q) {
  if (Date.now() - listedAt > 60000) { await whenReady; listedAt = Date.now(); list = (await store.listSessions()).filter((s) => !gone.has(s.id)); loaded = true; withUnsaved(); }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((s) => { const hay = `${s.title || ''} ${s.auto || ''} ${fmtDate(s.startedAt)}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    .map((s) => ({ kind: 'session', id: s.id, title: s.title || s.auto || 'Service', when: `${fmtDate(s.startedAt)} · ${fmtTime(s.startedAt)}`, shown: s.shown || 0 }));
}
export function showSession(id) { $('sesFilter').value = ''; archive = !!list.find((s) => s.id === id)?.archived; pick(false); return openSession(id); }

// which part of the list a service belongs under: the recent days by name, then month by month
function dayGroup(t) {
  const day = (x) => new Date(x).setHours(0, 0, 0, 0), ago = Math.round((day(Date.now()) - day(t)) / 864e5), d = new Date(t);
  return ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : ago < 7 ? 'Previous 7 days' : ago < 30 ? 'Previous 30 days'
    : d.toLocaleDateString(undefined, { month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
// the rows on show: this list or the archive, or everything the search box finds
function shownRows() {
  const q = ($('sesFilter').value || '').trim().toLowerCase();
  return list.filter((s) => (q ? `${s.title || ''} ${s.auto || ''} ${fmtDate(s.startedAt)}`.toLowerCase().includes(q) : !!s.archived === archive));
}
let drawn = '';
function renderRows() {
  if (!loaded) return;
  const q = ($('sesFilter').value || '').trim(), rows = shownRows(), kept = list.filter((s) => !s.archived), away = list.length - kept.length;
  if (archive && !away) { archive = false; return renderRows(); }
  $('sesTitle').innerHTML = archive ? `<button type="button" class="ses-back" title="Back to your sessions">${icon('prev', 15)}Archived</button>` : 'Sessions';
  $('sesWhere').textContent = archive ? `${away} archived`
    : kept.length ? `${kept.length} service${kept.length === 1 ? '' : 's'}, ${fmtDur(kept.reduce((n, s) => n + (s.listenedMs || 0), 0))} live` : '';
  let group = '';
  const html = rows.map((s) => {
    const g = dayGroup(s.startedAt), head = g === group ? '' : `<h3 class="ses-day">${esc(g)}</h3>`, near = g === 'Today' || g === 'Yesterday';
    group = g;
    const rec = stateOf(s.id) === 'rec', name = nameOf(s), on = open === s.id, sel = picked.has(s.id);
    const when = near ? fmtTime(s.startedAt) : new Date(s.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return `${head}<div class="ses-item${on && !picking ? ' on' : ''}${sel ? ' sel' : ''}" data-id="${esc(s.id)}">
      <button type="button" class="ses-row" ${picking ? `role="checkbox" aria-checked="${sel}" ${rec ? 'disabled' : ''}` : on ? 'aria-current="true"' : ''}>${picking ? `<i class="ses-tick">${icon('check', 12)}</i>` : ''}${rec ? '<i class="ses-now"></i>' : ''}<b data-tip-cut title="${esc(name)}">${esc(name)}</b>${q && s.archived ? `<span class="ses-in">Archived</span>` : ''}<time>${esc(when)}</time></button>
      ${picking ? '' : `<button type="button" class="ses-more" aria-haspopup="menu" aria-label="Rename, archive or delete ${esc(name)}">${icon('more', 16)}</button>`}</div>`;
  }).join('') || (q ? `<p class="muted pad">Nothing matches “${esc(q)}”.</p>` : '');
  const foot = picking || archive || q || !away ? '' : `<button type="button" class="ses-away">${icon('archive', 15)}<b>Archived</b><time>${away}</time></button>`;
  if (html + foot !== drawn || !$('sesRows').querySelector('.ses-item')) { const glide = flip($('sesRows'), '.ses-item', (x) => x.dataset.id); drawn = html + foot; $('sesRows').innerHTML = drawn; glide(); }
  renderBar(rows);
}

/* ---------------- choosing several, archiving, deleting ---------------- */
function renderBar(rows = shownRows()) {
  const bar = $('sesBar'), n = picked.size, can = rows.filter((s) => stateOf(s.id) !== 'rec');
  bar.hidden = !picking;
  $('sesPick').hidden = !list.length;
  $('sesPick').setAttribute('aria-pressed', String(picking));
  if (!picking) return;
  const every = can.length > 0 && can.every((s) => picked.has(s.id)), away = n > 0 && [...picked].every((id) => list.find((s) => s.id === id)?.archived);
  bar.innerHTML = `<button type="button" class="ses-every" role="checkbox" aria-checked="${every ? 'true' : n ? 'mixed' : 'false'}" data-b="all"><i class="ses-tick">${icon(n && !every ? 'minus' : 'check', 12)}</i>${n ? `${n} selected` : 'Select all'}</button>
    <span><button type="button" data-b="${away ? 'restore' : 'archive'}" title="${away ? 'Put back' : 'Archive: out of the list, nothing lost'}" ${n ? '' : 'disabled'}>${icon(away ? 'unarchive' : 'archive', 16)}</button><button type="button" class="del" data-b="delete" title="Delete" ${n ? '' : 'disabled'}>${icon('trash', 16)}</button><button type="button" class="ses-done" data-b="done">Done</button></span>`;
}
function pick(on, id = '') {
  picking = on; picked.clear(); lastPick = id;
  if (id) picked.add(id);
  renderRows();
}
function toggle(id, range) {
  const ids = shownRows().map((s) => s.id).filter((x) => stateOf(x) !== 'rec');
  if (range && lastPick && ids.includes(lastPick)) {
    const [a, b] = [ids.indexOf(lastPick), ids.indexOf(id)].sort((x, y) => x - y);
    ids.slice(a, b + 1).forEach((x) => picked.add(x));
  } else if (picked.has(id)) picked.delete(id); else picked.add(id);
  lastPick = id;
  renderRows();
}
const many = (ids) => (ids.length === 1 ? nameOf(list.find((s) => s.id === ids[0]) || {}) : `${ids.length} sessions`);

// what: 'archive' | 'restore' | 'delete'. The list changes at once; if a save fails it goes back to what's really stored
async function act(what, ids, anchor) {
  ids = ids.filter((id) => stateOf(id) !== 'rec');
  if (!ids.length) return;
  const name = many(ids), seen = shownRows().map((s) => s.id);
  if (what === 'delete' && !(await ask(anchor, { title: ids.length === 1 ? `Delete “${name}”?` : `Delete ${name}?`, body: ids.length === 1 ? 'Its transcript can’t be brought back.' : 'Their transcripts can’t be brought back.' }))) return;
  const mine = cur && ids.includes(cur.id) ? cur : null; // the current service, microphone off: it's over
  if (mine) { cur = null; dirty = false; keepLocal(); }
  if (what === 'delete') {
    ids.forEach((id) => gone.add(id));
    closing = closing.filter((s) => !gone.has(s.id)); keepClosing();
    list = list.filter((s) => !gone.has(s.id));
  } else for (const s of list) if (ids.includes(s.id)) s.archived = what === 'archive';
  if (ids.includes(open)) { // go to the nearest one still there
    const left = shownRows().map((s) => s.id), at = seen.indexOf(open);
    open = seen.slice(at).concat(seen.slice(0, at).reverse()).find((id) => left.includes(id)) || null;
    if (open) openSession(open); else renderEmpty();
  }
  picking = false; picked.clear();
  renderRows();
  const one = async (id) => {
    if (what === 'delete') { await saving; return store.deleteSession(id); }
    const s = mine?.id === id ? mine : closing.find((x) => x.id === id) || await store.getSession(id);
    s.archived = what === 'archive';
    return put({ ...s, auto: titleOf(s) });
  };
  try { for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map(one)); } catch (err) {
    if (what === 'delete') ids.forEach((id) => gone.delete(id));
    showProblem(err, what === 'delete' ? 'Couldn’t delete them all' : 'Couldn’t move them all', { key: 'ses-act' });
    return refreshList();
  }
  if (what === 'archive') notify('ok', 'Archived', name, { key: 'ses-act', actions: [{ label: 'Undo', run: () => act('restore', ids) }] });
  else notify('ok', what === 'delete' ? 'Deleted' : 'Back in your sessions', name, { key: 'ses-act' });
}

const menu = Object.assign(document.createElement('div'), { className: 'ses-menu', popover: 'auto' });
menu.setAttribute('role', 'menu');
function openMenu(id, at) {
  const s = list.find((x) => x.id === id); if (!s) return;
  const rec = stateOf(id) === 'rec', item = (k, ic, t, cls = '') => `<button type="button" role="menuitem" data-m="${k}" class="${cls}">${icon(ic, 15)}${t}</button>`;
  menu.innerHTML = item('rename', 'edit', 'Rename') + item('export', 'download', 'Export') + (rec ? '' : item('select', 'select', 'Select') + (s.archived ? item('restore', 'unarchive', 'Put back') : item('archive', 'archive', 'Archive')) + item('delete', 'trash', 'Delete', 'del'));
  menu.onclick = async (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
    menu.hidePopover();
    if (m === 'select') pick(true, id);
    else if (m === 'rename') { await openSession(id); const t = $('sdTitle'); t?.focus(); t?.select(); }
    else if (m === 'export') { try { exportText(cur?.id === id ? cur : await store.getSession(id)); } catch (err) { showProblem(err, 'Couldn’t export it'); } }
    else act(m, [id], document.querySelector(`.ses-item[data-id="${CSS.escape(id)}"] .ses-more`));
  };
  if (!menu.isConnected) document.body.append(menu);
  const row = document.querySelector(`.ses-item[data-id="${CSS.escape(id)}"]`);
  menu.onbeforetoggle = (e) => row?.classList.toggle('menu', e.newState === 'open'); // its row stays lit while the menu is open
  menu.showPopover();
  const z = uiScale();
  placePopover(menu, at.top / z, at.left / z);
  menu.firstElementChild.focus({ preventScroll: true });
}

// one service as a single timeline: what he said, and in its place each thing that went up
const KIND = { verse: 'book', wordverse: 'book', strongs: 'translate', song: 'music', slide: 'church', logo: 'church', media: 'image' };
function timeline(s, live, words) {
  const t0 = s.startedAt, short = (t) => clock(t, t0).replace(/^0:/, ''), said = s.lines || [], up = s.shown || [];
  let lastT = -Infinity;
  const all = [...said.map((l) => ({ t: l.t, l })), ...up.map((x, i) => ({ t: x.t, x, i }))].sort((a, b) => a.t - b.t).map(({ t, l, x, i }) => {
    if (l) { const show = t - lastT >= 20000; if (show) lastT = t; return `<p class="tl-said"><time${show ? '' : ' class="q"'}>${short(t)}</time><span>${esc(l.text)}</span></p>`; }
    const about = [x.part, x.word && wordText(x.word), x.out && `without “${x.out}”`, x.why && whyText(x.why)].filter(Boolean).join(', ');
    return `<div class="tl-up"><time>${short(t)}</time><div>${icon(KIND[x.type] || 'screen', 16)}<b>${esc(x.label)}</b><span data-tip-cut title="${esc(about)}">${esc(about)}</span>${x.payload ? `<button type="button" data-show="${i}" title="Show again">Show again</button>` : ''}</div></div>`;
  }).join('');
  return `<div class="tl" data-f="all">
    <div class="tl-head">
      <div><textarea id="sdTitle" rows="1" aria-label="Session name" spellcheck="false" onkeydown="if (event.key === 'Enter') { event.preventDefault(); this.blur(); }">${esc(s.title || titleOf(s))}</textarea>
        <p class="tl-facts">${live === 'rec' ? '<span class="rec"><i class="ses-now"></i>Recording now</span>' : live ? '<span>Current service</span>' : ''}<span>${esc(fmtDate(t0))}, ${esc(fmtTime(t0))}</span><span>${esc(fmtDur((s.endedAt || t0) - t0))}</span><span>${esc(fmtDur(s.listenedMs || 0))} listening</span><span>${words.toLocaleString()} words</span></p></div>
      <div class="tl-acts">
        ${said.length ? `<button type="button" data-a="summary" title="${s.summary ? 'Summary: its text, slide and QR code' : 'Summarise: the AI writes a title and key points, with a slide and a QR code'}">${icon('summary', 15)}${s.summary ? 'Summary' : 'Summarise'}</button>` : ''}
        <button type="button" data-a="export" title="Export: the transcript as a text file">${icon('download', 15)}Export</button>
        ${live === 'rec' ? '' : `<button type="button" data-a="${s.archived ? 'restore' : 'archive'}" title="${s.archived ? 'Put back' : 'Archive: out of the list, nothing lost'}">${icon(s.archived ? 'unarchive' : 'archive', 15)}</button><button type="button" data-a="delete" class="danger-ghost" title="Delete">${icon('trash', 15)}</button>`}
      </div>
    </div>
    <div class="tl-tabs"><button type="button" data-f="all" aria-pressed="true">Everything</button><button type="button" data-f="said" aria-pressed="false">Transcript</button><button type="button" data-f="up" aria-pressed="false">On screen <em>${up.length}</em></button></div>
    <div class="tl-body">${all || '<p class="none">Nothing was heard or shown in this session.</p>'}</div>
  </div>`;
}
function filterTimeline(e) {
  const b = e.target.closest('.tl-tabs button'); if (!b) return;
  const all = [...b.parentElement.children], was = all.findIndex((x) => x.getAttribute('aria-pressed') === 'true'), now = all.indexOf(b);
  if (was !== now) enter(b.closest('.tl').querySelector('.tl-body'), { x: now > was ? 28 : -28 });
  b.closest('.tl').dataset.f = b.dataset.f;
  for (const x of b.parentElement.children) x.setAttribute('aria-pressed', String(x === b));
}
function renderEmpty() {
  $('sesDetail').innerHTML = `<div class="ses-empty">${icon('clock', 28)}<h2>No sessions yet</h2>
    <p>When you start listening or put something on screen, Pneuma keeps a record of the service here: the full transcript, every verse shown and when. Press <b>New</b> above the transcript to close one and start the next.</p></div>`;
}

// again: the same service redrawn (it's being recorded, or just ended): stay where the reader is
async function openSession(id, again = false) {
  open = id;
  if (!again) renderRows();
  let s;
  try { s = cur?.id === id ? cur : closing.find((x) => x.id === id) || await store.getSession(id); } catch (err) { return showProblem(err, 'Couldn’t open that session'); }
  const det = $('sesDetail');
  if (open !== id || (again && document.activeElement?.id === 'sdTitle')) return;
  const words = (s.lines || []).reduce((n, l) => n + l.text.split(/\s+/).length, 0);
  const live = stateOf(id), top = det.scrollTop, end = det.scrollHeight - det.clientHeight - top < 60, f = det.querySelector('.tl')?.dataset.f;
  det.innerHTML = timeline(live === 'rec' ? { ...s, listenedMs: s.listenedMs + Date.now() - micAt, endedAt: Date.now() } : s, live, words);
  det.dataset.state = live;
  if (!again) enter(det.firstElementChild, { y: 12 });
  det.querySelector('.tl-tabs').onclick = filterTimeline;
  if (again && f) det.querySelector(`.tl-tabs [data-f="${f}"]`).click();
  det.scrollTop = !again ? 0 : live && end ? det.scrollHeight : top;
  det.querySelector('#sdTitle').onchange = async (e) => {
    s.title = e.target.value.trim();
    const row = list.find((x) => x.id === id);
    if (row) row.title = s.title;
    renderRows();
    if (s === cur) { dirty = true; keepLocal(); flush(); return; }
    try { await put({ ...s, archived: !!row?.archived }); } catch (err) { showProblem(err, 'Couldn’t rename it'); }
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
        try { await put(s); } catch (err) { showProblem(err, 'Couldn’t save the summary', { key: 'summary-save' }); }
      });
    }
    if (['archive', 'restore', 'delete'].includes(a)) act(a, [id], e.target.closest('[data-a]'));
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
  try { closing = JSON.parse(localStorage.getItem(CLOSING) || '[]'); } catch {}
  const idAt = (e) => e.target.closest('.ses-item')?.dataset.id;
  $('sesRows').onclick = (e) => {
    const id = idAt(e), more = e.target.closest('.ses-more');
    if (e.target.closest('.ses-away')) { archive = true; $('sesRows').scrollTop = 0; renderRows(); const first = shownRows()[0]; if (first) openSession(first.id); return; }
    if (!id) return;
    if (more) { const b = more.getBoundingClientRect(); openMenu(id, { top: b.bottom + 4, left: b.left }); return; }
    if (picking) { toggle(id, e.shiftKey); return; }
    if ((e.metaKey || e.ctrlKey || e.shiftKey) && stateOf(id) !== 'rec') { const from = open; pick(true); if (e.shiftKey && from) { lastPick = from; toggle(id, true); } else toggle(id); return; }
    openSession(id);
  };
  $('sesRows').oncontextmenu = (e) => { const id = idAt(e); if (id && !picking) { e.preventDefault(); openMenu(id, { top: e.clientY, left: e.clientX }); } };
  $('sesTitle').onclick = (e) => { if (!e.target.closest('.ses-back')) return; archive = false; pick(false); const first = shownRows()[0]; if (first) openSession(first.id); };
  $('sesPick').onclick = () => pick(!picking);
  $('sesBar').onclick = (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b; if (!b) return;
    if (b === 'done') return pick(false);
    if (b !== 'all') return act(b, [...picked], e.target.closest('[data-b]'));
    const can = shownRows().filter((s) => stateOf(s.id) !== 'rec').map((s) => s.id), every = can.every((id) => picked.has(id));
    picked.clear(); if (!every) can.forEach((id) => picked.add(id));
    renderRows();
  };
  document.addEventListener('keydown', (e) => {
    if (menu.matches(':popover-open') && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); const b = [...menu.children], i = b.indexOf(document.activeElement); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus(); }
    else if (e.key === 'Escape' && picking && onPage() && !document.querySelector(':popover-open:not(#tip)')) pick(false);
  });
  $('sesFilter').oninput = renderRows;
  setInterval(() => flush(), 15000);
  addEventListener('pagehide', () => { keepLocal(); flush(); });
}
// call once the store knows where things are saved
export function sessionsReady() {
  ready = true;
  nowReady();
  if (cur && Date.now() - cur.endedAt > GAP) close();
  flush();
}
