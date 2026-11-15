#!/usr/bin/env python3
"""Builds data/xrefs.json: for each KJV verse, the verses it is most linked to (the Bible's own "map").

Source: OpenBible.info cross references (https://www.openbible.info/labs/cross-references/), CC-BY:
~345,000 links from the Treasury of Scripture Knowledge and others, with votes for how relevant each one is.
Usage: python3 tools/build_xrefs.py path/to/cross_references.txt

Output: { "source": …, "x": [[id, votes, id, votes, …], …] } where x[n] lists verse n's best links (n and id are
verse numbers counted through the whole KJV, Genesis 1:1 = 0), strongest first. A linked range keeps its first verse.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
ABBR = ("Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa "
        "Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor "
        "Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev").split()
KEEP = 12      # links per verse
MIN_VOTES = 2  # below this, readers didn't find the link useful

kjv = json.load(open(os.path.join(PUBLIC, "data", "kjv.json"), encoding="utf-8"))
first = []  # verse number of each chapter's first verse
n = 0
for b in kjv:
    first.append([])
    for ch in b["c"]:
        first[-1].append(n)
        n += len(ch)
TOTAL = n
book_of = {a: i for i, a in enumerate(ABBR)}


def vid(ref):
    a, c, v = ref.split("-")[0].split(".")
    b, c, v = book_of[a], int(c), int(v)
    if c > len(kjv[b]["c"]) or v > len(kjv[b]["c"][c - 1]):
        return None  # numbering the KJV doesn't have
    return first[b][c - 1] + v - 1


links = [dict() for _ in range(TOTAL)]
for line in open(sys.argv[1], encoding="utf-8"):
    parts = line.rstrip("\n").split("\t")
    if len(parts) < 3 or not parts[2].lstrip("-").isdigit():
        continue
    votes = int(parts[2])
    if votes < MIN_VOTES:
        continue
    a, b = vid(parts[0]), vid(parts[1])
    if a is None or b is None or a == b:
        continue
    links[a][b] = max(votes, links[a].get(b, 0))

out = []
for row in links:
    best = sorted(row.items(), key=lambda kv: -kv[1])[:KEEP]
    out.append([x for pair in best for x in pair])
path = os.path.join(PUBLIC, "data", "xrefs.json")
with open(path, "w", encoding="utf-8") as f:
    json.dump({"source": "OpenBible.info cross references, CC-BY (www.openbible.info)", "x": out}, f, separators=(",", ":"))
print(f"{TOTAL} verses, {sum(len(r) // 2 for r in out)} links → {path} ({os.path.getsize(path) // 1024} KB)")
