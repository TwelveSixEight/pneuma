// The slide editor ("Edit slides", a song, or "Verse design": how scripture looks) and Church setup. All save as you type, through js/store.js.
//
// A slide: { id, label, layout, kicker, title, sub, items, style: { font, size, weight, align, text, accent, bg,
// bgImage, dim, logo } }. Layouts: title (heading + text), verse (a quote and its reference), list (notices),
// giving (a verse beside the giving details from Church setup), logo (the logo full screen), image (a picture).

import { showProblem } from './notify.js';
import { ask } from './confirm.js';
import { bibleBrowser } from './biblepane.js';
import { verseText, refLabel } from './bible.js';
import { uiScale, placePopover } from './scale.js';
import { probe } from './media.js';
import { sliderHTML, setSlider, bindSliders } from './slider.js';
import { stockBrowser, secs } from './stock.js';
import { pics } from './motion.js';
import * as scripture from './scripture.js';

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
// the scripture design's own choices (js/scripture.js says what each does); the first of each is the default
const VERSE_OPTS = {
  refAt: ['top', [['top', 'Above'], ['bottom', 'Below'], ['side', 'Beside'], ['corner', 'Corner']]],
  refLook: ['plain', [['plain', 'Plain'], ['caps', 'Capitals'], ['pill', 'Outline'], ['block', 'Filled']]],
  ver: ['ref', [['ref', 'By reference'], ['corner', 'Corner'], ['off', 'Hidden']]],
  nums: ['auto', [['auto', 'If several'], ['all', 'Always'], ['off', 'Never']]],
  valign: ['middle', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]],
  panel: ['none', [['none', 'Nothing'], ['box', 'Box'], ['frame', 'Frame'], ['band', 'Band']]],
};
const optSeg = (k, label) => `<div class="st-f"><span>${label}</span><div class="seg" role="group" aria-label="${label}" data-sk="${k}">${VERSE_OPTS[k][1].map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div></div>`;
const SAMPLES = [['now', 'On screen'], ['short', 'Short'], ['long', 'Long'], ['many', 'Several verses'], ['word', 'Greek word']];
const COLORS = [['text', 'Text'], ['accent', 'Accent'], ['bg', 'Background']];

export function initStudio(d) {
  const { service, store, icon, esc } = d;
  const fonts = globalThis.PNEUMA_FONTS || [];

  /* ---------------- slide editor ---------------- */
  // filmstrip of real thumbnails | (Bible, when open) | format bar + canvas + layouts | content inspector
  const dlg = document.createElement('dialog');
  dlg.className = 'studio se';
  dlg.innerHTML = `
  <div class="st-head"><h3 id="stHead">Slides</h3><span class="se-count" id="stCount"></span><span class="st-saved" id="stSaved"></span><span class="sp"></span>
    <button type="button" class="se-toggle" data-only="slides" id="stBibleBtn" aria-pressed="false" title="Add verses: browse the Bible and put them on slides">${icon('book', 15)}Bible</button>
    <button type="button" id="stSetup">${icon('church', 15)}Church</button>
    <button type="button" class="icon-btn" data-close title="Close (Esc)">${icon('close', 16)}</button></div>
  <div class="se-body" id="seBody">
    <aside class="se-strip"><div class="se-thumbs" id="stRows"></div>
      <button type="button" class="se-new" data-only="slides" id="stNew">${icon('plus', 14)}New slide</button></aside>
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
        <div class="se-group" id="sAlign" title="Alignment"><button type="button" data-v="center" title="Centre">${icon('alignCenter', 16)}</button><button type="button" data-v="left" title="Left">${icon('alignLeft', 16)}</button><button type="button" data-v="right" data-only="scripture" title="Right"><span class="flip">${icon('alignLeft', 16)}</span></button></div>
        <span class="se-div"></span>
        <div class="se-chips">${COLORS.map(([k, t]) => `<button type="button" class="se-chip" data-color="${k}" title="${t} colour"><i id="chip-${k}"></i>${t}</button>`).join('')}</div>
      </div>
      <div class="se-canvas" id="stCanvas">
        <div class="se-slide frame"><span class="frame-label">Slide <em id="stLook"></em></span>
          <div class="preview"><iframe id="stPrev" src="display.html?still" title="Slide preview" tabindex="-1"></iframe></div>
          <b class="h tl"></b><b class="h tr"></b><b class="h bl"></b><b class="h br"></b></div>
        <div class="st-empty" id="stEmpty" hidden><p data-only="slides">No slides yet.</p><button type="button" class="primary" data-only="slides" data-new>${icon('plus', 15)}Make your first slide</button>
          <p data-only="song">Give the song a name and type or paste its words on the right.<br><small>Each paragraph becomes a slide.</small></p></div>
      </div>
      <div class="se-foot">
        <div class="se-layouts" data-only="slides" id="sLayout" role="radiogroup" aria-label="Layout">${LAYOUTS.map(([v, t]) => `<button type="button" data-v="${v}" title="${t} layout"><span class="lay lay-${v}"><i></i><i></i><i></i></span>${t}</button>`).join('')}</div>
        <div class="se-songopts" data-only="song">
          <span class="se-optlabel">Lines per slide</span>
          <div class="se-step" title="Lines on each slide"><button type="button" data-lines="-1" title="Fewer">${icon('minus', 14)}</button><span class="se-step-v" id="sLines">2</span><button type="button" data-lines="1" title="More">${icon('plus', 14)}</button></div>
          <span class="se-div"></span>
          <button type="button" class="se-opt" id="sShowTitle" aria-pressed="true" title="Song name: at the bottom of each slide"><i></i>Song name</button>
          <button type="button" class="se-opt" id="sShowParts" aria-pressed="true" title="Part names: Chorus / Bridge above those slides"><i></i>Chorus &amp; bridge labels</button>
        </div>
        <div class="se-songopts" data-only="scripture"><span class="se-optlabel">Try it with</span>
          <div class="seg se-samples" id="sSamples" role="group" aria-label="Sample verse">${SAMPLES.map(([v, t]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div></div>
        <span class="sp"></span>
        <button type="button" class="icon-btn" data-only="scripture" id="stReset" title="Put this template back as it came">${icon('restart', 16)}</button>
        <button type="button" class="icon-btn" data-only="slides scripture" id="stDup" title="Duplicate slide">${icon('layers', 16)}</button>
        <button type="button" class="icon-btn danger" id="stDel" title="Delete slide">${icon('trash', 16)}</button>
        <button type="button" class="primary" id="stShow">${icon('tv', 16)}<span>Show on screen</span></button>
      </div>
    </section>
    <aside class="se-insp" id="stInsp">
      <div class="st-sec se-song" data-only="song"><h4>Song</h4>
        <label class="st-f">Name <input id="gName" autocomplete="off" placeholder="e.g. Let It Rain"></label>
        <label class="st-f se-lyrics">Words <em>An empty line starts a new slide. A line like <b>Chorus</b> or <b>[Verse 2]</b> names the part.</em>
          <textarea id="gLyrics" spellcheck="false" placeholder="[Verse 1]&#10;Let it rain, let it rain&#10;Open the floodgates of heaven&#10;&#10;[Chorus]&#10;…"></textarea></label>
      </div>
      <div class="st-sec" data-only="slides"><h4>Content</h4>
        <label class="st-f">Button name <em>on the console’s Service buttons</em><input id="sLabel" maxlength="22" autocomplete="off"></label>
        <label class="st-f" data-w="kicker">Small heading <input id="sKicker" autocomplete="off" placeholder="e.g. This week"></label>
        <label class="st-f" data-w="title"><span id="tTitle">Main text</span><textarea id="sTitle" rows="4"></textarea></label>
        <button type="button" class="se-from-bible" data-w="verse" id="sFromBible">${icon('book', 15)}Choose a verse from the Bible</button>
        <label class="st-f" data-w="items">Items <em>one per line</em><textarea id="sItems" rows="5"></textarea></label>
        <label class="st-f" data-w="sub"><span id="tSub">Bottom line</span><input id="sSub" autocomplete="off"></label>
        <p class="st-note" data-w="giving">Numbers and account names come from Church setup.<button type="button" data-setup="giving">Edit giving details</button></p>
      </div>
      <div class="st-sec" data-only="scripture" id="vName" hidden><h4>Template</h4><label class="st-f">Name <input id="vNameIn" maxlength="28" autocomplete="off"></label></div>
      <div class="st-sec" data-only="scripture"><h4>Reference</h4>
        ${optSeg('refAt', 'Where it goes')}${optSeg('refLook', 'Style')}
        <div class="sl">${sliderHTML('Size', 'data-sr="refSize" data-def="100"', { min: 60, max: 180, home: 100 })}</div></div>
      <div class="st-sec" data-only="scripture"><h4>Version and verse numbers</h4>
        ${optSeg('ver', 'Version name')}${optSeg('nums', 'Verse numbers')}</div>
      <div class="st-sec" data-only="scripture"><h4>Verse</h4>
        ${optSeg('valign', 'Place on the screen')}${optSeg('panel', 'Behind the words')}
        <div class="sl" id="fShade">${sliderHTML('Solid', 'data-sr="shade" data-def="80"', { home: 80 })}</div>
        <label class="switch"><input type="checkbox" id="vQuotes"><span class="track"></span>Quotation marks</label></div>
      <div class="st-sec"><h4>Background</h4>
        <div class="se-bg" id="seBg"><button type="button" class="se-bg-img" id="bgThumb" title="Choose a picture"></button>
          <div class="se-bg-side">
            <div class="se-bg-btns"><button type="button" id="bgUp">${icon('image', 14)}Replace</button><button type="button" id="bgLib" title="Library: moving backgrounds, your Media, and free videos and pictures online">${icon('layers', 14)}Library</button><button type="button" class="icon-btn" id="bgDel" title="Remove the background">${icon('trash', 14)}</button></div>
          </div></div>
        <div class="sl" id="fDim" title="Darken: so the words stand out">${sliderHTML('Darken', 'id="sDim"', { max: 85, home: 40 })}</div>
        <input type="file" id="bgFile" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.mov,.m4v" hidden>
      </div>
      <div class="st-sec"><h4>Logo</h4>
        <label class="switch"><input type="checkbox" id="sLogo"><span class="track"></span>Show the church logo</label>
        <p class="st-note" id="noLogo" hidden>No logo yet.<button type="button" data-setup="logo">Add one</button></p>
      </div>
      <p class="st-tip" id="stTip"></p>
    </aside>
  </div>
  <div class="se-pop" id="fontPop" popover="auto" role="listbox" aria-label="Typeface"></div>
  <div class="se-pop se-cpop" id="colorPop" popover="auto"></div>
  <div class="se-pop se-mpop" id="mediaPop" popover="auto" aria-label="Backgrounds"></div>`;
  document.body.append(dlg);
  const q = (id) => dlg.querySelector('#' + id);
  let cur = -1;
  // two kinds of thing are edited here: the service slides, or one song (its parts are the filmstrip, its look is
  // shared by all of them). target() is what the format bar, background and logo change.
  // And how scripture looks: the filmstrip is the templates, each drawn with the same sample verse.
  let mode = 'slides', song = null, sample = 'short';
  const design = () => service.profile.scripture;
  const verseT = () => scripture.all(design())[cur];
  const verseTarget = { // reads and writes the picked template's style
    get style() { return scripture.styleOf(design(), verseT()?.id); },
    set style(st) { service.profile.scripture = scripture.withStyle(design(), verseT().id, st); },
  };
  const slide = () => (mode === 'slides' ? service.slides[cur] : null);
  const target = () => (mode === 'song' ? song : mode === 'scripture' ? (verseT() ? verseTarget : null) : slide());
  const items = () => (mode === 'song' ? song?.parts || [] : mode === 'scripture' ? scripture.all(design()) : service.slides);
  const SIZES = { min: 60, max: 160, step: 5 };

  // the 1600×900 slide scaled to whatever box it's in (the canvas, and each thumbnail)
  const fitFrame = (f) => new ResizeObserver(() => { f.style.transform = `scale(${f.parentElement.clientWidth / 1600})`; }).observe(f.parentElement);
  const prev = q('stPrev');
  fitFrame(prev);
  // what the projector would get for item i (st: a look to try without saving it)
  const payload = (i, st) => (mode === 'scripture' ? d.scripturePayload(sample, st || scripture.styleOf(design(), items()[i].id)) : mode === 'song' ? d.songPayload(song, i, st)
    : d.payloadFor(st ? { ...service.slides[i], style: st } : service.slides[i]));
  // a dozen templates with moving backgrounds: on the filmstrip each shows its still
  const stillOf = (i) => { const { bgVideo, ...st } = scripture.styleOf(design(), items()[i]?.id); return st.bgImage ? st : { ...st, bgVideo }; };
  const send = (f, i, st) => { try { if (items()[i]) f.contentWindow?.receive?.(payload(i, st)); } catch {} };
  const paint = () => send(prev, cur);
  prev.addEventListener('load', paint);

  // ---- move the words and the logo on a slide: drag them on the canvas; double-click one to put it back.
  // The projector page marks each movable part (data-mv) and places it from slide.style.pos, in % of the screen.
  const pv = prev.parentElement; // .preview: the iframe itself takes no pointer events, so this does
  const mvBox = document.createElement('div');
  mvBox.className = 'se-mv';
  mvBox.hidden = true;
  pv.append(mvBox);
  const PART_NAME = { kicker: 'Small heading', title: 'Main text', sub: 'Bottom line', items: 'Items', logo: 'Logo', giving: 'Giving', ref: 'Reference', ver: 'Version' };
  const frameDoc = () => { try { return prev.contentDocument; } catch { return null; } };
  function partAt(e) {
    const doc = frameDoc();
    if (!doc || mode === 'song' || !target()) return null;
    const r = prev.getBoundingClientRect(), k = r.width / 1600;
    const x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
    let best = null;
    for (const el of doc.querySelectorAll('#stage [data-mv]')) {
      const b = el.getBoundingClientRect(), area = b.width * b.height;
      if (x >= b.left - 6 && x <= b.right + 6 && y >= b.top - 6 && y <= b.bottom + 6 && (!best || area < best.area)) best = { el, area };
    }
    return best?.el || null;
  }
  function outline(el, cls = '') {
    if (!el) { mvBox.hidden = true; return; }
    const b = el.getBoundingClientRect(), k = pv.clientWidth / 1600;
    Object.assign(mvBox.style, { left: `${b.left * k}px`, top: `${b.top * k}px`, width: `${b.width * k}px`, height: `${b.height * k}px` });
    mvBox.dataset.name = mode === 'scripture' && el.dataset.mv === 'title' ? 'Verse' : PART_NAME[el.dataset.mv] || '';
    mvBox.className = `se-mv ${cls}`;
    mvBox.hidden = false;
  }
  let drag = null;
  pv.addEventListener('pointermove', (e) => {
    if (drag) { dragTo(e); return; }
    const el = partAt(e);
    pv.classList.toggle('can-move', !!el);
    outline(el);
  });
  pv.addEventListener('pointerleave', () => { if (!drag) { outline(null); pv.classList.remove('can-move'); } });
  pv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const el = partAt(e);
    if (!el) return;
    e.preventDefault();
    pv.setPointerCapture(e.pointerId);
    const o = target().style?.pos?.[el.dataset.mv] || {};
    const r = prev.getBoundingClientRect();
    drag = { el, key: el.dataset.mv, x0: e.clientX, y0: e.clientY, ox: +o.x || 0, oy: +o.y || 0, x: +o.x || 0, y: +o.y || 0, w: r.width, h: r.height, moved: false };
  });
  function dragTo(e) {
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 3) return; // a click, not a drag
    drag.moved = true;
    let x = drag.ox + ((e.clientX - drag.x0) / drag.w) * 100, y = drag.oy + ((e.clientY - drag.y0) / drag.h) * 100;
    if (Math.abs(x) < 1.2) x = 0; // snaps back onto the layout's own lines
    if (Math.abs(y) < 1.8) y = 0;
    drag.x = Math.max(-60, Math.min(60, x)); drag.y = Math.max(-60, Math.min(60, y));
    drag.el.style.translate = drag.x || drag.y ? `${drag.x}cqw ${drag.y}cqh` : '';
    outline(drag.el, `drag${drag.x === 0 ? ' snap-x' : ''}${drag.y === 0 ? ' snap-y' : ''}`);
  }
  function endDrag() {
    if (!drag) return;
    const d0 = drag;
    drag = null;
    if (d0.moved) setPos(d0.key, d0.x, d0.y);
  }
  pv.addEventListener('pointerup', endDrag);
  pv.addEventListener('pointercancel', endDrag);
  pv.addEventListener('dblclick', (e) => { const el = partAt(e); if (el) setPos(el.dataset.mv, 0, 0); });
  function setPos(key, x, y) {
    const s = target();
    if (!s) return;
    const st = { ...(s.style || {}) };
    const pos = { ...(st.pos || {}) };
    if (x || y) pos[key] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; else delete pos[key];
    if (Object.keys(pos).length) st.pos = pos; else delete st.pos;
    s.style = st;
    changed();
    setTimeout(() => outline(frameDoc()?.querySelector(`#stage [data-mv="${key}"]`)), 80);
  }

  // saving: a moment after the last change
  let saveT = 0;
  function saved(text, cls = '') { for (const el of document.querySelectorAll('.st-saved')) { el.textContent = text; el.className = `st-saved ${cls}`; } }
  function changed({ rows = false } = {}) {
    if (mode === 'song') return songChanged({ rows });
    if (mode === 'scripture') return verseChanged({ rows });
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
  const rowName = (it, i) => (mode === 'scripture' ? it.name : mode === 'song' ? it.group || (i ? '' : 'Start') : it.label || 'Untitled');
  function renderRows() {
    const list = items(), song_ = mode === 'song', verse = mode === 'scripture', using = design()?.use || 'classic';
    const liveAt = song_ ? d.songLiveAt?.(song) ?? -1 : -1;
    q('stRows').innerHTML = list.map((it, i) => `<div class="se-thumb ${i === cur ? 'on' : ''} ${(song_ ? i === liveAt : verse ? false : d.isLive(it)) ? 'live' : ''} ${verse && it.id === using ? 'using' : ''}" ${song_ || verse ? '' : 'draggable="true"'} data-i="${i}" data-tip-all title="${esc(song_ ? it.lines.join(' / ') : rowName(it, i))}">
      <span class="se-n">${i + 1}</span><div class="se-mini"><iframe src="display.html?still" tabindex="-1" aria-hidden="true" loading="lazy"></iframe></div>
      <b>${esc(rowName(it, i)) || '&nbsp;'}</b></div>`).join('');
    q('stCount').textContent = list.length ? `${list.length}` : '';
    q('stRows').querySelectorAll('iframe').forEach((f, i) => { fitFrame(f); f.addEventListener('load', () => send(f, i, verse ? stillOf(i) : undefined)); });
  }
  function updateRow(i) {
    const row = q('stRows').querySelector(`[data-i="${i}"]`), it = items()[i];
    if (!row || !it) return;
    row.querySelector('b').textContent = rowName(it, i);
    if (mode !== 'song') row.title = rowName(it, i);
    send(row.querySelector('iframe'), i, mode === 'scripture' ? stillOf(i) : undefined);
  }
  const repaintRows = () => items().forEach((_, i) => updateRow(i));
  function select(i) {
    cur = Math.max(-1, Math.min(i, items().length - 1));
    for (const r of q('stRows').querySelectorAll('[data-i]')) r.classList.toggle('on', +r.dataset.i === cur);
    q('stRows').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    fill();
    paint();
    bible?.refresh();
  }
  function fill() {
    const s = slide(), t = target();
    dlg.classList.toggle('empty', !items()[cur]);
    dlg.classList.toggle('song-mode', mode === 'song');
    q('stEmpty').hidden = !!items()[cur];
    q('stLook').textContent = d.lookName();
    q('stTip').textContent = mode === 'scripture' ? `Drag the verse, the reference or the version on the slide to move it; double-click one to put it back. Every verse and word study uses the template marked In use. Changes save automatically ${store.where()}.` : mode === 'song' ? `Changes save automatically ${store.where()}. The look applies to every slide of this song.`
      : `Drag the words or the logo on the slide to move them; double-click one to put it back. Drag the slides on the left to reorder the Service buttons. Changes save automatically ${store.where()}.`;
    if (!t) return;
    const st = t.style || (t.style = {});
    if (mode === 'scripture') fillVerse(st);
    if (mode === 'song') {
      q('sLines').textContent = song.linesPer || 2;
      for (const b of dlg.querySelectorAll('[data-lines]')) b.disabled = +b.dataset.lines < 0 ? (song.linesPer || 2) <= 1 : (song.linesPer || 2) >= 6;
      q('sShowTitle').setAttribute('aria-pressed', String(!song.hideTitle));
      q('sShowParts').setAttribute('aria-pressed', String(!song.hideParts));
    }
    fillLook(st);
    if (!s) return;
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
  }
  // format bar, background and logo: the same for a slide and a song
  function fillLook(st) {
    const font = st.font || '';
    q('sFontName').textContent = font || 'Same as verses';
    q('sFontName').style.fontFamily = font ? `'${font}', var(--serif)` : '';
    if (font) globalThis.loadPneumaFont?.(font);
    q('sSizeVal').textContent = `${st.size || 100}%`;
    q('sSizeVal').classList.toggle('def', !st.size);
    for (const b of q('stTools').querySelectorAll('[data-size]')) b.disabled = (+b.dataset.size < 0 ? (st.size || 100) <= SIZES.min : (st.size || 100) >= SIZES.max);
    seg('sWeight', String(st.weight || ''));
    seg('sAlign', st.align || (mode === 'scripture' ? 'left' : 'center'));
    for (const [k] of COLORS) {
      q('chip-' + k).style.background = st[k] || d.lookColor(k);
      q('stTools').querySelector(`[data-color="${k}"]`).classList.toggle('has', !!st[k]);
    }
    const bg = q('bgThumb');
    bg.style.backgroundImage = st.bgImage ? `url("${String(st.bgImage).replace(/"/g, '')}")` : '';
    bg.innerHTML = st.bgVideo ? `<b class="se-bg-vid">${icon('video', 12)}Moving</b>` : st.bgImage ? '' : `${icon('plus', 14)}<span>Add your own</span>`;
    q('seBg').classList.toggle('empty', !st.bgImage && !st.bgVideo);
    q('bgDel').hidden = !st.bgImage && !st.bgVideo;
    q('fDim').hidden = !st.bgImage && !st.bgVideo;
    setSlider(q('sDim'), st.dim ?? 40, own().dim ?? 40);
    q('sLogo').checked = mode === 'song' ? st.logo !== false : !!st.logo; // songs had the corner logo before they had a look
    q('noLogo').hidden = !!service.profile.logo;
  }
  function seg(id, v) { for (const b of q(id).querySelectorAll('button')) { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', String(b.dataset.v === v)); } }

  // how the picked template came, before anything was changed: where a slider goes back to
  const own = () => (mode === 'scripture' && scripture.TEMPLATES.find((t) => t.id === verseT()?.id)?.style) || {};
  bindSliders(dlg);

  // ---- the scripture design's own controls
  function fillVerse(st) {
    const t = verseT(), mine = t.id.startsWith('my-'), using = (design()?.use || 'classic') === t.id;
    for (const g of dlg.querySelectorAll('[data-sk]')) {
      const v = st[g.dataset.sk] || VERSE_OPTS[g.dataset.sk][0];
      for (const b of g.querySelectorAll('button')) { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', String(b.dataset.v === v)); }
    }
    for (const i of dlg.querySelectorAll('[data-sr]')) setSlider(i, st[i.dataset.sr] ?? i.dataset.def, own()[i.dataset.sr] ?? i.dataset.def);
    q('fShade').hidden = !['box', 'band'].includes(st.panel);
    q('vQuotes').checked = !!st.quotes;
    q('vName').hidden = !mine;
    if (document.activeElement !== q('vNameIn')) q('vNameIn').value = t.name;
    q('stDel').hidden = !mine;
    q('stReset').hidden = mine || !scripture.edited(design(), t.id);
    q('stShow').querySelector('span').textContent = using ? 'In use' : 'Use for scripture';
    q('stShow').disabled = using;
    seg('sSamples', sample);
  }
  for (const g of dlg.querySelectorAll('[data-sk]')) g.onclick = (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v; if (!v || !target()) return;
    const k = g.dataset.sk;
    mvBox.hidden = true; // the part it was around is about to move
    style(k, v === VERSE_OPTS[k][0] ? '' : v);
    // moving the reference or the verse somewhere new starts from that place, not from where it was dragged before
    const st = { ...target().style };
    if (st.pos && ['refAt', 'ver', 'valign', 'panel'].includes(k)) { const pos = { ...st.pos }; delete pos[{ refAt: 'ref', ver: 'ver' }[k] || 'title']; if (Object.keys(pos).length) st.pos = pos; else delete st.pos; target().style = st; }
    fill(); changed();
  };
  for (const i of dlg.querySelectorAll('[data-sr]')) i.oninput = () => { style(i.dataset.sr, +i.value === +i.dataset.def ? '' : +i.value); changed(); };
  q('vQuotes').onchange = () => { style('quotes', q('vQuotes').checked || ''); changed(); };
  q('vNameIn').oninput = () => { service.profile.scripture = scripture.withName(design(), verseT().id, q('vNameIn').value.trim() || 'My template'); changed(); };
  q('sSamples').onclick = (e) => {
    const v = e.target.closest('[data-v]')?.dataset.v; if (!v) return;
    sample = v; seg('sSamples', v); paint(); repaintRows();
  };
  q('stReset').onclick = () => { service.profile.scripture = scripture.withoutEdits(design(), verseT().id); fill(); changed(); };
  function verseChanged({ rows = false } = {}) {
    paint();
    if (rows) renderRows(); else updateRow(cur);
    if (q('stReset')) fillVerse(target().style);
    d.onScriptureChanged(); // the verse on the TVs changes with it when this is the template in use
    saved('Saving…');
    clearTimeout(profT);
    profT = setTimeout(saveProfile, 600);
  }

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
  const style = (key, val) => { const s = target(); if (!s) return; s.style = { ...(s.style || {}) }; if (val === '' || val == null) delete s.style[key]; else s.style[key] = val; };
  q('stTools').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !target()) return;
    if (b.dataset.size) {
      const n = Math.max(SIZES.min, Math.min(SIZES.max, (target().style?.size || 100) + SIZES.step * +b.dataset.size));
      style('size', n === 100 ? '' : n);
    } else if (b.id === 'sSizeVal') style('size', '');
    else if (b.closest('#sWeight')) style('weight', b.classList.contains('on') ? '' : b.dataset.v);
    else if (b.closest('#sAlign')) style('align', b.dataset.v === (mode === 'scripture' ? 'left' : 'center') ? '' : b.dataset.v);
    else if (b.id === 'sFontBtn') return openFonts();
    else if (b.dataset.color) return openColor(b);
    else return;
    fill(); changed();
  });

  // pop-overs (font list, colour picker) live in the top layer, so they're never hidden behind the dialog
  function popAt(pop, btn) {
    pop.showPopover();
    const r = btn.getBoundingClientRect(), z = uiScale();
    const w = pop.offsetWidth, h = pop.offsetHeight, W = dlg.getBoundingClientRect().right / z, H = innerHeight / z;
    let top = r.bottom / z + 6;
    if (top + h > H - 8) top = Math.max(8, r.top / z - h - 6);
    placePopover(pop, top, Math.max(8, Math.min(r.left / z, W - w - 8)));
  }
  const groups = [...new Set(fonts.map((f) => f[2]))];
  function openFonts() {
    const curF = target()?.style?.font || '';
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
    const b = e.target.closest('[data-font]'); if (!b || !target()) return;
    send(prev, cur, { ...target().style, font: b.dataset.font || undefined });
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
    const name = COLORS.find((c) => c[0] === colorKey)[1], v = target()?.style?.[colorKey] || '';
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
    const setup = e.target.closest('[data-setup]');
    if (setup) openSetup(setup.dataset.setup || 'church');
    if (e.target.closest('[data-close]')) dlg.close();
    if (e.target.closest('[data-new]')) q('stNew').click();
  });
  q('sDim').oninput = () => { style('dim', +q('sDim').value); changed(); };
  q('sLogo').onchange = () => { style('logo', mode === 'song' ? (q('sLogo').checked ? '' : false) : q('sLogo').checked || ''); changed(); };
  q('bgUp').onclick = () => q('bgFile').click();
  q('bgThumb').onclick = () => q('bgFile').click();
  q('bgFile').onchange = async () => {
    const f = q('bgFile').files[0]; q('bgFile').value = '';
    if (!f) return;
    const video = /^video\//.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name);
    saved(video ? 'Uploading video…' : 'Uploading picture…');
    try {
      if (video) {
        // a moving background: the video loops silently; a still from it shows while it loads
        const t = f.type || (/\.webm$/i.test(f.name) ? 'video/webm' : /\.mov$/i.test(f.name) ? 'video/quicktime' : 'video/mp4');
        const file = f.type ? f : new File([f], f.name, { type: t });
        const info = await probe(file, 'video');
        const url = await store.uploadMedia(file, { onProgress: (x) => saved(`Uploading video… ${Math.round(x * 100)}%`) });
        const poster = info.thumb ? await store.upload(info.thumb, { maxW: 480 }).catch(() => '') : '';
        setBg({ bgVideo: url, bgImage: poster });
      } else setBg({ bgImage: await store.upload(f), bgVideo: '' });
    } catch (err) { saved(video ? 'Video not added' : 'Picture not added', 'err'); showProblem(err, video ? 'Video not added' : 'Picture not added'); }
  };
  function setBg({ bgImage, bgVideo }) {
    style('bgImage', bgImage); style('bgVideo', bgVideo);
    if (target().style.dim == null) style('dim', 40);
    fill(); changed();
  }
  q('bgDel').onclick = () => { style('bgImage', ''); style('bgVideo', ''); fill(); changed(); };
  // the library: what's in Media, Pneuma's moving backgrounds, and free videos and pictures online
  let stock = null;
  q('bgLib').onclick = () => {
    stock ||= stockBrowser({ icon, esc, hint: 'Click to use it as the background', onPick: async (x) => useMedia(await d.addStock(x)) });
    const mine = (service.media || []).slice().sort((a, b) => (b.added || 0) - (a.added || 0));
    q('mediaPop').innerHTML = mine.length ? `<div class="se-fgroup">Your Media</div><div class="media-grid stock-grid">${mine.slice(0, 30).map((m) => `<div class="mtile" data-mid="${esc(m.id)}" role="button" tabindex="0" title="${esc(m.name)}">
      <span class="mthumb"><img class="pic" src="${esc(m.thumb || m.url)}" alt="" decoding="async" draggable="false">${m.kind === 'video' ? `<b class="mdur">${icon('play', 10)}${m.dur ? secs(m.dur) : ''}</b>` : ''}</span>
      <span class="mname">${esc(m.name.replace(/\.[a-z0-9]{2,4}$/i, ''))}</span></div>`).join('')}</div><div class="se-fgroup">Online library</div>` : '';
    q('mediaPop').append(stock.el); pics(q('mediaPop'));
    popAt(q('mediaPop'), q('bgLib'));
  };
  function useMedia(m) {
    if (!m || !target()) return;
    q('mediaPop').hidePopover();
    setBg(m.kind === 'video' ? { bgVideo: m.url, bgImage: m.thumb || '' } : { bgImage: m.url, bgVideo: '' });
  }
  q('mediaPop').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-mid]')) { e.preventDefault(); e.target.click(); } });
  q('mediaPop').addEventListener('click', (e) => {
    const id = e.target.closest('[data-mid]')?.dataset.mid;
    if (id) useMedia((service.media || []).find((x) => x.id === id));
  });

  // ---- the Bible beside the canvas: click a verse to put it on the slide (shift-click for several)
  let bible = null;
  function toggleBible(on = q('stBible').hidden, { remember = true } = {}) {
    if (on && !bible) {
      bible = bibleBrowser({
        icon, esc, key: 'pneuma-bible-editor1',
        hint: () => { const l = slide()?.layout; return l === 'verse' || l === 'giving' ? 'Click a verse to put it on this slide. Shift-click to take several.' : 'Click a verse to make a new verse slide.'; },
        onPick: pickVerse,
        ...(d.bible || {}),
      });
      q('stBible').append(bible.el);
    }
    q('stBible').hidden = !on;
    q('seBody').classList.toggle('with-bible', on);
    q('stBibleBtn').setAttribute('aria-pressed', String(on));
    q('stBibleBtn').classList.toggle('on', on);
    if (remember) try { localStorage.setItem('pneuma-editor-bible', on ? '1' : ''); } catch {}
    if (on) { bible.refresh(); bible.focus(); }
  }
  function pickVerse(r, shown = {}) {
    let words = shown.words;
    if (!words) { words = []; for (let v = r.v1; v <= (r.v2 || r.v1); v++) words.push(verseText(r.book, r.ch, v)); }
    // the reference names the version when it isn't the KJV ("John 3:16 NIV")
    const label = refLabel({ book: r.book, ch: r.ch, v1: r.v1, v2: r.v2 }) + (shown.abbr && shown.abbr !== 'KJV' ? ` ${shown.abbr}` : '');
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
    if (mode === 'scripture') {
      const [n, id] = scripture.withCopy(design(), verseT().id, `${verseT().name} copy`.slice(0, 28));
      service.profile.scripture = n;
      cur = items().findIndex((t) => t.id === id);
      changed({ rows: true }); select(cur); q('vNameIn').select();
      return;
    }
    const s = slide(); if (!s) return;
    service.slides.splice(cur + 1, 0, { ...structuredClone(s), id: `my-${Date.now().toString(36)}`, label: `${s.label} copy`.slice(0, 22) });
    cur += 1; changed({ rows: true }); select(cur);
  };
  q('stDel').onclick = async () => {
    if (mode === 'song') {
      if (!song.name && !song.parts.length) return dlg.close();
      if (!(await ask(q('stDel'), { title: `Delete “${song.name || 'this song'}”?`, body: 'Its words and look are removed from your songs.' }))) return;
      clearTimeout(songT);
      if (await d.deleteSong(song)) { song = null; dlg.close(); }
      return;
    }
    if (mode === 'scripture') {
      const t = verseT();
      if (!t || !(await ask(q('stDel'), { title: `Delete the template “${t.name}”?`, body: 'Scripture goes back to Classic if this one is in use.' }))) return;
      service.profile.scripture = scripture.without(design(), t.id);
      cur = Math.min(cur, items().length - 1);
      changed({ rows: true }); select(cur);
      return;
    }
    const s = slide(); if (!s || !(await ask(q('stDel'), { title: `Delete the slide “${s.label}”?`, body: 'Its Service button goes too.' }))) return;
    service.slides.splice(cur, 1);
    cur = Math.min(cur, service.slides.length - 1);
    changed({ rows: true }); select(cur);
  };
  q('stShow').onclick = async () => {
    if (mode === 'scripture') {
      const t = verseT(); if (!t) return;
      service.profile.scripture = scripture.withUse(design(), t.id);
      d.scriptureUsed(t.name);
      for (const r of q('stRows').children) r.classList.toggle('using', +r.dataset.i === cur);
      changed();
      return;
    }
    if (mode === 'song') { if (song?.parts[cur] && await saveSongNow()) { d.showSong(song, cur); renderRows(); select(cur); } return; }
    if (slide()) { d.showSlide(slide()); renderRows(); select(cur); }
  };
  q('stRows').onclick = (e) => { const r = e.target.closest('[data-i]'); if (r) select(+r.dataset.i); };
  q('stRows').addEventListener('dblclick', (e) => { if (e.target.closest('[data-i]')) q('stShow').click(); });
  let dragFrom = -1;
  q('stRows').addEventListener('dragstart', (e) => { const r = e.target.closest('[data-i]'); if (!r || mode !== 'slides') return; dragFrom = +r.dataset.i; r.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items().length) select(Math.max(0, Math.min(items().length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)))); }
  });
  q('stSetup').onclick = () => openSetup();

  function setMode(m) {
    mode = m;
    for (const el of dlg.querySelectorAll('[data-only]')) el.hidden = !el.dataset.only.split(' ').includes(m);
    q('stHead').textContent = { song: 'Song', scripture: 'Verse design' }[m] || 'Slides';
    q('stDel').title = { song: 'Delete song', scripture: 'Delete this template' }[m] || 'Delete slide';
    q('stDup').title = m === 'scripture' ? 'Save a copy as your own template' : 'Duplicate slide';
    q('stDel').hidden = false; q('stShow').disabled = false;
    q('stShow').querySelector('span').textContent = 'Show on screen';
    dlg.classList.toggle('verse-mode', m === 'scripture');
    if (m !== 'slides') toggleBible(false, { remember: false });
  }
  function openSlides(id) {
    flushSong();
    setMode('slides');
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

  // how scripture looks: pick a template, change anything about it
  function openScripture(id) {
    flushSong();
    setMode('scripture');
    sample = d.hasLiveVerse() ? 'now' : sample === 'now' ? 'short' : sample;
    q('sSamples').querySelector('[data-v="now"]').hidden = !d.hasLiveVerse();
    if (!dlg.open) dlg.showModal();
    saved('');
    cur = Math.max(0, items().findIndex((t) => t.id === (id || design()?.use || 'classic')));
    renderRows();
    select(cur);
  }

  /* ---- songs: the same canvas and look controls; the words on the right make the slides on the left ---- */
  let songT = 0, rowsT = 0, songSaved = true;
  function openSong(s = null) {
    flushSong();
    song = s || { category: 'song', name: '', lyrics: '', linesPer: 2, parts: [], style: {} };
    song.style ||= {};
    if (song.lyrics == null) song.lyrics = d.lyricsText(song); // songs made before the words were kept as typed
    setMode('song');
    if (!dlg.open) dlg.showModal();
    saved(s ? '' : 'Not saved yet');
    q('gName').value = song.name || '';
    q('gLyrics').value = song.lyrics || '';
    const live = d.songLiveAt?.(song) ?? -1;
    cur = song.parts.length ? Math.max(0, live) : -1;
    renderRows();
    select(cur);
    q(s ? 'gLyrics' : 'gName').focus();
  }
  function reparse() {
    song.parts = d.parseLyrics(song.lyrics || '', song.linesPer || 2);
    if (cur >= song.parts.length || cur < 0) cur = song.parts.length ? Math.min(Math.max(cur, 0), song.parts.length - 1) : -1;
  }
  // a song is kept once it has a name and some words; until then it's only a draft in this window
  function songChanged({ rows = false } = {}) {
    if (rows) { renderRows(); select(cur); } else { paint(); repaintRows(); }
    songSaved = false;
    if (!song.name.trim() || !song.parts.length) { saved(song.name.trim() ? 'Add the words to save it' : 'Give it a name to save it'); return; }
    saved('Saving…');
    clearTimeout(songT);
    songT = setTimeout(saveSongNow, 700);
  }
  async function saveSongNow() {
    clearTimeout(songT);
    if (!song || !song.name.trim() || !song.parts.length) return false;
    if (songSaved && d.hasSong(song)) return true;
    const ok = await d.saveSong(song);
    songSaved = ok;
    saved(ok ? `Saved ${store.where()}` : 'Not saved', ok ? 'ok' : 'err');
    return ok;
  }
  function flushSong() { if (mode === 'song' && song && !songSaved) saveSongNow(); }
  q('gName').addEventListener('input', () => { song.name = q('gName').value; songChanged(); });
  q('gLyrics').addEventListener('input', () => {
    song.lyrics = q('gLyrics').value;
    const before = song.parts.length;
    reparse();
    paint();
    // the filmstrip is rebuilt a moment after typing stops (each thumbnail is a little projector page)
    clearTimeout(rowsT);
    rowsT = setTimeout(() => { if (mode === 'song') { renderRows(); select(cur); } }, before === song.parts.length ? 120 : 350);
    dlg.classList.toggle('empty', !song.parts[cur]); q('stEmpty').hidden = !!song.parts[cur];
    songSaved = false;
    if (!song.name.trim() || !song.parts.length) { saved(song.name.trim() ? 'Add the words to save it' : 'Give it a name to save it'); return; }
    saved('Saving…'); clearTimeout(songT); songT = setTimeout(saveSongNow, 900);
  });
  // clicking a slide on the left puts the cursor on its words
  q('stRows').addEventListener('click', (e) => {
    const r = e.target.closest('[data-i]'); if (!r || mode !== 'song') return;
    const at = d.lyricsOffset?.(song.lyrics, song.linesPer || 2, +r.dataset.i);
    if (at) { const ta = q('gLyrics'); ta.focus({ preventScroll: true }); ta.setSelectionRange(at[0], at[1]); }
  });
  dlg.querySelector('.se-songopts').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || !song) return;
    if (b.dataset.lines) { song.linesPer = Math.max(1, Math.min(6, (song.linesPer || 2) + +b.dataset.lines)); reparse(); fill(); songChanged({ rows: true }); return; }
    if (b.id === 'sShowTitle') song.hideTitle = !song.hideTitle || undefined;
    if (b.id === 'sShowParts') song.hideParts = !song.hideParts || undefined;
    fill(); songChanged();
  });
  dlg.addEventListener('close', () => { flushSong(); for (const p of dlg.querySelectorAll(':popover-open')) p.hidePopover(); });

  /* ---------------- church setup ---------------- */
  // Focused editors: each one shows only the thing being changed (name, logo, colours, giving, pastor notes).
  // No sidebar, no scrolling through every setting.
  const su = document.createElement('dialog');
  su.className = 'studio setup';
  su.innerHTML = `
  <div class="st-head"><h3 id="suHead">Church name</h3><span class="st-saved"></span><span class="sp"></span>
    <button type="button" class="icon-btn" data-close title="Close (Esc)">${icon('close', 16)}</button></div>
  <div class="su-body">
    <section class="su-sec" data-sec-box="church">
      <p class="su-lead">The name your church goes by on the projector and in the console.</p>
      <label class="st-f">Name <input id="uName" autocomplete="off" placeholder="e.g. Grace Chapel International"></label>
    </section>
    <section class="su-sec" data-sec-box="logo" hidden>
      <p class="su-lead">Shown in the corner of slides and on the Logo slide.</p>
      <div class="su-logo" id="uLogoBoxes"><div class="box dk" id="uLogoDk">No logo</div><div class="box lt" id="uLogoLt">No logo</div></div>
      <div class="thumb" style="grid-template-columns:1fr"><div class="btns"><button type="button" id="uLogoUp">Upload logo…</button><button type="button" id="uLogoDel">Remove</button></div></div>
      <div class="st-f">On slides, show it in<div class="seg" id="uLogoMode"><button type="button" data-v="original">Its own colours</button><button type="button" data-v="white">One colour (white on dark)</button></div>
        <em>A logo made of white or single-colour artwork usually looks best in one colour.</em></div>
      <input type="file" id="uLogoFile" accept="image/png,image/svg+xml,image/webp,image/jpeg" hidden>
    </section>
    <section class="su-sec" data-sec-box="colours" hidden>
      <p class="su-lead">Used by the Church dark and Church light looks (press T on the console to switch looks).</p>
      <div class="su-cols">${['dark', 'light'].map((m) => `<div class="su-look"><b style="font-size:12px">${m === 'dark' ? 'Church dark' : 'Church light'}</b>
        <div class="sample" id="uSample-${m}"><span>Welcome <i>home</i></span></div>
        ${COLORS.map(([k, t]) => `<div class="swatch"><input type="color" id="u-${m}-${k}"><code>${t}</code><span></span></div>`).join('')}</div>`).join('')}</div>
      <div><button type="button" id="uColorsReset">Reset to Pneuma’s colours</button></div>
    </section>
    <section class="su-sec" data-sec-box="giving" hidden>
      <p class="su-lead">Shown on slides with the Giving layout, up to three. Mobile money, bank transfer, a giving link: anything you give by.</p>
      <div class="give-list" id="uGive"></div>
      <div><button type="button" id="uGiveAdd">${icon('plus', 14)}Add a way to give</button></div>
    </section>
    <section class="su-sec" data-sec-box="preaching" hidden>
      <p class="su-lead">Optional. Helps the AI follow sermons: how verses are called, habits, phrases. Plain sentences.</p>
      <label class="st-f"><textarea id="uPreach" rows="12" placeholder="e.g. He calls verses as “give me Romans 8”, then reads a few verses at a time. He often says “turn with me to…” a minute before reading."></textarea></label>
    </section>
  </div>`;
  document.body.append(su);
  const u = (id) => su.querySelector('#' + id);
  const SETUP_TITLES = { church: 'Church name', logo: 'Church logo', colours: 'Church colours', giving: 'Giving details', preaching: 'How your pastor preaches' };
  function showSetupSection(name = 'church') {
    if (!SETUP_TITLES[name]) name = 'church';
    for (const p of su.querySelectorAll('[data-sec-box]')) p.hidden = p.dataset.secBox !== name;
    u('suHead').textContent = SETUP_TITLES[name];
    su.querySelector('.su-body').scrollTop = 0;
  }
  let profT = 0;
  function profileChanged() {
    d.onProfileChanged();
    paint();
    saved('Saving…');
    clearTimeout(profT);
    profT = setTimeout(saveProfile, 600);
  }
  async function saveProfile() {
    try { await store.save('profile', service.profile); saved(`Saved ${store.where()}`, 'ok'); } catch (err) { saved('Not saved', 'err'); showProblem(err, 'Changes not saved', { key: 'save' }); }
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
    const giving = service.profile.giving || [];
    u('uGive').innerHTML = giving.map((g, i) => `<div class="give-row" data-g="${i}">
      <div class="give-head"><span>Giving option ${i + 1}</span><button type="button" data-gdel="${i}" title="Remove this option">${icon('close', 14)}</button></div>
      <div class="give-grid">
        <label>How<input data-k="label" placeholder="e.g. MTN MoMo, Bank" value="${esc(g.label)}"></label>
        <label>Number / account<input data-k="number" placeholder="e.g. 024 000 0000" value="${esc(g.number)}"></label>
        <label class="wide">Account name<input data-k="name" placeholder="Name on the account" value="${esc(g.name)}"></label>
        <label class="wide"><span>Note <em>optional</em></span><input data-k="note" placeholder="e.g. reference: your name + Tithe" value="${esc(g.note)}"></label>
      </div>
    </div>`).join('');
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

  function openSetup(section = 'church') {
    fillSetup();
    showSetupSection(section);
    saved('');
    if (!su.open) su.showModal();
    if (section === 'church') { u('uName').focus(); u('uName').select(); }
  }

  // the editor opened on a fresh slide, added after the last one
  function newSlide() { openSlides(service.slides.at(-1)?.id); q('stNew').click(); }

  return { openScripture, openSlides, newSlide, openSetup, openSong };
}
