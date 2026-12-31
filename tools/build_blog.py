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
FONTS = "https://fonts.googleapis.com/css2?family=Marcellus&family=Bricolage+Grotesque:opsz,wght@12..96,700&family=Hanken+Grotesk:wght@300..700&family=Google+Sans+Code:wght@400..600&family=GFS+Didot&display=swap"

MARK = ('<svg class="mark" viewBox="0 0 76 52" aria-hidden="true"><rect x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/>'
        '<text x="38" y="37.5" text-anchor="middle" font-family="\'GFS Didot\', Didot, Georgia, serif" font-size="31" fill="var(--bar, #b47a1f)">πα</text>'
        '<g fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/>'
        '<rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g></svg>')
# the name, drawn (Marcellus): defined once a page, used in the header and the footer
BRAND = MARK + 'Pneuma'
FAVICON = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 76 52'%3E%3Crect x='5' y='5' width='66' height='42' fill='%230f0f10' "
           "stroke='%230d99ff' stroke-width='3'/%3E%3Ctext x='38' y='37' text-anchor='middle' font-family='GFS Didot,Didot,Georgia,serif' font-size='30' "
           "fill='%23e8c07a'%3E%CF%80%CE%B1%3C/text%3E%3Cg fill='%23fff' stroke='%230d99ff' stroke-width='1.5'%3E%3Crect x='1' y='1' width='9' height='9'/%3E"
           "%3Crect x='66' y='1' width='9' height='9'/%3E%3Crect x='1' y='42' width='9' height='9'/%3E%3Crect x='66' y='42' width='9' height='9'/%3E%3C/g%3E%3C/svg%3E")

e = lambda s: html.escape(str(s), quote=True)

# Each post's picture, set in type and moved by public/blog/blog.css: (background, markup). A post without one here
# gets its kicker in large letters, so a new post needs nothing.
PLATES = {
    "pneuma-for-every-church": ("sky", '<div class="pl world"><b>Lagos</b><b>London</b><b>Los Angeles</b></div>'),
    "the-words-the-translators-added": ("pale", '<div class="pl added">his tabernacle,<br><span class="cut"><i>as if it were of&nbsp;</i></span>a garden</div>'),
    "read-it-in-the-new-living": ("gold", '<div class="pl roll">' + "".join("<span>" + "".join(f"<i>{v[n]}</i>" for v in ("KJV", "BSB", "WEB", "NLT")) + "</span>" for n in range(3)) + "</div>"),
    "search-by-what-it-means": ("ink", '<div class="pl find"><span class="typed">God does not lie like men do</span><b>Numbers 23:19</b></div>'),
    "why-pneuma-runs-in-a-browser": ("pale", '<div class="pl open"><s>Install it</s><b>Open a link</b></div>'),
    "pneuma-vs-easyworship-pewbeam": ("sky", '<div class="pl race"><b>Romans 8:28</b><span class="typed">Rom 8 2</span></div>'),
    "isaiah-61-or-51": ("gold", '<div class="pl sixty"><span><i>6</i><i>5</i><i>6</i></span>1</div>'),
    "how-pneuma-hears-a-verse": ("pale", '<div class="pl hears">John<i>three sixteen</i><b>3:16</b></div>'),
    "hebrew-and-greek-in-the-verse": ("sky", '<div class="pl greek"><b>love</b><i lang="grc">ἀγαπάω</i></div>'),
}


def plate(p):
    color, art = PLATES.get(p["slug"], ("pale", f'<div class="pl word">{e(p.get("kicker", "Pneuma"))}</div>'))
    return f'<div class="plate c-{color} go" style="view-transition-name:p-{p["slug"]}" aria-hidden="true">{art}</div>'


def meta_line(p):
    return (f'<div class="meta"><b>{e(p.get("kicker", "Pneuma"))}</b><time datetime="{p["date"].isoformat()}">{nice_date(p["date"])}</time>'
            f'<span>{p["minutes"]} min read</span></div>')


def with_ids(body):
    """give every <h2> an id, for the contents list; returns the body and [(id, heading)]"""
    toc = []

    def add(m):
        i = re.sub(r"[^a-z0-9]+", "-", html.unescape(re.sub(r"<[^>]+>|[’']", "", m.group(1))).lower()).strip("-")
        while any(i == t[0] for t in toc):
            i += "-2"
        toc.append((i, m.group(1)))
        return f'<h2 id="{i}">{m.group(1)}</h2>'
    return re.sub(r"<h2>(.*?)</h2>", add, body), toc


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
            + f"""<main id="main">
  <header class="wrap"><div class="p-head">
    <h1>{e(p['title'])}</h1>
    <p class="dek">{e(p['description'])}</p>
    <div class="meta"><b>{e(p.get('kicker', 'Legal'))}</b><span>Last updated <time datetime="{p['updated'].isoformat()}">{nice_date(p['updated'])}</time></span></div>
  </div></header>
  <div class="wrap"><div class="legal">
    <aside class="toc" aria-label="On this page">
      <nav class="l-tabs" aria-label="Legal pages">{others}</nav>
      <h2>On this page</h2>
      <ol>{toc}</ol>
    </aside>
    <article class="prose">
{p['body']}
      <p class="l-ask">Questions about this page? Write to <a href="mailto:support@twelvesixeight.com">support@twelvesixeight.com</a>.</p>
    </article>
  </div></div>
</main>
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
<meta property="og:type" content="{'website' if kind == 'index' else kind}">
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
<meta name="theme-color" content="#ffffff">
{extra}<link rel="icon" href="{FAVICON}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="{FONTS}">
<link rel="stylesheet" href="/blog/blog.css">
<link rel="stylesheet" href="/blog/frame.css">
<script type="module" src="/blog/blog.js"></script>
<script type="module" src="/blog/frame.js"></script>
</head>
<body{' class="index"' if kind == "index" else ''}>
<a class="skip" href="#main">Skip to content</a>
<nav class="top" id="nav" aria-label="Main">
  <div class="wrap row">
    <a class="brand" href="/" aria-label="Pneuma home">{BRAND}</a>
    <div class="links" id="links">
      <a href="/#features">Features</a>
      <a href="/#pricing">Pricing</a>
      <a href="/#faq">Questions</a>
      <a href="/blog/"{' aria-current="page"' if here == "blog" else ''}>Blog</a>
    </div>
    <a class="gh" href="{GITHUB}" data-gh aria-label="Pneuma on GitHub"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg><span class="stars" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 .9l2.17 4.5 4.93.67-3.6 3.45.88 4.9L8 12.05l-4.38 2.37.88-4.9L.9 6.07l4.93-.67z"/></svg><b></b></span></a>
    <a class="btn go" href="/app/" aria-label="Open Pneuma">Open<span class="full"> Pneuma</span></a>
    <button class="btn menu" id="menu" aria-expanded="false" aria-controls="links">Menu</button>
  </div>
  <svg class="ribbon" id="ribbon" aria-hidden="true"><path/></svg>
</nav>
"""


FOOT = f"""<footer>
  <div class="wrap">
    <div class="f-say">
      <blockquote><p>The wind bloweth where it listeth, and thou hearest the sound thereof.</p></blockquote>
      <div class="f-go"><p>Scripture on the screen while the sermon is still being preached.</p><a class="btn go" href="/app/">Open Pneuma</a></div>
    </div>
    <div class="f-top">
      <div><h3>Product</h3><ul><li><a href="/#features">Features</a></li><li><a href="/#pricing">Pricing</a></li><li><a href="/#faq">Questions</a></li><li><a href="/blog/">Blog</a></li><li><a href="/blog/feed.xml">RSS feed</a></li></ul></div>
      <div><h3>Open source</h3><ul><li><a href="{GITHUB}">Source code</a></li><li><a href="/#open-source">Run it yourself</a></li><li><a href="{GITHUB}/issues">Report a problem</a></li></ul></div>
      <div><h3>Start</h3><ul><li><a href="/app/">Start free</a></li><li><a href="/app/?plan=church">Try 2 Sundays free</a></li></ul></div>
      <div><h3>Legal</h3><ul><li><a href="/privacy/">Privacy</a></li><li><a href="/terms/">Terms</a></li><li><a href="/credits/">Credits</a></li></ul></div>
    </div>
  </div>
  <a class="f-word" href="/" aria-label="Pneuma home"><span aria-hidden="true">Pneuma</span><canvas aria-hidden="true"></canvas></a>
  <div class="wrap">
    <div class="f-base"><p>© {dt.date.today().year} TwelveSixEight. <a href="mailto:support@twelvesixeight.com">support@twelvesixeight.com</a></p>
      <p>Pneuma is free and open source. Bible text: KJV, BSB and WEB, all in the public domain; other translations where licensed. Hebrew and Greek from Strong’s, with brief definitions from STEPBible.org (CC&nbsp;BY&nbsp;4.0).</p></div>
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
    more = "".join(card(o) for o in others)
    body, toc = with_ids(p["body"])
    contents = "".join(f'<li><a href="#{i}">{t}</a></li>' for i, t in toc)
    return (head(f"{p['title']} · Pneuma", p["description"], url, f"{SITE}/og/{p['slug']}.png", "article", ld)
            + f"""<main id="main">
  <header class="wrap"><div class="p-head">
    <a class="back" href="/blog/">All posts</a>
    <h1>{e(p['title'])}</h1>
    {f'<p class="dek">{e(p["dek"])}</p>' if p.get("dek") else ''}
    {meta_line(p)}
  </div></header>
  <div class="wrap">
    {plate(p)}
    <div class="story">
      <aside class="toc" aria-label="In this post">{f'<h2>In this post</h2><ol>{contents}</ol>' if len(toc) > 1 else ''}</aside>
      <article class="prose">
{body}
      </article>
    </div>
  </div>
  <aside class="next"><div class="wrap"><h2>Try it this Sunday.</h2><p>Free to start, in any country. It runs in the browser on the laptop you already have.</p><a class="btn" href="/app/">Start free</a></div></aside>
  {f'<section class="more wrap"><h2>More from the blog</h2><ul class="posts">{more}</ul></section>' if more else ''}
</main>
""" + FOOT)


def json_str(s):
    import json
    return json.dumps(s, ensure_ascii=False)


def card(p):
    return (f'<li class="post"><a href="/blog/{p["slug"]}/">{plate(p)}<div><h2>{e(p["title"])}</h2>'
            f'<p>{e(p.get("dek") or p["description"])}</p>{meta_line(p)}</div></a></li>')


def index_page(posts):
    desc = "Notes from building Pneuma, scripture projection that follows the sermon: how it hears, the hard cases, and what churches around the world are teaching us."
    return (head("Blog · Pneuma", desc, f"{SITE}/blog/", f"{SITE}/og/blog.png", "index")
            + f"""<main id="main">
  <header class="b-head">
    <canvas id="letters" aria-hidden="true"></canvas>
    <h1><span>Notes from</span> <span>the media desk.</span></h1>
    <p>{e(desc)}</p>
    <a class="feed" href="/blog/feed.xml">RSS feed</a>
  </header>
  <div class="wrap"><ul class="posts">
    {''.join(card(p) for p in posts)}
  </ul></div>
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
