// "Show on TVs": lists every screen the computer sees, lets you pick which ones show the slides, and opens a
// slide window on each one (full screen). Needs Chrome/Edge's window-management permission (asked once, on click).
const KEY = 'pneuma-screens';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const idOf = (sc) => `${sc.label || 'screen'}|${sc.width}x${sc.height}|${sc.left},${sc.top}`;

export function initScreens({ button, pop, notice }) {
  let details = null;
  // off: other screens switched off; here: the console's own screen, only on when switched on by hand
  // (the operator's laptop must never be taken over by a slide window just because it's plugged in)
  let prefs = { off: [], here: [], full: true };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
  const wins = new Map();                         // screen id → open slide window
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {} };
  if (!Array.isArray(prefs.here)) prefs.here = [];
  const isOn = (sc) => (here(sc) ? prefs.here.includes(idOf(sc)) : !prefs.off.includes(idOf(sc)));
  const nameOf = (sc, i) => sc.label || `Screen ${i + 1} (${sc.width}×${sc.height})`;
  const live = (sc) => { const w = wins.get(idOf(sc)); return !!w && !w.closed; };
  const here = (sc) => details && sc === details.currentScreen;

  // "is anything projecting?": slide windows open from this page, or any TV window still pinging (survives a console reload)
  const bc = new BroadcastChannel('pneuma-display');
  const seen = new Map(); // tv window → last ping
  bc.addEventListener('message', (e) => { if (e.data?.kind === 'alive') seen.set(e.data.id, Date.now()); });
  const stopBtn = document.createElement('button');
  stopBtn.id = 'stopProjecting'; stopBtn.className = 'stop-proj'; stopBtn.hidden = true;
  stopBtn.title = 'Stop projecting: close the slide windows on the TVs';
  stopBtn.innerHTML = '<span class="live-dot"></span>Stop';
  button.after(stopBtn);
  const projecting = () => [...wins.values()].some((w) => !w.closed) || [...seen.values()].some((t) => Date.now() - t < 5000);
  function refreshLive() {
    const on = projecting();
    stopBtn.hidden = !on;
    button.classList.toggle('projecting', on);
    if (!pop.hidden && details) render();
  }
  function stopAll() {
    wins.forEach((w) => { try { w.close(); } catch {} });
    wins.clear();
    bc.postMessage({ kind: 'close' }); // windows opened before a console reload
    seen.clear();
    refreshLive();
  }
  stopBtn.onclick = stopAll;
  setInterval(refreshLive, 1000);

  async function load() {
    if (!('getScreenDetails' in window)) { render('unsupported'); return; }
    try {
      if (!details) {
        details = await window.getScreenDetails();
        details.addEventListener('screenschange', render);
        details.addEventListener('currentscreenchange', render);
      }
      render();
    } catch {
      render('denied');
    }
  }

  // Full screen: a small window that sends itself full screen to its TV. Chrome on Linux/Wayland can't place a
  // window on another screen (it opens where the console is), but it can full-screen onto any screen after one click.
  function openOn(sc, n, name) {
    const left = sc.availLeft ?? sc.left, top = sc.availTop ?? sc.top;
    const size = prefs.full ? 'width=520,height=300' : `width=${sc.availWidth ?? sc.width},height=${sc.availHeight ?? sc.height}`;
    const w = window.open(
      `display.html?tv=${n}&sx=${sc.left}&sy=${sc.top}&name=${encodeURIComponent(name)}${prefs.full ? '&full=1' : ''}`, `pneuma-tv-${idOf(sc)}`,
      `popup,left=${left},top=${top},${size}${prefs.full ? ',fullscreen' : ''}`,
    );
    if (w) wins.set(idOf(sc), w);
    return !!w;
  }

  function render(problem) {
    if (typeof problem !== 'string') problem = '';
    let html = '<div class="pop-title">Screens</div>';
    if (problem === 'unsupported') {
      html += '<p class="ai-status">This browser can’t list screens. Use Chrome or Edge, or open one window and drag it to the TV.</p>';
      html += '<button id="scrOne" class="primary">Open one slide window</button>';
    } else if (problem === 'denied') {
      html += '<p class="ai-status err">Screen access was blocked. Click the lock/tune icon in the address bar, allow “Window management”, then reopen this.</p>';
      html += '<button id="scrRetry">Try again</button>';
    } else if (!details) {
      html += '<p class="ai-status">Looking for screens…</p>';
    } else {
      const list = details.screens;
      list.forEach((sc, i) => {
        const tag = here(sc) ? 'this screen' : sc.isPrimary ? 'primary' : sc.isInternal ? 'built-in' : 'external';
        html += `<div class="scr${live(sc) ? ' live' : ''}" data-i="${i}">
          <label class="switch" title="Show slides on this screen"><input type="checkbox" ${isOn(sc) ? 'checked' : ''}><span class="track"></span></label>
          <div class="scr-info"><b>${esc(nameOf(sc, i))}</b><span>${sc.width}×${sc.height} · ${tag}${live(sc) ? ' · live' : ''}</span></div>
          <button class="scr-id" title="Identify: flash a number on this screen">Identify</button></div>`;
      });
      const anyLive = list.some(live);
      const on = list.filter(isOn).length;
      html += `<div class="scr-row"><label class="switch"><input type="checkbox" id="scrFull" ${prefs.full ? 'checked' : ''}><span class="track"></span>Full screen</label></div>`;
      html += `<div class="scr-row"><button id="scrGo" class="primary" ${on ? '' : 'disabled'}>${anyLive ? 'Reopen' : 'Show'} on ${on} screen${on === 1 ? '' : 's'}</button>`
        + `<button id="scrStop" ${anyLive ? '' : 'disabled'}>Stop</button></div>`;
      if (list.length < 2) html += '<p class="ai-status">Only one screen found. Plug in the HDMI/splitter and set the display to <b>Join / Extend</b>, not Mirror.</p>';
      else if (on && list.filter((s) => isOn(s) && !here(s)).length === 0) html += '<p class="ai-status">Only this laptop screen is switched on. Turn on a TV above.</p>';
      if (prefs.full && on) html += '<p class="ai-status">A small window opens for each TV: click its button once and it fills that TV.</p>';
    }
    pop.innerHTML = html;
    wire();
  }

  function wire() {
    const q = (s) => pop.querySelector(s);
    q('#scrRetry')?.addEventListener('click', () => { details = null; load(); });
    q('#scrOne')?.addEventListener('click', () => window.open('display.html', 'pneuma-projector', 'width=1280,height=720'));
    pop.querySelectorAll('.scr').forEach((row) => {
      const sc = details.screens[+row.dataset.i];
      row.querySelector('input').onchange = (e) => {
        const list = here(sc) ? 'here' : 'off';
        prefs[list] = prefs[list].filter((x) => x !== idOf(sc));
        if (e.target.checked === (list === 'here')) prefs[list].push(idOf(sc));
        save();
        const w = wins.get(idOf(sc));
        if (!e.target.checked && w && !w.closed) w.close();
        render();
      };
      row.querySelector('.scr-id').onclick = () => {
        const w = window.open(`display.html?identify=${+row.dataset.i + 1}`, `pneuma-id-${+row.dataset.i}`,
          `popup,left=${sc.availLeft ?? sc.left},top=${sc.availTop ?? sc.top},width=${Math.min(sc.availWidth ?? sc.width, 600)},height=${Math.min(sc.availHeight ?? sc.height, 400)}`);
        if (!w) notice('Your browser blocked the pop-up. Allow pop-ups for this page and try again.');
      };
    });
    q('#scrFull')?.addEventListener('change', (e) => { prefs.full = e.target.checked; save(); });
    q('#scrStop')?.addEventListener('click', stopAll);
    q('#scrGo')?.addEventListener('click', () => {
      const targets = details.screens.filter(isOn);
      let n = 0, blocked = false;
      targets.forEach((sc, i) => { if (openOn(sc, i + 1, nameOf(sc, details.screens.indexOf(sc)))) n++; else blocked = true; });
      if (blocked) notice('Your browser blocked the pop-up. Allow pop-ups for this page, then press Show again.');
      setTimeout(render, 400);
      if (n) pop.hidden = true, button.setAttribute('aria-expanded', 'false');
    });
  }

  button.onclick = (e) => {
    e.stopPropagation();
    pop.hidden = !pop.hidden;
    button.setAttribute('aria-expanded', String(!pop.hidden));
    if (!pop.hidden) { render(); load(); }
  };
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !e.target.closest('#screensPop, #openDisplay, .dd-menu')) { pop.hidden = true; button.setAttribute('aria-expanded', 'false'); }
  });
}
