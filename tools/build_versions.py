#!/usr/bin/env python3
"""Builds data/versions/bsb.json and web.json in the same shape as data/kjv.json ([{n, c: [[verse, ...], ...]}]).

Sources (both public domain):
  BSB  Berean Standard Bible       https://bereanbible.com/bsb.txt
  WEB  World English Bible         https://ebible.org/Scriptures/engwebp_vpl.zip (engwebp_vpl.txt)
Usage: python3 tools/build_versions.py bsb.txt engwebp_vpl.txt
Both files list the 66 books in canonical order, so books are matched by order; verses map onto the KJV's
chapter/verse layout (a verse a version leaves out stays "").
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")


def build(rows, name, abbr):
    kjv = json.load(open(os.path.join(PUBLIC, "data", "kjv.json"), encoding="utf-8"))
    out = [{"n": b["n"], "c": [[""] * len(ch) for ch in b["c"]]} for b in kjv]
    order, filled, extra = [], 0, 0
    for book, c, v, text in rows:
        if book not in order:
            order.append(book)
        b = order.index(book)
        if b >= 66:
            continue
        chs = out[b]["c"]
        if c <= len(chs) and v <= len(chs[c - 1]):
            chs[c - 1][v - 1] = re.sub(r"\s+", " ", text).strip()
            filled += 1
        else:
            extra += 1  # versification differs from the KJV (rare): skipped
    total = sum(len(ch) for b in out for ch in b["c"])
    path = os.path.join(PUBLIC, "data", "versions", f"{abbr.lower()}.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"abbr": abbr, "name": name, "books": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{abbr}: {len(order)} books, {filled}/{total} KJV verse slots filled, {extra} extra verses skipped")


def bsb(path):
    for line in open(path, encoding="utf-8-sig"):
        m = re.match(r"^(.+?) (\d+):(\d+)\t(.*)$", line.rstrip("\r\n"))
        if m:
            yield m.group(1), int(m.group(2)), int(m.group(3)), m.group(4)


def web(path):
    for line in open(path, encoding="utf-8-sig"):
        m = re.match(r"^(\w{3}) (\d+):(\d+) (.*)$", line.rstrip("\r\n"))
        if m:
            yield m.group(1), int(m.group(2)), int(m.group(3)), m.group(4)


if __name__ == "__main__":
    build(bsb(sys.argv[1]), "Berean Standard Bible", "BSB")
    build(web(sys.argv[2]), "World English Bible", "WEB")
