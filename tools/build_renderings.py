#!/usr/bin/env python3
"""Builds data/renderings.json: how the KJV actually translates each Hebrew/Greek word, most used first.

Counts the English words behind every Strong's number in data/tags.json + data/kjv.json, so G2532 (kai) gives
"and, also, even, both, then, …" in the order the KJV uses them. The projector shows a few under the word.
Usage: python3 tools/build_renderings.py      (run again after rebuilding tags.json)

Output: { "G2532": [["and", 8000], ["also", 500], …], … }, at most 8 per word, used at least twice (or once if rare).
"""
import json, os, re
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
WORD = re.compile(r"[A-Za-z]+(?:['’][A-Za-z]+)*")  # same split as tools/build_tags.py and js/bible.js
# a phrase tag often swallows these ("the world", "shall come"): trim them off the ends of multi-word phrases
EDGE = set("the a an of to and unto his her their its it that which shall will be is was were he she they them him "
           "me my thy thee thou ye you your our us we i in on with by for from as did do doth hath have had not".split())

def main():
    kjv = json.load(open(os.path.join(PUBLIC, "data/kjv.json"), encoding="utf-8"))
    tags = json.load(open(os.path.join(PUBLIC, "data/tags.json"), encoding="utf-8"))
    counts = defaultdict(Counter)
    for b, book in enumerate(kjv):
        L = "H" if b < 39 else "G"
        for c, chapter in enumerate(book["c"]):
            for v, text in enumerate(chapter):
                try:
                    nums = tags[b][c][v].split(",")
                except (IndexError, TypeError, AttributeError):
                    continue
                words = [w.lower().replace("’", "'") for w in WORD.findall(text)]
                i = 0
                while i < len(words):
                    n = nums[i] if i < len(nums) else ""
                    j = i + 1
                    while j < len(words) and j < len(nums) and nums[j] == n:
                        j += 1  # consecutive words with the same number are one phrase
                    if n:
                        group = words[i:j]
                        while len(group) > 1 and group[0] in EDGE:
                            group = group[1:]
                        while len(group) > 1 and group[-1] in EDGE:
                            group = group[:-1]
                        if len(group) <= 3:
                            counts[L + n][" ".join(group)] += 1
                    i = j
    out = {}
    for sid, cnt in counts.items():
        total = sum(cnt.values())
        keep = [[w, k] for w, k in cnt.most_common(8) if k >= 2 or total < 6]
        if keep:
            out[sid] = keep
    path = os.path.join(PUBLIC, "data/renderings.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} words → {path} ({os.path.getsize(path) // 1024} KB)")

if __name__ == "__main__":
    main()
