/**
 * Pneuma plans, live hours, rooms and payments (hosted version, with accounts).
 *
 * Live hours: the console asks for a lease when it starts listening (/api/listen/start) and checks in every minute
 * (/api/listen/beat). The database counts the time and refuses once the church's hours are gone; speech tokens and
 * AI calls need a live lease (requireLease). Rooms = leases running at once (Church 1, Ministry 4).
 *
 * Payments go through Paystack, in cedis:
 *   - Card: the first payment saves a reusable authorization; renewals are charged on the renewal day by the daily
 *     cron, with an email 3 days before and a receipt after.
 *   - Mobile money can't be charged again without the payer (Paystack MoMo authorizations aren't reusable), so MoMo
 *     churches get an email 3 days before the plan ends, on the day, and when it lapses (3 days' grace, then Chapel).
 *   - Extra hours are bought ahead (top-ups); an email goes out when a church has 2 hours left and when it runs out.
 * A payment only counts once the Worker has asked Paystack itself (verify), whether that's from the webhook, the
 * page Paystack sends the payer back to, or a card charge.
 *
 * Secrets: SUPABASE_SECRET_KEY (service role, for payments and reminders), PAYSTACK_SECRET_KEY.
 * Email: Resend (RESEND_API_KEY secret, sending from EMAIL_FROM on a domain verified in Resend); without the key,
 * reminders are only logged.
 */

// prices in cedis; included hours and rooms are decided in the database (plan_hours, plan_rooms) and match these
export const PLANS = {
  free: { name: "Chapel", monthly: 0, hours: 2, rooms: 1 },
  trial: { name: "Trial", monthly: 0, hours: 6, rooms: 1 },
  church: { name: "Church", monthly: 250, yearly: 2500, hours: 15, extra: 20, rooms: 1 },
  ministry: { name: "Ministry", monthly: 600, yearly: 6000, hours: 40, extra: 15, rooms: 4 },
};
export const TOPUP_HOURS = [5, 10, 20];
const GRACE_DAYS = 3;
const PAYSTACK = "https://api.paystack.co";
const SITE = "https://pneuma.twelvesixeight.com";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const cedis = (n) => `GH₵${Number(n).toLocaleString("en-GH", { maximumFractionDigits: 2 })}`;
const day = (d) => new Date(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Accra" });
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
          `Extra hours are ${cedis(PLANS[r.plan].extra)} each and don’t expire. Your included hours come back on the 1st.`]
        : ["Your church has used its free live hours this month, so Pneuma has switched to the free browser listener. Spoken references still go up; quotes, paraphrases and word studies need a plan.",
          `Church is ${cedis(PLANS.church.monthly)} a month for ${PLANS.church.hours} live hours.`],
      [paid ? "Add hours" : "Choose a plan", BILLING_URL]);
  } else {
    await email(env, to, `Pneuma: ${hrs(r.left)} of live listening left`,
      [`Your church has ${hrs(r.left)} of live listening left this month.`,
        paid ? `To keep going past that, add extra hours ahead (${cedis(PLANS[r.plan].extra)} each, by mobile money or card). They don’t expire.`
          : `When they’re gone Pneuma falls back to the free browser listener. Church is ${cedis(PLANS.church.monthly)} a month for ${PLANS.church.hours} live hours.`],
      [paid ? "Add hours" : "See plans", BILLING_URL]);
  }
}

/* ---------------- Paystack ---------------- */

async function paystack(env, path, body) {
  const res = await fetch(`${PAYSTACK}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === false) throw new Error(data.message || `Paystack ${res.status}`);
  return data.data;
}
const newRef = () => `pn_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;

async function roleIn(env, church, user) {
  if (!/^[0-9a-f-]{36}$/.test(church || "")) return "";
  const rows = await admin(env, `members?select=role&church_id=eq.${church}&user_id=eq.${user.sub}`);
  return rows?.[0]?.role || "";
}

async function billingStatus(env, user, url) {
  const church = url.searchParams.get("church") || "";
  try {
    const st = await rpc(env, user.token, "billing_status", { c: church });
    return json({ ...st, prices: PLANS, topups: TOPUP_HOURS, payments: !!(env.PAYSTACK_SECRET_KEY && env.SUPABASE_SECRET_KEY) });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

// start a payment: a plan (monthly/yearly) or extra hours, by MoMo or card on Paystack's page, or on the saved card
async function checkout(request, env, user, url) {
  if (!env.PAYSTACK_SECRET_KEY || !env.SUPABASE_SECRET_KEY) return json({ error: "Online payments aren’t switched on yet." }, 503);
  const b = await request.json().catch(() => ({}));
  const role = await roleIn(env, b.church, user);
  if (!["owner", "admin"].includes(role)) return json({ error: "Only the church’s owner or an admin can pay." }, 403);
  const [ch] = await admin(env, `churches?select=id,name,plan,period_end,created_at,card_auth,card_label,billing_email&id=eq.${b.church}`);
  const st = await rpc(env, user.token, "billing_status", { c: b.church });
  const method = ["card", "momo", "saved"].includes(b.method) ? b.method : "momo";
  let row;
  if (b.kind === "plan") {
    const p = PLANS[b.plan];
    if (!p?.monthly) return json({ error: "Pick Church or Ministry." }, 400);
    const cycle = b.cycle === "yearly" ? "yearly" : "monthly";
    row = { kind: "plan", plan: b.plan, cycle, amount: p[cycle] * 100 };
  } else if (b.kind === "topup") {
    const p = PLANS[st.plan];
    if (!p?.extra) return json({ error: "Extra hours come with Church and Ministry. Choose a plan first." }, 400);
    const hours = TOPUP_HOURS.includes(Number(b.hours)) ? Number(b.hours) : TOPUP_HOURS[0];
    row = { kind: "topup", hours, amount: hours * p.extra * 100 };
  } else return json({ error: "bad request" }, 400);

  const reference = newRef();
  const payer = user.email || ch.billing_email;
  await admin(env, "payments", {
    method: "POST",
    body: JSON.stringify({ reference, church_id: ch.id, ...row, method: method === "saved" ? "card" : method, created_by: user.sub }),
  });
  if (payer && !ch.billing_email) await admin(env, `churches?id=eq.${ch.id}`, { method: "PATCH", body: JSON.stringify({ billing_email: payer }) });

  if (method === "saved") {
    if (!ch.card_auth) return json({ error: "There’s no saved card. Pay by card once to save it." }, 400);
    const res = await chargeCard(env, ch, payer, row.amount, reference);
    return json(res.ok ? { done: true, reference } : { error: res.message || "The card was declined." }, res.ok ? 200 : 402);
  }
  const init = await paystack(env, "/transaction/initialize", {
    email: payer,
    amount: row.amount,
    currency: "GHS",
    reference,
    channels: method === "card" ? ["card"] : ["mobile_money"],
    callback_url: `${url.origin}/app/?paid=${reference}#account`,
    metadata: { church: ch.id, kind: row.kind, plan: row.plan, hours: row.hours, cancel_action: `${url.origin}/app/#account` },
  });
  return json({ url: init.authorization_url, reference });
}

async function chargeCard(env, ch, payer, amount, reference) {
  try {
    const d = await paystack(env, "/transaction/charge_authorization", { authorization_code: ch.card_auth, email: payer, amount, currency: "GHS", reference });
    if (d.status === "success") { await settle(env, reference); return { ok: true }; }
    await admin(env, `payments?reference=eq.${reference}`, { method: "PATCH", body: JSON.stringify({ status: "failed" }) });
    return { ok: false, message: d.gateway_response };
  } catch (err) {
    await admin(env, `payments?reference=eq.${reference}`, { method: "PATCH", body: JSON.stringify({ status: "failed" }) }).catch(() => {});
    return { ok: false, message: err.message };
  }
}

// ask Paystack whether this reference was paid, in full, in cedis; if so apply it (once) and send a receipt
async function settle(env, reference) {
  const [p] = await admin(env, `payments?select=*&reference=eq.${encodeURIComponent(reference)}`);
  if (!p) return { status: "unknown" };
  if (p.status === "paid") return { status: "paid", kind: p.kind };
  const d = await paystack(env, `/transaction/verify/${encodeURIComponent(reference)}`);
  if (d.status !== "success") {
    if (["failed", "abandoned", "reversed"].includes(d.status)) {
      await admin(env, `payments?reference=eq.${reference}`, { method: "PATCH", body: JSON.stringify({ status: "failed" }) });
    }
    return { status: d.status };
  }
  if (d.amount !== p.amount || d.currency !== "GHS") {
    console.error("payment amount mismatch", reference, d.amount, p.amount, d.currency);
    return { status: "mismatch" };
  }
  const a = d.authorization || {};
  const card = a.channel === "card" && a.reusable && a.authorization_code;
  const label = card ? `${(a.card_type || a.brand || "Card").trim().replace(/^\w/, (c) => c.toUpperCase())} •••• ${a.last4}` : null;
  const r = await adminRpc(env, "apply_payment", { p_ref: reference, p_card_auth: card || null, p_card_label: label });
  if (!r.already) await receipt(env, p).catch((e) => console.error("receipt", e.message));
  return { status: "paid", kind: p.kind };
}

async function receipt(env, p) {
  const [ch] = await admin(env, `churches?select=name,period_end,pay_method,card_label,auto_renew&id=eq.${p.church_id}`);
  const to = await contacts(env, p.church_id);
  const paid = cedis(p.amount / 100);
  if (p.kind === "plan") {
    const next = ch.pay_method === "card" && ch.auto_renew && ch.card_label
      ? `It renews by itself on ${day(ch.period_end)} with ${ch.card_label}; we’ll email you 3 days before.`
      : `It runs until ${day(ch.period_end)}. We’ll remind you a few days before so you can renew by mobile money.`;
    await email(env, to, `Pneuma receipt: ${PLANS[p.plan].name}, ${paid}`,
      [`Thank you. ${paid} received for ${ch.name || "your church"}: ${PLANS[p.plan].name}, ${p.cycle === "yearly" ? "one year" : "one month"}.`, next, `Reference: ${p.reference}`]);
  } else {
    await email(env, to, `Pneuma receipt: ${p.hours} extra hours, ${paid}`,
      [`Thank you. ${paid} received for ${p.hours} extra live hours for ${ch.name || "your church"}. They’re ready now and don’t expire.`, `Reference: ${p.reference}`]);
  }
}

async function verifyReturn(env, user, url) {
  const ref = url.searchParams.get("ref") || "";
  if (!/^pn_[a-z0-9_]+$/.test(ref)) return json({ error: "bad reference" }, 400);
  const [p] = await admin(env, `payments?select=church_id&reference=eq.${ref}`);
  if (!p || !(await roleIn(env, p.church_id, user))) return json({ error: "not found" }, 404);
  try { return json(await settle(env, ref)); } catch (err) { return json({ error: err.message }, 502); }
}

async function webhook(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) return json({ error: "payments are not set up" }, 503);
  const raw = await request.text();
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.PAYSTACK_SECRET_KEY), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const got = request.headers.get("x-paystack-signature") || "";
  let diff = sig.length ^ got.length;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  if (diff) return json({ error: "bad signature" }, 401);
  const ev = JSON.parse(raw);
  if (ev.event === "charge.success" && ev.data?.reference?.startsWith("pn_")) await settle(env, ev.data.reference);
  return json({ ok: true });
}

async function setRenew(request, env, user) {
  const { church, on } = await request.json().catch(() => ({}));
  try { await rpc(env, user.token, "set_auto_renew", { c: church, p_on: !!on }); return json({ ok: true }); } catch (err) {
    return json({ error: err.message }, 400);
  }
}

/* ---------------- routes ---------------- */

// returns a Response for billing/listening routes, or null. `user` is the signed-in person (null for the webhook).
export async function billingRoute(request, env, url, user, ctx) {
  const p = url.pathname, m = request.method;
  if (p === "/api/paystack/webhook" && m === "POST") return webhook(request, env);
  if (!user) return null;
  if (p === "/api/listen/start" && m === "POST") return listenStart(request, env, user);
  if (p === "/api/listen/beat" && m === "POST") return listenBeat(request, env, user, ctx);
  if (p === "/api/billing/status" && m === "GET") return billingStatus(env, user, url);
  if (p === "/api/billing/checkout" && m === "POST") return checkout(request, env, user, url).catch((e) => json({ error: e.message }, 502));
  if (p === "/api/billing/verify" && m === "GET") return verifyReturn(env, user, url);
  if (p === "/api/billing/renew" && m === "POST") return setRenew(request, env, user);
  return null;
}

/* ---------------- daily: renewals and reminders (cron, 08:00 UTC = 08:00 in Accra) ---------------- */

export async function dailyBilling(env) {
  if (!env.SUPABASE_SECRET_KEY) return;
  const now = Date.now(), DAY = 86400e3;
  const from = new Date(now - (GRACE_DAYS + 2) * DAY).toISOString(), to = new Date(now + 3 * DAY).toISOString();
  const rows = await admin(env, `churches?select=id,name,plan,period_end,billing_cycle,pay_method,card_auth,card_label,auto_renew,billing_email&plan=in.(church,ministry)&period_end=gte.${from}&period_end=lte.${to}`);
  for (const ch of rows || []) {
    try { await remind(env, ch, now, DAY); } catch (err) { console.error("billing reminder", ch.id, err.message); }
  }
}

async function remind(env, ch, now, DAY) {
  const end = new Date(ch.period_end).getTime(), period = ch.period_end.slice(0, 10);
  const plan = PLANS[ch.plan], price = plan[ch.billing_cycle || "monthly"];
  const auto = ch.pay_method === "card" && ch.auto_renew && ch.card_auth && env.PAYSTACK_SECRET_KEY;
  const to = await contacts(env, ch.id);
  const lapse = end + GRACE_DAYS * DAY;
  if (end > now) {
    if (auto) {
      if (await firstTime(env, ch.id, "renew-soon", period)) {
        await email(env, to, `Pneuma renews on ${day(end)}`,
          [`Your ${plan.name} plan renews on ${day(end)}. We’ll charge ${cedis(price)} to ${ch.card_label}.`,
            "Nothing to do. To pay another way or stop renewing, open Account in the console."], ["Manage billing", BILLING_URL]);
      }
    } else if (await firstTime(env, ch.id, "renew-due", period)) {
      await email(env, to, `Pneuma: renew by ${day(end)}`,
        [`Your ${plan.name} plan ends on ${day(end)}. Renew for ${cedis(price)} by mobile money or card to keep your live hours.`,
          `If it isn’t renewed, Pneuma keeps working for ${GRACE_DAYS} more days, then moves to the free Chapel plan.`], ["Renew now", BILLING_URL]);
    }
    return;
  }
  if (auto) {
    // try the card once a day during the grace days
    const today = new Date(now).toISOString().slice(0, 10);
    if (now < lapse && await firstTime(env, ch.id, "charge", `${period}:${today}`)) {
      const reference = newRef();
      await admin(env, "payments", { method: "POST", body: JSON.stringify({ reference, church_id: ch.id, kind: "plan", plan: ch.plan, cycle: ch.billing_cycle || "monthly", amount: price * 100, method: "card" }) });
      const payer = ch.billing_email || to[0];
      const res = await chargeCard(env, ch, payer, price * 100, reference);
      if (!res.ok && await firstTime(env, ch.id, "charge-failed", period)) {
        await email(env, to, "Pneuma: we couldn’t charge your card",
          [`We tried to renew your ${plan.name} plan (${cedis(price)}) on ${ch.card_label}, but it didn’t go through${res.message ? ` (${res.message})` : ""}.`,
            `We’ll try again tomorrow. You can also pay now by mobile money or another card. Pneuma keeps working until ${day(lapse)}.`], ["Pay now", BILLING_URL]);
      }
      return;
    }
  } else if (now < lapse && await firstTime(env, ch.id, "ended", period)) {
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
