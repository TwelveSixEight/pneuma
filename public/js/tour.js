// A short guided tour of the console: a spotlight on one control at a time with a card that says what it does.
// Shown once after a church is set up (or on first open), and again from Settings → "Take the tour".
import { uiScale } from './scale.js';
const SEEN_KEY = 'pneuma-tour1';

const STEPS = [
  {
    el: '#micBtn', title: 'Start listening',
    text: 'When the service begins, press this. Pneuma listens to the pastor through this computer’s microphone. While it listens it shows his voice level and the time; click it to pause or stop.',
  },
  {
    el: '[data-panel="transcript"]', title: 'Every word, live',
    text: 'His words show up here as he speaks. Scroll up to read back; <b>↓ Latest</b> brings you back to the newest words.',
  },
  {
    el: '[data-panel="detected"]', title: 'Verses find themselves',
    text: 'When he names or quotes a scripture, or a Hebrew or Greek word, it appears here. Click any of them to put it on screen.',
  },
  {
    el: 'label.toggle', title: 'Auto puts it up',
    text: 'With <b>Auto</b> on, the verses Pneuma is sure about go on screen by themselves. Switch it off if you would rather click each one.',
  },
  {
    el: '[data-panel="screen"] > .ph, [data-panel="screen"] .frame, #prevBtn, #nextBtn, #clearScreenBtn', title: 'This is the projector',
    text: 'Exactly what the congregation sees. <b>Prev</b> and <b>Next</b> step through the verses (or say “next” out loud), and the bin clears the screen.',
  },
  {
    el: '#verseBtn', title: 'Choose how verses look',
    text: 'Pick a template for scripture, then set where the reference, the version and the verse numbers go, and what’s behind the words.',
  },
  {
    el: '.dock [data-dock="media"]', title: 'Videos and pictures, ready to use',
    text: 'Your own, and an <b>online library</b> of moving backgrounds and free videos. Click one to put it on the screen.',
  },
  {
    el: '#openDisplay', title: 'Show it on the TV',
    text: 'Press this to send the slides to the church TV or projector: pick a screen plugged into this computer, or open the projector link on another one.',
  },
  {
    el: '#searchInput', title: 'Put anything up yourself',
    text: 'Type a verse like <b>John 3:16</b>, a word, or a song, and press Enter to show it.',
  },
  {
    el: '#simInput', title: 'Try it now',
    text: 'No pastor needed: type what he might say, like <b>“turn with me to Isaiah 61 verse 1”</b>, press Enter, and watch it go on screen.',
    last: true,
  },
];

export const tourSeen = () => { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, '1'); } catch {} };

const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};

let running = null;

export function startTour({ onEnd } = {}) {
  if (running) return running;
  const steps = STEPS.filter((s) => visible(document.querySelector(s.el)));
  if (!steps.length) return Promise.resolve();
  let done;
  running = new Promise((r) => { done = r; });

  const block = document.createElement('div');
  block.className = 'tour-block';
  const spot = document.createElement('div');
  spot.className = 'tour-spot';
  const card = document.createElement('div');
  card.className = 'tour-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-live', 'polite');
  document.body.append(block, spot, card);

  let i = 0;
  const zoom = uiScale; // the tour's boxes are inside <body>, so they share its scale

  function place() {
    const s = steps[i];
    // one control, or several side by side (the preview and its buttons): light the box around all of them
    const rects = [...document.querySelectorAll(s.el)].filter(visible).map((n) => n.getBoundingClientRect());
    if (!rects.length) return;
    const z = zoom();
    const b = {
      left: Math.min(...rects.map((x) => x.left)), top: Math.min(...rects.map((x) => x.top)),
      right: Math.max(...rects.map((x) => x.right)), bottom: Math.max(...rects.map((x) => x.bottom)),
    };
    b.width = b.right - b.left; b.height = b.bottom - b.top;
    const pad = 6;
    // the tour's boxes sit in <body>, which starts inside the safe areas: measure from its corner
    const o = document.body.getBoundingClientRect();
    const vw = o.width / z, vh = o.height / z;
    const r = { left: (b.left - o.left) / z - pad, top: (b.top - o.top) / z - pad, width: b.width / z + pad * 2, height: b.height / z + pad * 2 };
    // a whole panel taller than the window: light only what can be seen
    r.top = Math.max(4, r.top); r.height = Math.min(r.height, vh - r.top - 4);
    r.left = Math.max(2, r.left); r.width = Math.min(r.width, vw - r.left - 2);
    Object.assign(spot.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });

    const cw = Math.min(340, vw - 24);
    card.style.width = cw + 'px';
    const ch = card.offsetHeight;
    const gap = 14;
    let top, left;
    const below = vh - (r.top + r.height), above = r.top, right = vw - (r.left + r.width), leftRoom = r.left;
    if (below >= ch + gap + 8) { top = r.top + r.height + gap; left = r.left + r.width / 2 - cw / 2; }
    else if (above >= ch + gap + 8) { top = r.top - ch - gap; left = r.left + r.width / 2 - cw / 2; }
    else if (right >= cw + gap + 8) { left = r.left + r.width + gap; top = r.top + Math.min(40, r.height / 2); }
    else if (leftRoom >= cw + gap + 8) { left = r.left - cw - gap; top = r.top + Math.min(40, r.height / 2); }
    else { top = vh - ch - 12; left = vw / 2 - cw / 2; } // nowhere beside it: sit at the bottom
    card.style.left = Math.max(12, Math.min(left, vw - cw - 12)) + 'px';
    card.style.top = Math.max(12, Math.min(top, vh - ch - 12)) + 'px';
  }

  function show() {
    const s = steps[i];
    const el = document.querySelector(s.el);
    card.innerHTML = `
      <div class="tour-count">${i + 1} of ${steps.length}</div>
      <h3>${s.title}</h3>
      <p>${s.text}</p>
      <div class="tour-acts">
        <button type="button" class="tour-skip">${s.last ? '' : 'Skip tour'}</button>
        <span></span>
        ${i ? '<button type="button" class="tour-back">Back</button>' : ''}
        <button type="button" class="primary tour-next">${s.last ? 'Done' : 'Next'}</button>
      </div>`;
    card.querySelector('.tour-skip').hidden = !!s.last;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    card.classList.remove('in');
    place();
    requestAnimationFrame(() => card.classList.add('in'));
    card.querySelector('.tour-next').focus({ preventScroll: true });
  }

  function end() {
    markSeen();
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    document.removeEventListener('scroll', place, true);
    for (const n of [block, spot, card]) n.classList.add('out');
    setTimeout(() => { block.remove(); spot.remove(); card.remove(); }, 200);
    running = null;
    const last = steps[i];
    if (last?.last) document.querySelector(last.el)?.focus({ preventScroll: true });
    onEnd?.();
    done();
  }
  const next = () => { if (i >= steps.length - 1) end(); else { i++; show(); } };
  const back = () => { if (i > 0) { i--; show(); } };

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !e.target.closest('.tour-back, .tour-skip'))) { e.preventDefault(); e.stopPropagation(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); back(); }
  }
  card.addEventListener('click', (e) => {
    if (e.target.closest('.tour-next')) next();
    else if (e.target.closest('.tour-back')) back();
    else if (e.target.closest('.tour-skip')) end();
  });
  addEventListener('resize', place);
  addEventListener('keydown', onKey, true);
  document.addEventListener('scroll', place, true);
  show();
  return running;
}

// first time on this computer: wait for the splash to fade, then walk them through it
export function maybeTour() {
  if (tourSeen() || running) return;
  setTimeout(() => { if (!document.documentElement.classList.contains('booting') && !document.querySelector('#boot')) startTour(); }, 700);
}
