// listening: his voice as a wave running through the button. It swells as he speaks and lies flat when nothing is
// coming in. The level is the one js/app.js already works out for its bars.
const mic = document.getElementById('micBtn'), W = 46, H = 20, still = matchMedia('(prefers-reduced-motion: reduce)');
let level = 0, phase = 0, last = 0, running = false;
const line = (amp, k, ph) => { let d = ''; for (let x = 0; x <= W; x += 2) { const y = H / 2 + Math.sin(x / W * Math.PI) ** 1.5 * amp * Math.sin(x * k + ph); d += `${x ? 'L' : 'M'}${x} ${y.toFixed(2)}`; } return d; };
function draw(t) {
  const bars = mic.querySelector('.bars'); if (!bars) { running = false; return; }
  let svg = bars.querySelector('svg');
  if (!svg) { bars.insertAdjacentHTML('beforeend', `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="1.5" opacity=".45"/><path stroke-width="2"/></svg>`); svg = bars.querySelector('svg'); }
  const dt = Math.min(50, t - last || 16); last = t;
  const now = Math.max(0, ...[...bars.querySelectorAll('i')].map((b) => +(b.style.transform.match(/[\d.]+/) || [0])[0])) - .12;
  level += (Math.max(0, now) - level) * (now > level ? .28 : .07);
  if (!still.matches) phase -= dt * (.004 + level * .008);
  const [back, front] = svg.children, a = .6 + level * 8.5;
  front.setAttribute('d', line(a, .27, phase)); back.setAttribute('d', line(a * .7, .4, phase * 1.35 + 2));
  requestAnimationFrame(draw);
}
const start = () => { if (!running && mic.querySelector('.bars')) { running = true; requestAnimationFrame(draw); } };
new MutationObserver(start).observe(mic, { childList: true }); start();
