'use strict';
/* Show file safety: autosave, crash recovery, backups, templates and show bundles.
   Uses globals from app.js at call time (state, serialize, save, loadShow, …). */
const Safety = {
  recRev: -1,
  lastRecovery: 0,

  init() {
    setInterval(() => this.tick(), 5000);
  },
  busy() { return engine.instances.some((i) => i.live && !i.parent); },
  tick() {
    if (!state.show || !state.dirty) return;
    const now = Date.now();
    const busy = this.busy();
    // crash-recovery copy: every 15 s while there are unsaved changes (once a minute while cues run)
    if (state.rev !== this.recRev && now - this.lastRecovery >= (busy ? 60000 : 15000)) {
      this.recRev = state.rev; this.lastRecovery = now;
      window.api.recoveryWrite(state.showPath, serialize());
    }
    // autosave the show file itself – only when nothing is playing and we're editing
    const mins = Number(state.settings.autosaveMinutes ?? 1);
    if (mins > 0 && state.showPath && !busy && state.mode === 'edit' && !modalOpen() && now - state.lastSaveAt >= mins * 60000) save(false, { auto: true });
  },

  // ---------- recovery ----------
  async offerRecovery(manual, opts = {}) {
    const list = await window.api.recoveryList();
    if (!list.length) { if (manual) alert('There are no unsaved changes to recover.'); return; }
    const when = (t) => new Date(t).toLocaleString();
    if (opts.auto) {
      // the window restarted after an error: put the latest work straight back
      const r = list.find((x) => x.originalPath === state.showPath) || list[0];
      await loadShow(r.data, r.originalPath, { keepRecovery: true });
      markDirty();
      log(`Recovered unsaved changes from ${when(r.savedAt)}`, 'err');
      return;
    }
    openModal(`<h2>Recover unsaved changes</h2>
      <div class="help">ShowCue keeps a copy of unsaved changes in case it closes unexpectedly. These were found:</div>
      <table class="simple"><tr><th>Show</th><th>Changes from</th><th></th></tr>
      ${list.map((r, i) => `<tr><td><b>${esc(r.title || 'Untitled')}</b><br><span class="dim">${esc(r.originalPath || 'never saved')}</span></td><td>${esc(when(r.savedAt))}</td>
        <td style="white-space:nowrap"><button data-open="${i}" class="primary">Recover</button> <button data-drop="${i}">Discard</button></td></tr>`).join('')}
      </table>
      <div class="help">Recovering opens that version with its changes unsaved – check it, then Save.</div>
      <div class="modal-actions"><button id="rcLater">Decide later</button></div>`, (root) => {
      $('#rcLater', root).onclick = closeModal;
      root.querySelectorAll('[data-open]').forEach((b) => (b.onclick = async () => {
        const r = list[Number(b.dataset.open)];
        if (state.dirty && !confirm('Discard unsaved changes to the show that is open now?')) return;
        closeModal();
        await loadShow(r.data, r.originalPath, { keepRecovery: true });
        markDirty();
        log(`Recovered unsaved changes to ${r.title || 'Untitled'} from ${when(r.savedAt)}`, 'err');
      }));
      root.querySelectorAll('[data-drop]').forEach((b) => (b.onclick = async () => {
        const r = list[Number(b.dataset.drop)];
        if (!confirm('Throw away these unsaved changes for good?')) return;
        await window.api.recoveryClear(r.originalPath);
        b.closest('tr').remove();
        if (!root.querySelector('[data-open]')) closeModal();
      }));
    });
  },

  // ---------- backups ----------
  async backups() {
    if (!state.showPath) { alert('Save the show first – backups are kept next to the show file.'); return; }
    const list = await window.api.listBackups(state.showPath);
    openModal(`<h2>Restore from backup</h2>
      <div class="help">Each save keeps the previous version in the <i>ShowCue Backups</i> folder next to the show (the newest 30). Restoring opens that version as unsaved changes; your current file is kept as a backup when you save.</div>
      ${list.length ? `<table class="simple"><tr><th>Saved</th><th></th></tr>${list.map((b, i) => `<tr><td>${esc(b.name.replace(/^(\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d)$/, '$1  $2:$3:$4'))}</td><td><button data-i="${i}">Restore</button></td></tr>`).join('')}</table>` : '<div class="help"><b>No backups yet.</b> One is made each time you save over an existing show.</div>'}
      <div class="modal-actions"><button id="bkClose">Close</button></div>`, (root) => {
      $('#bkClose', root).onclick = closeModal;
      root.querySelectorAll('[data-i]').forEach((b) => (b.onclick = async () => {
        const item = list[Number(b.dataset.i)];
        if (state.dirty && !confirm('Discard unsaved changes to the show that is open now?')) return;
        const r = await window.api.readShowFile(item.file);
        if (r.error) { alert('Could not read that backup: ' + r.error); return; }
        closeModal();
        await loadShow(r.data, state.showPath);
        markDirty();
        log(`Restored the backup from ${item.name} – Save to keep it`, 'err');
      }));
    });
  },

  // ---------- templates ----------
  templateData(includeCues) {
    const data = serializeAbs();
    data.title = 'Untitled Show';
    if (!includeCues) data.lists = data.lists.map((l) => ({ id: l.id, name: l.name, cues: [] }));
    return data;
  },
  saveTemplate() {
    openModal(`<h2>Save as template</h2>
      <div class="help">A template keeps this show’s setup – audio outputs, OSC destinations, button panel, cue list names and the whole lighting patch, groups, palettes and FX – to start new shows from.</div>
      <div class="field"><label>Template name</label><input id="tpName" value="${esc(state.show.title && state.show.title !== 'Untitled Show' ? state.show.title + ' setup' : 'My setup')}"></div>
      <div class="check"><input type="checkbox" id="tpCues"><label for="tpCues">Include the cues too</label></div>
      <div class="check"><input type="checkbox" id="tpDefault"><label for="tpDefault">Use for every new show (File › New Show)</label></div>
      <div class="modal-actions"><button id="tpCancel">Cancel</button><button class="primary" id="tpSave">Save template</button></div>`, (root) => {
      $('#tpCancel', root).onclick = closeModal;
      $('#tpSave', root).onclick = async () => {
        const name = $('#tpName', root).value.trim();
        if (!name) return;
        const saved = await window.api.templateSave(name, this.templateData($('#tpCues', root).checked));
        if ($('#tpDefault', root).checked) await applySettings({ defaultTemplate: saved });
        closeModal();
        log(`Saved template “${saved}”`);
      };
    });
  },
  async newShow() {
    const name = state.settings.defaultTemplate;
    if (name) {
      try { const data = await window.api.templateRead(name); await loadShow(data, null); log(`New show from template “${name}”`); return; }
      catch (e) { log(`Default template “${name}” not found – starting blank`, 'err'); }
    }
    await loadShow(defaultShow(), null);
  },
  async chooseTemplate() {
    const list = await window.api.templatesList();
    const def = state.settings.defaultTemplate;
    openModal(`<h2>New show from template</h2>
      ${list.length ? `<table class="simple"><tr><th>Template</th><th></th></tr>${list.map((t, i) => `<tr><td><b>${esc(t.name)}</b>${t.name === def ? ' <span class="dim">(default)</span>' : ''}</td>
        <td style="white-space:nowrap"><button class="primary" data-use="${i}">Use</button> <button data-def="${i}">${t.name === def ? 'Unset default' : 'Make default'}</button> <button class="danger-text" data-del="${i}">Delete</button></td></tr>`).join('')}</table>`
        : '<div class="help">No templates yet. Set up a show the way you like it, then use File › Save as Template….</div>'}
      <div class="modal-actions"><button id="tlBlank">Blank show</button><button id="tlClose">Close</button></div>`, (root) => {
      $('#tlClose', root).onclick = closeModal;
      $('#tlBlank', root).onclick = async () => { if (state.dirty && !confirm('Discard unsaved changes?')) return; closeModal(); await loadShow(defaultShow(), null); };
      root.querySelectorAll('[data-use]').forEach((b) => (b.onclick = async () => {
        if (state.dirty && !confirm('Discard unsaved changes?')) return;
        const t = list[Number(b.dataset.use)];
        closeModal();
        await loadShow(await window.api.templateRead(t.name), null);
        log(`New show from template “${t.name}”`);
      }));
      root.querySelectorAll('[data-def]').forEach((b) => (b.onclick = async () => { const t = list[Number(b.dataset.def)]; await applySettings({ defaultTemplate: t.name === def ? '' : t.name }); closeModal(); this.chooseTemplate(); }));
      root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { const t = list[Number(b.dataset.del)]; if (!confirm(`Delete the template “${t.name}”?`)) return; await window.api.templateRemove(t.name); if (t.name === def) await applySettings({ defaultTemplate: '' }); closeModal(); this.chooseTemplate(); }));
    });
  },

  // ---------- bundle ----------
  bundle() {
    const nMissing = state.missing.size;
    openModal(`<h2>Export show bundle</h2>
      <div class="help">Copies the show and every audio, video, image and playlist file it uses into one folder:
      <code>&lt;Show name&gt;/&lt;Show name&gt;.showcue</code> and <code>Media/Audio</code>, <code>Media/Video</code>, <code>Media/Images</code>, <code>Media/Playlists</code>. Copy that folder to a backup machine or a USB drive and open the show from there – every file is found automatically.</div>
      ${nMissing ? `<div class="help" style="color:#fca5a5">${nMissing} cue${nMissing === 1 ? ' has a' : 's have'} missing media; those files can’t be included.</div>` : ''}
      <div class="modal-actions"><button id="bdCancel">Cancel</button><button class="primary" id="bdGo">Choose folder &amp; export…</button></div>`, (root) => {
      $('#bdCancel', root).onclick = closeModal;
      $('#bdGo', root).onclick = async () => {
        $('#modalBody').innerHTML = `<h2>Exporting show bundle…</h2><div class="progress"><div id="bdBar"></div></div><div id="bdTxt" class="help">Choose a folder…</div>`;
        $('#modal').dataset.locked = '1';
        const off = window.api.onBundleProgress((p) => {
          const bar = $('#bdBar'); if (bar) bar.style.width = (p.total ? (p.done / p.total) * 100 : 100) + '%';
          const t = $('#bdTxt'); if (t) t.textContent = `${(p.done / 1e6).toFixed(0)} of ${(p.total / 1e6).toFixed(0)} MB – ${p.file}`;
        });
        let r;
        try { r = await window.api.exportBundle(serializeAbs()); } finally { off(); delete $('#modal').dataset.locked; }
        if (!r) { closeModal(); return; }
        if (r.error) { openModal(`<h2>Bundle not exported</h2><div class="help">${esc(r.error)}</div><div class="modal-actions"><button id="bdOk">OK</button></div>`, (rt) => { $('#bdOk', rt).onclick = closeModal; }); log(`Bundle failed: ${r.error}`, 'err'); return; }
        log(`Exported bundle: ${r.files} files to ${r.folder}`);
        openModal(`<h2>Show bundle exported</h2>
          <div class="help"><b>${r.files}</b> media file${r.files === 1 ? '' : 's'} (${(r.bytes / 1e6).toFixed(0)} MB) copied to<br><code>${esc(r.folder)}</code></div>
          ${r.missing.length ? `<div class="help" style="color:#fca5a5">Not included (missing):<br>${r.missing.map((m) => esc(m)).join('<br>')}</div>` : ''}
          <div class="modal-actions"><button id="bdShow">Show in folder</button><button id="bdOpen">Open the bundled copy</button><button class="primary" id="bdOk">Done</button></div>`, (rt) => {
          $('#bdOk', rt).onclick = closeModal;
          $('#bdShow', rt).onclick = () => window.api.showInFolder(r.showPath);
          $('#bdOpen', rt).onclick = () => { closeModal(); openPath(r.showPath); };
        });
      };
    });
  }
};
window.Safety = Safety;
