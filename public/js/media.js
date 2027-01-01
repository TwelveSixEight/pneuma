// The Media library: the church's pictures and videos, in the dock's fourth tab. Click one to put it on the TVs;
// a video gets play / pause / jump / loop / sound controls while it's up. Files are kept by js/store.js (the laptop's
// library/media, Supabase storage for pictures and R2 for videos online, this browser for pictures only), and the
// list itself is the library's "media" part:
//   { id, name, kind: 'image' | 'video', url, thumb, type, size, w, h, dur, added, fit, loop, muted, from }
// Beside them, the online library (js/stock.js): one click puts a video or picture on the TVs and into Media. It plays
// from where it was found at first (remote: true) while the church's own copy is saved (src: its id in the library).

import { stockBrowser } from './stock.js';
import { enter, flip, pics, swap } from './motion.js';
import { mediaKind, IMAGE_EXT, VIDEO_EXT } from './formats.js';

const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const sizeOf = (n) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const once = (el, ev, ms) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timed out')), ms);
  el.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(t); rej(new Error('unreadable')); }, { once: true });
});

// a small JPEG of the picture, or of a frame a little way into the video, plus its size and length
export async function probe(file, kind) {
  const url = URL.createObjectURL(file);
  try {
    let src, w, h, dur;
    if (kind === 'image') {
      src = new Image();
      src.src = url;
      await once(src, 'load', 20000).catch(() => { throw new Error('this picture can’t be opened'); });
      w = src.naturalWidth || 1920; h = src.naturalHeight || 1080;
    } else {
      src = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', playsInline: true, src: url });
      await once(src, 'loadedmetadata', 20000).catch(() => { throw new Error('this video won’t play in a browser: convert it to MP4 (H.264) first; HandBrake is free'); });
      if (!src.videoWidth) throw new Error('there’s no picture in this video (sound only?)');
      w = src.videoWidth; h = src.videoHeight; dur = src.duration;
      src.currentTime = Math.min(1.5, (dur || 0) / 3);
      await once(src, 'seeked', 15000).catch(() => {});
    }
    const c = document.createElement('canvas');
    c.width = 480; c.height = Math.max(1, Math.round(480 * h / w));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.78));
    return { w, h, dur, thumb: blob && new File([blob], 'thumb.jpg', { type: 'image/jpeg' }) };
  } finally { URL.revokeObjectURL(url); }
}

// files dropped on the page, folders included (every file inside, with its path)
export async function droppedFiles(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(dt.files || [])];
  const out = [];
  const walk = async (e, path) => {
    if (e.isFile) { const f = await new Promise((res, rej) => e.file(res, rej)); out.push(Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name })); return; }
    const r = e.createReader();
    for (let batch; (batch = await new Promise((res, rej) => r.readEntries(res, rej))).length;) for (const x of batch) await walk(x, `${path}${e.name}/`);
  };
  for (const e of entries) await walk(e, '');
  return out;
}

export function initMedia(d) {
  // d: { service, store, esc, icon, ask, notify, showProblem, putUp(payload), update(payload), live(), noteOperator, saved() }
  const $ = (id) => document.getElementById(id);
  const { esc, icon } = d;
  const sec = document.querySelector('.deck [data-sec="media"]');
  sec.innerHTML = `
    <div class="ph sub"><span class="dot c-pink"><i data-icon="image" data-size="13"></i></span><h2>Media</h2><span id="mediaCount" class="ph-aside"></span>
      <button id="mediaImportBtn" class="chip-btn" title="Import: songs, pictures and videos from EasyWorship, ProPresenter, OpenLP, FreeShow and others">${icon('download', 13)}Import</button>
      <button id="mediaAddBtn" class="chip-btn" title="Add pictures or videos">${icon('plus', 13)}Add</button></div>
    <div class="seg media-tabs" id="mediaTabs" role="group" aria-label="Media library"><button type="button" data-tab="mine">${icon('folder', 14)}Yours</button><button type="button" data-tab="online">${icon('globe', 14)}Online library</button></div>
    <label class="filter" id="mediaFilter" hidden>${icon('search', 15)}<input id="mediaSearch" placeholder="Filter pictures and videos" autocomplete="off" spellcheck="false"></label>
    <div id="mediaNow" class="media-now" hidden></div>
    <div id="mediaUp" class="media-up" hidden></div>
    <div id="mediaGrid" class="media-grid"></div>
    <div id="mediaOnline" hidden></div>
    <input type="file" id="mediaFile" multiple accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,video/mp4,video/webm,video/quicktime,.mov,.m4v" hidden>
    <div class="media-drop" aria-hidden="true">${icon('upload', 28)}<b>Drop to add to Media</b><span>Pictures and MP4, WebM or MOV videos</span></div>`;
  const list = () => d.service.media || (d.service.media = []);
  // uploads in progress, counted together: files and bytes for the whole batch, so one bar covers them all
  const NO_UP = () => ({ queue: [], done: 0, total: 0, bytes: 0, sent: 0, size: 0, frac: 0 });
  let up = NO_UP();

  /* ---- yours, or the online library ---- */
  let tab = 'mine';
  const at = { mine: 0, online: 0 };
  const stock = stockBrowser({
    icon, esc, hint: 'Click to put it on screen',
    has: (x) => list().find((m) => m.src === x.id),
    liveId: () => d.live()?.id,
    onPick: (x) => addStock(x, { show: true }),
    onAdd: (x) => addStock(x),
  });
  $('mediaOnline').append(stock.el);
  function openTab(t) {
    if (t === tab && $('mediaTabs').querySelector('.on')) return;
    const was = tab; tab = t;
    for (const b of $('mediaTabs').querySelectorAll('button')) { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-pressed', String(b.dataset.tab === t)); }
    const on = t === 'online', mine = $('mediaGrid'), online = $('mediaOnline');
    at[was] = sec.scrollTop; // each side keeps its own place
    swap(on ? mine : online, on ? online : mine, () => { online.hidden = !on; mine.hidden = on; render(); sec.scrollTop = at[t]; }, { x: on ? 44 : -44, scroller: sec });
  }
  $('mediaTabs').onclick = (e) => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) openTab(t); };
  async function addStock(x, { show = false } = {}) {
    let m = list().find((y) => y.src === x.id);
    if (!m) {
      m = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: x.name, kind: x.kind, url: x.url, thumb: x.thumb, w: x.w, h: x.h, ...(x.dur ? { dur: x.dur } : {}), added: Date.now(),
        fit: 'cover', loop: x.kind === 'video', muted: x.kind === 'video', from: x.own ? 'Pneuma' : 'the online library', src: x.id, ...(x.page ? { page: x.page, credit: x.credit } : {}), ...(x.own ? {} : { remote: true }) };
      list().push(m);
      if (!show) d.noteOperator(`added ${m.name} to Media from the online library`);
      saveList(true);
    }
    if (show) putUp(m); else render();
    keepCopies();
    return m;
  }
  // save our own copy of each one still playing from the internet, one at a time; anything using the old address follows
  let keeping = null;
  const failed = new Set();
  function keepCopies() {
    if (!d.store.canKeep()) return null;
    return (keeping ||= (async () => {
      for (let m; (m = list().find((x) => x.remote && !failed.has(x.id)));) {
        const was = m.url, wasThumb = m.thumb;
        try {
          const r = await d.store.keepRemote(was, m.kind);
          const thumb = m.kind === 'video' ? await d.store.keepRemote(wasThumb, 'image', { maxW: 480 }).then((t) => t.url).catch(() => wasThumb) : '';
          if (!list().includes(m)) { for (const u of [r.url, thumb]) if (u !== wasThumb) d.store.removeMedia(u); continue; } // deleted meanwhile
          Object.assign(m, { url: r.url, size: r.size, thumb });
          delete m.remote;
          await saveList(true);
          await d.moved({ [was]: r.url, ...(wasThumb ? { [wasThumb]: thumb || r.url } : {}) });
        } catch (err) {
          failed.add(m.id); // tried again the next time the console opens
          d.notify('warn', `${m.name} plays from the internet for now`, 'Your own copy couldn’t be saved. Pneuma tries again the next time you open it.', { key: 'media-keep', detail: err.message });
        }
        render();
      }
    })().finally(() => { keeping = null; }));
  }

  /* ---- the grid ---- */
  function render() {
    const all = list();
    const q = $('mediaSearch').value.trim().toLowerCase();
    const shown = (q ? all.filter((m) => m.name.toLowerCase().includes(q)) : all).slice().sort((a, b) => (b.added || 0) - (a.added || 0));
    const live = d.live();
    $('mediaCount').textContent = q ? `${shown.length} of ${all.length}` : all.length ? `${all.length}` : '';
    $('mediaFilter').hidden = all.length < 6 || tab === 'online';
    if (tab === 'online') stock.refresh();
    const glide = flip($('mediaGrid'), '.mtile', (t) => t.dataset.id), had = new Set([...$('mediaGrid').querySelectorAll('.mtile')].map((t) => t.dataset.id));
    $('mediaGrid').innerHTML = shown.length ? shown.map((m) => `<div class="mtile ${live?.id === m.id ? 'live' : ''}" data-id="${esc(m.id)}" role="button" tabindex="0"
        title="${esc(m.name)} · ${m.kind === 'video' ? `video, ${fmt(m.dur)}` : 'picture'}${m.w ? ` · ${m.w}×${m.h}` : ''}${m.size ? ` · ${sizeOf(m.size)}` : ''}${m.from ? ` · from ${esc(m.from)}` : ''}">
        <span class="mthumb">${m.thumb || m.kind === 'image' ? `<img class="pic" src="${esc(m.thumb || m.url)}" alt="" decoding="async" draggable="false">` : ''}
          ${m.kind === 'video' ? `<b class="mdur">${icon('play', 10)}${fmt(m.dur)}</b>` : ''}${m.remote && live?.id !== m.id ? `<b class="mlive" title="${d.store.canKeep() && !failed.has(m.id) ? 'Your own copy is being saved' : 'Needs the internet to play'}">${keeping && !failed.has(m.id) ? 'Saving a copy…' : 'Online'}</b>` : ''}
          ${live?.id === m.id ? `<b class="mlive"><i class="mn-dot"></i>On screen</b>
            <button type="button" class="mfill ${live.fit === 'cover' ? 'on' : ''}" data-fill title="${live.fit === 'cover' ? 'Fit the screen (black bars where it doesn’t fit)' : 'Fill the whole screen (the edges may be cut off)'}">${icon('expand', 12)}Fill</button>` : ''}</span>
        <span class="mname">${esc(m.name.replace(/\.[a-z0-9]{2,4}$/i, ''))}</span>
        <button type="button" class="mdel icon-btn" data-del="${esc(m.id)}" title="Delete">${icon('trash', 13)}</button></div>`).join('')
      : all.length ? `<div class="song-empty small"><p><b>Nothing called “${esc(q)}”</b>Try another word from its file name.</p></div>`
      : `<div class="song-empty">
          <span class="song-empty-art media-art" aria-hidden="true"><i></i><i></i><i></i>${icon('image', 22)}</span>
          <p><b>Your pictures and videos live here</b>Announcements, backgrounds, sermon illustrations and videos. Click one to put it on the TVs.</p>
          <div class="se-acts"><button type="button" class="primary" data-add>${icon('plus', 14)}Add pictures or videos</button><button type="button" data-online>${icon('globe', 14)}Browse the online library</button><button type="button" data-import>${icon('download', 14)}Import from another program</button></div>
          <small>${d.store.canStoreVideo() ? 'Or drag files and folders here.' : 'Or drag pictures here. Videos need a Pneuma account.'}</small></div>`;
    pics($('mediaGrid')); glide();
    if (had.size) for (const t of $('mediaGrid').querySelectorAll('.mtile')) if (!had.has(t.dataset.id)) enter(t, { y: 10 });
    renderNow();
  }
  $('mediaSearch').oninput = render;
  $('mediaAddBtn').onclick = (e) => { e.stopPropagation(); $('mediaFile').click(); };
  $('mediaImportBtn').onclick = (e) => { e.stopPropagation(); d.openImport(); };
  $('mediaFile').onchange = () => { const f = [...$('mediaFile').files]; $('mediaFile').value = ''; openTab('mine'); addFiles(f); };
  $('mediaGrid').onclick = async (e) => {
    if (e.target.closest('[data-add]')) return $('mediaFile').click();
    if (e.target.closest('[data-online]')) return openTab('online');
    if (e.target.closest('[data-import]')) return d.openImport();
    if (e.target.closest('[data-fill]')) { const p = d.live(); if (p) setOpt('fit', p.fit === 'cover' ? 'contain' : 'cover'); return; }
    const del = e.target.closest('[data-del]');
    if (del) return remove(list().find((m) => m.id === del.dataset.del), del);
    const t = e.target.closest('[data-id]');
    if (t) putUp(list().find((m) => m.id === t.dataset.id));
  };
  $('mediaGrid').onkeydown = (e) => { if (e.key === 'Enter' && e.target.dataset.id) putUp(list().find((m) => m.id === e.target.dataset.id)); };

  // drag files (or a folder) onto the Media tab
  let dragDepth = 0;
  sec.addEventListener('dragenter', (e) => { if (![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); dragDepth++; sec.classList.add('dropping'); });
  sec.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  sec.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; sec.classList.remove('dropping'); } });
  sec.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; sec.classList.remove('dropping');
    const files = await droppedFiles(e.dataTransfer);
    openTab('mine');
    const media = files.filter((f) => mediaKind(f.name, f.type));
    // songs or another program's files dropped here go through the importer
    if (media.length < files.length) d.openImport(files); else addFiles(media);
  });

  /* ---- putting one on the TVs, and the controls while it's up ---- */
  const payloadOf = (m, play) => ({ type: 'media', id: m.id, label: m.name, kind: m.kind, url: m.url, fit: m.fit || 'contain', loop: !!m.loop, muted: !!m.muted,
    ...(m.kind === 'video' ? { play: play || { state: 'play', pos: 0, at: Date.now(), seq: Date.now() } } : {}) });
  function putUp(m) {
    if (!m) return;
    d.noteOperator(`put up the ${m.kind === 'video' ? 'video' : 'picture'} ${m.name}`);
    d.putUp(payloadOf(m));
    render();
  }
  const liveItem = () => { const p = d.live(); return p ? list().find((m) => m.id === p.id) : null; };
  // where the video is now, worked out from when it was last started (the TVs play it themselves)
  function position(p = d.live()) {
    const pl = p?.play;
    if (!pl) return 0;
    let t = pl.pos + (pl.state === 'play' ? (Date.now() - pl.at) / 1000 : 0);
    const dur = liveItem()?.dur || 0;
    if (dur) t = p.loop ? t % dur : Math.min(t, dur);
    return t;
  }
  function control(state, pos = position()) {
    const p = d.live();
    if (!p || p.kind !== 'video') return;
    d.update({ ...p, play: { state, pos, at: Date.now(), seq: Date.now() } });
    renderNow();
  }
  function setOpt(k, v) {
    const p = d.live(), m = liveItem();
    if (!p || !m) return;
    m[k] = v;
    d.update({ ...p, [k]: v }); // same play seq: the TVs keep playing, only the setting changes
    saveList();
    renderNow();
  }
  // a video's controls under the title (a picture needs none: its tile shows it's on screen, with Fill)
  function renderNow() {
    const p = d.live(), m = liveItem(), box = $('mediaNow');
    box.hidden = !p || !m || m.kind !== 'video';
    if (box.hidden) return;
    const on = p.play?.state === 'play', dur = m.dur || 0;
    box.innerHTML = `<div class="mn-bar"><button type="button" class="icon-btn mn-play ${on ? 'on' : ''}" data-c="toggle" title="${on ? 'Pause (space)' : 'Play (space)'}">${icon(on ? 'pause' : 'play', 16)}</button>
        <button type="button" class="icon-btn" data-c="restart" title="From the start">${icon('restart', 15)}</button>
        <span class="seek" style="--p:${position(p) / Math.max(1, dur)}"><i></i><input type="range" class="mn-seek" min="0" max="${Math.max(1, dur).toFixed(2)}" step="0.1" value="${position(p).toFixed(2)}" aria-label="Position">
          <span class="seek-tip"><video muted playsinline preload="auto"></video><b></b></span></span>
        <span class="mn-time"><span id="mnAt">${fmt(position(p))}</span> / ${fmt(dur)}</span></div>
      <button type="button" class="mn-opt ${p.loop ? 'on' : ''}" data-c="loop" title="Loop">${icon('repeat', 14)}Loop</button>
      <button type="button" class="mn-opt ${p.muted ? '' : 'on'}" data-c="sound" title="Sound: plays on the projector computer">${icon(p.muted ? 'volumeOff' : 'volume', 14)}${p.muted ? 'Silent' : 'Sound'}</button>`;
  }
  $('mediaNow').onclick = (e) => {
    const c = e.target.closest('[data-c]')?.dataset.c;
    const p = d.live();
    if (!c || !p) return;
    if (c === 'toggle') control(p.play?.state === 'play' ? 'pause' : 'play');
    if (c === 'restart') control('play', 0);
    if (c === 'loop') setOpt('loop', !p.loop);
    if (c === 'sound') setOpt('muted', !p.muted);
  };
  const seekTo = (s, v) => { s.parentElement.style.setProperty('--p', v / s.max); $('mnAt').textContent = fmt(v); };
  let seeking = false; // a hand on the playhead: the video's own time doesn't move it meanwhile
  $('mediaNow').oninput = (e) => { if (e.target.classList.contains('mn-seek')) { seeking = true; seekTo(e.target, +e.target.value); } };
  // pointing at the line shows that moment of the video under it
  $('mediaNow').addEventListener('pointermove', (e) => {
    const box = e.target.closest?.('.seek'), m = liveItem(); if (!box || !m) return;
    const r = box.getBoundingClientRect(), at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = box.querySelector('video'), t = at * box.querySelector('.mn-seek').max;
    box.style.setProperty('--at', at);
    box.querySelector('b').textContent = fmt(t);
    if (!v.src) { v.poster = m.thumb || ''; v.src = m.url; } // its still until the moment is ready
    v.dataset.t = t;
    if (!v.seeking) v.currentTime = t;
    v.onloadedmetadata = v.onseeked = () => { if (Math.abs(v.currentTime - v.dataset.t) > .15) v.currentTime = +v.dataset.t; };
  });
  $('mediaNow').onchange = (e) => { if (e.target.classList.contains('mn-seek')) { seeking = false; const kept = document.activeElement === e.target; control(d.live()?.play?.state || 'pause', +e.target.value); if (kept) $('mediaNow').querySelector('.mn-seek')?.focus(); } };
  (function glide() { // the playhead moves with the picture, not in jumps
    requestAnimationFrame(glide);
    const p = d.live(), s = !seeking && p?.play?.state === 'play' && !$('mediaNow').hidden && $('mediaNow').querySelector('.mn-seek');
    if (s) s.parentElement.style.setProperty('--p', Math.min(1, position(p) / s.max));
  })();
  setInterval(() => {
    const p = d.live();
    if (!p?.play || $('mediaNow').hidden) return;
    const seek = $('mediaNow').querySelector('.mn-seek');
    if (seek && !seeking) { seek.value = position(p); seekTo(seek, position(p)); }
    // a video that's not looping has ended: show it as paused at the end
    const dur = liveItem()?.dur;
    if (p.play.state === 'play' && !p.loop && dur && position(p) >= dur) { d.update({ ...p, play: { ...p.play, state: 'pause', pos: dur, seq: p.play.seq } }); renderNow(); }
  }, 250);
  // space: play / pause the video on screen (when nothing else has the keyboard)
  document.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || e.target.matches?.('input, select, textarea, button, [role="button"]') || document.querySelector('dialog[open]')) return;
    const p = d.live();
    if (p?.kind !== 'video') return;
    e.preventDefault();
    control(p.play?.state === 'play' ? 'pause' : 'play');
  });
  // blanking the screen pauses the video; unblanking carries on from there
  let resumeOnUnblank = false;
  function blankChanged(blank, live) {
    if (live?.type !== 'media' || live.kind !== 'video') return null;
    if (blank) { resumeOnUnblank = live.play?.state === 'play'; return { ...live, play: { state: 'pause', pos: position(live), at: Date.now(), seq: Date.now() } }; }
    if (resumeOnUnblank) { resumeOnUnblank = false; return { ...live, play: { state: 'play', pos: live.play?.pos || 0, at: Date.now(), seq: Date.now() } }; }
    return null;
  }

  /* ---- adding: one at a time, each saved as soon as it's up, so a long upload can be left half-done ---- */
  let saveT = 0;
  function saveList(now = false) {
    clearTimeout(saveT);
    const go = () => d.store.save('media', list()).catch((err) => d.showProblem(err, 'Media list not saved', { key: 'media' }));
    return now ? go() : (saveT = setTimeout(go, 600), null);
  }
  function addFiles(files, { from = '' } = {}) {
    const ok = [], refused = [];
    for (const f of files) {
      const name = f.name || 'file', kind = mediaKind(name, f.type);
      if (!kind) { refused.push(`${name}: not a picture or a video Pneuma can play`); continue; }
      if (kind === 'video' && !d.store.canStoreVideo()) { refused.push(`${name}: videos need a Pneuma account (or the laptop server)`); continue; }
      if (list().some((m) => m.name === name && m.size === f.size) || up.queue.some((x) => x.f.name === name && x.f.size === f.size)) continue; // already here
      const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
      const type = f.type && mediaKind('', f.type) ? f.type : IMAGE_EXT[ext] || VIDEO_EXT[ext];
      ok.push({ f: f.type === type ? f : new File([f], name, { type }), kind, from });
    }
    if (refused.length) d.notify('warn', `${refused.length} file${refused.length > 1 ? 's' : ''} not added`, refused.slice(0, 4).join('\n') + (refused.length > 4 ? `\n…and ${refused.length - 4} more` : ''), { key: 'media-refused' });
    if (!ok.length) return Promise.resolve();
    up.queue.push(...ok);
    up.total += ok.length;
    up.bytes += ok.reduce((n, x) => n + x.f.size, 0);
    return pump();
  }
  let pumping = null;
  function pump() {
    return (pumping ||= (async () => {
      const failed = [];
      while (up.queue.length) {
        const { f, kind, from } = up.queue.shift();
        up.size = f.size; up.frac = 0; showUp();
        try {
          const info = await probe(f, kind);
          const url = await d.store.uploadMedia(f, { onProgress: (x) => { up.frac = x; showUp(); } });
          const thumb = info.thumb ? await d.store.upload(info.thumb, { maxW: 480 }).catch(() => '') : '';
          list().push({ id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: f.name, kind, url, thumb, type: f.type, size: f.size,
            w: info.w, h: info.h, ...(info.dur ? { dur: Math.round(info.dur * 100) / 100 } : {}), added: Date.now(), fit: 'contain', loop: false, muted: false, ...(from ? { from } : {}) });
          await saveList(true);
          render();
        } catch (err) {
          failed.push(`${f.name}: ${err.message}`);
        }
        up.done++; up.sent += f.size; up.frac = 0;
      }
      if (failed.length) d.notify('warn', `${failed.length} file${failed.length > 1 ? 's' : ''} didn’t upload`, failed.slice(0, 4).join('\n') + (failed.length > 4 ? `\n…and ${failed.length - 4} more` : ''), { key: 'media-failed' });
      else if (up.total) d.notify('ok', `${up.total} ${up.total > 1 ? 'files' : 'file'} added to Media`, '', { key: 'media-added' });
      up = NO_UP();
      showUp();
      pumping = null;
    })());
  }
  const upPct = () => Math.min(100, Math.round(((up.sent + up.frac * up.size) / Math.max(1, up.bytes)) * 100));
  function showUp() {
    const box = $('mediaUp');
    box.hidden = !up.total || up.done >= up.total;
    if (!box.hidden) {
      box.innerHTML = `<div class="mu-line"><span>Uploading ${up.total} file${up.total > 1 ? 's' : ''}${up.total > 1 ? ` · ${up.done} done` : ''}</span><b></b><em>${upPct()}%</em></div>
        <div class="mu-bar"><i style="width:${upPct()}%"></i></div>`;
    }
    ctl.onProgress?.(up, upPct());
  }

  async function remove(m, anchor) {
    if (!m) return;
    if (!(await d.ask(anchor, { title: `Delete “${m.name}”?`, body: 'It’s removed from Media and from this church’s storage.', ok: 'Delete', danger: true }))) return;
    if (d.live()?.id === m.id) d.clear();
    d.service.media = list().filter((x) => x !== m);
    await saveList(true);
    render();
    // the same file may still be a slide's or a song's background: only delete it from storage if nothing uses it
    const rest = JSON.stringify([d.service.profile, d.service.slides, d.service.songs, d.service.media]);
    for (const u of [m.url, m.thumb]) if (u && !rest.includes(u)) d.store.removeMedia(u);
  }

  // after anything changes the screen: which tile is live, and the controls under the title
  function mark() {
    const p = d.live();
    const tile = p ? `${p.id}|${p.fit}` : '';
    const key = p ? `${tile}|${p.play?.seq}|${p.play?.state}|${p.loop}|${p.muted}` : '';
    if (tile !== mark.tile) { mark.tile = tile; mark.key = key; render(); return; }
    if (key !== mark.key) { mark.key = key; renderNow(); }
  }
  openTab('mine');
  const ctl = { openTab, addStock, keepCopies, render, renderNow, mark, addFiles, blankChanged, busy: () => !!pumping, onProgress: null };
  return ctl;
}
