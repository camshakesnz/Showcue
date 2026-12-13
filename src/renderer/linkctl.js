'use strict';
/* Main/backup link.
   The main sends every operator action (GO, stops, pause, standby moves, timeline jumps…)
   to the backup the moment it happens, plus a heartbeat 5× a second with what's playing and
   where. The backup follows, corrects drift, catches up on anything it missed, and shows
   loudly if the main disappears. Uses globals from app.js at call time. */
const LinkCtl = {
  role: 'off',
  seq: 0,
  sessionId: Math.random().toString(36).slice(2, 10),
  seen: new Set(), seenOrder: [],
  lastHb: 0, mainInfo: null, mainAddr: null, mainSession: null,
  peers: new Map(),
  hash: '', hashTimer: null,
  missing: new Map(), extra: new Map(), lastCorrect: new Map(),
  drift: 0, lostLogged: false, netStatus: null, wantPull: false,

  init() {
    window.api.onLinkMessage(({ msg, from }) => { try { this.onMessage(msg, from); } catch (e) { log(`Link error: ${e.message}`, 'err'); } });
    window.api.onLinkStatus((st) => { this.netStatus = st; this.renderPill(); });
    setInterval(() => this.heartbeat(), 200);
    setInterval(() => this.watch(), 500);
    this.updateHash();
    this.configure();
  },
  peersList() { return String(state.settings.linkPeers || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean); },
  async configure() {
    const s = state.settings;
    const before = this.role;
    this.role = s.backupMode ? 'backup' : this.peersList().length ? 'main' : 'off';
    this.netStatus = await window.api.linkConfigure({ role: this.role, port: s.linkPort || 53010, peers: this.peersList(), bind: s.linkBind || undefined });
    if (before !== this.role) { this.peers.clear(); this.lastHb = 0; this.lostLogged = false; this.mainInfo = null; }
    if (this.role === 'main') this.pushShow();
    if (this.role !== 'off') log(this.role === 'main' ? `Link: main – keeping ${this.peersList().join(', ')} in step` : 'Link: backup – following the main');
    this.renderPill(); this.renderBanner();
  },
  mainAlive() { return this.role === 'backup' && this.lastHb > 0 && Date.now() - this.lastHb < 1500; },
  blocksLocal() { return this.mainAlive(); },

  // ---------- main side ----------
  emit(ev) {
    if (this.role !== 'main') return;
    window.api.linkSend({ t: 'ev', id: this.sessionId, seq: ++this.seq, ev }, true);
  },
  showHash() {
    const s = JSON.stringify(state.show, (k, v) => ((k === 'file' || k === 'fileAbs') && typeof v === 'string' ? baseName(v) : v));
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16);
  },
  showChanged() { clearTimeout(this.hashTimer); this.hashTimer = setTimeout(() => this.updateHash(), 800); },
  updateHash() { if (!state.show) return; this.hash = this.showHash(); if (this.role === 'main') this.pushShow(); },
  pushShow() { if (state.show) window.api.linkSetShow(JSON.stringify({ data: serialize(), title: state.show.title, hash: this.hash })); },
  sendShowToBackup() { this.updateHash(); window.api.linkSend({ t: 'pull', id: this.sessionId }, true); log('Asked the backup to load this show'); },
  runningList() {
    const out = [];
    for (const i of engine.instances) {
      if (!i.live || i.parent || i.state !== 'running' || !['audio', 'video', 'group'].includes(i.kind)) continue;
      const pos = i.kind === 'group' && i.timelineTime ? i.timelineTime() : i.position();
      if (Number.isFinite(pos)) out.push([i.cue.id, Math.round(pos * 1000) / 1000]);
    }
    return out;
  },
  heartbeat() {
    if (this.role !== 'main' || !state.show) return;
    const lists = {};
    state.show.lists.forEach((l) => { lists[l.id] = playheadOf(l); });
    window.api.linkSend({ t: 'hb', id: this.sessionId, hash: this.hash, title: state.show.title, lists, paused: !!engine.paused, blackout: !!lighting.blackout, running: this.runningList() });
  },

  // ---------- both ----------
  onMessage(msg, from) {
    if (this.role === 'main' && msg.t === 'ack') {
      this.peers.set(from, { last: Date.now(), ...msg });
      return;
    }
    if (this.role !== 'backup') return;
    if (msg.t === 'hb') return this.onHeartbeat(msg, from);
    if (msg.t === 'ev') {
      const key = msg.id + ':' + msg.seq;
      if (this.seen.has(key)) return;
      this.seen.add(key); this.seenOrder.push(key);
      if (this.seenOrder.length > 1000) this.seen.delete(this.seenOrder.shift());
      this.apply(msg.ev);
      return;
    }
    if (msg.t === 'pull') {
      if (Date.now() - (this.lastPullReq || 0) < 2000) return; // the request arrives 3 times
      this.lastPullReq = Date.now();
      if (Safety.busy()) { this.wantPull = true; log('The main sent a new version of the show – it loads when nothing is playing', 'err'); } else this.pull();
    }
  },

  // ---------- backup side ----------
  apply(ev) {
    const cueOf = (id) => { const f = findCue(id); return f ? f.cue : null; };
    switch (ev.type) {
      case 'fire': { const c = cueOf(ev.cueId); if (c) { fireCue(c, { fromLink: true, now: !!ev.now }); log(`↳ ${c.number || ''} ${c.name} (from main)`, 'in'); } else log('Main fired a cue this show doesn’t have – get the show from the main', 'err'); break; }
      case 'stopCue': stopCueUser(ev.cueId, ev.fade, { fromLink: true }); break;
      case 'stopAll': stopAll({ fromLink: true }); break;
      case 'panic': engine.panic(Number(ev.fade) || 1.5); break;
      case 'pause': setPausedAll(ev.paused, { fromLink: true }); break;
      case 'playhead': this.setListPlayhead(ev.listId, ev.idx); break;
      case 'action': runAction({ action: ev.action, fade: ev.fade, value: ev.value }, { fromLink: true }); break;
      case 'playFrom': { const c = cueOf(ev.cueId); if (c) { engine.stopCue(c.id, 0); engine.playFrom(c, Number(ev.T) || 0, !!ev.chase); } break; }
      case 'seek': { const i = engine.liveInstance(ev.cueId); if (i && i.seek) i.seek(Number(ev.T) || 0, !!ev.chase); break; }
    }
  },
  setListPlayhead(listId, idx) {
    const L = listById(listId);
    if (!L) return;
    if (L === activeList()) { if (state.playhead !== idx) setPlayhead(idx, { fromLink: true }); }
    else if (state.playheads[L.id] !== idx) { state.playheads[L.id] = idx; renderListTabs(); }
  },
  onHeartbeat(msg, from) {
    const was = this.mainAlive();
    if (this.mainSession && this.mainSession !== msg.id) { this.seen.clear(); this.seenOrder = []; log('The main restarted', 'err'); }
    this.mainSession = msg.id;
    this.lastHb = Date.now(); this.mainInfo = msg; this.mainAddr = from;
    if (!was) { log(`Following the main at ${from}`, this.lostLogged ? 'err' : ''); this.lostLogged = false; }
    const same = msg.hash === this.hash;
    // keep standby, pause and blackout identical
    for (const [id, idx] of Object.entries(msg.lists || {})) this.setListPlayhead(id, idx);
    if (!!engine.paused !== !!msg.paused) setPausedAll(msg.paused, { fromLink: true });
    if (!!lighting.blackout !== !!msg.blackout) lighting.blackout = !!msg.blackout;
    let maxDrift = 0;
    if (same && state.settings.linkCorrect !== false) maxDrift = this.syncRunning(msg.running || []);
    this.drift = maxDrift;
    window.api.linkSend({ t: 'ack', hash: this.hash, same, drift: Math.round(maxDrift * 1000), running: engine.instances.filter((i) => i.live && !i.parent).length });
    if (this.wantPull && !Safety.busy()) { this.wantPull = false; this.pull(); }
  },
  // Make what's playing here match the main: correct drift, start what we missed, stop what the main stopped.
  syncRunning(mainList) {
    const now = Date.now();
    const mainIds = new Set(mainList.map(([id]) => id));
    let maxDrift = 0;
    for (const [id, pos] of mainList) {
      const own = engine.liveInstance(id);
      if (!own) {
        const n = (this.missing.get(id) || 0) + 1;
        this.missing.set(id, n);
        if (n >= 3 && pos > 0.3) {
          const f = findCue(id);
          if (f) { const inst = engine.playFrom(f.cue, pos + (engine.paused ? 0 : 0.02), true); if (inst && engine.paused) inst.pause(); log(`Caught up with the main: started ${f.cue.number || f.cue.name} at ${fmt(pos, true)}`, 'err'); }
          this.missing.delete(id);
        }
        continue;
      }
      this.missing.delete(id);
      if (own.state !== 'running' || own.paused) continue;
      const ownPos = own.kind === 'group' && own.timelineTime ? own.timelineTime() : own.position();
      if (!Number.isFinite(ownPos)) continue;
      const d = ownPos - pos;
      maxDrift = Math.max(maxDrift, Math.abs(d));
      if (Math.abs(d) > 0.15 && own.seek && now - (this.lastCorrect.get(id) || 0) > 3000) {
        this.lastCorrect.set(id, now);
        own.seek(pos + 0.01, false);
        log(`Corrected ${own.cue.number || own.cue.name} by ${Math.round(d * 1000)} ms to match the main`);
      }
    }
    for (const i of engine.instances) {
      if (!i.live || i.parent || i.state !== 'running' || !['audio', 'video', 'group'].includes(i.kind) || mainIds.has(i.cue.id)) { this.extra.delete(i.cue.id); continue; }
      const n = (this.extra.get(i.cue.id) || 0) + 1;
      this.extra.set(i.cue.id, n);
      if (n >= 3) { i.cancelled = true; i.stop(0.3); this.extra.delete(i.cue.id); log(`Stopped ${i.cue.number || i.cue.name} – the main isn’t playing it`, 'err'); }
    }
    return maxDrift;
  },
  async pull() {
    if (Safety.busy()) { alert('Stop everything first – loading a show stops what’s playing.'); return; }
    log('Getting the show from the main…');
    const r = await window.api.linkFetchShow();
    if (!r || r.error || !r.data) { log(`Couldn’t get the show from the main: ${r ? r.error : 'no reply'}`, 'err'); return; }
    await loadShow(r.data, state.showPath);
    if (state.showPath) await save(false); else markDirty();
    log(`Loaded “${r.title}” from the main${state.missing.size ? ` – ${state.missing.size} media files missing here` : ''}`, state.missing.size ? 'err' : '');
  },
  takeOver() {
    if (!confirm('Take over? This machine will start sending OSC and DMX and respond to Companion and the keyboard. Make sure the main machine is really out of action.')) return;
    applySettings({ backupMode: false });
    log('TOOK OVER from the main – this machine now sends OSC and DMX', 'err');
  },
  watch() {
    if (this.role === 'backup' && this.lastHb && !this.mainAlive() && !this.lostLogged) {
      this.lostLogged = true;
      log('MAIN LOST – no contact with the main machine', 'err');
      if (state.settings.linkAutoTakeover) { applySettings({ backupMode: false }); log('Took over automatically – this machine now sends OSC and DMX', 'err'); }
    }
    this.renderPill(); this.renderBanner();
  },

  // ---------- display ----------
  peerState() {
    const now = Date.now();
    return this.peersList().map((ip) => {
      const p = [...this.peers.entries()].find(([addr]) => addr === ip || addr.endsWith(':' + ip));
      const info = p ? p[1] : null;
      return { ip, alive: !!info && now - info.last < 1500, same: !!info && info.hash === this.hash, drift: info ? info.drift : 0 };
    });
  },
  statusText() {
    if (this.role === 'main') { const ps = this.peerState(); const up = ps.filter((p) => p.alive).length; return `main · ${up}/${ps.length} backup${ps.length === 1 ? '' : 's'}`; }
    if (this.role === 'backup') return this.mainAlive() ? 'backup · following main' : this.lastHb ? 'backup · MAIN LOST' : 'backup · waiting for main';
    return '';
  },
  renderPill() {
    const p = $('#pillLink');
    if (!p) return;
    p.classList.toggle('hidden', this.role === 'off');
    if (this.role === 'off') return;
    let cls = 'ok', text;
    if (this.role === 'main') {
      const ps = this.peerState();
      const down = ps.filter((x) => !x.alive), diff = ps.filter((x) => x.alive && !x.same);
      text = down.length ? `Backup: ${down.length === ps.length ? 'not responding' : down.length + ' down'}` : diff.length ? 'Backup: show differs' : `Backup: linked ✓`;
      cls = down.length ? 'bad' : diff.length ? 'warnsoft' : 'ok';
      p.title = ps.map((x) => `${x.ip}: ${x.alive ? (x.same ? 'in step' : 'different show') + `, drift ${x.drift} ms` : 'not responding'}`).join('\n') + '\nClick to send this show to the backup';
      p.onclick = () => this.sendShowToBackup();
    } else {
      text = this.mainAlive() ? 'Following main ✓' : this.lastHb ? 'MAIN LOST' : 'Waiting for main';
      cls = this.mainAlive() ? 'ok' : this.lastHb ? 'bad' : 'warnsoft';
      p.onclick = () => openSettings();
    }
    p.textContent = text;
    p.className = `pill ${cls}`;
  },
  renderBanner() {
    const b = $('#linkBanner');
    if (!b) return;
    let html = '';
    if (this.role === 'backup') {
      const same = this.mainInfo && this.mainInfo.hash === this.hash;
      if (this.mainAlive()) {
        html = same
          ? `<div class="lb ok"><b>BACKUP</b> · following the main (${esc(this.mainAddr)}) · in step${this.drift ? ` · drift ${Math.round(this.drift * 1000)} ms` : ''}<span class="sp"></span><button data-lb="take">Take over</button></div>`
          : `<div class="lb warn"><b>BACKUP</b> · the show here is different from the main’s – cues may not match<span class="sp"></span><button data-lb="pull">Get the show from the main</button><button data-lb="take">Take over</button></div>`;
      } else if (this.lastHb) {
        html = `<div class="lb bad"><b>MAIN LOST</b> · no contact with the main machine for ${Math.round((Date.now() - this.lastHb) / 1000)} s. This machine is playing on its own and sends no OSC or DMX.<span class="sp"></span><button data-lb="take" class="primary">Take over – send OSC &amp; DMX from here</button></div>`;
      } else {
        html = `<div class="lb warn"><b>BACKUP</b> · waiting to hear from the main on port ${esc(state.settings.linkPort || 53010)}<span class="sp"></span><button data-lb="take">Take over</button></div>`;
      }
    }
    if (b._html === html) return;
    b._html = html; b.innerHTML = html;
    b.classList.toggle('hidden', !html);
    b.querySelectorAll('[data-lb]').forEach((x) => (x.onclick = () => (x.dataset.lb === 'take' ? this.takeOver() : this.pull())));
  },
  checkItems() {
    const out = [];
    if (this.role === 'off') { out.push(['info', 'No backup machine linked', 'Optional: link a second computer in Settings › Main / backup.']); return out; }
    if (this.role === 'main') {
      for (const p of this.peerState()) {
        if (!p.alive) out.push(['bad', `Backup ${p.ip} isn’t responding`, 'Is ShowCue open there, in backup mode, on the same network and link port?']);
        else if (!p.same) out.push(['warn', `Backup ${p.ip} has a different version of the show`, '', { label: 'Send show', fn: () => this.sendShowToBackup() }]);
        else out.push(['ok', `Backup ${p.ip} linked and in step`, `drift ${p.drift} ms`]);
      }
    } else if (this.mainAlive()) {
      out.push(this.mainInfo.hash === this.hash ? ['ok', `Backup: following the main at ${this.mainAddr}, same show`] : ['warn', 'Backup: the show differs from the main’s', '', { label: 'Get show', fn: () => this.pull() }]);
    } else out.push(['bad', 'Backup: can’t hear the main', 'Check the main lists this computer’s IP address and both use the same link port.']);
    return out;
  },
  async settingsSection(box) {
    const s = state.settings;
    const info = await window.api.appInfo();
    const ips = info.ips.map((i) => i.address).join(', ') || 'no network';
    box.innerHTML = `<h4>Main / backup</h4>
      <div class="check"><input type="checkbox" id="lkBackup" ${s.backupMode ? 'checked' : ''}><label for="lkBackup"><b>This is the backup machine</b> – it plays everything but sends no OSC or DMX, and follows the main</label></div>
      <div class="row2">
        <div class="field"><label>On the main: backup computers to keep in step (IP addresses)</label><input id="lkPeers" placeholder="e.g. 192.168.1.21" value="${esc(s.linkPeers || '')}" ${s.backupMode ? 'disabled' : ''}></div>
        <div class="field"><label>Link port (same on both)</label><input id="lkPort" type="number" value="${Number(s.linkPort) || 53010}"></div>
      </div>
      <div class="check"><input type="checkbox" id="lkCorrect" ${s.linkCorrect !== false ? 'checked' : ''}><label for="lkCorrect">Backup corrects drift and catches up on anything it missed</label></div>
      <div class="check"><input type="checkbox" id="lkAuto" ${s.linkAutoTakeover ? 'checked' : ''}><label for="lkAuto">If the main disappears, the backup takes over by itself (sends OSC and DMX)</label></div>
      <div class="help">This computer: ${esc(ips)}. The main sends every GO, stop, pause and standby move to the backup straight away; the backup ignores its own keyboard, buttons and Companion while the main is there, so Companion can send to both. Open the same show on both (File › Export Show Bundle makes copying easy) – or click the Backup pill on the main to send its show across.</div>`;
    $('#lkBackup', box).onchange = (e) => applySettings({ backupMode: e.target.checked }).then(() => this.settingsSection(box));
    $('#lkPeers', box).onchange = (e) => applySettings({ linkPeers: e.target.value.trim() });
    $('#lkPort', box).onchange = (e) => applySettings({ linkPort: Number(e.target.value) || 53010 });
    $('#lkCorrect', box).onchange = (e) => applySettings({ linkCorrect: e.target.checked });
    $('#lkAuto', box).onchange = (e) => applySettings({ linkAutoTakeover: e.target.checked });
  }
};
window.LinkCtl = LinkCtl;
