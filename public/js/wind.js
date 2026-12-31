// The wind of letters beside sign-up: the same stream as the website's (blog/breath2d.js), in white on blue. It blows
// loose, or gathers into whatever it's told to write: πνεῦμα, an envelope, the church's name as it's typed.
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, TURN = 1.3; // seconds from one shape to the next

const mid = (H) => (H < 380 ? .62 : .43); // on a phone the logo is above it, on a wide screen the caption is below

/** text spread over the middle of the box, on up to three lines, as large as fits */
export const word = (text, font = "'Marcellus', Georgia, serif") => (q, W, H) => {
  const words = text.split(/\s+/), w = W * .84, h = H * .46;
  let best = null;
  for (let n = 1; n <= Math.min(3, words.length); n++) {
    q.font = `100px ${font}`;
    const lines = [''], want = q.measureText(text).width / n;
    for (const x of words) {
      const cur = lines[lines.length - 1], next = cur ? `${cur} ${x}` : x;
      if (cur && lines.length < n && q.measureText(next).width > want * 1.12) lines.push(x); else lines[lines.length - 1] = next;
    }
    const size = Math.min(w / Math.max(...lines.map((l) => q.measureText(l).width)), h / (lines.length * 105)) * 100;
    if (!best || size > best.size) best = { size, lines };
  }
  q.font = `${best.size}px ${font}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.lineWidth = best.size * .025; q.strokeStyle = '#000';
  best.lines.forEach((l, i) => { const y = H * mid(H) + (i - (best.lines.length - 1) / 2) * best.size * 1.05; q.fillText(l, W / 2, y); q.strokeText(l, W / 2, y); });
};
export const envelope = (q, W, H) => {
  const w = Math.min(W * .56, H * .6), h = w * .64, x = (W - w) / 2, y = H * mid(H) - h / 2;
  q.strokeStyle = '#000'; q.lineWidth = w * .05; q.lineJoin = 'round';
  q.strokeRect(x, y, w, h); q.beginPath(); q.moveTo(x, y); q.lineTo(x + w / 2, y + h * .56); q.lineTo(x + w, y); q.stroke();
};

/** starts the wind on a canvas; clear() gives the element whose words it keeps away from. write(paint | null) sets what it forms */
export async function startWind(cv, clear) {
  const { Breath2D } = await import('/blog/breath2d.js');
  await Promise.race([Promise.all([document.fonts.load("90px 'Marcellus'"), document.fonts.load("90px 'GFS Didot'", 'πνεῦμα')]), new Promise((r) => setTimeout(r, 900))]).catch(() => {});
  const small = innerWidth < 901, L = Breath2D(cv, { rgb: [255, 255, 255], n: small ? 800 : 2600, fine: small ? .72 : .66, least: small ? 600 : 2200 });
  if (!L) return { write() {} };
  let W = 0, H = 0, raf = 0, last = 0, T = 4, k = 1, from = null, to = null, next, mx = -999, my = -999, sx = 0, sy = 0, skip = 0;
  const lay = () => L.size(W, H, [from, to]);
  const frame = (now) => {
    raf = 0; if (!cv.isConnected) return;
    // settled into a shape, a letter drifts less than a pixel a second: so one frame in three is enough. Blowing
    // loose behind the slide it's slow too, and every other one will do
    const moved = Math.hypot(mx - sx, my - sy) > 1; sx = mx; sy = my;
    const still = k === 1 && to && next === undefined && !moved;
    const loose = k === 1 && !to && next === undefined && !moved;
    if ((still && ++skip % 3) || (loose && ++skip % 2)) return go();
    const dt = Math.min(.1, (now - last) / 1000 || .016); last = now;
    if (!CALM) T += dt;
    k = CALM ? 1 : Math.min(1, k + dt / TURN);
    if (k === 1 && next !== undefined) { from = to; to = next; next = undefined; k = CALM ? 1 : 0; lay(); }
    const b = cv.getBoundingClientRect(), z = b.width / W || 1, c = clear()?.getBoundingClientRect();
    const keep = c?.width ? [(c.left - b.left) / z - 6, (c.top - b.top) / z - 4, (c.right - b.left) / z + 6, (c.bottom - b.top) / z + 4] : undefined;
    L.draw(0, 1, k, T, [(mx - b.left) / z, (my - b.top) / z, small ? 0 : 90], { ...(keep && { keep }), soft: small ? 24 : 60, mode: 0, steady: still || loose });
    cv.classList.add('on');
    if (!CALM && !document.hidden) go();
  };
  const go = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const fit = () => { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h || (w === W && h === H)) return; W = w; H = h; lay(); go(); };
  new ResizeObserver(fit).observe(cv);
  document.addEventListener('visibilitychange', go);
  if (matchMedia('(hover: hover)').matches) addEventListener('pointermove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true });
  fit();
  return { write(paint) { next = paint; go(); } };
}
