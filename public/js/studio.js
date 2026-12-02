// The slide editor ("Edit slides") and Church setup. Both save as you type, through js/store.js.
//
// A slide: { id, label, layout, kicker, title, sub, items, style: { font, size, weight, align, text, accent, bg,
// bgImage, dim, logo } }. Layouts: title (heading + text), verse (a quote and its reference), list (notices),
// giving (a verse beside the giving details from Church setup), logo (the logo full screen), image (a picture).

import { showProblem } from './notify.js';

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
  const groups = [...new Set(fonts.map((f) => f[2]))];
  const fontOptions = groups.map((g) => `<optgroup label="${g}">${fonts.filter((f) => f[2] === g).map((f) => `<option>${f[0]}</option>`).join('')}</optgroup>`).join('');

  /* ---------------- slide editor ---------------- */
  const dlg = document.createElement('dialog');
  dlg.className = 'studio';
  dlg.innerHTML = `
  <div class="st-head"><h3>Slides</h3><span class="st-saved" id="stSaved"></span><span class="sp"></span>
    <button type="button" id="stSetup">${icon('church', 15)}Church setup</button>
    <button type="button" class="icon-btn" data-close title="Close (Esc)">${icon('close', 16)}</button></div>
  <div class="st-body">
    <aside class="st-list"><div class="rows" id="stRows"></div><button type="button" class="new" id="stNew">+ New slide</button></aside>
    <section class="st-stage">
      <div class="frame"><span class="frame-label">Preview <em id="stLook"></em></span>
        <div class="preview"><iframe id="stPrev" src="display.html?still" title="Slide preview" tabindex="-1"></iframe></div>
        <b class="h tl"></b><b class="h tr"></b><b class="h bl"></b><b class="h br"></b></div>
      <div class="st-acts"><button type="button" class="primary" id="stShow">${icon('tv', 16)}Show on screen</button>
        <button type="button" id="stDup">${icon('layers', 15)}Duplicate</button><span class="sp"></span>
        <button type="button" class="danger" id="stDel">${icon('trash', 15)}Delete</button></div>
      <p class="st-tip" id="stTip"></p>
    </section>
    <aside class="st-insp" id="stInsp">
      <div class="st-sec"><h4>Slide</h4>
        <label class="st-f">Button name <input id="sLabel" maxlength="22" autocomplete="off"></label>
        <div class="st-f">Layout<div class="seg wrap" id="sLayout">${LAYOUTS.map(([v, t, ic]) => `<button type="button" data-v="${v}">${icon(ic, 16)}${t}</button>`).join('')}</div></div>
      </div>
      <div class="st-sec"><h4>Words</h4>
        <label class="st-f" data-w="kicker">Small heading <input id="sKicker" autocomplete="off" placeholder="e.g. This week"></label>
        <label class="st-f" data-w="title"><span id="tTitle">Main text</span><textarea id="sTitle" rows="3"></textarea></label>
        <label class="st-f" data-w="items">Items <em>one per line</em><textarea id="sItems" rows="5"></textarea></label>
        <label class="st-f" data-w="sub"><span id="tSub">Bottom line</span><input id="sSub" autocomplete="off"></label>
        <p class="st-note" data-w="giving">Numbers and account names come from Church setup.<button type="button" data-setup>Edit giving details</button></p>
      </div>
      <div class="st-sec"><h4>Text style</h4>
        <label class="st-f">Typeface<select id="sFont"><option value="">Same as verses</option>${fontOptions}</select></label>
        <div class="st-f">Size<div class="range"><input type="range" id="sSize" min="60" max="160" step="5"><output id="oSize"></output></div></div>
        <div class="st-f">Weight<div class="seg" id="sWeight">${WEIGHTS.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div></div>
        <div class="st-f">Align<div class="seg" id="sAlign"><button type="button" data-v="center">Centre</button><button type="button" data-v="left">Left</button></div></div>
      </div>
      <div class="st-sec"><h4>Colours</h4>
        ${COLORS.map(([k, t]) => `<div class="st-f">${t}<div class="swatch"><input type="color" id="c-${k}"><code id="v-${k}"></code><button type="button" data-reset="${k}">Reset</button></div></div>`).join('')}
        <p class="st-note">Left on Reset, a colour follows the look chosen on the console: Classic, Church dark or Church light.</p>
      </div>
      <div class="st-sec"><h4>Background picture</h4>
        <div class="thumb"><div class="img" id="bgThumb"></div><div class="btns"><button type="button" id="bgUp">Upload…</button><button type="button" id="bgDel">Remove</button></div></div>
        <div class="st-f" id="fDim">Darken the picture<div class="range"><input type="range" id="sDim" min="0" max="85" step="5"><output id="oDim"></output></div></div>
        <input type="file" id="bgFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </div>
      <div class="st-sec"><h4>Logo</h4>
        <label class="switch"><input type="checkbox" id="sLogo"><span class="track"></span>Show the church logo</label>
        <p class="st-note" id="noLogo" hidden>No logo yet.<button type="button" data-setup>Add one</button></p>
      </div>
    </aside>
  </div>`;
  document.body.append(dlg);
  const q = (id) => dlg.querySelector('#' + id);
  let cur = -1;
  const slide = () => service.slides[cur];

  // the 1600×900 preview scaled to its box
  const prev = q('stPrev');
  new ResizeObserver(() => { prev.style.transform = `scale(${prev.parentElement.clientWidth / 1600})`; }).observe(prev.parentElement);
  const paint = () => { try { if (slide()) prev.contentWindow?.receive?.(d.payloadFor(slide())); } catch {} };
  prev.addEventListener('load', paint);

  // saving: a moment after the last change
  let saveT = 0;
  function saved(text, cls = '') { for (const el of document.querySelectorAll('.st-saved')) { el.textContent = text; el.className = `st-saved ${cls}`; } }
  function changed({ list = true } = {}) {
    paint();
    if (list) renderRows();
    d.onSlidesChanged();
    if (slide() && d.isLive(slide())) d.showSlide(slide(), { quiet: true }); // edits to the slide on the TVs show there straight away
    saved('Saving…');
    clearTimeout(saveT);
    saveT = setTimeout(async () => {
      try { await store.save('slides', service.slides); saved(`Saved ${store.where()}`, 'ok'); } catch (err) { saved('Not saved', 'err'); showProblem(err, 'Changes not saved', { key: 'save' }); }
    }, 600);
  }

  function renderRows() {
    q('stRows').innerHTML = service.slides.map((s, i) => `<div class="st-row ${i === cur ? 'on' : ''}" draggable="true" data-i="${i}">
      <span class="grip" aria-hidden="true"></span><span class="ic">${icon(d.slideIcon(s), 13)}</span><b>${esc(s.label || 'Untitled')}</b>
      <small>${esc((LAYOUTS.find((l) => l[0] === (s.layout || 'title')) || LAYOUTS[0])[1])}</small></div>`).join('')
      || '<p class="st-note" style="padding:6px">No slides yet.</p>';
  }
  function select(i) {
    cur = Math.max(-1, Math.min(i, service.slides.length - 1));
    renderRows();
    fill();
    paint();
  }
  function fill() {
    const s = slide();
    q('stInsp').style.visibility = s ? '' : 'hidden';
    for (const id of ['stShow', 'stDup', 'stDel']) q(id).disabled = !s;
    q('stLook').textContent = d.lookName();
    q('stTip').textContent = `Changes save automatically ${store.where()}. Drag the slides on the left to change the order of the Service buttons.`;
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
    for (const el of dlg.querySelectorAll('[data-w]')) el.hidden = !w[el.dataset.w];
    q('sFont').value = st.font || '';
    q('sSize').value = st.size || 100; q('oSize').textContent = `${st.size || 100}%`;
    seg('sWeight', String(st.weight || ''));
    seg('sAlign', st.align || 'center');
    for (const [k] of COLORS) {
      q('c-' + k).value = st[k] || d.lookColor(k);
      q('v-' + k).textContent = st[k] || 'look';
      q('v-' + k).classList.toggle('def', !st[k]);
    }
    const bg = q('bgThumb');
    bg.style.backgroundImage = st.bgImage ? `url("${String(st.bgImage).replace(/"/g, '')}")` : '';
    bg.textContent = st.bgImage ? '' : 'None';
    q('bgDel').disabled = !st.bgImage;
    q('fDim').hidden = !st.bgImage;
    q('sDim').value = st.dim ?? 40; q('oDim').textContent = `${st.dim ?? 40}%`;
    q('sLogo').checked = !!st.logo;
    q('noLogo').hidden = !!service.profile.logo;
  }
  function seg(id, v) { for (const b of q(id).querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === v); }

  // ---- edits
  const text = (id, key, list = false) => q(id).addEventListener('input', () => {
    const s = slide(); if (!s) return;
    s[key] = key === 'items' ? q(id).value.split('\n').map((t) => t.trim()).filter(Boolean) : q(id).value;
    changed({ list });
  });
  text('sLabel', 'label', true); text('sKicker', 'kicker'); text('sTitle', 'title'); text('sItems', 'items'); text('sSub', 'sub');
  q('sLayout').onclick = (e) => {
    const b = e.target.closest('[data-v]'), s = slide(); if (!b || !s) return;
    s.layout = b.dataset.v;
    if (s.layout === 'list' && !(s.items || []).length) s.items = ['First item', 'Second item'];
    fill(); changed();
  };
  const style = (key, val) => { const s = slide(); if (!s) return; s.style = { ...(s.style || {}) }; if (val === '' || val == null) delete s.style[key]; else s.style[key] = val; };
  q('sFont').onchange = () => { style('font', q('sFont').value); changed({ list: false }); };
  q('sSize').oninput = () => { style('size', +q('sSize').value === 100 ? '' : +q('sSize').value); q('oSize').textContent = `${q('sSize').value}%`; changed({ list: false }); };
  q('sWeight').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; style('weight', b.classList.contains('on') ? '' : b.dataset.v); fill(); changed({ list: false }); };
  q('sAlign').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; style('align', b.dataset.v === 'center' ? '' : b.dataset.v); fill(); changed({ list: false }); };
  for (const [k] of COLORS) {
    q('c-' + k).oninput = () => { style(k, q('c-' + k).value); q('v-' + k).textContent = q('c-' + k).value; q('v-' + k).classList.remove('def'); changed({ list: false }); };
  }
  dlg.addEventListener('click', (e) => {
    const r = e.target.closest('[data-reset]');
    if (r) { style(r.dataset.reset, ''); fill(); changed({ list: false }); }
    if (e.target.closest('[data-setup]')) openSetup();
    if (e.target.closest('[data-close]')) dlg.close();
  });
  q('sDim').oninput = () => { style('dim', +q('sDim').value); q('oDim').textContent = `${q('sDim').value}%`; changed({ list: false }); };
  q('sLogo').onchange = () => { style('logo', q('sLogo').checked || ''); changed({ list: false }); };
  q('bgUp').onclick = () => q('bgFile').click();
  q('bgFile').onchange = async () => {
    const f = q('bgFile').files[0]; q('bgFile').value = '';
    if (!f) return;
    saved('Uploading picture…');
    try { const url = await store.upload(f); style('bgImage', url); if (slide().style.dim == null) style('dim', 40); fill(); changed({ list: false }); }
    catch (err) { saved('Picture not added', 'err'); showProblem(err, 'Picture not added'); }
  };
  q('bgDel').onclick = () => { style('bgImage', ''); fill(); changed({ list: false }); };

  // ---- slides: new, duplicate, delete, reorder, show
  q('stNew').onclick = () => {
    service.slides.push({ id: `my-${Date.now().toString(36)}`, label: 'New slide', layout: 'title', kicker: '', title: 'Your words here', sub: '', style: { logo: !!service.profile.logo } });
    select(service.slides.length - 1); changed();
    q('sLabel').select();
  };
  q('stDup').onclick = () => {
    const s = slide(); if (!s) return;
    service.slides.splice(cur + 1, 0, { ...structuredClone(s), id: `my-${Date.now().toString(36)}`, label: `${s.label} copy`.slice(0, 22) });
    select(cur + 1); changed();
  };
  q('stDel').onclick = () => {
    const s = slide(); if (!s || !confirm(`Delete the slide “${s.label}”?`)) return;
    service.slides.splice(cur, 1);
    select(Math.min(cur, service.slides.length - 1)); changed();
  };
  q('stShow').onclick = () => { if (slide()) d.showSlide(slide()); };
  q('stRows').onclick = (e) => { const r = e.target.closest('[data-i]'); if (r) select(+r.dataset.i); };
  let dragFrom = -1;
  q('stRows').addEventListener('dragstart', (e) => { const r = e.target.closest('[data-i]'); if (!r) return; dragFrom = +r.dataset.i; e.dataTransfer.effectAllowed = 'move'; });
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
    changed();
  });
  q('stRows').addEventListener('dragend', () => { dragFrom = -1; for (const x of q('stRows').querySelectorAll('.drag-over')) x.classList.remove('drag-over'); });
  q('stSetup').onclick = () => openSetup();

  function openSlides(id) {
    const i = service.slides.findIndex((s) => s.id === id);
    if (!dlg.open) dlg.showModal();
    saved('');
    select(i >= 0 ? i : service.slides.length ? 0 : -1);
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
