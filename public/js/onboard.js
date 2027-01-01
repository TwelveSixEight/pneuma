// Onboarding: one full-screen page that is already there at first paint (index.html #boot), so the console never
// shows before we know who's signed in and which church this is. It walks a new church through
//   Sign in → Your church → Look (logo, colour) → Verses (a template for scripture) → Ready
// and a returning one straight through the splash. The console only appears when obDone() sends the logo to its place.
// Beside the form the wind of letters writes what the step is about, the church's name as they type it included, and
// then clears for their own welcome slide.

import { friendly } from './notify.js';
import { icon } from './icons.js';
import { TEMPLATES, SAMPLE } from './scripture.js';
import { startWind, word, envelope } from './wind.js';

const STEPS = ['Your church', 'Its look', 'Verses', 'Ready']; // signing in isn't one of them: most people signing in are done after it
export const ACCENTS = [
  ['#e8c07a', 'Gold'], ['#f4f1ea', 'Ivory'], ['#7cc4ff', 'Sky'], ['#9fd8a8', 'Sage'], ['#f2a7a0', 'Rose'], ['#b9a2ff', 'Lilac'],
];
const MARK = `<svg class="ob-mark" viewBox="0 0 76 52" aria-hidden="true"><rect x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/><text x="38" y="37.5" text-anchor="middle" font-family="'GFS Didot', Didot, Georgia, serif" font-size="31" fill="#e8c07a">πα</text><g fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/><rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => root().querySelector(sel);

let el = null;
const look = { name: '', logo: '', accent: ACCENTS[0][0], bg: '#0e1116', text: '#f4f1ea' };

function root() {
  if (el?.isConnected && !el.classList.contains('ob-leave')) return el;
  el = document.getElementById('boot');
  if (el?.classList.contains('ob-leave')) el = null; // fading out: start a fresh one
  if (!el) { el = document.createElement('div'); el.id = 'boot'; el.className = 'ob'; document.body.append(el); }
  return el;
}

// the page: the wind on one side, the form on the other; built once, then each step changes what they show
let wind = null, wrote = '';
function frame() {
  if ($('.ob-wrap')) return;
  root().classList.add('ob-open');
  root().removeAttribute('role');
  root().innerHTML = `<div class="ob-wrap">
    <aside class="ob-air">
      <canvas class="ob-wind" aria-hidden="true"></canvas>
      <div class="ob-brand">${MARK}<b>Pneuma</b></div>
      <figure class="ob-tv" aria-label="Preview of your welcome slide"><div class="ob-slide"><img class="ob-slide-logo" alt="" hidden><span class="ob-slide-kicker">Welcome to</span><b class="ob-slide-title"></b><span class="ob-slide-sub">We’re glad you’re here.</span></div><div class="ob-vs ob-vbig"><iframe src="display.html?still" tabindex="-1"></iframe></div></figure>
      <p class="ob-cap"></p>
    </aside>
    <div class="ob-main" role="main">
      <ol class="ob-steps" aria-label="Setup steps"></ol>
      <section class="ob-panel" aria-live="polite"></section>
    </div>
  </div>`;
  preview();
  wind = startWind($('.ob-wind'), () => el?.querySelector('.ob-cap')).catch((e) => { console.warn('wind unavailable:', e.message); return { write() {} }; });
  wrote = '';
}
const AIR = {
  email: ['πνεῦμα', () => word('πνεῦμα', "'GFS Didot', Didot, Georgia, serif"), '<b>Scripture on the screen before the pastor finishes the sentence.</b>'],
  code: ['envelope', () => envelope, '<b>Your code is on its way.</b>'],
  slide: ['', () => null, 'Your welcome slide, as it will look on the TV'],
  verse: ['', () => null, 'A verse, as it will look on the TV'],
};
function air(key, make, cap) {
  if (cap != null) $('.ob-cap').innerHTML = cap;
  if (key === wrote) return;
  wrote = key;
  wind?.then((w) => { if (wrote === key) w.write(make()); });
}
function scene(name) {
  $('.ob-air').classList.toggle('tv', name === 'slide' || name === 'verse');
  $('.ob-air').classList.toggle('verse', name === 'verse');
  if (AIR[name]) { air(...AIR[name]); return; }
  nameInAir(); // the church's name, as it's typed
}
let naming = 0;
function nameInAir(wait = 0) {
  clearTimeout(naming);
  naming = setTimeout(() => {
    if (!$('.ob-air') || $('.ob-air').classList.contains('tv')) return;
    const n = look.name.trim().replace(/\s+/g, ' ').slice(0, 60);
    air(`name ${n}`, () => (n ? word(n) : null), n ? '<b>Your name on the wind.</b>' : '<b>Type your church’s name and watch the wind write it.</b>');
  }, wait);
}

/** live preview on the little TV */
export function preview(patch = {}) {
  Object.assign(look, patch);
  if (!$('.ob-slide')) return;
  const s = $('.ob-slide');
  s.style.setProperty('--ob-bg', look.bg); s.style.setProperty('--ob-fg', look.text); s.style.setProperty('--ob-ac', look.accent);
  $('.ob-slide-title').textContent = look.name.trim() || 'Your church';
  $('.ob-slide-title').classList.toggle('ph', !look.name.trim());
  const img = $('.ob-slide-logo');
  img.hidden = !look.logo;
  if (look.logo && img.getAttribute('src') !== look.logo) img.src = look.logo;
}

function stepper(i) {
  const o = $('.ob-steps');
  o.hidden = i < 0;
  o.innerHTML = STEPS.map((s, k) => `<li class="${k < i ? 'done' : k === i ? 'now' : ''}" ${k === i ? 'aria-current="step"' : ''}>${s}</li>`).join('');
}

// swaps the form side, and what the wind is writing
function panel(step, sc, html) {
  frame();
  stepper(step);
  const p = $('.ob-panel');
  p.classList.remove('in');
  p.innerHTML = html;
  scene(sc);
  void p.offsetWidth;
  p.classList.add('in');
  return p;
}
const msg = (text, bad = false) => { const m = $('.ob-msg'); if (!m) return; m.textContent = text; m.classList.toggle('bad', bad); };
const fail = (err) => msg(friendly(err).text, true);
const busy = (btn, on, label) => { btn.disabled = on; btn.classList.toggle('busy', on); if (label) btn.querySelector('span').textContent = label; };

/** the brand splash while we find out who's here (already on screen from index.html) */
export function obSplash() { root(); }

/** the logo goes to its place in the sidebar, the wind blows out, and the console is there underneath */
export function obDone() {
  const r = root();
  const from = r.isConnected && [...r.querySelectorAll('.ob-mark')].map((m) => [m, m.getBoundingClientRect()]).find(([, b]) => b.width);
  document.documentElement.classList.remove('booting');
  if (!r.isConnected) return;
  // let the console lay out and paint once underneath before the splash starts fading, so Safari never shows it half-drawn
  // (with a timer too: a tab loading in the background gets no animation frames, and must not keep the splash)
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    if (from && !document.hidden) fly(...from);
    r.classList.add('ob-leave');
    setTimeout(() => r.remove(), 560);
  };
  requestAnimationFrame(() => requestAnimationFrame(leave));
  setTimeout(leave, 120);
}
function fly(mark, a) {
  const home = document.querySelector('.rail-logo .logo'), b = home?.getBoundingClientRect();
  if (!b?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const m = mark.cloneNode(true);
  m.setAttribute('class', 'logo ob-fly');
  Object.assign(m.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
  document.documentElement.append(m); // outside <body>, which is drawn scaled
  mark.style.visibility = home.style.visibility = 'hidden';
  const land = () => { m.remove(); home.style.visibility = ''; };
  m.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})` }, { transform: 'none' }],
    { duration: 620, easing: 'cubic-bezier(.65, 0, .15, 1)' }).finished.then(land, land);
}

/* ---------------- 1. sign in: email, then the code (or the link) ---------------- */
export function obSignIn(sb) {
  return new Promise((resolve) => {
    let email = '', finished = false, resendAt = 0, timer = null;
    const done = (session) => { if (finished) return; finished = true; clearInterval(timer); resolve(session); };
    sb.auth.onAuthStateChange((_e, session) => { if (session) done(session); }); // the link was opened in this browser

    const askEmail = () => {
      const p = panel(-1, 'email', `
        <h1>Welcome to Pneuma</h1>
        <p class="ob-sub">Sign in or create your account. There’s no password: we email you a code.</p>
        <form class="ob-form" novalidate>
          <label class="ob-field"><span>Email</span><input id="obEmail" type="email" autocomplete="email" inputmode="email" required placeholder="you@yourchurch.org" value="${esc(email)}"></label>
          <button class="primary ob-go" type="submit"><span>Continue</span></button>
          <p class="ob-msg" role="status"></p>
        </form>
        <p class="ob-fine">By continuing you agree to the <a href="/terms/" target="_blank" rel="noopener">Terms</a> and <a href="/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.</p>`);
      const input = p.querySelector('#obEmail');
      input.focus();
      p.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        email = input.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg('That email doesn’t look right. Check it and try again.', true); input.focus(); return; }
        const btn = p.querySelector('.ob-go');
        busy(btn, true, 'Sending code…'); msg('');
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
        busy(btn, false, 'Continue');
        if (error) return fail(error);
        resendAt = Date.now() + 30000;
        askCode();
      };
    };

    const askCode = () => {
      const p = panel(-1, 'code', `
        <button type="button" class="ob-back" id="obBack">${icon('prev', 16)}Another email</button>
        <h1>Check your email</h1>
        <p class="ob-sub">Type the six digits we sent to <b>${esc(email)}</b>, or click the link in that email.</p>
        <form class="ob-form" novalidate>
          <label class="ob-code" id="obCode">
            <span class="ob-slots" aria-hidden="true"></span>
            <input id="obCodeIn" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false" aria-label="Code from the email">
          </label>
          <button class="primary ob-go" type="submit"><span>Sign in</span></button>
          <p class="ob-msg" role="status"></p>
        </form>
        <p class="ob-fine"><button type="button" class="ob-link" id="obResend"></button><span>Not there in a minute? Look in spam.</span></p>`);
      // One field for the whole code, drawn as six slots: Supabase's "Email OTP Length" (Authentication → Sign In /
      // Providers → Email) is 6. A pasted or autofilled code goes straight in, and the sixth digit submits.
      const CODE_LEN = 6;
      const box = p.querySelector('#obCode'), field = p.querySelector('#obCodeIn'), slots = p.querySelector('.ob-slots');
      const code = () => field.value;
      const draw = () => {
        const v = field.value;
        const at = document.activeElement === field ? Math.min(v.length, CODE_LEN - 1) : -1;
        slots.innerHTML = Array.from({ length: CODE_LEN }, (_, i) =>
          `<i class="${i < v.length ? 'on' : ''}${i === at ? ' at' : ''}">${v[i] || ''}</i>`).join('');
        box.classList.toggle('full', v.length === CODE_LEN);
      };
      field.addEventListener('input', () => {
        // no maxlength on the input: it would clip a pasted "123 456" before the space is taken out
        field.value = field.value.replace(/\D/g, '').slice(0, CODE_LEN);
        msg('');
        draw();
        if (field.value.length === CODE_LEN) submit();
      });
      field.addEventListener('focus', draw);
      field.addEventListener('blur', draw);
      field.addEventListener('keyup', draw); // the caret moved (arrows)
      draw();
      field.focus();
      const btn = p.querySelector('.ob-go');
      let checking = false;
      const submit = async () => {
        const token = code();
        if (checking) return;
        if (token.length < CODE_LEN) { msg('Type all six digits of the code from the email.', true); field.focus(); return; }
        checking = true;
        busy(btn, true, 'Checking…'); msg('');
        const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
        checking = false;
        busy(btn, false, 'Sign in');
        if (error) {
          if (/expired|invalid|otp/i.test(error.message || '')) msg('That code didn’t work. Use the newest email we sent, or send a new code.', true);
          else fail(error);
          p.querySelector('.ob-code').classList.add('shake');
          setTimeout(() => p.querySelector('.ob-code')?.classList.remove('shake'), 400);
          field.value = ''; draw(); field.focus();
          return;
        }
        done(data.session);
      };
      p.querySelector('form').onsubmit = (e) => { e.preventDefault(); submit(); };
      p.querySelector('#obBack').onclick = () => { clearInterval(timer); askEmail(); };
      const resend = p.querySelector('#obResend');
      const tick = () => {
        const left = Math.ceil((resendAt - Date.now()) / 1000);
        resend.disabled = left > 0;
        resend.textContent = left > 0 ? `Send a new code in ${left}s` : 'Send a new code';
      };
      tick();
      clearInterval(timer);
      timer = setInterval(tick, 1000);
      resend.onclick = async () => {
        resend.disabled = true;
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) return fail(error);
        resendAt = Date.now() + 30000; tick();
        msg(`A new code is on its way to ${email}.`);
      };
    };

    askEmail();
  });
}

/* ---------------- 2. the church's name ---------------- */
// save(name) creates or names the church; email + onSignOut only when there are accounts
export function obChurch({ email = '', onSignOut, save }) {
  return new Promise((resolve) => {
    const p = panel(0, 'name', `
      <h1>What’s your church called?</h1>
      <p class="ob-sub">It goes on your welcome slide. You can change it any time.</p>
      <form class="ob-form" novalidate>
        <label class="ob-field"><span>Church name</span><input id="obName" required maxlength="120" autocomplete="organization" placeholder="e.g. Grace Chapel International"></label>
        <button class="primary ob-go" type="submit"><span>Continue</span></button>
        <p class="ob-msg" role="status"></p>
      </form>
      ${email ? `<p class="ob-fine"><span>Signed in as <b>${esc(email)}</b></span><button type="button" class="ob-link" id="obOut">Not you?</button></p>` : ''}`);
    const input = p.querySelector('#obName');
    input.oninput = () => { preview({ name: input.value }); nameInAir(420); };
    input.focus();
    p.querySelector('#obOut')?.addEventListener('click', () => onSignOut?.());
    p.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (name.length < 2) { msg('Type your church’s name (at least 2 letters).', true); input.focus(); return; }
      const btn = p.querySelector('.ob-go');
      busy(btn, true, 'Setting up your church…'); msg('');
      try { await save(name); } catch (err) { busy(btn, false, 'Continue'); return fail(err); }
      preview({ name });
      resolve(name);
    };
  });
}

/* ---------------- 3. logo and colour (optional) ---------------- */
// upload(file) → image address; save({ logo, accent }) stores them
export function obLook({ name, logo = '', accent = ACCENTS[0][0], upload, save }) {
  preview({ name, logo, accent });
  return new Promise((resolve) => {
    const p = panel(1, 'slide', `
      <h1>Make it look like ${esc(name)}</h1>
      <p class="ob-sub">Your logo, and a colour for the headings. Watch the slide change.</p>
      <form class="ob-form" novalidate>
        <div class="ob-field"><span>Logo</span>
          <label class="ob-drop" id="obDrop" tabindex="0">
            <input type="file" id="obFile" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" hidden>
            <img id="obLogoImg" alt="" ${logo ? `src="${esc(logo)}"` : 'hidden'}>
            <span class="ob-drop-text"><b>${logo ? 'Change logo' : 'Upload your logo'}</b><em>Drop it here or click. A PNG with a clear background looks best.</em></span>
          </label>
        </div>
        <div class="ob-field"><span>Heading colour</span>
          <div class="ob-swatches" role="radiogroup" aria-label="Heading colour">
            ${ACCENTS.map(([c, n]) => `<button type="button" role="radio" class="ob-sw" data-c="${c}" style="--c:${c}" aria-label="${n}" title="${n}"></button>`).join('')}
            <label class="ob-sw ob-sw-custom" title="Your own colour"><input type="color" id="obCustom" value="${esc(accent)}" aria-label="Your own colour">${icon('plus', 16)}</label>
          </div>
        </div>
        <div class="ob-row">
          <button class="primary ob-go" type="submit"><span>Continue</span></button>
          <button type="button" class="ob-skip" id="obSkip">Skip for now</button>
        </div>
        <p class="ob-msg" role="status"></p>
      </form>`);
    let cur = { logo, accent };
    const pick = (c) => {
      cur.accent = c;
      p.querySelectorAll('.ob-sw[data-c]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.c.toLowerCase() === c.toLowerCase())));
      const own = !ACCENTS.some(([a]) => a.toLowerCase() === c.toLowerCase()), box = p.querySelector('.ob-sw-custom');
      box.classList.toggle('on', own); box.style.setProperty('--c', own ? c : 'transparent');
      preview({ accent: c });
    };
    pick(accent);
    p.querySelectorAll('.ob-sw[data-c]').forEach((b) => { b.onclick = () => pick(b.dataset.c); });
    p.querySelector('#obCustom').oninput = (e) => pick(e.target.value);

    const drop = p.querySelector('#obDrop'), file = p.querySelector('#obFile');
    const take = async (f) => {
      if (!f) return;
      drop.classList.add('busy'); msg('Uploading your logo…');
      try {
        const url = await upload(f);
        cur.logo = url;
        const img = p.querySelector('#obLogoImg'); img.src = url; img.hidden = false;
        p.querySelector('.ob-drop-text b').textContent = 'Change logo';
        preview({ logo: url }); msg('');
      } catch (err) { fail(err); } finally { drop.classList.remove('busy'); }
    };
    drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } };
    file.onchange = () => take(file.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); };

    p.querySelector('#obSkip').onclick = () => resolve(null);
    p.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = p.querySelector('.ob-go');
      busy(btn, true, 'Saving…'); msg('');
      try { await save(cur); } catch (err) { busy(btn, false, 'Continue'); return fail(err); }
      resolve(cur);
    };
  });
}

/* ---------------- 4. how verses look: one of the templates ---------------- */
// look: { theme, font, brand } the church has so far; save(id) stores the pick. The little TV shows it full size.
const VERSE_PICKS = ['classic', 'centre', 'living-water', 'framed', 'side', 'paper'];
export function obVerse({ look: l, save }) {
  return new Promise((resolve) => {
    const p = panel(2, 'verse', `
      <h1>How should verses look?</h1>
      <p class="ob-sub">Pick a starting point. Fonts, colours, backgrounds and where everything goes can be changed later in Verse design, with more templates.</p>
      <form class="ob-form" novalidate>
        <div class="ob-verses" role="radiogroup" aria-label="Scripture template">${VERSE_PICKS.map((id) => `<button type="button" role="radio" data-t="${id}"><span class="ob-vs"><iframe src="display.html?still" tabindex="-1" aria-hidden="true"></iframe></span>${esc(TEMPLATES.find((t) => t.id === id).name)}</button>`).join('')}</div>
        <div class="ob-row"><button class="primary ob-go" type="submit"><span>Continue</span></button></div>
        <p class="ob-msg" role="status"></p>
      </form>`);
    let cur = 'classic';
    const draw = (f, id, still) => {
      const { bgVideo, ...st } = TEMPLATES.find((t) => t.id === id).style;
      try { f.contentWindow?.receive?.({ ...SAMPLE, ...l, scripture: still || !bgVideo ? st : { ...st, bgVideo } }); } catch {}
    };
    const fitted = (f, id, still) => {
      new ResizeObserver(() => { f.style.transform = `scale(${f.parentElement.clientWidth / 1600})`; }).observe(f.parentElement);
      f.addEventListener('load', () => draw(f, id(), still));
    };
    const big = $('.ob-vbig iframe');
    fitted(big, () => cur);
    const pick = (id) => { cur = id; p.querySelectorAll('[data-t]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.t === id))); draw(big, id); };
    p.querySelectorAll('[data-t]').forEach((b) => { fitted(b.querySelector('iframe'), () => b.dataset.t, true); b.onclick = () => pick(b.dataset.t); });
    pick(cur);
    p.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = p.querySelector('.ob-go');
      busy(btn, true, 'Saving…'); msg('');
      try { await save(cur); } catch (err) { busy(btn, false, 'Continue'); return fail(err); }
      resolve(cur);
    };
  });
}

/* ---------------- 5. ready: the projector link and how to start ---------------- */
export function obReady({ name, projectorUrl }) {
  return new Promise((resolve) => {
    const p = panel(3, 'slide', `
      <h1>${esc(name)} is ready</h1>
      <p class="ob-sub">Three things before the first service.</p>
      <ul class="ob-todo">
        <li>${icon('tv', 20)}<b>Open the projector screen on the TV computer</b>
          <span>Open this link there and press F11 for full screen. It shows whatever you put up.</span>
          <span class="ob-copy"><input readonly value="${esc(projectorUrl)}" aria-label="Projector link"><button type="button" id="obCopy">Copy</button></span></li>
        <li>${icon('settings', 20)}<b>Plug in the sound desk</b><span>A cable from the mixer gives the cleanest sound. Choose it in Settings → Listening.</span></li>
        <li>${icon('mic', 20)}<b>Press Start when the sermon begins</b><span>Verses go up as they’re read. You can always put up or take down anything yourself.</span></li>
      </ul>
      <div class="ob-row"><button class="primary ob-go" type="button" id="obOpen"><span>Open the console</span></button></div>`);
    p.querySelector('#obCopy').onclick = async (e) => {
      const input = p.querySelector('.ob-copy input');
      try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand?.('copy'); }
      e.target.textContent = 'Copied';
      setTimeout(() => { e.target.textContent = 'Copy'; }, 1600);
    };
    p.querySelector('#obOpen').focus();
    p.querySelector('#obOpen').onclick = () => resolve();
  });
}
