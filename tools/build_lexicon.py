#!/usr/bin/env python3
"""Builds data/lexicon.json: short numbered meanings for every Strong's number.

Source: STEPBible.org brief lexicons TBESH (Hebrew, abridged BDB) and TBESG (Greek, Abbott-Smith),
CC BY 4.0, https://github.com/STEPBible/STEPBible-Data (credit is shown on the projector card).
Usage: python3 tools/build_lexicon.py TBESH.txt TBESG.txt
"""
import html, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")
MAX_LINES, MAX_CHARS = 6, 110


def clean(s):
    s = re.sub(r"<note>.*?</note>", "", s, flags=re.S)
    s = re.sub(r"<ref=[^>]*>.*?</ref>", "", s)
    s = re.sub(r"\[in LXX[^\]]*\]", "", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"[Ͱ-Ͽἀ-῿֐-׿]+[Ͱ-Ͽἀ-῿֐-׿\s.,·'-]*", " ", s)  # Greek/Hebrew forms
    s = re.sub(r"\((?:[^()]*\b(?:cl|LXX|WM|MM|Deiss|Bl|WH|Cremer|Thayer|Field|cf|ib|Hort|Lft|Swete|ICC|VGT)\b[^()]*)\)", "", s)
    s = re.sub(r"\((?:[^()]*\b(?:Eur|Xen|Hdt|Plat|Arist|Thuc|Soph|Aesch|Hom|Pind|Polyb|Luc|Plut|Jos|Philo|Arist)\b[^()]*)\)", "", s)
    s = re.sub(r"\b(?:al\. mult\.|al\.|ib\.|cf\.|esp\.|absol\.|Ju \d+|IIIJhn\.\d+)", "", s)
    s = re.sub(r"\s+([,;:.])", r"\1", s)
    s = re.sub(r"([,;:])\s*(?=[,;:.])", "", s)
    s = re.sub(r"\(\s*\)", "", s)
    return re.sub(r"\s+", " ", s).strip(" ,;:.")


def dedupe(s):
    """'power, might, strength; ability, power; power, might' → 'power, might, strength; ability'"""
    seen, groups = set(), []
    for g in s.split("; "):
        items = [i for i in g.split(", ") if i.lower() not in seen]
        seen.update(i.lower() for i in items)
        if items:
            groups.append(", ".join(items))
    return "; ".join(groups)


def short(s):
    s = dedupe(s.strip(" ,;:."))
    if len(s) <= MAX_CHARS:
        return s
    cut = s[:MAX_CHARS].rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:") + "…"


def hebrew(meaning):
    out, name = [], ""
    m = re.search(r"§\s*([^<]+?)<br>", meaning, flags=re.I)
    if m:
        name = clean(m.group(1))  # Israel = "God prevails"
        meaning = meaning[m.end():]
    for line in re.split(r"<br\s*/?>", meaning, flags=re.I):
        line = line.strip()
        if re.match(r"^\d+[a-z]?\)", line) and not re.match(r"^\d+[a-z]\d", line):
            num, txt = line.split(")", 1)
            txt = clean(txt)
            if txt:
                out.append((num, short(txt)))
    # prefer top-level senses, then add sub-senses while there is room
    top = [x for x in out if x[0].isdigit()]
    pick = top[:MAX_LINES]
    for x in out:
        if len(pick) >= MAX_LINES:
            break
        if x not in pick:
            pick.append(x)
    order = {x: i for i, x in enumerate(out)}
    pick.sort(key=lambda x: order[x])
    lines = [f"{n}) {t}" for n, t in pick]
    if not lines:  # short entries: "verily, truly, amen, so be it"
        t = clean(re.split(r"<br\s*/?>\s*Also means", meaning, flags=re.I)[0])
        if t:
            lines = [short(t)]
    return name, lines


def bolds_or_text(seg, label=""):
    """the bold glosses of a section, else its first clause"""
    seg = re.split(r"__\([a-z]\)|__\(with\)", seg)[0] if re.search(r"<b>", re.split(r"__\([a-z]\)", seg)[0]) else seg
    b = [clean(x) for x in re.findall(r"<b>(.*?)</b>", seg, flags=re.S)]
    b = [x for x in b if len(x) > 1 and x.lower() not in ("meaning",)]
    if b:
        return "; ".join(dict.fromkeys(b))
    t = clean(re.split(r":|<ref|<BR", seg)[0])
    return t if len(t) <= 70 else ""


def greek(meaning, gloss=""):
    meaning = re.sub(r"^\s*<b>.*?</b>", "", meaning, flags=re.S)  # headword
    lines = []
    head = re.split(r"__(?:[IVX]+|\d+)\.", meaning)[0]
    hb = bolds_or_text(head) if "<b>" in head else ""
    if hb and hb.lower() != gloss.lower():
        lines.append(short(hb))
    # big sections that carry their own glosses (kai: "II. Adjunctive, also, even, still"; logos: "the Divine Word")
    extras = []
    roman = re.split(r"__([IVX]+)\.", meaning)
    for i in range(1, len(roman) - 1, 2):
        own = re.split(r"__\d+\.", roman[i + 1])[0]
        gl = bolds_or_text(own) if "<b>" in own else ""
        if gl:
            label = clean(re.split(r"<b>|<BR|__|:", own)[0]).rstrip(",")
            extras.append(short(f"{label}: {gl}" if label and gl.lower() not in label.lower() else gl))
    parts = re.split(r"__(\d+)\.", meaning)
    senses = []
    for i in range(1, len(parts) - 1, 2):
        seg = parts[i + 1]
        txt = bolds_or_text(seg)
        subs = re.split(r"__\(([a-z])\)", seg)
        if len(subs) > 2 and len(txt) < 40:  # "Of men's love: (a) to one another, (b) to God"
            extra = [clean(re.split(r"<ref|:", subs[j + 1])[0]) for j in range(1, len(subs) - 1, 2)][:3]
            extra = [e for e in extra if e and len(e) < 45]
            if extra:
                txt = f"{txt}: " + ", ".join(extra)
        if txt:
            senses.append(f"{parts[i]}) {short(txt)}")
    room = MAX_LINES - len(lines) - len(extras)
    lines += senses[:max(room, 2)] + [f"• {e}" for e in extras]
    if not lines:
        t = clean(re.split(r"<ref", meaning)[0])
        if t:
            lines.append(short(t))
    return "", lines[:MAX_LINES]


def load(path, parse):
    out = {}
    with open(path, encoding="utf-8-sig") as f:
        for row in f:
            c = row.rstrip("\n").split("\t")
            if len(c) < 8 or not re.match(r"^[HG]\d{4}[A-Za-z]?$", c[0]):
                continue
            sid = c[0][0] + str(int(c[0][1:5]))
            exact = c[1].strip() == f"{c[0]} =" and len(c[0]) == 5
            if sid in out and not exact:
                continue  # keep the plain entry over its variants (H0001G, H0001H…)
            name, lines = parse(c[7], c[6]) if parse is greek else parse(c[7])
            if lines or name:
                out[sid] = {"g": c[6], **({"n": name} if name else {}), "m": lines}
    return out


if __name__ == "__main__":
    lex = {**load(sys.argv[1], hebrew), **load(sys.argv[2], greek)}
    with open(os.path.join(PUBLIC, "data", "strongs.json"), encoding="utf-8") as f:
        known = json.load(f)
    lex = {k: v for k, v in lex.items() if k in known}
    with open(os.path.join(PUBLIC, "data", "lexicon.json"), "w", encoding="utf-8") as f:
        json.dump(lex, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(lex)} entries ({sum(k[0] == 'H' for k in lex)} Hebrew, {sum(k[0] == 'G' for k in lex)} Greek)")
