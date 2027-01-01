// The console's sections: Live (the three panels), Sessions, Church, Settings and Account, picked from the rail on the
// left. The address keeps the section (#sessions …), so a reload stays where you were. The top bar (search, version,
// Auto, screens, blank, listening) stays on every page: the service doesn't stop while you look something up.

import { icon, paintIcons } from './icons.js';
import { uiPref, setUiPref } from './scale.js';
import { notify } from './notify.js';
import { enter, swap } from './motion.js';
import { refreshList, sessionsThisMonth } from './sessions.js';
import { SAMPLE } from './scripture.js';
import { acct, billingStatus, checkout, verifyPayment, billingPortal } from './account.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const VIEWS = ['live', 'sessions', 'church', 'settings', 'account'];
let o = {};
let churchCat = 'look';

function selectChurchCat(cat) {
  const page = $('churchPage'), all = [...page.querySelectorAll('[data-cat]')].map((x) => x.dataset.cat), was = churchCat;
  const pane = (c) => page.querySelector(`[data-pane-box="${c}"]`);
  churchCat = cat;
  page.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x.dataset.cat === cat));
  swap(was === cat ? null : pane(was), was === cat ? null : pane(cat), () => page.querySelectorAll('[data-pane-box]').forEach((x) => { x.hidden = x.dataset.paneBox !== cat; }), { x: all.indexOf(cat) > all.indexOf(was) ? 44 : -44 });
}

export function go(view) {
  if (!VIEWS.includes(view)) view = 'live';
  document.querySelectorAll('.rail-btn').forEach((b) => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'); });
  // the page coming in rises from its button's side of the sidebar, as the last one leaves the other way
  const place = (v) => (v === 'live' ? document.querySelector('main') : document.querySelector(`.page[data-view="${v}"]`)), was = document.body.dataset.view, far = VIEWS.indexOf(view) > VIEWS.indexOf(was);
  swap(!was || was === view ? null : place(was), was === view ? null : place(view), () => {
    document.querySelector('main').hidden = view !== 'live';
    document.querySelectorAll('.page').forEach((p) => { p.hidden = p.dataset.view !== view; });
  }, { y: was ? (far ? 26 : -26) : 8 });
  document.body.dataset.view = view;
  if (location.hash.slice(1) !== view) history.replaceState(null, '', view === 'live' ? location.pathname + location.search : `#${view}`);
  if (view === 'sessions') refreshList();
  if (view === 'church') renderChurch();
  if (view === 'account') renderBilling();
  if (view === 'live') dispatchEvent(new Event('resize')); // the projector preview measures itself again
}

/* ---------------- Church ---------------- */
// Customize: the look at the top as the TVs really draw it (the projector page itself, fed one slide), then the
// slides, songs and giving behind tabs.
const LOOKS = [['classic', 'Classic', 'Gold on black'], ['dark', 'Church dark', 'Your colours, dark'], ['light', 'Church light', 'Your colours, light']];
const frames = new Map(); // iframe → the slide it should draw
const paintFrame = (f) => { try { f.contentWindow?.receive?.(frames.get(f)); } catch {} };
const fitted = new ResizeObserver((all) => { for (const { target } of all) { const f = target.querySelector('iframe'); if (f) f.style.transform = `scale(${target.clientWidth / 1600})`; } });
function hang(host, payload, loading = 'lazy') {
  if (!host) return;
  const f = document.createElement('iframe');
  Object.assign(f, { src: 'display.html?still', tabIndex: -1, loading });
  f.setAttribute('aria-hidden', 'true');
  frames.set(f, payload); f.addEventListener('load', () => paintFrame(f));
  host.append(f); fitted.observe(host);
}
function sample() { try { return o.versePayload({ book: o.books.indexOf('John'), ch: 3, v1: 16 }) || SAMPLE; } catch { return SAMPLE; } } // the same verse in KJV until the Bible has loaded

export function renderChurch() {
  const s = o.service, p = s.profile, giving = p.giving || [];
  const songs = s.songs.filter((x) => x.category !== 'presentation' && (x.parts || []).length).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const find = $('czFind')?.value || '';
  const tab = (id, name, n) => `<button type="button" data-cat="${id}">${name}${n == null ? '' : ` <em>${n}</em>`}</button>`;
  const colours = (k) => (k === 'classic' ? ['#05070d', '#f4f1ea', '#e8c07a'] : [p.colors[k]?.bg, p.colors[k]?.text, p.colors[k]?.accent]);
  const font = $('slideFont')?.selectedOptions[0]?.textContent || 'Newsreader';
  frames.clear(); fitted.disconnect();
  $('churchPage').innerHTML = `<div class="cz">
    <div class="cz-id">
      <button type="button" class="ch-logo${p.logo ? '' : ' none'}${p.logo && p.logoOnDark === 'white' ? ' mono' : ''}" data-a="setup" data-sec="logo" title="Change your logo" aria-label="Change your logo">${p.logo ? `<img src="${esc(p.logo)}" alt="">` : icon('church', 26)}</button>
      <div><h2>${esc(p.name || 'Your church')}</h2><p>Saved ${esc(o.where())}</p></div>
      <div class="cz-acts"><button type="button" data-a="setup" data-sec="church">${icon('edit', 14)}Name</button><button type="button" data-a="setup" data-sec="logo">${icon('image', 14)}Logo</button><button type="button" data-a="setup" data-sec="preaching">${icon('mic', 14)}Pastor notes</button></div>
    </div>
    <div class="cz-tabs">${tab('look', 'Look')}${tab('slides', 'Slides', s.slides.length)}${tab('songs', 'Songs', songs.length)}${tab('giving', 'Giving', giving.length)}</div>

    <div class="cz-look" data-pane-box="look">
      <div class="cz-stage" id="czStage"></div>
      <div class="cz-side">
        <h3>On the TVs</h3>
        <div class="cz-looks" role="radiogroup" aria-label="Look on the TVs">${LOOKS.map(([k, name, about]) => `<button type="button" role="radio" aria-checked="${s.theme === k}" data-a="look" data-look="${k}">
          <span class="cz-sw" aria-hidden="true">${colours(k).map((c) => `<i style="background:${esc(c)}"></i>`).join('')}</span><span><b>${name}</b><em>${about}</em></span></button>`).join('')}</div>
        <h3>Make it yours</h3>
        <button type="button" class="cz-row" data-a="setup" data-sec="colours"><span>Colours</span><em>Dark and light</em>${icon('next', 14)}</button>
        <button type="button" class="cz-row" data-a="verse"><span>Verse design</span><em>${esc(o.verseName())}</em>${icon('next', 14)}</button>
        <button type="button" class="cz-row" data-a="font"><span>Verse font</span><em>${esc(font)}</em>${icon('next', 14)}</button>
      </div>
    </div>

    <div data-pane-box="slides" hidden><div class="cz-slides">
      ${s.slides.map((x) => `<button type="button" class="cz-slide" data-a="slide" data-id="${esc(x.id)}" title="Edit this slide"><span class="cz-thumb" data-thumb="${esc(x.id)}"></span><b>${esc(x.label || 'Untitled')}</b></button>`).join('')}
      <button type="button" class="cz-slide cz-new" data-a="slides"><span class="cz-thumb">${icon('plus', 20)}</span><b>Edit all or add one</b></button></div></div>

    <div data-pane-box="songs" hidden>
      <div class="cz-bar"><label class="filter">${icon('search', 15)}<input id="czFind" placeholder="Find a song or a line" autocomplete="off" spellcheck="false" value="${esc(find)}"></label><button type="button" data-a="song">${icon('plus', 14)}Add a song</button></div>
      <div class="cz-songs">${songs.map((x) => `<button type="button" data-a="editsong" data-n="${s.songs.indexOf(x)}" title="Edit this song"><b>${esc(x.name)}</b><span>${esc((x.parts[0]?.lines || []).slice(0, 2).join(' / '))}</span><em>${x.parts.length} part${x.parts.length === 1 ? '' : 's'}</em></button>`).join('') || '<p class="muted">No songs yet.</p>'}</div>
    </div>

    <div data-pane-box="giving" hidden>
      <div class="cz-give">${giving.map((g) => `<div><span>${esc(g.label || 'Giving')}</span><b>${esc(g.number || '')}</b><p>${esc(g.name || '')}${g.note ? `<br>${esc(g.note)}` : ''}</p></div>`).join('') || '<p class="muted">No giving details yet. They show on the Offering slide.</p>'}</div>
      <div class="cz-bar"><button type="button" data-a="setup" data-sec="giving">${icon('edit', 14)}Edit giving</button></div>
    </div>
  </div>`;
  hang($('czStage'), o.look(sample()), 'eager');
  $('churchPage').querySelectorAll('[data-thumb]').forEach((el) => { const x = s.slides.find((y) => y.id === el.dataset.thumb); if (x) hang(el, o.look(o.slidePayload(x))); });
  const filter = () => { const q = $('czFind').value.trim().toLowerCase(); $('churchPage').querySelectorAll('.cz-songs button').forEach((b) => { const x = s.songs[+b.dataset.n]; b.hidden = !!q && !`${x.name} ${x.parts.map((y) => (y.lines || []).join(' ')).join(' ')}`.toLowerCase().includes(q); }); };
  $('czFind').oninput = filter; filter();
  selectChurchCat(churchCat);
}
function customizeClick(btn, a) {
  if (a === 'slide') o.openSlide(btn.dataset.id);
  if (a === 'editsong') o.openSong(o.service.songs[+btn.dataset.n]);
  if (a === 'font') { go('settings'); $('setSide').querySelector('[data-pane="screens"]').click(); }
  if (a === 'look') {
    o.setTheme(btn.dataset.look);
    $('churchPage').querySelectorAll('[data-look]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
    for (const [f, p] of frames) { frames.set(f, o.look(p)); paintFrame(f); }
  }
}

/* ---------------- Account: plan and billing ---------------- */
// Hosted: the plan, this month's live hours and extra hours come from the server (it counts them); paying opens
// Polar's checkout (card, in US dollars, from any country) and comes back to #account. A church on a plan manages
// it (cancel, card, switch plan, invoices) on Polar's customer portal. On the laptop server nothing is billed.
const PLANS = [
  { id: 'free', name: 'Chapel', monthly: 0, hours: 2, note: '2 live hours a month, then the free browser listener' },
  { id: 'church', name: 'Church', monthly: 12, yearly: 120, hours: 15, extra: 2, note: '15 live hours a month · extra hours $2 each' },
  { id: 'ministry', name: 'Ministry', monthly: 36, yearly: 360, hours: 40, extra: 1.5, note: '40 live hours, up to 4 rooms at once · extra hours $1.50 each' },
];
const usd = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const hoursOf = (s) => { const h = s / 3600; return h < 10 ? h.toFixed(1).replace(/\.0$/, '') : String(Math.round(h)); };
const dateOf = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const bill = { cycle: 'monthly', topup: 5, st: null };

export async function renderBilling() {
  const local = o.service.mode === 'local';
  if (local || !acct.on) {
    const month = await sessionsThisMonth();
    const hours = month.reduce((n, s) => n + (s.listenedMs || 0), 0) / 3600e3;
    $('billing').innerHTML = `<div class="box-head row"><div><h2>Plan</h2><p>${local ? 'Running on your own computer with your own speech and AI keys: you pay those providers directly, and nothing here is billed.' : 'Plans come with the online version.'}</p></div></div>
      <div class="bill-now"><div><span class="label-s">Live listening this month</span><b>${hoursOf(hours * 3600)} h</b><em>${month.length} service${month.length === 1 ? '' : 's'} since the 1st</em></div></div>`;
    return;
  }
  let st;
  try { st = bill.st = await billingStatus(); } catch (err) {
    $('billing').innerHTML = `<div class="box-head row"><div><h2>Plan</h2><p>Couldn’t load your plan (${esc(err.message)}). Check the internet and open this page again.</p></div></div>`;
    return;
  }
  const can = ['owner', 'admin'].includes(acct.role);
  const plan = PLANS.find((p) => p.id === st.plan) || { id: 'trial', name: 'Free trial', monthly: 0 };
  const paid = st.plan === 'church' || st.plan === 'ministry';
  const ended = st.period_end && new Date(st.period_end) < new Date();
  const onSub = paid && st.subscribed && !ended; // Polar renews it; changes go through the portal
  let when = '';
  if (st.plan === 'trial') when = `Trial until ${dateOf(st.trial_ends)}, then Chapel unless you choose a plan`;
  else if (paid && ended) when = `Ended ${dateOf(st.period_end)}: renew within 3 days to keep it`;
  else if (onSub && st.auto_renew) when = `Renews ${dateOf(st.period_end)}${st.cycle === 'yearly' ? ' (yearly)' : ''}`;
  else if (paid) when = `Ends ${dateOf(st.period_end)} and won’t renew`;
  else if (st.chosen === 'church' || st.chosen === 'ministry') when = 'Your plan lapsed, so you’re on Chapel';
  else when = 'Free';
  const usedInc = Math.min(st.used, st.included);
  const pct = st.included ? Math.min(100, (usedInc / st.included) * 100) : 100;
  const live = (st.live || []).length;
  const rate = PLANS.find((p) => p.id === st.plan)?.extra;

  $('billing').innerHTML = `
    <div class="box-head row"><div><h2>Plan</h2><p>Live listening (the live speech service and the AI) is what costs money, so plans are counted in live hours. Screens, operators, slides and songs are unlimited on every plan.</p></div></div>
    <div class="bill-now">
      <div><span class="label-s">Current plan</span><b>${esc(plan.name)}</b><em>${when}</em></div>
      <div class="usage"><span class="label-s">Live listening this month</span>
        <b>${hoursOf(st.used)} h <em>of ${hoursOf(st.included)} h included${st.extra ? ` · ${hoursOf(st.extra)} h extra left` : ''}</em></b>
        <span class="bar"><i style="width:${pct.toFixed(1)}%"></i></span>
        <em>${st.left > 0 ? `${hoursOf(st.left)} h left` : 'None left: the free browser listener takes over'} · included hours come back on the 1st${live ? ` · <span class="live-dot">${live} room${live === 1 ? '' : 's'} live now</span>` : ''}</em></div>
    </div>
    <div class="cycle-pick" role="group" aria-label="Billing period">
      <button type="button" data-cycle="monthly" class="${bill.cycle === 'monthly' ? 'on' : ''}">Monthly</button>
      <button type="button" data-cycle="yearly" class="${bill.cycle === 'yearly' ? 'on' : ''}">Yearly <em>2 months free</em></button>
    </div>
    <div class="plans-s">${PLANS.map((p) => {
      const cur = p.id === st.plan;
      const price = p[bill.cycle] ?? p.monthly;
      const label = cur ? 'Renew' : onSub ? 'Switch' : 'Choose';
      const btn = !can || !p.monthly ? ''
        : cur && onSub ? '<div class="pay-btns"><button type="button" data-portal="1" title="Manage billing: cancel, change card or plan, invoices">Manage billing</button></div>'
        : `<div class="pay-btns"><button type="button" data-plan="${p.id}" data-method="pay">${label} ${esc(p.name)}</button></div>`;
      return `<div class="plan-s${cur ? ' cur' : ''}">
        <div><b>${esc(p.name)}</b><span>${price ? `${usd(price)}<em>/${bill.cycle === 'yearly' ? 'yr' : 'mo'}</em>` : 'Free'}</span></div><p>${esc(p.note)}</p>
        ${cur ? '<span class="tag-s">Your plan</span>' : ''}${btn}</div>`;
    }).join('')}</div>
    ${paid && rate ? `<div class="topup">
      <div><h3>Extra hours</h3><p>For a month with more services. ${usd(rate)} an hour on ${esc(plan.name)}. They’re used after the included hours and don’t expire.</p></div>
      <div class="topup-pick" role="group" aria-label="Extra hours">${(st.topups || [5, 10, 20]).map((h) => `<button type="button" data-hours="${h}" class="${bill.topup === h ? 'on' : ''}">${h} h <em>${usd(h * rate)}</em></button>`).join('')}</div>
      ${can ? '<div class="pay-btns"><button type="button" data-topup="1" data-method="pay">Buy hours</button></div>' : ''}</div>` : ''}
    <div class="bill-foot"><span>${icon('card', 15)}${can ? 'By card, in US dollars, from any country, through Polar' : 'Only the church’s owner or an admin can change the plan'}</span>
      <span>Polar sends the receipts and handles sales tax and VAT; plans renew by themselves until you cancel</span></div>`;
}

async function billingClick(e) {
  const c = e.target.closest('[data-cycle]');
  if (c) { bill.cycle = c.dataset.cycle; renderBilling(); return; }
  const h = e.target.closest('[data-hours]');
  if (h) { bill.topup = Number(h.dataset.hours); $('billing').querySelectorAll('[data-hours]').forEach((b) => b.classList.toggle('on', b === h)); return; }
  const b = e.target.closest('[data-method],[data-portal]');
  if (!b) return;
  if (!bill.st?.payments) { notify('info', 'Online payments open soon', 'Plans can’t be bought in the app yet. Message us and we’ll set yours up.'); return; }
  b.disabled = true;
  try {
    const r = b.dataset.portal ? await billingPortal()
      : await checkout(b.dataset.plan ? { kind: 'plan', plan: b.dataset.plan, cycle: bill.cycle } : { kind: 'topup', hours: bill.topup });
    if (r.url) { location.href = r.url; return; } // Polar's checkout or portal, then back here (with ?paid= after a checkout)
  } catch (err) {
    notify('error', 'Payment didn’t start', err.message);
  } finally { b.disabled = false; }
}

// back from Polar's checkout: ask the server how it went (it asks Polar), then show the result
export async function paymentReturn() {
  const id = new URLSearchParams(location.search).get('paid');
  if (!id || !acct.on) return;
  history.replaceState(null, '', location.pathname + location.hash);
  notify('info', 'Checking your payment…', '', { key: 'pay' });
  for (let i = 0; i < 8; i++) {
    const r = await verifyPayment(id);
    if (r.status === 'paid') { notify('ok', 'Payment received', r.kind === 'topup' ? 'Your extra hours are ready.' : 'Your plan is active. Polar emails the receipt.', { key: 'pay' }); renderBilling(); return; }
    if (r.status === 'failed' || r.error) { notify('warn', 'The payment didn’t complete', 'Nothing was charged. Try again, or use another card.', { key: 'pay' }); return; }
    await new Promise((res) => setTimeout(res, 3000));
  }
  notify('info', 'Payment still processing', 'Your plan updates by itself once it’s through; refresh this page in a moment.', { key: 'pay', sticky: true });
}

/* ---------------- start ---------------- */
// o: { service, where, plan, openSetup, openSlides, openVerse, verseName, addSong }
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
    if (a === 'verse') o.openVerse();
    if (a === 'song') o.addSong();
    customizeClick(btn, a);
  });
  $('billing').addEventListener('click', billingClick);

  // settings sidebar: one section at a time on the right
  $('setSide').onclick = (e) => {
    const b = e.target.closest('[data-pane]');
    if (!b) return;
    const all = [...$('setSide').querySelectorAll('[data-pane]')], was = all.findIndex((x) => x.classList.contains('on')), now = all.indexOf(b);
    if (was === now) return;
    all.forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('#settingsPage [data-pane-box]').forEach((x) => { x.hidden = x.dataset.paneBox !== b.dataset.pane; if (!x.hidden) enter(x, { y: now > was ? 18 : -18 }); });
  };

  // interface size: Auto (fits the screen) or 70–100% (js/scale.js)
  const paintScale = (v) => $('uiScale').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  paintScale(uiPref());
  $('uiScale').onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    setUiPref(b.dataset.v);
    paintScale(b.dataset.v);
    dispatchEvent(new Event('resize')); // panels and the projector preview measure themselves again
  };

  // sharing sessions with the Pneuma team
  try { $('shareSessions').checked = localStorage.getItem('pneuma-share') !== 'off'; } catch {}
  $('shareSessions').onchange = (e) => {
    try { localStorage.setItem('pneuma-share', e.target.checked ? 'on' : 'off'); } catch {}
    notify('ok', e.target.checked ? 'Sharing sessions' : 'Not sharing sessions', e.target.checked ? 'Thank you: new sessions help us make detection better.' : 'New sessions stay with your church only.');
  };

  go(location.hash.slice(1));
}
