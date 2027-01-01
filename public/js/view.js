// What the console shows and how it reads: the views (Everything, Sermon, Worship, Zen), the View settings, Zen's own
// verse, and the card that opens over a mark in the transcript. Kept on this computer.
import { icon } from './icons.js';
import { setUiPref, uiPref, uiScale, placePopover } from './scale.js';
import { go } from './pages.js';
import { melt } from './motion.js';

const $ = (id) => document.getElementById(id), root = document.documentElement;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'pneuma-view1';
const DEFAULT = { view: 'all', back: 'all', full: true, zenSize: 'm', zenWords: true, trSize: 'm', marks: 'ref', times: true, typing: true, bible: 'm', sure: true, calm: false, awake: true };
let P = { ...DEFAULT };
try { P = { ...P, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {} };
const VIEWS = [['all', 'Everything', 'The whole console'], ['sermon', 'Sermon', 'Screen, transcript and detected verses'], ['worship', 'Worship', 'Screen and songs'], ['zen', 'Zen', 'Only the verse and his words']];
if (!VIEWS.some(([v]) => v === P.view)) P.view = 'all';

/* ---------------- applying ---------------- */
const TR = { s: 13.5, m: 15, l: 17.5, xl: 21 }, BIBLE = { s: 14, m: 15.5, l: 18, xl: 21 }, ZEN = { s: .82, m: 1, l: 1.22 };
function apply() {
  const d = root.dataset;
  d.v = P.view; d.marks = P.marks; d.times = P.times ? 'on' : 'off'; d.typing = P.typing ? 'on' : 'off'; d.sure = P.sure ? 'on' : 'off'; d.calm = P.calm ? 'on' : 'off'; d.zenwords = P.zenWords ? 'on' : 'off';
  root.style.setProperty('--tr', `${TR[P.trSize]}px`); root.style.setProperty('--bible', `${BIBLE[P.bible]}px`);
  paint(); fitZen();
}
let ownsFull = false;
function setView(v) {
  if (v === P.view) return;
  if (v === 'zen') P.back = P.view;
  P.view = v; save();
  const draw = () => {
    apply();
    if (document.body.dataset.view !== 'live') go('live');
    if (v === 'worship') document.querySelector('[data-dock="songs"]').click();
    setUiPref(uiPref()); dispatchEvent(new Event('resize')); // the top bar and the projector preview measure themselves again
  };
  if (v === 'zen') draw(); else melt(draw); // Zen comes up in its own way
  if (v === 'zen' && P.full && !document.fullscreenElement && navigator.userActivation?.isActive) root.requestFullscreen?.().then(() => { ownsFull = true; }).catch(() => {});
  if (v !== 'zen' && ownsFull) { ownsFull = false; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  wake();
}
const leaveZen = () => setView(P.back === 'zen' ? 'all' : P.back);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && ownsFull) { ownsFull = false; if (P.view === 'zen') leaveZen(); } });
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input, select, textarea, [contenteditable]') || document.querySelector('dialog[open]')) return;
  if (e.key.toLowerCase() === 'z') { e.preventDefault(); if (P.view === 'zen') leaveZen(); else setView('zen'); }
  else if (e.key === 'Escape' && P.view === 'zen' && !document.querySelector('.pop:not([hidden]), .mic-menu:not([hidden])')) leaveZen();
});
$('zenExit').onclick = leaveZen;

/* ---------------- choosing: the View button, and Settings → View ---------------- */
const cards = () => VIEWS.map(([v, name, about]) => `<button type="button" class="vw" role="radio" data-set="view" data-to="${v}"><span class="vd vd-${v}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><b>${name}</b><em>${about}</em></button>`).join('');
$('viewPop').innerHTML = `<div class="vws" role="radiogroup" aria-label="View">${cards()}</div><button type="button" class="pop-link" id="viewAll">${icon('gear', 14)}View settings<kbd>Z</kbd></button>`;
const seg = (k, opts, name) => `<div class="ui-seg" role="radiogroup" aria-label="${name}">${opts.map(([v, t]) => `<button type="button" role="radio" data-set="${k}" data-to="${v}">${t}</button>`).join('')}</div>`;
const flip = (k, name) => `<label class="switch"><input type="checkbox" data-flip="${k}" aria-label="${name}"><span class="track"></span></label>`;
const row = (name, about, ctl) => `<div class="set-row"><div><b>${name}</b>${about ? `<p>${about}</p>` : ''}</div>${ctl}</div>`;
const box = (ic, name, about, rows) => `<div class="box"><div class="box-head"><span class="dot">${icon(ic, 13)}</span><div class="grow"><h2>${name}</h2>${about ? `<p>${about}</p>` : ''}</div></div>${rows}</div>`;
const SIZES = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'Largest']];
$('viewSet').innerHTML = box('view', 'View', 'What the Live page shows. The slides on the TVs stay the same.', `<div class="vws" role="radiogroup" aria-label="View">${cards()}</div>`)
  + box('zen', 'Zen', 'Move the mouse for the controls. Press Z to go in, Esc to leave.',
    row('Fill the whole screen', 'Hides the browser too while Zen is on.', flip('full', 'Fill the whole screen'))
    + row('His words', 'The live transcript under the verse.', flip('zenWords', 'His words'))
    + row('Verse size', '', seg('zenSize', SIZES.slice(0, 3), 'Verse size in Zen')))
  + box('transcript', 'Transcript', '',
    row('Text size', '', seg('trSize', SIZES, 'Transcript text size'))
    + row('Marks', 'What shows where a verse was picked up. Hover over one for the rest.', seg('marks', [['ref', 'Reference'], ['dot', 'Dot'], ['off', 'None']], 'Marks'))
    + row('Times', 'The time beside the text, once a minute.', flip('times', 'Times'))
    + row('Typing box', 'For testing without a microphone.', flip('typing', 'Typing box')))
  + box('book', 'Reading', '',
    row('Theme', 'For the console, not the slides.', seg('theme', [['light', 'Light'], ['system', 'System'], ['dark', 'Night']], 'Theme'))
    + row('Bible text size', '', seg('bible', SIZES, 'Bible text size'))
    + row('How sure it is', 'The High and Low labels on detected verses.', flip('sure', 'How sure it is'))
    + row('Less movement', 'Turns off the console’s animations.', flip('calm', 'Less movement'))
    + row('Keep this screen awake', 'While Pneuma is listening.', flip('awake', 'Keep this screen awake'))
    + row('Back to the standard view', 'Everything on this page as it came.', '<button type="button" id="viewReset">Reset</button>'));
function paint() {
  document.querySelectorAll('[data-set]').forEach((b) => { const k = b.dataset.set, on = (k === 'theme' ? root.dataset.pref : P[k]) === b.dataset.to; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  document.querySelectorAll('[data-flip]').forEach((c) => { c.checked = !!P[c.dataset.flip]; });
  $('viewBtn').classList.toggle('on', P.view !== 'all');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-set]'); if (!b) return;
  const { set: k, to } = b.dataset;
  if (k === 'view') { pop(false); setView(to); return; }
  if (k === 'theme') { if (root.dataset.pref !== to) document.querySelector(`#look [data-pref="${to}"]`).click(); return; }
  P[k] = to; save(); apply();
});
document.addEventListener('change', (e) => { const k = e.target.dataset?.flip; if (k) { P[k] = e.target.checked; save(); apply(); keepAwake(); } });
new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['data-pref'] });
$('viewReset').onclick = () => { const v = P.view; P = { ...DEFAULT }; if (v === 'zen') P.view = 'all'; save(); apply(); keepAwake(); dispatchEvent(new Event('resize')); };
const pop = (open) => { $('viewPop').hidden = !open; $('viewBtn').setAttribute('aria-expanded', String(open)); };
$('viewBtn').onclick = (e) => { e.stopPropagation(); pop($('viewPop').hidden); };
$('viewAll').onclick = () => { pop(false); if (P.view === 'zen') leaveZen(); go('settings'); document.querySelector('#setSide [data-pane="view"]').click(); };
document.addEventListener('pointerdown', (e) => { if (!$('viewPop').hidden && !e.target.closest('#viewPop, #viewBtn')) pop(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop(false); });

/* ---------------- Zen: the verse on the screen, set as type ---------------- */
// It listens to the same messages the projector gets, so it changes the moment the TVs do. Words, verses and songs are
// set here; a slide, picture or the logo shows as the slide itself.
const host = $('zenVerse'), chan = new BroadcastChannel('pneuma-display');
let shownKey = null;
const inside = (rs, i) => (rs || []).some(([a, b]) => i >= a && i < b);
function words(t, at, v) { // the translators' added words in italics; words he ruled out are left out, as on the TVs
  if (!v.add?.length && !v.out?.length) return esc(t);
  return [...t.matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)*\s*|[^A-Za-z]+/g)].map((m) => { const w = /^[A-Za-z]/.test(m[0]), i = at + m.index; return w && inside(v.out, i) ? '' : w && inside(v.add, i) ? `<i>${esc(m[0])}</i>` : esc(m[0]); }).join('');
}
function verseHTML(p) {
  const many = p.verses.length > 1;
  return p.verses.map((v) => { let at = 0; return (many ? `<sup>${v.n}</sup>` : '') + (v.parts ? v.parts.map((x) => { const h = x.hl ? `<mark>${esc(p.swap || x.t)}</mark>` : words(x.t, at, v); at += x.t.length; return h; }).join('') : words(v.t, 0, v)); }).join(' ');
}
function zenHTML(p) {
  if (!p || p.blank) return '';
  if ((p.type === 'verse' || p.type === 'wordverse') && p.verses?.length) return `<p class="zr">${esc(p.label)}<span>${esc(p.translation || '')}</span></p><p class="zt">${verseHTML(p)}</p>`;
  if (p.type === 'song') return `<p class="zr">${esc(p.title)}</p><p class="zt song">${(p.lines || []).map(esc).join('<br>')}</p>`;
  if (p.type === 'strongs') return `<p class="zr">${esc(p.lang)}<span>${esc(p.x || '')}</span></p><p class="zt" dir="auto">${esc(p.l)}</p><p class="zg">${esc(p.g || '')}</p>`;
  return null;
}
chan.addEventListener('message', (e) => {
  if (e.data?.kind !== 'show') return;
  const html = zenHTML(e.data.payload), key = html ?? 'slide';
  if (key === shownKey) return;
  shownKey = key;
  root.dataset.zen = html === null ? 'slide' : html ? 'words' : 'empty';
  for (const old of host.children) { old.classList.add('out'); setTimeout(() => old.remove(), 420); }
  if (html) { const el = document.createElement('div'); el.className = 'zs'; el.innerHTML = html; host.append(el); fitZen(); }
  requestAnimationFrame(() => dispatchEvent(new Event('resize')));
});
root.dataset.zen = 'empty';
chan.postMessage({ kind: 'hello' });
function fitZen() {
  const el = host.querySelector('.zs:not(.out)');
  if (!el || !host.clientHeight) return;
  const n = el.querySelector('.zt').textContent.length;
  let size = Math.round((n < 60 ? 68 : n < 130 ? 56 : n < 240 ? 46 : n < 420 ? 38 : 30) * ZEN[P.zenSize] * (host.clientWidth < 520 ? .7 : 1));
  el.style.setProperty('--zf', `${size}px`);
  while (size > 16 && el.offsetHeight > host.clientHeight) el.style.setProperty('--zf', `${size -= 2}px`);
}
new ResizeObserver(fitZen).observe(host);

// the controls come up when the mouse moves (or a finger taps, or the keyboard reaches them) and go again
let sleep = 0;
function wake() { root.classList.add('zen-awake'); clearTimeout(sleep); sleep = setTimeout(() => { if (document.querySelector('header.top .pop:not([hidden]), .mic-menu:not([hidden])') || document.querySelector('header.top:hover')) wake(); else root.classList.remove('zen-awake'); }, 2600); }
let mx = 0, my = 0;
addEventListener('pointermove', (e) => { if (P.view !== 'zen' || Math.abs(e.clientX - mx) + Math.abs(e.clientY - my) < 4) return; mx = e.clientX; my = e.clientY; wake(); }, { passive: true });
addEventListener('pointerdown', () => { if (P.view === 'zen') wake(); }, { passive: true });
addEventListener('focusin', () => { if (P.view === 'zen') wake(); });

// verses heard but not on screen: small, one click away
const queue = $('queue'), heard = $('zenHeard');
function paintHeard() {
  heard.innerHTML = [...queue.querySelectorAll('.card:not(.live)')].slice(0, 3).map((c) => `<button type="button" data-key="${esc(c.dataset.key)}" title="Put it on the screen">${esc([...c.querySelector('.title').childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim())}</button>`).join('');
}
new MutationObserver(paintHeard).observe(queue, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); paintHeard();
heard.onclick = (e) => { const k = e.target.closest('button')?.dataset.key; if (k) [...queue.querySelectorAll('.card')].find((c) => c.dataset.key === k)?.click(); };

/* ---------------- the card over a mark ---------------- */
const card = document.createElement('div'), tr = $('transcript');
card.className = 'mk-card'; card.popover = 'manual'; card.id = 'mkCard'; document.body.append(card);
let on = null, timer = 0;
function openCard(b) {
  clearTimeout(timer);
  if (on === b) return;
  on?.classList.remove('open'); on = b; b.classList.add('open');
  const d = b.dataset, say = b.classList.contains('up') ? 'Went on screen' : b.classList.contains('ai') ? 'Found by the AI' : 'Heard';
  card.innerHTML = `<p class="mk-h"><b>${esc(d.label)}</b><span>${say}${d.at ? `, ${esc(d.at)}` : ''}</span></p>${d.words ? `<p class="mk-w">${esc(d.words)}</p>` : ''}
    <div class="mk-f"><p>${esc(d.why || '')}${d.was ? `<br>Before it: ${esc(d.was)}` : ''}</p>${d.go ? `<button type="button">${b.classList.contains('up') ? 'Show again' : 'Show'}</button>` : ''}</div>`;
  if (d.go) card.querySelector('button').onclick = () => { dispatchEvent(new CustomEvent('pneuma-put', { detail: JSON.parse(d.go) })); closeCard(); };
  card.style.maxHeight = ''; if (!card.matches(':popover-open')) card.showPopover();
  const z = uiScale(), r = b.getClientRects()[0], h = card.offsetHeight, below = innerHeight - r.bottom > h * z + 14;
  card.style.setProperty('--from', below ? 'top left' : 'bottom left');
  placePopover(card, below ? r.bottom / z + 7 : r.top / z - h - 7, r.left / z - 4);
  card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
}
function closeCard() { clearTimeout(timer); on?.classList.remove('open'); on = null; if (card.matches(':popover-open')) card.hidePopover(); }
const soon = () => { clearTimeout(timer); timer = setTimeout(closeCard, 180); };
tr.addEventListener('pointerover', (e) => { const b = e.target.closest('.mk'); if (!b || e.pointerType === 'touch') return; clearTimeout(timer); if (on) openCard(b); else timer = setTimeout(() => openCard(b), 90); });
tr.addEventListener('pointerout', (e) => { if (e.target.closest('.mk') && !e.relatedTarget?.closest?.('.mk')) soon(); });
tr.addEventListener('focusin', (e) => { if (e.target.matches('.mk:focus-visible')) openCard(e.target); });
tr.addEventListener('focusout', (e) => { if (!card.contains(e.relatedTarget)) soon(); });
tr.addEventListener('click', (e) => { const b = e.target.closest('.mk'); if (b) openCard(b); });
tr.addEventListener('scroll', () => { if (on) closeCard(); }, { passive: true });
card.addEventListener('pointerenter', () => clearTimeout(timer)); card.addEventListener('pointerleave', soon);
document.addEventListener('pointerdown', (e) => { if (on && !e.target.closest('.mk, .mk-card')) closeCard(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); });

/* ---------------- keeping the screen awake ---------------- */
let lock = null;
async function keepAwake() {
  const want = P.awake && $('micBtn').matches('.live, .free') && document.visibilityState === 'visible';
  if (want && !lock) { try { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { lock = null; } }
  else if (!want && lock) { lock.release().catch(() => {}); lock = null; }
}
new MutationObserver(keepAwake).observe($('micBtn'), { attributes: true, attributeFilter: ['class'] });
document.addEventListener('visibilitychange', keepAwake);

apply(); keepAwake();
if (P.view === 'zen') wake();
