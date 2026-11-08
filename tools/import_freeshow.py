#!/usr/bin/env python3
"""Imports FreeShow shows (.show files) into media/songs.json for Pneuma.

Usage: python3 tools/import_freeshow.py ~/Downloads/FreeShow/Shows
Each show becomes { name, category, parts: [{ group, lines: [...] }] } in the show's layout order.
"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")


def slide_lines(slide):
    lines = []
    for item in slide.get("items", []):
        for line in item.get("lines", []) or []:
            text = "".join(t.get("value", "") for t in line.get("text", []) or [])
            text = re.sub(r"<[^>]+>", "", text).replace("&nbsp;", " ").strip()
            lines.append(text)
    # drop blank lines at the ends, keep single blank lines in the middle as spacing
    while lines and not lines[0]: lines.pop(0)
    while lines and not lines[-1]: lines.pop()
    out = []
    for l in lines:
        if l or (out and out[-1]):
            out.append(l)
    return out


def convert(path):
    sid, show = json.load(open(path, encoding="utf-8"))
    layouts = show.get("layouts", {})
    active = (show.get("settings") or {}).get("activeLayout")
    layout = layouts.get(active) or (next(iter(layouts.values())) if layouts else {"slides": []})
    parts = []
    for ref in layout.get("slides", []):
        if ref.get("disabled"):
            continue
        ids = [ref.get("id")] + list((show["slides"].get(ref.get("id")) or {}).get("children", []) or [])
        for i in ids:
            slide = show["slides"].get(i)
            if not slide:
                continue
            lines = slide_lines(slide)
            if lines:
                parts.append({"group": slide.get("group") or "", "lines": lines})
    return {"name": show.get("name") or os.path.basename(path)[:-5], "category": show.get("category") or "", "parts": parts}


if __name__ == "__main__":
    shows = [convert(p) for p in sorted(glob.glob(os.path.join(sys.argv[1], "*.show")))]
    os.makedirs(os.path.join(PUBLIC, "media"), exist_ok=True)
    with open(os.path.join(PUBLIC, "media", "songs.json"), "w", encoding="utf-8") as f:
        json.dump(shows, f, ensure_ascii=False, indent=1)
    for s in shows:
        print(f"{s['name']:32} {s['category']:13} {len(s['parts'])} parts  | " + " / ".join(" ".join(p["lines"])[:40] for p in s["parts"][:2]))
