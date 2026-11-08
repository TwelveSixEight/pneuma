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
 *
 * Keys live in Worker secrets and never reach the browser. When the PNEUMA_PIN
 * secret is set, every route sits behind the same PIN/cookie gate as local
 * Wi-Fi mode, so a public hostname cannot spend your API credit.
 */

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

const PIN_PAGE = (msg = "", next = "/") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pneuma</title><style>body{font:18px system-ui;background:#0e1116;color:#e6e8eb;display:grid;place-items:center;height:100vh;margin:0}
form{display:grid;gap:12px;text-align:center}input{font-size:28px;padding:10px;width:8em;text-align:center;border-radius:10px;border:1px solid #333;background:#161b22;color:#fff}
button{font-size:20px;padding:10px;border-radius:10px;border:0;background:#e8c07a}p{color:#f88}</style></head>
<body><form method="post" action="/pin"><div>Pneuma</div><input name="pin" inputmode="numeric" autocomplete="one-time-code" placeholder="PIN" autofocus>
<input type="hidden" name="next" value="${escapeHtml(next)}"><button>Open</button><p>${escapeHtml(msg)}</p>
<small style="color:#888">Ask the person who set up Pneuma for the PIN.</small></form></body></html>`;

function safeNext(raw) {
  const s = String(raw || "/");
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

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
          "Set-Cookie": `pn_pin=${token}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`,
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const pin = (env.PNEUMA_PIN || "").trim();

    // Always HTTPS: the PIN cookie is Secure, so http:// would loop on the login page.
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      const httpsUrl = new URL(request.url);
      httpsUrl.protocol = "https:";
      return Response.redirect(httpsUrl.toString(), 308);
    }

    // PIN gate
    if (pin) {
      if (path === "/pin") return handlePin(request, env, url);
      if (!(await isAuthed(request, env))) {
        if (path.startsWith("/api/")) return json({ error: "Enter the PIN first (reload the page)." }, 401);
        return Response.redirect(`${url.origin}/pin?next=${encodeURIComponent(path + url.search)}`, 302);
      }
    } else if (path === "/pin") {
      return Response.redirect(`${url.origin}/`, 302);
    }

    // API
    if (path === "/api/status") {
      return json({
        hasKey: !!env.OPENROUTER_API_KEY,
        hasDeepgram: !!env.DEEPGRAM_API_KEY,
        hasAssembly: !!env.ASSEMBLYAI_API_KEY,
        hasYouVersion: !!env.YOUVERSION_API_KEY,
        projectorUrl: `${url.origin}/display.html`,
      });
    }
    if (path === "/api/deepgram-token" && request.method === "GET") return handleDeepgramToken(env);
    if (path === "/api/assembly-token" && request.method === "GET") return handleAssemblyToken(env);
    if (path.startsWith("/api/yv/") && request.method === "GET") return handleYouVersion(request, env, url);
    if (path === "/api/nlt/passage" && request.method === "GET") return handleNlt(request, env, url);
    if (path === "/api/display/stream" && request.method === "GET") return handleDisplayStream(request, env);

    if (path.startsWith("/api/")) {
      if (request.method !== "POST") return json({ error: "not found" }, 404);
      if (path === "/api/ai") return handleAI(request, env);
      if (path === "/api/jev") return handleJev(request, env);
      if (path === "/api/stt") return handleSTT(request, env);
      if (path === "/api/display") return handleDisplay(request, env);
      return json({ error: "not found" }, 404);
    }

    // static app (exact paths; "/" maps to index.html)
    const assetUrl = new URL(request.url);
    if (assetUrl.pathname === "/" || assetUrl.pathname.endsWith("/")) assetUrl.pathname += "index.html";
    return env.ASSETS.fetch(new Request(assetUrl, request));
  },
};

/* ---------------- projector relay (Durable Object) ---------------- */

function hub(env) {
  return env.DISPLAY.get(env.DISPLAY.idFromName("global"));
}

async function handleDisplay(request, env) {
  const body = await request.text();
  if (body.length > 200_000) return json({ error: "bad request" }, 400);
  try {
    JSON.parse(body);
  } catch {
    return json({ error: "bad request" }, 400);
  }
  return hub(env).fetch("https://display.internal/", { method: "POST", body });
}

async function handleDisplayStream(request, env) {
  return hub(env).fetch("https://display.internal/stream", {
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
        try {
          w.enqueue(line);
        } catch {
          this.clients.delete(w);
        }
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
          try {
            w.enqueue(ping);
          } catch {
            this.clients.delete(w);
          }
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
