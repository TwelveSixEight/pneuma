// Pneuma's slider: one box with its name, a fill you drag anywhere on, and the number, which can be typed.
// The browser's own range input is still there, unseen, on top of the track: it does the dragging, the touch and the
// keyboard, so a screen reader meets a normal slider. Code that uses one listens to that input's 'input' event.
//
//   drag: steps of 5 (Shift: every 1) · double-click: back to where it came · a small notch marks that place

const clamp = (i, v) => Math.min(+i.max, Math.max(+i.min, Math.round(v)));

/** attrs: what goes on the range input (id, data-*) · home: where a double-click takes it back to */
export const sliderHTML = (name, attrs, { min = 0, max = 100, home = min } = {}) => `<span class="sl-t"><span class="sl-l">${name}</span><i></i>
  <input type="range" ${attrs} min="${min}" max="${max}" step="1" data-home="${home}" aria-label="${name}"></span><input class="sl-v" inputmode="numeric" autocomplete="off" maxlength="4" aria-label="${name}, in percent">`;

/** show a value (and, when given, a new place to go back to) without telling anyone it changed */
export function setSlider(i, v, home) {
  const at = (x) => (x - i.min) / (i.max - i.min), box = i.closest('.sl');
  if (home != null) i.dataset.home = home;
  i.value = v;
  i.setAttribute('aria-valuetext', `${i.value}%`);
  box.style.setProperty('--p', at(i.value));
  box.style.setProperty('--home', at(clamp(i, +i.dataset.home)));
  box.classList.toggle('moved', +i.value !== +i.dataset.home);
  const num = box.querySelector('.sl-v');
  if (document.activeElement !== num) num.value = `${i.value}%`;
}

/** wire every slider inside root */
export function bindSliders(root) {
  for (const box of root.querySelectorAll('.sl')) {
    const i = box.querySelector('[type="range"]'), num = box.querySelector('.sl-v');
    let drag = false, fine = false;
    const put = (v) => { i.value = clamp(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); };
    // before anyone else hears of it: a drag lands on a multiple of 5, or on its home when it's near
    box.addEventListener('input', (e) => {
      if (e.target !== i) return;
      if (drag && !fine) { const v = +i.value, home = +i.dataset.home; i.value = Math.abs(v - home) < 3 ? home : clamp(i, Math.round(v / 5) * 5); }
      setSlider(i, i.value);
    }, true);
    i.addEventListener('pointerdown', (e) => { drag = true; fine = e.shiftKey; box.classList.add('drag'); });
    i.addEventListener('pointermove', (e) => { fine = e.shiftKey; });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) i.addEventListener(t, () => { drag = false; box.classList.remove('drag'); });
    i.addEventListener('dblclick', () => put(+i.dataset.home));
    const keys = (e) => {
      const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!d || (e.target === num && /Left|Right/.test(e.key))) return;
      e.preventDefault(); put(+i.value + d * (e.shiftKey ? 10 : 1));
      if (e.target === num) { num.value = i.value; num.select(); }
    };
    i.addEventListener('keydown', keys);
    let was = 0;
    num.addEventListener('focus', () => { was = +i.value; num.value = i.value; num.select(); });
    num.addEventListener('input', (e) => e.stopPropagation());
    num.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') num.blur();
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); num.value = was; if (+i.value !== was) put(was); num.blur(); }
      else keys(e);
    });
    num.addEventListener('blur', () => {
      const v = parseFloat(num.value);
      if (Number.isFinite(v) && clamp(i, v) !== +i.value) put(v);
      setSlider(i, i.value);
    });
  }
}
