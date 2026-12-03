// Accounts on the hosted version: sign in by email (Supabase), pick or create the church, and sign every /api/
// request so the server knows who's spending AI and speech credit. The laptop server (server.py) has no accounts:
// it belongs to one church and keeps everything in library/, so none of this runs there.

import { obSignIn, obChurch } from './onboard.js';

const SUPABASE_JS = 'https://esm.sh/@supabase/supabase-js@2.49.4';
const LAST_CHURCH = 'pneuma-church';
export const acct = { on: false, sb: null, session: null, church: null, role: '', churches: [], isNew: false };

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
  if (!acct.session) acct.session = await obSignIn(acct.sb);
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
    // a new account: name the church (on the onboarding page, which stays up until the console is ready)
    await obChurch({
      email: acct.session.user.email,
      onSignOut: () => signOut(),
      save: async (name) => {
        const { data, error } = await acct.sb.rpc('create_church', { p_name: name });
        if (error) throw new Error(error.message);
        try { localStorage.setItem(LAST_CHURCH, data); } catch {}
      },
    });
    acct.isNew = true;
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
