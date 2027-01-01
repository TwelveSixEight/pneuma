#!/usr/bin/env python3
"""Pneuma local server.

  python3 server.py          this computer only: http://localhost:8765
  python3 server.py --wifi   also other devices on the same Wi-Fi (iPad): https://<this computer's IP>:8765
                             with a PIN, and a certificate the iPad installs once (see http://<IP>:8766)

Serves the app and relays AI requests to OpenRouter so the API key stays on this
computer (read from .env) and never appears in the web page.
Only listens on 127.0.0.1, so nobody else on the church Wi-Fi can use your key.
No packages to install: Python 3 standard library only.
"""
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")  # the web app itself (also what Cloudflare serves)
SITE = os.path.join(PUBLIC, "landing.html")  # the landing page, served at / (the same file the Worker serves)
# The church's own things: setup (name, logo, colours, giving), slides, songs and uploaded images. Outside public/, so
# they are never deployed or put in the open-source code. One file each, so a database can replace them later.
LIBRARY = os.path.join(ROOT, "library")
LIBRARY_MEDIA = os.path.join(LIBRARY, "media")
LIBRARY_SESSIONS = os.path.join(LIBRARY, "sessions")
SESSION_ID = re.compile(r"^[a-z0-9-]{8,40}$")
LIBRARY_FILES = {"profile": ("profile.json", dict), "slides": ("slides.json", list), "songs": ("songs.json", list), "media": ("media.json", list)}
IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/svg+xml": ".svg", "image/gif": ".gif"}
VIDEO_TYPES = {"video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov"}
MEDIA_TYPES = {**IMAGE_TYPES, **VIDEO_TYPES}
MEDIA_NAME = re.compile(r"^[A-Za-z0-9_-]+\.[a-z0-9]{2,4}$")
PORT = int(os.environ.get("PORT", "8765"))
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
SYSTEMONE_URL = "https://openrouter.ai/api/v1/systemone"
STT_URL = "https://openrouter.ai/api/v1/audio/transcriptions"
YV_URL = "https://api.youversion.com/v1"
NLT_URL = "https://api.nlt.to/api/passages"
YV_CACHE = {}
NLT_VERSES = {}
WIFI = "--wifi" in sys.argv
CERTS = os.path.join(ROOT, ".certs")  # dot folder: never served
DISPLAY = {"payload": None, "version": 0}
DISPLAY_CHANGED = threading.Condition()
FAILED_PINS = {"count": 0, "until": 0}  # (version, "John", 3) → {"16": text, ...}: whole chapters, so the next verses are instant  # in memory only (never written to disk): publishers limit how Bible text may be stored


def read_env(name):
    """Re-read .env on every request so you can paste a new key without restarting."""
    val = os.environ.get(name, "")
    try:
        with open(os.path.join(ROOT, ".env"), encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith(name + "="):
                    val = line.split("=", 1)[1].strip().strip('"').strip("'")
    except FileNotFoundError:
        pass
    return val


def read_key():
    return read_env("OPENROUTER_API_KEY")


def make_tls_context():
    """A CA store for outbound HTTPS.

    Python.org builds on macOS often ship without CA roots, which makes the speech
    service token requests fail with CERTIFICATE_VERIFY_FAILED. Use certifi when it
    is installed, otherwise the system bundle macOS and most Linux distros provide.
    """
    candidates = []
    try:
        import certifi  # optional: only used when someone installed it
        candidates.append(certifi.where())
    except Exception:
        pass
    candidates += [
        os.environ.get("SSL_CERT_FILE"),
        "/etc/ssl/cert.pem",
        "/private/etc/ssl/cert.pem",
        "/etc/ssl/certs/ca-certificates.crt",
        "/usr/local/etc/openssl/cert.pem",
        "/opt/homebrew/etc/openssl@3/cert.pem",
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            try:
                return ssl.create_default_context(cafile=path)
            except Exception:
                pass
    return ssl.create_default_context()


TLS_CONTEXT = make_tls_context()


# ---- the online library (Media tab): free videos and pictures. src/stock.js does the same for the hosted site and
# explains the sources; keep the two alike.
STOCK_UA = "church-projection/1.0"
STOCK_HOSTS = {"upload.wikimedia.org", "videos.pexels.com", "images.pexels.com"}
STOCK_CACHE = {}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None  # a file is only ever fetched from the hosts above, never from where they point


STOCK_OPEN = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=TLS_CONTEXT))


def stock_allowed(u):
    try:
        x = urlparse(u)
        return x.scheme == "https" and x.netloc in STOCK_HOSTS  # netloc: no port, no user name
    except ValueError:
        return False


def stock_plain(s):
    return " ".join(re.sub(r"<[^>]*>", "", str(s or "")).split())


def stock_name(s):
    return re.sub(r"\.[a-z0-9]{2,4}$", "", re.sub(r"^File:", "", stock_plain(s)), flags=re.I).replace("_", " ")[:90]


def stock_pexels(d, kind):
    if kind == "image":
        return [{"id": f"pexels-{p['id']}", "kind": kind, "name": stock_name(p.get("alt")) or "Photo", "url": p["src"]["large2x"], "thumb": p["src"]["medium"],
                 "w": p["width"], "h": p["height"], "credit": p.get("photographer", ""), "license": "Pexels", "page": p["url"]} for p in d.get("photos", [])]
    out = []
    for v in d.get("videos", []):
        files = sorted((f for f in v.get("video_files", []) if f.get("file_type") == "video/mp4" and f.get("width") and stock_allowed(f["link"])), key=lambda f: f["width"])
        best = [f for f in files if f["width"] <= 1920][-1:]
        if not best:
            continue
        slug = unquote(([x for x in v.get("url", "").split("/") if x] or [""])[-1])
        name = stock_name(re.sub(r"-?\d+$", "", slug).replace("-", " "))
        out.append({"id": f"pexels-v{v['id']}", "kind": kind, "name": name[:1].upper() + name[1:] or "Video", "url": best[0]["link"], "preview": files[0]["link"], "thumb": v.get("image", ""),
                    "w": best[0]["width"], "h": best[0]["height"], "dur": v.get("duration"), "credit": (v.get("user") or {}).get("name", ""), "license": "Pexels", "page": v["url"]})
    return out


def stock_search(kind, q, page, key):
    """Pexels → { items, more, source }; raises when it doesn't answer. Without a key the console asks Wikimedia Commons itself."""
    url = f"https://api.pexels.com/{'videos' if kind == 'video' else 'v1'}/search?" + urlencode({"query": q, "orientation": "landscape", "per_page": 24, "page": page})
    hit = STOCK_CACHE.get(url)
    if hit and time.time() - hit[0] < 24 * 3600:
        return hit[1]
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": STOCK_UA, "Authorization": key}), timeout=20, context=TLS_CONTEXT) as r:
            d = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Pexels didn’t answer ({e.code}). Try again in a moment.")
    except Exception:
        raise RuntimeError("Pexels is busy right now. Try again in a moment.")
    out = {"items": stock_pexels(d, kind), "more": bool(d.get("next_page")), "source": {"name": "Pexels", "url": "https://www.pexels.com"}}
    if len(STOCK_CACHE) > 500:
        STOCK_CACHE.clear()
    STOCK_CACHE[url] = (time.time(), out)
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # always load the latest app code
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in str(args[0] if args else ""):
            super().log_message(fmt, *args)

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def serve_file(self, path, ctype="text/html; charset=utf-8"):
        try:
            with open(path, "rb") as f:
                body = f.read()
        except OSError:
            return self.send_json(404, {"error": "not found"})
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # ---- Wi-Fi mode: everyone except this computer needs the PIN (so nobody on the church Wi-Fi spends your credit)
    def is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1")

    def authed(self):
        if self.is_local() or not WIFI:
            return True
        token = pin_token()
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "pn_pin" and hmac.compare_digest(v, token):
                return True
        return False

    def pin_page(self, msg=""):
        body = PIN_PAGE.replace("{cls}", " bad" if msg else "").replace("{msg}", html.escape(msg)).encode()
        self.send_response(401 if msg else 200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def check_pin(self):
        if time.time() < FAILED_PINS["until"]:
            return self.pin_page("Too many wrong PINs. Wait a minute and try again.")
        raw = self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 200)).decode(errors="replace")
        pin = re.sub(r"\D", "", raw.partition("pin=")[2])
        if not hmac.compare_digest(pin, read_env("PNEUMA_PIN")):
            FAILED_PINS["count"] += 1
            if FAILED_PINS["count"] >= 5:
                FAILED_PINS.update(count=0, until=time.time() + 60)
            time.sleep(1)
            return self.pin_page("Wrong PIN.")
        FAILED_PINS["count"] = 0
        self.send_response(303)
        self.send_header("Set-Cookie", f"pn_pin={pin_token()}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict")
        self.send_header("Location", "/app")
        self.end_headers()

    # ---- projector relay: the console posts each slide, projector screens anywhere on the network receive it
    def display_post(self):
        try:
            data = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 2000000)))
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        with DISPLAY_CHANGED:
            DISPLAY["payload"] = data.get("payload")
            DISPLAY["version"] += 1
            DISPLAY_CHANGED.notify_all()
        return self.send_json(200, {"ok": True})

    def display_stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        seen = -1
        try:
            while True:
                with DISPLAY_CHANGED:
                    if DISPLAY["version"] == seen:
                        DISPLAY_CHANGED.wait(timeout=15)
                    version, payload = DISPLAY["version"], DISPLAY["payload"]
                if version != seen:
                    seen = version
                    self.wfile.write(f"data: {json.dumps(payload)}\n\n".encode())
                else:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ssl.SSLError, OSError):
            return

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/":
            return self.serve_file(SITE)  # landing page: public, no PIN
        if u.path == "/app":
            self.send_response(302)
            self.send_header("Location", "/app/" + (("?" + u.query) if u.query else ""))
            self.end_headers()
            return
        if u.path.startswith("/app/"):
            # the console lives under /app so the landing page can live at /
            self.path = "/" + u.path[len("/app/"):] + (("?" + u.query) if u.query else "")
        if not self.authed():
            return self.pin_page()
        if self.path == "/api/display/stream":
            return self.display_stream()
        real = os.path.realpath(self.translate_path(self.path))
        parts = os.path.relpath(real, PUBLIC).split(os.sep)
        if any(p.startswith(".") and p != "." for p in parts) or real.endswith(".py"):
            return self.send_json(404, {"error": "not found"})  # never serve .env, .claude or source
        if self.path == "/api/status":
            return self.send_json(200, {"hasKey": bool(read_key()), "hasDeepgram": bool(read_env("DEEPGRAM_API_KEY")), "hasAssembly": bool(read_env("ASSEMBLYAI_API_KEY")), "hasYouVersion": bool(read_env("YOUVERSION_API_KEY")),
                                        "projectorUrl": f"https://{lan_ip()}:{PORT}/display.html" if WIFI else ""})
        if self.path == "/api/deepgram-token":
            return self.deepgram_token()
        if self.path == "/api/assembly-token":
            return self.assembly_token()
        if self.path.startswith("/api/yv/"):
            return self.youversion()
        if self.path.startswith("/api/nlt/passage"):
            return self.nlt()
        if self.path.startswith("/api/stock/"):
            return self.stock_get()
        if self.path.startswith("/loops/"):
            return self.loop_file()
        if self.path == "/api/library":
            return self.library_get()
        if self.path.startswith("/library/media/"):
            return self.library_media()
        if self.path.split("?")[0] == "/api/sessions" or self.path.startswith("/api/sessions/"):
            return self.sessions_get()
        return super().do_GET()

    # ---- listener log: raw speech-service messages next to what the transcript showed, written to
    # logs/listen-log.jsonl on this computer, so a gap in the transcript can be traced afterwards
    def listen_log_post(self):
        if not self.is_local():
            return self.send_json(403, {"error": "only from this computer"})
        try:
            body = self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 4_000_000))
            entries = json.loads(body)
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        os.makedirs(os.path.join(ROOT, "logs"), exist_ok=True)
        with open(os.path.join(ROOT, "logs", "listen-log.jsonl"), "a", encoding="utf-8") as f:
            for e in entries if isinstance(entries, list) else []:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
        return self.send_json(200, {"ok": True})

    def do_POST(self):
        if self.path == "/pin" and WIFI:
            return self.check_pin()
        if not self.authed():
            return self.send_json(401, {"error": "Enter the PIN first (reload the page)."})
        if self.path == "/api/display":
            return self.display_post()
        if self.path == "/api/library":
            return self.library_post()
        if self.path == "/api/upload":
            return self.upload_post()
        if self.path == "/api/stock/save":
            return self.stock_save()
        if self.path == "/api/media/delete":
            return self.media_delete()
        if self.path.startswith("/api/sessions/"):
            return self.session_post()
        if self.path == "/api/listen-log":
            return self.listen_log_post()
        if self.path not in ("/api/ai", "/api/jev", "/api/stt", "/api/name"):
            return self.send_json(404, {"error": "not found"})
        key = read_key()
        if not key:
            return self.send_json(400, {"error": "No OpenRouter key. Put OPENROUTER_API_KEY=... in the .env file."})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        if self.path == "/api/stt":
            # Speech-to-text: a few seconds of audio (base64 WAV) in, text out
            body = {"model": req.get("model"), "input_audio": req.get("input_audio"), "language": req.get("language", "en")}
            if req.get("provider"):
                body["provider"] = req["provider"]  # e.g. prefer Groq for speed
            if req.get("keyterms"):
                body["keyterms"] = req["keyterms"]
            if req.get("prompt"):
                body["prompt"] = str(req["prompt"])[:600]  # previous words, so names and Bible words stay consistent
            return self.relay(STT_URL, body, key, lambda d: {"text": d.get("text", ""), "usage": d.get("usage")})
        if self.path == "/api/name":
            return self.name_post(req, key)
        if self.path == "/api/jev":
            # Jev is a System One "decisions" model: state + typed questions in, typed answers out
            body = {"model": req.get("model") or "typesafe/jev-1.14", "state": req.get("state"), "questions": req.get("questions")}
            return self.relay(SYSTEMONE_URL, body, key, lambda d: {"answers": d.get("answers"), "model": d.get("model"), "usage": d.get("usage")})
        payload = {
            "model": req.get("model"),
            "messages": req.get("messages"),
            "temperature": 0,
            "max_tokens": min(int(req.get("max_tokens", 300)), 800),
        }
        if req.get("response_format"):
            payload["response_format"] = req["response_format"]

        def shape(data):
            choice = (data.get("choices") or [{}])[0]
            return {"content": (choice.get("message") or {}).get("content") or "", "model": data.get("model"), "usage": data.get("usage")}
        return self.relay(OPENROUTER_URL, payload, key, shape)

    def name_post(self, req, key):
        """A short name for a service in the Sessions list, from what was preached (same prompt as src/sermon.js)."""
        t = " ".join(str(req.get("transcript") or "").split())
        if len(t) > 24000:  # its start, middle and end: the sermon is usually in the middle
            k, mid = 8000, len(t) // 2 - 4000
            t = f"{t[:k]} … {t[mid:mid + k]} … {t[-k:]}"
        if len(t.split()) < 60:
            return self.send_json(400, {"error": "Not enough was heard to name it yet."})
        shown = "; ".join(str(x)[:60] for x in (req.get("shown") or [])[:40] if x) or "(none)"
        payload = {"model": "anthropic/claude-haiku-5.5", "temperature": 0.2, "max_tokens": 300, "response_format": {"type": "json_object"},
                   "reasoning": {"enabled": False},  # a name needs no thinking (some providers think by default and spend the tokens)
                   "messages": [{"role": "system", "content": NAME_PROMPT}, {"role": "user", "content": f"ON SCREEN: {shown}\nTRANSCRIPT:\n{t}"}]}

        def shape(data):
            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            try:
                name = str(json.loads(content[content.index("{"):content.rindex("}") + 1]).get("name") or "")
            except ValueError:
                name = ""
            name = " ".join(name.split()).strip("\"“”'‘’").rstrip(".")
            return {"name": " ".join(name.split()[:8])[:80]}
        return self.relay(OPENROUTER_URL, payload, key, shape)

    def library_get(self):
        """Everything the church has set up: {profile, slides, songs}. Missing files come back empty."""
        out = {"local": True}
        for kind, (name, typ) in LIBRARY_FILES.items():
            try:
                with open(os.path.join(LIBRARY, name), encoding="utf-8") as f:
                    out[kind] = json.load(f)
            except (FileNotFoundError, json.JSONDecodeError):
                out[kind] = typ()
        return self.send_json(200, out)

    def library_post(self):
        """Setup, slides or songs edited in the console: saved to library/profile.json, slides.json, songs.json."""
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        for kind, (name, typ) in LIBRARY_FILES.items():
            if kind in req and not isinstance(req[kind], typ):
                return self.send_json(400, {"error": f"{kind} must be a {'list' if typ is list else 'object'}"})
        os.makedirs(LIBRARY, exist_ok=True)
        for kind, (name, typ) in LIBRARY_FILES.items():
            if kind in req:
                write_json_safely(os.path.join(LIBRARY, name), req[kind])
        return self.send_json(200, {"ok": True})

    def session_file(self):
        sid = self.path.split("?")[0][len("/api/sessions/"):]
        return os.path.join(LIBRARY_SESSIONS, sid + ".json") if SESSION_ID.match(sid) else None

    def sessions_get(self):
        """/api/sessions: every saved service, newest first, without the full transcript. /api/sessions/<id>: one, in full."""
        if self.path.startswith("/api/sessions/"):
            path = self.session_file()
            if not path:
                return self.send_json(400, {"error": "bad session id"})
            try:
                with open(path, encoding="utf-8") as f:
                    return self.send_json(200, json.load(f))
            except (FileNotFoundError, json.JSONDecodeError):
                return self.send_json(404, {"error": "That session isn’t saved on this computer."})
        out = []
        if os.path.isdir(LIBRARY_SESSIONS):
            for name in os.listdir(LIBRARY_SESSIONS):
                if not name.endswith(".json"):
                    continue
                try:
                    with open(os.path.join(LIBRARY_SESSIONS, name), encoding="utf-8") as f:
                        d = json.load(f)
                except (OSError, json.JSONDecodeError):
                    continue
                d.pop("lines", None)
                d["shown"] = len(d.get("shown") or [])
                out.append(d)
        out.sort(key=lambda d: d.get("startedAt") or 0, reverse=True)
        return self.send_json(200, out)

    def session_post(self):
        """Save (or with {"delete": true}, remove) one service's record under library/sessions/."""
        path = self.session_file()
        if not path:
            return self.send_json(400, {"error": "bad session id"})
        n = int(self.headers.get("Content-Length", 0))
        if n > 5_000_000:
            return self.send_json(413, {"error": "That session is too big to save."})
        try:
            req = json.loads(self.rfile.read(n))
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        if not isinstance(req, dict):
            return self.send_json(400, {"error": "bad request"})
        if req.get("delete"):
            for p in (path, path + ".bak"):
                if os.path.exists(p):
                    os.remove(p)
            return self.send_json(200, {"ok": True})
        os.makedirs(LIBRARY_SESSIONS, exist_ok=True)
        write_json_safely(path, req)
        return self.send_json(200, {"ok": True})

    def upload_post(self):
        """A logo, picture or video: saved under library/media with a name made from its contents. Videos (up to 4 GB)
        are written to disk as they arrive, never held in memory."""
        kind = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        size = int(self.headers.get("Content-Length", 0))
        if kind not in MEDIA_TYPES:
            return self.send_json(400, {"error": "Use a PNG, JPG, WebP, SVG or GIF picture, or an MP4, WebM or MOV video."})
        limit = 4 * 1024 ** 3 if kind in VIDEO_TYPES else 12 * 1024 * 1024
        if size <= 0 or size > limit:
            return self.send_json(400, {"error": "Videos can be up to 4 GB." if kind in VIDEO_TYPES else "Images can be up to 12 MB."})
        os.makedirs(LIBRARY_MEDIA, exist_ok=True)
        digest, left = hashlib.sha1(), size
        tmp = os.path.join(LIBRARY_MEDIA, f".upload-{secrets.token_hex(6)}")
        try:
            with open(tmp, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(left, 1024 * 1024))
                    if not chunk:
                        raise ConnectionError("upload cut short")
                    digest.update(chunk)
                    f.write(chunk)
                    left -= len(chunk)
            name = digest.hexdigest()[:16] + MEDIA_TYPES[kind]
            path = os.path.join(LIBRARY_MEDIA, name)
            if os.path.exists(path):
                os.remove(tmp)
            else:
                os.replace(tmp, path)
        except (OSError, ConnectionError) as err:
            if os.path.exists(tmp):
                os.remove(tmp)
            return self.send_json(400, {"error": f"The upload didn’t finish ({err})."})
        return self.send_json(200, {"url": f"/library/media/{name}"})

    def stock_get(self):
        """/api/stock/search: free videos and pictures on Pexels, when there's a key."""
        u = urlparse(self.path)
        if u.path != "/api/stock/search":
            return self.send_json(404, {"error": "not found"})
        key = read_env("PEXELS_API_KEY")
        if not key:
            return self.send_json(200, {"free": True})
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        words = " ".join(re.sub(r"[^\w '-]|_", " ", q.get("q", "")).split())[:80]
        if not words:
            return self.send_json(400, {"error": "Type what you’re looking for."})
        page = int(q["page"]) if re.fullmatch(r"\d{1,2}", q.get("page", "")) else 1
        try:
            return self.send_json(200, stock_search("image" if q.get("kind") == "image" else "video", words, max(1, min(20, page)), key))
        except RuntimeError as e:
            return self.send_json(502, {"error": str(e)})

    def stock_save(self):
        """Copy a video from the online library into library/media, so Sunday doesn't depend on the internet."""
        try:
            url = str(json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 10_000))).get("url", ""))
        except (ValueError, AttributeError):
            return self.send_json(400, {"error": "bad request"})
        ext = os.path.splitext(urlparse(url).path)[1].lower()
        if not stock_allowed(url) or ext not in VIDEO_TYPES.values():
            return self.send_json(400, {"error": "bad video address"})
        os.makedirs(LIBRARY_MEDIA, exist_ok=True)
        tmp, digest, size = os.path.join(LIBRARY_MEDIA, f".upload-{secrets.token_hex(6)}"), hashlib.sha1(), 0
        try:
            with STOCK_OPEN.open(urllib.request.Request(url, headers={"User-Agent": STOCK_UA}), timeout=30) as r, open(tmp, "wb") as f:
                want = int(r.headers.get("Content-Length") or 0)
                while chunk := r.read(1024 * 1024):
                    size += len(chunk)
                    if size > 400 * 1024 * 1024:
                        raise ValueError("over 400 MB")
                    digest.update(chunk)
                    f.write(chunk)
                if want and size != want:
                    raise ValueError("cut short")
            name = digest.hexdigest()[:16] + ext
            os.replace(tmp, os.path.join(LIBRARY_MEDIA, name))
        except Exception as e:
            if os.path.exists(tmp):
                os.remove(tmp)
            return self.send_json(502, {"error": f"That video couldn’t be saved ({e})."})
        return self.send_json(200, {"url": f"/library/media/{name}", "size": size})

    def media_delete(self):
        """Remove a picture or video from library/media (the console checks nothing else still uses it)."""
        try:
            req = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 10_000)))
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "bad request"})
        name = str(req.get("url", ""))[len("/library/media/"):] if str(req.get("url", "")).startswith("/library/media/") else ""
        if not MEDIA_NAME.match(name):
            return self.send_json(400, {"error": "bad media address"})
        path = os.path.join(LIBRARY_MEDIA, name)
        if os.path.isfile(path):
            os.remove(path)
        return self.send_json(200, {"ok": True})

    def library_media(self):
        """Serve an uploaded picture or video (only plain file names inside library/media). Videos are sent in the
        byte ranges the browser asks for, so the projector can start playing at once and jump to any point."""
        name = self.path.split("?")[0][len("/library/media/"):]
        if not re.fullmatch(r"[A-Za-z0-9._-]+", name) or name.startswith("."):
            return self.send_json(404, {"error": "not found"})
        return self.send_ranged(os.path.join(LIBRARY_MEDIA, name))

    def loop_file(self):
        """Pneuma's own moving backgrounds (public/loops): in byte ranges too, which Safari needs to play a video at all."""
        name = self.path.split("?")[0][len("/loops/"):]
        if not MEDIA_NAME.match(name):
            return self.send_json(404, {"error": "not found"})
        return self.send_ranged(os.path.join(PUBLIC, "loops", name))

    def send_ranged(self, path):
        if not os.path.isfile(path):
            return self.send_json(404, {"error": "not found"})
        name = os.path.basename(path)
        ext = os.path.splitext(name)[1].lower()
        kind = {v: k for k, v in MEDIA_TYPES.items()}.get(ext, "application/octet-stream")
        total = os.path.getsize(path)
        start, end = 0, total - 1
        rng = re.fullmatch(r"bytes=(\d*)-(\d*)", (self.headers.get("Range") or "").strip())
        if rng and (rng.group(1) or rng.group(2)):
            if rng.group(1):
                start = int(rng.group(1))
                end = min(int(rng.group(2)), total - 1) if rng.group(2) else total - 1
            else:
                start = max(0, total - int(rng.group(2)))
            if start > end or start >= total:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{total}")
                self.end_headers()
                return
        self.send_response(206 if rng else 200)
        self.send_header("Content-Type", kind)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable")  # named by its contents: never changes
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        if ext == ".svg":
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = f.read(min(left, 1024 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the projector jumped elsewhere in the video and dropped this request

    def deepgram_token(self):
        """Swap the Deepgram key (kept here) for a 30-second token the browser uses to open the live connection."""
        key = read_env("DEEPGRAM_API_KEY")
        if not key:
            return self.send_json(400, {"error": "No Deepgram key. Put DEEPGRAM_API_KEY=... in the .env file."})
        req = urllib.request.Request("https://api.deepgram.com/v1/auth/grant", data=b"{}", method="POST",
                                     headers={"Authorization": f"Token {key}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10, context=TLS_CONTEXT) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            return self.send_json(502, {"error": f"Deepgram {e.code}: {e.read().decode(errors='replace')[:300]}"})
        except Exception as e:
            return self.send_json(502, {"error": f"Could not reach Deepgram: {e}"})
        return self.send_json(200, {"token": data.get("access_token"), "expires_in": data.get("expires_in")})

    def assembly_token(self):
        """Swap the AssemblyAI key (kept here) for a short-lived token the browser uses to open the live connection."""
        key = read_env("ASSEMBLYAI_API_KEY")
        if not key:
            return self.send_json(400, {"error": "No AssemblyAI key. Put ASSEMBLYAI_API_KEY=... in the .env file."})
        body = json.dumps({"product": "streaming", "expires_in_seconds": 60}).encode()
        req = urllib.request.Request("https://token.assemblyai.com/v1/token", data=body, method="POST",
                                     headers={"Authorization": key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10, context=TLS_CONTEXT) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            return self.send_json(502, {"error": f"AssemblyAI {e.code}: {e.read().decode(errors='replace')[:300]}"})
        except Exception as e:
            return self.send_json(502, {"error": f"Could not reach AssemblyAI: {e}"})
        return self.send_json(200, {"token": data.get("token"), "expires_in_seconds": data.get("expires_in_seconds")})

    def youversion(self):
        """YouVersion Platform: the Bibles this app key may use, and verses from them. The key stays here."""
        from urllib.parse import urlparse, parse_qs, quote
        key = read_env("YOUVERSION_API_KEY")
        if not key:
            return self.send_json(400, {"error": "No YouVersion key. Put YOUVERSION_API_KEY=... in the .env file."})
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/api/yv/bibles":
            url = f"{YV_URL}/bibles?language_ranges[]={quote(q.get('lang', 'eng'))}&page_size=99"
            ttl = 300  # licences you accept in the YouVersion dashboard show up within 5 minutes
        elif u.path == "/api/yv/passage":
            bible, ref = q.get("bible", ""), q.get("ref", "")
            if not bible.isdigit() or not re.fullmatch(r"[1-3A-Z]{3}\.\d{1,3}\.\d{1,3}(-\d{1,3})?", ref):
                return self.send_json(400, {"error": "bad reference"})
            url = f"{YV_URL}/bibles/{bible}/passages/{ref}?format=text"
            ttl = 6 * 3600
        else:
            return self.send_json(404, {"error": "not found"})
        hit = YV_CACHE.get(url)
        if hit and time.time() - hit[0] < ttl:
            return self.send_json(200, hit[1])
        req = urllib.request.Request(url, headers={"X-YVP-App-Key": key, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=8, context=TLS_CONTEXT) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            msg = "this Bible isn't enabled for your YouVersion app key" if e.code == 403 else e.read().decode(errors="replace")[:200]
            return self.send_json(502, {"error": f"YouVersion {e.code}: {msg}"})
        except Exception as e:
            return self.send_json(502, {"error": f"Could not reach YouVersion: {e}"})
        if len(YV_CACHE) > 3000:
            YV_CACHE.clear()
        YV_CACHE[url] = (time.time(), data)
        return self.send_json(200, data)

    def nlt(self):
        """New Living Translation from Tyndale's NLT API. Without NLT_API_KEY it runs anonymously (500 requests a day
        per computer); a free key from api.nlt.to raises that to 5,000. Returns {verses: {"16": "text", ...}}."""
        from urllib.parse import urlparse, parse_qs, quote
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        ref, ver = q.get("ref", ""), q.get("version", "NLT")
        if not re.fullmatch(r"[1-3]?[ A-Za-z]{2,20}\.\d{1,3}\.\d{1,3}(-\d{1,3})?", ref) or ver not in ("NLT", "NLTUK"):
            return self.send_json(400, {"error": "bad reference"})
        book, ch, vs = ref.rsplit(".", 2)
        a, b = (vs.split("-") + [vs])[:2]
        want = [str(n) for n in range(int(a), int(b) + 1)]
        chap = NLT_VERSES.get((ver, book, ch))
        if chap and all(w in chap for w in want):
            return self.send_json(200, {"verses": {w: chap[w] for w in want}})
        # fetch the whole chapter once (about the same time as one verse)
        url = f"{NLT_URL}?ref={quote(f'{book}.{ch}')}&version={ver}&key={quote(read_env('NLT_API_KEY') or 'TEST')}"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"Accept": "text/html", "User-Agent": "Pneuma/1.0 (church projection)"}), timeout=8, context=TLS_CONTEXT) as r:
                page = r.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            return self.send_json(502, {"error": f"NLT API {e.code}"})
        except Exception as e:
            return self.send_json(502, {"error": f"Could not reach the NLT API: {e}"})
        verses = {}
        for m in re.finditer(r'<verse_export[^>]*\bvn="(\d+)"[^>]*>(.*?)</verse_export>', page, flags=re.S):
            body = m.group(2)
            body = re.sub(r'<a class="a-tn">.*?</a>', "", body, flags=re.S)                               # footnote marks
            body = re.sub(r'<span class="tn">\s*<span class="tn-ref">.*?</span>.*?</span>', "", body, flags=re.S)  # footnotes
            body = re.sub(r'<h[1-6][^>]*>.*?</h[1-6]>', " ", body, flags=re.S)                         # headings
            body = re.sub(r'<p class="psa-title">.*?</p>', " ", body, flags=re.S)                       # psalm titles
            body = re.sub(r'<span class="vn">\d+</span>', "", body)
            body = re.sub(r'<span class="sc">(.*?)</span>', lambda x: x.group(1).upper(), body)        # LORD
            body = re.sub(r"<[^>]+>", " ", body)
            text = re.sub(r"\s+([,.;:!?’”])", r"\1", re.sub(r"\s+", " ", html.unescape(body))).strip()
            verses[m.group(1)] = text
        if verses:
            if len(NLT_VERSES) > 300:
                NLT_VERSES.clear()
            NLT_VERSES[(ver, book, ch)] = verses
        return self.send_json(200, {"verses": {w: verses.get(w, "") for w in want}})

    def relay(self, url, payload, key, shape):
        upstream = urllib.request.Request(
            url,
            data=json.dumps(payload).encode(),
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "http://localhost",
                "X-Title": "Pneuma",
            },
        )
        t0 = time.time()
        try:
            with urllib.request.urlopen(upstream, timeout=20, context=TLS_CONTEXT) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:500]
            return self.send_json(502, {"error": f"OpenRouter {e.code}: {detail}"})
        except Exception as e:  # network down, timeout
            return self.send_json(502, {"error": f"Could not reach OpenRouter: {e}"})
        return self.send_json(200, {**shape(data), "ms": int((time.time() - t0) * 1000)})


NAME_PROMPT = """You name church services for the church's list of past services, the way a chat app titles a conversation. You get the live transcript (speech-to-text: misheard words, no punctuation, with worship, prayers and announcements mixed in) and the Bible references that were put on screen.
Reply with JSON only: {"name": "..."}
The name: 2 to 6 words, sentence case, no quotes, no full stop, no date, no church or preacher name. Name the message that was preached: its main point, in the preacher's own key words where they fit (the phrase he kept coming back to), specific enough to tell this sermon apart from others on the same subject; not a Bible reference on its own and not a generic label like "Sunday sermon". If no sermon was preached, name what the service was (worship, prayer, testimonies, a meeting). Never name something that is not in the transcript."""


PIN_PAGE = r"""<!doctype html>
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
input:focus{outline:none;border-color:var(--line-2);background:#1c1c20}
input:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
.enter{position:absolute;right:12px;top:50%;transform:translateY(-50%);padding:3px 6px;border:1px solid var(--line-2);border-bottom-width:2px;border-radius:var(--r);background:var(--panel);color:var(--muted);font:500 11px/1 var(--mono)}
.err{min-height:16px;margin:8px 0 0;display:flex;align-items:center;gap:7px;font-size:12px;line-height:1.35;color:var(--red)}
.err:not(:empty)::before{content:'';width:6px;height:6px;flex:none;background:var(--red)}
.primary{margin-top:6px;width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:var(--blue);border:1px solid var(--blue);border-radius:var(--r);color:#fff;font:600 13px/1 Inter,system-ui,sans-serif;cursor:pointer;box-shadow:2px 2px 0 #075a99;transition:background .12s,transform .08s,box-shadow .08s}
.primary:hover{background:#2aa6ff}
.primary:active{transform:translate(1px,1px);box-shadow:1px 1px 0 #075a99}
.primary:focus-visible{outline:2px solid #fff;outline-offset:2px}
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
  <div class="card{cls}">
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
    <p id="err" class="err" role="alert">{msg}</p>
    <button class="primary" type="submit">Open console <span class="arw" aria-hidden="true">→</span></button>
    <div class="foot"><span class="dot"></span>The PIN is in the terminal on this computer · Pneuma</div>
  </div>
</form>
<script>
  const form = document.querySelector('form'), pin = document.getElementById('pin');
  pin.addEventListener('input', () => {
    const digits = pin.value.replace(/\D/g, '');
    if (digits !== pin.value) pin.value = digits;
  });
  form.addEventListener('submit', (e) => { if (!pin.value) { e.preventDefault(); pin.focus(); } });
</script>
</body>
</html>"""


def pin_token():
    return hmac.new(read_env("PNEUMA_PIN").encode(), b"pneuma", hashlib.sha256).hexdigest()


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # no traffic is sent; just picks the Wi-Fi address
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


PREACHING_CEM = 'How this pastor preaches: fast, with many verses in a short time. He makes the church repeat his words ("Say forgiven", "say all sin", "say, I\'m perfectly forgiven"): those echoes are not new quotes. He calls verses for the screen in short bursts: "give me 1 Corinthians 2:10", "come to chapter 3, go to the verse 5" (chapter 3 of the book being preached), "the verse 4", "continue to the verse 14", "from the verse 1", "quickly". He corrects himself: "give me John 12:32… give me John 16:32, sorry" means John 16:32. In teaching (exposition) he moves between the main passage and supporting verses and then returns ("can we return to the 1 John?"). "So that we come back to the verse 9", "we\'ll come back to verse 1" announce a verse for LATER: not a verse to show now. A bare "the verse 4" belongs to the chapter he last called ("come to Hebrews chapter 10 … the verse 4" = Hebrews 10:4), even after he recalls a verse from elsewhere in between.'


def write_json_safely(path, value):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=1)
    if os.path.exists(path):  # one step back, in case a save goes wrong
        os.replace(path, path + ".bak")
    os.replace(tmp, path)


def migrate_library():
    """First run after the update: turn the old media/church.json, slides.json and songs.json (wherever they are now)
    into library/profile.json, slides.json and songs.json. Runs once; never touches an existing library."""
    if os.path.exists(os.path.join(LIBRARY, "profile.json")):
        return
    old_dirs = [os.path.join(LIBRARY, "legacy"), os.path.join(PUBLIC, "media")]

    def old(name):
        for d in old_dirs:
            path = os.path.join(d, name)
            if os.path.exists(path):
                return path
        return None

    def load(name, default):
        path = old(name)
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except (TypeError, OSError, json.JSONDecodeError):
            return default

    church = load("church.json", None)
    if church is None and not old("songs.json") and not old("slides.json"):
        return  # a fresh install: the console starts from its built-in sample slides
    os.makedirs(LIBRARY_MEDIA, exist_ok=True)
    profile = {"name": (church or {}).get("name", ""), "logo": "", "logoOnDark": "white", "giving": [], "preaching": ""}
    for logo in ("cem-full-logo.png", "logo.png"):
        path = old(logo)
        if path:
            data = open(path, "rb").read()
            name = hashlib.sha1(data).hexdigest()[:16] + ".png"
            with open(os.path.join(LIBRARY_MEDIA, name), "wb") as f:
                f.write(data)
            profile["logo"] = f"/library/media/{name}"
            break
    if church and church.get("name") == "Christ Embrace Ministries":
        # the purple and gold the projector's "branded" looks were built with
        profile["preaching"] = PREACHING_CEM
        profile["colors"] = {"dark": {"bg": "#140b1c", "text": "#f5efe6", "accent": "#e3bf7a"},
                             "light": {"bg": "#ffffff", "text": "#2a1036", "accent": "#6d2a91"}}
    slides = []
    for s in (church or {}).get("slides", []):
        x = {"id": s.get("id"), "label": s.get("label", ""), "kicker": s.get("kicker", ""), "title": s.get("title", ""),
             "sub": s.get("sub", ""), "layout": "verse" if s.get("quote") else "title", "style": {"logo": True}}
        if s.get("kind") == "offering":
            x["layout"] = "giving"
            m = s.get("momo") or {}
            if m.get("number"):
                names = m.get("names") or []
                profile["giving"].append({"label": m.get("network", ""), "number": m.get("number", ""),
                                          "name": names[0] if names else "", "note": ", ".join(names[1:])})
        slides.append(x)
    for s in load("slides.json", []):
        slides.append({"id": s.get("id"), "label": s.get("label", ""), "kicker": s.get("kicker", ""), "title": s.get("title", ""),
                       "sub": s.get("sub", ""), "layout": "title", "style": {"logo": True}})
    write_json_safely(os.path.join(LIBRARY, "profile.json"), profile)
    write_json_safely(os.path.join(LIBRARY, "slides.json"), slides)
    write_json_safely(os.path.join(LIBRARY, "songs.json"), load("songs.json", []))
    print("Moved your church's setup, slides and songs into library/ (private: never deployed).")


def ensure_pin():
    if read_env("PNEUMA_PIN"):
        return read_env("PNEUMA_PIN")
    pin = f"{secrets.randbelow(10**6):06d}"
    with open(os.path.join(ROOT, ".env"), "a", encoding="utf-8") as f:
        f.write(f"\n# Wi-Fi mode PIN (other devices type this once)\nPNEUMA_PIN={pin}\n")
    return pin


def ensure_certs(ip):
    """A small private certificate authority (installed once on the iPad) and a certificate for this computer's IP."""
    os.makedirs(CERTS, mode=0o700, exist_ok=True)
    ca_key, ca_crt = os.path.join(CERTS, "ca.key"), os.path.join(CERTS, "ca.crt")
    key, crt, ipfile = os.path.join(CERTS, "server.key"), os.path.join(CERTS, "server.crt"), os.path.join(CERTS, "server.ip")
    run = lambda *a: subprocess.run(a, check=True, capture_output=True)
    if not os.path.exists(ca_crt):
        run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", ca_key, "-out", ca_crt, "-days", "3650",
            "-subj", "/CN=Pneuma local CA", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign")
    same_ip = os.path.exists(ipfile) and open(ipfile).read().strip() == ip
    if not os.path.exists(crt) or not same_ip:  # new certificate when the computer gets a different Wi-Fi address
        ext = os.path.join(CERTS, "server.ext")
        with open(ext, "w") as f:
            f.write(f"subjectAltName=IP:{ip},IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n")
        csr = os.path.join(CERTS, "server.csr")
        run("openssl", "req", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", csr, "-subj", f"/CN={ip}")
        run("openssl", "x509", "-req", "-in", csr, "-CA", ca_crt, "-CAkey", ca_key, "-CAcreateserial", "-out", crt,
            "-days", "825", "-extfile", ext)  # Apple accepts at most 825 days
        with open(ipfile, "w") as f:
            f.write(ip)
    for name in os.listdir(CERTS):
        os.chmod(os.path.join(CERTS, name), 0o600)
    return crt, key, ca_crt


def setup_server(ip, ca_crt):
    """Plain-HTTP page on port 8766 that only hands out the certificate (public) with install steps for the iPad."""
    from http.server import BaseHTTPRequestHandler

    class Setup(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            if self.path == "/pneuma.crt":
                data = open(ca_crt, "rb").read()
                self.send_response(200)
                self.send_header("Content-Type", "application/x-x509-ca-cert")
                self.send_header("Content-Disposition", "attachment; filename=pneuma.crt")
            else:
                data = SETUP_PAGE.replace("{url}", f"https://{ip}:{PORT}").encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    srv = ThreadingHTTPServer(("0.0.0.0", PORT + 1), Setup)
    threading.Thread(target=srv.serve_forever, daemon=True).start()


SETUP_PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pneuma setup</title><style>body{font:18px/1.5 system-ui;background:#0e1116;color:#e6e8eb;max-width:640px;margin:auto;padding:20px}
a.btn{display:inline-block;background:#e8c07a;color:#000;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:600}li{margin:.6em 0}</style></head>
<body><h2>Set up this iPad (once)</h2><ol>
<li><a class="btn" href="/pneuma.crt">Download the Pneuma certificate</a> and tap <b>Allow</b>.</li>
<li>Open <b>Settings</b>, tap <b>Profile Downloaded</b> near the top, then <b>Install</b> (enter your passcode).</li>
<li>Go to <b>Settings → General → About → Certificate Trust Settings</b> and switch on <b>Pneuma local CA</b>.</li>
<li>Open <a href="{url}" style="color:#e8c07a">{url}</a> in Safari and type the PIN shown on the computer.</li></ol>
<p style="color:#999">Why: the iPad only lets a web page use the microphone over a secure (https) connection. This certificate
belongs only to your computer and is used for nothing else.</p></body></html>"""


if __name__ == "__main__":
    sys.stdout.reconfigure(line_buffering=True)  # show the address and PIN right away
    migrate_library()
    print("OpenRouter key:", "found in .env" if read_key() else "MISSING — add it to .env for AI mode")
    try:
        if WIFI:
            ip = lan_ip()
            pin = ensure_pin()
            crt, key, ca_crt = ensure_certs(ip)
            # https on the Wi-Fi address (iPad), plain http on localhost for this computer as usual
            httpd = ThreadingHTTPServer((ip, PORT), Handler)
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(crt, key)
            httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True, do_handshake_on_connect=False)
            local = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
            threading.Thread(target=local.serve_forever, daemon=True).start()
            setup_server(ip, ca_crt)
            print(f"\nPneuma on Wi-Fi:       https://{ip}:{PORT}    PIN: {pin}")
            print(f"First time on an iPad: open http://{ip}:{PORT + 1} and follow the steps.")
            print(f"On this computer:      http://localhost:{PORT}   (Ctrl+C to stop)\n")
        else:
            httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
            print(f"Pneuma running at http://localhost:{PORT}  (Ctrl+C to stop)")
        httpd.serve_forever()
    except KeyboardInterrupt:
        sys.exit(0)
