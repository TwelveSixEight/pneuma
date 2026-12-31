// Accounts on the hosted version: sign in by email (Supabase), pick or create the church, and sign every /api/
// request so the server knows who's spending AI and speech credit. The laptop server (server.py) has no accounts:
// it belongs to one church and keeps everything in library/, so none of this runs there.

import { obSignIn, obChurch } from './onboard.js';

const SUPABASE_JS = 'https://esm.sh/@supabase/supabase-js@2.49.4';
const LAST_CHURCH = 'pneuma-church';
export const acct = { on: false, sb: null, session: null, church: null, role: '', churches: [], isNew: false, rooms: [], room: 'main' };

// While listening live, the console holds a lease: the server counts its minutes against the church's hours and only
// gives speech tokens and AI answers to a live lease (see src/billing.js).
export const lease = { id: '', left: 0, plan: '', timer: 0, onEnd: null };
const LEASED = /^\/api\/(deepgram-token|assembly-token|ai|jev|stt|summary)$/;

let statusP = null;
export const serverStatus = () => (statusP ||= fetch('/api/status').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

// Resolves once /api/ calls are answered: signed in, or on a site without accounts
let haveSession;
const session = new Promise((ok) => { haveSession = ok; });
export const signedIn = serverStatus().then((st) => (st.supabase?.url && st.supabase?.key ? session : null));

// every same-origin /api/ call carries the signed-in person's token
const rawFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (acct.session && (url.startsWith('/api/') || url.startsWith(`${location.origin}/api/`))) {
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    headers.set('Authorization', `Bearer ${acct.session.access_token}`);
    if (lease.id && LEASED.test(url.replace(location.origin, '').split('?')[0])) headers.set('X-Pneuma-Lease', lease.id);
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
  haveSession();
  await chooseChurch();
  await loadRooms();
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

/* ---------------- rooms ---------------- */
// The main hall is the church's own projector link; Ministry adds rooms (youth church, overflow) with their own.
// Each computer remembers which room it runs, and its slides go to that room's projector.
const ROOM_KEY = () => `pneuma-room:${acct.church.id}`;
export async function loadRooms() {
  const { data } = await acct.sb.from('rooms').select('id, name, display_key').eq('church_id', acct.church.id).order('created_at');
  acct.rooms = [{ id: 'main', name: 'Main hall', display_key: acct.church.display_key }, ...(data || [])];
  let saved = 'main';
  try { saved = localStorage.getItem(ROOM_KEY()) || 'main'; } catch {}
  setRoom(acct.rooms.some((r) => r.id === saved) ? saved : 'main');
}
export const currentRoom = () => acct.rooms.find((r) => r.id === acct.room) || acct.rooms[0];
export function setRoom(id) {
  acct.room = id;
  const key = currentRoom()?.display_key || acct.church.display_key;
  try { localStorage.setItem(ROOM_KEY(), id); localStorage.setItem('pneuma-channel', key); } catch {}
  globalThis.PNEUMA_CHANNEL = key;
}
export async function addRoom(name) {
  const { error } = await acct.sb.rpc('add_room', { c: acct.church.id, p_name: name });
  if (error) throw new Error(error.message);
  await loadRooms();
}
export async function removeRoom(id) {
  const { error } = await acct.sb.rpc('remove_room', { r: id });
  if (error) throw new Error(error.message);
  await loadRooms();
}
export const projectorLink = (room = currentRoom()) => (acct.church ? `${location.origin}/display.html?ch=${room?.display_key || acct.church.display_key}` : '');
export async function newProjectorLink(room = currentRoom()) {
  const main = !room || room.id === 'main';
  const { data, error } = main
    ? await acct.sb.rpc('rotate_display_key', { c: acct.church.id })
    : await acct.sb.rpc('rotate_room_key', { r: room.id });
  if (error) throw new Error(error.message);
  if (main) acct.church.display_key = data;
  await loadRooms();
  return projectorLink(acct.rooms.find((r) => r.id === (room?.id || 'main')));
}

/* ---------------- live hours ---------------- */
// start: { ok, lease, left } or { ok: false, reason: 'no_hours' | 'rooms_full' | 'room_busy' | 'error', ... }
export async function startLease() {
  stopLease();
  const r = await fetch('/api/listen/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ church: acct.church.id, room: acct.room }) })
    .then((x) => x.json()).catch(() => ({ ok: false, reason: 'error', error: 'Couldn’t reach Pneuma. Check the internet.' }));
  if (!r.ok) return r;
  Object.assign(lease, { id: r.lease, left: r.left, plan: r.plan });
  lease.timer = setInterval(beat, 60_000);
  return r;
}
async function beat() {
  if (!lease.id) return;
  const r = await fetch('/api/listen/beat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lease: lease.id }) })
    .then((x) => x.json()).catch(() => null);
  if (!r) return; // offline for a moment: the next check-in counts the time (up to 3 minutes)
  if (r.ok) { lease.left = r.left; lease.plan = r.plan; return; }
  const end = lease.onEnd;
  stopLease(false);
  end?.(r.reason || 'ended');
}
export function stopLease(tell = true) {
  clearInterval(lease.timer);
  if (tell && lease.id) {
    fetch('/api/listen/beat', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lease: lease.id, end: true }) }).catch(() => {});
  }
  Object.assign(lease, { id: '', timer: 0 });
}
addEventListener('pagehide', () => stopLease());

export async function billingStatus() {
  const r = await fetch(`/api/billing/status?church=${acct.church.id}`);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Couldn’t load billing');
  return d;
}
export async function checkout(body) {
  const r = await fetch('/api/billing/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ church: acct.church.id, ...body }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Payment couldn’t start');
  return d;
}
export async function verifyPayment(checkoutId) {
  const r = await fetch(`/api/billing/verify?checkout=${encodeURIComponent(checkoutId)}`);
  return r.json().catch(() => ({}));
}
// Polar's customer portal: cancel or resume, change card or plan, invoices
export async function billingPortal() {
  const r = await fetch('/api/billing/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ church: acct.church.id }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Couldn’t open billing');
  return d;
}
