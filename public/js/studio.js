// The slide editor ("Edit slides") and Church setup. Both save as you type, through js/store.js.
//
// A slide: { id, label, layout, kicker, title, sub, items, style: { font, size, weight, align, text, accent, bg,
// bgImage, dim, logo } }. Layouts: title (heading + text), verse (a quote and its reference), list (notices),
// giving (a verse beside the giving details from Church setup), logo (the logo full screen), image (a picture).

import { showProblem } from './notify.js';
import { bibleBrowser } from './biblepane.js';
import { verseText, refLabel } from './bible.js';

export const LAYOUTS = [
  ['title', 'Title', 'screen'], ['verse', 'Verse', 'quote'], ['list', 'List', 'playlist'],
  ['giving', 'Giving', 'wallet'], ['logo', 'Logo', 'church'], ['image', 'Picture', 'image'],
];
const WEIGHTS = [['400', 'Regular'], ['500', 'Medium'], ['600', 'Semi'], ['700', 'Bold']];
// which words each layout uses, and what the fields are called there
const WORDS = {
  title: { kicker: 1, title: 'Main text', sub: 'Bottom line' },
  verse: { kicker: 1, title: 'Verse', sub: 'Reference' },
  list: { kicker: 1, title: 'Title', items: 1, sub: 'Bottom line' },
  giving: { kicker: 1, title: 'Verse', sub: 'Reference', giving: 1 },
  logo: { title: 'Line under the logo' },
  image: { title: 'Caption' },
};
const COLORS = [['text', 'Text'], ['accent', 'Accent'], ['bg', 'Background']];

export function initStudio(d) {
  const { service, store, icon, esc } = d;
  const fonts = globalThis.PNEUMA_FONTS || [];

  /* ---------------- slide editor ---------------- */
  // filmstrip of real thumbnails | (Bible, when open) | format bar + canvas + layouts | content inspector
  const dlg = document.createElement('dialog');
  dlg.className = 'studio se';
  dlg.innerHTML = `
  <div class="st-head"><h3>Slides</h3><span class="se-count" id="stCount"></span><span class="st-saved" id="stSaved"></span><span class="sp"></span>
    <button type="button" class="se-toggle" id="stBibleBtn" aria-pressed="false" title="Browse the Bible and put verses on slides">${icon('book', 15)}Bible</button>
    <button type="button" id="stSetup">${icon('church', 15)}Church setup</button>
    <button type="button" class="icon-btn" data-close title="Close (Esc)">${icon('close', 16)}</button></div>
  <div class="se-body" id="seBody">
    <aside class="se-strip"><div class="se-thumbs" id="stRows"></div>
      <button type="button" class="se-new" id="stNew">${icon('plus', 14)}New slide</button></aside>
    <aside class="se-bible" id="stBible" hidden></aside>
    <section class="se-work">
      <div class="se-tools" id="stTools" role="toolbar" aria-label="Text style">
        <button type="button" class="se-font" id="sFontBtn" title="Typeface" aria-haspopup="true">${icon('type', 15)}<span id="sFontName">Same as verses</span>
          <svg class="dd-caret" width="10" height="6" viewBox="0 0 10 6" fill="none"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <span class="se-div"></span>
        <div class="se-step" title="Text size">
          <button type="button" data-size="-1" title="Smaller">${icon('minus', 14)}</button>
          <button type="button" class="se-step-v" id="sSizeVal" title="Text size · click for 100%">100%</button>
          <button type="button" data-size="1" title="Bigger">${icon('plus', 14)}</button></div>
        <span class="se-div"></span>
        <div class="se-group" id="sWeight" title="Weight">${WEIGHTS.map(([v, t]) => `<button type="button" data-v="${v}" title="${t}" style="font-weight:${v}">Aa</button>`).join('')}</div>
        <span class="se-div"></span>
        <div class="se-group" id="sAlign" title="Alignment"><button type="button" data-v="center" title="Centre">${icon('alignCenter', 16)}</button><button type="button" data-v="left" title="Left">${icon('alignLeft', 16)}</button></div>
        <span class="se-div"></span>
        <div class="se-chips">${COLORS.map(([k, t]) => `<button type="button" class="se-chip" data-color="${k}" title="${t} colour"><i id="chip-${k}"></i>${t}</button>`).join('')}</div>
      </div>
      <div class="se-canvas" id="stCanvas">
        <div class="se-slide frame"><span class="frame-label">Slide <em id="stLook"></em></span>
          <div class="preview"><iframe id="stPrev" src="display.html?still" title="Slide preview" tabindex="-1"></iframe></div>
          <b class="h tl"></b><b class="h tr"></b><b class="h bl"></b><b class="h br"></b></div>
        <div class="st-empty" id="stEmpty" hidden><p>No slides yet.</p><button type="button" class="primary" data-new>${icon('plus', 15)}Make your first slide</button></div>
      </div>
      <div class="se-foot">
        <div class="se-layouts" id="sLayout" role="radiogroup" aria-label="Layout">${LAYOUTS.map(([v, t]) => `<button type="button" data-v="${v}" title="${t} layout"><span class="lay lay-${v}"><i></i><i></i><i></i></span>${t}</button>`).join('')}</div>
        <span class="sp"></span>
        <button type="button" class="icon-btn" id="stDup" title="Duplicate slide">${icon('layers', 16)}</button>
        <button type="button" class="icon-btn danger" id="stDel" title="Delete slide">${icon('trash', 16)}</button>
        <button type="button" class="primary" id="stShow">${icon('tv', 16)}Show on screen</button>
      </div>
    </section>
    <aside class="se-insp" id="stInsp">
      <div class="st-sec"><h4>Content</h4>
        <label class="st-f">Button name <em>on the console’s Service buttons</em><input id="sLabel" maxlength="22" autocomplete="off"></label>
        <label class="st-f" data-w="kicker">Small heading <input id="sKicker" autocomplete="off" placeholder="e.g. This week"></label>
        <label class="st-f" data-w="title"><span id="tTitle">Main text</span><textarea id="sTitle" rows="4"></textarea></label>
        <button type="button" class="se-from-bible" data-w="verse" id="sFromBible">${icon('book', 15)}Choose a verse from the Bible</button>
        <label class="st-f" data-w="items">Items <em>one per line</em><textarea id="sItems" rows="5"></textarea></label>
        <label class="st-f" data-w="sub"><span id="tSub">Bottom line</span><input id="sSub" autocomplete="off"></label>
        <p class="st-note" data-w="giving">Numbers and account names come from Church setup.<button type="button" data-setup>Edit giving details</button></p>
      </div>
      <div class="st-sec"><h4>Background</h4>
        <div class="se-bg"><button type="button" class="se-bg-img" id="bgThumb" title="Upload a picture"></button>
          <div class="se-bg-btns"><button type="button" id="bgUp">${icon('image', 14)}Upload picture</button><button type="button" id="bgDel">Remove</button></div></div>
        <div class="st-f" id="fDim">Darken the picture<div class="range"><input type="range" id="sDim" min="0" max="85" step="5"><output id="oDim"></output></div></div>
        <input type="file" id="bgFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </div>
      <div class="st-sec"><h4>Logo</h4>
        <label class="switch"><input type="checkbox" id="sLogo"><span class="track"></span>Show the church logo</label>
        <p class="st-note" id="noLogo" hidden>No logo yet.<button type="button" data-setup>Add one</button></p>
      </div>
      <p class="st-tip" id="stTip"></p>
    </aside>
  </div>
  <div class="se-pop" id="fontPop" popover="auto" role="listbox" aria-label="Typeface"></div>
  <div class="se-pop se-cpop" id="colorPop" popover="auto"></div>`;
  document.body.append(dlg);
  const q = (id) => dlg.querySelector('#' + id);
  let cur = -1;
  const slide = () => service.slides[cur];
  const SIZES = { min: 60, max: 160, step: 5 };

  // the 1600×900 slide scaled to whatever box it's in (the canvas, and each thumbnail)
  const fitFrame = (f) => new ResizeObserver(() => { f.style.transform = `scale(${f.parentElement.clientWidth / 1600})`; }).observe(f.parentElement);
  const prev = q('stPrev');
  fitFrame(prev);
  const send = (f, s) => { try { f.contentWindow?.receive?.(d.payloadFor(s)); } catch {} };
  const paint = () => { if (slide()) send(prev, slide()); };
  prev.addEventListener('load', paint);

  // saving: a moment after the last change
  let saveT = 0;
  function saved(text, cls = '') { for (const el of document.querySelectorAll('.st-saved')) { el.textContent = text; el.className = `st-saved ${cls}`; } }
  function changed({ rows = false } = {}) {
    paint();
    if (rows) renderRows(); else updateRow(cur);
    d.onSlidesChanged();
    if (slide() && d.isLive(slide())) d.showSlide(slide(), { quiet: true }); // edits to the slide on the TVs show there straight away
    saved('Saving…');
    clearTimeout(saveT);
    saveT = setTimeout(async () => {
      try { await store.save('slides', service.slides); saved(`Saved ${store.where()}`, 'ok'); } catch (err) { saved('Not saved', 'err'); showProblem(err, 'Changes not saved', { key: 'save' }); }
    }, 600);
  }

  // filmstrip: each slide drawn by the projector page itself, so the thumbnail is exactly what the TVs show
  function renderRows() {
    q('stRows').innerHTML = service.slides.map((s, i) => `<div class="se-thumb ${i === cur ? 'on' : ''} ${d.isLive(s) ? 'live' : ''}" draggable="true" data-i="${i}" title="${esc(s.label || 'Untitled')}">
      <span class="se-n">${i + 1}</span><div class="se-mini"><iframe src="display.html?still" tabindex="-1" aria-hidden="true" loading="lazy"></iframe></div>
      <b>${esc(s.label || 'Untitled')}</b></div>`).join('');
    q('stCount').textContent = service.slides.length ? `${service.slides.length}` : '';
    q('stRows').querySelectorAll('iframe').forEach((f, i) => { fitFrame(f); f.addEventListener('load', () => send(f, service.slides[i])); });
  }
  function updateRow(i) {
    const row = q('stRows').querySelector(`[data-i="${i}"]`), s = service.slides[i];
    if (!row || !s) return;
    row.querySelector('b').textContent = s.label || 'Untitled';
    row.title = s.label || 'Untitled';
    send(row.querySelector('iframe'), s);
  }
  function select(i) {
    cur = Math.max(-1, Math.min(i, service.slides.length - 1));
    for (const r of q('stRows').querySelectorAll('[data-i]')) r.classList.toggle('on', +r.dataset.i === cur);
    q('stRows').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    fill();
    paint();
    bible?.refresh();
  }
  function fill() {
    const s = slide();
    dlg.classList.toggle('empty', !s);
    q('stEmpty').hidden = !!s;
    q('stLook').textContent = d.lookName();
    q('stTip').textContent = `Changes save automatically ${store.where()}. Drag the slides on the left to reorder the Service buttons.`;
    if (!s) return;
    const st = s.style || (s.style = {});
    const layout = s.layout || 'title', w = WORDS[layout] || WORDS.title;
    q('sLabel').value = s.label || '';
    seg('sLayout', layout);
    q('sKicker').value = s.kicker || '';
    q('sTitle').value = s.title || '';
    q('sItems').value = (s.items || []).join('\n');
    q('sSub').value = s.sub || '';
    q('tTitle').textContent = w.title || 'Main text';
    q('tSub').textContent = w.sub || '';
    for (const el of dlg.querySelectorAll('[data-w]')) el.hidden = el.dataset.w === 'verse' ? !(layout === 'verse' || layout === 'giving') : !w[el.dataset.w];
    // format bar: the words' look only matters on layouts with words
    const font = st.font || '';
    q('sFontName').textContent = font || 'Same as verses';
    q('sFontName').style.fontFamily = font ? `'${font}', var(--serif)` : '';
    if (font) globalThis.loadPneumaFont?.(font);
    q('sSizeVal').textContent = `${st.size || 100}%`;
    q('sSizeVal').classList.toggle('def', !st.size);
    for (const b of q('stTools').querySelectorAll('[data-size]')) b.disabled = (+b.dataset.size < 0 ? (st.size || 100) <= SIZES.min : (st.size || 100) >= SIZES.max);
    seg('sWeight', String(st.weight || ''));
    seg('sAlign', st.align || 'center');
    for (const [k] of COLORS) {
      q('chip-' + k).style.background = st[k] || d.lookColor(k);
      q('stTools').querySelector(`[data-color="${k}"]`).classList.toggle('set', !!st[k]);
    }
    const bg = q('bgThumb');
    bg.style.backgroundImage = st.bgImage ? `url("${String(st.bgImage).replace(/"/g, '')}")` : '';
    bg.innerHTML = st.bgImage ? '' : `${icon('image', 18)}<span>No picture</span>`;
    q('bgDel').hidden = !st.bgImage;
    q('fDim').hidden = !st.bgImage;
    q('sDim').value = st.dim ?? 40; q('oDim').textContent = `${st.dim ?? 40}%`;
    q('sLogo').checked = !!st.logo;
    q('noLogo').hidden = !!service.profile.logo;
  }
  function seg(id, v) { for (const b of q(id).querySelectorAll('button')) { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', String(b.dataset.v === v)); } }

  // ---- edits
  const text = (id, key) => q(id).addEventListener('input', () => {
    const s = slide(); if (!s) return;
    s[key] = key === 'items' ? q(id).value.split('\n').map((t) => t.trim()).filter(Boolean) : q(id).value;
    changed();
  });
  text('sLabel', 'label'); text('sKicker', 'kicker'); text('sTitle', 'title'); text('sItems', 'items'); text('sSub', 'sub');
  q('sLayout').onclick = (e) => {
    const b = e.target.closest('[data-v]'), s = slide(); if (!b || !s) return;
    s.layout = b.dataset.v;
    if (s.layout === 'list' && !(s.items || []).length) s.items = ['First item', 'Second item'];
    fill(); changed(); bible?.refresh();
  };
  const style = (key, val) => { const s = slide(); if (!s) return; s.style = { ...(s.style || {}) }; if (val === '' || val == null) delete s.style[key]; else s.style[key] = val; };
  q('stTools').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !slide()) return;
    if (b.dataset.size) {
      const n = Math.max(SIZES.min, Math.min(SIZES.max, (slide().style?.size || 100) + SIZES.step * +b.dataset.size));
      style('size', n === 100 ? '' : n);
    } else if (b.id === 'sSizeVal') style('size', '');
    else if (b.closest('#sWeight')) style('weight', b.classList.contains('on') ? '' : b.dataset.v);
    else if (b.closest('#sAlign')) style('align', b.dataset.v === 'center' ? '' : b.dataset.v);
    else if (b.id === 'sFontBtn') return openFonts();
    else if (b.dataset.color) return openColor(b);
    else return;
    fill(); changed();
  });

  // pop-overs (font list, colour picker) live in the top layer, so they're never hidden behind the dialog
  function popAt(pop, btn) {
    pop.showPopover();
    const r = btn.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.body).zoom) || 1;
    const w = pop.offsetWidth, h = pop.offsetHeight, W = innerWidth / z, H = innerHeight / z;
    let top = r.bottom / z + 6;
    if (top + h > H - 8) top = Math.max(8, r.top / z - h - 6);
    pop.style.top = `${top}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left / z, W - w - 8))}px`;
  }
  const groups = [...new Set(fonts.map((f) => f[2]))];
  function openFonts() {
    const curF = slide()?.style?.font || '';
    fonts.forEach((f) => globalThis.loadPneumaFont?.(f[0])); // each name is shown in its own typeface
    q('fontPop').innerHTML = `<button type="button" class="se-fopt ${curF ? '' : 'on'}" data-font=""><span>Same as verses</span><small>${esc(d.verseFontName?.() || 'Newsreader')}</small></button>`
      + groups.map((g) => `<div class="se-fgroup">${g}</div>${fonts.filter((f) => f[2] === g).map((f) => `<button type="button" class="se-fopt ${f[0] === curF ? 'on' : ''}" data-font="${esc(f[0])}"
        style="font-family:'${f[0]}', var(--serif)"><span>${esc(f[0])}</span><small>Aa Bb 123</small></button>`).join('')}`).join('');
    popAt(q('fontPop'), q('sFontBtn'));
    q('fontPop').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  q('fontPop').addEventListener('click', (e) => {
    const b = e.target.closest('[data-font]'); if (!b) return;
    style('font', b.dataset.font); q('fontPop').hidePopover(); fill(); changed();
  });
  q('fontPop').addEventListener('mouseover', (e) => { // try it on the canvas while hovering, without saving
    const b = e.target.closest('[data-font]'); if (!b || !slide()) return;
    send(prev, { ...slide(), style: { ...slide().style, font: b.dataset.font || undefined } });
  });
  q('fontPop').addEventListener('toggle', (e) => { if (e.newState === 'closed') paint(); });

  let colorKey = 'text';
  function swatches() {
    const p = service.profile.colors || {}, seen = new Set(), out = [];
    for (const c of [p.dark?.[colorKey], p.light?.[colorKey], p.dark?.accent, p.light?.accent, p.dark?.bg, p.light?.bg, '#ffffff', '#f4f1ea', '#e8c07a', '#d9b26f', '#0d99ff', '#14ae5c', '#05070d', '#000000']) {
      const k = String(c || '').toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(k) && !seen.has(k)) { seen.add(k); out.push(k); }
    }
    return out.slice(0, 12);
  }
  function openColor(btn) {
    colorKey = btn.dataset.color;
    const name = COLORS.find((c) => c[0] === colorKey)[1], v = slide()?.style?.[colorKey] || '';
    const look = d.lookColor(colorKey);
    q('colorPop').innerHTML = `<div class="se-cp-head"><b>${name}</b><span>${v ? esc(v) : 'Follows the look'}</span></div>
      <button type="button" class="se-follow ${v ? '' : 'on'}" data-c=""><i style="background:${esc(look)}"></i>Follow the look <small>${esc(d.lookName())}</small></button>
      <div class="se-sw">${swatches().map((c) => `<button type="button" data-c="${c}" title="${c}" class="${c === v.toLowerCase() ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
      <label class="se-custom"><input type="color" id="cpInput" value="${esc(v || look)}"><span>Custom colour</span><code id="cpHex">${esc(v || look)}</code></label>`;
    popAt(q('colorPop'), btn);
    q('cpInput').oninput = () => { style(colorKey, q('cpInput').value); q('cpHex').textContent = q('cpInput').value; fill(); changed(); };
  }
  q('colorPop').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    style(colorKey, b.dataset.c); fill(); changed(); q('colorPop').hidePopover();
  });

  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-setup]')) openSetup();
    if (e.target.closest('[data-close]')) dlg.close();
    if (e.target.closest('[data-new]')) q('stNew').click();
  });
  q('sDim').oninput = () => { style('dim', +q('sDim').value); q('oDim').textContent = `${q('sDim').value}%`; changed(); };
  q('sLogo').onchange = () => { style('logo', q('sLogo').checked || ''); changed(); };
  q('bgUp').onclick = () => q('bgFile').click();
  q('bgThumb').onclick = () => q('bgFile').click();
  q('bgFile').onchange = async () => {
    const f = q('bgFile').files[0]; q('bgFile').value = '';
    if (!f) return;
    saved('Uploading picture…');
    try { const url = await store.upload(f); style('bgImage', url); if (slide().style.dim == null) style('dim', 40); fill(); changed(); }
    catch (err) { saved('Picture not added', 'err'); showProblem(err, 'Picture not added'); }
  };
  q('bgDel').onclick = () => { style('bgImage', ''); fill(); changed(); };

  // ---- the Bible beside the canvas: click a verse to put it on the slide (shift-click for several)
  let bible = null;
  function toggleBible(on = q('stBible').hidden) {
    if (on && !bible) {
      bible = bibleBrowser({
        icon, esc, key: 'pneuma-bible-editor1',
        hint: () => { const l = slide()?.layout; return l === 'verse' || l === 'giving' ? 'Click a verse to put it on this slide. Shift-click to take several.' : 'Click a verse to make a new verse slide.'; },
        onPick: pickVerse,
      });
      q('stBible').append(bible.el);
    }
    q('stBible').hidden = !on;
    q('seBody').classList.toggle('with-bible', on);
    q('stBibleBtn').setAttribute('aria-pressed', String(on));
    q('stBibleBtn').classList.toggle('on', on);
    try { localStorage.setItem('pneuma-editor-bible', on ? '1' : ''); } catch {}
    if (on) { bible.refresh(); bible.focus(); }
  }
  function pickVerse(r) {
    const words = [];
    for (let v = r.v1; v <= (r.v2 || r.v1); v++) words.push(verseText(r.book, r.ch, v));
    const label = refLabel({ book: r.book, ch: r.ch, v1: r.v1, v2: r.v2 });
    let s = slide();
    if (!s || !(s.layout === 'verse' || s.layout === 'giving')) {
      service.slides.splice(cur + 1, 0, { id: `my-${Date.now().toString(36)}`, label: label.slice(0, 22), layout: 'verse', kicker: '', title: '', sub: '', style: { logo: !!service.profile.logo } });
      cur += 1; s = slide();
      s.title = words.join(' '); s.sub = label;
      changed({ rows: true }); select(cur);
      return;
    }
    // the button name follows the verse while it's still a placeholder or the previous verse's reference
    if (!s.label || s.label === 'New slide' || s.label === String(s.sub || '').slice(0, 22) || s.label === 'New verse') s.label = label.slice(0, 22);
    s.title = words.join(' '); s.sub = label;
    fill(); changed();
  }
  q('stBibleBtn').onclick = () => toggleBible();
  q('sFromBible').onclick = () => toggleBible(true);

  // ---- slides: new, duplicate, delete, reorder, show
  q('stNew').onclick = () => {
    service.slides.splice(cur + 1, 0, { id: `my-${Date.now().toString(36)}`, label: 'New slide', layout: 'title', kicker: '', title: 'Your words here', sub: '', style: { logo: !!service.profile.logo } });
    cur += 1; changed({ rows: true }); select(cur);
    q('sLabel').select();
  };
  q('stDup').onclick = () => {
    const s = slide(); if (!s) return;
    service.slides.splice(cur + 1, 0, { ...structuredClone(s), id: `my-${Date.now().toString(36)}`, label: `${s.label} copy`.slice(0, 22) });
    cur += 1; changed({ rows: true }); select(cur);
  };
  q('stDel').onclick = () => {
    const s = slide(); if (!s || !confirm(`Delete the slide “${s.label}”?`)) return;
    service.slides.splice(cur, 1);
    cur = Math.min(cur, service.slides.length - 1);
    changed({ rows: true }); select(cur);
  };
  q('stShow').onclick = () => { if (slide()) { d.showSlide(slide()); renderRows(); select(cur); } };
  q('stRows').onclick = (e) => { const r = e.target.closest('[data-i]'); if (r) select(+r.dataset.i); };
  q('stRows').addEventListener('dblclick', (e) => { if (e.target.closest('[data-i]')) q('stShow').click(); });
  let dragFrom = -1;
  q('stRows').addEventListener('dragstart', (e) => { const r = e.target.closest('[data-i]'); if (!r) return; dragFrom = +r.dataset.i; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  q('stRows').addEventListener('dragover', (e) => {
    const r = e.target.closest('[data-i]'); if (!r || dragFrom < 0) return;
    e.preventDefault();
    for (const x of q('stRows').querySelectorAll('.drag-over')) x.classList.remove('drag-over');
    r.classList.add('drag-over');
  });
  q('stRows').addEventListener('drop', (e) => {
    const r = e.target.closest('[data-i]'); if (!r || dragFrom < 0) return;
    e.preventDefault();
    const to = +r.dataset.i, keep = slide();
    const [moved] = service.slides.splice(dragFrom, 1);
    service.slides.splice(to, 0, moved);
    dragFrom = -1;
    cur = service.slides.indexOf(keep);
    changed({ rows: true }); select(cur);
  });
  q('stRows').addEventListener('dragend', () => { dragFrom = -1; for (const x of q('stRows').querySelectorAll('.drag-over, .dragging')) x.classList.remove('drag-over', 'dragging'); });
  // ↑ ↓ move through the slides when nothing is being typed
  dlg.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (service.slides.length) select(Math.max(0, Math.min(service.slides.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)))); }
  });
  q('stSetup').onclick = () => openSetup();

  function openSlides(id) {
    const i = service.slides.findIndex((s) => s.id === id);
    if (!dlg.open) dlg.showModal();
    saved('');
    cur = i >= 0 ? i : service.slides.length ? 0 : -1;
    renderRows();
    select(cur);
    let wantBible = false;
    try { wantBible = !!localStorage.getItem('pneuma-editor-bible'); } catch {}
    toggleBible(wantBible);
  }

  /* ---------------- church setup ---------------- */
  const su = document.createElement('dialog');
  su.className = 'studio setup';
  su.innerHTML = `
  <div class="st-head"><h3>Church setup</h3><span class="st-saved"></span><span class="sp"></span>
    <button type="button" class="icon-btn" data-close title="Close (Esc)">${icon('close', 16)}</button></div>
  <div class="su-body">
    <div class="st-sec"><h4>Church</h4>
      <label class="st-f">Church name <input id="uName" autocomplete="off" placeholder="e.g. Grace Chapel International"></label></div>
    <div class="st-sec"><h4>Logo</h4>
      <div class="su-logo" id="uLogoBoxes"><div class="box dk" id="uLogoDk">No logo</div><div class="box lt" id="uLogoLt">No logo</div></div>
      <div class="thumb" style="grid-template-columns:1fr"><div class="btns"><button type="button" id="uLogoUp">Upload logo…</button><button type="button" id="uLogoDel">Remove</button></div></div>
      <div class="st-f">On slides, show it in<div class="seg" id="uLogoMode"><button type="button" data-v="original">Its own colours</button><button type="button" data-v="white">One colour (white on dark)</button></div>
        <em>A logo made of white or single-colour artwork usually looks best in one colour.</em></div>
      <input type="file" id="uLogoFile" accept="image/png,image/svg+xml,image/webp,image/jpeg" hidden></div>
    <div class="st-sec"><h4>Church colours</h4>
      <p class="st-note">Used by the Church dark and Church light looks (press T on the console to switch looks).</p>
      <div class="su-cols">${['dark', 'light'].map((m) => `<div class="su-look"><b style="font-size:12px">${m === 'dark' ? 'Church dark' : 'Church light'}</b>
        <div class="sample" id="uSample-${m}"><span>Welcome <i>home</i></span></div>
        ${COLORS.map(([k, t]) => `<div class="swatch"><input type="color" id="u-${m}-${k}"><code>${t}</code><span></span></div>`).join('')}</div>`).join('')}</div>
      <div><button type="button" id="uColorsReset">Reset to Pneuma’s colours</button></div></div>
    <div class="st-sec"><h4>Giving details</h4>
      <p class="st-note">Shown on slides with the Giving layout, up to three. Mobile money, bank transfer, a giving link: anything you give by.</p>
      <div class="give-list" id="uGive"></div><div><button type="button" id="uGiveAdd">+ Add a way to give</button></div></div>
    <div class="st-sec"><h4>How your pastor preaches</h4>
      <label class="st-f"><em>Optional. Helps the AI follow sermons: how verses are called, habits, phrases. Plain sentences.</em>
        <textarea id="uPreach" rows="5" placeholder="e.g. He calls verses as “give me Romans 8”, then reads a few verses at a time. He often says “turn with me to…” a minute before reading."></textarea></label></div>
  </div>`;
  document.body.append(su);
  const u = (id) => su.querySelector('#' + id);
  let profT = 0;
  function profileChanged() {
    d.onProfileChanged();
    paint();
    saved('Saving…');
    clearTimeout(profT);
    profT = setTimeout(async () => {
      try { await store.save('profile', service.profile); saved(`Saved ${store.where()}`, 'ok'); } catch (err) { saved('Not saved', 'err'); showProblem(err, 'Changes not saved', { key: 'save' }); }
    }, 600);
  }
  function fillSetup() {
    const p = service.profile;
    u('uName').value = p.name || '';
    const img = p.logo ? `<img src="${esc(p.logo)}" alt="">` : 'No logo';
    u('uLogoDk').innerHTML = img; u('uLogoLt').innerHTML = img;
    u('uLogoBoxes').classList.toggle('mono', p.logoOnDark === 'white');
    u('uLogoDel').disabled = !p.logo;
    for (const b of u('uLogoMode').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === (p.logoOnDark || 'original'));
    for (const m of ['dark', 'light']) {
      const c = p.colors[m];
      for (const [k] of COLORS) u(`u-${m}-${k}`).value = c[k];
      const smp = u('uSample-' + m);
      smp.style.background = c.bg; smp.style.color = c.text; smp.querySelector('i').style.color = c.accent;
    }
    u('uPreach').value = p.preaching || '';
    renderGive();
  }
  function renderGive() {
    u('uGive').innerHTML = (service.profile.giving || []).map((g, i) => `<div class="give-row" data-g="${i}">
      <input data-k="label" placeholder="How (e.g. MTN MoMo, Bank)" value="${esc(g.label)}"><input data-k="number" placeholder="Number / account" value="${esc(g.number)}">
      <input data-k="name" placeholder="Account name" value="${esc(g.name)}"><button type="button" data-gdel="${i}" title="Remove">${icon('close', 14)}</button>
      <input class="note" data-k="note" placeholder="Note, optional (e.g. reference: your name + Tithe)" value="${esc(g.note)}"></div>`).join('');
  }
  u('uName').oninput = () => { service.profile.name = u('uName').value; profileChanged(); };
  u('uPreach').oninput = () => { service.profile.preaching = u('uPreach').value; profileChanged(); };
  u('uLogoMode').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; service.profile.logoOnDark = b.dataset.v; fillSetup(); profileChanged(); };
  u('uLogoUp').onclick = () => u('uLogoFile').click();
  u('uLogoFile').onchange = async () => {
    const f = u('uLogoFile').files[0]; u('uLogoFile').value = '';
    if (!f) return;
    saved('Uploading logo…');
    try { service.profile.logo = await store.upload(f, { maxW: 1200 }); fillSetup(); profileChanged(); } catch (err) { saved('Logo not added', 'err'); showProblem(err, 'Logo not added'); }
  };
  u('uLogoDel').onclick = () => { service.profile.logo = ''; fillSetup(); profileChanged(); };
  for (const m of ['dark', 'light']) for (const [k] of COLORS) {
    u(`u-${m}-${k}`).oninput = (e) => { service.profile.colors = { ...service.profile.colors, [m]: { ...service.profile.colors[m], [k]: e.target.value } }; fillSetup(); profileChanged(); };
  }
  u('uColorsReset').onclick = () => { service.profile.colors = structuredClone(store.DEFAULT_COLORS); fillSetup(); profileChanged(); };
  u('uGiveAdd').onclick = () => { service.profile.giving = [...(service.profile.giving || []), { label: '', number: '', name: '', note: '' }]; renderGive(); su.querySelector('.give-row:last-child input')?.focus(); profileChanged(); };
  u('uGive').addEventListener('input', (e) => {
    const row = e.target.closest('[data-g]'); if (!row) return;
    service.profile.giving[+row.dataset.g][e.target.dataset.k] = e.target.value;
    profileChanged();
  });
  u('uGive').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gdel]'); if (!b) return;
    service.profile.giving.splice(+b.dataset.gdel, 1); renderGive(); profileChanged();
  });
  su.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) su.close(); });
  su.addEventListener('close', () => { if (dlg.open) fill(); });

  function openSetup() {
    fillSetup();
    saved('');
    if (!su.open) su.showModal();
    if (!service.profile.name) u('uName').focus();
  }

  return { openSlides, openSetup };
}
