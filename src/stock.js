/**
 * The online library in the Media tab: free videos and pictures from the internet.
 *   GET  /api/stock/search?kind=video|image&q=…&page=1   → { items, more, source }, or { free: true } with no Pexels key
 *   POST /api/stock/save { church, url }                 → copies a video straight into the church's own storage (R2)
 *
 * With PEXELS_API_KEY set, searches go to Pexels through here. Without it each console asks Wikimedia Commons itself
 * (public/js/stock.js): Commons limits searches by address, and from here every church would share one.
 * server.py does the same for the laptop (stock_search there); keep the two alike.
 */
const UA = "church-projection/1.0";
// the only places a file is ever fetched from
const HOSTS = new Set(["upload.wikimedia.org", "videos.pexels.com", "images.pexels.com"]);
const VIDEO_EXT = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
const MAX_VIDEO = 400 * 1024 * 1024;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
export function allowed(u) {
  try { const x = new URL(u); return x.protocol === "https:" && !x.port && !x.username && HOSTS.has(x.hostname); } catch { return false; }
}
const plain = (s) => String(s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const nice = (s) => plain(s).replace(/^File:/, "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_/g, " ").slice(0, 90);

export function fromPexels(d, kind) {
  if (kind === "image") {
    return (d.photos || []).map((p) => ({ id: `pexels-${p.id}`, kind, name: nice(p.alt) || "Photo", url: p.src.large2x, thumb: p.src.medium, w: p.width, h: p.height, credit: p.photographer, license: "Pexels", page: p.url }));
  }
  return (d.videos || []).map((v) => {
    const files = (v.video_files || []).filter((f) => f.file_type === "video/mp4" && f.width && allowed(f.link)).sort((a, b) => a.width - b.width);
    const best = files.filter((f) => f.width <= 1920).pop();
    if (!best) return null;
    const name = nice(decodeURIComponent((v.url || "").split("/").filter(Boolean).pop() || "").replace(/-?\d+$/, "").replace(/-/g, " "));
    return { id: `pexels-v${v.id}`, kind, name: name ? name[0].toUpperCase() + name.slice(1) : "Video", url: best.link, preview: files[0].link, thumb: v.image, w: best.width, h: best.height, dur: v.duration, credit: v.user?.name || "", license: "Pexels", page: v.url };
  }).filter(Boolean);
}

async function search(env, url, cache) {
  const key = (env.PEXELS_API_KEY || "").trim();
  if (!key) return json({ free: true });
  const kind = url.searchParams.get("kind") === "image" ? "image" : "video";
  const q = (url.searchParams.get("q") || "").replace(/[^\p{L}\p{N} '-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const page = Math.max(1, Math.min(20, +url.searchParams.get("page") || 1));
  if (!q) return json({ error: "Type what you’re looking for." }, 400);
  const ask = `https://api.pexels.com/${kind === "video" ? "videos" : "v1"}/search?${new URLSearchParams({ query: q, orientation: "landscape", per_page: 24, page })}`;
  const hit = await cache.get(ask);
  if (hit) return new Response(hit, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    const res = await fetch(ask, { headers: { "User-Agent": UA, Authorization: key }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return json({ error: `Pexels didn’t answer (${res.status}). Try again in a moment.` }, 502);
    const d = await res.json();
    const body = JSON.stringify({ items: fromPexels(d, kind), more: !!d.next_page, source: { name: "Pexels", url: "https://www.pexels.com" } });
    await cache.put(ask, body, 24 * 3600);
    return new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch {
    return json({ error: "Pexels is busy right now. Try again in a moment." }, 502);
  }
}

/** tools: { cache: { get, put }, roomFor(church, size) → null or a refusal Response } */
export async function handleStock(request, env, url, tools) {
  const op = url.pathname.slice("/api/stock/".length);
  if (op === "search" && request.method === "GET") return search(env, url, tools.cache);
  if (op === "save" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const u = String(body.url || ""), ext = /\.(mp4|webm|mov)$/i.exec(u.split("?")[0])?.[1].toLowerCase();
    if (!env.MEDIA || !allowed(u) || !ext) return json({ error: "bad video address" }, 400);
    const res = await fetch(u, { headers: { "User-Agent": UA }, redirect: "manual" });
    const size = +res.headers.get("Content-Length") || 0;
    if (!res.ok || !res.body || !size) return json({ error: "That video couldn’t be fetched." }, 502);
    const refused = size > MAX_VIDEO ? json({ error: "That video is over 400 MB." }, 413) : await tools.roomFor(body.church, size);
    if (refused) { await res.body.cancel(); return refused; }
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const key = `${body.church}/${id}.${ext}`;
    await env.MEDIA.put(key, res.body, { httpMetadata: { contentType: VIDEO_EXT[ext] } });
    return json({ url: `/m/${key}`, size });
  }
  return json({ error: "not found" }, 404);
}
