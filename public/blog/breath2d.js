// The wind of letters for browsers without WebGL (graphics acceleration off, an old graphics driver). The same stream,
// the same shapes and the same journeys between them as the shader in landing.html and blog.js, written straight into
// the pixels of a plain canvas (about three times quicker than drawImage) with fewer, slightly larger letters. Loaded only when WebGL isn't there.
export function Breath2D(cv, { rgb = [10, 110, 189], n: count = 0, fine = 1, least = 0 } = {}) {
  const RGB = rgb[2] << 16 | rgb[1] << 8 | rgb[0]; // in the order the pixels are stored
  const q = cv.getContext('2d'); if (!q) return null;
  const small = innerWidth < 901, N = count || (small ? 1400 : 2800), C = 8;
  let sd = 9; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  const r = Array.from({ length: N * 4 }, rnd), glyph = Array.from({ length: N }, () => Math.floor(rnd() * C * C));
  // the letters at a few sizes, as plain coverage (0-255): each is drawn from the nearest size, so it stays crisp
  const L = 'eeeeetttaaaoooohhhnnnsssiiirrddllluummwwyyffggbbckpvATGLIJPSαγπη', sheets = [12, 18, 26, 40, 80].map(Z => {
    const at = document.createElement('canvas'); at.width = at.height = C * Z; const g = at.getContext('2d'); g.textAlign = 'center'; g.fillStyle = '#000';
    for (let i = 0; i < C * C; i++) { g.font = `${i % 3 ? '' : 'italic '}700 ${Z * .8}px 'Marcellus', Georgia, serif`; g.fillText(L[i % L.length], (i % C + .5) * Z, (Math.floor(i / C) + .7) * Z); }
    const w = C * Z, d = g.getImageData(0, 0, w, w).data, ink = new Uint8Array(w * w); for (let i = 0; i < ink.length; i++) ink[i] = d[i * 4 + 3];
    // where the ink is in each cell, measured from its middle (centre x, y and half width, height): the empty space around a letter is never visited
    const at4 = new Float32Array(C * C * 4); for (let k = 0; k < C * C; k++) { const p = Math.floor(k / C) * Z * w + k % C * Z; let l = Z, t = Z, r = 0, b = 0; for (let y = 0; y < Z; y++) for (let x = 0; x < Z; x++) if (ink[p + y * w + x]) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); } at4.set([(l + r) / 2 - Z / 2 + .5, (t + b) / 2 - Z / 2 + .5, (r - l) / 2 + 1, (b - t) / 2 + 1], k * 4); }
    return { ink, at4, Z, w };
  });
  const order = Array.from({ length: N }, (_, i) => i); for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let W = 1, H = 1, D = 1, PW = 1, PH = 1, im = null, px = null, wasTop = 0, wasBot = -1, shapes = [], live = N, gap = 16, before = 0; const LEAST = least || Math.min(N, small ? 600 : 1000);
  const { sin, cos, PI, min, max, hypot } = Math, cl = x => min(1, max(0, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  function fill(paint) { // spread every letter evenly over whatever is painted
    const s = min(1, 1100 / W), c = document.createElement('canvas'); c.width = W * s; c.height = H * s;
    const p = c.getContext('2d', { willReadFrequently: true }); p.scale(s, s); p.fillStyle = '#000'; paint(p);
    const d = p.getImageData(0, 0, c.width, c.height).data, on = []; for (let i = 3, n = 0; i < d.length; i += 4, n++) if (d[i] > 120) on.push(n);
    const out = new Float32Array(N * 2);
    if (on.length) for (let i = 0; i < N; i++) { const n = on[min(on.length - 1, Math.floor((i + rnd()) * on.length / N))], o = order[i]; out[o * 2] = (n % c.width + rnd()) / s; out[o * 2 + 1] = (Math.floor(n / c.width) + rnd()) / s; }
    return { p: out, z: Math.sqrt(on.length / s / s / N) * 2.5 };
  }
  return {
    size(w, h, list) { W = w; H = h; D = min(devicePixelRatio || 1, 1.25); PW = cv.width = Math.round(w * D); PH = cv.height = Math.round(h * D); im = q.createImageData(PW, PH); px = new Uint32Array(im.data.buffer); wasTop = 0; wasBot = -1; shapes = list.map(f => f ? fill(p => f(p, w, h)) : null); },
    draw(i, j, K, T, m, o = {}) {
      const A = shapes[i], B = shapes[j], sa = A ? 1 : 0, sb = B ? 1 : 0, mode = o.mode || 0, off = o.off || 0, al = o.al ?? 1, dim = small ? .85 : 1, soft = o.soft || (small ? 40 : 120);
      const z = o.zone || [0, 0, W, H], cx = z[0] + z[2] / 2, cy = z[1] + z[3] / 2, Q = o.keep || [-999, -999, -998, -998];
      // smooth before dense: when frames come late, a few letters at a time drop out and the rest grow to fill the shape
      const now = performance.now(), g = now - before; before = now; if (g < 120 && !o.steady) gap += (g - gap) * .08; if (gap > 21 && live > LEAST) live = max(LEAST, live - live * .012);
      const M = Math.round(live), full = min(1.45, Math.sqrt(N / M));
      px.fill(0, wasTop * PW, (wasBot + 1) * PW); let top0 = PH, bot0 = -1; // only the rows with letters on them are cleared and repainted
      for (let n = 0; n < M; n++) {
        const a = r[n * 4], b = r[n * 4 + 1], c = r[n * 4 + 2], d = r[n * 4 + 3];
        // where it is in the wind
        const u = (a + T * .011 * (.55 + .9 * b)) % 1, arc = sin(PI * u), big = b >= .985 ? 1 : 0;
        const sx = (u * 1.36 - .18) * W + sin(d * 40 + T * .3) * W * .012;
        const sy = H * (.36 + .56 * Math.pow(max(0, arc), .8) - .06 * u * u * (3 - 2 * u)) + sin(u * 7 - T * .22 + d * .7) * H * .075 + sin(u * 17 + T * .31 + c * 6) * H * .018 + (c + d - 1) * H * (.24 - .09 * arc);
        const ss = mix(12, 25, b * b) + big * 46, q0 = b >= .4 || fine < 1 ? (1.25 + .55 * d) * full * fine : 0; // fine: every letter shows, and smaller, for a crisper word
        // and on its way between two shapes
        let k = cl(K * 1.55 - c * .55); k = k * k * (3 - 2 * k);
        let x = mix(A ? A.p[n * 2] : sx, B ? B.p[n * 2] : sx, k), y = mix(A ? A.p[n * 2 + 1] : sy, B ? B.p[n * 2 + 1] : sy, k), s = mix(A ? A.z * q0 : ss, B ? B.z * q0 : ss, k);
        const w = sin(k * PI);
        if (w > .0001) {
          if (mode < .5) { x += w * (d - .42) * W * .34; y += w * sin(a * 31) * .16 * H; }
          else if (mode < 1.5) { x -= w * (.25 + .5 * d) * W * .42; y += w * sin(a * 9 + k * 5) * z[3] * .34; }
          else if (mode < 2.5) { const an = w * (2.2 + 2 * d), cs = cos(an), sn = sin(an), e = 1 + w * .28, vx = x - cx, vy = y - cy; x = cx + (cs * vx - sn * vy) * e; y = cy + (sn * vx + cs * vy) * e * (1 - w * .35); }
          else { const vx = a - .499, vy = b - .499, l = hypot(vx, vy) || 1, e = .25 + .75 * d; x = mix(x, cx + vx / l * z[2] * .5 * e, w * .85); y = mix(y, cy + vy / l * z[3] * .42 * e, w * .85); }
          s += w * 5;
        }
        if (s < 1) continue;
        const h = mix(sa, sb, k), br = h * (1 - w) * .012 * sin(T * 1.1);
        x += sin(T * .9 + a * 50) * .9 * h; y += cos(T * .8 + b * 50) * .9 * h; x += (x - cx) * br; y += (y - cy) * br;
        if (m[2]) { const dx = x - m[0], dy = y - m[1], l = hypot(dx, dy); if (l < m[2]) { const e = smooth(m[2], 0, l), f = e * e * m[2] * .55 / (l || 1); x += dx * f; y += dy * f; } } // it parts around the pointer
        y += off;
        if (x < -40 || x > W + 40 || y < -40 || y > H + 40) continue;
        const kx = x - min(Q[2], max(Q[0], x)), ky = y - min(Q[3], max(Q[1], y)); // and keeps clear of the words
        const v = mix((big ? .16 : .5 + .5 * d) * dim, 1, h) * smooth(2, soft, hypot(kx, ky) + (d - .5) * soft * .5) * al;
        if (v < .02) continue;
        const an = (d - .5) * mix(1.5, .5, h) + (1 - h) * (sin(T * .4 + a * 20) * .35 - .35) + w * (b - .5) * 5, S = s / 1.35 * D, cs = cos(an), sn = sin(an), l = glyph[n], { ink, at4, Z, w: sw } = sheets.find(e => e.Z >= S * .92) || sheets[4];
        // turned and placed between pixels, so slow letters glide instead of ticking along
        const X = x * D, Y = y * D, e = Z / S, ac = Math.abs(cs), as = Math.abs(sn), ox = at4[l * 4], oy = at4[l * 4 + 1], hw = at4[l * 4 + 2], hh = at4[l * 4 + 3], X1 = X + (cs * ox + sn * oy) / e, Y1 = Y + (cs * oy - sn * ox) / e, RX = (ac * hw + as * hh) / e, RY = (as * hw + ac * hh) / e;
        const x0 = max(0, Math.ceil(X1 - RX)), x1 = min(PW - 1, Math.floor(X1 + RX)), y0 = max(0, Math.ceil(Y1 - RY)), y1 = min(PH - 1, Math.floor(Y1 + RY)); if (y0 < top0) top0 = y0; if (y1 > bot0) bot0 = y1;
        const ux = cs * e, uy = -sn * e, vx = sn * e, vy = cs * e, base = Math.floor(l / C) * Z * sw + l % C * Z, half = Z / 2 - .5, last = Z - 1, A256 = v * 256 | 0;
        for (let yy = y0; yy <= y1; yy++) {
          let tx = (x0 - X) * ux + (yy - Y) * uy + half, ty = (x0 - X) * vx + (yy - Y) * vy + half, to = yy * PW + x0;
          for (let xx = x0; xx <= x1; xx++, to++, tx += ux, ty += vx) {
            if (tx < 0 || ty < 0 || tx >= last || ty >= last) continue;
            const ix = tx | 0, iy = ty | 0, fx = tx - ix, fy = ty - iy, p = base + iy * sw + ix, a0 = ink[p], a1 = ink[p + 1], a2 = ink[p + sw], a3 = ink[p + sw + 1];
            if (!(a0 | a1 | a2 | a3)) continue;
            const top = a0 + (a1 - a0) * fx, cover = (top + (a2 + (a3 - a2) * fx - top) * fy) * A256 >> 8, was = px[to] >>> 24;
            px[to] = (was ? was + (cover * (255 - was) * 257 >> 16) : cover) << 24 | RGB;
          }
        }
      }
      const a = min(top0, wasTop), b = max(bot0, wasBot); if (b >= a) q.putImageData(im, 0, 0, 0, a, PW, b - a + 1); wasTop = top0; wasBot = bot0;
    },
  };
}
