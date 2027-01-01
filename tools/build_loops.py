#!/usr/bin/env python3
"""Draws Pneuma's own moving backgrounds (public/loops/<name>.mp4 and a still <name>.jpg). Needs numpy and ffmpeg.

    python3 tools/build_loops.py            every loop, several at a time
    python3 tools/build_loops.py embers     just one

Each is drawn from scratch here (nobody else's footage, so no licence to follow). Everything moves on whole cycles of
the loop's length, so the last frame runs into the first without a jump. Frames are drawn small and in 16-bit colour,
then scaled up: these are soft pictures, and that keeps them smooth and the files small.
"""
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "loops")
W, H, FPS, SECONDS = 480, 270, 30, 12
N = FPS * SECONDS
TAU = 2 * np.pi
X, Y = np.meshgrid(np.linspace(0, 16 / 9, W, dtype=np.float32), np.linspace(0, 1, H, dtype=np.float32))


def rgb(h):
    return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)], dtype=np.float32)


def mix(a, b, k):
    return a + (b - a) * k[..., None]


def ramp(k, *stops):
    """k in 0..1 → a colour between evenly spaced stops"""
    k = np.clip(k, 0, 1) * (len(stops) - 1)
    out = np.zeros((H, W, 3), dtype=np.float32)
    for i, c in enumerate(stops):
        out += np.clip(1 - np.abs(k - i), 0, 1)[..., None] * rgb(c)
    return out


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def flow(t, scale=1.0, seed=0, n=5):
    """a slow cloudy field, 0..1: waves of several directions, each pushing the next out of line"""
    r = np.random.default_rng(seed)
    x, y = X * scale, Y * scale
    v = np.zeros_like(X)
    for i in range(n):
        a, f, turns, ph = r.uniform(0, TAU), 1.3 * 1.55 ** i, r.choice([-1, 1]), r.uniform(0, TAU)
        d = np.sin((x * np.cos(a) + y * np.sin(a)) * f * 2.2 + ph + turns * TAU * t)
        e = np.cos((y * np.cos(a) - x * np.sin(a)) * f * 2.2 + ph - turns * TAU * t)
        x, y = x + 0.22 * d / (i + 1), y + 0.22 * e / (i + 1)
        v += d / 1.35 ** i
    return np.clip(0.5 + v / 5.2, 0, 1)


def motes(t, count, seed, size, rise=1, sway=0.03, twinkle=1, soft=2.0):
    """points of light drifting up (rise: whole trips per loop), swaying and twinkling"""
    r = np.random.default_rng(seed)
    out = np.zeros((H, W), dtype=np.float32)
    x0, y0 = r.uniform(-0.05, 1.83, count), r.uniform(0, 1.2, count)
    sz, ph, br = r.uniform(*size, count), r.uniform(0, TAU, count), r.uniform(0.25, 1, count)
    for i in range(count):
        px = x0[i] + sway * np.sin(TAU * t + ph[i])
        py = (y0[i] - 1.2 * rise * t) % 1.2 - 0.1
        glow = br[i] * (0.62 + 0.38 * np.sin(TAU * (twinkle + i % 2) * t + ph[i] * 3))
        rad = sz[i] * 3.2
        a, b = int((px - rad) * H), int((px + rad) * H) + 1
        c, d = int((py - rad) * H), int((py + rad) * H) + 1
        a, c, b, d = max(a, 0), max(c, 0), min(b, W), min(d, H)
        if a >= b or c >= d:
            continue
        q = np.sqrt((X[c:d, a:b] - px) ** 2 + (Y[c:d, a:b] - py) ** 2) / sz[i]
        out[c:d, a:b] += glow * np.exp(-q ** soft)
    return out


def rays(t, cx, cy, n, seed):
    r = np.random.default_rng(seed)
    a = np.arctan2(X - cx, Y - cy)
    v = np.zeros_like(X)
    for i in range(n):
        v += np.sin(a * r.integers(5, 26) + r.uniform(0, TAU) + r.choice([-1, 1]) * TAU * t) * r.uniform(0.4, 1)
    return np.clip(0.5 + v / n, 0, 1) ** 1.6, np.sqrt((X - cx) ** 2 + (Y - cy) ** 2)


def vignette(k=0.5):
    return (1 - k * smooth(0.45, 1.15, np.sqrt((X - 8 / 9) ** 2 * 0.72 + (Y - 0.5) ** 2 * 1.5)))[..., None]


def gold_dust(t):
    base = ramp(flow(t, 0.7, 3) * (1 - 0.45 * Y), "#070504", "#2a1a0a", "#5a3a14")
    d = motes(t, 46, 1, (0.006, 0.018)) * 0.75 + motes(t, 16, 2, (0.03, 0.07), sway=0.05, soft=4) * 0.16
    return (base + d[..., None] * rgb("#ffcf7a")) * vignette()


def embers(t):
    heat = np.clip(1.15 * Y ** 2.2 + 0.25 * (flow(t, 1.1, 8) - 0.5), 0, 1)
    d = motes(t, 70, 5, (0.003, 0.010), rise=1, sway=0.05, twinkle=3)
    return (ramp(heat, "#050303", "#2a0a05", "#7a2408") + d[..., None] * rgb("#ff8a3c") * 1.2) * vignette(0.35)


def deep_water(t):
    c = np.ones_like(X)
    for i in range(1, 5):
        c *= 0.62 + 0.38 * np.sin(X * (3.1 + i * 1.7) * (1 if i % 2 else -1) + Y * (4.3 + i) + 2.1 * flow(t, 1.4, 20 + i) * 3 + TAU * t * (1 if i % 2 else -1))
    web = np.clip(c, 0, 1) ** 0.8
    return (ramp(0.75 - 0.6 * Y + 0.25 * (flow(t, 0.8, 4) - 0.5), "#02121c", "#05344a", "#0d6b86") + (web * (1.05 - 0.7 * Y))[..., None] * rgb("#8fe6f2") * 0.42) * vignette()


def aurora(t):
    sky = ramp(1 - Y, "#02040a", "#050b1c", "#081634")
    for i, (c, y0) in enumerate((("#2fe6a4", 0.52), ("#3aa0ff", 0.42), ("#9a5cff", 0.34))):
        edge = y0 + 0.09 * np.sin(X * (2.2 + i) + TAU * t + i * 2) + 0.05 * np.sin(X * (5.1 - i) - TAU * t + i)
        up = edge - Y
        curtain = np.where(up > 0, np.exp(-up * 4.6), np.exp(up * 26))
        folds = 0.55 + 0.45 * np.sin(X * (17 + 5 * i) + 2.4 * np.sin(X * 4 + TAU * t) + i)
        sky = sky + (curtain * (0.45 + 0.55 * folds) * 0.5)[..., None] * rgb(c)
    return (sky + motes(0, 60, 9, (0.0022, 0.004), rise=0)[..., None] * 0.35) * vignette(0.3)


def light_from_above(t):
    v, dist = rays(t, 8 / 9, -0.25, 9, 12)
    glow = np.exp(-dist * 1.55)
    k = glow * 1.15 + v * np.exp(-dist * 1.25) * 0.75
    d = motes(t, 34, 14, (0.003, 0.009), rise=1) * 0.4 * (1 - 0.6 * Y)
    return ramp(k, "#07080d", "#3a2c18", "#c89a4e", "#fff0c8") * 0.9 + d[..., None] * rgb("#ffe7b0")


def sunrise(t):
    dist = np.sqrt((X - 8 / 9) ** 2 * 0.55 + (Y - 0.86) ** 2)
    k = np.clip(1.08 - dist * 1.25 + 0.16 * (flow(t, 0.9, 31) - 0.5) + 0.02 * np.sin(TAU * t), 0, 1)
    sky = ramp(k, "#0c1230", "#3b2453", "#a2475a", "#f08a4b", "#ffd999")
    hill = Y > 0.84 + 0.035 * np.sin(X * 3.1 + 0.6) + 0.018 * np.sin(X * 7.3)
    soft = smooth(0, 1, hill.astype(np.float32))
    return mix(sky, rgb("#0d0a18") * np.ones_like(sky), soft * 0.94)


def stars(t):
    neb = flow(t, 0.9, 41) * flow(-t, 1.3, 43)
    sky = ramp(neb * 1.5, "#02030a", "#0a1030", "#2c2260", "#5b3f8c")
    s = motes(t, 190, 44, (0.0018, 0.0042), rise=0, sway=0.0, twinkle=2, soft=1.4) + motes(t, 9, 45, (0.006, 0.010), rise=0, sway=0, twinkle=1, soft=1.1) * 0.9
    return (sky + np.clip(s, 0, 1.4)[..., None] * rgb("#dfe8ff")) * vignette(0.4)


def silk(t, seed, *cols):
    f = flow(t, 0.75, seed)
    folds = 0.5 + 0.5 * np.sin(f * 11 + X * 2.4 - Y * 3.2)
    return ramp(folds * 0.72 + 0.28 * f, *cols) * vignette(0.55)


def linen(t):
    f = flow(t, 0.6, 61)
    return ramp(0.5 + 0.5 * np.sin(f * 7 + X * 1.6 + Y * 2.2), "#e6dfd2", "#f3eee4", "#fdfbf6")


def pasture(t):
    k = np.clip(flow(t, 0.7, 71) * 0.8 + 0.35 * (1 - Y), 0, 1)
    d = motes(t, 18, 72, (0.03, 0.085), sway=0.06, soft=3.5) * 0.17
    return (ramp(k, "#04120c", "#0e3a26", "#3d7a43", "#a9b85f") * 0.85 + d[..., None] * rgb("#e6ffb0")) * vignette()


LOOPS = {
    "gold-dust": gold_dust, "light-from-above": light_from_above, "sunrise": sunrise, "deep-water": deep_water,
    "aurora": aurora, "stars": stars, "embers": embers, "pasture": pasture,
    "crimson-silk": lambda t: silk(t, 51, "#0c0204", "#3d0610", "#8a1526", "#c03a42"),
    "royal-silk": lambda t: silk(t, 54, "#05030f", "#1d1147", "#4a2a94", "#8a63d2"),
    "midnight-silk": lambda t: silk(t, 57, "#02040a", "#08162e", "#123a66", "#2f6da3"),
    "linen": linen,
}


def build(name):  # a keyframe every half second (-g): a TV that jumps to a moment shows it at once
    draw, mp4 = LOOPS[name], os.path.join(OUT, name + ".mp4")
    ff = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
         "-vf", "scale=1920:1080:flags=bicubic,noise=alls=3:allf=t,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "25",
         "-maxrate", "3500k", "-bufsize", "7000k", "-g", "15", "-threads", "2", "-movflags", "+faststart", "-an", mp4], stdin=subprocess.PIPE)
    for i in range(N):
        ff.stdin.write((np.clip(draw(i / N), 0, 1) * 65535).astype("<u2").tobytes())
    ff.stdin.close()
    if ff.wait():
        raise RuntimeError(f"ffmpeg failed on {name}")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "3", "-i", mp4, "-frames:v", "1", "-vf", "scale=960:-1", "-q:v", "4", mp4[:-4] + ".jpg"], check=True)
    return f"{name}: {os.path.getsize(mp4) / 1e6:.1f} MB"


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or list(LOOPS)
    if len(names) == 1:
        print(build(names[0]))
    else:  # one process each, leaving half the computer free
        with ThreadPoolExecutor(max(1, (os.cpu_count() or 4) // 4)) as pool:
            for r in pool.map(lambda n: subprocess.run([sys.executable, __file__, n], capture_output=True, text=True), names):
                print((r.stdout or r.stderr).strip(), flush=True)
