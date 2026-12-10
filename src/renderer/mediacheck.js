'use strict';
/* Media check: finds files ShowCue can't play (ProRes, AIFF, some codecs…) by actually trying
   to decode them, and converts them with ffmpeg. Uses globals from app.js at call time. */
const MediaCheck = {
  checked: new Map(), // path -> reason ('' = plays)
  running: false,

  test(path) {
    return new Promise((resolve) => {
      const kind = kindOfFile(path);
      const url = ShowEngine.mediaURL(path);
      let done = false, el = null, timer = null;
      const finish = (reason) => {
        if (done) return; done = true; clearTimeout(timer);
        if (el && el.tagName) { try { el.removeAttribute('src'); el.load && el.load(); } catch (e) {} }
        resolve(reason);
      };
      timer = setTimeout(() => finish(''), 12000); // slow disk: don't flag it
      if (kind === 'image') {
        el = new Image();
        el.onload = () => finish(el.naturalWidth > 0 ? '' : 'image can’t be read');
        el.onerror = () => finish('image format not supported');
        el.src = url;
        return;
      }
      el = document.createElement(kind === 'video' ? 'video' : 'audio');
      el.muted = true; el.preload = 'auto';
      el.onerror = () => {
        const code = el.error && el.error.code;
        finish(code === 4 ? (kind === 'video' ? 'video codec not supported' : 'audio format not supported') : code === 3 ? 'file is damaged or can’t be decoded' : 'can’t be opened');
      };
      el.onloadeddata = () => {
        if (kind === 'video' && !(el.videoWidth > 0)) finish('no picture – video codec not supported');
        else finish('');
      };
      el.src = url;
    });
  },

  mediaCues() { return allCues().filter((c) => (c.type === 'audio' || c.type === 'video') && c.file && !c.playlist && !state.missing.has(c.id)); },

  // the files in every playlist cue's folder
  async playlistFiles() {
    const out = new Map(); // path -> [cue labels]
    for (const c of allCues().filter((x) => x.type === 'audio' && x.playlist && x.file)) {
      let files = [];
      try { files = await window.api.listAudioInFolder(resolvePath(c.file)); } catch (e) {}
      for (const f of files) { if (!out.has(f)) out.set(f, []); out.get(f).push(c.number || c.name); }
    }
    return out;
  },

  async checkCues() {
    if (this.running) return;
    this.running = true;
    try {
      this.inPlaylists = await this.playlistFiles();
      const paths = [...new Set([...this.mediaCues().map((c) => resolvePath(c.file)), ...this.inPlaylists.keys()])].filter((p) => !this.checked.has(p));
      let changed = false;
      for (const p of paths) {
        // never compete with a running show for the disk and decoder
        while (Safety.busy()) await new Promise((r) => setTimeout(r, 2000));
        const reason = await this.test(p);
        this.checked.set(p, reason);
        if (reason) { state.unplayable.set(p, reason); changed = true; }
        else if (state.unplayable.delete(p)) changed = true;
      }
      if (changed) { renderList(); renderPills(); }
    } finally { this.running = false; }
  },

  async checkFiles(paths, opts = {}) {
    const bad = [];
    for (const p of paths) {
      if (!kindOfFile(p)) continue;
      const reason = await this.test(p);
      this.checked.set(p, reason);
      if (reason) { state.unplayable.set(p, reason); bad.push(p); } else state.unplayable.delete(p);
    }
    renderList(); renderPills();
    if (bad.length && opts.prompt) this.open(bad);
  },

  async open(only) {
    const ff = await window.api.ffmpegPath();
    const list = only && only.length ? only : [...state.unplayable.keys()];
    this.inPlaylists = await this.playlistFiles();
    const usedBy = (p) => [...allCues().filter((c) => c.file && !c.playlist && resolvePath(c.file) === p).map((c) => c.number || c.name), ...(this.inPlaylists.get(p) || []).map((n) => n + ' (playlist)')];
    openModal(`<h2>Media ShowCue can’t play</h2>
      ${list.length ? `<div class="help">These files were tested by actually decoding them on this computer. Converting makes a copy next to the original (<i>name (ShowCue).mp4/.wav/.webm</i>) and points the cues at the copy. The original is left alone.
        Video becomes H.264 (or VP9 with transparency if the source has an alpha channel); audio becomes 24-bit WAV.</div>
        <table class="simple mc"><tr><th>File</th><th>Problem</th><th>Used by</th><th></th></tr>
        ${list.map((p, i) => `<tr data-row="${i}"><td><b>${esc(baseName(p))}</b><div class="dim mcinfo"></div></td><td>${esc(state.unplayable.get(p) || '')}</td><td>${esc(usedBy(p).join(', '))}</td>
          <td class="mcact">${ff ? `<button data-conv="${i}">Convert</button>` : ''}<div class="progress hidden"><div></div></div></td></tr>`).join('')}
        </table>
        ${ff ? '' : '<div class="help" style="color:#fca5a5">ffmpeg isn’t available on this computer, so files can’t be converted here. Convert them to H.264 .mp4 (video) or .wav (audio) in another app, then relink.</div>'}`
        : '<div class="help">Every media file in this show plays on this computer. ✓</div>'}
      <div class="modal-actions"><button id="mcRecheck">Check every file again</button>${ff && list.length > 1 ? '<button id="mcAll">Convert all</button>' : ''}<button class="primary" id="mcClose">Close</button></div>`, (root) => {
      $('#mcClose', root).onclick = closeModal;
      $('#mcRecheck', root).onclick = async () => { this.checked.clear(); state.unplayable.clear(); closeModal(); log('Checking every media file…'); await this.checkCues(); this.open(); };
      // fill in codec details
      if (ff) list.forEach(async (p, i) => {
        const info = await window.api.mediaProbe(p);
        const cell = root.querySelector(`tr[data-row="${i}"] .mcinfo`);
        if (cell && !info.error) cell.textContent = [info.video && !info.video.attachedPic ? info.video.detail + (info.video.alpha ? ' · has transparency' : '') : '', info.audio ? info.audio.detail : ''].filter(Boolean).join(' · ');
      });
      const run = async (i) => {
        const row = root.querySelector(`tr[data-row="${i}"]`);
        if (!row || row.dataset.busy) return;
        row.dataset.busy = '1';
        const btn = row.querySelector('[data-conv]'), bar = row.querySelector('.progress');
        if (btn) btn.classList.add('hidden');
        bar.classList.remove('hidden');
        const ok = await this.convert(list[i], (pct) => { bar.firstElementChild.style.width = (pct * 100) + '%'; });
        bar.classList.add('hidden');
        row.querySelector('.mcact').insertAdjacentHTML('beforeend', ok ? '<span class="okmark">✓ converted</span>' : '<span class="badmark">failed – see log</span>');
      };
      root.querySelectorAll('[data-conv]').forEach((b) => (b.onclick = () => run(Number(b.dataset.conv))));
      const all = $('#mcAll', root);
      if (all) all.onclick = async () => { all.disabled = true; for (let i = 0; i < list.length; i++) await run(i); };
    });
  },

  async convert(path, onProgress) {
    if (Safety.busy() && !confirm('Cues are running. Converting uses a lot of processing power and could affect playback. Convert anyway?')) return false;
    const k = kindOfFile(path);
    const info = await window.api.mediaProbe(path);
    const kind = k === 'image' ? 'image' : k === 'audio' || !(info.video && !info.video.attachedPic) ? 'audio' : 'video';
    const off = window.api.onMediaProgress((m) => { if (m.file === path) onProgress(m.pct); });
    log(`Converting ${baseName(path)}…`);
    let r;
    try { r = await window.api.mediaConvert(path, kind, info); } finally { off(); }
    if (!r.ok) { log(`Convert failed for ${baseName(path)}: ${r.error}`, 'err'); return false; }
    // point every cue at the converted copy
    let n = 0;
    for (const c of allCues()) if (c.file && !c.playlist && resolvePath(c.file) === path) { c.file = r.out; n++; }
    state.unplayable.delete(path);
    this.checked.delete(path);
    markDirty(); refreshMedia();
    const pl = this.inPlaylists && this.inPlaylists.get(path);
    log(`Converted ${baseName(path)} → ${baseName(r.out)} (${n} cue${n === 1 ? '' : 's'} updated${pl ? `; playlist${pl.length === 1 ? '' : 's'} ${pl.join(', ')} will play the converted copy` : ''})`);
    await this.checkFiles([r.out]);
    return true;
  }
};
window.MediaCheck = MediaCheck;
