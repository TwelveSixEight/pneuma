// Sermon summary. At the end of the sermon the operator opens this: the AI reads the whole transcript (and the
// verses that went on screen) and writes a title, a short summary and the key points, each with the Bible references
// behind it. The operator checks and edits it, puts it on the projector, and publishes a page for the congregation:
// a QR code on the screen opens it on their phones, to read and download (PDF or text). See src/sermon.js.
// References: the AI may only use verses shown on screen or clearly named in the transcript (the server drops the rest).

import { detectReferences } from './detect.js';
import { versePayload, refLabel } from './bible.js';
import { acct, lease, startLease, stopLease } from './account.js';
import { notify, showProblem } from './notify.js';
import { icon } from './icons.js';
import { ask } from './confirm.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uniq = (a) => [...new Set(a.filter(Boolean))];

let o = {};          // { show(payload), church(), accent(), hasKey() }
let rec = null;      // the service (session record) being summarised
let save = null;     // keeps the summary with that service
let data = null;     // { title, summary, keynotes: [{ point, detail, refs }], transcript, page: { id, editKey, url }, changed }
let view = 'empty';  // empty | busy | edit
let problem = '';
let saveT = 0;
let who = '';       // the pastor's name; remembered on this computer for the next sermon
const WHO_KEY = 'pneuma-preacher';
const savedWho = () => { try { return localStorage.getItem(WHO_KEY); } catch { return null; } };
const keepWho = () => { try { localStorage.setItem(WHO_KEY, who); } catch {} };

// "Prophet Elijah Mensah" → called "Prophet Elijah"; a bare "John Mensah" is Pastor John Mensah, called "Pastor John"
const TITLE = /^(pastor|pst|ps|prophet|prophetess|apostle|bishop|archbishop|reverend|rev|evangelist|elder|deacon|deaconess|minister|overseer|chaplain|father|fr|dr|doctor|prof|brother|bro|sister|sis|lady|mama|papa|daddy|mummy|senior|snr|lead|associate|assistant|resident|youth|very|most|right|rt)\.?$/i;
function speaker(name) {
  const words = String(name || '').trim().split(/\s+/).filter((w) => w && !/^(mr|mrs|ms|miss)\.?$/i.test(w));
  if (!words.length) return { full: '', call: '' };
  let n = 0;
  while (n < words.length && TITLE.test(words[n])) n++;
  const title = words.slice(0, n).map((w) => (/^(pst|ps)\.?$/i.test(w) ? 'Pastor' : w[0].toUpperCase() + w.slice(1))).join(' ') || 'Pastor';
  const rest = words.slice(n);
  return { full: [title, ...rest].join(' '), call: [title, ...rest.slice(0, 1)].join(' ') };
}

/* ---------------- what the sermon gives us ---------------- */
function sources(r) {
  const shown = [], words = [];
  for (const x of r.shown || []) {
    if ((x.type === 'verse' || x.type === 'wordverse') && x.payload?.ref) shown.push(refLabel(x.payload.ref));
    else if (x.type === 'verse' || x.type === 'wordverse') shown.push(x.label);
    if (x.type === 'strongs' || x.type === 'wordverse') words.push(x.payload?.x ? `${x.payload.x} (${x.payload.id})` : x.label);
  }
  // references he named clearly (book, chapter and verse), even if they never went on screen
  const cited = [];
  for (const l of r.lines || []) for (const f of detectReferences(l.text)) if (f.confidence === 'high' && !f.passing) cited.push(refLabel(f.ref));
  return { shown: uniq(shown), cited: uniq(cited), words: uniq(words) };
}
// the transcript in paragraphs: a new one after a pause of 12 seconds or more
function transcriptOf(r) {
  const out = [];
  let para = [], last = 0;
  for (const l of r.lines || []) {
    if (para.length && l.t - last > 12000) { out.push(para.join(' ')); para = []; }
    para.push(l.text);
    last = l.t;
  }
  if (para.length) out.push(para.join(' '));
  return out.join('\n\n');
}
const wordCount = (r) => (r.lines || []).reduce((n, l) => n + l.text.split(/\s+/).length, 0);

// a reference as typed ("rom 8:38-39") → the reference itself and its usual label ("Romans 8:38–39")
const parse = (label) => detectReferences(String(label).replace(/[–—]/g, '-'))[0]?.ref || null;
const canon = (label) => { const r = parse(label); return r ? refLabel(r) : String(label).trim(); };
const covers = (a, b) => a.book === b.book && a.ch === b.ch && (!a.v1 || (b.v1 && b.v1 >= a.v1 && (b.v2 || b.v1) <= (a.v2 || a.v1)));
// the scriptures for the page, without repeats: a verse inside a passage already listed is left out
function scriptureList(labels) {
  const out = [];
  for (const label of labels.map(canon)) {
    const r = parse(label);
    if (out.some((x) => x.label === label || (r && x.ref && covers(x.ref, r)))) continue;
    out.push({ label, ref: r });
  }
  return out.slice(0, 40);
}
// "Romans 8:28–30" → the KJV words, for the congregation's page
function verseFor({ label, ref }) {
  if (!ref?.v1) return { ref: label, text: '' };
  const p = versePayload(ref, 8);
  return { ref: label, text: p.verses.map((v) => (p.verses.length > 1 ? `${v.n} ${v.t}` : v.t)).join(' '), tr: 'KJV' };
}
const splitRefs = (s) => String(s || '').split(/\s*[;,]\s*(?=[1-3]?\s?[A-Za-z])/).map((x) => x.trim()).filter(Boolean);

/* ---------------- AI and publishing ---------------- */
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || (r.status === 404 ? 'This server can’t do that (it needs the online version of Pneuma).' : `HTTP ${r.status}`));
  return d;
}
// the AI costs credit: it needs the live lease, like listening. Not listening right now? Take one for the moment.
async function withLease(fn) {
  if (!acct.on || lease.id) return fn();
  const r = await startLease();
  if (!r.ok) {
    throw new Error(r.reason === 'no_hours' ? 'There are no live hours left this month, and the summary needs them. Add hours in Account.'
      : r.reason === 'room_busy' || r.reason === 'rooms_full' ? 'Another computer is listening in this room. Write the summary from there, or once it stops.'
      : r.error || 'Couldn’t reach Pneuma. Check the internet.');
  }
  try { return await fn(); } finally { stopLease(); }
}

async function generate() {
  if (!o.hasKey()) { problem = 'The AI isn’t set up on this server (no OpenRouter key).'; render(); return; }
  const before = view;
  view = 'busy'; problem = ''; render();
  try {
    const src = sources(rec);
    const r = await withLease(() => post('/api/summary', { transcript: transcriptOf(rec), ...src, church: o.church(), preacher: speaker(who).call }));
    data = { ...(data || {}), title: r.title, summary: r.summary, short: r.short || '', keynotes: r.keynotes, preacher: who, transcript: data?.transcript ?? false, changed: true };
    view = 'edit';
    keep(true);
  } catch (err) {
    problem = err.message;
    view = before === 'busy' ? (data ? 'edit' : 'empty') : before;
  }
  render();
}

function sermonForPage() {
  const refs = scriptureList([...data.keynotes.flatMap((k) => k.refs), ...sources(rec).shown]);
  const d = new Date(rec.startedAt || Date.now());
  return {
    title: data.title, summary: data.summary,
    keynotes: data.keynotes.filter((k) => k.point || k.detail).map((k) => ({ ...k, refs: uniq(k.refs.map(canon)) })),
    verses: refs.map(verseFor),
    church: o.church(), preacher: speaker(who).full, accent: o.accent(),
    date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    transcript: data.transcript ? transcriptOf(rec) : '',
  };
}
async function publish() {
  const r = await post('/api/sermon', { id: data.page?.id, editKey: data.page?.editKey, church: acct.church?.id || '', sermon: sermonForPage() });
  data.page = { id: r.id, editKey: r.editKey, url: r.url };
  data.changed = false;
  keep(true);
  return r.url;
}

/* ---------------- projector ---------------- */
// what goes on the screen: the short version, else the first sentence or two of the summary
const firstSentences = (t) => (String(t || '').replace(/\s+/g, ' ').trim().match(/.+?(?:[.!?](?=\s|$)|$)/g) || []).slice(0, 2).join('').trim();
const screenText = () => String(data.short || '').trim() || firstSentences(data.summary);
function showSummary() {
  if (!screenText()) { problem = 'Write a short summary first: it’s what goes on the screen.'; render(); return; }
  o.show({ type: 'summary', label: 'Sermon summary', title: data.title, church: o.church(), summary: screenText() });
  notify('ok', 'On screen', 'Sermon summary');
}
async function showQR(btn) {
  btn.disabled = true;
  try {
    const url = data.page && !data.changed ? data.page.url : await publish();
    o.show({ type: 'qr', label: 'Sermon QR code', url, title: data.title, church: o.church() });
    notify('ok', 'On screen', 'QR code for the sermon page');
  } catch (err) { problem = err.message; }
  btn.disabled = false;
  render();
}

/* ---------------- keeping it ---------------- */
function keep(now = false) {
  clearTimeout(saveT);
  const go = () => save?.(JSON.parse(JSON.stringify(data)));
  if (now) go(); else saveT = setTimeout(go, 600);
}

/* ---------------- the dialog ---------------- */
// a key point's scriptures: small chips, with a short box at the end for adding another
const refsHTML = (k) => `${k.refs.map((r, n) => `<span class="sum-ref">${esc(r)}<button type="button" data-a="rmref" data-n="${n}" title="Remove ${esc(r)}" aria-label="Remove ${esc(r)}">${icon('close', 10)}</button></span>`).join('')}<input data-k="addref" placeholder="+ Scripture" aria-label="Add a scripture" title="Type a reference, e.g. John 3:16, and press Enter" autocomplete="off" spellcheck="false">`;
function addRefs(input) {
  const typed = splitRefs(input.value);
  if (!typed.length) return;
  const li = input.closest('li'), k = data.keynotes[+li.dataset.i];
  k.refs = uniq([...k.refs, ...typed.map(canon)]);
  li.querySelector('.sum-refs').innerHTML = refsHTML(k);
  touched();
}
// where the published page is; nothing until there is one
function shareHTML() {
  const page = data.page;
  if (!page) return '';
  return `<div class="sum-share">
      <span class="sum-qr">${globalThis.pneumaQR.svg(page.url, { margin: 3 })}</span>
      <div class="sum-link"><a href="${esc(page.url)}" target="_blank" rel="noopener">${esc(page.url.replace(/^https?:\/\//, ''))}</a>
        <span>${data.changed ? 'You’ve made changes since it was published.' : 'Published. Anyone with the link or the QR code can read and download it.'}</span></div>
      <button type="button" data-a="copy">Copy link</button>
      ${data.changed ? '<button type="button" class="primary" data-a="publish">Update page</button>' : ''}
    </div>`;
}
// something was edited: keep it, and say so under the published link (without redrawing the field being typed in)
function touched() {
  if (!data.changed) {
    data.changed = true;
    const share = $('sumDlg').querySelector('.sum-share');
    if (share) share.outerHTML = shareHTML();
  }
  keep();
}

const whoHTML = () => `<label class="sum-who"><span>Preacher’s name</span><input data-f="preacher" value="${esc(who)}" placeholder="e.g. John Mensah, or Prophet John Mensah" maxlength="80" autocomplete="off" spellcheck="false"></label>`;
// a new name: use it on the page, and in place of "the preacher" (or the old name) in what's already written
function rename(name) {
  const old = speaker(who);
  who = name.replace(/\s+/g, ' ').trim();
  keepWho();
  if (!data) return;
  data.preacher = who;
  const now = speaker(who);
  if (now.call) {
    const literal = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // every way they could already be named, longest first, swapped in one pass so a new name is never swapped again
    const known = uniq([now.full, now.call, old.full, old.call]).sort((a, b) => b.length - a.length).map(literal);
    const re = new RegExp(`\\b[Tt]he (?:preacher|pastor|speaker)\\b|(?<!\\w)(?:${known.join('|')})(?!\\w)`, 'g');
    const swap = (t) => String(t || '').replace(re, (m) => (m === now.full ? m : now.call));
    data.summary = swap(data.summary);
    if (data.short) data.short = swap(data.short);
    for (const k of data.keynotes) { k.point = swap(k.point); k.detail = swap(k.detail); }
  }
  // update the fields in place: redrawing would swallow the click that took the cursor out of the name box
  const dlg = $('sumDlg');
  dlg.querySelector('[data-f="summary"]').value = data.summary;
  dlg.querySelector('[data-f="short"]').value = data.short || '';
  for (const li of dlg.querySelectorAll('.sum-kps li')) for (const k of ['point', 'detail']) li.querySelector(`[data-k="${k}"]`).value = data.keynotes[+li.dataset.i][k];
  data.changed = false; // so touched() redraws the "published" line
  touched();
  keep(true);
}

function render() {
  const dlg = $('sumDlg');
  const src = sources(rec), words = wordCount(rec);
  const when = new Date(rec.startedAt || Date.now());
  const head = `<div class="sum-head">
      <div><h3>${icon('sparkles', 16)}Sermon summary</h3>
      <p>${esc(when.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${words.toLocaleString()} words heard · ${src.shown.length} verse${src.shown.length === 1 ? '' : 's'} on screen</p></div>
      <button type="button" class="icon-btn" data-a="close" title="Close (Esc)">${icon('close', 16)}</button>
    </div>`;
  const err = problem ? `<p class="sum-err" role="alert">${esc(problem)}</p>` : '';
  let body = '', foot = '';
  if (view === 'busy') {
    body = `<div class="sum-busy"><span class="sum-spin"></span><b>Reading the sermon…</b><span>Writing the title and key points from ${words.toLocaleString()} words. This takes a few seconds.</span></div>`;
  } else if (view === 'empty') {
    body = `<div class="sum-empty">
        <p>The AI reads everything Pneuma heard and writes a <b>title</b>, a short <b>summary</b> and the <b>key points</b>, each with the scriptures behind it. You check it, put it on the screen, and show a <b>QR code</b> so everyone can take the sermon home on their phone.</p>
        <p class="muted">Only verses that went on screen or that the preacher clearly named are used as references.</p>
        ${whoHTML()}
        <div class="sum-acts"><button type="button" class="primary" data-a="ai">${icon('sparkles', 15)}Write the summary</button>
        <button type="button" data-a="blank">Write it myself</button></div>
      </div>`;
  } else {
    body = `<input class="sum-title" data-f="title" value="${esc(data.title)}" maxlength="140" placeholder="Sermon title" aria-label="Title" spellcheck="true">
      ${whoHTML()}
      <textarea class="sum-intro" data-f="summary" rows="2" maxlength="2000" placeholder="A short summary of the sermon" aria-label="Summary">${esc(data.summary)}</textarea>
      <div class="sum-kh"><span>On the screen</span><em>one or two sentences; left empty, the summary’s first two are used</em></div>
      <textarea class="sum-intro" data-f="short" rows="2" maxlength="240" placeholder="${esc(firstSentences(data.summary))}" aria-label="Text for the screen">${esc(data.short || '')}</textarea>
      <div class="sum-kh"><span>Key points</span><em>shown on the sermon page</em></div>
      <ol class="sum-kps">${data.keynotes.map((k, i) => `<li data-i="${i}">
          <span class="sum-n">${i + 1}</span>
          <div class="sum-k">
            <input data-k="point" value="${esc(k.point)}" placeholder="The key point, in a short sentence" aria-label="Key point ${i + 1}" maxlength="240">
            <textarea data-k="detail" rows="1" placeholder="A sentence or two on what was said about it" aria-label="Detail" maxlength="1200">${esc(k.detail)}</textarea>
            <div class="sum-refs">${refsHTML(k)}</div>
          </div>
          <div class="sum-kbtns">
            <button type="button" data-a="up" title="Move up" ${i ? '' : 'disabled'}>${icon('up', 13)}</button>
            <button type="button" data-a="del" title="Remove this point">${icon('close', 13)}</button>
          </div>
        </li>`).join('')}</ol>
      <button type="button" class="sum-add" data-a="add">+ Add a key point</button>
      <label class="sum-check"><input type="checkbox" data-f="transcript" ${data.transcript ? 'checked' : ''}><span>Put the full transcript on the sermon page too</span></label>`;
    foot = `<div class="sum-foot">${shareHTML()}
      <div class="sum-acts">
        <button type="button" class="sum-quiet" data-a="ai" title="Write the summary again from the transcript (your edits are replaced)">${icon('sparkles', 14)}Rewrite with AI</button>
        <span class="sp"></span>
        ${data.page ? '' : '<button type="button" class="sum-quiet" data-a="publish" title="Publish the sermon page without putting its QR code on the screen">Publish page only</button>'}
        <button type="button" data-a="show">${icon('tv', 15)}Show on screen</button>
        <button type="button" class="primary" data-a="qr" title="Publishes a page with this summary for the congregation to open on their phones, and puts its QR code on the screen">${icon('screen', 15)}Show QR code</button>
      </div></div>`;
  }
  const top = dlg.querySelector('.sum-body')?.scrollTop || 0;
  dlg.innerHTML = `${head}<div class="sum-body">${err}${body}</div>${foot}`;
  dlg.querySelector('.sum-body').scrollTop = top;
}

function onInput(e) {
  const f = e.target.dataset.f, k = e.target.dataset.k;
  if (!data && f !== 'preacher') return;
  if (k === 'addref') { if (e.type === 'change') addRefs(e.target); return; }
  if (f === 'preacher') { if (e.type === 'change') rename(e.target.value); return; }
  if (f === 'transcript') data.transcript = e.target.checked;
  else if (f) data[f] = e.target.value;
  else if (k) data.keynotes[+e.target.closest('li').dataset.i][k] = e.target.value;
  else return;
  touched();
}
function onKey(e) {
  if (e.key !== 'Enter' || e.target.dataset.k !== 'addref') return;
  e.preventDefault();
  const li = e.target.closest('li');
  addRefs(e.target);
  li.querySelector('[data-k="addref"]').focus();
}

async function onClick(e) {
  const btn = e.target.closest('[data-a]');
  if (!btn) return;
  const a = btn.dataset.a;
  problem = '';
  if (a === 'close') return $('sumDlg').close();
  if (a === 'rmref') {
    const li = btn.closest('li'), k = data.keynotes[+li.dataset.i];
    k.refs.splice(+btn.dataset.n, 1);
    li.querySelector('.sum-refs').innerHTML = refsHTML(k);
    return touched();
  }
  if (a === 'ai') {
    if (data?.keynotes?.length && !(await ask(btn, { title: 'Write the summary again?', body: 'The AI reads the transcript again. Your edits to this summary are replaced.', ok: 'Rewrite', danger: false }))) return;
    return generate();
  }
  if (a === 'blank') { data = { title: '', summary: '', short: '', preacher: who, keynotes: [{ point: '', detail: '', refs: [] }], transcript: false, changed: true }; view = 'edit'; keep(true); return render(); }
  if (a === 'add') { data.keynotes.push({ point: '', detail: '', refs: [] }); data.changed = true; keep(); render(); $('sumDlg').querySelector('.sum-kps li:last-child input')?.focus(); return; }
  if (a === 'del' || a === 'up') {
    const i = +btn.closest('li').dataset.i;
    if (a === 'del') data.keynotes.splice(i, 1);
    else [data.keynotes[i - 1], data.keynotes[i]] = [data.keynotes[i], data.keynotes[i - 1]];
    data.changed = true; keep(); return render();
  }
  if (a === 'show') return showSummary();
  if (a === 'qr') return showQR(btn);
  if (a === 'publish') {
    btn.disabled = true;
    try { await publish(); notify('ok', 'Sermon page published', data.page.url.replace(/^https?:\/\//, '')); } catch (err) { problem = err.message; }
    return render();
  }
  if (a === 'copy') {
    try { await navigator.clipboard.writeText(data.page.url); notify('ok', 'Link copied', data.page.url.replace(/^https?:\/\//, '')); } catch (err) { showProblem(err, 'Couldn’t copy the link'); }
  }
}

/* ---------------- start ---------------- */
export function initSummary(opts) {
  o = opts;
  const dlg = $('sumDlg');
  dlg.addEventListener('input', onInput);
  dlg.addEventListener('change', onInput);
  dlg.addEventListener('keydown', onKey);
  dlg.addEventListener('click', onClick);
  dlg.addEventListener('close', () => { if (data) keep(true); });
}

/** open the summary for a service: `record` is its session, `onSave(summary)` keeps the summary with it */
export function openSummary(record, onSave, { auto = false } = {}) {
  rec = record;
  save = onSave;
  data = record.summary ? JSON.parse(JSON.stringify(record.summary)) : null;
  who = data?.preacher ?? savedWho() ?? '';
  problem = '';
  view = data?.keynotes ? 'edit' : 'empty';
  render();
  const dlg = $('sumDlg');
  if (!dlg.open) dlg.showModal();
  // "Sermon summary" at the end of the sermon: start writing straight away (the first time, ask for the name first)
  if (auto && view === 'empty' && o.hasKey() && wordCount(record) >= 40) {
    if (savedWho() === null) { keepWho(); dlg.querySelector('[data-f="preacher"]')?.focus(); }
    else generate();
  }
}
