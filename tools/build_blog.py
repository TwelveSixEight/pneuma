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
FONTS = "https://fonts.googleapis.com/css2?family=Marcellus&family=Commissioner:slnt,wght,FLAR@-12..0,300..700,0..100&family=GFS+Didot&display=swap"

MARK = ('<svg class="mark" viewBox="0 0 76 52" aria-hidden="true"><rect x="5" y="5" width="66" height="42" fill="none" stroke="#0d99ff" stroke-width="2.6"/>'
        '<text x="38" y="37.5" text-anchor="middle" font-family="\'GFS Didot\', Didot, Georgia, serif" font-size="31" fill="var(--bar, #b47a1f)">πα</text>'
        '<g fill="#fff" stroke="#0d99ff" stroke-width="2"><rect x="1" y="1" width="8.5" height="8.5"/><rect x="66.5" y="1" width="8.5" height="8.5"/>'
        '<rect x="1" y="42.5" width="8.5" height="8.5"/><rect x="66.5" y="42.5" width="8.5" height="8.5"/></g></svg>')
# the name, drawn (Marcellus): defined once a page, used in the header and the footer
WORDMARK = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><symbol id="wm" viewBox="0 -740 3632 760"><path d="M173 -310Q221 -301 260 -308Q300 -315 329 -339Q357 -362 373 -401Q389 -441 389 -498Q389 -538 381 -570Q373 -603 356 -625Q340 -648 315 -660Q290 -673 257 -673Q236 -673 220 -671Q205 -669 194 -667Q181 -665 173 -662ZM70 -700Q80 -699 90 -698Q100 -697 111 -697Q123 -697 135 -697Q154 -697 186 -701Q219 -706 269 -706Q316 -706 356 -692Q396 -679 425 -652Q454 -626 470 -588Q487 -550 487 -502Q487 -437 461 -390Q435 -342 392 -313Q348 -284 292 -273Q235 -263 173 -272V-191Q173 -149 174 -118Q175 -87 177 -65Q179 -42 181 -27Q184 -12 187 -2V0H70V-2Q73 -12 75 -27Q78 -42 80 -65Q82 -87 83 -118Q84 -149 84 -191V-509Q84 -550 83 -581Q82 -612 80 -635Q78 -658 75 -673Q73 -688 70 -698ZM925 -329Q925 -394 899 -424Q874 -454 830 -454Q814 -454 795 -448Q775 -441 755 -430Q734 -419 714 -404Q693 -390 675 -373L674 -309V-191Q674 -149 675 -118Q676 -87 678 -65Q680 -42 683 -27Q685 -12 688 -2V0H575V-2Q578 -12 581 -27Q584 -42 585 -65Q587 -87 588 -118Q589 -149 589 -191V-309Q589 -351 588 -382Q587 -413 585 -435Q584 -458 581 -473Q578 -488 575 -498V-500H688V-498Q684 -486 682 -467Q680 -448 677 -418Q697 -435 721 -451Q744 -468 769 -481Q794 -494 819 -502Q845 -510 870 -510Q908 -510 935 -497Q961 -483 978 -462Q995 -440 1003 -413Q1010 -385 1010 -357V-191Q1010 -149 1011 -118Q1012 -87 1014 -65Q1016 -42 1019 -27Q1021 -12 1024 -2V0H911V-2Q914 -12 917 -27Q919 -42 921 -65Q923 -87 924 -118Q925 -149 925 -191ZM1384 9Q1330 9 1282 -8Q1235 -25 1200 -58Q1165 -91 1145 -140Q1124 -188 1124 -251Q1124 -306 1143 -353Q1161 -400 1194 -435Q1227 -470 1270 -489Q1314 -509 1365 -509Q1415 -509 1458 -491Q1501 -474 1533 -441Q1564 -408 1583 -360Q1601 -311 1602 -249Q1547 -250 1492 -250Q1437 -251 1377 -251Q1335 -251 1294 -250Q1254 -250 1222 -249Q1225 -198 1238 -157Q1251 -116 1273 -87Q1296 -58 1329 -42Q1361 -27 1402 -27Q1430 -27 1456 -33Q1481 -40 1501 -52Q1522 -63 1538 -79Q1554 -95 1565 -114L1571 -111L1535 -24Q1509 -10 1472 -1Q1435 9 1384 9ZM1319 -289Q1368 -289 1417 -289Q1466 -290 1506 -291Q1502 -333 1489 -367Q1477 -401 1458 -424Q1439 -448 1413 -460Q1387 -473 1356 -473Q1328 -473 1304 -461Q1281 -448 1263 -425Q1245 -401 1235 -367Q1224 -333 1222 -290Q1244 -289 1268 -289Q1293 -289 1319 -289ZM1797 -171Q1797 -106 1823 -76Q1849 -46 1892 -46Q1908 -46 1927 -52Q1947 -59 1967 -70Q1988 -81 2009 -96Q2030 -110 2047 -127Q2048 -141 2048 -157Q2048 -173 2048 -191V-309Q2048 -351 2047 -382Q2046 -413 2044 -435Q2042 -458 2040 -473Q2037 -488 2034 -498V-500H2147V-498Q2144 -488 2142 -473Q2139 -458 2137 -435Q2135 -413 2134 -382Q2133 -351 2133 -309V-191Q2133 -149 2134 -118Q2135 -87 2137 -65Q2139 -42 2142 -27Q2144 -12 2147 -2V0H2034V-2Q2037 -14 2040 -33Q2043 -52 2045 -83Q2025 -66 2002 -49Q1978 -33 1953 -20Q1928 -6 1903 2Q1877 10 1852 10Q1814 10 1787 -3Q1761 -17 1744 -38Q1727 -60 1719 -87Q1712 -114 1712 -143V-309Q1712 -351 1711 -382Q1710 -413 1708 -435Q1706 -458 1704 -473Q1701 -488 1698 -498V-500H1811V-498Q1808 -488 1806 -473Q1803 -458 1801 -435Q1799 -413 1798 -382Q1797 -351 1797 -309ZM2617 -329Q2617 -361 2610 -385Q2604 -408 2591 -424Q2579 -439 2561 -447Q2544 -454 2522 -454Q2507 -454 2489 -448Q2471 -442 2452 -432Q2433 -422 2413 -409Q2394 -396 2377 -381Q2376 -365 2376 -347Q2376 -330 2376 -309V-191Q2376 -149 2377 -118Q2378 -87 2380 -65Q2382 -42 2384 -27Q2387 -12 2390 -2V0H2277V-2Q2280 -12 2283 -27Q2285 -42 2287 -65Q2289 -87 2290 -118Q2291 -149 2291 -191V-309Q2291 -351 2290 -382Q2289 -413 2287 -435Q2285 -458 2283 -473Q2280 -488 2277 -498V-500H2390V-498Q2386 -487 2384 -469Q2381 -452 2379 -426Q2399 -441 2421 -457Q2443 -472 2467 -483Q2491 -495 2515 -502Q2539 -510 2562 -510Q2590 -510 2611 -502Q2633 -495 2649 -482Q2665 -470 2676 -453Q2687 -436 2693 -416Q2713 -433 2737 -450Q2760 -467 2786 -480Q2811 -493 2837 -501Q2863 -510 2888 -510Q2926 -510 2953 -497Q2979 -483 2996 -462Q3013 -440 3020 -413Q3028 -385 3028 -357V-191Q3028 -149 3029 -118Q3030 -87 3032 -65Q3034 -42 3036 -27Q3039 -12 3042 -2V0H2929V-2Q2932 -12 2934 -27Q2937 -42 2939 -65Q2941 -87 2942 -118Q2943 -149 2943 -191V-329Q2943 -394 2917 -424Q2891 -454 2848 -454Q2833 -454 2814 -448Q2796 -442 2776 -432Q2757 -422 2737 -408Q2718 -395 2701 -380Q2702 -374 2702 -368Q2702 -362 2702 -357V-191Q2702 -149 2703 -118Q2704 -87 2706 -65Q2708 -42 2710 -27Q2713 -12 2716 -2V0H2603V-2Q2606 -12 2609 -27Q2611 -42 2613 -65Q2615 -87 2616 -118Q2617 -149 2617 -191ZM3144 -144Q3144 -183 3160 -211Q3176 -239 3202 -259Q3228 -279 3262 -292Q3296 -304 3332 -311Q3368 -318 3403 -321Q3438 -324 3468 -324V-349Q3468 -381 3459 -405Q3451 -428 3436 -444Q3421 -459 3399 -467Q3378 -474 3353 -474Q3335 -474 3318 -471Q3301 -468 3283 -461Q3264 -455 3244 -443Q3224 -431 3201 -413L3196 -416L3229 -485Q3245 -492 3261 -497Q3276 -501 3292 -504Q3308 -507 3325 -509Q3342 -510 3361 -510Q3412 -510 3448 -497Q3485 -485 3508 -463Q3531 -441 3542 -412Q3553 -383 3553 -350V-191Q3553 -149 3554 -118Q3555 -87 3557 -65Q3558 -42 3561 -27Q3564 -12 3567 -2V0H3459V-2Q3461 -10 3462 -20Q3464 -29 3465 -43Q3454 -34 3440 -25Q3427 -16 3409 -8Q3391 -0 3369 4Q3347 9 3322 9Q3237 9 3190 -31Q3144 -71 3144 -144ZM3468 -286Q3423 -286 3382 -281Q3341 -276 3310 -262Q3278 -247 3259 -220Q3241 -193 3241 -148Q3241 -90 3269 -60Q3298 -30 3349 -30Q3372 -30 3392 -36Q3411 -43 3426 -53Q3441 -63 3451 -75Q3461 -87 3467 -98Q3468 -117 3468 -139Q3468 -162 3468 -191Z"/></symbol></svg>'
BRAND = MARK + '<svg class="wm" aria-hidden="true"><use href="#wm"/></svg>'
FAVICON = ("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 76 52'%3E%3Crect x='5' y='5' width='66' height='42' fill='%230f0f10' "
           "stroke='%230d99ff' stroke-width='3'/%3E%3Ctext x='38' y='37' text-anchor='middle' font-family='GFS Didot,Didot,Georgia,serif' font-size='30' "
           "fill='%23e8c07a'%3E%CF%80%CE%B1%3C/text%3E%3Cg fill='%23fff' stroke='%230d99ff' stroke-width='1.5'%3E%3Crect x='1' y='1' width='9' height='9'/%3E"
           "%3Crect x='66' y='1' width='9' height='9'/%3E%3Crect x='1' y='42' width='9' height='9'/%3E%3Crect x='66' y='42' width='9' height='9'/%3E%3C/g%3E%3C/svg%3E")

e = lambda s: html.escape(str(s), quote=True)

# Each post's picture, set in type and moved by public/blog/blog.css: (background, markup). A post without one here
# gets its kicker in large letters, so a new post needs nothing.
PLATES = {
    "pneuma-for-every-church": ("leather", '<div class="pl world"><b>Lagos</b><b>London</b><b>Los Angeles</b></div>'),
    "the-words-the-translators-added": ("pale", '<div class="pl added">his tabernacle,<br><span class="cut"><i>as if it were of&nbsp;</i></span>a garden</div>'),
    "read-it-in-the-new-living": ("gold", '<div class="pl roll">' + "".join("<span>" + "".join(f"<i>{v[n]}</i>" for v in ("KJV", "BSB", "WEB", "NLT")) + "</span>" for n in range(3)) + "</div>"),
    "search-by-what-it-means": ("ink", '<div class="pl find"><span class="typed">God does not lie like men do</span><b>Numbers 23:19</b></div>'),
    "why-pneuma-runs-in-a-browser": ("pale", '<div class="pl open"><s>Install it</s><b>Open a link</b></div>'),
    "pneuma-vs-easyworship-pewbeam": ("leather", '<div class="pl race"><b>Romans 8:28</b><span class="typed">Rom 8 2</span></div>'),
    "isaiah-61-or-51": ("gold", '<div class="pl sixty"><span><i>6</i><i>5</i><i>6</i></span>1</div>'),
    "how-pneuma-hears-a-verse": ("pale", '<div class="pl hears">John<i>three sixteen</i><b>3:16</b></div>'),
    "hebrew-and-greek-in-the-verse": ("leather", '<div class="pl greek"><b>love</b><i lang="grc">ἀγαπάω</i></div>'),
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
<script type="module" src="/blog/blog.js"></script>
</head>
<body{' class="index"' if kind == "index" else ''}>
{WORDMARK}
<a class="skip" href="#main">Skip to content</a>
<nav class="top" id="nav" aria-label="Main">
  <div class="wrap row">
    <a class="brand" href="/" aria-label="Pneuma home">{BRAND}</a>
    <div class="links" id="links">
      <a href="/#how">How it works</a>
      <a href="/#features">Features</a>
      <a href="/#pricing">Pricing</a>
      <a href="/#faq">Questions</a>
      <a href="/blog/"{' aria-current="page"' if here == "blog" else ''}>Blog</a>
      <a href="{GITHUB}">GitHub</a>
    </div>
    <a class="btn go" href="/app/" aria-label="Open Pneuma">Open<span class="full"> Pneuma</span></a>
    <button class="btn menu" id="menu" aria-expanded="false" aria-controls="links">Menu</button>
  </div>
  <svg class="ribbon" id="ribbon" aria-hidden="true"><path/></svg>
</nav>
"""


FOOT = f"""<footer>
  <div class="wrap">
    <div class="f-top">
      <div><a class="brand" href="/" aria-label="Pneuma home">{BRAND}</a><p>Scripture on the screen while the sermon is still being preached.</p><a class="btn" href="/app/">Open Pneuma</a></div>
      <div><h3>Product</h3><ul><li><a href="/#how">How it works</a></li><li><a href="/#features">Features</a></li><li><a href="/#pricing">Pricing</a></li><li><a href="/#faq">Questions</a></li><li><a href="/blog/">Blog</a></li><li><a href="/blog/feed.xml">RSS feed</a></li></ul></div>
      <div><h3>Open source</h3><ul><li><a href="{GITHUB}">Source code</a></li><li><a href="/#open-source">Run it yourself</a></li><li><a href="{GITHUB}/issues">Report a problem</a></li></ul></div>
      <div><h3>Start</h3><ul><li><a href="/app/">Start free</a></li><li><a href="/app/?plan=church">Try 2 Sundays free</a></li></ul></div>
      <div><h3>Legal</h3><ul><li><a href="/privacy/">Privacy</a></li><li><a href="/terms/">Terms</a></li><li><a href="/credits/">Credits</a></li></ul></div>
    </div>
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
