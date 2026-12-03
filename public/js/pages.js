// The console's sections: Live (the three panels), Sessions, Church, Settings and Account, picked from the rail on the
// left. The address keeps the section (#sessions …), so a reload stays where you were. The top bar (search, version,
// Auto, screens, blank, listening) stays on every page: the service doesn't stop while you look something up.

import { icon, paintIcons } from './icons.js';
import { notify } from './notify.js';
import { refreshList, sessionsThisMonth } from './sessions.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const VIEWS = ['live', 'sessions', 'church', 'settings', 'account'];
let o = {};
let churchCat = 'overview';

function selectChurchCat(cat) {
  const page = $('churchPage');
  churchCat = cat;
  page.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x.dataset.cat === cat));
  page.querySelectorAll('[data-pane-box]').forEach((x) => { x.hidden = x.dataset.paneBox !== cat; });
}

export function go(view) {
  if (!VIEWS.includes(view)) view = 'live';
  document.querySelectorAll('.rail-btn').forEach((b) => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'); });
  document.querySelector('main').hidden = view !== 'live';
  document.querySelectorAll('.page').forEach((p) => { p.hidden = p.dataset.view !== view; });
  document.body.dataset.view = view;
  if (location.hash.slice(1) !== view) history.replaceState(null, '', view === 'live' ? location.pathname + location.search : `#${view}`);
  if (view === 'sessions') refreshList();
  if (view === 'church') renderChurch();
  if (view === 'account') renderBilling();
  if (view === 'live') dispatchEvent(new Event('resize')); // the projector preview measures itself again
}

/* ---------------- Church ---------------- */
export function renderChurch() {
  const s = o.service, p = s.profile;
  const sw = (c) => `<span class="sw" style="background:${esc(c.bg)}"><i style="background:${esc(c.text)}"></i><i style="background:${esc(c.accent)}"></i></span>`;
  const slides = s.slides.length, giving = (p.giving || []).length;
  const songItems = s.songs.filter((x) => x.category !== 'presentation' && (x.parts || []).length)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const songs = songItems.length;
  const dark = p.colors.dark || {};
  const nl = (v) => esc(v || '').replace(/\n/g, '<br>');
  const mini = (c, tag) => `
    <div><span class="ch-mini-tag">${tag}</span>
    <div class="ch-mini" style="--cbg:${esc(c.bg)};--cfg:${esc(c.text)};--cac:${esc(c.accent)}">
      ${p.logo ? `<img class="ch-mini-logo" src="${esc(p.logo)}" alt="">` : ''}
      <span class="ch-pill">Welcome</span>
      <b>${esc(p.name || 'Your church')}</b>
    </div></div>`;
  const preview = (x) => {
    const st = x.style || {};
    const bg = st.bg || dark.bg || '#05070d', fg = st.text || dark.text || '#f4f1ea', ac = st.accent || dark.accent || '#e8c07a';
    const open = `<div class="ch-slide" style="--cbg:${esc(bg)};--cfg:${esc(fg)};--cac:${esc(ac)}">`;
    const pill = x.kicker ? `<span class="ch-pill">${esc(x.kicker)}</span>` : '';
    const logo = (st.logo && p.logo) ? `<img class="ch-slide-logo" src="${esc(p.logo)}" alt="">` : '';
    const t = nl((x.title || '').replace(/^[“"]|[”"]$/g, ''));
    const sub = nl(x.sub || '');
    switch (x.layout) {
      case 'verse':
        return `${open}${pill}<div class="ch-slide-quote"><span class="qm">“</span>${t || esc(x.label || '')}<span class="qm">”</span></div>${sub ? `<span class="ch-slide-ref">${sub}</span>` : ''}</div>`;
      case 'giving': {
        const g0 = (p.giving || []).find((y) => y.number || y.name);
        return `${open}${pill}${t ? `<div class="ch-slide-quote"><span class="qm">“</span>${t}<span class="qm">”</span></div>` : ''}${g0 ? `<div class="ch-slide-momo"><b>${esc(g0.number || '')}</b><span>${esc(g0.name || g0.label || '')}</span></div>` : ''}</div>`;
      }
      case 'list':
        return `${open}${pill}${t ? `<b class="ch-slide-ltitle">${t}</b>` : ''}<ul class="ch-items">${(x.items || []).filter(Boolean).slice(0, 4).map((i) => `<li><span>${esc(i)}</span></li>`).join('')}</ul>${sub ? `<span class="ch-slide-lead">${sub}</span>` : ''}</div>`;
      case 'logo':
        return `${open}${p.logo ? `<img class="ch-slide-logo-lg" src="${esc(p.logo)}" alt="">` : `<b class="ch-slide-title">${esc(p.name || '')}</b>`}${t ? `<span class="ch-slide-lead">${t}</span>` : ''}</div>`;
      default:
        return `${open}${logo}${pill}${t ? `<b class="ch-slide-title">${t}</b>` : `<b class="ch-slide-title">${esc(x.label || 'Untitled')}</b>`}${sub ? `<span class="ch-slide-lead">${sub}</span>` : ''}</div>`;
    }
  };
  const slideCards = s.slides.map(preview).join('') || '<p class="muted">No slides yet.</p>';
  const songRows = songItems.map((x) => {
    const first = (x.parts && x.parts[0] && x.parts[0].lines) || [];
    return `<div class="ch-song"><span class="dot c-green">${icon('music', 13)}</span>
      <span class="ch-song-main"><b>${esc(x.name)}</b><span>${esc(first.slice(0, 2).join(' / ') || 'No lyrics yet')}</span></span>
      <span class="ch-song-n">${(x.parts || []).length} part${(x.parts || []).length === 1 ? '' : 's'}</span></div>`;
  }).join('') || '<p class="muted">No songs yet.</p>';
  const giveRows = (p.giving || []).map((g) => `
    <div class="ch-give"><b>${esc(g.label || 'Giving')}</b><code>${esc(g.number || '—')}</code>
      <span>${esc(g.name || '')}</span>${g.note ? `<span class="muted">${esc(g.note)}</span>` : ''}</div>`).join('')
    || '<p class="muted">No giving details yet. They show on the Offering slide.</p>';
  $('churchPage').innerHTML = `
    <div class="set">
    <aside class="set-side" aria-label="Church sections">
      <button type="button" data-cat="overview" class="on">Overview</button>
      <button type="button" data-cat="slides">Slides <em>${slides}</em></button>
      <button type="button" data-cat="songs">Songs <em>${songs}</em></button>
      <button type="button" data-cat="giving">Giving <em>${giving}</em></button>
    </aside>
    <div class="set-main">
    <div data-pane-box="overview">
      <div class="box ch-hero">
        <button type="button" class="ch-logo lg${p.logo ? '' : ' none'}${p.logo && p.logoOnDark === 'white' ? ' mono' : ''}" data-a="setup" data-sec="logo" title="Change your logo">${p.logo ? `<img src="${esc(p.logo)}" alt="">` : icon('church', 32)}</button>
        <div class="ch-hero-main">
          <span class="label-s">Your church</span>
          <b>${esc(p.name || 'Your church')}</b>
          <span class="muted small">${p.name ? 'This is how your church shows up on screen.' : 'Add your church’s name and logo in setup.'}</span>
        </div>
        <div class="ch-hero-actions">
          <button type="button" class="primary-ghost" data-a="setup" data-sec="church">${icon('edit', 15)}Edit name</button>
          <button type="button" class="ch-link" data-a="setup" data-sec="preaching">Pastor notes</button>
        </div>
      </div>
      <div class="box">
        <div class="box-head"><span class="dot c-purple"><i data-icon="sparkles" data-size="13"></i></span><div class="grow"><h2>Your look</h2><p>Dark and light themes, as the congregation sees them.</p></div>
          <button type="button" class="primary-ghost" data-a="setup" data-sec="colours">${icon('edit', 15)}Edit colours</button></div>
        <div class="ch-brand">${mini(p.colors.dark, 'Church dark')}${mini(p.colors.light, 'Church light')}</div>
      </div>
      <div class="ch-tiles">
        <div style="--k:var(--blue)"><span>Service slides</span><b>${slides}</b></div>
        <div style="--k:var(--green)"><span>Songs</span><b>${songs}</b></div>
        <div style="--k:var(--orange)"><span>Giving options</span><b>${giving}</b></div>
      </div>
      <div class="ch-kept"><span class="dot c-blue">${icon('shield', 13)}</span><p><b>Where it’s kept.</b> Saved ${esc(o.where())}. ${o.service.mode === 'local' ? 'Everything is in the <b>library</b> folder next to Pneuma on this computer.' : o.service.mode === 'cloud' ? 'Everyone signed in to your church sees the same slides and songs.' : 'Only this browser has them.'}</p></div>
    </div>
    <div data-pane-box="slides" hidden>
      <div class="box">
        <div class="box-head"><span class="dot c-orange"><i data-icon="church" data-size="13"></i></span><div class="grow"><h2>Service slides</h2><p>Welcome, worship, offering, notices: anything you put up between verses.</p></div>
          <button type="button" class="primary-ghost" data-a="slides">${icon('edit', 15)}Edit slides</button></div>
        <div class="ch-slides-grid">${slideCards}</div>
      </div>
    </div>
    <div data-pane-box="songs" hidden>
      <div class="box">
        <div class="box-head"><span class="dot c-green"><i data-icon="music" data-size="13"></i></span><div class="grow"><h2>Songs</h2><p>${songs} song${songs === 1 ? '' : 's'} with lyrics ready for the screen.</p></div>
          <button type="button" class="primary-ghost" data-a="song">${icon('plus', 15)}Add a song</button></div>
        <div class="ch-songs">${songRows}</div>
      </div>
    </div>
    <div data-pane-box="giving" hidden>
      <div class="box">
        <div class="box-head"><span class="dot c-red"><i data-icon="wallet" data-size="13"></i></span><div class="grow"><h2>Giving</h2><p>Mobile-money numbers and accounts, shown on the Offering slide.</p></div>
          <button type="button" class="primary-ghost" data-a="setup" data-sec="giving">${icon('edit', 15)}Edit giving</button></div>
        <div class="ch-giving">${giveRows}</div>
      </div>
    </div>
    </div><!-- /set-main -->
    </div><!-- /set -->`;
  paintIcons($('churchPage'));
  selectChurchCat(churchCat);
}

/* ---------------- Account: plan and billing ---------------- */
const PLANS = [
  { id: 'free', name: 'Chapel', price: 0, hours: 0, note: 'Browser listening, unlimited' },
  { id: 'church', name: 'Church', price: 150, hours: 10, note: '10 live hours a month · extra GH₵15 each' },
  { id: 'ministry', name: 'Ministry', price: 350, hours: 25, note: '25 live hours, several rooms · extra GH₵13 each' },
];
export async function renderBilling() {
  const planId = o.plan?.() || 'free';
  const plan = PLANS.find((p) => p.id === planId) || PLANS[0];
  const month = await sessionsThisMonth();
  const ms = month.reduce((n, s) => n + (s.listenedMs || 0), 0);
  const hours = ms / 3600e3;
  const cap = plan.hours || 10;
  const local = o.service.mode === 'local';
  $('billing').innerHTML = `
    <div class="box-head row"><div><h2>Plan</h2><p>${local ? 'Running on your own computer with your own speech and AI keys: you pay those providers directly, and nothing here is billed.' : 'Live listening is what costs money; everything else is free.'}</p></div></div>
    <div class="bill-now">
      <div><span class="label-s">Current plan</span><b>${esc(plan.name)}</b><em>${plan.price ? `GH₵${plan.price} / month` : 'Free'}</em></div>
      <div class="usage"><span class="label-s">Live listening this month</span>
        <b>${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h${plan.hours ? ` <em>of ${plan.hours} h</em>` : ''}</b>
        <span class="bar"><i style="width:${Math.min(100, (hours / cap) * 100).toFixed(1)}%"></i></span>
        <em>${month.length} service${month.length === 1 ? '' : 's'} since the 1st</em></div>
    </div>
    <div class="plans-s">${PLANS.map((p) => `<div class="plan-s${p.id === plan.id ? ' cur' : ''}">
      <div><b>${esc(p.name)}</b><span>${p.price ? `GH₵${p.price}<em>/mo</em>` : 'Free'}</span></div><p>${esc(p.note)}</p>
      ${p.id === plan.id ? '<span class="tag-s">Your plan</span>' : `<button type="button" data-plan="${p.id}">${p.price > plan.price ? 'Upgrade' : 'Switch'}</button>`}</div>`).join('')}</div>
    <div class="bill-foot"><span>${icon('card', 15)}Mobile money or card, in cedis</span><span>Pay yearly, get two months free</span></div>`;
}

/* ---------------- start ---------------- */
// o: { service, where, plan, openSetup, openSlides, addSong }
export function initPages(opts) {
  o = opts;
  document.querySelector('.rail').addEventListener('click', (e) => {
    const b = e.target.closest('.rail-btn');
    if (b) go(b.dataset.view);
    if (e.target.closest('.rail-logo')) { e.preventDefault(); go('live'); }
  });
  addEventListener('hashchange', () => go(location.hash.slice(1)));
  $('churchPage').addEventListener('click', (e) => {
    const c = e.target.closest('[data-cat]');
    if (c) { selectChurchCat(c.dataset.cat); return; }
    const btn = e.target.closest('[data-a]');
    const a = btn?.dataset.a;
    if (a === 'setup') o.openSetup(btn.dataset.sec || 'church');
    if (a === 'slides') o.openSlides();
    if (a === 'song') o.addSong();
  });
  $('billing').addEventListener('click', (e) => {
    if (e.target.closest('[data-plan]')) notify('info', 'Online payments open soon', 'Plans can’t be bought in the app yet. Until then, everything you see here keeps working on the free plan.');
  });

  // settings sidebar: one section at a time on the right
  $('setSide').onclick = (e) => {
    const b = e.target.closest('[data-pane]');
    if (!b) return;
    $('setSide').querySelectorAll('[data-pane]').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('#settingsPage [data-pane-box]').forEach((x) => { x.hidden = x.dataset.paneBox !== b.dataset.pane; });
  };

  // interface size (80 / 90 / 100%)
  const setScale = (v) => {
    document.documentElement.style.setProperty('--ui', v);
    $('uiScale').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
    try { localStorage.setItem('pneuma-ui-scale', v); } catch {}
    dispatchEvent(new Event('resize'));
  };
  let scale = '0.9';
  try { scale = localStorage.getItem('pneuma-ui-scale') || '0.9'; } catch {}
  setScale(scale);
  $('uiScale').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) setScale(b.dataset.v); };

  // sharing sessions with the Pneuma team
  try { $('shareSessions').checked = localStorage.getItem('pneuma-share') !== 'off'; } catch {}
  $('shareSessions').onchange = (e) => {
    try { localStorage.setItem('pneuma-share', e.target.checked ? 'on' : 'off'); } catch {}
    notify('ok', e.target.checked ? 'Sharing sessions' : 'Not sharing sessions', e.target.checked ? 'Thank you: new sessions help us make detection better.' : 'New sessions stay with your church only.');
  };

  go(location.hash.slice(1));
}
