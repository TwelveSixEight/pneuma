#!/usr/bin/env python3
"""Build the Pneuma blog from blog/posts/*.html into public/.

Each post is an HTML fragment that starts with a comment holding its details:

    <!--
    title: How Pneuma hears a verse
    date: 2026-12-03
    dek: One line under the title.
    description: For search results and link previews.
    kicker: How it works
    order: 1          (optional: on the same day, higher comes first)
    -->
    <p>The post…</p>

Also builds the legal pages legal/{privacy,terms,credits}.html (header: title, updated, description) into
public/<name>/index.html, with a contents list made from their <h2 id="…"> headings.

Writes public/blog/index.html, public/blog/<slug>/index.html, public/blog/feed.xml, public/sitemap.xml and, when
Google Chrome or Chromium is installed, the link-preview images public/og/<slug>.png, public/og/blog.png and
public/og/pneuma.png (from tools/og/card.html).

    python3 tools/build_blog.py            # pages, feed, sitemap and preview images
    python3 tools/build_blog.py --no-images
"""
import datetime as dt
import html
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
from email.utils import format_datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POSTS = os.path.join(ROOT, "blog", "posts")
LEGAL = os.path.join(ROOT, "legal")
LEGAL_PAGES = ("privacy", "terms", "credits")  # in the order the pages list each other
PUBLIC = os.path.join(ROOT, "public")
SITE = "https://pneuma.twelvesixeight.com"
GITHUB = "https://github.com/TwelveSixEight/pneuma"
FONTS = ("https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700"
         "&family=Newsreader:ital,opsz,wght@0,6..72,300;0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,300;1,6..72,400"
         "&family=Inter+Tight:wght@400;500;600&family=GFS+Didot&family=JetBrains+Mono:wght@500&display=swap")

MARK = ('<svg class="mark" viewBox="0 0 76 52" aria-hidden="true"><rect x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/>'
        '<text x="38" y="37.5" text-anchor="middle" font-family="\'GFS Didot\', Didot, Georgia, serif" font-size="31" fill="var(--bar, #b47a1f)">πα</text>'
        '<g fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/>'
        '<rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g></svg>')
FAVICON = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 76 52'%3E%3Crect x='5' y='5' width='66' height='42' fill='%230f0f10' "
           "stroke='%230d99ff' stroke-width='3'/%3E%3Ctext x='38' y='37' text-anchor='middle' font-family='GFS Didot,Didot,Georgia,serif' font-size='30' "
           "fill='%23e8c07a'%3E%CF%80%CE%B1%3C/text%3E%3Cg fill='%23fff' stroke='%230d99ff' stroke-width='1.5'%3E%3Crect x='1' y='1' width='9' height='9'/%3E"
           "%3Crect x='66' y='1' width='9' height='9'/%3E%3Crect x='1' y='42' width='9' height='9'/%3E%3Crect x='66' y='42' width='9' height='9'/%3E%3C/g%3E%3C/svg%3E")

e = lambda s: html.escape(str(s), quote=True)


def read_posts():
    posts = []
    for name in sorted(os.listdir(POSTS)):
        if not name.endswith(".html"):
            continue
        src = open(os.path.join(POSTS, name), encoding="utf-8").read()
        m = re.match(r"\s*<!--(.*?)-->\s*", src, re.S)
        if not m:
            sys.exit(f"{name}: needs a <!-- title: … date: … --> header")
        meta = dict(re.findall(r"^\s*(\w+):\s*(.+?)\s*$", m.group(1), re.M))
        for k in ("title", "date", "description"):
            if k not in meta:
                sys.exit(f"{name}: missing '{k}'")
        meta["slug"] = name[:-5]
        meta["date"] = dt.date.fromisoformat(meta["date"])
        meta["body"] = src[m.end():].strip()
        words = len(re.sub(r"<[^>]+>", " ", meta["body"]).split())
        meta["minutes"] = max(1, round(words / 230))
        posts.append(meta)
    # newest first; on the same day, a higher "order:" comes first (an announcement above the posts it introduces)
    return sorted(posts, key=lambda p: (p["date"], int(p.get("order", 0)), p["title"]), reverse=True)


def read_legal():
    pages = []
    for slug in LEGAL_PAGES:
        src = open(os.path.join(LEGAL, f"{slug}.html"), encoding="utf-8").read()
        m = re.match(r"\s*<!--(.*?)-->\s*", src, re.S)
        if not m:
            sys.exit(f"legal/{slug}.html: needs a <!-- title: … updated: … --> header")
        meta = dict(re.findall(r"^\s*(\w+):\s*(.+?)\s*$", m.group(1), re.M))
        meta["slug"] = slug
        meta["updated"] = dt.date.fromisoformat(meta["updated"])
        meta["body"] = src[m.end():].strip()
        meta["toc"] = re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', meta["body"])
        pages.append(meta)
    return pages


def legal_page(p, pages):
    url = f"{SITE}/{p['slug']}/"
    toc = "".join(f'<li><a href="#{i}">{t}</a></li>' for i, t in p["toc"])
    cur = ' aria-current="page"'
    others = "".join(f'<a href="/{o["slug"]}/"{cur if o is p else ""}>{e(o["title"])}</a>' for o in pages)
    return (head(f"{p['title']} · Pneuma", p["description"], url, f"{SITE}/og/legal.png", here=p["slug"])
            + f"""<main>
  <header class="wrap"><div class="p-head l-head">
    <span class="label">{e(p.get('kicker', 'Legal'))}</span>
    <h1>{e(p['title'])}</h1>
    <p class="dek">{e(p['description'])}</p>
    <div class="p-meta"><span>Last updated <time datetime="{p['updated'].isoformat()}">{nice_date(p['updated'])}</time></span><span>TwelveSixEight</span></div>
  </div></header>
  <div class="wrap legal">
    <aside class="toc" aria-label="On this page">
      <nav class="l-tabs" aria-label="Legal pages">{others}</nav>
      <h3 class="label">On this page</h3>
      <ol>{toc}</ol>
    </aside>
    <article class="prose">
{p['body']}
      <p class="l-ask">Questions about this page? Write to <a href="mailto:support@twelvesixeight.com">support@twelvesixeight.com</a>.</p>
    </article>
  </div>
</main>
<script>
  // light up the section being read in the contents list
  const links = [...document.querySelectorAll('.toc ol a')];
  const io = new IntersectionObserver((es) => {{
    for (const en of es) if (en.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.hash === '#' + en.target.id));
  }}, {{ rootMargin: '-90px 0px -70% 0px' }});
  document.querySelectorAll('.prose h2[id]').forEach((h) => io.observe(h));
</script>
""" + FOOT)


def nice_date(d):
    return f"{d.strftime('%B')} {d.day}, {d.year}"


def head(title, description, url, image, kind="website", extra="", here="blog"):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(description)}">
<link rel="canonical" href="{url}">
<link rel="alternate" type="application/rss+xml" title="Pneuma blog" href="{SITE}/blog/feed.xml">
<meta property="og:type" content="{kind}">
<meta property="og:site_name" content="Pneuma">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(description)}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{e(title)}">
<meta name="twitter:description" content="{e(description)}">
<meta name="twitter:image" content="{image}">
<meta name="theme-color" content="#f5f2ea">
{extra}<link rel="icon" href="{FAVICON}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="/blog/blog.css">
</head>
<body>
<nav class="top">
  <div class="wrap row">
    <a class="brand" href="/" aria-label="Pneuma home">{MARK}Pneuma</a>
    <div class="links">
      <a href="/#how">How it works</a>
      <a href="/#features">Features</a>
      <a href="/#pricing">Pricing</a>
      <a href="/blog/"{' aria-current="page"' if here == "blog" else ''}>Blog</a>
      <a href="{GITHUB}">GitHub</a>
    </div>
    <a class="btn solid" href="/app/">Open Pneuma</a>
  </div>
</nav>
"""


FOOT = f"""<footer>
  <div class="wrap">
    <div class="row">
      <a class="brand" href="/">{MARK}Pneuma</a>
      <nav aria-label="Footer">
        <a href="/">Home</a><a href="/blog/">Blog</a><a href="/blog/feed.xml">RSS</a><a href="{GITHUB}">Source code</a><a href="/app/">Open Pneuma</a>
      </nav>
    </div>
    <div class="row legal-links">
      <nav aria-label="Legal"><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="/credits/">Credits</a><a href="mailto:support@twelvesixeight.com">support@twelvesixeight.com</a></nav>
    </div>
    <p class="credits">© {dt.date.today().year} TwelveSixEight · Pneuma is free and open source. Bible text: KJV, BSB and WEB, all in the public domain; other translations where licensed. Hebrew and Greek from Strong’s, with brief definitions from STEPBible.org (CC&nbsp;BY&nbsp;4.0).</p>
  </div>
</footer>
</body>
</html>
"""


def post_page(p, posts):
    url = f"{SITE}/blog/{p['slug']}/"
    ld = ('<script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting",'
          f'"headline":{json_str(p["title"])},"description":{json_str(p["description"])},"datePublished":"{p["date"].isoformat()}",'
          f'"image":"{SITE}/og/{p["slug"]}.png","url":"{url}","author":{{"@type":"Organization","name":"Pneuma"}},'
          '"publisher":{"@type":"Organization","name":"Pneuma"}}</script>\n'
          f'<meta property="article:published_time" content="{p["date"].isoformat()}">\n')
    others = [o for o in posts if o is not p][:2]
    more = "".join(row(o) for o in others)
    return (head(f"{p['title']} · Pneuma", p["description"], url, f"{SITE}/og/{p['slug']}.png", "article", ld)
            + f"""<main>
  <header class="wrap"><div class="p-head">
    <a class="back" href="/blog/">← All posts</a>
    <h1>{e(p['title'])}</h1>
    {f'<p class="dek">{e(p["dek"])}</p>' if p.get("dek") else ''}
    <div class="p-meta"><time datetime="{p['date'].isoformat()}">{nice_date(p['date'])}</time><span>{e(p.get('kicker', 'Pneuma'))}</span><span>{p['minutes']} min read</span></div>
  </div></header>
  <div class="wrap">
    <article class="prose">
{p['body']}
    </article>
    <aside class="p-end"><div><b>Try it this Sunday.</b><span>Free to start, in any country. It runs in the browser on the laptop you already have.</span></div><a class="btn solid" href="/app/">Open Pneuma →</a></aside>
    {f'<section class="more"><h3 class="label">More from the blog</h3><ul class="posts">{more}</ul></section>' if more else ''}
  </div>
</main>
""" + FOOT)


def json_str(s):
    import json
    return json.dumps(s, ensure_ascii=False)


def row(p):
    return (f'<li class="post-row"><a href="/blog/{p["slug"]}/"><time datetime="{p["date"].isoformat()}">{nice_date(p["date"])}</time>'
            f'<h2>{e(p["title"])}</h2><span class="go" aria-hidden="true">→</span><p>{e(p.get("dek") or p["description"])}</p></a></li>')


def index_page(posts):
    desc = "Notes from building Pneuma, scripture projection that follows the sermon: how it hears, the hard cases, and what churches around the world are teaching us."
    return (head("Blog · Pneuma", desc, f"{SITE}/blog/", f"{SITE}/og/blog.png")
            + f"""<main class="wrap">
  <header class="b-head">
    <span class="label">The Pneuma blog</span>
    <h1>Notes from the <em>media desk.</em></h1>
    <p>{e(desc)}</p>
    <a class="feed" href="/blog/feed.xml">RSS feed →</a>
  </header>
  <ul class="posts">
    {''.join(row(p) for p in posts)}
  </ul>
</main>
""" + FOOT)


def feed(posts):
    items = "".join(f"""
    <item>
      <title>{e(p['title'])}</title>
      <link>{SITE}/blog/{p['slug']}/</link>
      <guid>{SITE}/blog/{p['slug']}/</guid>
      <pubDate>{format_datetime(dt.datetime.combine(p['date'], dt.time(9), dt.timezone.utc))}</pubDate>
      <description>{e(p['description'])}</description>
    </item>""" for p in posts)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Pneuma blog</title>
    <link>{SITE}/blog/</link>
    <atom:link href="{SITE}/blog/feed.xml" rel="self" type="application/rss+xml"/>
    <description>Notes from building Pneuma, scripture projection that follows the sermon.</description>
    <language>en</language>{items}
  </channel>
</rss>
"""


def sitemap(posts, pages):
    urls = ([(f"{SITE}/", None), (f"{SITE}/blog/", posts[0]["date"] if posts else None)] + [(f"{SITE}/blog/{p['slug']}/", p["date"]) for p in posts]
            + [(f"{SITE}/{p['slug']}/", p["updated"]) for p in pages])
    body = "".join(f"\n  <url><loc>{u}</loc>{f'<lastmod>{d.isoformat()}</lastmod>' if d else ''}</url>" for u, d in urls)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}\n</urlset>\n'


def chrome():
    for c in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        path = shutil.which(c) or (c if os.path.exists(c) else None)
        if path:
            return path
    return None


def render_card(browser, out, params):
    url = "file://" + os.path.join(ROOT, "tools", "og", "card.html") + ("?" + urllib.parse.urlencode(params) if params else "")
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run([browser, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={profile}",
                        "--window-size=1200,630", "--virtual-time-budget=5000", f"--screenshot={out}", url],
                       check=True, capture_output=True, timeout=90)
    print("  image", os.path.relpath(out, ROOT))


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    print("  wrote", os.path.relpath(path, ROOT))


def main():
    posts = read_posts()
    blog = os.path.join(PUBLIC, "blog")
    for p in posts:
        write(os.path.join(blog, p["slug"], "index.html"), post_page(p, posts))
    write(os.path.join(blog, "index.html"), index_page(posts))
    write(os.path.join(blog, "feed.xml"), feed(posts))
    pages = read_legal()
    for p in pages:
        write(os.path.join(PUBLIC, p["slug"], "index.html"), legal_page(p, pages))
    write(os.path.join(PUBLIC, "sitemap.xml"), sitemap(posts, pages))
    if "--no-images" in sys.argv:
        return
    browser = chrome()
    if not browser:
        print("  (no Chrome found: link-preview images not rendered)")
        return
    og = os.path.join(PUBLIC, "og")
    os.makedirs(og, exist_ok=True)
    render_card(browser, os.path.join(og, "pneuma.png"), None)
    render_card(browser, os.path.join(og, "legal.png"), {"title": "Privacy, terms and credits", "kicker": "Legal"})
    render_card(browser, os.path.join(og, "blog.png"), {"title": "Notes from the media desk", "kicker": "The Pneuma blog"})
    for p in posts:
        render_card(browser, os.path.join(og, f"{p['slug']}.png"),
                    {"title": p["title"], "kicker": p.get("kicker", "Pneuma blog")})


if __name__ == "__main__":
    main()
