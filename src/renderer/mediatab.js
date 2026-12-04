'use strict';
/* Audio and Video tabs: every media file the show uses, with its format, length, size and whether it
   plays on this computer. Listen to or watch a file, show it in Finder / Explorer, replace or convert it,
   or jump to the cues that use it. Uses app.js globals at call time (state, allCues, resolvePath…). */
const MediaTab = (() => {
  const info = new Map(); // path -> probe result
  const ui = { audio: { filter: '', sel: null }, video: { filter: '', sel: null } };
  let probing = false, player = null, playerPath = null, playerTimer = null;
  const $ = (s, r = document) => r.querySelector(s);
  const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const IS_MAC = navigator.platform.startsWith('Mac');

  function fmtLen(sec) { if (!(sec > 0)) return '–'; const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${m}:${String(s).padStart(2, '0')}`; }
  function fmtSize(b) { if (!(b > 0)) return '–'; if (b < 1e6) return Math.round(b / 1e3) + ' KB'; if (b < 1e9) return (b / 1e6).toFixed(b < 1e7 ? 1 : 0) + ' MB'; return (b / 1e9).toFixed(2) + ' GB'; }
  const BITS = { s16: '16-bit', s16p: '16-bit', s24: '24-bit', s32: '32-bit', s32p: '32-bit', flt: '32-bit float', fltp: 'float', dbl: '64-bit float' };

  // one row per file, with the cues that use it
  function rows(kind) {
    const m = new Map();
    for (const c of allCues()) {
      if (c.type !== kind || !c.file) continue;
      const p = resolvePath(c.file);
      if (!m.has(p)) m.set(p, { path: p, folder: !!c.playlist, cues: [], missing: false });
      const r = m.get(p); r.cues.push(c); if (state.missing.has(c.id)) r.missing = true;
    }
    const f = ui[kind].filter.toLowerCase();
    return [...m.values()].filter((r) => !f || baseName(r.path).toLowerCase().includes(f) || r.cues.some((c) => `${c.number} ${c.name}`.toLowerCase().includes(f)))
      .sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)));
  }
  function status(r) {
    if (r.missing) return ['bad', 'Missing'];
    if (r.folder) return ['', 'Folder'];
    const why = state.unplayable.get(r.path);
    if (why) return ['bad', why];
    if (MediaCheck.checked.has(r.path)) return ['ok', '✓ Plays'];
    return ['dim', 'Not checked'];
  }
  function formatText(r, kind) {
    const i = info.get(r.path);
    if (r.folder) return 'slideshow / playlist folder';
    if (!i) return r.missing ? '' : '…';
    if (i.error) return '';
    const parts = [];
    if (kind === 'video' && i.video) {
      const still = kindOfFile(r.path) === 'image';
      parts.push(`${i.video.width}×${i.video.height}`, String(i.video.codec || '').toUpperCase());
      if (!still && i.video.fps) parts.push(`${i.video.fps} fps`);
      if (i.video.alpha) parts.push('transparency');
      if (!still && i.audio) parts.push('audio: ' + i.audio.codec);
      else if (!still) parts.push('no audio');
    } else if (i.audio) {
      parts.push(i.audio.codec.replace(/^pcm_.*/, 'PCM (WAV/AIFF)'), i.audio.rate ? (i.audio.rate / 1000) + ' kHz' : '', BITS[i.audio.bits] || '', i.audio.channels);
    }
    return parts.filter(Boolean).join(' · ');
  }
  function lengthOf(r) { const i = info.get(r.path); return (i && i.duration) || state.durations.get(r.path) || 0; }

  function render(kind) {
    const root = $('#tab-' + kind); if (!root) return;
    const list = rows(kind);
    const u = ui[kind];
    const total = list.length, bad = list.filter((r) => r.missing || state.unplayable.has(r.path)).length;
    const head = `<div class="mt-bar"><b>${kind === 'audio' ? 'Audio files' : 'Video & image files'}</b><span class="help">${total} file${total === 1 ? '' : 's'}${bad ? ` · <span style="color:#fca5a5">${bad} need attention</span>` : ''}</span>
      <input class="mt-filter" placeholder="Filter by file or cue…" value="${escH(u.filter)}">
      <span class="spacer"></span><button class="mt-check">Check all files</button><button class="mt-missing">Find missing…</button><button class="mt-convert">Convert…</button></div>`;
    const body = list.length ? `<table class="mt-table"><thead><tr><th></th><th>File</th><th>Used by</th><th>Length</th><th>Format</th><th>Size</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((r) => { const [cls, st] = status(r); const i = info.get(r.path) || {}; return `<tr data-path="${escH(r.path)}" class="${u.sel === r.path ? 'sel' : ''}">
        <td class="mt-play">${r.missing || r.folder ? '' : `<button class="mini mt-pv" title="${kind === 'audio' ? 'Listen' : 'Preview'}">${playerPath === r.path && player && !player.paused ? '⏸' : '▶'}</button>`}</td>
        <td class="mt-file" title="${escH(r.path)}"><b>${escH(baseName(r.path))}</b><div class="dim">${escH(r.path.slice(0, -baseName(r.path).length))}</div></td>
        <td class="mt-cues">${r.cues.map((c) => `<a data-cue="${c.id}" title="Show this cue">${escH(c.number ? c.number + ' ' : '')}${escH(c.name || '')}</a>`).join(', ')}</td>
        <td class="tnum">${r.folder ? '' : fmtLen(lengthOf(r))}</td>
        <td class="mt-fmt">${escH(formatText(r, kind))}</td>
        <td class="tnum">${fmtSize(i.size)}</td>
        <td class="mt-st ${cls}">${escH(st)}</td>
        <td class="mt-act"><button class="mini mt-show" ${r.missing ? 'disabled' : ''}>${IS_MAC ? 'Finder' : 'Explorer'}</button><button class="mini mt-rep">Replace…</button>${state.unplayable.has(r.path) ? '<button class="mini mt-conv">Convert</button>' : ''}</td></tr>`; }).join('')}
      </tbody></table>` : `<div class="help mt-empty">${ui[kind].filter ? 'Nothing matches the filter.' : `No ${kind} cues yet. Add them on the Cues tab, or drag files onto the cue list.`}</div>`;
    const side = kind === 'video' ? `<aside class="mt-preview"><div class="mt-pvhead">Preview</div>${u.sel && !state.missing.has((rows('video').find((r) => r.path === u.sel) || { cues: [{}] }).cues[0].id) ? (kindOfFile(u.sel) === 'image' ? `<img src="${escH(ShowEngine.mediaURL(u.sel))}">` : `<video src="${escH(ShowEngine.mediaURL(u.sel))}" controls muted preload="metadata"></video>`) + `<div class="help">${escH(baseName(u.sel))}<br>${escH(formatText({ path: u.sel }, 'video'))}</div><div class="help">Preview plays here only, muted until you unmute it – not on the output screens.</div>` : '<div class="help">Click a file to preview it here.</div>'}</aside>` : '';
    const foot = kind === 'audio' ? `<div class="mt-player"><button class="mt-pp">${player && !player.paused ? '⏸' : '▶'}</button><span class="mt-pname">${playerPath ? escH(baseName(playerPath)) : 'Nothing playing'}</span>
      <input type="range" class="mt-pos" min="0" max="1000" value="0"><span class="mt-time tnum">0:00 / 0:00</span>
      <span class="help">Listen on</span><select class="mt-dev"></select><span class="help mt-warn"></span></div>` : '';
    root.innerHTML = `<div class="mt-wrap">${head}<div class="mt-main"><div class="mt-list">${body}</div>${side}</div>${foot}</div>`;
    wire(root, kind);
    if (kind === 'audio') { fillDevices(root); syncPlayer(); }
    probeSoon(list.filter((r) => !r.missing && !r.folder && !info.has(r.path)).map((r) => r.path), kind);
  }

  function wire(root, kind) {
    const u = ui[kind];
    const f = $('.mt-filter', root);
    f.oninput = () => { u.filter = f.value; const pos = f.selectionStart; render(kind); const f2 = $('#tab-' + kind + ' .mt-filter'); f2.focus(); f2.setSelectionRange(pos, pos); };
    $('.mt-check', root).onclick = async () => { const paths = rows(kind).filter((r) => !r.missing && !r.folder).map((r) => r.path); toast(`Checking ${paths.length} file${paths.length === 1 ? '' : 's'}…`); await MediaCheck.checkFiles(paths); render(kind); };
    $('.mt-missing', root).onclick = () => relinkMedia();
    $('.mt-convert', root).onclick = () => MediaCheck.open();
    root.querySelectorAll('tr[data-path]').forEach((tr) => {
      const p = tr.dataset.path;
      tr.onclick = (e) => { if (e.target.closest('button, a')) return; u.sel = p; if (kind === 'video') render(kind); else { root.querySelectorAll('tr.sel').forEach((x) => x.classList.remove('sel')); tr.classList.add('sel'); } };
      const pv = $('.mt-pv', tr); if (pv) pv.onclick = () => { if (kind === 'audio') togglePlay(p); else { u.sel = p; render(kind); const v = $('#tab-video .mt-preview video'); if (v) v.play().catch(() => {}); } };
      $('.mt-show', tr).onclick = () => window.api.showInFolder(p);
      $('.mt-rep', tr).onclick = () => replace(p, kind);
      const cv = $('.mt-conv', tr); if (cv) cv.onclick = () => MediaCheck.open([p]);
      tr.querySelectorAll('a[data-cue]').forEach((a) => (a.onclick = () => { LightUI.setTab('cues'); select(a.dataset.cue, { movePlayhead: false }); }));
    });
  }

  async function replace(p, kind) {
    const cues = allCues().filter((c) => c.type === kind && c.file && resolvePath(c.file) === p);
    const isFolder = cues.some((c) => c.playlist);
    const pick = isFolder ? await window.api.chooseFolder() : (await window.api.chooseMedia(false))[0];
    if (!pick) return;
    for (const c of cues) c.file = pick;
    if (!isFolder) MediaCheck.checkFiles([pick], { prompt: true });
    if (playerPath === p) stopPlayer();
    markDirty(); refreshMedia(); renderList();
    log(`Replaced ${baseName(p)} with ${baseName(pick)} in ${cues.length} cue${cues.length === 1 ? '' : 's'}`);
    toast(`Replaced in ${cues.length} cue${cues.length === 1 ? '' : 's'}`);
    setTimeout(() => render(kind), 300);
  }

  // probe a few files at a time, never while the show is running anything
  function probeSoon(paths, kind) {
    if (!paths.length || probing) return;
    probing = true;
    (async () => {
      try {
        for (const p of paths) {
          while (Safety.busy()) await new Promise((r) => setTimeout(r, 1500));
          if (info.has(p)) continue;
          info.set(p, await window.api.mediaProbe(p));
          updateRow(p, kind);
        }
      } finally { probing = false; }
    })();
  }
  function updateRow(p, kind) {
    if (LightUI.tab !== kind) return;
    const tr = [...document.querySelectorAll(`#tab-${kind} tr[data-path]`)].find((x) => x.dataset.path === p);
    if (!tr) return;
    const r = { path: p };
    const i = info.get(p) || {};
    tr.querySelector('.mt-fmt').textContent = formatText(r, kind);
    const cells = tr.querySelectorAll('td.tnum');
    if (cells[0] && i.duration) cells[0].textContent = fmtLen(i.duration);
    if (cells[1]) cells[1].textContent = fmtSize(i.size);
  }

  // ---------- audio preview ----------
  async function fillDevices(root) {
    const sel = $('.mt-dev', root); if (!sel) return;
    let devs = [];
    try { devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch (e) {}
    let want = ''; try { want = localStorage.getItem('showcue.previewDevice') || ''; } catch (e) {}
    sel.innerHTML = devs.map((d) => `<option value="${escH(d.deviceId)}" ${d.deviceId === want ? 'selected' : ''}>${escH(d.label || (d.deviceId === 'default' ? 'System default' : 'Output'))}</option>`).join('') || '<option value="">System default</option>';
    sel.onchange = () => { try { localStorage.setItem('showcue.previewDevice', sel.value); } catch (e) {} if (player && player.setSinkId) player.setSinkId(sel.value).catch(() => {}); };
    const pp = $('.mt-pp', root); pp.onclick = () => { if (playerPath) togglePlay(playerPath); else { const s = ui.audio.sel || (rows('audio').find((r) => !r.missing) || {}).path; if (s) togglePlay(s); } };
    const pos = $('.mt-pos', root);
    pos.oninput = () => { if (player && player.duration) player.currentTime = (Number(pos.value) / 1000) * player.duration; };
  }
  function togglePlay(p) {
    if (playerPath === p && player) { if (player.paused) player.play().catch(() => {}); else player.pause(); syncPlayer(); return; }
    if (Safety.busy() && !confirm('Cues are running. Listening here could come out of the show’s speakers if they’re on the same output. Play anyway?')) return;
    stopPlayer();
    player = new Audio(ShowEngine.mediaURL(p)); playerPath = p; ui.audio.sel = p;
    let dev = ''; try { dev = localStorage.getItem('showcue.previewDevice') || ''; } catch (e) {}
    if (dev && player.setSinkId) player.setSinkId(dev).catch(() => {});
    player.onended = () => syncPlayer();
    player.play().catch((e) => log('Preview failed: ' + e.message, 'err'));
    clearInterval(playerTimer); playerTimer = setInterval(syncPlayer, 200);
    render('audio');
  }
  function stopPlayer() { if (player) { try { player.pause(); player.removeAttribute('src'); player.load(); } catch (e) {} } player = null; playerPath = null; clearInterval(playerTimer); }
  function syncPlayer() {
    const root = $('#tab-audio'); if (!root || LightUI.tab !== 'audio') return;
    const pp = $('.mt-pp', root); if (!pp) return;
    const playing = !!(player && !player.paused);
    pp.textContent = playing ? '⏸' : '▶';
    $('.mt-pname', root).textContent = playerPath ? baseName(playerPath) : 'Nothing playing';
    const d = (player && player.duration) || 0, t = (player && player.currentTime) || 0;
    const pos = $('.mt-pos', root); if (document.activeElement !== pos) pos.value = d ? String(Math.round((t / d) * 1000)) : '0';
    $('.mt-time', root).textContent = `${fmtLen(t) === '–' ? '0:00' : fmtLen(t)} / ${fmtLen(d) === '–' ? '0:00' : fmtLen(d)}`;
    root.querySelectorAll('tr[data-path]').forEach((tr) => { const b = $('.mt-pv', tr); if (b) b.textContent = tr.dataset.path === playerPath && playing ? '⏸' : '▶'; });
    $('.mt-warn', root).textContent = Safety.busy() && playing ? '⚠ cues are running' : '';
  }

  return { render, info, stop: stopPlayer, get playing() { return playerPath; } };
})();
window.MediaTab = MediaTab;
