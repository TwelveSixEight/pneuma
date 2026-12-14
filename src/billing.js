/**
 * Pneuma plans, live hours, rooms and payments (hosted version, with accounts).
 *
 * Live hours: the console asks for a lease when it starts listening (/api/listen/start) and checks in every minute
 * (/api/listen/beat). The database counts the time and refuses once the church's hours are gone; speech tokens and
 * AI calls need a live lease (requireLease). Rooms = leases running at once (Church 1, Ministry 4).
 *
 * Payments go through Polar, in US dollars, from any country. Polar is the merchant of record: it takes the card,
 * charges sales tax / VAT where it is due, sends the receipts and invoices, and renews subscriptions by itself.
 *   - A church is one Polar customer, whose external id is the church id.
 *   - A plan is a Polar subscription (monthly or yearly product). Whenever Polar reports a change to it, the Worker
 *     asks Polar for the subscription as it stands now and copies that onto the church (plan, cycle, period_end,
 *     auto_renew), so events arriving late or out of order can't leave the church in an old state.
 *   - Extra hours are a one-time order on the "extra live hours" product (a custom price the Worker sets). The hours
 *     granted are worked out from what was actually paid, at the church's per-hour rate, and applied once.
 *   - Cancelling, changing card or plan, and invoices are on Polar's customer portal (/api/billing/portal).
 * Webhooks: Polar signs them the Standard Webhooks way; anything unsigned or stale is refused.
 *
 * Secrets: SUPABASE_SECRET_KEY (service role), POLAR_ACCESS_TOKEN (organization access token), POLAR_WEBHOOK_SECRET.
 * Email: Resend (RESEND_API_KEY secret, sending from EMAIL_FROM on a domain verified in Resend); without the key,
 * reminders are only logged.
 */

// prices in US dollars; included hours and rooms are decided in the database (plan_hours, plan_rooms) and match these
export const PLANS = {
  free: { name: "Chapel", monthly: 0, hours: 2, rooms: 1 },
  trial: { name: "Trial", monthly: 0, hours: 6, rooms: 1 },
  church: { name: "Church", monthly: 20, yearly: 200, hours: 15, extra: 2, rooms: 1 },
  ministry: { name: "Ministry", monthly: 60, yearly: 600, hours: 40, extra: 1.5, rooms: 4 },
};
export const TOPUP_HOURS = [5, 10, 20];
const GRACE_DAYS = 3;
const POLAR = "https://api.polar.sh/v1";
// the products made in the Polar dashboard (TwelveSixEight → Products); ids aren't secret
const PRODUCTS = {
  "2261e564-5d93-47c8-9279-01355b3cbff0": { plan: "church", cycle: "monthly" },
  "8964630e-f70a-40fb-8a91-310d2bd1be4d": { plan: "church", cycle: "yearly" },
  "addb37f8-78ca-407e-a0c1-b49e2540d87d": { plan: "ministry", cycle: "monthly" },
  "c00b0c1b-db15-4c18-877f-fa3eb185e961": { plan: "ministry", cycle: "yearly" },
};
const HOURS_PRODUCT = "58adad02-67d8-4414-9450-e72dc3f40a55"; // "Pneuma extra live hours", pay-what-you-want
const productFor = (plan, cycle) => Object.keys(PRODUCTS).find((id) => PRODUCTS[id].plan === plan && PRODUCTS[id].cycle === cycle);
const SITE = "https://pneuma.twelvesixeight.com";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const usd = (n) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (d) => new Date(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const hrs = (s) => { const h = s / 3600; return h >= 10 ? `${Math.round(h)} hours` : `${h.toFixed(1).replace(/\.0$/, "")} hour${h === 1 ? "" : "s"}`; };

/* ---------------- Supabase ---------------- */

// as the signed-in person (their RLS and auth.uid())
async function rpc(env, token, fn, args) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || `database ${res.status}`);
  return data;
}

// as the service role (payments, reminders): never with anything the browser chose without checking it first
async function admin(env, path, init = {}) {
  const key = env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set");
  const headers = { apikey: key, "Content-Type": "application/json", ...(init.headers || {}) };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // an older service_role JWT
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || `database ${res.status}`);
  return data;
}
const adminRpc = (env, fn, args) => admin(env, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

// true the first time (church, kind, period) is marked; false if that notice already went out
async function firstTime(env, church, kind, period) {
  const rows = await admin(env, "notices?on_conflict=church_id,kind,period", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ church_id: church, kind, period }),
  });
  return Array.isArray(rows) && rows.length > 0;
}

/* ---------------- email ---------------- */

async function email(env, to, subject, lines, button) {
  to = [...new Set((to || []).filter(Boolean))];
  if (!to.length) return;
  const text = `${lines.join("\n\n")}${button ? `\n\n${button[0]}: ${button[1]}` : ""}\n\n— Pneuma`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const html = `<div style="font:16px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:#1d1b18;max-width:520px;margin:0 auto;padding:24px">
    ${lines.map((l) => `<p style="margin:0 0 16px">${esc(l)}</p>`).join("")}
    ${button ? `<p style="margin:24px 0"><a href="${esc(button[1])}" style="background:#1d1b18;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;display:inline-block">${esc(button[0])}</a></p>` : ""}
    <p style="margin:24px 0 0;color:#8a847a;font-size:13px">Pneuma · ${SITE.replace("https://", "")}</p></div>`;
  if (!env.RESEND_API_KEY) { console.log("email (no RESEND_API_KEY):", to.join(", "), subject); return; }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `Pneuma <${env.EMAIL_FROM || "billing@mail.twelvesixeight.com"}>`, to, subject, text, html }),
    });
    if (!res.ok) console.error("email failed", res.status, await res.text());
  } catch (err) {
    console.error("email failed", err.message);
  }
}
const contacts = async (env, church) => (await adminRpc(env, "billing_contacts", { c: church })) || [];
const BILLING_URL = `${SITE}/app/#account`;

/* ---------------- leases (live hours and rooms) ---------------- */

const leaseCache = new Map(); // lease → { user, until }: a live lease is re-checked at most every 30 s per isolate

// speech tokens and AI answers only while this person holds a live lease
export async function requireLease(request, env, user) {
  const lease = request.headers.get("X-Pneuma-Lease") || "";
  if (!/^[0-9a-f-]{36}$/.test(lease)) return json({ error: "Start listening first.", code: "no_lease" }, 402);
  const hit = leaseCache.get(lease);
  if (hit && hit.user === user.sub && hit.until > Date.now()) return null;
  let ok = false;
  try { ok = await rpc(env, user.token, "lease_ok", { l: lease }); } catch {}
  if (!ok) { leaseCache.delete(lease); return json({ error: "Live listening has stopped.", code: "lease_over" }, 402); }
  leaseCache.set(lease, { user: user.sub, until: Date.now() + 30_000 });
  if (leaseCache.size > 5000) leaseCache.clear();
  return null;
}

async function listenStart(request, env, user) {
  const { church, room } = await request.json().catch(() => ({}));
  try {
    return json(await rpc(env, user.token, "listen_start", { c: church, p_room: room || "main" }));
  } catch (err) {
    return json({ ok: false, reason: "error", error: err.message }, 400);
  }
}

async function listenBeat(request, env, user, ctx) {
  const { lease, end } = await request.json().catch(() => ({}));
  let r;
  try { r = await rpc(env, user.token, "listen_beat", { l: lease, p_end: !!end }); } catch (err) {
    return json({ ok: false, reason: "error", error: err.message }, 400);
  }
  if (!r.ok || end) leaseCache.delete(lease);
  else leaseCache.set(lease, { user: user.sub, until: Date.now() + 30_000 });
  if (r.church && env.SUPABASE_SECRET_KEY && r.left <= 2 * 3600) ctx.waitUntil(lowHours(env, r).catch((e) => console.error("low hours", e.message)));
  return json(r);
}

// the "2 hours left" and "out of hours" emails, once a month each
async function lowHours(env, r) {
  const month = new Date().toISOString().slice(0, 7);
  const out = r.left <= 0;
  if (!(await firstTime(env, r.church, out ? "out" : "low", month))) return;
  const paid = r.plan === "church" || r.plan === "ministry";
  const to = await contacts(env, r.church);
  if (out) {
    await email(env, to, paid ? "Pneuma: your live hours are used up" : "Pneuma: you’ve used your free live hours",
      paid
        ? ["Your church has used all its live hours for this month, so Pneuma has switched to the free browser listener. Spoken references still go up; quotes, paraphrases and word studies wait until you add hours.",
          `Extra hours are ${usd(PLANS[r.plan].extra)} each and don’t expire. Your included hours come back on the 1st.`]
        : ["Your church has used its free live hours this month, so Pneuma has switched to the free browser listener. Spoken references still go up; quotes, paraphrases and word studies need a plan.",
          `Church is ${usd(PLANS.church.monthly)} a month for ${PLANS.church.hours} live hours.`],
      [paid ? "Add hours" : "Choose a plan", BILLING_URL]);
  } else {
    await email(env, to, `Pneuma: ${hrs(r.left)} of live listening left`,
      [`Your church has ${hrs(r.left)} of live listening left this month.`,
        paid ? `To keep going past that, add extra hours ahead (${usd(PLANS[r.plan].extra)} an hour). They don’t expire.`
          : `When they’re gone Pneuma falls back to the free browser listener. Church is ${usd(PLANS.church.monthly)} a month for ${PLANS.church.hours} live hours.`],
      [paid ? "Add hours" : "See plans", BILLING_URL]);
  }
}

/* ---------------- Polar ---------------- */

async function polar(env, path, body, method) {
  const res = await fetch(`${POLAR}${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error((Array.isArray(d) ? d.map((x) => x.msg).join("; ") : d) || data.error || `Polar ${res.status}`);
  }
  return data;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const live = (ch) => ch.polar_subscription_id && ch.period_end && new Date(ch.period_end).getTime() > Date.now() - GRACE_DAYS * 86400e3;

async function roleIn(env, church, user) {
  if (!UUID.test(church || "")) return "";
  const rows = await admin(env, `members?select=role&church_id=eq.${church}&user_id=eq.${user.sub}`);
  return rows?.[0]?.role || "";
}

async function billingStatus(env, user, url) {
  const church = url.searchParams.get("church") || "";
  try {
    const st = await rpc(env, user.token, "billing_status", { c: church });
    return json({ ...st, currency: "usd", prices: PLANS, topups: TOPUP_HOURS, payments: !!(env.POLAR_ACCESS_TOKEN && env.SUPABASE_SECRET_KEY) });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

// start a payment on Polar's checkout page: a plan (monthly/yearly) or extra hours. A church already on a plan changes
// it on Polar's customer portal instead, so it never ends up paying for two subscriptions.
async function checkout(request, env, user, url) {
  if (!env.POLAR_ACCESS_TOKEN || !env.SUPABASE_SECRET_KEY) return json({ error: "Online payments aren’t switched on yet." }, 503);
  const b = await request.json().catch(() => ({}));
  const role = await roleIn(env, b.church, user);
  if (!["owner", "admin"].includes(role)) return json({ error: "Only the church’s owner or an admin can pay." }, 403);
  const [ch] = await admin(env, `churches?select=id,name,plan,period_end,billing_email,polar_customer_id,polar_subscription_id&id=eq.${b.church}`);
  const st = await rpc(env, user.token, "billing_status", { c: b.church });
  const payer = user.email || ch.billing_email;
  if (payer && !ch.billing_email) await admin(env, `churches?id=eq.${ch.id}`, { method: "PATCH", body: JSON.stringify({ billing_email: payer }) });
  const back = `${url.origin}/app/?paid={CHECKOUT_ID}#account`;
  const who = { external_customer_id: ch.id, customer_email: payer || undefined, customer_name: ch.name || undefined };

  if (b.kind === "plan") {
    const cycle = b.cycle === "yearly" ? "yearly" : "monthly";
    const product = productFor(b.plan, cycle);
    if (!product) return json({ error: "Pick Church or Ministry." }, 400);
    if (live(ch)) return json({ url: await portalUrl(env, ch.id, `${url.origin}/app/#account`) });
    const c = await polar(env, "/checkouts/", { products: [product], success_url: back, ...who, metadata: { church: ch.id, kind: "plan" } });
    return json({ url: c.url });
  }
  if (b.kind === "topup") {
    const p = PLANS[st.plan];
    if (!p?.extra) return json({ error: "Extra hours come with Church and Ministry. Choose a plan first." }, 400);
    const hours = TOPUP_HOURS.includes(Number(b.hours)) ? Number(b.hours) : TOPUP_HOURS[0];
    const rate = Math.round(p.extra * 100); // cents an hour
    const c = await polar(env, "/checkouts/", {
      products: [HOURS_PRODUCT], amount: hours * rate, success_url: back, ...who,
      metadata: { church: ch.id, kind: "topup", hours, rate },
    });
    return json({ url: c.url });
  }
  return json({ error: "bad request" }, 400);
}

async function portalUrl(env, church, returnUrl) {
  const s = await polar(env, "/customer-sessions/", { external_customer_id: church, return_url: returnUrl });
  return s.customer_portal_url;
}

// Polar's customer portal: cancel or resume, change card, switch plan, invoices
async function portal(request, env, user, url) {
  if (!env.POLAR_ACCESS_TOKEN || !env.SUPABASE_SECRET_KEY) return json({ error: "Online payments aren’t switched on yet." }, 503);
  const { church } = await request.json().catch(() => ({}));
  if (!["owner", "admin"].includes(await roleIn(env, church, user))) return json({ error: "Only the church’s owner or an admin can manage billing." }, 403);
  try { return json({ url: await portalUrl(env, church, `${url.origin}/app/#account`) }); } catch (err) {
    return json({ error: "There’s nothing to manage yet: choose a plan first." }, 404);
  }
}

// copy a subscription, as Polar has it now, onto its church
async function syncSubscription(env, id) {
  const sub = await polar(env, `/subscriptions/${encodeURIComponent(id)}`);
  const church = sub.metadata?.church || sub.customer?.external_id;
  const plan = PRODUCTS[sub.product_id];
  if (!UUID.test(church || "") || !plan) { console.log("polar: subscription for something else", sub.id, sub.product_id); return; }
  const [ch] = await admin(env, `churches?select=id,polar_subscription_id&id=eq.${church}`);
  if (!ch) { console.error("polar: no such church", church, sub.id); return; }
  let row;
  if (["active", "trialing"].includes(sub.status)) {
    row = { plan: plan.plan, billing_cycle: plan.cycle, period_end: sub.current_period_end, auto_renew: !sub.cancel_at_period_end };
  } else if (sub.status === "past_due") {
    // the renewal hasn't been paid: the period it would pay for isn't given, only the grace days
    row = { plan: plan.plan, billing_cycle: plan.cycle, period_end: sub.past_due_at || new Date().toISOString(), auto_renew: !sub.cancel_at_period_end };
  } else if (["canceled", "unpaid", "incomplete_expired", "revoked"].includes(sub.status) || sub.ended_at) {
    if (ch.polar_subscription_id !== sub.id) return; // an old subscription ending doesn't touch the current one
    await admin(env, `churches?id=eq.${church}`, { method: "PATCH", body: JSON.stringify({ period_end: sub.ended_at || new Date().toISOString(), auto_renew: false, polar_subscription_id: null }) });
    return;
  } else return; // incomplete: not paid yet
  await admin(env, `churches?id=eq.${church}`, {
    method: "PATCH",
    body: JSON.stringify({ ...row, pay_method: "card", polar_customer_id: sub.customer_id, polar_subscription_id: sub.id }),
  });
}

// a paid order: a plan's first payment or renewal (kept as a payment, the plan itself comes from the subscription),
// or extra hours (granted from what was paid, at the rate the checkout was made with, once)
async function orderPaid(env, o) {
  const church = o.metadata?.church || o.customer?.external_id;
  if (!UUID.test(church || "")) { console.log("polar: order for something else", o.id); return; }
  const paid = o.net_amount ?? o.subtotal_amount ?? 0; // before tax: the tax is Polar's to pay on
  const add = (row) => admin(env, "payments?on_conflict=reference", {
    method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ church_id: church, amount: paid, currency: o.currency || "usd", method: "card", ...row }),
  });
  if (o.product_id === HOURS_PRODUCT) {
    const rate = Number(o.metadata?.rate) || 0;
    const hours = rate && o.currency === "usd" ? Math.floor(paid / rate + 1e-9) : 0;
    if (!hours) { console.error("polar: extra hours order with nothing to grant", o.id, paid, rate, o.currency); return; }
    const reference = o.checkout_id || o.id; // the console asks about its checkout
    await add({ reference, kind: "topup", hours, status: "pending" });
    await adminRpc(env, "apply_payment", { p_ref: reference });
    return;
  }
  const plan = PRODUCTS[o.product_id];
  if (!plan) { console.log("polar: order for another product", o.id, o.product_id); return; }
  await add({ reference: o.id, kind: "plan", plan: plan.plan, cycle: plan.cycle, status: "paid", paid_at: new Date().toISOString() });
  if (o.subscription_id) await syncSubscription(env, o.subscription_id);
}

// back from Polar's checkout page (?paid=<checkout id>): ask Polar how it went
async function verifyReturn(env, user, url) {
  const id = url.searchParams.get("checkout") || "";
  if (!UUID.test(id) || !env.POLAR_ACCESS_TOKEN) return json({ error: "bad checkout" }, 400);
  let c;
  try { c = await polar(env, `/checkouts/${id}`); } catch (err) { return json({ error: err.message }, 502); }
  const church = c.metadata?.church || c.external_customer_id;
  if (!(await roleIn(env, church, user))) return json({ error: "not found" }, 404);
  const kind = c.metadata?.kind === "topup" ? "topup" : "plan";
  if (c.status === "failed" || c.status === "expired") return json({ status: "failed", kind });
  if (c.status !== "succeeded") return json({ status: "processing", kind });
  if (kind === "plan") {
    if (c.subscription_id) await syncSubscription(env, c.subscription_id).catch((e) => console.error("polar sync", e.message));
    return json({ status: "paid", kind });
  }
  const [p] = await admin(env, `payments?select=status&reference=eq.${id}`);
  return json({ status: p?.status === "paid" ? "paid" : "processing", kind }); // the hours land with Polar's webhook
}

/* Standard Webhooks: HMAC-SHA256 over "<webhook-id>.<webhook-timestamp>.<body>", base64, sent as "v1,<sig>" (several
   may be listed while a secret is being rotated). A secret made since September 2026 is "whsec_" + the base64 key;
   older Polar secrets used the bytes of the whole string as the key. Both are tried. */
async function signedByPolar(request, raw, secret) {
  const id = request.headers.get("webhook-id"), ts = request.headers.get("webhook-timestamp"), sigs = request.headers.get("webhook-signature");
  if (!id || !ts || !sigs || !secret) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const keys = [new TextEncoder().encode(secret)];
  if (secret.startsWith("whsec_")) { try { keys.unshift(Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0))); } catch {} }
  const got = sigs.split(" ").map((s) => s.split(",")).filter(([v]) => v === "v1").map(([, s]) => s || "");
  for (const k of keys) {
    const key = await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
    const want = btoa(String.fromCharCode(...mac));
    for (const g of got) {
      let diff = want.length ^ g.length;
      for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (g.charCodeAt(i) || 0);
      if (!diff) return true;
    }
  }
  return false;
}

async function webhook(request, env) {
  if (!env.POLAR_WEBHOOK_SECRET || !env.POLAR_ACCESS_TOKEN || !env.SUPABASE_SECRET_KEY) return json({ error: "payments are not set up" }, 503);
  const raw = await request.text();
  if (!(await signedByPolar(request, raw, env.POLAR_WEBHOOK_SECRET))) return json({ error: "bad signature" }, 403);
  const ev = JSON.parse(raw), d = ev.data || {};
  console.log("polar", ev.type, d.id);
  try {
    if (ev.type === "order.paid") await orderPaid(env, d);
    else if (ev.type?.startsWith("subscription.")) await syncSubscription(env, d.id);
    else if (ev.type === "order.refunded") console.log("polar: refunded", d.id, d.refunded_amount, d.metadata?.church || d.customer?.external_id);
  } catch (err) {
    console.error("polar webhook", ev.type, d.id, err.message);
    return json({ error: err.message }, 500); // Polar tries again
  }
  return json({ ok: true });
}

/* ---------------- routes ---------------- */

// returns a Response for billing/listening routes, or null. `user` is the signed-in person (null for the webhook).
export async function billingRoute(request, env, url, user, ctx) {
  const p = url.pathname, m = request.method;
  if (p === "/api/polar/webhook" && m === "POST") return webhook(request, env);
  if (!user) return null;
  if (p === "/api/listen/start" && m === "POST") return listenStart(request, env, user);
  if (p === "/api/listen/beat" && m === "POST") return listenBeat(request, env, user, ctx);
  if (p === "/api/billing/status" && m === "GET") return billingStatus(env, user, url);
  if (p === "/api/billing/checkout" && m === "POST") return checkout(request, env, user, url).catch((e) => json({ error: e.message }, 502));
  if (p === "/api/billing/verify" && m === "GET") return verifyReturn(env, user, url);
  if (p === "/api/billing/portal" && m === "POST") return portal(request, env, user, url);
  return null;
}

/* ---------------- daily: reminders (cron, 08:00 UTC) ---------------- */
// Polar renews subscriptions and emails about cards itself. What's left here: a church whose plan won't renew (it was
// cancelled, or the card kept failing) hears before it ends, when it ends, and when it moves to Chapel.

export async function dailyBilling(env) {
  if (!env.SUPABASE_SECRET_KEY) return;
  const now = Date.now(), DAY = 86400e3;
  const from = new Date(now - (GRACE_DAYS + 2) * DAY).toISOString(), to = new Date(now + 3 * DAY).toISOString();
  const rows = await admin(env, `churches?select=id,name,plan,period_end,billing_cycle,auto_renew,polar_subscription_id&plan=in.(church,ministry)&period_end=gte.${from}&period_end=lte.${to}`);
  for (const ch of rows || []) {
    try { await remind(env, ch, now, DAY); } catch (err) { console.error("billing reminder", ch.id, err.message); }
  }
}

async function remind(env, ch, now, DAY) {
  const end = new Date(ch.period_end).getTime(), period = ch.period_end.slice(0, 10);
  const plan = PLANS[ch.plan], price = plan[ch.billing_cycle || "monthly"];
  if (ch.polar_subscription_id && ch.auto_renew && end > now) return; // Polar renews it
  const to = await contacts(env, ch.id);
  const lapse = end + GRACE_DAYS * DAY;
  if (end > now) {
    if (await firstTime(env, ch.id, "renew-due", period)) {
      await email(env, to, `Pneuma: your plan ends ${day(end)}`,
        [`Your ${plan.name} plan ends on ${day(end)} and isn’t set to renew. Renew for ${usd(price)} to keep your live hours.`,
          `If it isn’t renewed, Pneuma keeps working for ${GRACE_DAYS} more days, then moves to the free Chapel plan.`], ["Renew", BILLING_URL]);
    }
    return;
  }
  if (now < lapse && await firstTime(env, ch.id, "ended", period)) {
    await email(env, to, `Pneuma: your ${plan.name} plan has ended`,
      [`Your ${plan.name} plan ended on ${day(end)}. Live listening keeps working until ${day(lapse)}; renew before then to keep your hours and rooms.`],
      ["Renew now", BILLING_URL]);
  }
  if (now >= lapse && await firstTime(env, ch.id, "lapsed", period)) {
    await email(env, to, "Pneuma: you’re on the free Chapel plan now",
      [`Your ${plan.name} plan wasn’t renewed, so your church is on Chapel: ${PLANS.free.hours} live hours a month, then the free browser listener.`,
        "Your slides, songs and past services are all still there. Renew any time to get your hours back."], ["Renew", BILLING_URL]);
  }
}
