// What frames every page of the site: GitHub's star count in the header, and the name in the footer.
import { Breath2D } from './breath2d.js';

// ---------- stars: asked of GitHub at most once an hour ----------
(async () => {
  const el = document.querySelector('.gh .stars'), link = document.querySelector('.gh'); if (!el) return; let kept = null; try { kept = JSON.parse(localStorage.getItem('pneuma-stars')); } catch {}
  const show = n => { el.querySelector('b').textContent = n < 1000 ? n : (n / 1000).toFixed(1).replace('.0', '') + 'k'; el.hidden = false; link.setAttribute('aria-label', `Pneuma on GitHub, ${n} ${n === 1 ? 'star' : 'stars'}`); };
  if (kept) show(kept.n); if (kept && Date.now() - kept.at < 36e5) return;
  try { const r = await fetch('https://api.github.com/repos/' + link.pathname.replace(/^\/|\/$/g, '')); if (!r.ok) return; const n = (await r.json()).stargazers_count; show(n); localStorage.setItem('pneuma-stars', JSON.stringify({ n, at: Date.now() })); } catch {} // offline: the icon alone
})();

// ---------- the name at the foot of the page ----------
// The name at the foot of every page. The wind carries letters in as you reach it, they settle into "Pneuma", and every few
// seconds the wind takes them up again and sets them down as πνεῦμα, the Greek word it comes from, then back.
const box = document.querySelector('.f-word'), cv = box?.querySelector('canvas'), CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (cv) (async () => {
  const LATIN = "'Bricolage Grotesque', system-ui, sans-serif", GREEK = "'GFS Didot', Didot, Georgia, serif", UP = 90; // the canvas starts this far above the word, so the wind can come in over it
  await Promise.race([Promise.all([document.fonts.load(`700 90px ${LATIN}`), document.fonts.load(`90px ${GREEK}`, 'πνεῦμα')]), new Promise(r => setTimeout(r, 2500))]).catch(() => {});
  const L = Breath2D(cv, { rgb: [255, 255, 255], n: innerWidth < 901 ? 480 : 2600, fine: innerWidth < 901 ? .9 : .68, least: innerWidth < 901 ? 420 : 1900 }); if (!L) return;
  let W = 0, H = 0, raf = 0, last = 0, T = 0, cur = 0, clock = 0, seen = false, skip = false, mx = -999, my = -999, px = -999, py = -999;
  const word = (t, fam) => q => { const e = document.querySelector('.f-base').getBoundingClientRect(), w = e.width, h = box.offsetHeight; q.textAlign = 'left'; q.textBaseline = 'alphabetic'; q.font = `700 100px ${fam}`;
    const m = q.measureText(t), tw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, th = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, s = Math.min(w / tw, h / th);
    q.font = `700 ${100 * s}px ${fam}`; q.fillText(t, (W - tw * s) / 2 + m.actualBoundingBoxLeft * s, UP + (h - th * s) / 2 + m.actualBoundingBoxAscent * s); };
  const size = () => { const w = cv.clientWidth, h = cv.clientHeight; if (w !== W || h !== H) { W = w; H = h; L.size(W, H, [null, word('Pneuma', LATIN), word('πνεῦμα', GREEK)]); } go(); };
  const HOLD = 5, GO = 2.8, REST = 3.2, ROUND = HOLD + REST + GO * 2, clamp = x => Math.min(1, Math.max(0, x));
  const frame = now => {
    raf = 0; if (!seen) return; const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    const r = cv.getBoundingClientRect(), p = CALM ? 1 : clamp((innerHeight - r.top - UP * 1.4) / (box.offsetHeight + 20)); cur += (p - cur) * (CALM ? 1 : Math.min(1, dt * 3.2)); if (!CALM) T += dt;
    px += (mx - px) * Math.min(1, dt * 10); py += (my - py) * Math.min(1, dt * 10);
    if (cur > .985 && !CALM || clock > HOLD) clock = (clock + dt) % ROUND; else clock = 0;
    const turn = clock < HOLD ? 0 : clock < HOLD + GO ? (clock - HOLD) / GO : clock < HOLD + GO + REST ? 1 : 1 - (clock - HOLD - GO - REST) / GO, o = { keep: [-99, -99, W + 99, 10], soft: 70, mode: 0 }, M = [px, py - r.top, W < 901 ? 0 : 110];
    // settled, a letter drifts less than a pixel a second: half the frames look the same and leave the machine free
    const still = (turn === 0 && cur > .985 || turn === 1) && Math.hypot(mx - px, my - py) < 1; o.steady = still; if (still && (skip = !skip)) return go();
    if (turn > 0) L.draw(1, 2, turn, T, M, o); else L.draw(0, 1, cur > .985 ? 1 : cur, T, M, o);
    box.classList.add('on'); if (!CALM && !document.hidden) go();
  };
  const go = () => { if (!raf && seen) raf = requestAnimationFrame(frame); };
  new IntersectionObserver(e => { seen = e.at(-1).isIntersecting; go(); }).observe(cv);
  addEventListener('resize', size); document.addEventListener('visibilitychange', go); if (matchMedia('(hover: hover)').matches && !CALM) addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; }, { passive: true });
  size();
})();
