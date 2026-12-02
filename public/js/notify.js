// Messages for the operator: errors, warnings and confirmations as cards in the corner, in plain words, with the
// technical detail one click away. Errors stay until closed; the rest fade after a few seconds (not while the mouse
// is on them). The same message twice becomes one card with a count. Nothing here ever reaches the projector.

const ICON = {
  error: '<path d="M12 8v5M12 16.5v.01M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  warn: '<path d="M12 8v5M12 16.5v.01"/><circle cx="12" cy="12" r="9.5"/>',
  info: '<path d="M12 11v6M12 7.5v.01"/><circle cx="12" cy="12" r="9.5"/>',
  ok: '<path d="m7.5 12.5 3 3 6-6.5"/><circle cx="12" cy="12" r="9.5"/>',
};
const TITLE = { error: 'Something went wrong', warn: 'Heads up', info: 'Note', ok: 'Done' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let box = null;
const live = new Map(); // key → { el, count, timer }
function host() {
  if (box?.isConnected) return box;
  box = document.createElement('div');
  box.className = 'toasts';
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Messages');
  document.body.append(box);
  return box;
}

// Turn whatever went wrong into words an operator can act on. Returns { title, text, detail }.
export function friendly(err, context = '') {
  const raw = typeof err === 'string' ? err : err?.message || String(err ?? '');
  const name = err?.name || '';
  const status = err?.status || +(raw.match(/\bHTTP (\d{3})\b/) || [])[1] || 0;
  // what happened is the title ("Couldn’t load your slides"); why, and what to do, is the text
  const out = (cause, text) => ({ title: context || cause, text: context ? `${cause}. ${text}` : text, detail: raw && raw !== text ? raw : '' });
  if (name === 'NotAllowedError' || /permission denied|not-allowed/i.test(raw)) return out('Microphone blocked', 'Allow the microphone for this page (the icon at the left of the address bar), then try again.');
  if (name === 'NotFoundError' && /device|audio|microphone/i.test(raw + context)) return out('No microphone found', 'Plug in the mixer cable or a microphone, then try again.');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(raw) || name === 'TypeError' && /fetch/i.test(raw)) {
    return out('Can’t reach Pneuma’s server', navigator.onLine === false
      ? 'This computer is offline. Check the Wi-Fi or cable; Pneuma keeps working with the Bible it already has.'
      : 'If you use the laptop app, check its window (start.sh) is still open. Online, check the internet connection.');
  }
  if (status === 401 || /sign in again|session ended|enter the pin/i.test(raw)) return out('Signed out', 'Your sign-in ran out. Reload the page and sign in again.');
  if (status === 402 || /credit|insufficient|quota|billing/i.test(raw)) return out('Out of credit', 'The AI or speech service has run out of credit. Top it up, or switch to the free Chrome listener in Settings.');
  if (status === 429 || /rate limit|too many requests/i.test(raw)) return out('The service is busy', 'Pneuma will keep trying; it should settle in a minute.');
  if (status >= 500 || /\b50[0-4]\b/.test(raw)) return out('The service had a problem', 'It’s on their side, not yours. Pneuma keeps going without it and tries again shortly.');
  if (/no .*key|key is configured|api_key/i.test(raw)) return out('Not set up yet', raw);
  if (/quota.*exceeded|out of space/i.test(raw) || name === 'QuotaExceededError') return out('Storage is full', 'This browser has no room left. Use smaller pictures, or the laptop app, which has no limit.');
  return { title: context || TITLE.error, text: raw || 'Unknown error.', detail: '' };
}

/**
 * Show a message. kind: 'error' | 'warn' | 'info' | 'ok'.
 * opts: { key (replaces the card with that key), detail, actions: [{ label, run }], sticky, ms }
 */
export function notify(kind, title, text = '', opts = {}) {
  const key = opts.key || `${kind}|${title}|${text}`;
  const prev = live.get(key);
  if (prev && prev.el.isConnected && !opts.key) {
    prev.count++;
    prev.el.querySelector('.t-count').textContent = `×${prev.count}`;
    prev.el.classList.remove('bump'); void prev.el.offsetWidth; prev.el.classList.add('bump');
    arm(key, kind, opts);
    return () => dismiss(key);
  }
  if (prev) prev.el.remove();
  const el = document.createElement('div');
  el.className = `toast t-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="t-ic"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[kind]}</svg></span>
    <div class="t-body"><b>${esc(title || TITLE[kind])}<span class="t-count"></span></b>${text ? `<p>${esc(text)}</p>` : ''}
      ${opts.detail ? `<details><summary>Details</summary><code>${esc(String(opts.detail).slice(0, 600))}</code></details>` : ''}
      ${(opts.actions || []).length ? `<div class="t-acts">${opts.actions.map((a, i) => `<button type="button" data-act="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}</div>
    <button type="button" class="t-x" aria-label="Dismiss"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  el.querySelector('.t-x').onclick = () => dismiss(key);
  el.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => { const a = opts.actions[+b.dataset.act]; dismiss(key); a.run(); }; });
  el.addEventListener('mouseenter', () => clearTimeout(live.get(key)?.timer));
  el.addEventListener('mouseleave', () => arm(key, kind, opts));
  host().prepend(el);
  live.set(key, { el, count: 1, timer: 0 });
  while (box.children.length > 4) { const last = box.lastElementChild; for (const [k, v] of live) if (v.el === last) live.delete(k); last.remove(); }
  arm(key, kind, opts);
  return () => dismiss(key);
}
function arm(key, kind, opts) {
  const it = live.get(key); if (!it) return;
  clearTimeout(it.timer);
  if (opts.sticky || (kind === 'error' && !opts.ms)) return;
  it.timer = setTimeout(() => dismiss(key), opts.ms || (kind === 'ok' ? 3500 : 9000));
}
export function dismiss(key) {
  const it = live.get(key); if (!it) return;
  live.delete(key);
  clearTimeout(it.timer);
  it.el.classList.add('out');
  setTimeout(() => it.el.remove(), 180);
}

// an Error (or message) → a card, worded with friendly()
export function showProblem(err, context = '', opts = {}) {
  const f = friendly(err, context);
  return notify(opts.kind || 'error', f.title, f.text, { ...opts, detail: opts.detail ?? f.detail });
}

// last line of defence: a bug anywhere shows a calm card instead of failing silently (at most one every 10s)
let lastCrash = 0;
const IGNORE = /ResizeObserver loop|chrome-extension:|moz-extension:|Script error\.?$|AbortError|The play\(\) request/i;
function crash(reason) {
  const msg = reason?.message || String(reason || '');
  if (!msg || IGNORE.test(msg) || IGNORE.test(reason?.stack || '') || Date.now() - lastCrash < 10000) return;
  lastCrash = Date.now();
  console.error(reason);
  const f = friendly(reason);
  if (f.title !== TITLE.error) return notify('error', f.title, f.text, { detail: f.detail });
  notify('error', 'Something went wrong', 'Pneuma kept running. If something looks stuck, reload the page; the screen and your slides are kept.', { detail: reason?.stack || msg });
}
addEventListener('error', (e) => crash(e.error || e.message));
addEventListener('unhandledrejection', (e) => crash(e.reason));
