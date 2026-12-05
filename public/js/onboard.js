// Onboarding: one full-screen page that is already there at first paint (index.html #boot), so the console never
// shows before we know who's signed in and which church this is. It walks a new church through
//   Sign in → Your church → Look (logo, colour) → Ready
// and a returning one straight through the splash. The console only appears when obDone() fades it away.
// Beside the form, a small projector shows the church's welcome slide and changes as they type.

import { friendly } from './notify.js';

const STEPS = ['Sign in', 'Your church', 'Look', 'Ready'];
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

// the two-column page; built once, then only the form side changes
function frame() {
  if ($('.ob-wrap')) return;
  root().classList.add('ob-open');
  root().innerHTML = `<div class="ob-wrap">
    <aside class="ob-side">
      <div class="ob-brand">${MARK}<b>Pneuma</b></div>
      <div class="ob-pitch"><h2>Scripture on the screen before the pastor finishes the sentence.</h2>
        <p>Pneuma listens to the sermon and puts each verse up on its own. Set up your church once and every service after that just works.</p></div>
      <figure class="ob-tv" aria-label="Preview of your welcome slide">
        <div class="ob-tv-screen"><div class="ob-slide"><img class="ob-slide-logo" alt="" hidden><span class="ob-slide-kicker">Welcome to</span><b class="ob-slide-title"></b><span class="ob-slide-sub">We’re glad you’re here.</span></div></div>
        <figcaption>Your welcome slide, as it will look on the TV</figcaption>
      </figure>
    </aside>
    <main class="ob-main">
      <div class="ob-top"><div class="ob-brand ob-brand-sm">${MARK}<b>Pneuma</b></div><ol class="ob-steps" aria-label="Setup steps"></ol></div>
      <section class="ob-panel" aria-live="polite"></section>
    </main>
  </div>`;
  paint();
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
const paint = () => preview();

function stepper(i) {
  $('.ob-steps').innerHTML = STEPS.map((s, k) => `<li class="${k < i ? 'done' : k === i ? 'now' : ''}" ${k === i ? 'aria-current="step"' : ''}><span>${k < i ? '✓' : k + 1}</span>${s}</li>`).join('');
}

// swaps the form side, with a short slide-in
function panel(step, html) {
  frame();
  stepper(step);
  const p = $('.ob-panel');
  p.classList.remove('in');
  p.innerHTML = html;
  void p.offsetWidth;
  p.classList.add('in');
  return p;
}
const msg = (text, bad = false) => { const m = $('.ob-msg'); if (!m) return; m.textContent = text; m.classList.toggle('bad', bad); };
const fail = (err) => msg(friendly(err).text, true);
const busy = (btn, on, label) => { btn.disabled = on; btn.classList.toggle('busy', on); if (label) btn.querySelector('span').textContent = label; };

/** the brand splash while we find out who's here (already on screen from index.html) */
export function obSplash() { root(); }

/** fade the onboarding away and show the console */
export function obDone() {
  const r = root();
  document.documentElement.classList.remove('booting');
  if (!r.isConnected) return;
  // let the console lay out and paint once underneath before the splash starts fading, so Safari never shows it half-drawn
  // (with a timer too: a tab loading in the background gets no animation frames, and must not keep the splash)
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    r.classList.add('ob-leave');
    setTimeout(() => r.remove(), 380);
  };
  requestAnimationFrame(() => requestAnimationFrame(leave));
  setTimeout(leave, 120);
}

/* ---------------- 1. sign in: email, then the code (or the link) ---------------- */
export function obSignIn(sb) {
  return new Promise((resolve) => {
    let email = '', finished = false, resendAt = 0, timer = null;
    const done = (session) => { if (finished) return; finished = true; clearInterval(timer); resolve(session); };
    sb.auth.onAuthStateChange((_e, session) => { if (session) done(session); }); // the link was opened in this browser

    const askEmail = () => {
      const p = panel(0, `
        <h1>Welcome to Pneuma</h1>
        <p class="ob-sub">Sign in or create an account with your email. No password: we email you a sign-in code.</p>
        <form class="ob-form" novalidate>
          <label class="ob-field"><span>Email address</span><input id="obEmail" type="email" autocomplete="email" inputmode="email" required placeholder="you@yourchurch.org" value="${esc(email)}"></label>
          <button class="primary ob-go" type="submit"><span>Continue</span><i class="ob-arrow">→</i></button>
          <p class="ob-msg" role="status"></p>
        </form>
        <p class="ob-fine">New here? The same step creates your account. You’ll name your church next. By continuing you agree to the <a href="/terms/" target="_blank" rel="noopener">Terms</a> and <a href="/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.</p>`);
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
      const p = panel(0, `
        <button type="button" class="ob-back" id="obBack">← Back</button>
        <h1>Check your email</h1>
        <p class="ob-sub">We sent a code to <b>${esc(email)}</b>. Type it below, or click the link in the email.</p>
        <form class="ob-form" novalidate>
          <label class="ob-code" id="obCode">
            <span class="ob-slots" aria-hidden="true"></span>
            <input id="obCodeIn" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" spellcheck="false" aria-label="Code from the email">
          </label>
          <button class="primary ob-go" type="submit"><span>Sign in</span><i class="ob-arrow">→</i></button>
          <p class="ob-msg" role="status"></p>
        </form>
        <p class="ob-fine"><button type="button" class="ob-link" id="obResend"></button> · Check spam if it isn’t there in a minute.</p>`);
      // One field for the whole code, drawn as slots. Codes are 6 to 10 digits (a project setting), so the slots
      // grow as you type; a pasted or autofilled code goes straight in, and once a sign-in has worked the length is
      // remembered, so a typed code is checked the moment its last digit goes in.
      const LEN_KEY = 'pneuma-code-len2'; // renamed when the codes went to 6, so old remembered lengths are dropped
      // Supabase's "Email OTP Length" (Authentication → Sign In / Providers → Email) is 6 on this project; a code of
      // another length (6 to 10) still works, and the length that last signed in on this computer wins
      const CODE_LEN = 6;
      let known = CODE_LEN;
      try { known = Number(localStorage.getItem(LEN_KEY)) || CODE_LEN; } catch {}
      const box = p.querySelector('#obCode'), field = p.querySelector('#obCodeIn'), slots = p.querySelector('.ob-slots');
      const code = () => field.value;
      const draw = () => {
        const v = field.value, n = Math.min(10, Math.max(known, v.length));
        const at = document.activeElement === field ? Math.min(v.length, n - 1) : -1;
        slots.innerHTML = Array.from({ length: n }, (_, i) =>
          `<i class="${i < v.length ? 'on' : ''}${i === at ? ' at' : ''}${i >= known ? ' more' : ''}">${v[i] || ''}</i>`).join('');
        box.classList.toggle('full', v.length >= known);
      };
      field.addEventListener('input', (e) => {
        const before = field.value;
        field.value = before.replace(/\D/g, '').slice(0, 10);
        msg('');
        draw();
        const whole = e.inputType === 'insertFromPaste' || e.inputType === 'insertReplacementText' || !e.inputType;
        if (field.value.length === known || (whole && field.value.length >= 6)) submit();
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
        if (token.length < 6) { msg('Type every digit of the code from the email.', true); field.focus(); return; }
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
        try { localStorage.setItem(LEN_KEY, String(token.length)); } catch {}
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
    const p = panel(1, `
      <h1>What’s your church called?</h1>
      <p class="ob-sub">It goes on your welcome slide and at the top of the console. You can change it any time.</p>
      <form class="ob-form" novalidate>
        <label class="ob-field"><span>Church name</span><input id="obName" required maxlength="120" autocomplete="organization" placeholder="e.g. Grace Chapel International"></label>
        <button class="primary ob-go" type="submit"><span>Continue</span><i class="ob-arrow">→</i></button>
        <p class="ob-msg" role="status"></p>
      </form>
      ${email ? `<p class="ob-fine">Signed in as <b>${esc(email)}</b> · <button type="button" class="ob-link" id="obOut">Not you?</button></p>` : ''}`);
    const input = p.querySelector('#obName');
    input.oninput = () => preview({ name: input.value });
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
    const p = panel(2, `
      <h1>Make it look like ${esc(name)}</h1>
      <p class="ob-sub">Add your logo and pick a colour for headings on the screen. Both are optional.</p>
      <form class="ob-form" novalidate>
        <div class="ob-field"><span>Logo</span>
          <label class="ob-drop" id="obDrop" tabindex="0">
            <input type="file" id="obFile" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" hidden>
            <img id="obLogoImg" alt="" ${logo ? `src="${esc(logo)}"` : 'hidden'}>
            <span class="ob-drop-text"><b>${logo ? 'Change logo' : 'Upload your logo'}</b><em>PNG with a clear background works best · drop it here or click</em></span>
          </label>
        </div>
        <div class="ob-field"><span>Heading colour</span>
          <div class="ob-swatches" role="radiogroup" aria-label="Heading colour">
            ${ACCENTS.map(([c, n]) => `<button type="button" role="radio" class="ob-sw" data-c="${c}" style="--c:${c}" aria-label="${n}" title="${n}"></button>`).join('')}
            <label class="ob-sw ob-sw-custom" title="Your own colour"><input type="color" id="obCustom" value="${esc(accent)}" aria-label="Your own colour"><span>+</span></label>
          </div>
        </div>
        <div class="ob-row">
          <button class="primary ob-go" type="submit"><span>Continue</span><i class="ob-arrow">→</i></button>
          <button type="button" class="ob-skip" id="obSkip">Skip for now</button>
        </div>
        <p class="ob-msg" role="status"></p>
      </form>`);
    let cur = { logo, accent };
    const pick = (c) => {
      cur.accent = c;
      p.querySelectorAll('.ob-sw[data-c]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.c.toLowerCase() === c.toLowerCase())));
      p.querySelector('.ob-sw-custom').classList.toggle('on', !ACCENTS.some(([a]) => a.toLowerCase() === c.toLowerCase()));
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

/* ---------------- 4. ready: the projector link and how to start ---------------- */
export function obReady({ name, projectorUrl }) {
  return new Promise((resolve) => {
    const p = panel(3, `
      <h1>${esc(name)} is ready</h1>
      <p class="ob-sub">Three things before Sunday:</p>
      <ol class="ob-todo">
        <li><b>Open the projector screen on the TV computer</b>
          <span>Open this link there and press F11 for full screen. It shows whatever you put up.</span>
          <span class="ob-copy"><input readonly value="${esc(projectorUrl)}" aria-label="Projector link"><button type="button" id="obCopy">Copy</button></span></li>
        <li><b>Plug in the sound desk</b><span>A cable from the mixer gives the cleanest sound. Choose it in Settings → Listening.</span></li>
        <li><b>Press the mic button when the sermon starts</b><span>Verses go up as they’re read. You can always put up or take down anything yourself.</span></li>
      </ol>
      <div class="ob-row"><button class="primary ob-go" type="button" id="obOpen"><span>Open the console</span><i class="ob-arrow">→</i></button></div>`);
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
