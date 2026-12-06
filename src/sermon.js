/**
 * Sermon summaries and the congregation's sermon page.
 *
 *   POST /api/summary      the AI reads the transcript and writes a title, a short summary and the key points, each
 *                          with the Bible references behind it. It may only use references the console sends (verses
 *                          put on screen, or clearly named in the transcript); anything else is dropped here. Spends
 *                          AI credit, so it sits behind the same sign-in and live-lease rules as /api/ai.
 *   POST /api/sermon       publish (or update) the reviewed summary as a public page. Returns its id, the link and an
 *                          edit key; only that key can change the page later.
 *   GET  /s/<id>           the public page (what the QR code on the projector opens)
 *   GET  /s/<id>.pdf       the sermon as a PDF (summary, key points, scriptures, transcript if shared)
 *   GET  /s/<id>.txt       the same as plain text
 *
 * Pages live in a Durable Object (SermonStore), one per sermon.
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODELS = ["anthropic/claude-haiku-5.5", "google/gemini-3.5-flash-lite"];
const SITE_NAME = "Pneuma";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const clipKeepLines = (s, n) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);

/* ---------------- references ---------------- */
// "1 Corinthians 13:4–7" → { book: "1 corinthians", ch: 13, v1: 4, v2: 7 }; chapters alone ("Psalm 23") too
function parseRef(label) {
  const m = String(label || "").replace(/[–—]/g, "-").match(/^\s*((?:[1-3]\s*)?[A-Za-z][A-Za-z .]*?)\s+(\d{1,3})(?::(\d{1,3})(?:\s*-\s*(\d{1,3}))?)?\s*$/);
  if (!m) return null;
  let book = m[1].toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
  if (book === "psalm") book = "psalms";
  if (book === "song of songs") book = "song of solomon";
  const v1 = m[3] ? +m[3] : null;
  return { book, ch: +m[2], v1, v2: m[4] ? +m[4] : v1 };
}
// is `ref` inside one of the allowed references? (a verse within a range shown, or a verse of a chapter named)
function allowedLabel(label, allowed) {
  const r = parseRef(label);
  if (!r) return null;
  for (const a of allowed) {
    const x = parseRef(a);
    if (!x || x.book !== r.book || x.ch !== r.ch) continue;
    if (x.v1 == null) return clip(label, 40).replace(/-/g, "–"); // whole chapter allowed
    if (r.v1 == null) continue;
    if (r.v1 >= x.v1 && (r.v2 ?? r.v1) <= (x.v2 ?? x.v1)) return clip(label, 40).replace(/-/g, "–");
  }
  return null;
}

/* ---------------- POST /api/summary ---------------- */
export async function handleSummary(request, env) {
  const key = env.OPENROUTER_API_KEY;
  if (!key) return json({ error: "No OpenRouter key is configured." }, 400);
  const req = await request.json().catch(() => null);
  if (!req || typeof req.transcript !== "string") return json({ error: "bad request" }, 400);
  let transcript = req.transcript.replace(/\s+/g, " ").trim();
  if (transcript.split(" ").length < 40) return json({ error: "Not enough of the sermon was heard to summarise yet." }, 400);
  // a very long service: keep the start and the end (the main points and the close)
  if (transcript.length > 160_000) transcript = `${transcript.slice(0, 110_000)} … ${transcript.slice(-50_000)}`;
  const list = (a, n) => (Array.isArray(a) ? a : []).map((x) => clip(x, 60)).filter(Boolean).slice(0, n);
  const shown = list(req.shown, 60), cited = list(req.cited, 60), words = list(req.words, 20);
  const allowed = [...new Set([...shown, ...cited])];

  const system = `You summarise church sermons for the congregation to take home. You are given the live transcript (speech-to-text, so expect misheard words, no punctuation and some off-topic moments such as announcements or prayers) and the Bible references that were on screen or clearly named.
Write in plain, warm English, faithful to what the preacher actually said. Do not add teaching that is not in the sermon.
Return JSON only, in exactly this shape:
{"title": "a short sermon title (at most 8 words)", "summary": "2 or 3 sentences: the message of the sermon", "keynotes": [{"point": "one key point, at most 14 words", "detail": "1 or 2 sentences explaining it as the preacher did", "refs": ["Book C:V"]}]}
Give 3 to 5 keynotes, in the order they came in the sermon.
For refs use ONLY references from the ALLOWED list (you may narrow a range to the verse that fits). Use [] when no allowed reference supports the point. Never invent or guess a reference.`;
  const user = `ALLOWED references: ${allowed.length ? allowed.join("; ") : "(none)"}
${words.length ? `Hebrew/Greek word studies shown: ${words.join("; ")}\n` : ""}${req.church ? `Church: ${clip(req.church, 120)}\n` : ""}
TRANSCRIPT:
${transcript}`;

  let lastErr = "";
  for (const model of MODELS) {
    let res;
    try {
      res = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "HTTP-Referer": "https://pneuma.twelvesixeight.com", "X-Title": "Pneuma" },
        body: JSON.stringify({
          model,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          temperature: 0.2,
          max_tokens: 1600,
          response_format: { type: "json_object" },
        }),
      });
    } catch (e) {
      lastErr = `Could not reach OpenRouter: ${e.message}`;
      continue;
    }
    const text = await res.text();
    if (!res.ok) { lastErr = `OpenRouter ${res.status}: ${text.slice(0, 300)}`; continue; }
    let out;
    try {
      const content = (JSON.parse(text).choices || [{}])[0].message?.content || "";
      out = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1));
    } catch {
      lastErr = "The AI's answer couldn't be read.";
      continue;
    }
    const keynotes = (Array.isArray(out.keynotes) ? out.keynotes : []).slice(0, 6).map((k) => ({
      point: clip(k?.point, 200),
      detail: clip(k?.detail, 600),
      refs: [...new Set((Array.isArray(k?.refs) ? k.refs : []).map((r) => allowedLabel(r, allowed)).filter(Boolean))].slice(0, 4),
    })).filter((k) => k.point);
    if (!keynotes.length) { lastErr = "The AI found no key points."; continue; }
    return json({ title: clip(out.title, 120), summary: clip(out.summary, 900), keynotes, model });
  }
  return json({ error: lastErr || "The summary couldn't be written." }, 502);
}

/* ---------------- POST /api/sermon ---------------- */
const ID_RE = /^[a-z0-9]{10}$/;
const randomId = () => {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789", b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => abc[x % abc.length]).join("");
};
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const store = (env, id) => env.SERMONS.get(env.SERMONS.idFromName(`sermon:${id}`));

function cleanSermon(s) {
  const verses = (Array.isArray(s.verses) ? s.verses : []).slice(0, 40).map((v) => ({ ref: clip(v?.ref, 40), text: clip(v?.text, 2000), tr: clip(v?.tr || "KJV", 12) }))
    .filter((v) => v.ref);
  return {
    title: clip(s.title, 140) || "Sermon",
    summary: clipKeepLines(s.summary, 2000),
    keynotes: (Array.isArray(s.keynotes) ? s.keynotes : []).slice(0, 10).map((k) => ({
      point: clip(k?.point, 240), detail: clipKeepLines(k?.detail, 1200),
      refs: (Array.isArray(k?.refs) ? k.refs : []).map((r) => clip(r, 40)).filter(Boolean).slice(0, 8),
    })).filter((k) => k.point || k.detail),
    verses,
    church: clip(s.church, 120),
    preacher: clip(s.preacher, 120),
    date: /^\d{4}-\d{2}-\d{2}/.test(s.date || "") ? String(s.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
    accent: /^#[0-9a-f]{6}$/i.test(s.accent || "") ? s.accent : "",
    transcript: typeof s.transcript === "string" ? clipKeepLines(s.transcript, 400_000) : "",
  };
}

export async function handleSermonSave(request, env, url, user) {
  if (!env.SERMONS) return json({ error: "Sermon pages aren’t set up on this server." }, 501);
  const raw = await request.text();
  if (raw.length > 600_000) return json({ error: "That sermon is too big to publish." }, 413);
  let req;
  try { req = JSON.parse(raw); } catch { return json({ error: "bad request" }, 400); }
  if (!req?.sermon) return json({ error: "bad request" }, 400);
  const sermon = cleanSermon(req.sermon);
  let id = req.id, editKey = req.editKey;
  const isNew = !id;
  if (isNew) { id = randomId(); editKey = hex(crypto.getRandomValues(new Uint8Array(16))); }
  else if (!ID_RE.test(String(id)) || typeof editKey !== "string" || editKey.length < 16) return json({ error: "bad request" }, 400);
  const r = await store(env, id).fetch("https://sermon.internal/", {
    method: "PUT",
    body: JSON.stringify({ sermon: { ...sermon, id, by: user?.sub || "", churchId: clip(req.church, 64) }, editHash: await sha(editKey), isNew }),
  });
  if (r.status === 403) return json({ error: "This sermon page was published from another account, so it can’t be changed from here." }, 403);
  if (!r.ok) return json({ error: "Couldn’t save the sermon page." }, 500);
  return json({ id, editKey, url: `${url.origin}/s/${id}` });
}

/* ---------------- GET /s/<id>(.pdf|.txt) ---------------- */
export async function handleSermonPage(request, env, url) {
  const m = url.pathname.match(/^\/s\/([a-z0-9]{10})(\.pdf|\.txt)?\/?$/);
  if (!m || !env.SERMONS) return notFound();
  const r = await store(env, m[1]).fetch("https://sermon.internal/");
  if (!r.ok) return notFound();
  const s = await r.json();
  const link = `${url.origin}/s/${s.id}`;
  const fileName = `${(s.title || "Sermon").replace(/[^\w\s-]+/g, "").trim().slice(0, 60) || "Sermon"} ${s.date}`;
  if (m[2] === ".txt") {
    return new Response(sermonText(s, link), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}.txt"`, "Cache-Control": "no-cache" },
    });
  }
  if (m[2] === ".pdf") {
    return new Response(sermonPdf(s, link), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${fileName}.pdf"`, "Cache-Control": "no-cache" },
    });
  }
  return new Response(sermonHtml(s, link), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Robots-Tag": "noindex" },
  });
}

const notFound = () => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sermon not found</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.55 system-ui,sans-serif;background:#0f0f10;color:#f4f4f5;text-align:center;padding:24px">
<div style="border:1.5px solid #e8c07a;background:#18181a;padding:22px 24px;max-width:380px"><h1 style="font-size:20px;margin:0 0 6px">This sermon isn’t here</h1><p style="margin:0;color:#8f8f97">The link may be incomplete. Scan the QR code again, or ask the church for the link.</p></div></body>`,
  { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

const longDate = (d) => {
  try { return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); } catch { return d; }
};

function sermonText(s, link) {
  const out = [s.title, [s.church, s.preacher, longDate(s.date)].filter(Boolean).join(" · "), ""];
  if (s.summary) out.push(s.summary, "");
  if (s.keynotes.length) {
    out.push("KEY POINTS", "");
    s.keynotes.forEach((k, i) => {
      out.push(`${i + 1}. ${k.point}`);
      if (k.detail) out.push(`   ${k.detail}`);
      if (k.refs.length) out.push(`   ${k.refs.join("; ")}`);
      out.push("");
    });
  }
  if (s.verses.length) {
    out.push("SCRIPTURES", "");
    for (const v of s.verses) out.push(`${v.ref}${v.text ? ` (${v.tr})` : ""}`, ...(v.text ? [v.text] : []), "");
  }
  if (s.transcript) out.push("TRANSCRIPT (automatic, may contain mistakes)", "", s.transcript, "");
  out.push(link);
  return out.join("\n");
}

/* ---------------- the public page ---------------- */
function sermonHtml(s, link) {
  const accent = s.accent || "#e8c07a";
  const verseOf = new Map(s.verses.map((v) => [v.ref, v]));
  const refChip = (r) => {
    const v = verseOf.get(r);
    return v?.text ? `<details class="ref"><summary>${esc(r)}</summary><p>${esc(v.text)} <small>${esc(v.tr)}</small></p></details>` : `<span class="ref plain">${esc(r)}</span>`;
  };
  const meta = [s.church, s.preacher, longDate(s.date)].filter(Boolean).map(esc).join(" · ");
  const desc = clip(s.summary || s.keynotes.map((k) => k.point).join(" · "), 200);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(s.title)}${s.church ? ` · ${esc(s.church)}` : ""}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(s.title)}">
<meta property="og:description" content="${esc(desc)}">
<meta name="theme-color" content="#0f0f10">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap">
<style>
/* the console's look: dark panels, square corners, thin lines, one block of colour */
:root{color-scheme:dark;--bg:#0f0f10;--panel:#18181a;--raise:#202023;--line:#2c2c30;--line2:#3a3a40;--fg:#f4f4f5;--soft:#c8c8cd;--muted:#8f8f97;
--accent:${accent};--hi:color-mix(in srgb,var(--accent) 62%,#fff);--sans:Inter,system-ui,sans-serif;--mono:'JetBrains Mono',ui-monospace,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
main{max-width:680px;margin:0 auto;padding:calc(22px + env(safe-area-inset-top)) 18px calc(36px + env(safe-area-inset-bottom))}
.kicker{display:inline-block;margin:0;padding:7px 11px 6px;background:var(--hi);color:var(--bg);font:600 11px/1.2 var(--mono);letter-spacing:.14em;text-transform:uppercase}
.frame{position:relative;border:1.5px solid var(--hi);background:var(--panel);padding:18px 18px 16px;margin:0 0 24px}
.frame>i{position:absolute;width:9px;height:9px;background:#fff;border:1.5px solid var(--hi)}
.frame>i:nth-of-type(1){left:-5px;top:-5px}.frame>i:nth-of-type(2){right:-5px;top:-5px}.frame>i:nth-of-type(3){left:-5px;bottom:-5px}.frame>i:nth-of-type(4){right:-5px;bottom:-5px}
h1{font:600 clamp(28px,7.6vw,42px)/1.1 Newsreader,Georgia,serif;letter-spacing:-.015em;margin:0;text-wrap:balance}
.meta{font:500 11.5px/1.7 var(--mono);color:var(--muted);margin:12px 0 0;padding-top:11px;border-top:1px solid var(--line)}
.summary{font:400 19px/1.6 Newsreader,Georgia,serif;color:var(--soft);margin:0 0 22px;white-space:pre-line}
.dl{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 34px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:42px;padding:0 16px;border-radius:2px;font:600 13.5px/1 var(--sans);text-decoration:none;border:1px solid var(--line2);color:var(--fg);background:var(--raise);cursor:pointer}
.btn:hover{border-color:var(--hi)}
.btn.main{background:var(--hi);border-color:var(--hi);color:var(--bg);box-shadow:4px 4px 0 color-mix(in srgb,var(--accent) 40%,#000)}
.btn svg{width:16px;height:16px}
.btn[hidden]{display:none}
h2{display:flex;align-items:center;gap:10px;font:600 11.5px/1.3 var(--mono);letter-spacing:.14em;text-transform:uppercase;color:var(--soft);margin:0 0 12px;padding-bottom:10px;border-bottom:1px solid var(--line)}
h2::before{content:'';width:12px;height:12px;background:var(--c,var(--hi))}
ol.points{list-style:none;margin:0 0 34px;padding:0;display:grid;gap:10px;counter-reset:k}
ol.points li{counter-increment:k;display:grid;grid-template-columns:38px minmax(0,1fr);border:1px solid var(--line);background:var(--panel)}
ol.points li::before{content:counter(k);display:flex;justify-content:center;padding-top:15px;background:var(--hi);color:var(--bg);font:600 13px/1 var(--mono)}
ol.points li>div{padding:12px 14px 14px;min-width:0}
.point{font-weight:700;font-size:16.5px;line-height:1.35;letter-spacing:-.005em;margin:0}
.detail{font:400 17px/1.55 Newsreader,Georgia,serif;margin:6px 0 0;color:var(--soft);white-space:pre-line}
.refs{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}
.ref{font:600 12px/1.3 var(--mono)}
.ref summary,.ref.plain{display:inline-block;padding:6px 9px;border:1px solid color-mix(in srgb,var(--hi) 45%,transparent);background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--hi);cursor:pointer;list-style:none}
.ref.plain{cursor:default}
.ref summary::-webkit-details-marker{display:none}
.ref summary::after{content:' +'}
.ref[open] summary{background:var(--hi);border-color:var(--hi);color:var(--bg)}
.ref[open] summary::after{content:' −'}
.ref[open]{flex-basis:100%}
.ref p{font:400 17px/1.55 Newsreader,Georgia,serif;color:var(--fg);margin:8px 0 4px;padding:2px 0 2px 12px;border-left:3px solid var(--hi)}
.ref small,.verse small{font:600 10px/1 var(--mono);letter-spacing:.1em;color:var(--muted)}
.scriptures{--c:#0d99ff}
.verse{margin:0 0 10px;padding:12px 14px 13px;border:1px solid var(--line);border-left:3px solid #0d99ff;background:var(--panel)}
.verse:last-of-type{margin-bottom:34px}
.verse b{display:block;font:600 12.5px/1.3 var(--mono);color:#6cc4ff}
.verse p{font:400 17.5px/1.55 Newsreader,Georgia,serif;margin:6px 0 0;color:var(--soft)}
.transcript{--c:#9b6bff}
details.tr{border:1px solid var(--line);background:var(--panel)}
details.tr summary{cursor:pointer;font:600 13.5px/1.3 var(--sans);padding:13px 14px}
details.tr .tx{font:400 16.5px/1.6 Newsreader,Georgia,serif;color:var(--soft);white-space:pre-line;padding:12px 14px;border-top:1px solid var(--line)}
.note{font:500 11px/1.5 var(--mono);color:var(--muted);margin:0;padding:10px 14px 13px}
footer{margin-top:36px;padding-top:16px;border-top:1px solid var(--line);font:500 11px/1.6 var(--mono);color:var(--muted);display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
footer span{display:inline-flex;align-items:center;gap:5px}
footer i{width:9px;height:9px;background:#0d99ff}footer i+i{background:#9b6bff}footer i+i+i{background:#14ae5c;margin-right:4px}
footer a{color:inherit}
@media print{:root{color-scheme:light;--bg:#fff;--panel:#fff;--line:#ddd;--fg:#111;--soft:#333;--muted:#666;--hi:color-mix(in srgb,var(--accent) 55%,#000)}.dl,footer .share,details.tr,h2.transcript{display:none}.kicker,ol.points li::before{-webkit-print-color-adjust:exact;print-color-adjust:exact;color:#fff}}
</style>
</head>
<body>
<main>
  <p class="kicker">Sermon notes</p>
  <header class="frame"><h1>${esc(s.title)}</h1>
  ${meta ? `<p class="meta">${meta}</p>` : ""}<i></i><i></i><i></i><i></i></header>
  ${s.summary ? `<p class="summary">${esc(s.summary)}</p>` : ""}
  <div class="dl">
    <a class="btn main" href="${esc(link)}.pdf" download><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-5-5m5 5l5-5M4 21h16"/></svg>Download PDF</a>
    <a class="btn" href="${esc(link)}.txt" download>Text file</a>
    <button class="btn" type="button" id="share" hidden>Share</button>
  </div>
  ${s.keynotes.length ? `<h2>Key points</h2>
  <ol class="points">${s.keynotes.map((k) => `<li><div><p class="point">${esc(k.point)}</p>${k.detail ? `<p class="detail">${esc(k.detail)}</p>` : ""}${k.refs.length ? `<div class="refs">${k.refs.map(refChip).join("")}</div>` : ""}</div></li>`).join("")}</ol>` : ""}
  ${s.verses.length ? `<h2 class="scriptures">Scriptures</h2>${s.verses.map((v) => `<div class="verse"><b>${esc(v.ref)}</b>${v.text ? `<p>${esc(v.text)} <small>${esc(v.tr)}</small></p>` : ""}</div>`).join("")}` : ""}
  ${s.transcript ? `<h2 class="transcript">Transcript</h2><details class="tr"><summary>Read the full transcript</summary><div class="tx">${esc(s.transcript)}</div><p class="note">Written down automatically while the sermon was preached, so some words may be wrong.</p></details>` : ""}
  <footer><span><i></i><i></i><i></i>Shared with ${SITE_NAME}</span><a class="share" href="${esc(link)}">${esc(link.replace(/^https?:\/\//, ""))}</a></footer>
</main>
<script>
  const b = document.getElementById('share');
  if (navigator.share) { b.hidden = false; b.onclick = () => navigator.share({ title: document.title, url: location.href }).catch(() => {}); }
</script>
</body>
</html>`;
}

/* ---------------- PDF (A4, built-in Helvetica, no libraries) ---------------- */
// Helvetica widths (1/1000 em) for ASCII 32–126; everything else counts as 556
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
  333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// to WinAnsi (the built-in fonts' encoding): curly quotes, dashes and the ellipsis have their own codes
const WIN = { "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "…": 0x85, "•": 0x95, "€": 0x80 };
const toWin = (s) => [...String(s)].map((c) => {
  const code = c.codePointAt(0);
  if (WIN[c]) return String.fromCharCode(WIN[c]);
  if (code < 32) return " ";
  if (code < 256) return c;
  return "?";
}).join("");
const widthOf = (s, size, bold) => [...s].reduce((n, c) => n + (HW[c.charCodeAt(0) - 32] || 556), 0) * size / 1000 * (bold ? 1.08 : 1);
const pdfStr = (s) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[\x80-\xff]/g, (c) => `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`)})`;

function wrap(text, size, bold, maxW) {
  const lines = [];
  for (const para of toWin(text).split("\n")) {
    let line = "";
    for (const word of para.split(/ +/)) {
      const next = line ? `${line} ${word}` : word;
      if (widthOf(next, size, bold) <= maxW || !line) line = next;
      else { lines.push(line); line = word; }
      while (widthOf(line, size, bold) > maxW && line.length > 1) { // one very long word
        let cut = line.length - 1;
        while (cut > 1 && widthOf(line.slice(0, cut), size, bold) > maxW) cut--;
        lines.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}

function sermonPdf(s, link) {
  const W = 595, H = 842, ML = 60, MR = 60, MT = 64, MB = 70, maxW = W - ML - MR;
  const pages = [];
  let ops = [], y = H - MT;
  const newPage = () => { pages.push(ops); ops = []; y = H - MT; };
  const ensure = (h) => { if (y - h < MB) newPage(); };
  const gray = (g) => ops.push(`${g} g`);
  const text = (str, { size = 11, font = "F1", indent = 0, lead = 1.45, color = 0, after = 0 } = {}) => {
    const bold = font === "F2";
    for (const line of wrap(str, size, bold, maxW - indent)) {
      ensure(size * lead);
      y -= size * lead;
      gray(color);
      ops.push(`BT /${font} ${size} Tf ${ML + indent} ${y.toFixed(1)} Td ${pdfStr(line)} Tj ET`);
    }
    y -= after;
  };
  const rule = () => { ensure(20); y -= 10; ops.push(`0.85 G 0.6 w ${ML} ${y.toFixed(1)} m ${W - MR} ${y.toFixed(1)} l S`); y -= 8; };
  const heading = (t) => { rule(); text(t.toUpperCase(), { size: 9, font: "F2", color: 0.45, after: 4 }); };

  text("SERMON NOTES", { size: 9, font: "F2", color: 0.45, after: 6 });
  text(s.title, { size: 22, font: "F2", lead: 1.25, after: 4 });
  const meta = [s.church, s.preacher, longDate(s.date)].filter(Boolean).join("  ·  ");
  if (meta) text(meta, { size: 10, color: 0.4, after: 8 });
  if (s.summary) text(s.summary, { size: 12, lead: 1.5, color: 0.15, after: 6 });
  if (s.keynotes.length) {
    heading("Key points");
    s.keynotes.forEach((k, i) => {
      ensure(40);
      text(`${i + 1}.  ${k.point}`, { size: 12.5, font: "F2", lead: 1.4 });
      if (k.detail) text(k.detail, { size: 11, indent: 18, color: 0.2 });
      if (k.refs.length) text(k.refs.join("   ·   "), { size: 10, font: "F3", indent: 18, color: 0.35 });
      y -= 8;
    });
  }
  if (s.verses.length) {
    heading("Scriptures");
    for (const v of s.verses) {
      ensure(36);
      text(`${v.ref}${v.text ? `  (${v.tr})` : ""}`, { size: 11, font: "F2" });
      if (v.text) text(v.text, { size: 10.5, color: 0.2, after: 6 });
      else y -= 4;
    }
  }
  if (s.transcript) {
    heading("Transcript");
    text("Written down automatically while the sermon was preached, so some words may be wrong.", { size: 9, font: "F3", color: 0.45, after: 6 });
    text(s.transcript, { size: 9.5, lead: 1.45, color: 0.2 });
  }
  pages.push(ops);

  // assemble: catalog, page tree, 3 fonts, then a page + content stream per page
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(""), tree = add("");
  const fonts = ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique"].map((f) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  const kids = [];
  const foot = toWin(`${s.title}  ·  ${link.replace(/^https?:\/\//, "")}`);
  pages.forEach((p, i) => {
    const footer = [`0.55 g`, `BT /F1 8 Tf ${ML} 36 Td ${pdfStr(foot.length > 110 ? `${foot.slice(0, 108)}\x85` : foot)} Tj ET`,
      `BT /F1 8 Tf ${W - MR - 30} 36 Td ${pdfStr(`${i + 1} / ${pages.length}`)} Tj ET`];
    const stream = [...p, ...footer].join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >> >> /Contents ${content} 0 R >>`));
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info << /Title ${pdfStr(toWin(s.title))} /Producer (Pneuma) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 0xff);
}

/* ---------------- storage: one Durable Object per sermon page ---------------- */
// The page is kept in parts (transcripts can be long; one stored value has a size limit).
const PART = 100_000;
export class SermonStore {
  constructor(state) {
    this.storage = state.storage;
  }
  async fetch(request) {
    if (request.method === "PUT") {
      const { sermon, editHash, isNew } = await request.json();
      const old = await this.storage.get("meta");
      if (old && (isNew || old.editHash !== editHash)) return new Response("forbidden", { status: 403 });
      if (!old && !isNew) return new Response("not found", { status: 404 });
      const { transcript = "", ...meta } = sermon;
      const parts = [];
      for (let i = 0; i < transcript.length; i += PART) parts.push(transcript.slice(i, i + PART));
      const entries = { meta: { ...meta, editHash, parts: parts.length, createdAt: old?.createdAt || Date.now(), updatedAt: Date.now() } };
      parts.forEach((p, i) => { entries[`t${i}`] = p; });
      await this.storage.put(entries);
      for (let i = parts.length; i < (old?.parts || 0); i++) await this.storage.delete(`t${i}`);
      return Response.json({ ok: true });
    }
    const meta = await this.storage.get("meta");
    if (!meta) return new Response("not found", { status: 404 });
    let transcript = "";
    if (meta.parts) {
      const got = await this.storage.get(Array.from({ length: meta.parts }, (_, i) => `t${i}`));
      for (let i = 0; i < meta.parts; i++) transcript += got.get(`t${i}`) || "";
    }
    const { editHash, by, churchId, ...pub } = meta;
    return Response.json({ ...pub, transcript });
  }
}
