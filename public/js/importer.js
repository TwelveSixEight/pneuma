// Bringing a church across from another program: drop in (or pick) its song files, databases, bundles and media
// folders, see what was found, untick anything not wanted, and bring it in. Reading is done by js/formats.js, in
// this browser; songs then join the Songs list and pictures and videos upload into Media (js/media.js).

import { readFiles, sourceName } from './formats.js';
import { droppedFiles } from './media.js';

const WHERE = [
  ['EasyWorship 6 and 7', 'Pick <b>Songs.db</b> and <b>SongWords.db</b> together. They’re in <code>C:\\Users\\Public\\Documents\\Softouch\\EasyWorship\\Default\\v6.1\\Databases\\Data</code> (the version folder may differ). For your backgrounds and videos, add the <code>Resources\\Media</code> folder next to <code>Databases</code>. A schedule exported as <b>.ewsx</b> works too.'],
  ['ProPresenter 7', 'Pick the <b>.pro</b> files in <code>Documents\\ProPresenter\\Libraries</code> (on a Mac, <code>~/Documents/ProPresenter/Libraries</code>), or a <b>.proBundle</b> you exported, which carries its pictures and videos. Add your media folder for the rest.'],
  ['ProPresenter 6 and 5', 'Pick the <b>.pro6</b> / <b>.pro5</b> files in <code>Documents\\ProPresenter6</code>, or an exported <b>.pro6x</b> bundle.'],
  ['OpenLP', 'In OpenLP, <i>Tools → Export Song → OpenLyrics</i> and pick the <b>.xml</b> files it makes. Or pick <b>songs.sqlite</b> from OpenLP’s data folder (<code>%APPDATA%\\openlp\\data\\songs</code>).'],
  ['OpenSong', 'Pick the files in OpenSong’s <code>Songs</code> folder (they usually have no extension), or choose the whole folder.'],
  ['FreeShow', 'Pick the <b>.show</b> files in <code>Documents\\FreeShow\\Shows</code>, or choose that folder.'],
  ['CCLI SongSelect', 'The <b>.usr</b> or <b>.txt</b> files you download from SongSelect (the lyrics download, not the chord sheet PDF).'],
  ['Words you already have', '<b>.txt</b> files with an empty line between slides (a line like <i>Verse 1</i> or <i>Chorus</i> names the part), or <b>ChordPro</b> files (.cho, .chordpro). The file name becomes the song’s name.'],
  ['Pictures and videos', 'JPG, PNG, WebP, GIF and SVG pictures; MP4, WebM and MOV videos. Older formats (WMV, AVI, MPG) need converting to MP4 first; <a href="https://handbrake.fr" target="_blank" rel="noopener">HandBrake</a> is free.'],
];

export function initImporter(d) {
  // d: { service, esc, icon, importSongs(songs, { replace }) → { added, replaced, skipped }, media (js/media.js), canVideo(), showSec(name) }
  const { esc, icon } = d;
  const dlg = document.createElement('dialog');
  dlg.className = 'lib imp';
  dlg.setAttribute('aria-label', 'Import from another program');
  document.body.append(dlg);
  let found = null;
  const key = (s) => s.name.trim().toLowerCase();

  function step1(note = '') {
    found = null;
    dlg.innerHTML = `<div class="imp-head"><h3>Bring your songs and media across</h3><button type="button" class="icon-btn" data-x title="Close">${icon('close', 16)}</button></div>
      <div class="imp-body">
        <p class="imp-lead">From EasyWorship, ProPresenter, OpenLP, OpenSong, FreeShow, SongSelect or plain text. Everything is read here on this computer first; nothing is added until you say so.</p>
        <div class="imp-drop" tabindex="0">
          ${icon('upload', 30)}
          <b>Drop files, folders or bundles here</b>
          <span>Pneuma works out which program they came from.</span>
          <div class="imp-pick"><button type="button" class="primary" data-pick="files">${icon('plus', 14)}Choose files</button><button type="button" data-pick="folder">${icon('folder', 14)}Choose a folder</button></div>
        </div>
        ${note ? `<p class="imp-note">${note}</p>` : ''}
        <details class="imp-where"><summary>Where each program keeps its songs</summary>
          <dl>${WHERE.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></details>
      </div>
      <input type="file" data-in="files" multiple hidden>
      <input type="file" data-in="folder" webkitdirectory multiple hidden>`;
    const drop = dlg.querySelector('.imp-drop');
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = async (e) => { e.preventDefault(); drop.classList.remove('over'); read(await droppedFiles(e.dataTransfer)); };
    for (const inp of dlg.querySelectorAll('[data-in]')) inp.onchange = () => { const f = [...inp.files]; inp.value = ''; if (f.length) read(f); };
  }

  async function read(files) {
    dlg.querySelector('.imp-body').innerHTML = `<div class="imp-busy"><span class="imp-spin"></span><b>Reading ${files.length} file${files.length > 1 ? 's' : ''}…</b><span class="imp-step"></span></div>`;
    try {
      found = await readFiles(files, (what) => { const el = dlg.querySelector('.imp-step'); if (el) el.textContent = what; });
    } catch (err) {
      return step1(`Couldn’t read those: ${esc(err.message)}`);
    }
    // the same song twice in what was picked (a song in two bundles): keep the first
    const seen = new Set();
    found.songs = found.songs.filter((x) => { const k = key(x.song) + '|' + x.song.parts[0]?.lines[0]; if (seen.has(k)) return false; seen.add(k); return true; });
    if (!found.songs.length && !found.media.length) return step1(found.skipped.length
      ? `Nothing to bring in from those files.<br>${found.skipped.slice(0, 6).map((s) => `<b>${esc(s.name)}</b>: ${esc(s.why)}`).join('<br>')}`
      : 'There were no songs, pictures or videos in those.');
    review();
  }

  function review() {
    const have = new Set(d.service.songs.map(key));
    const dupes = found.songs.filter((x) => have.has(key(x.song))).length;
    const bySource = {};
    for (const x of found.songs) bySource[x.from] = (bySource[x.from] || 0) + 1;
    const vids = found.media.filter((m) => m.kind === 'video'), pics = found.media.filter((m) => m.kind === 'image');
    const noVideo = vids.length && !d.canVideo();
    dlg.querySelector('.imp-body').innerHTML = `
      <p class="imp-lead">Found ${[found.songs.length && `<b>${found.songs.length} song${found.songs.length > 1 ? 's' : ''}</b> (${Object.entries(bySource).map(([k, n]) => `${n} from ${sourceName(k)}`).join(', ')})`,
        pics.length && `<b>${pics.length} picture${pics.length > 1 ? 's' : ''}</b>`, vids.length && `<b>${vids.length} video${vids.length > 1 ? 's' : ''}</b>`].filter(Boolean).join(', ')}.</p>
      ${found.songs.length ? `<section class="imp-sec">
        <div class="imp-sec-h"><label class="imp-all"><input type="checkbox" data-all="song" checked> Songs</label>
          ${dupes ? `<span class="imp-dupe-opt">${dupes} you already have: <select data-dupes><option value="skip">keep yours</option><option value="replace">replace with these</option></select></span>` : ''}
          <label class="filter imp-filter">${icon('search', 14)}<input data-q placeholder="Filter" autocomplete="off"></label></div>
        <div class="imp-list">${found.songs.map((x, i) => `<label class="imp-row" data-name="${esc(key(x.song))}"><input type="checkbox" data-song="${i}" ${have.has(key(x.song)) ? 'data-dupe' : ''} checked>
          <span class="imp-name">${esc(x.song.name)}${have.has(key(x.song)) ? '<em>you have this</em>' : ''}</span>
          <span class="imp-meta">${x.song.parts.length} slides · ${esc(sourceName(x.from))}</span>
          <span class="imp-first">${esc(x.song.parts[0]?.lines.join(' / ') || '')}</span></label>`).join('')}</div></section>` : ''}
      ${found.media.length ? `<section class="imp-sec">
        <div class="imp-sec-h"><label class="imp-all"><input type="checkbox" data-all="media" ${noVideo && !pics.length ? '' : 'checked'}> Pictures and videos</label>
          <span class="imp-size">${sizeText(found.media)}</span></div>
        ${noVideo ? `<p class="imp-note">Videos need a Pneuma account or the laptop server, so they’re left out here.</p>` : ''}
        <div class="imp-list imp-media">${found.media.map((m, i) => `<label class="imp-row"><input type="checkbox" data-media="${i}" ${m.kind === 'video' && noVideo ? 'disabled' : 'checked'}>
          <span class="imp-name">${icon(m.kind === 'video' ? 'video' : 'image', 13)} ${esc(m.name)}</span><span class="imp-meta">${sizeText([m])}</span></label>`).join('')}</div></section>` : ''}
      ${found.missing.length ? `<details class="imp-more"><summary>${found.missing.length} picture${found.missing.length > 1 ? 's or videos' : ' or video'} these presentations use weren’t included</summary>
        <p>Add the folder they’re in (drop it here after importing, or into Media) to bring them too: ${found.missing.slice(0, 30).map(esc).join(', ')}${found.missing.length > 30 ? '…' : ''}</p></details>` : ''}
      ${found.skipped.length ? `<details class="imp-more"><summary>${found.skipped.length} file${found.skipped.length > 1 ? 's' : ''} left out</summary>
        <ul>${found.skipped.slice(0, 80).map((s) => `<li><b>${esc(s.name)}</b>: ${esc(s.why)}</li>`).join('')}</ul></details>` : ''}
      <div class="imp-foot"><button type="button" data-back>${icon('prev', 14)}Choose other files</button><span class="sp"></span><button type="button" class="primary" data-go></button></div>`;
    const body = dlg.querySelector('.imp-body');
    const count = () => {
      const dupMode = body.querySelector('[data-dupes]')?.value || 'skip';
      const songs = [...body.querySelectorAll('[data-song]:checked')].filter((c) => dupMode === 'replace' || !c.hasAttribute('data-dupe')).length;
      const media = body.querySelectorAll('[data-media]:checked').length;
      const go = body.querySelector('[data-go]');
      go.disabled = !songs && !media;
      go.innerHTML = `${icon('download', 14)}Bring in ${[songs && `${songs} song${songs > 1 ? 's' : ''}`, media && `${media} file${media > 1 ? 's' : ''}`].filter(Boolean).join(' and ') || 'nothing'}`;
    };
    // a song they already have starts unticked unless they choose to replace
    const syncDupes = () => { const rep = body.querySelector('[data-dupes]')?.value === 'replace'; for (const c of body.querySelectorAll('[data-dupe]')) c.checked = rep; count(); };
    syncDupes();
    body.onchange = (e) => {
      if (e.target.dataset.all) for (const c of body.querySelectorAll(`[data-${e.target.dataset.all}]:not(:disabled)`)) if (c.closest('.imp-row') && !c.closest('.imp-row').hidden) c.checked = e.target.checked;
      if (e.target.matches('[data-dupes]')) return syncDupes();
      count();
    };
    body.oninput = (e) => {
      if (!e.target.matches('[data-q]')) return;
      const q = e.target.value.trim().toLowerCase();
      for (const r of body.querySelectorAll('.imp-row[data-name]')) r.hidden = q && !r.dataset.name.includes(q);
    };
    body.onclick = (e) => {
      if (e.target.closest('[data-back]')) step1();
      if (e.target.closest('[data-go]')) bring();
    };
  }
  const sizeText = (ms) => { const n = ms.reduce((t, m) => t + (m.blob?.size || 0), 0); return n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`; };

  async function bring() {
    const body = dlg.querySelector('.imp-body');
    const replace = body.querySelector('[data-dupes]')?.value === 'replace';
    const songs = [...body.querySelectorAll('[data-song]:checked')].map((c) => found.songs[+c.dataset.song].song);
    const media = [...body.querySelectorAll('[data-media]:checked')].map((c) => found.media[+c.dataset.media]);
    body.innerHTML = `<div class="imp-busy"><span class="imp-spin"></span><b>${songs.length ? 'Adding the songs…' : 'Uploading…'}</b><span class="imp-step"></span><div class="mu-bar" hidden><i></i></div></div>`;
    let r = { added: 0, replaced: 0, skipped: 0 };
    if (songs.length) {
      r = await d.importSongs(songs, { replace });
      if (!r) return step1('The songs couldn’t be saved. Check the connection and try again.');
    }
    if (media.length) {
      const files = media.map((m) => new File([m.blob], m.name, { type: m.blob.type || '' }));
      const total = files.length;
      body.querySelector('b').textContent = `Uploading ${total} picture${total > 1 ? 's and videos' : ' or video'}…`;
      const bar = body.querySelector('.mu-bar'); bar.hidden = false;
      d.media.onProgress = (up) => {
        const el = body.querySelector('.imp-step');
        if (el) el.textContent = `${Math.min(up.done + 1, up.total)} of ${up.total} · ${up.name} · ${Math.round(up.frac * 100)}%`;
        bar.firstElementChild.style.width = `${Math.round(((up.done + up.frac) / Math.max(1, up.total)) * 100)}%`;
      };
      await d.media.addFiles(files, { from: 'import' });
      d.media.onProgress = null;
    }
    body.innerHTML = `<div class="imp-done">${icon('sparkles', 28)}<b>Done</b>
      <p>${[r.added && `${r.added} song${r.added > 1 ? 's' : ''} added`, r.replaced && `${r.replaced} replaced`, r.skipped && `${r.skipped} you already had were kept as they were`,
        media.length && `${media.length} picture${media.length > 1 ? 's and videos' : ' or video'} sent to Media`].filter(Boolean).join(' · ') || 'Nothing changed.'}</p>
      <div class="imp-foot"><button type="button" data-more>Import more</button><span class="sp"></span>
        ${songs.length ? `<button type="button" data-see="songs">${icon('music', 14)}See songs</button>` : ''}${media.length ? `<button type="button" data-see="media">${icon('image', 14)}See media</button>` : ''}
        <button type="button" class="primary" data-x>Close</button></div></div>`;
    body.onclick = (e) => {
      if (e.target.closest('[data-more]')) step1();
      const see = e.target.closest('[data-see]');
      if (see) { dlg.close(); d.showSec(see.dataset.see); }
    };
  }

  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-x]')) dlg.close();
    const pick = e.target.closest('[data-pick]');
    if (pick) dlg.querySelector(`[data-in="${pick.dataset.pick}"]`).click();
  });
  // files given straight away (dropped on Media or Songs): read them at once
  return {
    open(files) {
      step1();
      if (!dlg.open) dlg.showModal();
      if (files?.length) read(files);
    },
  };
}
