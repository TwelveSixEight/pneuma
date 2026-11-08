#!/usr/bin/env python3
"""Builds data/tags.json: the Strong's number behind each word of the KJV text in data/kjv.json.

Source: eBible.org "eng-kjv2006" USFM (KJV 1769 with Strong's numbers, Public Domain, from CrossWire).
Usage: python3 tools/build_tags.py path/to/usfm_folder

Output: tags[book][chapter][verse] = "1063,2316,3779,25,,2889,…": one entry per word of our verse text
(split like tools/js: letters and apostrophes), the Strong's number (H in the Old Testament, G in the New),
empty when the word has no tag ("the", "of" in most places). A phrase ("only begotten") tags each of its words.
"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
WORD = re.compile(r"[A-Za-z]+(?:['’][A-Za-z]+)*")
TAG = re.compile(r'\\\+?w ([^|\\]*)\|strong="([HG])(\d+)[a-zA-Z]?"\\\+?w\*')


def norm(w):
    return w.lower().replace("’", "").replace("'", "")


def parse_book(path):
    text = open(path, encoding="utf-8").read()
    text = re.sub(r"\\f .*?\\f\*", " ", text, flags=re.S)          # footnotes
    text = re.sub(r"\\(?:d|s1|mt1|h|toc\d|id)\b[^\n]*", " ", text)  # titles, headings
    chapters = {}
    for cm in re.finditer(r"\\c (\d+)(.*?)(?=\\c \d+|\Z)", text, flags=re.S):
        verses = {}
        for vm in re.finditer(r"\\v (\d+) (.*?)(?=\\v \d+ |\Z)", cm.group(2), flags=re.S):
            body = re.sub(r"\\\+?(?:wj|add|nd|qs|p|q\d|b|m)\*?", " ", vm.group(2)).replace("¶", " ")
            words, pos = [], 0
            for t in TAG.finditer(body):
                for w in WORD.findall(body[pos:t.start()]):
                    words.append((norm(w), ""))
                for w in WORD.findall(t.group(1)):
                    words.append((norm(w), str(int(t.group(3)))))
                pos = t.end()
            for w in WORD.findall(body[pos:]):
                words.append((norm(w), ""))
            verses[int(vm.group(1))] = words
        chapters[int(cm.group(1))] = verses
    return chapters


def align(ours, tagged):
    """our verse words → Strong's numbers, walking both lists in order (small differences skipped)"""
    out, j, hits = [], 0, 0
    for w in ours:
        w = norm(w)
        found = next((k for k in range(j, min(j + 4, len(tagged))) if tagged[k][0] == w), None)
        if found is None:
            out.append("")
            continue
        out.append(tagged[found][1])
        hits += 1
        j = found + 1
    return out, hits


if __name__ == "__main__":
    kjv = json.load(open(os.path.join(PUBLIC, "data", "kjv.json"), encoding="utf-8"))
    files = sorted(f for f in glob.glob(os.path.join(sys.argv[1], "*.usfm")) if re.match(r"\d\d-", os.path.basename(f)))
    assert len(files) == 66, f"expected 66 books, found {len(files)}"
    tags, total, matched, tagged_words = [], 0, 0, 0
    for b, path in enumerate(files):
        src = parse_book(path)
        book = []
        for c, verses in enumerate(kjv[b]["c"], start=1):
            ch = []
            for v, text in enumerate(verses, start=1):
                ours = WORD.findall(text)
                nums, hits = align(ours, src.get(c, {}).get(v, []))
                total += len(ours)
                matched += hits
                tagged_words += sum(1 for n in nums if n)
                ch.append(",".join(nums).rstrip(","))
            book.append(ch)
        tags.append(book)
    with open(os.path.join(PUBLIC, "data", "tags.json"), "w", encoding="utf-8") as f:
        json.dump(tags, f, separators=(",", ":"))
    print(f"{total} words, {matched} lined up ({100 * matched / total:.1f}%), {tagged_words} carry a Strong's number")
