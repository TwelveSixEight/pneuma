/**
 * Pneuma — Cloudflare Worker.
 *
 * Serves the static app from ./public (via the ASSETS binding) and mirrors the
 * local server.py API:
 *   /api/status            which keys are configured + projector URL
 *   /api/ai                OpenRouter chat completions
 *   /api/jev               OpenRouter System One (Jev) decisions
 *   /api/stt               speech-to-text through OpenRouter
 *   /api/deepgram-token    short-lived Deepgram token
 *   /api/assembly-token    short-lived AssemblyAI token
 *   /api/yv/*              YouVersion Platform
 *   /api/nlt/passage       New Living Translation (Tyndale)
 *   /api/display           POST the current slide
 *   /api/display/stream    SSE stream of slides (Durable Object relay)
 *   /api/summary           AI sermon summary (title, key points, references)
 *   /api/name              a short AI name for a service in the Sessions list
 *   /api/sermon            publish the sermon page the QR code opens (/s/<id>, src/sermon.js)
 *   /api/media/*           upload a church's videos to R2 (start, put, part, finish, abort, delete)
 *   /api/stock/*           the online library: free videos and pictures (src/stock.js)
 *   /m/<church>/<file>     play them back (public, like the pictures in Supabase: TVs don't sign in)
 *
 * Keys live in Worker secrets and never reach the browser.
 *
 * Accounts (SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY set): churches sign in on
 * the console; every API call that spends credit must carry a valid Supabase
 * access token, and each church's slides go only to its own projector channel
 * (/api/display?ch=<its display key>). Without them, the older shared PNEUMA_PIN
 * gate protects everything and there is one shared projector channel.
 */

import * as Sentry from "@sentry/cloudflare";
import { billingRoute, requireLease, dailyBilling } from "./billing.js";
import { handleStock } from "./stock.js";
import { handleSummary, handleName, handleSermonSave, handleSermonPage, SermonStore } from "./sermon.js";

export { SermonStore };

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const SYSTEMONE_URL = "https://openrouter.ai/api/v1/systemone";
const STT_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
const YV_URL = "https://api.youversion.com/v1";
const NLT_URL = "https://api.nlt.to/api/passages";

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

const html = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------------- PIN gate (same idea as server.py --wifi) ---------------- */

// Pages anyone may open even behind the PIN: the landing page, the blog, link-preview images, and the files the
// landing's demo console loads (static pages only; nothing here can reach the API or a church's projector).
const PUBLIC_FILES = new Set(["/", "/robots.txt", "/sitemap.xml", "/app/demo.html", "/app/demo/sermon.json", "/app/demo/sermon.mp3", "/app/display.html", "/app/css/console.css", "/app/js/icons.js", "/app/js/wave.js", "/app/js/fonts.js"]);
const LEGAL = /^\/(privacy|terms|credits)\/?$/;  // privacy policy, terms of service, credits
const SERMON_PAGE = /^\/s\/[a-z0-9]{10}(\.pdf|\.txt)?\/?$/; // a sermon page the congregation opens from the QR code
// the loops (public/loops) are public: a TV's projector page plays them without anyone signed in on it
const isPublicPage = (path) => PUBLIC_FILES.has(path) || path.startsWith("/app/loops/") || SERMON_PAGE.test(path) || path === "/blog" || path.startsWith("/blog/") || path.startsWith("/og/") || path.startsWith("/shots/") || LEGAL.test(path);

async function pinToken(pin) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("pneuma"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieValue(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

async function isAuthed(request, env) {
  const pin = (env.PNEUMA_PIN || "").trim();
  if (!pin) return true; // no PIN configured (local dev): open
  const token = await pinToken(pin);
  const got = cookieValue(request, "pn_pin");
  if (got.length !== token.length) return false;
  // constant-time-ish compare
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

const PIN_PAGE = (msg = "", next = "/app") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Pneuma — Enter PIN</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500&display=swap">
<style>
:root{--bg:#0f0f10;--panel:#18181a;--raise:#202023;--hover:#26262a;--line:#2c2c30;--line-2:#3a3a40;--fg:#f4f4f5;--fg-2:#c8c8cd;--muted:#85858d;--blue:#0d99ff;--purple:#9b6bff;--green:#14ae5c;--red:#f24822;--r:2px;--mono:'JetBrains Mono',ui-monospace,monospace}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:grid;place-items:center;padding:40px 20px;background:var(--bg);color:var(--fg);font:13px/1.45 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased;background-image:linear-gradient(rgba(255,255,255,.03) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.03) 1px,transparent 1px);background-size:24px 24px}
.frame{position:relative;width:min(420px,100%);margin:12px;padding:9px;border:1px solid rgba(13,153,255,.55)}
.frame-label{position:absolute;left:8px;top:-22px;font:500 10px/1 var(--mono);letter-spacing:.08em;color:var(--blue);text-transform:lowercase;white-space:nowrap}
.h{position:absolute;width:8px;height:8px;background:#fff;border:1px solid var(--blue)}
.h.tl{left:-4px;top:-4px}.h.tr{right:-4px;top:-4px}.h.bl{left:-4px;bottom:-4px}.h.br{right:-4px;bottom:-4px}
.card{background:var(--panel);border:1px solid var(--line);box-shadow:6px 6px 0 rgba(0,0,0,.45);padding:26px 26px 20px}
.brand{display:flex;align-items:center;gap:9px;margin-bottom:24px}
.logo{display:grid;grid-template-columns:9px 9px;gap:2px;transition:transform .4s cubic-bezier(.5,1.8,.5,1)}
.brand:hover .logo{transform:rotate(90deg)}
.logo i{width:9px;height:9px;display:block}
.logo i:nth-child(1){background:var(--red)}
.logo i:nth-child(2){background:var(--purple);border-radius:0 9px 0 0}
.logo i:nth-child(3){background:var(--blue);border-radius:0 0 0 9px}
.logo i:nth-child(4){background:var(--green);border-radius:50%}
.brand b{font-weight:600;font-size:13px;letter-spacing:-.01em}
.tag{margin-left:auto;font:500 9px/1 var(--mono);letter-spacing:.16em;text-transform:uppercase;color:var(--muted);border:1px solid var(--line);padding:4px 6px}
h1{margin:0 0 7px;font-size:25px;line-height:1.15;font-weight:700;letter-spacing:-.025em}
.sub{margin:0 0 22px;max-width:33ch;color:var(--muted);font-size:12.5px;line-height:1.5}
.lbl{display:block;margin:0 0 7px;font:500 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--fg-2)}
.field{position:relative}
input{width:100%;padding:14px 46px 14px 16px;background:var(--raise);border:1px solid var(--line);border-radius:var(--r);color:var(--fg);font:500 24px/1 var(--mono);letter-spacing:.42em;caret-color:var(--blue);transition:border-color .12s,background .12s}
input::placeholder{color:#5c5c64}
input:hover{border-color:var(--line-2)}
input:focus{border-color:var(--line-2);background:#1c1c20}
.enter{position:absolute;right:12px;top:50%;transform:translateY(-50%);padding:3px 6px;border:1px solid var(--line-2);border-bottom-width:2px;border-radius:var(--r);background:var(--panel);color:var(--muted);font:500 11px/1 var(--mono)}
.err{min-height:16px;margin:8px 0 0;display:flex;align-items:center;gap:7px;font-size:12px;line-height:1.35;color:var(--red)}
.err:not(:empty)::before{content:'';width:6px;height:6px;flex:none;background:var(--red)}
.primary{margin-top:6px;width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:var(--blue);border:1px solid var(--blue);border-radius:var(--r);color:#fff;font:600 13px/1 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:2px 2px 0 #075a99;transition:background .12s,transform .08s,box-shadow .08s}
.primary:hover{background:#2aa6ff}
.primary:active{transform:translate(1px,1px);box-shadow:1px 1px 0 #075a99}
.primary .arw{font:500 15px/1 var(--mono)}
.foot{margin-top:18px;padding-top:13px;border-top:1px solid var(--line);display:flex;align-items:center;gap:7px;font:500 10px/1.4 var(--mono);letter-spacing:.02em;color:var(--muted)}
.foot .dot{width:6px;height:6px;flex:none;background:var(--green)}
.card.bad{animation:shake .32s ease-in-out}
@keyframes shake{20%,60%{transform:translateX(-3px)}40%,80%{transform:translateX(3px)}}
@media (max-width:420px){.frame{margin:6px}.card{padding:20px 18px 16px}h1{font-size:22px}.sub{margin-bottom:18px}input{font-size:21px;letter-spacing:.32em}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style>
</head>
<body>
<form class="frame" method="post" action="/pin" novalidate>
  <span class="frame-label">pneuma / sign in</span>
  <span class="h tl"></span><span class="h tr"></span><span class="h bl"></span><span class="h br"></span>
  <div class="card${msg ? " bad" : ""}">
    <div class="brand">
      <span class="logo" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <b>Pneuma</b>
      <span class="tag">PIN</span>
    </div>
    <h1>Enter the PIN</h1>
    <p class="sub">This device is opening the service console. Enter the PIN to continue.</p>
    <label class="lbl" for="pin">Access code</label>
    <div class="field">
      <input id="pin" name="pin" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" placeholder="••••••" autofocus autocapitalize="off" spellcheck="false" aria-describedby="err">
      <span class="enter" aria-hidden="true">↵</span>
    </div>
    <p id="err" class="err" role="alert">${escapeHtml(msg)}</p>
    <input type="hidden" name="next" value="${escapeHtml(next)}">
    <button class="primary" type="submit">Open console <span class="arw" aria-hidden="true">→</span></button>
    <div class="foot"><span class="dot"></span>Keys stay on the server · Pneuma</div>
  </div>
</form>
<script>
  const form = document.querySelector('form'), pin = document.getElementById('pin');
  pin.addEventListener('input', () => {
    const digits = pin.value.replace(/\\D/g, '');
    if (digits !== pin.value) pin.value = digits;
  });
  form.addEventListener('submit', (e) => { if (!pin.value) { e.preventDefault(); pin.focus(); } });
</script>
</body>
</html>`;

const safeNext = (raw) => {
  const s = String(raw || "/app");
  return s.startsWith("/") && !s.startsWith("//") ? s : "/app";
};

const redirect = (location, status = 302) =>
  new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store" } });

async function handlePin(request, env, url) {
  if (request.method === "POST") {
    const raw = await request.text();
    // accept both a normal form and JSON
    let pin = "";
    if (raw.trim().startsWith("{")) {
      try {
        pin = String(JSON.parse(raw).pin ?? "");
      } catch {}
    } else {
      pin = new URLSearchParams(raw).get("pin") || "";
    }
    pin = pin.replace(/\D/g, "");
    const next = safeNext(new URLSearchParams(raw).get("next") || url.searchParams.get("next"));
    if (pin && pin === (env.PNEUMA_PIN || "").trim()) {
      const token = await pinToken(pin);
      return new Response(null, {
        status: 303,
        headers: {
          Location: next,
          "Set-Cookie": `pn_pin=${token}; Path=/; Max-Age=2592000; HttpOnly;${env.ENVIRONMENT === "development" ? "" : " Secure"}; SameSite=Strict`,
          "Cache-Control": "no-store",
        },
      });
    }
    return html(PIN_PAGE("Wrong PIN.", next), 401);
  }
  const next = safeNext(url.searchParams.get("next"));
  return html(PIN_PAGE("", next));
}

/* ---------------- API ---------------- */

async function relay(env, url, payload, key, shape) {
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://pneuma.twelvesixeight.com",
        "X-Title": "Pneuma",
      },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return json({ error: `Could not reach OpenRouter: ${e.message}` }, 502);
  }
  const text = await res.text();
  if (!res.ok) return json({ error: `OpenRouter ${res.status}: ${text.slice(0, 500)}` }, 502);
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return json({ ...shape(data), ms: Date.now() - t0 });
}

async function handleAI(request, env) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) return json({ error: "No OpenRouter key is configured." }, 400);
  const req = await request.json().catch(() => null);
  if (!req) return json({ error: "bad request" }, 400);
  const payload = {
    model: req.model,
    messages: req.messages,
    temperature: 0,
    max_tokens: Math.min(Number(req.max_tokens || 300), 800),
  };
  if (req.response_format) payload.response_format = req.response_format;
  return relay(env, OPENROUTER_URL, payload, key, (data) => {
    const choice = (data.choices || [{}])[0];
    return { content: (choice.message || {}).content || "", model: data.model, usage: data.usage };
  });
}

async function handleJev(request, env) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) return json({ error: "No OpenRouter key is configured." }, 400);
  const req = await request.json().catch(() => null);
  if (!req) return json({ error: "bad request" }, 400);
  const payload = {
    model: req.model || "typesafe/jev-1.14",
    state: req.state,
    questions: req.questions,
  };
  return relay(env, SYSTEMONE_URL, payload, key, (data) => ({
    answers: data.answers,
    model: data.model,
    usage: data.usage,
  }));
}

async function handleSTT(request, env) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) return json({ error: "No OpenRouter key is configured." }, 400);
  const req = await request.json().catch(() => null);
  if (!req) return json({ error: "bad request" }, 400);
  const body = {
    model: req.model,
    input_audio: req.input_audio,
    language: req.language || "en",
  };
  if (req.provider) body.provider = req.provider;
  if (req.keyterms) body.keyterms = req.keyterms;
  if (req.prompt) body.prompt = String(req.prompt).slice(0, 600);
  return relay(env, STT_URL, body, key, (data) => ({ text: data.text || "", usage: data.usage }));
}

async function handleDeepgramToken(env) {
  const key = env.DEEPGRAM_API_KEY;
  if (!key) return json({ error: "No Deepgram key is configured." }, 400);
  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: "{}",
    });
    const text = await res.text();
    if (!res.ok) return json({ error: `Deepgram ${res.status}: ${text.slice(0, 300)}` }, 502);
    const data = JSON.parse(text);
    return json({ token: data.access_token, expires_in: data.expires_in });
  } catch (e) {
    return json({ error: `Could not reach Deepgram: ${e.message}` }, 502);
  }
}

async function handleAssemblyToken(env) {
  const key = env.ASSEMBLYAI_API_KEY;
  if (!key) return json({ error: "No AssemblyAI key is configured." }, 400);
  try {
    const res = await fetch("https://token.assemblyai.com/v1/token", {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({ product: "streaming", expires_in_seconds: 60 }),
    });
    const text = await res.text();
    if (!res.ok) return json({ error: `AssemblyAI ${res.status}: ${text.slice(0, 300)}` }, 502);
    const data = JSON.parse(text);
    return json({ token: data.token, expires_in_seconds: data.expires_in_seconds });
  } catch (e) {
    return json({ error: `Could not reach AssemblyAI: ${e.message}` }, 502);
  }
}

/* ---------------- cache helpers (per-colo Cache API, best effort) ---------------- */

async function cacheGet(key) {
  try {
    const hit = await caches.default.match(key);
    return hit ? await hit.text() : null;
  } catch {
    return null;
  }
}

async function cachePut(key, body, ttl) {
  try {
    await caches.default.put(
      key,
      new Response(body, {
        headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${ttl}` },
      })
    );
  } catch {}
}

/* ---------------- YouVersion ---------------- */

async function handleYouVersion(request, env, url) {
  const key = env.YOUVERSION_API_KEY;
  if (!key) return json({ error: "No YouVersion key is configured." }, 400);

  let upstream, ttl;
  if (url.pathname === "/api/yv/bibles") {
    const lang = url.searchParams.get("lang") || "eng";
    upstream = `${YV_URL}/bibles?language_ranges[]=${encodeURIComponent(lang)}&page_size=99`;
    ttl = 300; // licences accepted in the YouVersion dashboard show up within 5 minutes
  } else if (url.pathname === "/api/yv/passage") {
    const bible = url.searchParams.get("bible") || "";
    const ref = url.searchParams.get("ref") || "";
    if (!/^\d+$/.test(bible) || !/^[1-3A-Z]{3}\.\d{1,3}\.\d{1,3}(-\d{1,3})?$/.test(ref)) {
      return json({ error: "bad reference" }, 400);
    }
    upstream = `${YV_URL}/bibles/${bible}/passages/${ref}?format=text`;
    ttl = 6 * 3600;
  } else {
    return json({ error: "not found" }, 404);
  }

  const cached = await cacheGet(upstream);
  if (cached) return new Response(cached, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

  let res;
  try {
    res = await fetch(upstream, { headers: { "X-YVP-App-Key": key, Accept: "application/json" } });
  } catch (e) {
    return json({ error: `Could not reach YouVersion: ${e.message}` }, 502);
  }
  const text = await res.text();
  if (!res.ok) {
    const msg = res.status === 403 ? "this Bible isn't enabled for your YouVersion app key" : text.slice(0, 200);
    return json({ error: `YouVersion ${res.status}: ${msg}` }, 502);
  }
  await cachePut(upstream, text, ttl);
  return new Response(text, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

/* ---------------- NLT (Tyndale) ---------------- */

function decodeEntities(s) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m);
}

function parseNltVerses(page) {
  const verses = {};
  const re = /<verse_export[^>]*\bvn="(\d+)"[^>]*>([\s\S]*?)<\/verse_export>/g;
  let m;
  while ((m = re.exec(page))) {
    let body = m[2];
    body = body.replace(/<a class="a-tn">[\s\S]*?<\/a>/g, ""); // footnote marks
    body = body.replace(/<span class="tn">\s*<span class="tn-ref">[\s\S]*?<\/span>[\s\S]*?<\/span>/g, ""); // footnotes
    body = body.replace(/<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/g, " "); // headings
    body = body.replace(/<p class="psa-title">[\s\S]*?<\/p>/g, " "); // psalm titles
    body = body.replace(/<span class="vn">\d+<\/span>/g, "");
    body = body.replace(/<span class="sc">([\s\S]*?)<\/span>/g, (_, x) => x.toUpperCase()); // LORD
    body = body.replace(/<[^>]+>/g, " ");
    const text = decodeEntities(body).replace(/\s+/g, " ").replace(/\s+([,.;:!?’”])/g, "$1").trim();
    verses[m[1]] = text;
  }
  return verses;
}

async function handleNlt(request, env, url) {
  const ref = url.searchParams.get("ref") || "";
  const ver = url.searchParams.get("version") || "NLT";
  if (!/^[1-3]?[ A-Za-z]{2,20}\.\d{1,3}\.\d{1,3}(-\d{1,3})?$/.test(ref) || !["NLT", "NLTUK"].includes(ver)) {
    return json({ error: "bad reference" }, 400);
  }
  const [book, ch] = ref.split(".");
  const vs = ref.split(".").slice(2).join(".");
  const [a, b] = (vs.split("-").concat(vs).slice(0, 2));
  if (!a) return json({ error: "bad reference" }, 400);
  const want = [];
  for (let n = Number(a); n <= Number(b || a); n++) want.push(String(n));

  const chapterKey = `https://pneuma.internal/nlt/${encodeURIComponent(ver)}/${encodeURIComponent(book)}/${encodeURIComponent(ch)}`;
  let chapter = await cacheGet(chapterKey);
  if (!chapter) {
    const key = env.NLT_API_KEY || "TEST";
    const upstream = `${NLT_URL}?ref=${encodeURIComponent(`${book}.${ch}`)}&version=${ver}&key=${encodeURIComponent(key)}`;
    let res;
    try {
      res = await fetch(upstream, {
        headers: { Accept: "text/html", "User-Agent": "Pneuma/1.0 (church projection)" },
      });
    } catch (e) {
      return json({ error: `Could not reach the NLT API: ${e.message}` }, 502);
    }
    if (!res.ok) return json({ error: `NLT API ${res.status}` }, 502);
    chapter = JSON.stringify(parseNltVerses(await res.text()));
    await cachePut(chapterKey, chapter, 6 * 3600);
  }
  let verses = {};
  try {
    verses = JSON.parse(chapter);
  } catch {}
  return json({ verses: Object.fromEntries(want.map((w) => [w, verses[w] || ""])) });
}

/* ---------------- entry ---------------- */

// Errors and timings to Sentry (project "pneuma-worker"). The console sends a trace with each AI request
// (public/js/telemetry.js), so the worker's part (and its call to OpenRouter) shows inside the console's check.
// Only requests the console traced are kept, plus 1 in 5 of the other API calls; never the static files or the
// projector's hour-long streams.
const sentryOptions = (env) => ({
  dsn: env.SENTRY_DSN,
  environment: env.ENVIRONMENT || "production",
  release: env.RELEASE ? `pneuma@${env.RELEASE}` : undefined,
  sendDefaultPii: false,
  // request bodies hold what the pastor said (the AI requests): never sent
  dataCollection: { httpBodies: [], userInfo: false },
  debug: env.SENTRY_DEBUG === "1",
  tracesSampler: ({ attributes = {}, parentSampled }) => {
    if (parentSampled !== undefined) return parentSampled ? 1 : 0;
    const path = attributes["url.path"] || "", method = attributes["http.request.method"];
    return method === "POST" && /^\/api\/(ai|jev|stt|summary|sermon)\b/.test(path) ? 0.2 : 0;
  },
});

export default Sentry.withSentry(sentryOptions, {
  // daily at 08:00 UTC (wrangler.toml): plan renewals and reminder emails
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dailyBilling(env).catch((err) => console.error("daily billing", err.message)));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const pin = (env.PNEUMA_PIN || "").trim();
    const dev = env.ENVIRONMENT === "development";

    // Always HTTPS in production: the PIN cookie is Secure, so plain http would loop on the login page.
    if (!dev && url.protocol === "http:") {
      return redirect(`https://${url.host}${path}${url.search}`, 308);
    }

    // Accounts (Supabase): the app and projector pages are public (the console asks people to sign in); every API
    // call that spends money needs a signed-in person. Without SUPABASE_URL the old shared PIN protects everything.
    const accounts = !!(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY);
    let user = null;
    if (accounts) {
      if (path === "/pin") return redirect("/app", 302);
      const open = path === "/api/status" || path === "/api/display/stream" || path === "/api/polar/webhook";
      if (path.startsWith("/api/") && !open && !(user = await signedInUser(request, env))) {
        return json({ error: "Sign in again (your session ended)." }, 401);
      }
      // plans, live hours and payments
      if (path.startsWith("/api/listen/") || path.startsWith("/api/billing/") || path === "/api/polar/webhook") {
        return (await billingRoute(request, env, url, user, ctx)) || json({ error: "not found" }, 404);
      }
      // speech and AI cost money: only while listening live, within the church's hours
      if (/^\/api\/(deepgram-token|assembly-token|ai|jev|stt|summary)$/.test(path)) {
        const refused = await requireLease(request, env, user);
        if (refused) return refused;
      }
    } else if (pin) {
      if (path === "/pin") return handlePin(request, env, url);
      // the landing page, blog and the landing's demo stay public; the console (/app) and API stay behind the PIN
      if (!isPublicPage(path) && !(await isAuthed(request, env))) {
        if (path.startsWith("/api/")) return json({ error: "Enter the PIN first (reload the page)." }, 401);
        return redirect(`/pin?next=${encodeURIComponent(path + url.search)}`, 302);
      }
    } else if (path === "/pin") {
      return redirect("/app", 302);
    }

    // API
    if (path === "/api/status") {
      return json({
        hasKey: !!env.OPENROUTER_API_KEY,
        hasDeepgram: !!env.DEEPGRAM_API_KEY,
        hasAssembly: !!env.ASSEMBLYAI_API_KEY,
        hasYouVersion: !!env.YOUVERSION_API_KEY,
        projectorUrl: `${url.origin}/display.html`,
        supabase: accounts ? { url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY } : null,
        release: env.RELEASE || "", // which deploy (npm run deploy stamps it): tags the console's telemetry
      });
    }
    if (path === "/api/deepgram-token" && request.method === "GET") return handleDeepgramToken(env);
    if (path === "/api/assembly-token" && request.method === "GET") return handleAssemblyToken(env);
    if (path.startsWith("/api/yv/") && request.method === "GET") return handleYouVersion(request, env, url);
    if (path === "/api/nlt/passage" && request.method === "GET") return handleNlt(request, env, url);
    if (path === "/api/display/stream" && request.method === "GET") return handleDisplayStream(request, env, channelOf(url, accounts));

    if (path.startsWith("/api/media/")) return handleMedia(request, env, path.slice("/api/media/".length), url, user);
    if (path.startsWith("/api/stock/")) {
      return handleStock(request, env, url, { cache: { get: cacheGet, put: cachePut }, roomFor: (church, size) => noRoomFor(env, user, church, size) });
    }
    if (path.startsWith("/m/") && (request.method === "GET" || request.method === "HEAD")) return serveMedia(request, env, decodeURIComponent(path.slice(3)));

    if (path.startsWith("/api/")) {
      if (request.method !== "POST") return json({ error: "not found" }, 404);
      if (path === "/api/ai") return handleAI(request, env);
      if (path === "/api/jev") return handleJev(request, env);
      if (path === "/api/stt") return handleSTT(request, env);
      if (path === "/api/display") return handleDisplay(request, env, channelOf(url, accounts));
      if (path === "/api/summary") return handleSummary(request, env);
      if (path === "/api/name") return handleName(request, env);
      if (path === "/api/sermon") return handleSermonSave(request, env, url, user);
      return json({ error: "not found" }, 404);
    }

    // the sermon page the congregation opens from the QR code (and its PDF / text downloads)
    if (path.startsWith("/s/")) return handleSermonPage(request, env, url);

    // landing page at the root, console under /app (same as server.py)
    if (path === "/") {
      const landing = new URL(request.url);
      landing.pathname = "/landing.html";
      return env.ASSETS.fetch(new Request(landing, request));
    }
    if (path === "/app") return redirect(`/app/${url.search}`, 302);
    if (path.startsWith("/app/")) {
      const app = new URL(request.url);
      app.pathname = path === "/app/" ? "/index.html" : `/${path.slice("/app/".length)}`;
      const res = await env.ASSETS.fetch(new Request(app, request));
      return path.startsWith("/app/loops/") ? inRange(request, res) : res;
    }
    // blog posts live at /blog/<slug>/ and legal pages at /privacy/ etc. (an index.html each): add the slash the link left off
    if (path === "/blog" || /^\/blog\/[a-z0-9-]+$/.test(path) || /^\/(privacy|terms|credits)$/.test(path)) return redirect(`${path}/${url.search}`, 301);
    // static app (exact paths)
    const assetUrl = new URL(request.url);
    if (assetUrl.pathname.endsWith("/")) assetUrl.pathname += "index.html";
    return env.ASSETS.fetch(new Request(assetUrl, request));
  },
});

// Pneuma's own moving backgrounds are static files, and Safari only plays a video from a server that sends the byte
// range it asks for. They're a few MB each, so the piece is cut out here.
async function inRange(request, res) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") || "");
  if (!m || res.status !== 200 || !(m[1] || m[2])) return res;
  const all = await res.arrayBuffer(), total = all.byteLength;
  const start = m[1] ? +m[1] : Math.max(0, total - +m[2]);
  const end = m[1] && m[2] ? Math.min(+m[2], total - 1) : total - 1;
  const h = new Headers(res.headers);
  h.set("Accept-Ranges", "bytes");
  if (start > end) { h.set("Content-Range", `bytes */${total}`); h.delete("Content-Length"); return new Response(null, { status: 416, headers: h }); }
  h.set("Content-Range", `bytes ${start}-${end}/${total}`);
  h.set("Content-Length", String(end - start + 1));
  return new Response(all.slice(start, end + 1), { status: 206, headers: h });
}

/* ---------------- signed-in people (Supabase access tokens) ---------------- */
// The console sends "Authorization: Bearer <access token>". It's checked here, without calling Supabase each time:
// signed with the project's published keys (JWKS: ES256/RS256), not expired, for this project, a signed-in user.
let jwksCache = { at: 0, keys: [] };
const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJSON = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function projectKeys(env, force = false) {
  if (!force && Date.now() - jwksCache.at < 10 * 60_000 && jwksCache.keys.length) return jwksCache.keys;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
  if (!res.ok) return jwksCache.keys;
  jwksCache = { at: Date.now(), keys: (await res.json()).keys || [] };
  return jwksCache.keys;
}

// who is calling: their id, email, and the token itself (passed on to Supabase so their own permissions apply)
const person = (claims, token) => ({ sub: claims.sub, email: claims.email || "", token });

async function signedInUser(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = b64urlJSON(parts[0]);
    claims = b64urlJSON(parts[1]);
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!claims.sub || claims.aud !== "authenticated" || !(claims.exp > now)) return null;
  if (claims.iss && claims.iss !== `${env.SUPABASE_URL}/auth/v1`) return null;
  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sig = b64urlBytes(parts[2]);
  try {
    if (header.alg === "HS256") {
      // older projects sign with a shared secret: set SUPABASE_JWT_SECRET to allow those tokens
      if (!env.SUPABASE_JWT_SECRET) return null;
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SUPABASE_JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
      return (await crypto.subtle.verify("HMAC", key, sig, data)) ? person(claims, token) : null;
    }
    let jwk = (await projectKeys(env)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await projectKeys(env, true)).find((k) => k.kid === header.kid); // keys were rotated
    if (!jwk) return null;
    const algo = header.alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : header.alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } : null;
    if (!algo) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, algo, false, ["verify"]);
    const ok = await crypto.subtle.verify(header.alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : algo, key, sig, data);
    return ok ? person(claims, token) : null;
  } catch {
    return null;
  }
}

/* ---------------- videos (R2) ---------------- */
// Pictures go straight from the console to Supabase storage. Videos are too big for that, so they go to R2 through
// here: in one request up to 20 MB, else as a multipart upload in 20 MB pieces. Each church has its own folder
// (<church id>/…) that only its members can write to, and up to MEDIA_QUOTA bytes in it.
const MEDIA_QUOTA = 20 * 1024 ** 3;
const MEDIA_MAX = 4 * 1024 ** 3;
const VIDEO_EXT = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const MEDIA_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[a-z0-9]{8,40}\.(mp4|webm|mov)$/;
const members = new Map(); // "<user>:<church>" → until when we trust it (Supabase answers with the person's own rights)

async function isMemberOf(env, user, church) {
  if (!user || !/^[0-9a-f-]{36}$/.test(church || "")) return false;
  const k = `${user.sub}:${church}`;
  if ((members.get(k) || 0) > Date.now()) return true;
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/churches?id=eq.${church}&select=id`, {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}` },
  });
  const ok = r.ok && (await r.json()).length > 0;
  if (ok) members.set(k, Date.now() + 5 * 60_000);
  return ok;
}

async function churchBytes(env, church) {
  let total = 0, cursor;
  do {
    const page = await env.MEDIA.list({ prefix: `${church}/`, cursor, limit: 1000 });
    for (const o of page.objects) total += o.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return total;
}

// may this person add a video of this size to this church? null when they may, else the refusal to send back
async function noRoomFor(env, user, church, size) {
  if (!(await isMemberOf(env, user, church))) return json({ error: "You’re not a member of that church." }, 403);
  const used = await churchBytes(env, church);
  if (used + size <= MEDIA_QUOTA) return null;
  return json({ error: `Your church’s videos would pass ${MEDIA_QUOTA / 1024 ** 3} GB (${(used / 1024 ** 3).toFixed(1)} GB used). Delete some you no longer play first.` }, 413);
}

async function handleMedia(request, env, op, url, user) {
  if (!env.MEDIA || !user) return json({ error: "Videos need a Pneuma account on this site." }, 400);
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  const key = String(body.key || url.searchParams.get("key") || "");
  if (op === "start" && request.method === "POST") {
    const type = String(body.type || ""), size = +body.size || 0;
    if (!VIDEO_EXT[type]) return json({ error: "Use an MP4, WebM or MOV video." }, 400);
    if (size <= 0 || size > MEDIA_MAX) return json({ error: "Videos can be up to 4 GB." }, 400);
    const refused = await noRoomFor(env, user, body.church, size);
    if (refused) return refused;
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const k = `${body.church}/${id}.${VIDEO_EXT[type]}`;
    const out = { key: k, url: `/m/${k}` };
    if (size > 20 * 1024 * 1024) out.uploadId = (await env.MEDIA.createMultipartUpload(k, { httpMetadata: { contentType: type } })).uploadId;
    return json(out);
  }
  const m = MEDIA_KEY.exec(key);
  if (!m) return json({ error: "bad media address" }, 400);
  if (!(await isMemberOf(env, user, m[1]))) return json({ error: "You’re not a member of that church." }, 403);
  const type = Object.keys(VIDEO_EXT).find((t) => VIDEO_EXT[t] === m[2]);
  if (op === "put" && request.method === "PUT") {
    const len = +request.headers.get("Content-Length") || 0;
    if (len <= 0 || len > 21 * 1024 * 1024) return json({ error: "send larger videos in pieces" }, 400);
    await env.MEDIA.put(key, await request.arrayBuffer(), { httpMetadata: { contentType: type } }); // ≤ 21 MB: R2 needs its length up front
    return json({ ok: true });
  }
  if (op === "part" && request.method === "PUT") {
    const n = +url.searchParams.get("n");
    if (!(n >= 1 && n <= 10000)) return json({ error: "bad piece number" }, 400);
    if ((+request.headers.get("Content-Length") || 0) > 21 * 1024 * 1024) return json({ error: "pieces are 20 MB at most" }, 400);
    const part = await env.MEDIA.resumeMultipartUpload(key, url.searchParams.get("upload") || "").uploadPart(n, await request.arrayBuffer());
    return json({ partNumber: part.partNumber, etag: part.etag });
  }
  if (op === "finish" && request.method === "POST") {
    const parts = (body.parts || []).map((p) => ({ partNumber: +p.partNumber, etag: String(p.etag) }));
    await env.MEDIA.resumeMultipartUpload(key, String(body.upload || "")).complete(parts);
    return json({ ok: true });
  }
  if (op === "abort" && request.method === "POST") {
    await env.MEDIA.resumeMultipartUpload(key, String(body.upload || "")).abort().catch(() => {});
    return json({ ok: true });
  }
  if (op === "delete" && request.method === "POST") {
    await env.MEDIA.delete(key);
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}

// a video, in whatever byte range the player asks for (it seeks by asking for a later range)
async function serveMedia(request, env, key) {
  if (!env.MEDIA || !MEDIA_KEY.test(key)) return new Response("not found", { status: 404 });
  const obj = await env.MEDIA.get(key, { range: request.headers, onlyIf: request.headers });
  if (!obj) return new Response("not found", { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("etag", obj.httpEtag);
  h.set("Accept-Ranges", "bytes");
  h.set("Cache-Control", "public, max-age=31536000, immutable");
  if (!("body" in obj)) return new Response(null, { status: 304, headers: h });
  const body = request.method === "HEAD" ? null : obj.body;
  if (request.headers.has("Range") && obj.range) {
    const r = obj.range;
    const offset = "suffix" in r ? obj.size - r.suffix : r.offset || 0;
    const length = "suffix" in r ? r.suffix : r.length ?? obj.size - offset;
    h.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    h.set("Content-Length", String(length));
    return new Response(body, { status: 206, headers: h });
  }
  h.set("Content-Length", String(obj.size));
  return new Response(body, { headers: h });
}

/* ---------------- projector relay (Durable Object) ---------------- */

// One relay per church: its channel is the secret key in its projector link (churches.display_key). Without
// accounts there's a single shared channel, as before.
function channelOf(url, accounts) {
  const ch = url.searchParams.get("ch") || "";
  if (!accounts) return "global";
  return /^[a-f0-9]{32}$/.test(ch) ? `ch:${ch}` : null;
}
function hub(env, channel) {
  return env.DISPLAY.get(env.DISPLAY.idFromName(channel));
}

async function handleDisplay(request, env, channel) {
  if (!channel) return json({ error: "missing or bad projector channel" }, 400);
  const body = await request.text();
  if (body.length > 1_000_000) return json({ error: "bad request" }, 400);
  try {
    JSON.parse(body);
  } catch {
    return json({ error: "bad request" }, 400);
  }
  return hub(env, channel).fetch("https://display.internal/", { method: "POST", body });
}

async function handleDisplayStream(request, env, channel) {
  if (!channel) return json({ error: "This projector link is incomplete. Copy it again from Settings in the console." }, 400);
  return hub(env, channel).fetch("https://display.internal/stream", {
    method: "GET",
    headers: { Accept: "text/event-stream" },
  });
}

export class DisplayHub {
  constructor(state) {
    this.state = state;
    this.clients = new Set();
    this.version = 0;
    this.payload = null;
    this.keepAlive = null;
    this.enc = new TextEncoder();
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "POST") {
      let data = {};
      try {
        data = await request.json();
      } catch {}
      this.payload = data.payload ?? null;
      this.version++;
      const line = this.enc.encode(`data: ${JSON.stringify(this.payload)}\n\n`);
      for (const w of this.clients) {
        // writers have write(), not enqueue(): the old call threw and dropped every projector on the first slide
        w.write(line).catch(() => this.clients.delete(w));
      }
      return Response.json({ ok: true });
    }

    // SSE subscriber
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    try {
      writer.write(this.enc.encode(`data: ${JSON.stringify(this.payload)}\n\n`));
    } catch {}
    this.clients.add(writer);
    writer.closed.catch(() => {}).finally(() => this.clients.delete(writer));

    if (!this.keepAlive) {
      this.keepAlive = setInterval(() => {
        const ping = this.enc.encode(": keep-alive\n\n");
        for (const w of this.clients) {
          w.write(ping).catch(() => this.clients.delete(w));
        }
        if (!this.clients.size) {
          clearInterval(this.keepAlive);
          this.keepAlive = null;
        }
      }, 15000);
    }

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }
}
