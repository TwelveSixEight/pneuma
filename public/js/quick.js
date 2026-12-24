// Quick settings: the choices an operator changes during a service (listener, AI, audio input, voice focus)
// one click away in the top bar. They're copies of the controls on the Settings page: picking one here sets the real
// control there, so both stay the same and everything that listens for changes keeps working.
import { icon } from './icons.js';
import { enhanceSelects } from './dropdown.js';

const $ = (id) => document.getElementById(id);
const SELECTS = [['listener', 'Listener', 'wave2'], ['engine', 'AI model', 'ai'], ['audioIn', 'Audio input', 'mic']];

export function initQuick({ go }) {
  const pop = $('quick'), btn = $('quickBtn');
  pop.innerHTML = `<div class="pop-title">Quick settings</div>
    ${SELECTS.map(([id, label, ic]) => `<label class="field"><span>${icon(ic, 14)}${label}</span><select id="q-${id}" aria-label="${label}"></select></label>`).join('')}
    <label class="switch field-switch"><input type="checkbox" id="q-voiceFocus"><span class="track"></span>Voice focus (cut background noise)</label>
    <label class="switch field-switch"><input type="checkbox" id="q-songOnline"><span class="track"></span>Find songs online while singing</label>
    <p id="q-aiStatus" class="ai-status"></p>
    <button type="button" class="pop-link" id="qAll">${icon('settings', 14)}All settings</button>`;

  // copy the real controls into the menu (their options can arrive later, e.g. audio inputs after mic permission)
  const pull = () => {
    for (const [id] of SELECTS) {
      const real = $(id), q = $(`q-${id}`);
      if (q.innerHTML !== real.innerHTML) q.innerHTML = real.innerHTML;
      q.value = real.value;
    }
    $('q-voiceFocus').checked = $('voiceFocus').checked;
    $('q-songOnline').checked = $('songOnline').checked;
    $('q-aiStatus').textContent = $('aiStatus').textContent;
    $('q-aiStatus').className = $('aiStatus').className;
  };
  for (const [id] of SELECTS) {
    $(`q-${id}`).addEventListener('change', (e) => { const real = $(id); real.value = e.target.value; real.dispatchEvent(new Event('change')); setTimeout(pull, 50); });
    new MutationObserver(pull).observe($(id), { childList: true });
  }
  $('q-voiceFocus').onchange = (e) => { $('voiceFocus').checked = e.target.checked; $('voiceFocus').dispatchEvent(new Event('change')); };
  $('q-songOnline').onchange = (e) => { $('songOnline').checked = e.target.checked; $('songOnline').dispatchEvent(new Event('change')); };
  pull();
  enhanceSelects(pop);

  const set = (open) => { pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); btn.classList.toggle('on', open); if (open) pull(); };
  btn.onclick = (e) => { e.stopPropagation(); set(pop.hidden); };
  $('qAll').onclick = () => { set(false); go('settings'); };
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('#quick, #quickBtn, .dd-menu')) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden && !document.querySelector('.dd.open')) set(false); });
}
