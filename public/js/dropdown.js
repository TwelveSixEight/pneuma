// Themed dropdown that replaces native <select> menus. The real <select> stays in the DOM (hidden), so existing
// code that reads/sets .value, adds options or listens for "change" keeps working unchanged.
import { uiScale, placePopover } from './scale.js';
let openDd = null;

function closeOpen() { if (openDd) openDd.close(); }

function enhance(sel) {
  if (sel._dd) return;
  const wrap = document.createElement('div');
  wrap.className = 'dd';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dd-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  if (sel.title || sel.dataset.tip) btn.title = sel.title || sel.dataset.tip;
  btn.innerHTML = '<span class="dd-label"></span><svg class="dd-caret" width="10" height="6" viewBox="0 0 10 6" fill="none"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const label = btn.firstChild;
  const menu = document.createElement('div');
  menu.className = 'dd-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  // a popover sits in the top layer: above modal dialogs (the slide editor), which a menu in <body> would be hidden behind
  if (menu.showPopover) menu.popover = 'manual';
  wrap.append(btn);
  sel.classList.add('dd-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  sel.after(wrap);
  document.body.append(menu);

  let active = -1;
  let typed = '', typedAt = 0;
  const items = () => [...menu.children];

  function sync() {
    const o = sel.options[sel.selectedIndex];
    label.textContent = o ? (('short' in sel.dataset) ? o.text.split(' · ')[0] : o.text) : '';
    menu.innerHTML = '';
    [...sel.options].forEach((opt, i) => {
      const el = document.createElement('div');
      el.className = 'dd-opt' + (i === sel.selectedIndex ? ' on' : '');
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', String(i === sel.selectedIndex));
      el.dataset.i = i;
      const t = document.createElement('span');
      const full = opt.text;
      const dot = full.indexOf(' · ');
      if (dot > 0) {
        t.innerHTML = '<b></b><em></em>';
        t.firstChild.textContent = full.slice(0, dot);
        t.lastChild.textContent = full.slice(dot + 3);
      } else t.textContent = full;
      el.append(t);
      menu.append(el);
    });
  }

  function place() {
    // the console is scaled (js/scale.js): the button's box is in screen pixels, the menu's style in scaled ones
    const z = uiScale();
    const b = btn.getBoundingClientRect();
    const r = { left: b.left / z, top: b.top / z, bottom: b.bottom / z, width: b.width / z };
    const innerHeight = window.innerHeight / z, innerWidth = window.innerWidth / z;
    menu.style.minWidth = r.width + 'px';
    menu.style.maxHeight = '';
    const mh = menu.offsetHeight, mw = menu.offsetWidth;
    const below = innerHeight - r.bottom - 8, above = r.top - 8;
    const down = below >= Math.min(mh, 220) || below >= above;
    const room = down ? below : above;
    menu.style.maxHeight = Math.min(320, room) + 'px';
    const h = Math.min(mh, Math.min(320, room));
    const top = down ? r.bottom + 4 : r.top - h - 4, left = Math.max(8, Math.min(r.left, innerWidth - mw - 8));
    // a popover menu sits in the top layer (outside the body's scale); without popover support it's inside <body>
    if (menu.popover) placePopover(menu, top, left);
    else { menu.style.top = top + 'px'; menu.style.left = left + 'px'; }
  }

  function setActive(i, scroll = true) {
    const els = items();
    if (!els.length) return;
    active = Math.max(0, Math.min(els.length - 1, i));
    els.forEach((e, k) => e.classList.toggle('act', k === active));
    if (scroll) els[active].scrollIntoView({ block: 'nearest' });
  }

  function open() {
    if (sel.disabled || !sel.options.length) return;
    closeOpen();
    sync();
    menu.hidden = false;
    try { menu.showPopover?.(); } catch {}
    btn.setAttribute('aria-expanded', 'true');
    wrap.classList.add('open');
    place();
    setActive(sel.selectedIndex);
    openDd = dd;
  }
  function close() {
    try { menu.hidePopover?.(); } catch {}
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    wrap.classList.remove('open');
    if (openDd === dd) openDd = null;
  }
  function choose(i) {
    close();
    if (i !== sel.selectedIndex) {
      sel.selectedIndex = i;
      sync();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    btn.focus();
  }
  const dd = { close };

  btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); menu.hidden ? open() : close(); });
  btn.addEventListener('keydown', (e) => {
    const isOpen = !menu.hidden;
    if (['ArrowDown', 'ArrowUp'].includes(e.key) || (!isOpen && (e.key === 'Enter' || e.key === ' '))) {
      e.preventDefault();
      if (!isOpen) return open();
      setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (isOpen && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(active); }
    else if (isOpen && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (isOpen && e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (isOpen && e.key === 'End') { e.preventDefault(); setActive(items().length - 1); }
    else if (isOpen && e.key === 'Tab') close();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { // type to jump
      const now = Date.now();
      typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
      typedAt = now;
      const i = [...sel.options].findIndex((o) => o.text.toLowerCase().startsWith(typed));
      if (i >= 0) { if (!isOpen) open(); setActive(i); }
    }
  });
  // Clicking a label of the select (its text, the pill around it) must open this menu. Left alone, the browser hands
  // the click to the hidden native <select> and its own grey system menu pops up.
  for (const lab of sel.labels || []) {
    let wasOpen = false; // read before the page-wide click handler closes it
    lab.addEventListener('pointerdown', () => { wasOpen = !menu.hidden; });
    lab.addEventListener('click', (e) => {
      if (e.target.closest('.dd-btn, .dd-menu')) return;
      e.preventDefault();
      if (wasOpen) close(); else open();
      btn.focus();
    });
  }
  // and the native select itself never opens: anything that reaches it goes to the themed menu instead
  sel.addEventListener('mousedown', (e) => { e.preventDefault(); open(); btn.focus(); });
  sel.addEventListener('focus', () => btn.focus());
  sel.addEventListener('keydown', (e) => { e.preventDefault(); btn.focus(); });
  sel.showPicker = () => open();
  menu.addEventListener('mousemove', (e) => { const el = e.target.closest('.dd-opt'); if (el) setActive(+el.dataset.i, false); });
  menu.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus on the button
  menu.addEventListener('click', (e) => { e.stopPropagation(); const el = e.target.closest('.dd-opt'); if (el) choose(+el.dataset.i); });

  // keep in sync when code changes the select (value set, options added/cleared)
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  Object.defineProperty(sel, 'value', { get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); }, configurable: true });
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, characterData: true });
  sel._dd = dd;
  sync();
}

export function enhanceSelects(root = document) {
  root.querySelectorAll('select').forEach(enhance);
  if (!enhanceSelects.bound) {
    enhanceSelects.bound = true;
    document.addEventListener('click', (e) => { if (openDd && !e.target.closest('.dd-menu, .dd-btn')) closeOpen(); }, true);
    addEventListener('resize', closeOpen);
        document.addEventListener('scroll', (e) => { if (openDd && !e.target.closest?.('.dd-menu')) closeOpen(); }, true);
  }
}
