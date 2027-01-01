// A small "are you sure?" that opens next to the button you pressed, in place of the browser's confirm() box.
// Enter confirms, Esc or a click elsewhere cancels. Lives in the top layer, so it works over the editors too.
//   if (!(await ask(button, { title: 'Delete this slide?', ok: 'Delete' }))) return;
import { uiScale, placePopover } from './scale.js';

let open = null;

export function ask(anchor, { title, body = '', ok = 'Delete', cancel = 'Cancel', danger = true } = {}) {
  open?.(false);
  return new Promise((resolve) => {
    const pop = document.createElement('div');
    pop.className = 'ask';
    pop.popover = 'auto';
    pop.setAttribute('role', 'alertdialog');
    pop.innerHTML = `<b></b>${body ? '<p></p>' : ''}<div class="ask-btns"><button type="button" data-a="0"></button><button type="button" data-a="1" class="${danger ? 'danger-solid' : 'primary'}"></button></div>`;
    pop.querySelector('b').textContent = title;
    if (body) pop.querySelector('p').textContent = body;
    pop.querySelector('[data-a="0"]').textContent = cancel;
    pop.querySelector('[data-a="1"]').textContent = ok;
    (anchor?.closest('dialog[open]') || document.body).append(pop);

    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true; open = null;
      try { pop.hidePopover(); } catch {}
      setTimeout(() => pop.remove(), 250); // once it has closed
      anchor?.focus?.();
      resolve(v);
    };
    open = finish;
    pop.addEventListener('toggle', (e) => { if (e.newState === 'closed') finish(false); });
    pop.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b) finish(b.dataset.a === '1'); });
    pop.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } });

    pop.showPopover();
    // under the button, kept on screen (the console is scaled: rects are in screen pixels, see js/scale.js)
    const z = uiScale();
    const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3 };
    const w = pop.offsetWidth, h = pop.offsetHeight, W = innerWidth / z, H = innerHeight / z;
    let top = r.bottom / z + 8;
    if (top + h > H - 8) top = Math.max(8, r.top / z - h - 8);
    placePopover(pop, top, Math.max(8, Math.min(r.right / z - w, W - w - 8)));
    pop.querySelector('[data-a="1"]').focus();
  });
}
