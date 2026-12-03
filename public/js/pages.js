// The console's sections: Live (the three panels), Sessions, Church, Settings and Account, picked from the rail on the
// left. The address keeps the section (#sessions …), so a reload stays where you were. The top bar (search, version,
// Auto, screens, blank, listening) stays on every page: the service doesn't stop while you look something up.

import { icon, paintIcons } from './icons.js';
import { notify } from './notify.js';
import { refreshList, sessionsThisMonth } from './sessions.js';
import { acct, billingStatus, checkout, verifyPayment, setAutoRenew } from './account.js';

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
// Hosted: the plan, this month's live hours and extra hours come from the server (it counts them); paying opens
// Paystack (mobile money or card) and comes back to #account. On the laptop server nothing is billed.
const PLANS = [
  { id: 'free', name: 'Chapel', monthly: 0, hours: 2, note: '2 live hours a month, then the free browser listener' },
  { id: 'church', name: 'Church', monthly: 250, yearly: 2500, hours: 15, extra: 20, note: '15 live hours a month · extra hours GH₵20 each' },
  { id: 'ministry', name: 'Ministry', monthly: 600, yearly: 6000, hours: 40, extra: 15, note: '40 live hours, up to 4 rooms at once · extra hours GH₵15 each' },
];
const cedis = (n) => `GH₵${Number(n).toLocaleString('en-GH')}`;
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
  let when = '';
  if (st.plan === 'trial') when = `Trial until ${dateOf(st.trial_ends)}, then Chapel unless you choose a plan`;
  else if (paid && ended) when = `Ended ${dateOf(st.period_end)}: renew within 3 days to keep it`;
  else if (paid && st.method === 'card' && st.auto_renew && st.card) when = `Renews ${dateOf(st.period_end)} on ${esc(st.card)}`;
  else if (paid) when = `Paid until ${dateOf(st.period_end)}`;
  else if (st.chosen === 'church' || st.chosen === 'ministry') when = 'Your plan lapsed, so you’re on Chapel';
  else when = 'Free';
  const usedInc = Math.min(st.used, st.included);
  const pct = st.included ? Math.min(100, (usedInc / st.included) * 100) : 100;
  const live = (st.live || []).length;
  const payBtns = (attrs, renew) => !can ? '' : `<div class="pay-btns">
      <button type="button" ${attrs} data-method="momo">${renew ? 'Renew' : 'Pay'} with MoMo</button>
      <button type="button" ${attrs} data-method="card">${st.card ? 'New card' : 'Card'}</button>
      ${st.card ? `<button type="button" ${attrs} data-method="saved" title="Charge ${esc(st.card)}">${esc(st.card.replace(/ •••• /, ' ··'))}</button>` : ''}</div>`;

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
      const renewable = cur && paid && (st.method !== 'card' || !st.auto_renew || ended);
      return `<div class="plan-s${cur ? ' cur' : ''}">
        <div><b>${esc(p.name)}</b><span>${price ? `${cedis(price)}<em>/${bill.cycle === 'yearly' ? 'yr' : 'mo'}</em>` : 'Free'}</span></div><p>${esc(p.note)}</p>
        ${cur ? '<span class="tag-s">Your plan</span>' : ''}
        ${p.monthly && (!cur || renewable) ? payBtns(`data-plan="${p.id}"`, cur) : ''}</div>`;
    }).join('')}</div>
    ${paid ? `<div class="topup">
      <div><h3>Extra hours</h3><p>For a month with more services. ${cedis(PLANS.find((p) => p.id === st.plan).extra)} an hour on ${esc(plan.name)}. They’re used after the included hours and don’t expire.</p></div>
      <div class="topup-pick" role="group" aria-label="Extra hours">${(st.topups || [5, 10, 20]).map((h) => `<button type="button" data-hours="${h}" class="${bill.topup === h ? 'on' : ''}">${h} h <em>${cedis(h * PLANS.find((p) => p.id === st.plan).extra)}</em></button>`).join('')}</div>
      ${payBtns('data-topup="1"')}</div>` : ''}
    ${paid && st.card && st.method === 'card' && can ? `<label class="renew-row"><span><b>Renew automatically</b> on ${esc(st.card)}. We email you 3 days before every charge.</span>
      <span class="switch"><input type="checkbox" id="autoRenew"${st.auto_renew ? ' checked' : ''}><span class="track"></span></span></label>` : ''}
    <div class="bill-foot"><span>${icon('card', 15)}${can ? 'Mobile money (MTN, Telecel, AirtelTigo) or card, in cedis, through Paystack' : 'Only the church’s owner or an admin can change the plan'}</span>
      <span>MoMo plans get an email reminder before they end; cards renew by themselves</span></div>`;
}

async function billingClick(e) {
  const c = e.target.closest('[data-cycle]');
  if (c) { bill.cycle = c.dataset.cycle; renderBilling(); return; }
  const h = e.target.closest('[data-hours]');
  if (h) { bill.topup = Number(h.dataset.hours); $('billing').querySelectorAll('[data-hours]').forEach((b) => b.classList.toggle('on', b === h)); return; }
  const b = e.target.closest('[data-method]');
  if (!b) return;
  if (!bill.st?.payments) { notify('info', 'Online payments open soon', 'Plans can’t be bought in the app yet. Message us on WhatsApp and we’ll set yours up.'); return; }
  const body = b.dataset.plan ? { kind: 'plan', plan: b.dataset.plan, cycle: bill.cycle, method: b.dataset.method } : { kind: 'topup', hours: bill.topup, method: b.dataset.method };
  b.disabled = true;
  try {
    const r = await checkout(body);
    if (r.url) { location.href = r.url; return; } // Paystack's page, then back here with ?paid=
    notify('ok', 'Paid', body.kind === 'plan' ? 'Your plan is active.' : `${body.hours} extra hours added.`);
    renderBilling();
  } catch (err) {
    notify('error', 'Payment didn’t go through', err.message);
  } finally { b.disabled = false; }
}

// back from Paystack: ask the server to check the payment with Paystack, then show the result
export async function paymentReturn() {
  const ref = new URLSearchParams(location.search).get('paid');
  if (!ref || !acct.on) return;
  history.replaceState(null, '', location.pathname + location.hash);
  notify('info', 'Checking your payment…', '', { key: 'pay' });
  for (let i = 0; i < 6; i++) {
    const r = await verifyPayment(ref);
    if (r.status === 'paid') { notify('ok', 'Payment received', r.kind === 'topup' ? 'Your extra hours are ready.' : 'Your plan is active. A receipt is on its way by email.', { key: 'pay' }); renderBilling(); return; }
    if (['failed', 'abandoned', 'reversed', 'unknown', 'mismatch'].includes(r.status)) { notify('warn', 'The payment didn’t complete', 'Nothing was charged. Try again, or use another way to pay.', { key: 'pay' }); return; }
    await new Promise((res) => setTimeout(res, 4000)); // MoMo: waiting for the payer to approve on their phone
  }
  notify('info', 'Payment still processing', 'Mobile money can take a minute. Your plan updates by itself once it’s through; refresh this page in a moment.', { key: 'pay', sticky: true });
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
  $('billing').addEventListener('click', billingClick);
  $('billing').addEventListener('change', async (e) => {
    if (e.target.id !== 'autoRenew') return;
    try { await setAutoRenew(e.target.checked); notify('ok', e.target.checked ? 'Renews automatically' : 'Won’t renew automatically', e.target.checked ? '' : 'We’ll email a reminder before the plan ends instead.'); } catch (err) {
      e.target.checked = !e.target.checked; notify('error', 'Couldn’t save', err.message);
    }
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
