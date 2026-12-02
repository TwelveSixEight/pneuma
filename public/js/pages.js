// The console's sections: Live (the three panels), Sessions, Church, Settings and Account, picked from the rail on the
// left. The address keeps the section (#sessions …), so a reload stays where you were. The top bar (search, version,
// Auto, screens, blank, listening) stays on every page: the service doesn't stop while you look something up.

import { icon } from './icons.js';
import { notify } from './notify.js';
import { refreshList, sessionsThisMonth } from './sessions.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const VIEWS = ['live', 'sessions', 'church', 'settings', 'account'];
let o = {};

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
  $('churchPage').innerHTML = `
    <div class="box">
      <div class="box-head row"><div><h2>Church details</h2><p>Name, logo, colours and giving details used on your slides.</p></div>
        <button type="button" class="primary-ghost" data-a="setup">${icon('edit', 15)}Edit</button></div>
      <div class="ch-id">
        <div class="ch-logo${p.logo ? '' : ' none'}${p.logo && p.logoOnDark === 'white' ? ' mono' : ''}">${p.logo ? `<img src="${esc(p.logo)}" alt="">` : icon('church', 26)}</div>
        <div><b>${esc(p.name || 'Your church')}</b><span>${p.name ? '' : 'Add your church’s name and logo. '}${(p.giving || []).length} giving option${(p.giving || []).length === 1 ? '' : 's'}</span></div>
      </div>
      <div class="ch-colors"><div><span>Church dark</span>${sw(p.colors.dark)}</div><div><span>Church light</span>${sw(p.colors.light)}</div></div>
    </div>
    <div class="box">
      <div class="box-head row"><div><h2>Service slides</h2><p>Welcome, worship, offering, notices: anything you put up between verses.</p></div>
        <button type="button" class="primary-ghost" data-a="slides">${icon('edit', 15)}Edit slides</button></div>
      <div class="ch-chips">${s.slides.map((x) => `<span class="ch-chip">${esc(x.label || 'Slide')}</span>`).join('') || '<span class="muted">No slides yet.</span>'}</div>
    </div>
    <div class="box">
      <div class="box-head row"><div><h2>Songs</h2><p>${s.songs.length} song${s.songs.length === 1 ? '' : 's'} with lyrics ready for the screen.</p></div>
        <button type="button" class="primary-ghost" data-a="song">${icon('plus', 15)}Add a song</button></div>
      <div class="ch-chips">${s.songs.slice(0, 24).map((x) => `<span class="ch-chip">${esc(x.name)}</span>`).join('')}${s.songs.length > 24 ? `<span class="ch-chip more">+${s.songs.length - 24} more</span>` : ''}${s.songs.length ? '' : '<span class="muted">No songs yet.</span>'}</div>
    </div>
    <div class="box">
      <div class="box-head"><h2>Where it’s kept</h2><p>Saved ${esc(o.where())}.</p></div>
      <p class="muted small">${o.service.mode === 'local' ? 'Everything is in the <b>library</b> folder next to Pneuma on this computer. Copy that folder to move your church to another laptop.' : o.service.mode === 'cloud' ? 'Everyone signed in to your church sees the same slides and songs.' : 'Only this browser has them. Use the laptop app or an account to keep them safe.'}</p>
    </div>`;
}

/* ---------------- Account: plan and billing ---------------- */
const PLANS = [
  { id: 'free', name: 'Chapel', price: 0, hours: 0, note: 'Browser listening, unlimited' },
  { id: 'church', name: 'Church', price: 12, hours: 10, note: '10 live hours a month · extra $1.20 each' },
  { id: 'ministry', name: 'Ministry', price: 29, hours: 25, note: '25 live hours, several rooms · extra $1.10 each' },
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
      <div><span class="label-s">Current plan</span><b>${esc(plan.name)}</b><em>${plan.price ? `$${plan.price} / month` : 'Free'}</em></div>
      <div class="usage"><span class="label-s">Live listening this month</span>
        <b>${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h${plan.hours ? ` <em>of ${plan.hours} h</em>` : ''}</b>
        <span class="bar"><i style="width:${Math.min(100, (hours / cap) * 100).toFixed(1)}%"></i></span>
        <em>${month.length} service${month.length === 1 ? '' : 's'} since the 1st</em></div>
    </div>
    <div class="plans-s">${PLANS.map((p) => `<div class="plan-s${p.id === plan.id ? ' cur' : ''}">
      <div><b>${esc(p.name)}</b><span>${p.price ? `$${p.price}<em>/mo</em>` : 'Free'}</span></div><p>${esc(p.note)}</p>
      ${p.id === plan.id ? '<span class="tag-s">Your plan</span>' : `<button type="button" data-plan="${p.id}">${p.price > plan.price ? 'Upgrade' : 'Switch'}</button>`}</div>`).join('')}</div>
    <div class="bill-foot"><span>${icon('card', 15)}Card or mobile money</span><span>Pay yearly, get two months free</span></div>`;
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
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'setup') o.openSetup();
    if (a === 'slides') o.openSlides();
    if (a === 'song') o.addSong();
  });
  $('billing').addEventListener('click', (e) => {
    if (e.target.closest('[data-plan]')) notify('info', 'Online payments open soon', 'Plans can’t be bought in the app yet. Until then, everything you see here keeps working on the free plan.');
  });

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
