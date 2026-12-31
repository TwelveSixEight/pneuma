#!/usr/bin/env python3
"""Turn a session recorded by tools/demo/record.js into public/demo/sermon.json, which public/demo.html plays.

    python3 tools/demo/build.py recording.json public/demo/sermon.mp3 92

Nothing in it is written by hand: the words are what Pneuma heard and every verse went up when it says. Only the
church's name and logo and the clock on the paragraphs are the demo's own.

ev:    [seconds, region, index, how many go, [what comes, as HTML]]  (regions: record.js)
show:  [seconds, what the projector was sent]
level: how loud he is, ten times a second, for the wave in the listening button
"""
import array
import json
import math
import pathlib
import re
import subprocess
import sys

src, clip, end = sys.argv[1], sys.argv[2], float(sys.argv[3])
r = json.loads(pathlib.Path(src).read_text())
if isinstance(r, str):
    r = json.loads(r)
ev = [e[:5] for e in r['ev'] if e[0] <= end]
for e in ev:
    if isinstance(e[4], list):
        e[4] = [re.sub(r'data-t="\d+:', 'data-t="10:', h) for h in e[4]]
show = []
for t, p in r['show']:
    if t <= end:
        p = {k: v for k, v in p.items() if k not in ('brand', 'theme', 'font')}
        show.append([t, p])
pcm = array.array('h', subprocess.run(['ffmpeg', '-v', 'error', '-i', clip, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], stdout=subprocess.PIPE, check=True).stdout)
rms = [math.sqrt(sum(x * x for x in pcm[i:i + 1600]) / 1600) / 32768 for i in range(0, len(pcm) - 1600, 1600)]
top = sorted(rms)[int(len(rms) * .97)]
out = {'length': round(len(pcm) / 16000, 2), 'ev': ev, 'show': show, 'level': [round(min(1, x / top), 2) for x in rms]}
path = pathlib.Path(__file__).parents[2] / 'public/demo/sermon.json'
path.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
print(f'{path}: {len(ev)} changes, {len(show)} slides, {path.stat().st_size // 1024} KB')
