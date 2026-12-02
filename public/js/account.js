// Accounts on the hosted version: sign in by email (Supabase), pick or create the church, and sign every /api/
// request so the server knows who's spending AI and speech credit. The laptop server (server.py) has no accounts:
// it belongs to one church and keeps everything in library/, so none of this runs there.

import { friendly } from './notify.js';

const SUPABASE_JS = 'https://esm.sh/@supabase/supabase-js@2.49.4';
const LAST_CHURCH = 'pneuma-church';
export const acct = { on: false, sb: null, session: null, church: null, role: '', churches: [] };

let statusP = null;
export const serverStatus = () => (statusP ||= fetch('/api/status').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

// every same-origin /api/ call carries the signed-in person's token
const rawFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (acct.session && (url.startsWith('/api/') || url.startsWith(`${location.origin}/api/`))) {
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    headers.set('Authorization', `Bearer ${acct.session.access_token}`);
    init = { ...init, headers };
  }
  return rawFetch(input, init);
};

// Resolves once someone is signed in and working in a church (accounts on), or straight away (accounts off).
export async function startAccounts() {
  const st = await serverStatus();
  if (!st.supabase?.url || !st.supabase?.key) return acct;
  const { createClient } = await import(SUPABASE_JS);
  acct.sb = createClient(st.supabase.url, st.supabase.key, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });
  acct.on = true;
  acct.sb.auth.onAuthStateChange((event, session) => {
    acct.session = session;
    if (event === 'SIGNED_OUT') location.reload();
  });
  acct.session = (await acct.sb.auth.getSession()).data.session;
  if (!acct.session) acct.session = await signInScreen();
  await chooseChurch();
  try { localStorage.setItem('pneuma-channel', acct.church.display_key); } catch {}
  globalThis.PNEUMA_CHANNEL = acct.church.display_key;
  return acct;
}

async function loadChurches() {
  const { data, error } = await acct.sb.from('members').select('role, churches(id, name, display_key, plan)').order('created_at');
  if (error) throw new Error(error.message);
  acct.churches = (data || []).filter((m) => m.churches).map((m) => ({ ...m.churches, role: m.role }));
}

async function chooseChurch() {
  await loadChurches();
  if (!acct.churches.length) {
    await createChurchScreen();
    await loadChurches();
  }
  let last = '';
  try { last = localStorage.getItem(LAST_CHURCH) || ''; } catch {}
  acct.church = acct.churches.find((c) => c.id === last) || acct.churches[acct.churches.length - 1];
  acct.role = acct.church.role;
}
export function switchChurch(id) {
  try { localStorage.setItem(LAST_CHURCH, id); } catch {}
  location.reload();
}
export async function signOut() { await acct.sb.auth.signOut(); }
export const projectorLink = () => (acct.church ? `${location.origin}/display.html?ch=${acct.church.display_key}` : '');
export async function newProjectorLink() {
  const { data, error } = await acct.sb.rpc('rotate_display_key', { c: acct.church.id });
  if (error) throw new Error(error.message);
  acct.church.display_key = data;
  try { localStorage.setItem('pneuma-channel', data); } catch {}
  globalThis.PNEUMA_CHANNEL = data;
  return projectorLink();
}

/* ---------------- sign-in and new-church screens ---------------- */
const MARK = `<svg class="acct-mark" viewBox="0 0 76 52" aria-hidden="true"><rect x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/><text x="38" y="37.5" text-anchor="middle" font-family="'GFS Didot', Didot, Georgia, serif" font-size="31" fill="#e8c07a">πα</text><g fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/><rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g></svg>`;
function screen(html) {
  const el = document.createElement('div');
  el.className = 'acct';
  el.innerHTML = `<div class="acct-card"><div class="acct-brand">${MARK}<b>Pneuma</b></div>${html}</div>`;
  document.body.append(el);
  return el;
}
const sayErr = (el, error) => say(el, friendly(error).text, true);
const say = (el, text, bad = false) => { const m = el.querySelector('.acct-msg'); m.textContent = text; m.classList.toggle('bad', bad); };

function signInScreen() {
  return new Promise((resolve) => {
    const el = screen(`
      <h1>Sign in</h1>
      <p class="acct-sub">We’ll email you a sign-in link and a 6-digit code. No password needed.</p>
      <form class="acct-form" id="aEmailForm"><label>Email<input id="aEmail" type="email" autocomplete="email" required placeholder="you@yourchurch.org"></label>
        <button class="primary" type="submit">Email me a sign-in link</button></form>
      <form class="acct-form" id="aCodeForm" hidden><label>Code from the email<input id="aCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456"></label>
        <button class="primary" type="submit">Sign in</button><button type="button" class="link" id="aBack">Use a different email</button></form>
      <p class="acct-msg" role="status"></p>`);
    const done = (session) => { el.remove(); resolve(session); };
    acct.sb.auth.onAuthStateChange((event, session) => { if (session && el.isConnected) done(session); }); // the link opened in this browser
    let email = '';
    el.querySelector('#aEmailForm').onsubmit = async (e) => {
      e.preventDefault();
      email = el.querySelector('#aEmail').value.trim();
      say(el, 'Sending…');
      const { error } = await acct.sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) return sayErr(el, error);
      el.querySelector('#aEmailForm').hidden = true;
      el.querySelector('#aCodeForm').hidden = false;
      el.querySelector('#aCode').focus();
      say(el, `Sent to ${email}. Click the link in it, or type the code here.`);
    };
    el.querySelector('#aCodeForm').onsubmit = async (e) => {
      e.preventDefault();
      say(el, 'Checking…');
      const { data, error } = await acct.sb.auth.verifyOtp({ email, token: el.querySelector('#aCode').value.trim(), type: 'email' });
      if (error) return sayErr(el, error);
      done(data.session);
    };
    el.querySelector('#aBack').onclick = () => { el.querySelector('#aCodeForm').hidden = true; el.querySelector('#aEmailForm').hidden = false; say(el, ''); };
    el.querySelector('#aEmail').focus();
  });
}

function createChurchScreen() {
  return new Promise((resolve) => {
    const el = screen(`
      <h1>Your church</h1>
      <p class="acct-sub">Signed in as ${acct.session.user.email.replace(/[<>&"]/g, '')}. What’s your church called? You can add the logo and colours next.</p>
      <form class="acct-form" id="aChurchForm"><label>Church name<input id="aChurch" required maxlength="120" placeholder="e.g. Grace Chapel International"></label>
        <button class="primary" type="submit">Create church</button></form>
      <p class="acct-msg" role="status"></p>`);
    el.querySelector('#aChurchForm').onsubmit = async (e) => {
      e.preventDefault();
      say(el, 'Creating…');
      const { data, error } = await acct.sb.rpc('create_church', { p_name: el.querySelector('#aChurch').value });
      if (error) return sayErr(el, error);
      try { localStorage.setItem(LAST_CHURCH, data); } catch {}
      el.remove();
      resolve(data);
    };
    el.querySelector('#aChurch').focus();
  });
}
