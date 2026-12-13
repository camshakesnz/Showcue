'use strict';
/* ShowCue UI */
// Engine, probeDuration and kindOfFile come from engine.js (loaded first).
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const newId = () => 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const COLORS = ['', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#94a3b8'];
const TYPE_LABEL = { audio: 'AUDIO', video: 'VIDEO', osc: 'OSC', light: 'LIGHT', group: 'GROUP', fade: 'FADE', stop: 'STOP', memo: 'MEMO' };

const state = {
  show: null, showPath: null, dirty: false, selectedId: null, playhead: 0, mode: 'edit',
  settings: {}, missing: new Set(), durations: new Map(), collapsed: new Set(), oscIn: null, lastGo: 0,
  listId: 'main', playheads: {}, rev: 0, savedRev: 0, lastSaveAt: Date.now(), unplayable: new Map()
};

// ---------------- paths ----------------
const isAbs = (p) => /^([A-Za-z]:[\\/]|\\\\|\/)/.test(p || '');
const sepOf = (p) => (p && p.includes('\\') && !p.includes('/') ? '\\' : '/');
const dirOf = (p) => (p || '').replace(/[\\/][^\\/]*$/, '');
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
function normalizeJoin(base, rel) {
  const sep = sepOf(base);
  const parts = base.split(/[\\/]/);
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === '..') { if (parts.length > 1) parts.pop(); }
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join(sep);
}
function toAbs(file, showPath) {
  if (!file) return '';
  if (isAbs(file) || !showPath) return file;
  return normalizeJoin(dirOf(showPath), file);
}
function toRel(abs, showPath) {
  if (!abs || !showPath || !isAbs(abs)) return abs;
  const win = /^[A-Za-z]:/.test(abs) || abs.startsWith('\\\\');
  const a = abs.split(/[\\/]/), b = dirOf(showPath).split(/[\\/]/);
  let i = 0;
  while (i < a.length && i < b.length && (win ? a[i].toLowerCase() === b[i].toLowerCase() : a[i] === b[i])) i++;
  const minCommon = win ? 2 : 3;
  if (i < minCommon) return abs;
  const ups = b.length - i;
  if (ups > 5) return abs;
  return [...Array(ups).fill('..'), ...a.slice(i)].join('/');
}
const resolvePath = (file) => toAbs(file, state.showPath);

// ---------------- show model ----------------
function defaultShow() {
  return {
    format: 'showcue', version: 1, title: 'Untitled Show',
    settings: { goGuard: 0.3, panicFade: 1.5, oscDestinations: [{ id: 'lx', name: 'Lighting console', host: '', port: 7001 }] },
    lists: [{ id: 'main', name: 'Main', cues: [] }],
    library: []
  };
}

// ---------------- cue lists ----------------
// A show has one or more cue lists, each with its own standby cue. state.show.cues always
// means the list on screen (a non-saved getter), so the rest of the app works on that list.
function ensureLists(show) {
  if (!Array.isArray(show.lists) || !show.lists.length) show.lists = [{ id: 'main', name: 'Main', cues: Array.isArray(show.cues) ? show.cues : [] }];
  for (const l of show.lists) { if (!Array.isArray(l.cues)) l.cues = []; if (!l.id) l.id = newId(); if (!l.name) l.name = 'List'; }
  delete show.cues;
  Object.defineProperty(show, 'cues', { configurable: true, enumerable: false, get() { return listIn(show).cues; }, set(v) { listIn(show).cues = v; } });
  return show;
}
function listIn(show) { return show.lists.find((l) => l.id === state.listId) || show.lists[0]; }
function activeList() { return listIn(state.show); }
function listById(id) { return state.show.lists.find((l) => l.id === id) || null; }
function findList(key) {
  const k = String(key ?? '').trim().toLowerCase();
  return state.show.lists.find((l) => l.id === key || l.name.trim().toLowerCase() === k) || (/^\d+$/.test(k) ? state.show.lists[Number(k) - 1] : null) || null;
}
function listOfCue(cueOrId) {
  const id = cueOrId && cueOrId.id ? cueOrId.id : cueOrId;
  for (const l of state.show.lists) { let hit = false; walk(l.cues, (c) => { if (c.id === id) hit = true; }); if (hit) return l; }
  return null;
}
function playheadOf(l) { return l === activeList() ? state.playhead : Math.min(state.playheads[l.id] || 0, l.cues.length); }
function switchList(id, opts = {}) {
  if (!listById(id)) return;
  if (id !== activeList().id) {
    state.playheads[activeList().id] = state.playhead;
    state.listId = id;
    state.playhead = Math.min(state.playheads[id] || 0, activeList().cues.length);
  }
  if (!opts.keepSelection) { const c = activeList().cues[state.playhead] || activeList().cues[0]; state.selectedId = c ? c.id : null; }
  renderListTabs();
  renderAll();
}
function makeCue(type, extra = {}) {
  const base = { id: newId(), number: '', name: '', type, preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false };
  const byType = {
    audio: { file: '', level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: 0, loop: false, playlist: false },
    video: { file: '', level: 0, fadeIn: 0.5, fadeOut: 0, start: 0, end: 0, loop: false, fit: 'contain', holdLastFrame: false, imageDuration: 0, screens: [1], replace: true, transition: 'dissolve' },
    osc: { destination: (state.show && state.show.settings.oscDestinations[0] || {}).id || '', address: '/hog/playback/go/0', args: '' },
    group: { children: [] },
    light: { light: LightingEngine.emptyLight() },
    fade: { target: '', level: -60, opacity: '', duration: 3, stopWhenDone: true },
    stop: { target: '', fade: 0 },
    memo: {}
  };
  const names = { audio: 'Audio', video: 'Video', osc: 'OSC cue', light: 'Look', group: 'Timeline group', fade: 'Fade', stop: 'Stop all', memo: 'Memo' };
  return { ...base, name: names[type] || '', ...byType[type], ...extra };
}
function walk(cues, fn, parent = null) {
  cues.forEach((c, i) => { fn(c, parent, cues, i); if (c.type === 'group') walk(c.children || [], fn, c); });
}
function findCue(id) {
  let r = null;
  for (const L of state.show.lists) {
    walk(L.cues, (c, parent, list, index) => { if (!r && c.id === id) r = { cue: c, parent, list, index, owner: L }; });
    if (r) break;
  }
  return r;
}
function allCues() { const out = []; for (const L of state.show.lists) walk(L.cues, (c) => out.push(c)); return out; }
function mapFiles(show, fn) {
  for (const L of show.lists || [{ cues: show.cues || [] }]) walk(L.cues || [], (c) => { if (c.file !== undefined) fn(c); });
  for (const e of Array.isArray(show.library) ? show.library : []) if (e && e.cue) walk([e.cue], (c) => { if (c.file !== undefined) fn(c); }); // linked-cue library
}

function serialize() {
  const data = JSON.parse(JSON.stringify(state.show));
  mapFiles(data, (c) => {
    if (!c.file) { delete c.fileAbs; return; }
    const abs = resolvePath(c.file);
    c.fileAbs = abs;
    c.file = toRel(abs, state._savingTo || state.showPath);
  });
  return data;
}
// A copy of the show with every media path absolute (for bundles and templates).
function serializeAbs() {
  const data = JSON.parse(JSON.stringify(state.show));
  mapFiles(data, (c) => { delete c.fileAbs; if (c.file) c.file = resolvePath(c.file); });
  return data;
}

async function loadShow(data, path, opts = {}) {
  if (!data || data.format !== 'showcue') { alert('That file is not a ShowCue show.'); return; }
  if (!opts.keepRunning) engine.stopAll(0);
  const show = { ...defaultShow(), ...data, settings: { ...defaultShow().settings, ...(data.settings || {}) } };
  if (!Array.isArray(data.lists)) show.lists = [{ id: 'main', name: 'Main', cues: Array.isArray(data.cues) ? data.cues : [] }];
  state.listId = show.lists[0] && show.lists[0].id || 'main';
  state.playheads = {};
  ensureLists(show);
  // make every media path absolute in memory; fall back to the absolute path saved last time
  const list = [];
  mapFiles(show, (c) => { if (c.file) list.push(c); });
  const rel = list.map((c) => toAbs(c.file, path));
  const okRel = await window.api.exists(rel);
  const abs = list.map((c) => c.fileAbs || '');
  const okAbs = await window.api.exists(abs);
  list.forEach((c, i) => { c.file = okRel[i] || !okAbs[i] ? rel[i] : abs[i]; delete c.fileAbs; });
  LightingEngine.ensureLighting(show);
  CueLib.repair(show);
  const prevPath = state.showPath, wasDirty = state.dirty;
  state.show = show; state.showPath = path; state.dirty = false; state.playhead = 0;
  state.rev++; state.savedRev = state.rev; state.lastSaveAt = Date.now();
  if (wasDirty && prevPath !== path && !opts.keepRecovery) window.api.recoveryClear(prevPath);
  lighting.progClear(); lighting.stage.clear(); lighting.stageFx.clear();
  state.lightNext = {};
  lighting.rebuild();
  applyAudioMap();
  state.selectedId = show.cues[0] ? show.cues[0].id : null;
  state.durations.clear();
  state.collapsed = new Set(allCues().filter((c) => c.type === 'group').map((c) => c.id));
  state.unplayable.clear();
  window.api.setDirty(false);
  resetHistory();
  renderListTabs();
  renderAll();
  refreshMedia();
  if (window.LinkCtl) LinkCtl.showChanged();
  if (window.EditStation) EditStation.showChanged();
  if (window.Claude) Claude.showOpened();
  if (window.EditStation) EditStation.showOpened();
  log(`Opened ${path ? baseName(path) : 'new show'}`);
}

function markDirty() {
  if (window.CueLib) CueLib.sync(); // linked cues: copy an edit to every use
  state.rev++;
  if (!state.dirty) { state.dirty = true; window.api.setDirty(true); }
  if (window.LinkCtl) LinkCtl.showChanged();
  if (window.EditStation) EditStation.showChanged();
  updateTitle();
  scheduleMediaRefresh();
  scheduleSnapshot();
  if (window.Timeline) Timeline.requestDraw();
}

// ---------------- undo / redo (whole-show snapshots) ----------------
const undoHist = { list: [], index: -1, timer: null };
function snapshotNow() {
  clearTimeout(undoHist.timer); undoHist.timer = null;
  const json = JSON.stringify(state.show);
  if (undoHist.list[undoHist.index] === json) return;
  undoHist.list = undoHist.list.slice(0, undoHist.index + 1);
  undoHist.list.push(json);
  if (undoHist.list.length > 150) undoHist.list.shift();
  undoHist.index = undoHist.list.length - 1;
}
function scheduleSnapshot() { clearTimeout(undoHist.timer); undoHist.timer = setTimeout(snapshotNow, 450); }
function resetHistory() { undoHist.list = [JSON.stringify(state.show)]; undoHist.index = 0; }
function restoreSnapshot(i) {
  undoHist.index = i;
  state.show = ensureLists(JSON.parse(undoHist.list[i]));
  if (!listById(state.listId)) state.listId = state.show.lists[0].id;
  state.rev++;
  if (window.LinkCtl) LinkCtl.showChanged();
  if (window.EditStation) EditStation.showChanged();
  LightingEngine.ensureLighting(state.show);
  lighting.rebuild();
  if (state.selectedId && !findCue(state.selectedId)) state.selectedId = state.show.cues[0] ? state.show.cues[0].id : null;
  state.playhead = Math.min(state.playhead, state.show.cues.length);
  if (!state.dirty) { state.dirty = true; window.api.setDirty(true); }
  updateTitle(); renderListTabs(); renderAll(); scheduleMediaRefresh();
}
function undo() {
  if (undoHist.timer) snapshotNow();
  if (undoHist.index > 0) { restoreSnapshot(undoHist.index - 1); log('Undo'); } else log('Nothing to undo');
}
function redo() {
  if (undoHist.timer) snapshotNow();
  if (undoHist.index < undoHist.list.length - 1) { restoreSnapshot(undoHist.index + 1); log('Redo'); }
}
function updateTitle() {
  const name = state.showPath ? baseName(state.showPath) : 'Untitled';
  $('#showTitle').textContent = (state.show.title || name) + (state.dirty ? ' •' : '');
  window.api.setTitle(`ShowCue – ${name}${state.dirty ? ' (edited)' : ''}`);
}

async function save(saveAs, opts = {}) {
  if (state._saving) return false;
  state._saving = true;
  try {
    const rev = state.rev;
    const target = state.showPath;
    let r;
    if (!target || saveAs) {
      r = await window.api.saveShow({ filePath: state.showPath || (state.show.title || 'Show') + '.showcue', data: serialize(), saveAs: true, prevPath: state.showPath });
      if (!r) return false;
      if (!r.error) {
        // re-save with paths relative to the new location
        state._savingTo = r.path;
        const r2 = await window.api.saveShow({ filePath: r.path, data: serialize(), prevPath: state.showPath });
        state._savingTo = null;
        if (r2 && r2.error) r = r2;
        else state.showPath = r.path;
      }
    } else {
      r = await window.api.saveShow({ filePath: target, data: serialize(), auto: !!opts.auto });
    }
    if (!r || r.error) {
      log(`SAVE FAILED: ${r ? r.error : 'unknown error'}`, 'err');
      if (!opts.auto) alert(`The show could not be saved:\n${r ? r.error : 'unknown error'}\n\nTry File › Save As… to another place.`);
      return false;
    }
    state.lastSaveAt = Date.now();
    state.savedRev = rev;
    if (state.rev === rev) { state.dirty = false; window.api.setDirty(false); }
    updateTitle();
    log(`${opts.auto ? 'Autosaved' : 'Saved'} ${baseName(state.showPath)}`);
    return true;
  } finally { state._saving = false; state._savingTo = null; }
}

// ---------------- engine host ----------------
const lighting = new LightingEngine.Lighting({ getShow: () => state.show });
const engine = new Engine({
  lighting,
  getCues: () => state.show.cues,
  listOf: (cue) => (listOfCue(cue) || activeList()).cues,
  audioRoute,
  resolvePath,
  destination: (id) => { const d = state.show.settings.oscDestinations || []; return d.find((x) => x.id === id) || d[0] || null; },
  ensureOutput,
  log: (m, cls) => log(m, cls),
  // a playlist track that won't play: list it with the other media that needs converting
  unplayable: (p, why) => { if (/can.t play/.test(why) && !state.unplayable.has(p)) { state.unplayable.set(p, 'audio format not supported'); renderPills(); } },
  changed: () => { scheduleRowState(); if (window.Timeline) Timeline.requestDraw(); }
});

// ---------- hardware alerts ----------
// Loud banners for things that break mid-show (audio interface or display unplugged).
const Alerts = {
  items: new Map(),
  set(key, level, html) { this.items.set(key, { level, html }); this.render(); },
  clear(key) { if (this.items.delete(key)) this.render(); },
  render() {
    const b = $('#alertBanner');
    const html = [...this.items.values()].map((a) => `<div class="ab ${a.level === 'warn' ? 'warn' : ''}">${a.html}<span class="sp"></span></div>`).join('');
    b.innerHTML = html; b.classList.toggle('hidden', !html);
  }
};
// Park banner: impossible to miss while anything is parked, with a one-click release
// Programmer banner in show mode: values held in the programmer sit on top of every cue
function programmerAlert() {
  const n = lighting.prog.size + new Set([...lighting.progFx.keys()].map((k) => k.split('|')[0])).size;
  if (state.mode === 'show' && n) Alerts.set('prog', 'warn', `<b>PROGRAMMER ACTIVE</b> · ${lighting.prog.size || n} fixture${(lighting.prog.size || n) === 1 ? '' : 's'} held over the cues – what you set there wins until you clear it <button data-prog="clear" class="danger">Clear programmer</button>`);
  else Alerts.clear('prog');
}
lighting.onChange((what) => { if (what === 'programmer') programmerAlert(); });
lighting.onChange((what) => {
  if (what !== 'park') return;
  const n = lighting.park.size;
  if (!n) { Alerts.clear('park'); renderPills(); return; }
  const lv = [...new Set([...lighting.park.values()].map((v) => Math.round(v * 100) + '%'))].join(' / ');
  Alerts.set('park', 'warn', `<b>PARKED</b> · ${n} fixture${n === 1 ? '' : 's'} held at ${lv} – cues don’t change ${n === 1 ? 'it' : 'them'} on the rig <button data-park="open">Parked…</button><button data-park="release" class="danger">Release all</button>`);
});
$('#alertBanner').addEventListener('click', (e) => {
  if (e.target.closest('[data-netpriv]')) { window.api.dmxPrivacy(); return; }
  if (e.target.closest('[data-prog]')) { lighting.progClear(); log('Cleared the programmer'); return; }
  const b = e.target.closest('[data-park]'); if (!b) return;
  if (b.dataset.park === 'release') { lighting.parkRelease(); log('Released all parked fixtures'); } else LightUI.parkDialog();
});
// an audio device's engine stopping or starting (logged, for working out what happened later)
function audioStateChanged({ key, label, state: st }, where) {
  if (st === 'suspended' || st === 'running') return; // routine on macOS; real stalls are reported by the watchdog
  const name = label || (key ? 'audio interface' : 'computer’s default output');
  log(`Audio ${name}${where ? ' (' + where + ')' : ''}: ${st === 'running' ? 'running' : st}`, st === 'running' ? '' : 'err');
}
window.api.onOutputEvent((ev) => {
  if (!ev || ev.type !== 'audio') return;
  const where = `video sound, Screen ${ev.screen}`;
  if (ev.state) audioStateChanged(ev.state, where);
  if (ev.change) audioDeviceChanged(ev.change, where);
});
function audioDeviceChanged({ lost, back }, where) {
  const outsOn = (key) => showAudioOutputs().filter((o) => { const r = audioRoute(o.id); return (r.deviceId || 'default') === (key || 'default'); }).map((o) => o.name);
  const stalledMsg = (d) => {
    const outs = outsOn(d.key);
    const name = d.label || (d.key ? 'audio interface' : 'computer’s default output');
    Alerts.set('aud:' + (d.key || 'default') + (where || ''), 'bad', `<b>AUDIO DEVICE STOPPED RESPONDING</b> · ${esc(name)}${where ? ' – ' + esc(where) : ''}${outs.length && !where ? ' (' + esc(outs.join(', ')) + ')' : ''} – cues keep running in time, silent on this device; ShowCue keeps retrying and the sound returns when it works. Check the interface, its Dante / network connection, and Audio MIDI Setup.`);
    log(`AUDIO DEVICE STOPPED RESPONDING: ${name}${where ? ' (' + where + ')' : ''} – moved to a silent output so the show keeps running; retrying`, 'err');
  };
  for (const d of lost.filter((x) => x.stalled)) stalledMsg(d);
  lost = lost.filter((x) => !x.stalled);
  for (const d of back.filter((x) => x.key === '' || !x.key)) { Alerts.clear('aud:default' + (where || '')); log(`Audio ${d.label || 'computer’s default output'}${where ? ' (' + where + ')' : ''} working again – sound restored`, 'err'); }
  back = back.filter((x) => x.key);
  for (const d of back) Alerts.clear('aud:' + d.key + (where || ''));
  for (const d of lost) {
    const outs = outsOn(d.key);
    if (!d.label) { const r = showAudioOutputs().map((o) => audioRoute(o.id)).find((x) => (x.deviceId || 'default') === (d.key || 'default')); if (r && r.label) d.label = r.label; }
    const where = state.settings.audioFallback === 'default' ? 'playing through this computer’s own output until it’s back' : 'silent, but cues keep running in time – sound returns when it’s reconnected';
    Alerts.set('aud:' + d.key, 'bad', `<b>AUDIO INTERFACE DISCONNECTED</b> · ${esc(d.label || 'audio interface')}${outs.length ? ' (' + esc(outs.join(', ')) + ')' : ''} – ${where}`);
    log(`AUDIO INTERFACE DISCONNECTED: ${d.label || d.key}${outs.length ? ' – ' + outs.join(', ') : ''}`, 'err');
  }
  for (const d of back) {
    Alerts.clear('aud:' + d.key);
    log(`Audio interface back: ${d.label || d.key} – sound restored`, 'err');
  }
  renderPills();
}
window.api.onOutputDisplay && window.api.onOutputDisplay((ev) => {
  const cfg = videoOutputs()[ev.screen - 1] || {};
  const name = `Screen ${ev.screen}${cfg.name && cfg.name !== 'Screen ' + ev.screen ? ' (' + cfg.name + ')' : ''}`;
  if (ev.reopen) {
    const busy = engine.instances.some((i) => i.live && i.kind === 'video' && (i.cue.screens || [1]).includes(ev.screen));
    if (busy) log(`${name}: its display is now connected – click Open in Settings when the screen is free`, 'err');
    else { log(`${name}: its display is now connected – opening it there`); openOutput(ev.screen); }
    return;
  }
  if (ev.lost) {
    Alerts.set('disp:' + ev.screen, 'bad', `<b>${esc(name.toUpperCase())} – DISPLAY DISCONNECTED</b> · its picture is hidden (sound keeps playing) and comes back when the display is reconnected`);
    log(`${name}: display disconnected`, 'err');
  } else {
    Alerts.clear('disp:' + ev.screen);
    log(`${name}: display reconnected – picture restored on ${ev.label || 'its display'}`, 'err');
  }
});

// ---------- audio outputs ----------
// The show names its outputs (e.g. Main, Video sound, Sting); each computer maps them to a device + channels.
function showAudioOutputs() {
  const st = state.show.settings;
  if (!Array.isArray(st.audioOutputs) || !st.audioOutputs.length) st.audioOutputs = [{ id: 'main', name: 'Main' }];
  if (!st.audioOutputs.some((o) => o.id === 'main')) st.audioOutputs.unshift({ id: 'main', name: 'Main' });
  return st.audioOutputs;
}
function audioMap() {
  const s = state.settings;
  const m = { ...(s.audioMap || {}) };
  if (!m.main) m.main = { deviceId: s.audioDeviceId || 'default', label: s.audioDeviceLabel || 'System default', ch: 1 };
  return m;
}
function audioRoute(id) { const m = audioMap(); return m[id] || m.main; }
function outputName(id) { const o = showAudioOutputs().find((x) => x.id === id); return o ? o.name : 'Main'; }
// A saved output can point at a device ID that no longer exists: macOS updates and reboots can give
// the same interface a new ID. If a device with the saved name is connected, use it (and save that).
async function relinkAudioByName() {
  let devs = [];
  try { devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId); } catch (e) { return; }
  if (!devs.length || !devs.some((d) => d.label)) return; // no names to go on
  const m = { ...(state.settings.audioMap || {}) };
  let changed = [];
  for (const [id, cfg] of Object.entries(m)) {
    if (!cfg || !cfg.deviceId || cfg.deviceId === 'default' || devs.some((d) => d.deviceId === cfg.deviceId)) continue;
    const same = cfg.label && devs.find((d) => d.label === cfg.label);
    if (same) { m[id] = { ...cfg, deviceId: same.deviceId }; changed.push(cfg.label); }
  }
  if (!changed.length) return;
  const patch = { audioMap: m };
  if (m.main && state.settings.audioDeviceId !== m.main.deviceId && changed.includes(m.main.label)) patch.audioDeviceId = m.main.deviceId;
  log(`Audio: ${[...new Set(changed)].join(', ')} has a new device ID on this computer – outputs relinked to it`);
  await applySettings(patch);
}
// lost devices that an output still uses (a device you've moved every output off doesn't count)
function lostInUse() {
  const used = new Set(showAudioOutputs().map((o) => { const r = audioRoute(o.id); return !r.deviceId || r.deviceId === 'default' ? '' : r.deviceId; }));
  return engine.router.lostDevices().filter((d) => used.has(d.key));
}
function applyAudioMap() {
  const m = audioMap();
  const map = {};
  for (const o of showAudioOutputs()) map[o.id] = m[o.id] || m.main;
  engine.setAudioMap(map);
  // clear "disconnected" banners for devices no output uses any more
  const keep = new Set(lostInUse().map((d) => 'aud:' + d.key));
  for (const k of [...Alerts.items.keys()]) if (k.startsWith('aud:') && !k.startsWith('aud:default') && ![...keep].some((x) => k.startsWith(x))) Alerts.clear(k);
  if (typeof renderPills === 'function' && state.show) try { renderPills(); } catch (e) {}
  engine.router.fallback = state.settings.audioFallback === 'default' ? 'default' : 'silent';
  engine.router.onChange = audioDeviceChanged;
  engine.router.onState = audioStateChanged;
  window.api.outputCmd({ op: 'audioFallback', value: engine.router.fallback });
}
function testOutput(id) {
  const bus = engine.router.bus(id);
  const ctx = bus.ctx, osc = ctx.createOscillator(), g = ctx.createGain();
  osc.frequency.value = 440; g.gain.value = 0.15;
  osc.connect(g); g.connect(bus.node);
  engine.router.resumeAll();
  osc.start(); osc.stop(ctx.currentTime + 0.8);
  log(`Test tone → ${outputName(id)}`);
}

// ---------- video outputs (up to 3 screens) ----------
function videoOutputs() {
  const s = state.settings;
  if (!Array.isArray(s.videoOutputs) || !s.videoOutputs.length) {
    s.videoOutputs = [1, 2, 3].map((n) => ({ name: `Screen ${n}`, displayId: n === 1 ? s.videoDisplayId || null : null, enabled: n === 1 }));
  }
  return s.videoOutputs;
}
// Screens on DeckLink devices are saved by the device's stable id (persistent id, else the slot it's in).
// Older settings may hold an enumeration-order id ("0:UltraStudio…") or another of the device's ids:
// move them onto the stable one, so each screen keeps going to the same physical connector.
function remapDecklinkIds(devices) {
  let changed = 0;
  for (const o of videoOutputs()) {
    if (!o.decklink || !o.decklink.id || (devices || []).some((d) => d.id === o.decklink.id)) continue;
    const d = (devices || []).find((x) => [x.legacyId, x.persistentId, x.topologicalId, x.handle].filter(Boolean).includes(o.decklink.id));
    if (!d) continue;
    log(`${o.name}: DeckLink ${d.name} now saved by its ${d.persistentId === d.id ? 'persistent' : d.topologicalId === d.id ? 'slot' : 'device'} id, so it stays on the same connector`);
    o.decklink.id = d.id; o.decklink.name = d.name; changed++;
  }
  if (changed) applySettings({ videoOutputs: videoOutputs() });
  return changed;
}
const outputWaiters = new Map();
async function ensureOutput(screens = [1]) {
  const open = await window.api.openOutputs();
  for (const n of screens) if (!open.includes(n)) await openOutput(n);
}
async function openOutput(n = 1) {
  const cfg = videoOutputs()[n - 1] || {};
  const ready = new Promise((res) => { outputWaiters.set(n, res); setTimeout(res, 3000); });
  const r = await window.api.openOutput(n, cfg.displayId, cfg.decklink || null);
  if (r && r.error) { outputWaiters.delete(n); log(`Screen ${n} (${cfg.name || 'output'}): ${r.error}`, 'err'); state.outputsOpen = await window.api.openOutputs(); renderPills(); return; }
  await ready;
  window.api.outputCmd({ op: 'sink', sinkId: state.settings.audioDeviceId });
  window.api.outputCmd({ op: 'audioFallback', value: engine.router.fallback });
  state.outputsOpen = await window.api.openOutputs();
  log(`Screen ${n} (${cfg.name || 'output'}) open on ${r.decklink ? 'DeckLink ' : ''}${r.label}${r.primary ? ' – as a window on the main screen (that display isn’t connected)' : ''}`);
  renderPills();
}
window.api.onOutputEvent((ev) => { if (ev.type === 'ready') { const w = outputWaiters.get(ev.screen || 1); if (w) { w(); outputWaiters.delete(ev.screen || 1); } } });
window.api.onOutputClosed(async () => { state.outputsOpen = await window.api.openOutputs(); renderPills(); });

// ---------------- logging ----------------
const logBuf = [];
setInterval(() => { if (logBuf.length) window.api.logLines(logBuf.splice(0)); }, 1000);
window.addEventListener('error', (e) => log(`Program error: ${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`, 'err'));
window.addEventListener('unhandledrejection', (e) => log(`Program error: ${e.reason && e.reason.message || e.reason}`, 'err'));
function log(msg, cls = '') {
  const el = $('#log');
  const d = new Date();
  console.log('[log] ' + msg);
  logBuf.push((cls === 'err' ? '! ' : '  ') + msg);
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `${d.toTimeString().slice(0, 8)}  ${msg}`;
  el.prepend(line);
  while (el.childNodes.length > 400) el.lastChild.remove();
  // The log never opens by itself (PANIC, Stop all etc. are logged too). Warnings while it's
  // closed show as a count on the Log button; real hardware problems get the banner at the top.
  if (cls === 'err' && !Layout.logOpen) { logUnseen++; const b = $('#logBadge'); if (b) { b.textContent = logUnseen > 99 ? '99+' : logUnseen; b.classList.remove('hidden'); } }
}
let logUnseen = 0;
// a short message at the bottom of the window (for things like "Recorded light cue 12")
function toast(msg, ms = 2200) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function clearLogBadge() { logUnseen = 0; const b = $('#logBadge'); if (b) b.classList.add('hidden'); }
function logText() { return [...$('#log').childNodes].reverse().map((n) => n.textContent).join('\n'); }
function copyText(t) { if (window.api.copyText) window.api.copyText(t); else navigator.clipboard.writeText(t).catch(() => {}); }
$('#logToggle').onclick = () => Layout.setLogOpen(!Layout.logOpen);
$('#logHide').onclick = () => Layout.setLogOpen(false);
$('#logCopy').onclick = () => copyText(logText());
$('#logClear').onclick = () => { $('#log').innerHTML = ''; clearLogBadge(); };

// ---------------- formatting ----------------
function fmt(sec, tenths) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '–';
  const neg = sec < 0; sec = Math.abs(sec);
  const m = Math.floor(sec / 60), s = sec - m * 60;
  const ss = tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return (neg ? '-' : '') + m + ':' + ss;
}
function cueDuration(c) {
  if (c.type === 'audio' || c.type === 'video') {
    if (c.type === 'video' && kindOfFile(c.file) === 'image') return Number(c.imageDuration) > 0 ? Number(c.imageDuration) : null;
    const d = state.durations.get(resolvePath(c.file));
    if (!Number.isFinite(d)) return null;
    if (c.playlist) return null;
    return (Number(c.end) > 0 ? Math.min(Number(c.end), d) : d) - (Number(c.start) || 0);
  }
  if (c.type === 'group') {
    let max = null;
    for (const ch of c.children || []) {
      const d = cueDuration(ch);
      const end = (ch.atAudioEnd ? 0 : Number(ch.preWait) || 0) + (Number.isFinite(d) ? d : 0);
      if (max === null || end > max) max = end;
    }
    return max;
  }
  if (c.type === 'fade') return Number(c.duration) || 0;
  if (c.type === 'light' && c.light) { const f = c.light.fades || {}; return Math.max(Number(c.light.fade) || 0, ...Object.values(f).map((v) => Number(v) || 0)); }
  return null;
}
function targetText(c) {
  switch (c.type) {
    case 'audio': return (c.playlist ? `Playlist: ${baseName(c.file) || '(choose folder)'}` : baseName(c.file) || '(no file)') + (c.output && c.output !== 'main' ? `  → ${outputName(c.output)}` : '');
    case 'video': return (baseName(c.file) || '(no file)') + (Array.isArray(c.screens) && (c.screens.length > 1 || c.screens[0] !== 1) ? `  → screen ${c.screens.join('+')}` : '');
    case 'osc': { const d = (state.show.settings.oscDestinations || []).find((x) => x.id === c.destination); return `${c.args || ''}  → ${d ? d.name : '?'}  ${c.address}`; }
    case 'group': { const n = (c.children || []).length; const a = (c.children || []).find((x) => x.type === 'audio'); return `${n} cue${n === 1 ? '' : 's'}${a ? ' · ' + (a.name || baseName(a.file)) : ''}`; }
    case 'fade': return `→ ${c.target || '?'}  to ${Number(c.level) <= -60 ? '-∞' : c.level + ' dB'}${c.stopWhenDone ? ', stop' : ''}`;
    case 'stop': return c.scope === 'video' ? 'All video & slides' : c.scope === 'audio' ? 'All audio' : c.target ? `→ ${c.target}` : 'ALL';
    case 'light': return LightUI.lightSummary(c.light);
    default: return '';
  }
}

// ---------------- media checks ----------------
let mediaTimer = null;
function scheduleMediaRefresh() { clearTimeout(mediaTimer); mediaTimer = setTimeout(refreshMedia, 600); }
async function refreshMedia() {
  const cues = allCues().filter((c) => (c.type === 'audio' || c.type === 'video') && c.file && !c.playlist);
  const paths = cues.map((c) => resolvePath(c.file));
  const ok = await window.api.exists(paths);
  state.missing = new Set(cues.filter((c, i) => !ok[i]).map((c) => c.id));
  // playlists: folder must contain audio
  for (const c of allCues().filter((x) => x.type === 'audio' && x.playlist)) {
    const files = c.file ? await window.api.listAudioInFolder(resolvePath(c.file)) : [];
    if (!files.length) state.missing.add(c.id);
  }
  const todo = [...new Set(paths.filter((p, i) => ok[i] && !state.durations.has(p)))];
  renderList(); renderPills();
  for (const p of todo) {
    const d = await probeDuration(p);
    state.durations.set(p, d);
  }
  if (todo.length) { renderList(); if (selected()) renderInspectorDurations(); }
  MediaCheck.checkCues();
}

// ---------------- cue list tabs ----------------
function renderListTabs() {
  const box = $('#listTabs');
  if (!box || !state.show) return;
  const running = new Set();
  for (const i of engine.instances) if (i.live && !i.parent) { const L = listOfCue(i.cue.id); if (L) running.add(L.id); }
  const many = state.show.lists.length > 1;
  const html = state.show.lists.map((l, n) => {
    const ph = l.cues[playheadOf(l)];
    return `<div class="ltab ${l === activeList() ? 'on' : ''}" data-list="${esc(l.id)}" title="${n < 9 ? 'Cmd/Ctrl+' + (n + 1) : ''}${ph ? ' · standby ' + esc(ph.number || ph.name) : ''}">
      ${running.has(l.id) ? '<span class="ldot"></span>' : ''}<span class="lname">${esc(l.name)}</span>${many && l !== activeList() && ph ? `<span class="lsb">${esc(ph.number || '')}</span>` : ''}
      ${many && l === activeList() ? '<span class="lx edit-only" title="Delete this list">✕</span>' : ''}</div>`;
  }).join('') + '<div class="ltab ladd edit-only" title="New cue list">+ List</div>'
    + `<div class="ltab lfollow ${standbyFollows() ? 'on2' : 'off2'}" title="${standbyFollows() ? 'Clicking a cue makes it the standby cue. Click to change: then clicking only selects, and Return makes the selected cue standby.' : 'Clicking a cue only selects it. Return (or right-click › Set as standby) makes it the standby cue; [ and ] move standby. Click to make standby follow selection again.'}">${standbyFollows() ? 'Standby follows selection' : 'Standby: fixed · Return = set'}</div>`;
  if (box._html !== html) { box.innerHTML = html; box._html = html; }
}
function addList() {
  if (state.mode === 'show') return;
  const L = { id: newId(), name: `List ${state.show.lists.length + 1}`, cues: [] };
  state.show.lists.push(L);
  markDirty();
  switchList(L.id);
  renameList(L);
}
function renameList(L) {
  openModal(`<h2>Cue list name</h2><div class="field"><input id="lnName" value="${esc(L.name)}"></div>
    <div class="help">Each list has its own standby cue. GO runs the list on screen; Companion can GO any list with <code>/list/${esc(L.name)}/go</code>. Useful for things like haze, house lights or walk-in music that sit outside the running order.</div>
    <div class="modal-actions"><button class="primary" id="lnOk">OK</button></div>`, (root) => {
    const inp = $('#lnName', root); inp.focus(); inp.select();
    const ok = () => { L.name = inp.value.trim() || L.name; markDirty(); closeModal(); renderListTabs(); };
    $('#lnOk', root).onclick = ok;
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  });
}
function deleteList(L) {
  if (state.show.lists.length < 2) return;
  let n = 0; walk(L.cues, () => n++);
  if (n && !confirm(`Delete the cue list “${L.name}” and its ${n} cue${n === 1 ? '' : 's'}?`)) return;
  state.show.lists.splice(state.show.lists.indexOf(L), 1);
  delete state.playheads[L.id];
  state.listId = state.show.lists[0].id;
  state.playhead = Math.min(state.playheads[state.listId] || 0, activeList().cues.length);
  markDirty();
  switchList(state.listId);
}
$('#listTabs').addEventListener('click', (e) => {
  const t = e.target.closest('.ltab');
  if (!t) return;
  if (t.classList.contains('ladd')) { addList(); return; }
  if (t.classList.contains('lfollow')) { setStandbyFollows(!standbyFollows()); return; }
  const L = listById(t.dataset.list);
  if (!L) return;
  if (e.target.classList.contains('lx')) { deleteList(L); return; }
  switchList(L.id);
});
$('#listTabs').addEventListener('dblclick', (e) => {
  const t = e.target.closest('.ltab[data-list]');
  if (t && state.mode === 'edit') renameList(listById(t.dataset.list));
});

// ---------------- rendering ----------------
function renderAll() { updateTitle(); renderList(); renderInspector(); renderPills(); prepareAround(); if (window.Timeline) Timeline.setOwnerFromSelection(); }

function visibleRows() {
  const rows = [];
  state.show.cues.forEach((c, i) => {
    rows.push({ cue: c, depth: 0, topIndex: i });
    if (c.type === 'group' && !state.collapsed.has(c.id)) (c.children || []).forEach((ch) => rows.push({ cue: ch, depth: 1, topIndex: i, parent: c }));
  });
  return rows;
}

function renderList() {
  const body = $('#cueBody');
  const rows = visibleRows();
  const html = rows.map((r) => {
    const c = r.cue;
    const cls = [r.depth ? 'child' : '', r.depth === 0 && r.topIndex === state.playhead ? 'playhead' : '', c.id === state.selectedId ? 'selected' : '', c.disabled ? 'disabled' : '', state.missing.has(c.id) ? 'missing' : '', engine.isRunning(c.id) ? 'running' : '', r.depth === 0 && c.type === 'group' ? 'groupstart' : ''].join(' ');
    const twist = c.type === 'group' ? `<span class="twisty" data-twist="${c.id}">${state.collapsed.has(c.id) ? '▸' : '▾'}</span>` : '';
    const pre = r.depth && c.atAudioEnd ? 'song end' : (Number(c.preWait) ? fmt(Number(c.preWait), true) : '');
    const cont = r.depth ? '' : c.continueMode === 'auto-continue' ? '↓ cont' : c.continueMode === 'auto-follow' ? '↓ follow' : '';
    const color = c.color ? `<span class="colorbar" style="background:${c.color}"></span>` : '';
    return `<tr data-id="${c.id}" class="${cls}">
      <td class="c-ph">${r.depth === 0 && r.topIndex === state.playhead ? '▶' : ''}</td>
      <td class="tnum">${esc(c.number)}</td>
      <td><span class="ttype t-${c.type}">${TYPE_LABEL[c.type] || c.type}</span></td>
      <td class="c-name-cell">${twist}${color}${esc(c.name)}${c.link ? CueLib.badge(c) : ''}${c.manualOnly ? '<span class="btn-badge" title="Button only – GO skips it">BUTTON</span>' : ''}${c.notes ? ' <span style="color:#f59e0b">✱</span>' : ''}</td>
      <td class="c-target-cell" title="${esc(cueProblem(c) || targetText(c))}">${state.missing.has(c.id) ? '⚠ ' : cueProblem(c) ? '<span class="cantplay">⚠ can’t play</span> ' : ''}${esc(targetText(c))}</td>
      <td>${pre}</td>
      <td>${fmt(cueDuration(c))}</td>
      <td>${cont}</td></tr>`;
  }).join('');
  body.innerHTML = html || `<tr><td colspan="8" style="padding:30px;color:#8b93a3;text-align:center">No cues yet. Use the Add buttons, drag in media files, or open a show (File › Open).</td></tr>`;
  renderStandby();
}

let rowStateTimer = null;
function scheduleRowState() {
  if (rowStateTimer) return;
  rowStateTimer = setTimeout(() => {
    rowStateTimer = null;
    for (const tr of document.querySelectorAll('#cueBody tr[data-id]')) tr.classList.toggle('running', engine.isRunning(tr.dataset.id));
    renderListTabs();
  }, 50);
}

function cueProblem(c) {
  if (!c.file || c.playlist || state.missing.has(c.id)) return '';
  const u = state.unplayable.get(resolvePath(c.file));
  return u ? `ShowCue can’t play this file (${u}). Use File › Check & Convert Media…` : '';
}
function renderStandby() {
  const c = state.show.cues[state.playhead];
  $('#standbyName').textContent = c ? `${c.number ? c.number + '  ' : ''}${c.name}` : '— end of list —';
  $('#standbyNotes').textContent = c && c.notes ? c.notes : '';
  if (window.fitTopBar) fitTopBar();
}

function renderPills() {
  const s = state.settings;
  $('#pillBackup').classList.toggle('hidden', !s.backupMode);
  const am = audioMap();
  $('#pillAudio').textContent = 'Audio: ' + (am.main.label || 'System default') + (showAudioOutputs().length > 1 ? ` +${showAudioOutputs().length - 1}` : '');
  const lostN = lostInUse().length;
  $('#pillAudio').classList.toggle('bad', lostN > 0);
  if (lostN) $('#pillAudio').textContent = `Audio: ${lostN} interface${lostN === 1 ? '' : 's'} DISCONNECTED`;
  const pv = $('#pillVideo');
  const openN = (state.outputsOpen || []).length;
  pv.textContent = 'Video: ' + (openN ? `${openN} screen${openN === 1 ? '' : 's'}` : 'closed');
  pv.classList.toggle('ok', openN > 0);
  const po = $('#pillOscIn');
  const o = state.oscIn;
  po.textContent = o ? (o.ok ? `OSC in: ${o.port}` : `OSC in: ${o.error === 'disabled' ? 'off' : 'ERROR ' + (o.error || '')}`) : 'OSC in: –';
  po.classList.toggle('ok', !!(o && o.ok));
  const pd = $('#pillDmx');
  const ds = state.dmx;
  if (ds) {
    pd.textContent = !ds.enabled ? 'DMX: off' : ds.blocked ? 'DMX: backup (not sending)' : ds.netBlocked ? 'DMX: blocked by macOS' : `DMX: ${ds.outputs} out${ds.errors ? ' · errors' : ''}`;
    pd.classList.toggle('ok', ds.enabled && !ds.blocked && !ds.errors);
    pd.classList.toggle('bad', !!(ds.enabled && ds.errors && ds.lastError));
  }
  const pm = $('#pillMissing');
  pm.textContent = `${state.missing.size} missing file${state.missing.size === 1 ? '' : 's'}`;
  pm.classList.toggle('hidden', state.missing.size === 0);
  const pu = $('#pillUnplayable');
  // cues that can't play, plus playlist tracks that can't (they have no cue of their own)
  const cuePaths = new Set(allCues().filter((c) => c.file && !c.playlist).map((c) => resolvePath(c.file)));
  const nu = allCues().filter((c) => cueProblem(c)).length + [...state.unplayable.keys()].filter((p) => !cuePaths.has(p)).length;
  pu.textContent = `${nu} can’t play`;
  pu.classList.toggle('hidden', nu === 0);
  if (window.LinkCtl) LinkCtl.renderPill();
  if (window.Claude) Claude.renderPill();
  if (window.EditStation) EditStation.render();
}

// ---------------- active cues panel ----------------
// The STANDBY name and notes fit the top bar: the name shrinks (then wraps to two lines) to fit,
// and the notes scroll. Re-fitted when the cue, the window or the bar's height changes.
function fitText(el, max, min, lines) {
  if (!el) return;
  const box = el.clientWidth; if (!box) return;
  el.style.whiteSpace = 'nowrap'; el.style.fontSize = max + 'px';
  let size = max;
  const floor1 = Math.max(min, Math.round(max * 0.62));
  while (el.scrollWidth > box + 1 && size > floor1) el.style.fontSize = (--size) + 'px';
  if (el.scrollWidth <= box + 1 || lines < 2) { el.style.maxHeight = ''; el.title = el.scrollWidth > box + 1 ? el.textContent : ''; return; }
  el.style.whiteSpace = 'normal';
  const fits = () => el.scrollHeight <= Math.ceil(size * 1.15 * lines) + 2;
  while (!fits() && size > min) el.style.fontSize = (--size) + 'px';
  el.style.maxHeight = Math.ceil(size * 1.15 * lines) + 'px';
  el.title = fits() ? '' : el.textContent;
}
var fitKey = '';
function fitTopBar(force) {
  const sb = $('.standby'); if (!sb) return;
  const h = sb.clientHeight, w = sb.clientWidth;
  const key = `${h}|${w}|${$('#standbyName').textContent}|${$('#standbyNotes').textContent.length}|${$('#nowName').textContent}`;
  if (!force && key === fitKey) return;
  fitKey = key;
  const hasNotes = !!$('#standbyNotes').textContent.trim();
  // bigger bar = bigger name; leave room for the notes when there are some
  const max = Math.max(18, Math.min(64, Math.round((h - 26) * (hasNotes ? 0.42 : 0.62))));
  fitText($('#standbyName'), max, 13, 2);
  fitText($('#nowName'), 15, 11, 2);
}
window.fitTopBar = fitTopBar;
try { new ResizeObserver(() => fitTopBar()).observe(document.querySelector('.standby')); } catch (e) {}

// playlists: skip to the next track (crossfading if the cue is set to)
function nextTrack(numOrId) {
  const insts = engine.instances.filter((i) => i.live && i.state !== 'done' && i.cue.playlist && i.next && (i.cue.id === numOrId || String(i.cue.number).toLowerCase() === String(numOrId).toLowerCase()));
  if (!insts.length) { log(`No playlist ${numOrId} running`, 'err'); return; }
  insts.forEach((i) => i.next());
  log(`Next track: ${insts[0].cue.number || ''} ${insts[0].cue.name}`);
}
// what kind of cue is running, and where it's going (audio output or screens)
function activeKind(i) {
  const c = i.cue;
  if (c.type === 'audio') return [c.playlist ? 'PLAYLIST' : 'AUDIO', (c.playlist && i.trackName ? '♪ ' + i.trackName + ' · ' : '') + outputName(c.output || 'main')];
  if (c.type === 'video') {
    const outs = videoOutputs();
    const scr = (Array.isArray(c.screens) && c.screens.length ? c.screens : [1]).map((n) => (outs[n - 1] && outs[n - 1].name) || 'Screen ' + n).join(' + ');
    return [c.playlist ? 'SLIDESHOW' : kindOfFile(c.file) === 'image' ? 'STILL' : 'VIDEO', scr];
  }
  if (c.type === 'group') return ['TIMELINE', ''];
  if (c.type === 'light') return ['LIGHT', ''];
  if (c.type === 'fade') return ['FADE', ''];
  return [TYPE_LABEL[c.type] || c.type.toUpperCase(), ''];
}
function renderActive() {
  const list = engine.instances.filter((i) => i.live && !['osc', 'memo', 'stop'].includes(i.cue.type) && !(i.parent && i.cue.type !== 'audio' && i.cue.type !== 'video'));
  const html = list.map((i) => {
    const pos = i.state === 'prewait' ? i.clock.now() : i.position();
    const dur = i.state === 'prewait' ? i.preWait : i.duration;
    const pct = Number.isFinite(dur) && dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
    const label = (i.parent ? (i.parent.number ? i.parent.number + ' › ' : '› ') : '') + (i.cue.name || '');
    const rem = Number.isFinite(dur) ? '-' + fmt(Math.max(0, dur - pos)) : '';
    const [kind, dest] = activeKind(i);
    const fading = i.state !== 'prewait' && (i.stopping || i.fadingOut || (i.parent && (i.parent.stopping || i.parent.fadingOut)));
    return `<div data-inst="${i.id}" class="act k-${i.kind} ${i.state === 'prewait' ? 'prewait' : ''} ${i.paused ? 'paused' : ''} ${fading ? 'fading' : ''}">
      <div class="an">${esc(i.parent ? i.parent.cue.number : i.cue.number)}</div>
      <div class="aname"><span class="kb kb-${i.cue.type}">${kind}</span>${esc(label)}${i.state === 'prewait' ? ' (pre-wait)' : ''}${dest ? `<span class="adest">→ ${esc(dest)}</span>` : ''}</div>
      <div class="bar"><div style="width:${pct}%"></div></div>
      <div class="at">${fmt(pos)} ${rem}</div>
      <div><button data-stop="${i.id}">Stop</button></div></div>`;
  }).join('');
  const al = $('#activeList');
  if (al._html !== html) { al.innerHTML = html; al._html = html; }

  // RUNNING box: the newest audio/video with a known length
  const main = engine.instances.filter((i) => i.live && i.state === 'running' && (i.kind === 'audio' || i.kind === 'video') && Number.isFinite(i.duration) && !i.cue.loop && !i.cue.playlist).pop();
  if (main) {
    const rem = main.duration - main.position();
    $('#nowName').textContent = (main.parent ? main.parent.label : main.label);
    $('#nowTime').textContent = '-' + fmt(Math.max(0, rem));
    $('#nowTime').classList.toggle('ending', rem < 15);
  } else {
    const any = engine.instances.find((i) => i.live && !i.parent && i.cue.type !== 'osc');
    $('#nowName').textContent = any ? any.label : '–';
    $('#nowTime').textContent = '–:––';
    $('#nowTime').classList.remove('ending');
  }
  // what was fired last, and which lighting look is live
  const lf = state.lastFired, lk = lighting.liveLook;
  const lastTxt = (lf ? `LAST  ${lf.number ? lf.number + ' ' : ''}${lf.name}` : '') ;
  const lightTxt = lk ? `LIGHTS  ${lk.label}` : '';
  const nl = $('#nowLast');
  if (nl) { const t = [lastTxt, lightTxt].filter(Boolean).join('\n'); if (nl.textContent !== t) nl.textContent = t; nl.classList.toggle('panic', !!(lk && lk.panic)); }
  renderPanic();
  fitTopBar();
  $('#btnPause').textContent = engine.paused ? 'Resume all' : 'Pause all';
  $('#clock').textContent = new Date().toTimeString().slice(0, 8);
}
// PANIC feedback: the button counts down and fills while everything fades, with a banner across the top
function renderPanic() {
  const p = engine.panicStatus();
  const btn = $('#btnPanic'), ban = $('#panicBanner');
  const key = p ? (p.hard ? 'hard' : 'fade ' + p.remaining.toFixed(1)) : '';
  if (btn._key === key) return;
  btn._key = key;
  btn.classList.toggle('panicking', !!p && !p.hard);
  btn.classList.toggle('panic-hard', !!p && p.hard);
  btn.style.setProperty('--p', p ? (p.progress * 100).toFixed(1) + '%' : '0%');
  btn.textContent = !p ? 'PANIC' : p.hard ? 'STOPPED' : `FADING ${p.remaining.toFixed(1)}s`;
  if (!p) { ban.classList.add('hidden'); ban.innerHTML = ''; return; }
  ban.classList.remove('hidden');
  ban.className = p.hard ? 'hard' : '';
  ban.innerHTML = p.hard
    ? '<b>PANIC</b> – everything stopped'
    : `<b>PANIC</b> – fading everything out… ${p.remaining.toFixed(1)} s<span class="sp"></span><span class="hint">Press PANIC (Esc) again to stop now</span><div class="pb"><div style="width:${(p.progress * 100).toFixed(1)}%"></div></div>`;
}
setInterval(renderActive, 100);
// macOS Local Network privacy blocking Art-Net/sACN: say so loudly, with a button to the right setting
function dmxPrivacyAlert(ds) {
  if (ds && ds.enabled && !ds.blocked && ds.netBlocked) {
    if (!Alerts.items.has('netpriv')) log(`Lighting: macOS is blocking DMX output (${ds.lastError}) – allow ShowCue under Privacy & Security › Local Network`, 'err');
    Alerts.set('netpriv', 'bad', `<b>LIGHTING BLOCKED BY macOS</b> · ShowCue isn’t allowed on the local network, so no Art-Net/sACN is reaching the rig. Turn ShowCue on in System Settings › Privacy & Security › Local Network (output starts by itself). <button data-netpriv="1">Open Local Network settings</button>`);
  } else if (Alerts.items.has('netpriv')) { Alerts.clear('netpriv'); log('Lighting: DMX output is reaching the network again'); }
}
setInterval(async () => { state.dmx = await window.api.dmxStatus(); dmxPrivacyAlert(state.dmx); renderPills(); }, 2000);
$('#pillDmx').onclick = () => openSettings();
$('#pillUnplayable').onclick = () => MediaCheck.open();
$('#pillCheck').onclick = () => Preshow.open();
// tell the main process whether a show is running (it asks before quitting)
setInterval(() => window.api.setAppState({ mode: state.mode, running: engine.instances.some((i) => i.live && !i.parent && i.cue.type !== 'osc'), showPath: state.showPath }), 1000);
$('#activeList').addEventListener('click', (e) => {
  const id = e.target.dataset.stop;
  if (!id) return;
  const inst = engine.instances.find((i) => i.id === id);
  if (inst) stopCueUser(inst.cue.id, inst.kind === 'audio' || inst.kind === 'video' ? 1 : 0);
});

// ---------------- selection & playhead ----------------
function selected() { return state.selectedId ? findCue(state.selectedId) : null; }
function select(id, opts = {}) {
  const f0 = id && findCue(id);
  if (f0 && f0.owner && f0.owner !== activeList()) { state.playheads[activeList().id] = state.playhead; state.listId = f0.owner.id; state.playhead = Math.min(state.playheads[f0.owner.id] || 0, f0.owner.cues.length); renderListTabs(); }
  state.selectedId = id;
  const f = id && findCue(id);
  if (f && f.parent) state.collapsed.delete(f.parent.id);
  if (f && (opts.movePlayhead ?? standbyFollows())) {
    const top = f.parent ? f.parent : f.cue;
    const idx = state.show.cues.indexOf(top);
    if (idx >= 0) state.playhead = idx;
  }
  renderList(); renderInspector(); prepareAround();
  Timeline.setOwnerFromSelection();
  const tr = document.querySelector(`#cueBody tr[data-id="${id}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
}
// Standby follows selection (the default): clicking a cue makes it the standby cue. Turned off,
// clicking only selects (to look at or edit), and standby moves with GO, [ and ], or Return / "Set as
// standby" on the selected cue – so the operator can look ahead or fix a cue without losing their place.
function standbyFollows() { return state.show.settings.standbyFollowsSelection !== false; }
function setStandbyFollows(on) {
  state.show.settings.standbyFollowsSelection = !!on; markDirty();
  log(on ? 'Standby follows selection: on (clicking a cue makes it standby)' : 'Standby follows selection: off (click to select, Return to make standby)');
  renderListTabs();
  const cb = $('#setStandbyFollow'); if (cb) cb.checked = !!on;
}
// make the selected cue (or the timeline group it is in) the standby cue
function standbyToSelected() {
  const f = selected();
  if (!f || controlBlocked('Standby')) return;
  const top = f.parent ? f.parent : f.cue;
  const idx = state.show.cues.indexOf(top);
  if (idx >= 0) setPlayhead(idx); else log('That cue is inside a timeline – standby can only be on a top-level cue', 'err');
}
function setPlayhead(idx, opts = {}) {
  const cues = state.show.cues;
  const n = cues.length;
  const old = state.playhead, oldSel = state.selectedId;
  state.playhead = Math.max(0, Math.min(n, idx));
  const c = cues[state.playhead];
  // the selection moves with standby, unless standby is set not to follow it
  if (standbyFollows() || !oldSel || !findCue(oldSel)) state.selectedId = c ? c.id : state.selectedId;
  if (!opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'playhead', listId: activeList().id, idx: state.playhead });
  // only touch the rows that changed – GO must stay quick on long lists
  if (!updatePlayheadRows(old, oldSel)) renderList(); else renderStandby();
  if (state.mode === 'edit') { renderInspector(); Timeline.setOwnerFromSelection(); }
  prepareAround();
  renderListTabs();
  const tr = c && document.querySelector(`#cueBody tr[data-id="${c.id}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
}
function updatePlayheadRows(old, oldSel) {
  const body = $('#cueBody');
  if (!body.querySelector('tr[data-id]')) return false;
  const row = (id) => id && body.querySelector(`tr[data-id="${id}"]`);
  const cues = state.show.cues;
  const was = row(cues[old] && cues[old].id), now = row(cues[state.playhead] && cues[state.playhead].id);
  if ((cues[old] && !was) || (cues[state.playhead] && !now)) return false;
  if (was) { was.classList.remove('playhead'); was.firstElementChild.textContent = ''; }
  if (now) { now.classList.add('playhead'); now.firstElementChild.textContent = '▶'; }
  const s1 = row(oldSel), s2 = row(state.selectedId);
  if (s1) s1.classList.remove('selected');
  if (s2) s2.classList.add('selected');
  return true;
}
function prepareAround() {
  const cues = state.show.cues;
  const list = [];
  for (let i = state.playhead; i < Math.min(cues.length, state.playhead + 3); i++) list.push(cues[i]);
  engine.prepare(list);
}
function moveSelection(delta) {
  const rows = visibleRows();
  let i = rows.findIndex((r) => r.cue.id === state.selectedId);
  if (i < 0) i = 0; else i = Math.max(0, Math.min(rows.length - 1, i + delta));
  if (rows[i]) select(rows[i].cue.id);
}

// ---------------- GO ----------------
// While a backup is linked to a running main, it follows the main and ignores its own controls.
function controlBlocked(what) {
  if (window.LinkCtl && LinkCtl.blocksLocal()) { log(`${what} ignored – following the main machine (Take over to control this one)`, 'err'); return true; }
  return false;
}
// Every cue fired or stopped by the operator goes through these, so the backup can mirror it.
function fireCue(cue, opts = {}) {
  const inst = engine.fire(cue, { now: !!opts.now });
  if (inst) state.lastFired = { id: cue.id, number: String(cue.number || ''), name: String(cue.name || ''), at: Date.now() };
  if (inst && !opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'fire', cueId: cue.id, now: !!opts.now });
  return inst;
}
function stopCueUser(cueId, fade, opts = {}) {
  engine.stopCue(cueId, fade);
  if (!opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'stopCue', cueId, fade });
}
function setPausedAll(v, opts = {}) {
  if (!!engine.paused !== !!v) engine.togglePause();
  if (!opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'pause', paused: !!v });
  log(engine.paused ? 'Paused all' : 'Resumed all');
}
function togglePauseAll() { if (!controlBlocked('Pause')) setPausedAll(!engine.paused); }

// ---------------- lighting tracking across skipped cues ----------------
// Light cues track: each one only changes what it sets, so the look on stage is everything played so
// far. If the operator moves standby past cues and presses GO (or jumps back), the stage would be
// missing what the skipped cues set. Before firing, catch the stage up to the tracked state:
// skipping forward replays the light in the skipped cues; jumping back (or the first GO of the
// session part-way down the list) rebuilds from the top of the list. Like a console's "goto".
const TRACK_CATCHUP_FADE = 1; // seconds, for cues whose target isn't a light cue
function lightOf(c, out = []) {
  if (!c || c.disabled) return out;
  if (c.type === 'light' && c.light) out.push(c.light);
  else if (c.type === 'group') {
    const kids = (c.children || []).filter((ch) => !ch.disabled);
    const t = (ch) => (ch.atAudioEnd ? Infinity : Number(ch.preWait) || 0);
    kids.map((ch, i) => ({ ch, i })).sort((a, b) => t(a.ch) - t(b.ch) || a.i - b.i).forEach(({ ch }) => lightOf(ch, out));
  }
  return out;
}
function trackCatchUp(L, idx, target) {
  state.lightNext = state.lightNext || {};
  const exp = state.lightNext[L.id];
  if (exp === idx) return 0;
  const from = exp !== undefined && idx > exp ? exp : 0;
  const lights = [];
  for (let j = from; j < idx; j++) { const c = L.cues[j]; if (c && !c.manualOnly) lightOf(c, lights); }
  if (!lights.length) return 0;
  const tl = target && target.type === 'light' && target.light ? Number(target.light.fade) : NaN;
  const fade = Number.isFinite(tl) ? tl : TRACK_CATCHUP_FADE;
  for (const light of lights) lighting.fireCue(light, { fade });
  log(`Lighting: caught up ${lights.length} light cue${lights.length === 1 ? '' : 's'} ${from === 0 && (exp === undefined || idx < exp) ? 'from the top of the list' : 'that standby skipped'} (tracking)`);
  return lights.length;
}

function go(opts = {}) {
  if (!opts.fromLink && controlBlocked('GO')) return;
  const now = performance.now();
  const guard = (Number(state.show.settings.goGuard) || 0) * 1000;
  if (!opts.noGuard && now - state.lastGo < guard) { log('GO ignored (double-press guard)'); return; }
  state.lastGo = now;
  const L = (opts.listId && listById(opts.listId)) || activeList();
  const isActive = L === activeList();
  const cues = L.cues;
  let i = playheadOf(L);
  while (i < cues.length && (cues[i].disabled || cues[i].manualOnly)) i++;
  if (i >= cues.length) { log(`GO: end of ${state.show.lists.length > 1 ? L.name + ' list' : 'cue list'}`); return; }
  const cue = cues[i];
  try { trackCatchUp(L, i, cue); } catch (e) { log(`Lighting catch-up failed: ${e.message}`, 'err'); }
  try { fireCue(cue); } catch (e) { log(`GO ${cue.number || ''} failed: ${e.message}`, 'err'); }
  if (lighting.prog.size && lightOf(cue).length) log(`GO ${cue.number || ''}: the programmer is holding ${lighting.prog.size} fixture${lighting.prog.size === 1 ? '' : 's'} over the cue`, 'err');
  log(`GO ${cue.number || ''} ${cue.name}${isActive ? '' : ' (' + L.name + ')'}`, 'in');
  // move the playhead past any cues this one will trigger automatically
  let next = i + 1;
  while (next < cues.length && (cues[next - 1].continueMode !== 'none' || cues[next].disabled || cues[next].manualOnly)) next++;
  state.lightNext = state.lightNext || {}; state.lightNext[L.id] = next;
  if (isActive) setPlayhead(next);
  else { state.playheads[L.id] = next; if (window.LinkCtl) LinkCtl.emit({ type: 'playhead', listId: L.id, idx: next }); renderListTabs(); }
  const b = $('#btnGo'); b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 150);
}
function fireByNumber(num, moveAndGo) {
  const t = String(num).trim().toLowerCase();
  const isNum = (c) => String(c.number).trim().toLowerCase() === t;
  // top-level cues: the list on screen first, then the other lists
  for (const L of [activeList(), ...state.show.lists.filter((l) => l !== activeList())]) {
    const idx = L.cues.findIndex(isNum);
    if (idx < 0) continue;
    if (moveAndGo) {
      if (L === activeList()) setPlayhead(idx);
      else state.playheads[L.id] = idx;
      go({ listId: L.id, noGuard: true });
    } else { fireCue(L.cues[idx]); log(`Start ${num}`, 'in'); }
    return true;
  }
  const f = allCues().find(isNum);
  if (f) { fireCue(f); log(`Start ${num}`, 'in'); return true; }
  log(`No cue numbered ${num}`, 'err');
  return false;
}
function panic(opts = {}) {
  if (window.SyncTest && SyncTest.on) SyncTest.stop();
  const fade = Number(state.show.settings.panicFade) || 1.5;
  engine.panic(fade);
  // lighting fades to its defaults with everything else (hazers and other independent fixtures keep going)
  if (state.show.settings.panicLights !== false) {
    const hard = engine.panicInfo && engine.panicInfo.hard;
    lighting.releaseAll(hard ? 0 : fade);
    lighting.liveLook = { label: 'PANIC – lights faded out', at: Date.now(), panic: true };
  }
  if (!opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'panic', fade });
}
function stopAll(opts = {}) {
  if (window.SyncTest && SyncTest.on) SyncTest.stop();
  engine.stopAll(0); log('Stop all', 'err');
  if (!opts.fromLink && window.LinkCtl) LinkCtl.emit({ type: 'stopAll' });
}

$('#btnGo').onclick = () => go();
$('#btnPanic').onclick = () => panic();
$('#btnStop').onclick = () => stopAll();
$('#btnPause').onclick = togglePauseAll;

// ---------------- list interaction ----------------
$('#cueBody').addEventListener('click', (e) => {
  const tw = e.target.dataset && e.target.dataset.twist;
  if (tw) { state.collapsed.has(tw) ? state.collapsed.delete(tw) : state.collapsed.add(tw); renderList(); return; }
  const tr = e.target.closest('tr[data-id]');
  if (tr) select(tr.dataset.id);
});
$('#cueBody').addEventListener('dblclick', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (tr && state.mode === 'show') { const f = findCue(tr.dataset.id); if (f && !f.parent) { setPlayhead(state.show.cues.indexOf(f.cue)); } }
  // edit mode: double-click a light cue to see what's in it
  else if (tr && state.mode === 'edit') { const f = findCue(tr.dataset.id); if (f && f.cue.type === 'light') LightUI.cueInspector(f.cue); }
});

// ---------------- editing ----------------
function insertCue(cue, opts = {}) {
  const sel = selected();
  if (opts.intoGroup) {
    opts.intoGroup.children = opts.intoGroup.children || [];
    opts.intoGroup.children.push(cue);
  } else if (sel) {
    sel.list.splice(sel.index + 1, 0, cue);
  } else state.show.cues.push(cue);
  markDirty();
  select(cue.id);
}
function addCue(type, opts = {}) {
  if (state.mode === 'show') return;
  const sel = selected();
  const extra = {};
  if (type === 'fade' || type === 'stop') {
    const prevAudio = sel && (sel.cue.type === 'audio' || sel.cue.type === 'video' || sel.cue.type === 'group') ? sel.cue : null;
    if (prevAudio && prevAudio.number) { extra.target = prevAudio.number; extra.name = (type === 'fade' ? 'Fade out ' : 'Stop ') + (prevAudio.name || prevAudio.number); }
  }
  if (type === 'osc' && opts.intoGroup) extra.name = 'Lighting cue';
  const cue = makeCue(type, extra);
  if (opts.intoGroup) cue.continueMode = 'none';
  insertCue(cue, opts);
  if ((type === 'audio' || type === 'video') && !opts.noPick) pickFile(cue);
}
document.querySelectorAll('[data-add]').forEach((b) => (b.onclick = () => addCue(b.dataset.add)));

async function pickFile(cue) {
  const files = await window.api.chooseMedia(false);
  if (!files.length) return;
  setCueFile(cue, files[0]);
}
function setCueFile(cue, path) {
  cue.file = path;
  MediaCheck.checkFiles([path], { prompt: true });
  if (!cue.name || ['Audio', 'Video'].includes(cue.name)) cue.name = baseName(path).replace(/\.[^.]+$/, '');
  markDirty(); refreshMedia(); renderList(); renderInspector();
}

function moveCue(delta) {
  const sel = selected();
  if (!sel) return;
  const j = sel.index + delta;
  if (j < 0 || j >= sel.list.length) return;
  sel.list.splice(sel.index, 1);
  sel.list.splice(j, 0, sel.cue);
  markDirty();
  select(sel.cue.id);
}
function deleteCue(opts = {}) {
  const sel = selected();
  if (!sel || state.mode === 'show') return;
  const n = sel.cue.type === 'group' ? ` and the ${(sel.cue.children || []).length} cues inside it` : '';
  if (!opts.noConfirm && !confirm(`Delete cue ${sel.cue.number || ''} “${sel.cue.name}”${n}?`)) return;
  sel.list.splice(sel.index, 1);
  const next = sel.list[Math.min(sel.index, sel.list.length - 1)] || sel.parent;
  markDirty();
  state.playhead = Math.min(state.playhead, state.show.cues.length);
  select(next ? next.id : null);
}
function duplicateCue() {
  const sel = selected();
  if (!sel || state.mode === 'show') return;
  const copy = JSON.parse(JSON.stringify(sel.cue));
  const reid = (c) => { c.id = newId(); (c.children || []).forEach(reid); };
  reid(copy);
  copy.number = '';
  if (copy.link) delete copy.link; // a plain duplicate is its own cue – “Duplicate as linked” keeps the link
  sel.list.splice(sel.index + 1, 0, copy);
  markDirty();
  select(copy.id);
}
$('#btnUp').onclick = () => moveCue(-1);
$('#btnDown').onclick = () => moveCue(1);
$('#btnDel').onclick = deleteCue;
$('#btnDup').onclick = duplicateCue;
$('#btnLib').onclick = () => CueLib.open();
$('#btnRelink').onclick = relinkMedia;
$('#pillMissing').onclick = relinkMedia;

// drag & drop media
const wrap = $('#listWrap');
wrap.addEventListener('dragover', (e) => { if (state.mode === 'show') return; e.preventDefault(); $('#dropHint').classList.remove('hidden'); });
wrap.addEventListener('dragleave', (e) => { if (e.target === wrap || !wrap.contains(e.relatedTarget)) $('#dropHint').classList.add('hidden'); });
wrap.addEventListener('drop', (e) => {
  e.preventDefault(); $('#dropHint').classList.add('hidden');
  if (state.mode === 'show') return;
  const files = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
  const sel = selected();
  const group = sel && sel.cue.type === 'group' ? sel.cue : sel && sel.parent ? sel.parent : null;
  for (const p of files) {
    const k = kindOfFile(p);
    if (!k) continue;
    const cue = makeCue(k === 'audio' ? 'audio' : 'video', { file: p, name: baseName(p).replace(/\.[^.]+$/, '') });
    if (group && e.altKey) { group.children.push(cue); markDirty(); }
    else insertCue(cue);
  }
  markDirty(); refreshMedia(); renderAll();
  MediaCheck.checkFiles(files, { prompt: true });
});

// ---------------- cut / copy / paste cues ----------------
// Cues go on ShowCue's own clipboard (media paths made absolute, so they paste into another show too).
let cueClip = null, lastClipOp = 0;
function copyCue(cut) {
  const sel = selected();
  if (!sel || state.mode === 'show') return false;
  const data = JSON.parse(JSON.stringify(sel.cue));
  walk([data], (c) => { if (c.file) c.file = resolvePath(c.file); });
  cueClip = { cue: data, fromGroup: !!sel.parent, srcId: sel.cue.id, cut: !!cut, entry: CueLib.clipEntry(sel.cue) };
  copyText([data, ...(data.children || [])].map((c) => `${c.number || ''}\t${c.name || ''}`).join('\n'));
  if (cut) { deleteCue({ noConfirm: true }); log(`Cut ${data.number || ''} ${data.name}`); }
  else log(`Copied ${data.number || ''} ${data.name}`);
  return true;
}
function pasteCue(opts = {}) {
  if (!cueClip || state.mode === 'show') return false;
  const copy = JSON.parse(JSON.stringify(cueClip.cue));
  const reid = (c) => { c.id = newId(); (c.children || []).forEach(reid); };
  reid(copy);
  // linked cues: a cut cue keeps its link (it's a move); a copy pastes as its own cue unless “Paste as linked”
  if (opts.linked) {
    let e = cueClip.entry && CueLib.adoptEntry(cueClip.entry);
    if (!e) { const src = cueClip.srcId && findCue(cueClip.srcId); if (src && CueLib.canLink(src.cue, src.cue.id)) e = CueLib.makeLinked(src.cue); }
    if (!e) e = CueLib.makeLinked(copy) && CueLib.entry(copy.link);
    if (e) { copy.link = e.id; CueLib.applyTo(copy, e.cue); walk(copy.children || [], (k) => { delete k.link; }); }
  } else if (copy.link && cueClip.cut && cueClip.entry) CueLib.adoptEntry(cueClip.entry);
  else if (copy.link) delete copy.link;
  if (cueClip.cut) cueClip.cut = false; // only the first paste after a cut is the move
  const nums = new Set(allCues().map((c) => String(c.number || '')).filter(Boolean));
  walk([copy], (c) => { if (c.number && nums.has(String(c.number))) c.number = ''; });
  let sel = selected();
  if (sel && sel.parent && copy.type === 'group') { state.selectedId = sel.parent.id; sel = selected(); } // groups can't go inside groups
  if (sel && sel.parent) { // into a song's group: same time as the cue it's pasted after
    copy.continueMode = 'none';
    if (copy.type !== 'audio' && copy.type !== 'video') copy.preWait = Number(sel.cue.preWait) || 0;
  } else if (cueClip.fromGroup) { copy.preWait = 0; delete copy.atAudioEnd; copy.continueMode = 'none'; }
  insertCue(copy);
  refreshMedia();
  log(`Pasted ${copy.number || ''} ${copy.name}`);
  return true;
}
const editingText = () => { const a = document.activeElement; return !!(a && a.closest && a.closest('input, textarea, select, [contenteditable]')) || !!String(window.getSelection() || '').trim(); };
const cueClipboardActive = () => !modalOpen() && LightUI.tab === 'cues' && state.mode === 'edit' && !editingText();
// Cmd/Ctrl+C, X, V reach us either as the Edit menu's clipboard events or as a key press, never both
function clipOp(kind) {
  const now = performance.now();
  if (now - lastClipOp < 150) return true;
  const ok = kind === 'paste' ? pasteCue() : copyCue(kind === 'cut');
  if (ok) lastClipOp = now;
  return ok;
}
for (const kind of ['copy', 'cut', 'paste']) document.addEventListener(kind, (e) => { if (cueClipboardActive() && clipOp(kind)) e.preventDefault(); });

// ---------------- right-click menus ----------------
const IS_MAC = navigator.platform.startsWith('Mac');
const KEY = (k) => (IS_MAC ? '⌘' + k : 'Ctrl+' + k);
const FINDER = IS_MAC ? 'Show in Finder' : 'Show in Explorer';
const ADD_TYPES = [['audio', 'Audio'], ['video', 'Video / Slide'], ['light', 'Light'], ['osc', 'OSC'], ['group', 'Timeline Group'], ['fade', 'Fade'], ['stop', 'Stop'], ['memo', 'Memo']];
const COLOR_NAMES = ['None', 'Red', 'Orange', 'Green', 'Blue', 'Purple', 'Pink', 'Grey'];
function cueLabel(c) { return `${c.number ? c.number + ' · ' : ''}${c.name || TYPE_LABEL[c.type] || 'Cue'}`; }
function hasWaveform(c) { return c.type === 'audio' || c.type === 'video' || (c.type === 'group' && (c.children || []).some((k) => k.type === 'audio' || k.type === 'video')); }
function showOnTimeline(cue) { Timeline.toggle(true); Timeline.setOwner(cue.id); }

function cueMenu(id) {
  const f = findCue(id);
  if (!f) return null;
  const c = f.cue, top = !f.parent, edit = state.mode === 'edit';
  const media = c.type === 'audio' || c.type === 'video';
  const running = engine.isRunning(c.id);
  const fadeS = Number(state.show.settings.panicFade) || 1.5;
  const topCue = top ? c : f.parent;
  const items = [{ header: (f.parent ? (f.parent.number || f.parent.name) + ' › ' : '') + cueLabel(c) }];
  items.push({ label: 'Fire now', action: () => { if (!controlBlocked('Fire')) { fireCue(c, { now: true }); log(`Fire ${c.number || ''} ${c.name}`, 'in'); } } });
  if (running) items.push({ label: 'Stop', action: () => { if (!controlBlocked('Stop')) stopCueUser(c.id, 0); } }, { label: `Fade out (${fadeS} s)`, action: () => { if (!controlBlocked('Stop')) stopCueUser(c.id, fadeS); } });
  if (running && c.playlist) items.push({ label: 'Next track', action: () => { if (!controlBlocked('Next track')) nextTrack(c.id); } });
  if (top) items.push({ label: 'Set as standby', action: () => { if (!controlBlocked('Standby')) setPlayhead(state.show.cues.indexOf(c)); } });
  items.push('-');
  if (media && edit) items.push({ label: c.file ? 'Replace media file…' : 'Link media file…', action: async () => {
    if (c.playlist) { const d = await window.api.chooseFolder(); if (d) { c.file = d; markDirty(); refreshMedia(); renderAll(); } } else pickFile(c);
  } });
  if (media) items.push({ label: FINDER, disabled: !c.file || state.missing.has(c.id), action: () => window.api.showInFolder(resolvePath(c.file)) });
  if (hasWaveform(topCue)) items.push({ label: 'Show waveform', action: () => showOnTimeline(topCue) });
  if (edit && top && media) items.push({ label: 'Add lighting cues on the timeline…', action: () => { const g = wrapInGroup(c); if (g) showOnTimeline(g); } });
  if (c.type === 'light' && edit) {
    items.push({ label: 'What’s in this cue…', action: () => LightUI.cueInspector(c) });
    items.push({ label: 'Edit in programmer…', action: () => { LightUI.loadCueForEdit(c); LightUI.setTab('programmer'); } });
    if (LightUI.editCue === c) items.push({ label: 'Update from programmer', action: () => LightUI.updateEditCue('merge') });
  }
  if (c.type === 'group') items.push({ label: state.collapsed.has(c.id) ? 'Expand' : 'Collapse', action: () => { state.collapsed.has(c.id) ? state.collapsed.delete(c.id) : state.collapsed.add(c.id); renderList(); } });
  if (edit) {
    items.push('-');
    items.push({ label: 'Insert cue after', submenu: ADD_TYPES.map(([t, l]) => ({ label: l, action: () => { select(c.id, { movePlayhead: false }); addCue(t); } })) });
    if (c.type === 'group') items.push({ label: 'Add cue inside', submenu: ADD_TYPES.filter(([t]) => t !== 'group').map(([t, l]) => ({ label: l, action: () => addCue(t, { intoGroup: c }) })) });
    items.push('-');
    items.push({ label: 'Cut', shortcut: KEY('X'), action: () => copyCue(true) });
    items.push({ label: 'Copy', shortcut: KEY('C'), action: () => copyCue(false) });
    items.push({ label: cueClip ? `Paste “${cueClip.cue.name || 'cue'}” after` : 'Paste', shortcut: KEY('V'), disabled: !cueClip, action: () => pasteCue() });
    items.push({ label: c.link ? 'Duplicate (as its own cue)' : 'Duplicate', shortcut: KEY('D'), action: () => duplicateCue() });
    items.push({ label: 'Paste as linked', disabled: !cueClip, action: () => { select(c.id, { movePlayhead: false }); pasteCue({ linked: true }); } });
  }
  if (top || !f.parent.link) items.push(...CueLib.menuItems(c, c.id));
  if (edit) {
    items.push('-');
    items.push({ label: 'Rename…', action: () => { const n = $('#insName'); if (n) { n.focus(); n.select(); } } });
    items.push({ label: 'Colour', submenu: COLORS.map((col, i) => ({ label: COLOR_NAMES[i] || col, swatch: col, checked: (c.color || '') === col, action: () => { c.color = col; markDirty(); renderList(); renderInspector(); } })) });
    items.push({ label: 'Disabled (skip this cue)', checked: !!c.disabled, action: () => { c.disabled = !c.disabled; markDirty(); renderList(); renderInspector(); } });
    if (top) items.push({ label: 'Button only (GO skips it)', checked: !!c.manualOnly, action: () => { c.manualOnly = !c.manualOnly; markDirty(); renderList(); renderInspector(); } });
    if (top && state.show.lists.length > 1) items.push({ label: 'Move to cue list', submenu: state.show.lists.filter((l) => l !== activeList()).map((L) => ({ label: L.name, action: () => {
      const g = findCue(c.id); if (!g) return;
      g.list.splice(g.index, 1); L.cues.push(c); state.playhead = Math.min(state.playhead, state.show.cues.length);
      markDirty(); log(`Moved ${c.number || c.name} to ${L.name}`); select(c.id);
    } })) });
    items.push('-');
    items.push({ label: c.type === 'group' ? 'Delete group and its cues' : 'Delete', shortcut: KEY(IS_MAC ? '⌫' : 'Delete'), danger: true, action: () => deleteCue() });
  }
  return items;
}
function listAreaMenu() {
  if (state.mode !== 'edit') return [{ label: 'Switch to edit mode', action: () => setMode('edit') }];
  return [
    { label: 'Add cue', submenu: ADD_TYPES.map(([t, l]) => ({ label: l, action: () => { state.selectedId = state.show.cues.length ? state.show.cues[state.show.cues.length - 1].id : null; addCue(t); } })) },
    { label: cueClip ? `Paste “${cueClip.cue.name || 'cue'}”` : 'Paste', shortcut: KEY('V'), disabled: !cueClip, action: () => { state.selectedId = state.show.cues.length ? state.show.cues[state.show.cues.length - 1].id : null; pasteCue(); } },
    { label: 'Paste as linked', disabled: !cueClip, action: () => { state.selectedId = state.show.cues.length ? state.show.cues[state.show.cues.length - 1].id : null; pasteCue({ linked: true }); } },
    { label: 'Cue library…', action: () => CueLib.open() },
    '-',
    { label: 'Find missing media…', action: () => relinkMedia() },
    { label: 'Check & convert media…', action: () => MediaCheck.open() },
    { label: 'New cue list', action: () => addList() }
  ];
}
function listTabMenu(L) {
  const edit = state.mode === 'edit';
  return [
    { header: L.name },
    { label: 'Show this list', disabled: L === activeList(), action: () => switchList(L.id) },
    { label: 'GO this list', disabled: !L.cues[playheadOf(L)], action: () => go({ listId: L.id }) },
    edit && '-',
    edit && { label: 'Rename…', action: () => renameList(L) },
    edit && { label: 'New cue list', action: () => addList() },
    edit && '-',
    edit && { label: 'Delete list', danger: true, disabled: state.show.lists.length < 2, action: () => deleteList(L) }
  ];
}
function activeMenu(instId) {
  const inst = engine.instances.find((i) => i.id === instId);
  if (!inst) return null;
  const fadeS = Number(state.show.settings.panicFade) || 1.5;
  return [
    { header: (inst.parent ? (inst.parent.cue.number || '') + ' › ' : '') + cueLabel(inst.cue) },
    { label: 'Stop', action: () => { if (!controlBlocked('Stop')) stopCueUser(inst.cue.id, 0); } },
    { label: `Fade out (${fadeS} s)`, action: () => { if (!controlBlocked('Stop')) stopCueUser(inst.cue.id, fadeS); } },
    inst.cue.playlist && { label: 'Next track', action: () => { if (!controlBlocked('Next track')) inst.next(); } },
    '-',
    { label: 'Select in cue list', action: () => select(inst.cue.id, { movePlayhead: false }) },
    hasWaveform((inst.parent || inst).cue) && { label: 'Show waveform', action: () => showOnTimeline((inst.parent || inst).cue) }
  ];
}
function logMenu() {
  const sel = String(window.getSelection() || '').trim();
  return [
    sel && { label: 'Copy selection', action: () => copyText(sel) },
    { label: 'Copy whole log', action: () => copyText(logText()) },
    { label: 'Clear log', action: () => { $('#log').innerHTML = ''; clearLogBadge(); } },
    '-',
    { label: 'Show log files', action: () => window.api.showLogFolder() },
    { label: 'Hide log', action: () => Layout.setLogOpen(false) }
  ];
}
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (t.closest('input, textarea, select, [contenteditable]')) return; // the usual Cut / Copy / Paste menu
  if (modalOpen()) { if (!String(window.getSelection() || '').trim()) e.preventDefault(); return; }
  let items = null;
  const row = t.closest('#cueBody tr[data-id]');
  const tab = t.closest('#listTabs .ltab[data-list]');
  const act = t.closest('#activeList .act[data-inst]');
  const bar = t.closest('.splitter');
  if (row) {
    if (state.mode === 'edit') select(row.dataset.id);
    else if (state.selectedId !== row.dataset.id) { const prev = state.selectedId; state.selectedId = row.dataset.id; updatePlayheadRows(state.playhead, prev); }
    items = cueMenu(row.dataset.id);
  } else if (t.closest('#listWrap')) items = listAreaMenu();
  else if (tab) items = listTabMenu(listById(tab.dataset.list));
  else if (act) items = activeMenu(act.dataset.inst);
  else if (t.closest('#logPanel')) items = logMenu();
  else if (t.closest('#active')) items = [{ label: Layout.logOpen ? 'Hide log' : 'Show log', action: () => Layout.setLogOpen(!Layout.logOpen) }];
  else if (bar) items = [{ label: 'Reset this panel size', action: () => Layout.reset(bar.dataset.split) }, { label: 'Reset all panel sizes', action: () => Layout.resetAll() }];
  if (items) { e.preventDefault(); ContextMenu.show(e.clientX, e.clientY, items); return; }
  if (!String(window.getSelection() || '').trim()) e.preventDefault(); // no stray browser menu
});

// ---------------- inspector ----------------
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; }
function field(label, input, help) {
  const f = el(`<div class="field"><label>${esc(label)}</label></div>`);
  f.appendChild(input);
  if (help) f.appendChild(el(`<div class="help">${help}</div>`));
  return f;
}
function bindInput(cue, key, opts = {}) {
  const type = opts.type || 'text';
  let input;
  if (type === 'select') {
    input = document.createElement('select');
    for (const [v, l] of opts.options) { const o = document.createElement('option'); o.value = v; o.textContent = l; input.appendChild(o); }
    input.value = cue[key] ?? '';
  } else if (type === 'textarea') {
    input = document.createElement('textarea'); input.value = cue[key] ?? '';
  } else if (type === 'checkbox') {
    const wrapEl = el(`<div class="check"><input type="checkbox"><label>${esc(opts.label || '')}</label></div>`);
    const cb = wrapEl.querySelector('input'); cb.checked = !!cue[key];
    cb.onchange = () => { cue[key] = cb.checked; markDirty(); renderList(); if (opts.rerender) renderInspector(); if (opts.after) opts.after(); };
    wrapEl.querySelector('label').onclick = () => cb.click();
    return wrapEl;
  } else {
    input = document.createElement('input'); input.type = type === 'number' ? 'number' : 'text';
    if (opts.step) input.step = opts.step;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    input.value = cue[key] ?? '';
  }
  const apply = () => {
    let v = input.value;
    if (type === 'number') v = v === '' ? (opts.allowBlank ? '' : 0) : Number(v);
    cue[key] = v; markDirty(); renderList();
    if (opts.after) opts.after();
  };
  input.addEventListener('input', apply);
  if (opts.rerender) input.addEventListener('change', renderInspector);
  return input;
}

function renderInspectorDurations() {
  const d = $('#insDur');
  const s = selected();
  if (d && s) d.textContent = 'Length: ' + fmt(cueDuration(s.cue), true);
}

function renderInspector() {
  const ins = $('#inspector');
  ins.innerHTML = '';
  const sel = selected();
  if (!sel) { ins.appendChild(el('<div class="help">Select a cue to edit it.</div>')); return; }
  const c = sel.cue;
  const inGroup = !!sel.parent;
  ins.appendChild(el(`<h3><span class="ttype t-${c.type}">${TYPE_LABEL[c.type]}</span>&nbsp; ${inGroup ? 'Cue inside group ' + esc(sel.parent.number || sel.parent.name) : 'Cue'}</h3>`));
  if (c.link) CueLib.banner(ins, c);
  else if (inGroup && sel.parent.link) ins.appendChild(el(`<div class="linkbanner"><b>🔗 Inside linked group ${esc(CueLib.entry(sel.parent.link) ? CueLib.tag(CueLib.entry(sel.parent.link)) : '')}</b><div class="help">Changes here change this cue in every use of the group.</div></div>`));

  const r1 = el('<div class="row2"></div>');
  r1.appendChild(field('Number', bindInput(c, 'number', { placeholder: 'e.g. B06' })));
  if (inGroup && c.type !== 'audio') {
    if (!c.atAudioEnd) { const ti = bindInput(c, 'preWait', { type: 'number', step: '0.1', after: () => Timeline.requestDraw() }); ti.id = 'insTime'; r1.appendChild(field('Time in song (s)', ti)); }
    else r1.appendChild(field('Before song end (s)', bindInput(c, 'endOffset', { type: 'number', step: '0.1' })));
  } else r1.appendChild(field(inGroup ? 'Start at (s)' : 'Pre-wait (s)', bindInput(c, 'preWait', { type: 'number', step: '0.1' })));
  ins.appendChild(r1);
  const nameIn = bindInput(c, 'name'); nameIn.id = 'insName';
  ins.appendChild(field('Name', nameIn));
  if (inGroup && c.type !== 'audio') ins.appendChild(bindInput(c, 'atAudioEnd', { type: 'checkbox', label: 'Fire when the song ends (instead of at a time)', rerender: true }));
  if (inGroup) ins.appendChild(el('<div class="help">Times count from the start of this group’s song, following the audio itself (pause and trims included).</div>'));

  // type specific
  if (c.type === 'audio') inspectAudio(ins, c);
  if (c.type === 'video') inspectVideo(ins, c);
  if (c.type === 'osc') inspectOsc(ins, c);
  if (c.type === 'light') LightUI.inspectLight(ins, c);
  if (c.type === 'group') inspectGroup(ins, c);
  if (c.type === 'fade') inspectFade(ins, c);
  if (c.type === 'stop') inspectStop(ins, c);

  ins.appendChild(el('<h4>Cue</h4>'));
  if (!inGroup) ins.appendChild(bindInput(c, 'manualOnly', { type: 'checkbox', label: `Button only – GO skips this cue. Fire it from Companion with /cue/${c.number || 'NUMBER'}/start, or “Fire this cue now”` }));
  if (!inGroup) ins.appendChild(field('After this cue', bindInput(c, 'continueMode', { type: 'select', options: [['none', 'Wait for GO'], ['auto-continue', 'Auto-continue (start next cue at the same time)'], ['auto-follow', 'Auto-follow (start next cue when this one ends)']] })));
  ins.appendChild(field('Notes (shown in the standby box)', bindInput(c, 'notes', { type: 'textarea', after: () => renderStandby() })));
  const sw = el('<div class="swatches"></div>');
  COLORS.forEach((col) => {
    const s = el(`<div class="swatch ${c.color === col ? 'on' : ''}" style="background:${col || '#2e333d'}" title="${col ? '' : 'none'}"></div>`);
    s.onclick = () => { c.color = col; markDirty(); renderList(); renderInspector(); };
    sw.appendChild(s);
  });
  ins.appendChild(field('Colour', sw));
  ins.appendChild(bindInput(c, 'disabled', { type: 'checkbox', label: 'Disabled (skip this cue)' }));
  if (!inGroup && state.show.lists.length > 1) {
    const mv = el(`<select><option value="">Move to another cue list…</option>${state.show.lists.filter((l) => l !== activeList()).map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select>`);
    mv.onchange = () => { const L = listById(mv.value); if (!L) return; sel.list.splice(sel.index, 1); L.cues.push(c); state.playhead = Math.min(state.playhead, state.show.cues.length); markDirty(); log(`Moved ${c.number || c.name} to ${L.name}`); select(c.id); };
    ins.appendChild(field('Cue list', mv));
  }
  const br = el('<div class="btnrow"></div>');
  const test = el('<button>▶ Fire this cue now</button>'); test.title = 'Starts it straight away, skipping its pre-wait'; test.onclick = () => { fireCue(c, { now: true }); log(`Test fire ${c.number || ''} ${c.name}`, 'in'); };
  const stopB = el('<button>■ Stop it</button>'); stopB.onclick = () => stopCueUser(c.id, 0.5);
  br.append(test, stopB);
  ins.appendChild(br);
}

function fileBlock(ins, c, label, isFolder) {
  const missing = state.missing.has(c.id);
  ins.appendChild(el(`<h4>${label}</h4>`));
  ins.appendChild(el(`<div class="filepath ${missing ? 'missing' : ''}">${c.file ? esc(resolvePath(c.file)) : '(none chosen)'}${missing ? '<br>⚠ not found on this computer' : ''}</div>`));
  const br = el('<div class="btnrow"></div>');
  const choose = el(`<button>${isFolder ? 'Choose folder…' : 'Choose file…'}</button>`);
  choose.onclick = async () => {
    if (isFolder) { const f = await window.api.chooseFolder(); if (f) { c.file = f; if (!c.name || c.name === 'Audio') c.name = baseName(f); markDirty(); refreshMedia(); renderInspector(); renderList(); } }
    else pickFile(c);
  };
  const show = el('<button>Show in folder</button>'); show.onclick = () => window.api.showInFolder(resolvePath(c.file));
  br.append(choose, show);
  ins.appendChild(br);
  ins.appendChild(el(`<div id="insDur" class="help">Length: ${fmt(cueDuration(c), true)}</div>`));
}

function outputPicker(c, label) {
  return field(label, bindInput(c, 'output', { type: 'select', options: showAudioOutputs().map((o) => [o.id, o.name]) }));
}
function inspectAudio(ins, c) {
  const selF = findCue(c.id);
  if (selF && !selF.parent && !c.playlist) {
    const wb = el('<button>Add lighting cues to this song (make a timeline group)</button>');
    wb.onclick = () => { const g = wrapInGroup(c); if (g) select(g.id); };
    ins.appendChild(el('<div class="btnrow"></div>')).appendChild(wb);
  }
  ins.appendChild(bindInput(c, 'playlist', { type: 'checkbox', label: 'Playlist – play every audio file in a folder, in name order', rerender: true, after: refreshMedia }));
  fileBlock(ins, c, c.playlist ? 'Playlist folder' : 'Audio file', c.playlist);
  ins.appendChild(el('<h4>Level & fades</h4>'));
  if (!c.output) c.output = 'main';
  ins.appendChild(outputPicker(c, 'Audio output'));
  const lv = el('<div class="inline"></div>');
  const range = el(`<input type="range" min="-60" max="12" step="0.5">`); range.value = c.level;
  const num = bindInput(c, 'level', { type: 'number', step: '0.5', after: () => { range.value = c.level; } });
  num.classList.add('fixed'); num.style.width = '80px';
  range.oninput = () => { c.level = Number(range.value); num.value = c.level; markDirty(); };
  lv.append(range, num);
  ins.appendChild(field('Level (dB, 0 = file level)', lv));
  const r = el('<div class="row2"></div>');
  r.appendChild(field('Fade in (s)', bindInput(c, 'fadeIn', { type: 'number', step: '0.1' })));
  r.appendChild(field('Fade out at end (s)', bindInput(c, 'fadeOut', { type: 'number', step: '0.1' })));
  ins.appendChild(r);
  // crossfading from the last track: this one fades in while the others fade out
  ins.appendChild(field('When this starts', bindInput(c, 'fadeOthers', { type: 'select', rerender: true, options: [['none', 'Leave other audio playing'], ['output', 'Fade out other audio on this output'], ['all', 'Fade out all other audio']] })));
  if (c.fadeOthers && c.fadeOthers !== 'none') {
    if (c.fadeOthersTime === undefined) c.fadeOthersTime = 2;
    const fo = el('<div class="row2"></div>');
    fo.appendChild(field('Fade the others over (s)', bindInput(c, 'fadeOthersTime', { type: 'number', step: '0.1' })));
    ins.appendChild(fo);
  }
  if (c.fadeOthers && c.fadeOthers !== 'none') ins.appendChild(el(`<div class="help">For a crossfade, give this cue a fade-in too (e.g. both 3 s). Cues in the same timeline group aren’t faded.</div>`));
  if (!c.playlist) {
    ins.appendChild(el('<h4>Trim</h4>'));
    const t = el('<div class="row2"></div>');
    t.appendChild(field('Start at (s)', bindInput(c, 'start', { type: 'number', step: '0.1', after: renderInspectorDurations })));
    t.appendChild(field('End at (s, 0 = end of file)', bindInput(c, 'end', { type: 'number', step: '0.1', after: renderInspectorDurations })));
    ins.appendChild(t);
  }
  ins.appendChild(bindInput(c, 'loop', { type: 'checkbox', label: c.playlist ? 'Loop the playlist' : 'Loop' }));
  if (c.playlist) {
    ins.appendChild(bindInput(c, 'shuffle', { type: 'checkbox', label: 'Shuffle – a new order every time it plays (and each time it loops)' }));
    ins.appendChild(field('Crossfade between tracks (s, 0 = none)', bindInput(c, 'trackXfade', { type: 'number', step: '0.5' }), 'Each track fades into the next over this time. Right-click it in Active cues (or OSC /cue/<n>/next) to skip to the next track.'));
  }
}

function inspectVideo(ins, c) {
  fileBlock(ins, c, 'Video or image file');
  const isImg = kindOfFile(c.file) === 'image';
  ins.appendChild(el('<h4>Output</h4>'));
  const outs = videoOutputs();
  c.screens = Array.isArray(c.screens) && c.screens.length ? c.screens : [1];
  const scr = el('<div class="screens-pick"></div>');
  outs.forEach((o, i) => {
    const n = i + 1;
    const lab = el(`<label class="${o.enabled === false ? 'off' : ''}"><input type="checkbox"> ${n}: ${esc(o.name || 'Screen ' + n)}</label>`);
    const cb = lab.querySelector('input'); cb.checked = c.screens.includes(n);
    cb.onchange = () => { c.screens = outs.map((_, k) => k + 1).filter((k) => (k === n ? cb.checked : c.screens.includes(k))); if (!c.screens.length) { c.screens = [n]; cb.checked = true; } markDirty(); renderList(); };
    scr.appendChild(lab);
  });
  ins.appendChild(field('Screens', scr, 'Name and assign the screens in Settings.'));
  if (!c.output) c.output = 'main';
  if (!isImg) ins.appendChild(outputPicker(c, 'Sound to (audio output)'));
  if (!['none', 'dissolve', 'black', 'cut'].includes(c.transition)) c.transition = ShowEngine.videoTransition(c);
  ins.appendChild(field('Transition from what’s on these screens', bindInput(c, 'transition', { type: 'select', rerender: true, after: () => { c.replace = c.transition !== 'none'; }, options: [['dissolve', 'Crossfade'], ['black', 'Fade through black'], ['cut', 'Cut'], ['none', 'None – layer on top']] }),
    { dissolve: 'The old picture and its sound fade out while this fades in, over the fade-in time.', black: 'The old picture and its sound fade to black over the fade-in time, then this fades in over the same time.', cut: 'Instant: the old one goes and this appears (no fade-in).', none: 'Plays on top of what’s there; the old one keeps going underneath.' }[c.transition]));
  ins.appendChild(field('Fit', bindInput(c, 'fit', { type: 'select', options: [['contain', 'Fit (letterbox)'], ['cover', 'Fill (crop)'], ['stretch', 'Stretch']] })));
  const r = el('<div class="row2"></div>');
  r.appendChild(field('Fade in (s)', bindInput(c, 'fadeIn', { type: 'number', step: '0.1' })));
  r.appendChild(field(isImg ? 'Fade out when timed out (s)' : 'Fade out at end (s)', bindInput(c, 'fadeOut', { type: 'number', step: '0.1' })));
  ins.appendChild(r);
  if (!isImg) ins.appendChild(field('Level (dB, max 0)', bindInput(c, 'level', { type: 'number', step: '0.5' })));
  if (isImg) ins.appendChild(field('Show for (s, 0 = until stopped)', bindInput(c, 'imageDuration', { type: 'number', step: '1' })));
  else {
    const t = el('<div class="row2"></div>');
    t.appendChild(field('Start at (s)', bindInput(c, 'start', { type: 'number', step: '0.1' })));
    t.appendChild(field('End at (s, 0 = end)', bindInput(c, 'end', { type: 'number', step: '0.1' })));
    ins.appendChild(t);
    ins.appendChild(bindInput(c, 'loop', { type: 'checkbox', label: 'Loop' }));
    ins.appendChild(bindInput(c, 'holdLastFrame', { type: 'checkbox', label: 'Hold last frame when it ends' }));
  }
  ins.appendChild(el(`<div class="help">${isImg ? 'Stills stay up until they’re replaced, stopped or timed out.' : 'Videos clear when they finish unless Loop or Hold last frame is on.'} To clear the screens, use a Stop cue set to “All video & slides”.</div>`));
}

function inspectOsc(ins, c) {
  ins.appendChild(el('<h4>OSC message</h4>'));
  const dests = state.show.settings.oscDestinations || [];
  ins.appendChild(field('Send to', bindInput(c, 'destination', { type: 'select', options: dests.map((d) => [d.id, `${d.name} (${d.host}:${d.port})`]) }), 'Edit destinations in Settings.'));
  ins.appendChild(field('Address', bindInput(c, 'address', { placeholder: '/hog/playback/go/0' })));
  ins.appendChild(field('Arguments', bindInput(c, 'args', { placeholder: '"501.1503"' }), 'Put text in quotes, e.g. <code>"501.1503"</code> for Hog list 501 cue 1503. Bare numbers are sent as int (1) or float (0.5).'));
  const quick = el('<div class="btnrow"></div>');
  const hog = el('<button>Hog: GO list.cue</button>'); hog.onclick = () => { c.address = '/hog/playback/go/0'; if (!c.args) c.args = '"501.1"'; markDirty(); renderInspector(); renderList(); };
  const send = el('<button>Send now</button>'); send.onclick = () => engine.fire({ ...c, preWait: 0, continueMode: 'none' });
  quick.append(hog, send);
  ins.appendChild(quick);
}

function inspectGroup(ins, c) {
  ins.appendChild(el('<h4>Timeline group</h4>'));
  ins.appendChild(el('<div class="help">Everything inside starts together when the group fires. Each cue inside fires at its own time from the start of the song (the first audio or video cue). Lighting follows the media clock, so it stays in sync. Use the timeline below to see the waveform and drag cues into place.</div>'));
  const br = el('<div class="btnrow"></div>');
  for (const t of ['light', 'audio', 'video', 'osc', 'fade', 'stop']) {
    const b = el(`<button>+ ${TYPE_LABEL[t].toLowerCase()} inside</button>`);
    b.onclick = () => addCue(t, { intoGroup: c });
    br.appendChild(b);
  }
  ins.appendChild(br);
  const sort = el('<button>Sort cues inside by time</button>');
  sort.onclick = () => {
    c.children.sort((a, b) => (a.type === 'audio' ? -1 : b.type === 'audio' ? 1 : 0) || ((a.atAudioEnd ? 1e9 : Number(a.preWait) || 0) - (b.atAudioEnd ? 1e9 : Number(b.preWait) || 0)));
    markDirty(); renderList();
  };
  ins.appendChild(el('<div class="btnrow"></div>')).appendChild(sort);
}

function inspectFade(ins, c) {
  ins.appendChild(el('<h4>Fade</h4>'));
  ins.appendChild(field('Target cue number', bindInput(c, 'target', { placeholder: 'e.g. B00' }), 'Fades every running copy of that cue (a group fades everything inside it).'));
  const r = el('<div class="row2"></div>');
  r.appendChild(field('To level (dB, -60 = silent)', bindInput(c, 'level', { type: 'number', step: '0.5' })));
  r.appendChild(field('Duration (s)', bindInput(c, 'duration', { type: 'number', step: '0.1' })));
  ins.appendChild(r);
  ins.appendChild(field('Video/slide opacity (0–1, blank = leave)', bindInput(c, 'opacity', { type: 'number', step: '0.1', allowBlank: true })));
  ins.appendChild(bindInput(c, 'stopWhenDone', { type: 'checkbox', label: 'Stop the target when the fade finishes' }));
}
function inspectStop(ins, c) {
  ins.appendChild(el('<h4>Stop</h4>'));
  ins.appendChild(field('Stop what', bindInput(c, 'scope', { type: 'select', options: [['', 'Everything (or one cue below)'], ['video', 'All video & slides (clear the screens)'], ['audio', 'All audio']], rerender: true })));
  if (!c.scope) ins.appendChild(field('Target cue number (blank = stop everything)', bindInput(c, 'target', { placeholder: 'blank = all' })));
  ins.appendChild(field('Fade out (s)', bindInput(c, 'fade', { type: 'number', step: '0.1' })));
}

// Put a top-level song or video into a timeline group so lighting cues can be added to it.
function wrapInGroup(cue) {
  const f = findCue(cue.id);
  if (!f || f.parent) return null;
  const g = makeCue('group', { number: cue.number, name: cue.name, notes: cue.notes, color: cue.color || '#22c55e', continueMode: cue.continueMode, preWait: cue.preWait, children: [] });
  cue.number = ''; cue.notes = ''; cue.continueMode = 'none'; cue.preWait = 0;
  g.children.push(cue);
  f.list.splice(f.index, 1, g);
  state.collapsed.delete(g.id);
  markDirty();
  select(g.id);
  log(`${g.number || g.name} is now a timeline group – add lighting cues on the timeline`);
  return g;
}
$('#btnUndo').onclick = undo;
$('#btnRedo').onclick = redo;

// ---------------- actions & button panel ----------------
const ACTIONS = [
  ['cue-start', 'Fire a cue'], ['cue-toggle', 'Fire / stop a cue (toggle)'], ['cue-stop', 'Stop a cue'],
  ['go', 'GO'], ['playhead-next', 'Standby next'], ['playhead-prev', 'Standby previous'],
  ['clear-audio', 'Clear all audio'], ['clear-video', 'Clear all video & slides'], ['clear-all', 'Clear audio + video'],
  ['pause', 'Pause / resume all'], ['panic', 'Panic (fade everything)'],
  ['blackout', 'Lights: blackout on/off'], ['release-lights', 'Lights: release to defaults'], ['park-release', 'Lights: release parked fixtures'], ['dmx-toggle', 'Lights: DMX output on/off']
];
const ACTION_NEEDS_CUE = new Set(['cue-start', 'cue-toggle', 'cue-stop']);
function liveByNumber(num) {
  const t = String(num || '').trim().toLowerCase();
  return engine.instances.filter((i) => i.live && String(i.cue.number || '').trim().toLowerCase() === t);
}
function runAction(a, opts = {}) {
  const fade = Number(a.fade) || 0;
  const mirror = (ev) => { if (!opts.fromLink && window.LinkCtl) LinkCtl.emit(ev); };
  const stopKind = (T) => engine.instances.filter((i) => i.live && i instanceof T).forEach((i) => { i.cancelled = true; i.stop(fade); });
  const stopNum = () => [...new Set(liveByNumber(a.cue).map((i) => i.cue.id))].forEach((id) => stopCueUser(id, fade, opts));
  switch (a.action) {
    case 'go': go(opts); break;
    case 'cue-start': fireByNumber(a.cue, false); break;
    case 'cue-stop': stopNum(); break;
    case 'cue-toggle': if (liveByNumber(a.cue).length) stopNum(); else fireByNumber(a.cue, false); break;
    case 'playhead-next': setPlayhead(state.playhead + 1, opts); break;
    case 'playhead-prev': setPlayhead(state.playhead - 1, opts); break;
    case 'clear-audio': stopKind(AudioInstance); log('Cleared audio'); mirror({ type: 'action', action: 'clear-audio', fade }); break;
    case 'clear-video': stopKind(VideoInstance); window.api.outputCmd({ op: 'stopAll', fade }); log('Cleared video & slides'); mirror({ type: 'action', action: 'clear-video', fade }); break;
    case 'clear-all': stopKind(AudioInstance); stopKind(VideoInstance); window.api.outputCmd({ op: 'stopAll', fade }); log('Cleared audio and video'); mirror({ type: 'action', action: 'clear-all', fade }); break;
    case 'pause': setPausedAll(!engine.paused, opts); break;
    case 'panic': panic(opts); break;
    case 'blackout': lighting.blackout = a.value !== undefined ? !!a.value : !lighting.blackout; log(lighting.blackout ? 'Lights: BLACKOUT' : 'Lights: blackout off', 'err'); mirror({ type: 'action', action: 'blackout', value: lighting.blackout }); break;
    case 'park-release': if (lighting.park.size) { lighting.parkRelease(); log('Released all parked fixtures'); } break;
    case 'release-lights': lighting.releaseAll(fade); lighting.liveLook = { label: 'Released to defaults', at: Date.now() }; log('Lights released'); mirror({ type: 'action', action: 'release-lights', fade }); break;
    case 'dmx-toggle': applySettings({ dmxEnabled: !state.settings.dmxEnabled }); break;
  }
}
function showButtons() { const b = state.show.buttons = state.show.buttons || { cols: 4, items: [] }; b.items = b.items || []; return b; }
function buttonActive(b) {
  if (ACTION_NEEDS_CUE.has(b.action)) return liveByNumber(b.cue).length > 0;
  if (b.action === 'blackout') return lighting.blackout;
  if (b.action === 'dmx-toggle') return !!state.settings.dmxEnabled;
  if (b.action === 'pause') return engine.paused;
  return false;
}
function buttonSub(b) {
  if (ACTION_NEEDS_CUE.has(b.action)) { const c = allCues().find((x) => String(x.number) === String(b.cue)); return c ? `${b.cue} · ${c.name}` : `${b.cue || '?'} (missing)`; }
  return '';
}
let lastButtonsJson = '';
function pushButtons(force) {
  if (!state.show) return;
  const B = showButtons();
  const data = { title: state.show.title, cols: B.cols, onTop: state.settings.buttonsOnTop !== false,
    items: B.items.map((b) => ({ label: b.label, color: b.color, sub: buttonSub(b) })),
    active: B.items.map((b, i) => (buttonActive(b) ? i : -1)).filter((i) => i >= 0) };
  const j = JSON.stringify(data);
  if (force || j !== lastButtonsJson) { lastButtonsJson = j; window.api.buttonsPush(data); }
}
setInterval(() => pushButtons(false), 300);
window.api.onButtonsHello(() => pushButtons(true));
window.api.onButtonsPress((i) => {
  const b = showButtons().items[i];
  if (!b) return;
  if (!['panic'].includes(b.action) && controlBlocked(`Button ${b.label}`)) return;
  log(`Button: ${b.label}`, 'in'); runAction(b); setTimeout(() => pushButtons(true), 50);
});
const STARTER_BUTTONS = [
  { label: 'GO', color: '#15803d', action: 'go' },
  { label: 'Clear audio', color: '#1e3a8a', action: 'clear-audio', fade: 2 },
  { label: 'Clear video', color: '#581c87', action: 'clear-video', fade: 1 },
  { label: 'PANIC', color: '#7f1d1d', action: 'panic' },
  { label: 'Blackout', color: '#262626', action: 'blackout' },
  { label: 'Release lights', color: '#3f3f46', action: 'release-lights', fade: 2 },
  { label: 'DMX on/off', color: '#3f3f46', action: 'dmx-toggle' },
  { label: 'Pause', color: '#3f3f46', action: 'pause' }
];
function editButtons() {
  const B = showButtons();
  const nums = [...new Set(allCues().map((c) => c.number).filter(Boolean))];
  openModal(`<h2>Button panel</h2>
    <div class="help">Buttons for the separate button window (Show › Button Panel, Cmd/Ctrl+B) – keep it on top, on a touch screen or beside the cue list. Number keys 1–9 press the first nine. Each button also works from Companion: <code>/button/1</code>, <code>/button/2</code>…</div>
    <div class="row2"><div class="field"><label>Columns</label><input id="bCols" type="number" min="1" max="8" value="${B.cols || 4}"></div><div></div></div>
    <datalist id="bCues">${nums.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <div id="bRows"></div>
    <div class="btnrow wrap"><button id="bAdd">+ Button</button><button id="bStarter">Add starter set (GO, clear audio/video, panic, blackout…)</button><button id="bOpen">Open button window</button></div>
    <div class="modal-actions"><button class="primary" id="bDone">Done</button></div>`, (root) => {
    const rows = $('#bRows', root);
    const render = () => {
      rows.innerHTML = '<div class="btn-row btn-head"><span>Label</span><span>Colour</span><span>Action</span><span>Cue</span><span>Fade (s)</span><span></span></div>';
      B.items.forEach((b, i) => {
        const r = el(`<div class="btn-row"><input class="bl"><input class="bc" type="color"><select class="ba">${ACTIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select><input class="bq" list="bCues" placeholder="cue #"><input class="bf" type="number" step="0.5" min="0"><span class="bctl"></span></div>`);
        const [lab, col, act, cue, fd, ctl] = r.children;
        lab.value = b.label || ''; col.value = b.color || '#23272f'; act.value = b.action || 'cue-start'; cue.value = b.cue || ''; fd.value = b.fade ?? '';
        cue.disabled = !ACTION_NEEDS_CUE.has(act.value);
        const ch = () => { b.label = lab.value; b.color = col.value; b.action = act.value; b.cue = cue.value; b.fade = fd.value === '' ? undefined : Number(fd.value); cue.disabled = !ACTION_NEEDS_CUE.has(b.action); markDirty(); pushButtons(true); };
        [lab, col, cue, fd].forEach((x) => (x.oninput = ch)); act.onchange = ch;
        const up = el('<button>↑</button>'); up.onclick = () => { if (i) { B.items.splice(i, 1); B.items.splice(i - 1, 0, b); markDirty(); render(); pushButtons(true); } };
        const test = el('<button>▶</button>'); test.title = 'Try it'; test.onclick = () => runAction(b);
        const del = el('<button class="danger-text">✕</button>'); del.onclick = () => { B.items.splice(i, 1); markDirty(); render(); pushButtons(true); };
        ctl.append(up, test, del);
        rows.appendChild(r);
      });
    };
    render();
    $('#bCols', root).oninput = (e) => { B.cols = Math.max(1, Math.min(8, Number(e.target.value) || 4)); markDirty(); pushButtons(true); };
    $('#bAdd', root).onclick = () => { B.items.push({ label: 'Button ' + (B.items.length + 1), color: '#1f2937', action: 'cue-start', cue: '' }); markDirty(); render(); pushButtons(true); };
    $('#bStarter', root).onclick = () => { B.items.push(...STARTER_BUTTONS.map((x) => ({ ...x }))); markDirty(); render(); pushButtons(true); };
    $('#bOpen', root).onclick = () => window.api.buttonsOpen();
    $('#bDone', root).onclick = closeModal;
  });
}

// ---------------- modals ----------------
function openModal(html, onMount) {
  $('#modalBody').innerHTML = html;
  $('#modal').classList.remove('hidden');
  if (onMount) onMount($('#modalBody'));
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
const modalOpen = () => !$('#modal').classList.contains('hidden');

async function openSettings() {
  const info = await window.api.appInfo();
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch (e) {}
  const displays = await window.api.listDisplays();
  const dli = await window.api.decklinkInfo();
  if (dli.available) remapDecklinkIds(dli.devices);
  const s = state.settings;
  const sh = state.show.settings;
  const ips = info.ips.map((i) => `<code>${esc(i.address)}</code> (${esc(i.name)})`).join(', ') || 'no network';
  const tab0 = openSettings.lastTab || 'general';
  openModal(`
    <h2>Settings</h2>
    <nav class="set-tabs">${[['general', 'General'], ['audio', 'Audio'], ['video', 'Video'], ['lighting', 'Lighting'], ['control', 'Control & OSC'], ['link', 'Main & backup']].map(([k, l]) => `<button data-set="${k}" class="${k === tab0 ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <div class="set-pane" data-pane="general">
    <h4>This show</h4>
    <div class="field"><label>Show title</label><input id="setTitle" value="${esc(state.show.title)}"></div>
    <div class="row2">
      <div class="field"><label>GO double-press guard (s)</label><input id="setGuard" type="number" step="0.1" value="${sh.goGuard}"></div>
      <div class="field"><label>Panic fade (s)</label><input id="setPanic" type="number" step="0.1" value="${sh.panicFade}"></div>
    </div>
    <div class="check"><input type="checkbox" id="setPanicLights" ${sh.panicLights !== false ? 'checked' : ''}><label for="setPanicLights">PANIC fades the lighting out too (to defaults; independent fixtures such as hazers keep going)</label></div>
    <div class="check"><input type="checkbox" id="setStandbyFollow" ${sh.standbyFollowsSelection !== false ? 'checked' : ''}><label for="setStandbyFollow">Standby follows selection</label></div>
    <div class="help">On: clicking a cue makes it the standby cue. Off: clicking only selects a cue, so you can look ahead or edit without losing your place; press Return (or right-click › Set as standby) to make the selected cue standby, and [ / ] to move standby.</div>
    <h4>Show files</h4>
    <div class="row2">
      <div class="field"><label>Autosave the show file every (minutes, 0 = off)</label><input id="setAutosave" type="number" min="0" step="1" value="${Number(s.autosaveMinutes ?? 1)}"></div>
      <div class="help" style="align-self:end">Unsaved changes are also kept every 15 s for crash recovery, and every save keeps the previous version in a <i>ShowCue Backups</i> folder next to the show (File › Restore from Backup…). Autosave waits while cues are running or in Show mode.</div>
    </div>
    </div>
    <div class="set-pane" data-pane="audio">
    <h4>Audio outputs (this computer)</h4>
    <div class="field"><label>Audio outputs (names belong to the show; the device and channels are set on each computer)</label><div id="setAudioOuts"></div><button id="setAudioAdd">+ Add output</button>
    <div class="row2" style="margin-top:6px"><div class="field"><label>If an audio interface is unplugged during the show</label><select id="setAudFb"><option value="silent">Keep its cues running silently; sound returns when it’s plugged back in</option><option value="default">Play through this computer’s own output until it’s back</option></select></div><div></div></div>
    <div class="help">Each audio or video cue picks one of these. E.g. <i>Main</i> → TF USB 1–2, <i>Video sound</i> → 3–4, <i>MC sting</i> → 5 (mono). Channel pairs beyond 1–2 need a multichannel interface.</div></div>
    </div>
    <div class="set-pane" data-pane="video">
    <h4>Screens (this computer)</h4>
    <div class="field"><label>Video / slide screens (video cues choose which of these they go to)</label><div id="setScreens"></div>
      <div class="help">A screen can be a display (HDMI, DisplayPort, USB-C) or a Blackmagic DeckLink / UltraStudio output (SDI/HDMI) – choose the video format the projector or switcher expects. ${dli.available ? `Desktop Video ${esc(dli.version || '')} · ${dli.devices.length} DeckLink output${dli.devices.length === 1 ? '' : 's'} found.${dli.warning ? ' ' + esc(dli.warning) : ''}` : `DeckLink: ${esc(dli.reason)}`}</div></div>
    <div id="setSync" class="setsync"></div>
    </div>
    <div class="set-pane" data-pane="lighting"><div id="setLighting"></div></div>
    <div class="set-pane" data-pane="control">
    <h4>Incoming control (this computer)</h4>
    <div class="row2">
      <div class="field"><label>OSC in port (Companion → ShowCue)</label><input id="setOscPort" type="number" value="${s.oscInPort}"></div>
      <div class="field"><label>&nbsp;</label><div class="check"><input type="checkbox" id="setOscOn" ${s.oscInEnabled ? 'checked' : ''}><label for="setOscOn">Listen for OSC commands</label></div></div>
    </div>
    <div class="row2">
      <div class="field"><label>Companion module port (ShowCue module → ShowCue)</label><input id="setCtlPort" type="number" value="${Number(s.controlPort) || 53001}"></div>
      <div class="field"><label>&nbsp;</label><div class="check"><input type="checkbox" id="setCtlOn" ${s.controlEnabled !== false ? 'checked' : ''}><label for="setCtlOn">Allow the ShowCue Companion module to connect</label></div></div>
    </div>
    <div class="help">This computer’s address: ${ips}. In Companion, add the <b>ShowCue</b> connection and enter that address – it finds your cue lists, cues and buttons and offers ready-made buttons. (Or use a <b>Generic OSC</b> connection to the OSC port. <span class="link" id="setOscHelp">List of commands</span>)</div>
    <h4>Sending OSC (this show)</h4>
    <div class="field"><label>OSC destinations (name · IP address · port)</label><div id="destList"></div><button id="destAdd">+ Add destination</button>
      <div class="help">Hog 4 PC: turn on OSC input in Setup › Network (or Control Panel › Network), set the port (7001 here), and put the Hog PC’s IP address above.</div></div>
    <div id="setFeedback"></div>
    <div id="setStage" class="setsync"></div>
    <div id="setClaude" class="setsync"></div>
    </div>
    <div class="set-pane" data-pane="link"><div id="setLink"></div><div id="setEdit" class="setsync"></div></div>
    <div class="modal-actions"><button class="primary" id="setDone">Done</button></div>`, (root) => {
    const showPane = (k) => { openSettings.lastTab = k; root.querySelectorAll('.set-tabs [data-set]').forEach((b) => b.classList.toggle('on', b.dataset.set === k)); root.querySelectorAll('.set-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== k)); };
    root.querySelectorAll('.set-tabs [data-set]').forEach((b) => (b.onclick = () => showPane(b.dataset.set)));
    showPane(tab0);
    LightUI.settingsSection($('#setLighting', root));
    SyncTest.settingsSection($('#setSync', root));
    StageFeed.settingsSection($('#setStage', root));
    LinkCtl.settingsSection($('#setLink', root));
    if (window.EditStation) EditStation.settingsSection($('#setEdit', root));
    Feedback.settingsSection($('#setFeedback', root));
    $('#setAutosave', root).onchange = (e) => applySettings({ autosaveMinutes: Math.max(0, Number(e.target.value) || 0) });
    const renderDests = () => {
      const dl = $('#destList', root);
      dl.innerHTML = '';
      sh.oscDestinations.forEach((d, i) => {
        const row = el(`<div class="dest-row"><input value="${esc(d.name)}" placeholder="Name"><input value="${esc(d.host)}" placeholder="IP address"><input type="number" value="${d.port}"><button title="Remove">✕</button></div>`);
        const [n, h, p, x] = row.children;
        n.oninput = () => { d.name = n.value; markDirty(); renderList(); };
        h.oninput = () => { d.host = h.value.trim(); markDirty(); renderList(); };
        p.oninput = () => { d.port = Number(p.value); markDirty(); renderList(); };
        x.onclick = () => { if (sh.oscDestinations.length > 1 && confirm(`Remove ${d.name}?`)) { sh.oscDestinations.splice(i, 1); markDirty(); renderDests(); } };
        dl.appendChild(row);
      });
    };
    renderDests();
    $('#destAdd', root).onclick = () => { sh.oscDestinations.push({ id: newId(), name: 'New destination', host: '127.0.0.1', port: 8000 }); markDirty(); renderDests(); };
    const devLabel = (d, i) => d.label || (d.deviceId === 'default' ? 'System default' : 'Output ' + (i + 1));
    const renderAudioOuts = async () => {
      const box = $('#setAudioOuts', root); box.innerHTML = '';
      const map = audioMap();
      for (const o of showAudioOutputs()) {
        const cfg = map[o.id] || { ...map.main };
        const row = el(`<div class="aout-row"><input class="an" ${o.id === 'main' ? '' : ''}><select class="ad">${devices.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(devLabel(d, i))}</option>`).join('') || '<option value="default">System default</option>'}</select><select class="ac"></select><button class="at">Test</button><button class="ax">✕</button></div>`);
        const [nm, dev, ch, test, del] = row.children;
        nm.value = o.name; dev.value = cfg.deviceId || 'default';
        if (cfg.deviceId && dev.value !== cfg.deviceId) { // saved device isn't connected: say so, don't pretend it's the first one
          const opt = document.createElement('option'); opt.value = cfg.deviceId; opt.textContent = `⚠ ${cfg.label || 'Audio interface'} (not connected)`;
          dev.prepend(opt); dev.value = cfg.deviceId;
        }
        const fillCh = async () => {
          const n = await AudioRouter.channelCount(dev.value);
          const opts = [];
          for (let c = 1; c < n; c += 2) opts.push([`${c}`, `${c}–${c + 1}`, false]);
          for (let c = 1; c <= n; c++) opts.push([`m${c}`, `${c} (mono)`, true]);
          ch.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
          ch.value = (cfg.mono ? 'm' : '') + (cfg.ch || 1);
          if (!ch.value) ch.value = '1';
        };
        await fillCh();
        const save = async () => {
          const v = ch.value || '1';
          const m = { ...(state.settings.audioMap || {}) };
          m[o.id] = { deviceId: dev.value, label: dev.selectedOptions[0] ? dev.selectedOptions[0].textContent : '', ch: Number(v.replace('m', '')) || 1, mono: v.startsWith('m') };
          const patch = { audioMap: m };
          if (o.id === 'main') { patch.audioDeviceId = dev.value; patch.audioDeviceLabel = m.main.label; }
          await applySettings(patch);
        };
        nm.oninput = () => { o.name = nm.value; markDirty(); };
        dev.onchange = async () => { await fillCh(); ch.value = '1'; save(); };
        ch.onchange = save;
        test.onclick = () => testOutput(o.id);
        if (o.id === 'main') del.disabled = true;
        del.onclick = () => { const list = showAudioOutputs(); list.splice(list.indexOf(o), 1); markDirty(); applyAudioMap(); renderAudioOuts(); };
        box.appendChild(row);
      }
    };
    renderAudioOuts();
    $('#setAudFb', root).value = s.audioFallback === 'default' ? 'default' : 'silent';
    $('#setAudFb', root).onchange = (e) => applySettings({ audioFallback: e.target.value });
    $('#setAudioAdd', root).onclick = () => { showAudioOutputs().push({ id: newId(), name: 'Output ' + (showAudioOutputs().length + 1) }); markDirty(); applyAudioMap(); renderAudioOuts(); };
    const outs = videoOutputs();
    const sc = $('#setScreens', root);
    const saveOuts = () => applySettings({ videoOutputs: outs, videoDisplayId: outs[0].displayId });
    outs.forEach((o, i) => {
      const n = i + 1;
      const dlDevs = dli.available ? dli.devices : [];
      const knownDl = o.decklink && !dlDevs.some((d) => d.id === o.decklink.id) ? `<option value="dl:${esc(o.decklink.id)}">DeckLink: ${esc(o.decklink.name || o.decklink.id)} (not connected)</option>` : '';
      const row = el(`<div class="screen-row"><input type="checkbox" title="Use this screen"><span class="snum">${n}</span><input class="sname" placeholder="Name"><div class="sdwrap"><select class="sdisp"><option value="">Choose a display…</option><optgroup label="Displays">${displays.map((d) => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</optgroup>${dlDevs.length || knownDl ? `<optgroup label="Blackmagic DeckLink / UltraStudio">${dlDevs.map((d) => `<option value="dl:${esc(d.id)}">DeckLink: ${esc(d.name)}</option>`).join('')}${knownDl}</optgroup>` : ''}</select><select class="smode hidden" title="Video format sent to the DeckLink"></select></div><button>Open</button><button>Close</button><button>Identify</button></div>`);
      const [en, , nm, wrapD, openB, closeB, idB] = row.children;
      const [disp, modeSel] = wrapD.children;
      en.checked = o.enabled !== false; nm.value = o.name || `Screen ${n}`;
      disp.value = o.decklink ? 'dl:' + o.decklink.id : o.displayId ? String(o.displayId) : '';
      const fillModes = () => {
        const dev = o.decklink && dlDevs.find((d) => d.id === o.decklink.id);
        modeSel.classList.toggle('hidden', !o.decklink);
        if (!o.decklink) return;
        const modes = dev ? dev.modes : [{ id: o.decklink.mode, name: o.decklink.modeName || o.decklink.mode }];
        modeSel.innerHTML = modes.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
        if (!modes.some((m) => m.id === o.decklink.mode)) {
          const pick = modes.find((m) => /1080p25/.test(m.name)) || modes.find((m) => /1080/.test(m.name)) || modes[0];
          if (pick) { o.decklink.mode = pick.id; o.decklink.modeName = pick.name; }
        }
        modeSel.value = o.decklink.mode;
      };
      fillModes();
      en.onchange = () => { o.enabled = en.checked; saveOuts(); };
      nm.oninput = () => { o.name = nm.value; saveOuts(); };
      disp.onchange = () => {
        if (disp.value.startsWith('dl:')) {
          const id = disp.value.slice(3), dev = dlDevs.find((d) => d.id === id);
          o.decklink = { id, name: dev ? dev.name : id, mode: (o.decklink && o.decklink.id === id && o.decklink.mode) || '', modeName: '' };
          o.displayId = null;
        } else { o.decklink = null; o.displayId = disp.value || null; }
        fillModes(); saveOuts();
      };
      modeSel.onchange = () => { o.decklink.mode = modeSel.value; o.decklink.modeName = modeSel.selectedOptions[0] ? modeSel.selectedOptions[0].textContent : ''; saveOuts(); };
      openB.onclick = async () => { await saveOuts(); await openOutput(n); };
      closeB.onclick = () => window.api.closeOutput(n);
      idB.onclick = async () => { await ensureOutput([n]); window.api.outputCmd({ op: 'ident', on: true, screen: n, names: outs.map((x) => x.name) }); setTimeout(() => window.api.outputCmd({ op: 'ident', on: false, screen: n }), 4000); };
      sc.appendChild(row);
    });
    $('#setOscPort', root).onchange = (e) => applySettings({ oscInPort: Number(e.target.value) || 53000 });
    $('#setOscOn', root).onchange = (e) => applySettings({ oscInEnabled: e.target.checked });
    $('#setCtlPort', root).onchange = (e) => applySettings({ controlPort: Number(e.target.value) || 53001 });
    $('#setCtlOn', root).onchange = (e) => applySettings({ controlEnabled: e.target.checked });
    if (window.Claude) Claude.renderSettings(root);
    $('#setTitle', root).oninput = (e) => { state.show.title = e.target.value; markDirty(); };
    $('#setGuard', root).oninput = (e) => { sh.goGuard = Number(e.target.value) || 0; markDirty(); };
    $('#setPanic', root).oninput = (e) => { sh.panicFade = Number(e.target.value) || 0; markDirty(); };
    $('#setPanicLights', root).onchange = (e) => { sh.panicLights = e.target.checked; markDirty(); };
    $('#setStandbyFollow', root).onchange = (e) => setStandbyFollows(e.target.checked);
    $('#setOscHelp', root).onclick = oscHelp;
    $('#setDone', root).onclick = () => { closeModal(); renderAll(); };
  });
}

async function applySettings(patch) {
  state.settings = await window.api.setSettings(patch);
  if ('audioFallback' in patch) applyAudioMap();
  if ('audioMap' in patch || 'audioDeviceId' in patch) { applyAudioMap(); window.api.outputCmd({ op: 'sink', sinkId: state.settings.audioDeviceId }); log('Audio outputs updated'); }
  if ('editStation' in patch || 'editHostEnabled' in patch) { if (window.EditStation) EditStation.render(); }
  if ('backupMode' in patch) log(state.settings.backupMode ? 'Backup mode ON – OSC and DMX will not be sent' : 'Backup mode off – this machine sends OSC and DMX', 'err');
  if (['backupMode', 'linkPeers', 'linkPort'].some((k) => k in patch) && window.LinkCtl) LinkCtl.configure();
  if ('feedback' in patch && window.Feedback) Feedback.refreshAll();
  renderPills();
}

function oscHelp() {
  openModal(`<h2>Companion / OSC commands</h2>
  <div class="help">Send these to this computer on UDP port <b>${state.settings.oscInPort}</b> (Companion: Generic OSC module, “Send message without arguments”). Cue numbers are the Q column, e.g. B06S.</div>
  <table class="simple">
    <tr><th>Address</th><th>Does</th></tr>
    <tr><td><code>/go</code></td><td>GO (fires the standby cue, moves to the next)</td></tr>
    <tr><td><code>/panic</code></td><td>Fade everything out (send twice = stop now)</td></tr>
    <tr><td><code>/stop</code></td><td>Stop everything now</td></tr>
    <tr><td><code>/pause</code> · <code>/resume</code> · <code>/togglepause</code></td><td>Pause / resume everything</td></tr>
    <tr><td><code>/playhead/next</code> · <code>/playhead/previous</code></td><td>Move the standby cue without firing</td></tr>
    <tr><td><code>/playhead/B06S</code></td><td>Set standby to cue B06S</td></tr>
    <tr><td><code>/cue/B06S/go</code></td><td>Set standby to B06S and GO</td></tr>
    <tr><td><code>/cue/B06/start</code></td><td>Fire cue B06 without moving the standby</td></tr>
    <tr><td><code>/cue/B06/stop</code></td><td>Stop cue B06</td></tr>
    <tr><td><code>/button/3</code></td><td>Press button 3 of the button panel</td></tr>
    <tr><td><code>/list/Haze/go</code> · <code>/list/2/go</code></td><td>GO the standby cue of another cue list (by name or number)</td></tr>
    <tr><td><code>/list/Haze/select</code> · <code>/list/Haze/stop</code> · <code>/list/Haze/playhead/next</code></td><td>Show that list · stop its cues · move its standby</td></tr>
    <tr><td><code>/action/clear-audio</code> · <code>/action/clear-video</code> · <code>/action/clear-all</code></td><td>Clear audio, video & slides, or both (optional fade in seconds as an argument)</td></tr>
    <tr><td><code>/action/blackout</code> (toggle) · <code>/action/blackout/on</code> · <code>/action/blackout/off</code></td><td>Lighting blackout</td></tr>
    <tr><td><code>/action/release-lights</code> · <code>/action/dmx/on</code> · <code>/action/dmx/off</code></td><td>Release lighting to defaults; DMX output on/off</td></tr>
    <tr><td><code>/cue/B06/enable</code> · <code>/cue/B06/disable</code> · <code>/cue/B06/armed</code> [1/0, none = toggle]</td><td>Turn a cue on or off in the list</td></tr>
    <tr><td><code>/mode/show</code> · <code>/mode/edit</code> · <code>/mode/toggle</code> · <code>/save</code></td><td>Show / edit mode; save the show</td></tr>
    <tr><td><code>/light/record</code> [fade] · <code>/light/record/new</code> · <code>/light/update</code></td><td>Record the programmer (into the cue being edited, else a new cue); always a new cue; merge into the edited or selected light cue</td></tr>
    <tr><td><code>/light/clear</code> · <code>/light/clear/all</code></td><td>Clear like a console (selection, then programmer); clear everything</td></tr>
    <tr><td><code>/light/select/group/Front</code> · <code>/light/select/fixture</code> "1-4,7" · <code>/light/select/all</code> · <code>/light/select/none</code> · <code>/light/select/next</code></td><td>Select fixtures (add "add" as a second argument to add to the selection)</td></tr>
    <tr><td><code>/light/intensity</code> 75 · <code>/light/palette/colour/Red</code> · <code>/light/fx/Circle</code> · <code>/light/fx/stop</code></td><td>Set the selection's level, apply a palette (by name or number), start or stop an FX</td></tr>
    <tr><td><code>/light/park</code> [level %] · <code>/light/unpark</code> · <code>/light/park/release</code></td><td>Park the selection; unpark it (all if none selected); release every parked fixture</td></tr>
    <tr><td><code>/light/blind</code> (toggle) · <code>/light/blind/on</code> · <code>/light/locate</code> · <code>/light/grab</code> · <code>/light/gm</code> 80</td><td>Blind; locate; grab from stage; grand master %</td></tr>
  </table>
  <div class="help" style="margin-top:10px">QLab-style addresses that start with <code>/workspace/…</code> also work, so most QLab Companion buttons can be pointed here.</div>
  <div class="modal-actions"><button class="primary" id="ohDone">Close</button></div>`, (root) => { $('#ohDone', root).onclick = closeModal; });
}

// ---------------- relink ----------------
const tokens = (s) => String(s || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/).filter((t) => t && (t.length > 1 || /\d/.test(t)));
// Every list, not only the one on screen (the top-bar count covers them all).
function missingForRelink() {
  const missing = [], playlists = [];
  for (const L of state.show.lists) walk(L.cues, (c, parent) => {
    if (!state.missing.has(c.id)) return;
    if (c.playlist) playlists.push(`${L.name || 'List'} › ${c.number || ''} ${c.name || ''}`.trim()); else missing.push({ c, parent });
  });
  return { missing, playlists };
}
async function relinkMedia() {
  if (state.mode === 'show') return;
  const { missing, playlists } = missingForRelink();
  if (!missing.length) {
    alert(playlists.length ? `No missing media files, but these playlist folders are missing or have no audio in them:\n\n${playlists.join('\n')}\n\nChoose the folder again in each cue's inspector.` : 'No missing media files.');
    return;
  }
  const folder = await window.api.chooseFolder();
  if (!folder) return;
  const files = await window.api.scanMedia(folder);
  const results = matchMissing(missing, files);
  showRelinkResults(results, files, folder);
}
function matchMissing(missing, files) {
  const ftoks = files.map((f) => ({ f, base: baseName(f).toLowerCase(), t: new Set(tokens(baseName(f))) }));
  return missing.map(({ c, parent }) => {
    const wantBase = baseName(c.file).toLowerCase();
    const exact = ftoks.find((x) => x.base === wantBase);
    if (exact) return { c, match: exact.f, score: 9, sure: true };
    const num = String((parent && parent.number) || c.number || '');
    const m = /^([A-Za-z]*)\s*0*(\d+)/.exec(num);
    const nameT = tokens(c.name), fileT = tokens(baseName(c.file));
    let best = null, second = 0;
    for (const x of ftoks) {
      const share = (arr) => (arr.length ? arr.filter((t) => x.t.has(t)).length / arr.length : 0);
      let s = Math.max(share(nameT), share(fileT));
      if (m) {
        const n = m[2];
        if (x.t.has(n) || x.t.has(n.padStart(2, '0'))) s += 0.5;
        const p = m[1].toLowerCase();
        if ((p === 'b' && x.t.has('big')) || (p === 'l' && (x.t.has('little') || x.t.has('small')))) s += 0.25;
      }
      if (!best || s > best.score) { second = best ? best.score : 0; best = { f: x.f, score: s }; }
      else if (s > second) second = s;
    }
    if (!best || best.score < 0.5) return { c, match: null };
    return { c, match: best.f, score: best.score, sure: best.score >= 1 && best.score - second >= 0.25 };
  });
}
function showRelinkResults(results, files, folder) {
  openModal(`<h2>Find missing media</h2>
    <div class="help">Searched ${files.length} files in <code>${esc(folder)}</code>. Ticked rows will be relinked. Check the suggestions that aren’t ticked.</div>
    <table class="simple"><tr><th></th><th>Cue</th><th>Was looking for</th><th>Found</th></tr>
    ${results.map((r, i) => `<tr><td>${r.match ? `<input type="checkbox" data-i="${i}" ${r.sure ? 'checked' : ''}>` : ''}</td><td>${esc((r.c.number || '') + ' ' + r.c.name)}</td><td>${esc(baseName(r.c.file))}</td><td>${r.match ? esc(baseName(r.match)) : '<span style="color:#fca5a5">no match</span>'}</td></tr>`).join('')}
    </table>
    <div class="modal-actions"><button id="rlCancel">Cancel</button><button class="primary" id="rlApply">Relink ticked</button></div>`, (root) => {
    $('#rlCancel', root).onclick = closeModal;
    $('#rlApply', root).onclick = () => {
      let n = 0;
      root.querySelectorAll('input[data-i]').forEach((cb) => { if (cb.checked) { const r = results[Number(cb.dataset.i)]; r.c.file = r.match; n++; } });
      closeModal(); markDirty(); refreshMedia(); renderAll();
      log(`Relinked ${n} file${n === 1 ? '' : 's'}`);
    };
  });
}

// ---------------- mode ----------------
function setMode(m, opts = {}) {
  // parked fixtures are for rehearsals: offer to let them go before the show
  if (m === 'show' && state.mode !== 'show' && lighting.park.size && !opts.quiet && confirm(`${lighting.park.size} fixture${lighting.park.size === 1 ? ' is' : 's are'} parked, so cues can’t change ${lighting.park.size === 1 ? 'it' : 'them'} on the rig.\n\nRelease ${lighting.park.size === 1 ? 'it' : 'them'} now? (Cancel keeps ${lighting.park.size === 1 ? 'it' : 'them'} parked.)`)) { lighting.parkRelease(); log('Released all parked fixtures'); }
  if (m === 'show' && state.mode !== 'show' && lighting.prog.size && !opts.quiet && confirm(`The programmer is holding ${lighting.prog.size} fixture${lighting.prog.size === 1 ? '' : 's'}, which override${lighting.prog.size === 1 ? 's' : ''} your cues.\n\nClear the programmer now? (Cancel keeps it.)`)) { lighting.progClear(); log('Cleared the programmer'); }
  state.mode = m;
  document.body.classList.toggle('mode-show', m === 'show');
  document.body.classList.toggle('mode-edit', m === 'edit');
  $('#btnMode').textContent = m === 'show' ? 'SHOW MODE' : 'Edit mode';
  window.api.setAppState({ mode: m });
  programmerAlert();
  renderList();
  if (m === 'edit') Timeline.setOwnerFromSelection();
  Timeline.requestDraw();
}
$('#btnMode').onclick = () => setMode(state.mode === 'show' ? 'edit' : 'show');
$('#btnSettings').onclick = openSettings;

// ---------------- keyboard ----------------
// Sliders let go of the keyboard when you release them. Otherwise keys meant for something else
// (arrows, Page Down, Home…) quietly move the last slider you touched: Home sends it to 0.
document.addEventListener('pointerup', () => { const a = document.activeElement; if (a && a.type === 'range') setTimeout(() => { if (document.activeElement === a) a.blur(); }, 0); }, true);
document.addEventListener('keydown', (e) => {
  const a = e.target;
  if (a && a.type === 'range' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) { e.preventDefault(); a.blur(); }
}, true);
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = ['input', 'textarea', 'select'].includes(tag) && e.target.type !== 'checkbox' && e.target.type !== 'range';
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape') { if (modalOpen()) { if (!$('#modal').dataset.locked) closeModal(); return; } if (typing) { e.target.blur(); return; } e.preventDefault(); panic(); return; }
  if (modalOpen()) return;
  if (e.code === 'Space' && (!typing || state.mode === 'show')) { e.preventDefault(); if (!e.repeat) go(); return; }
  if (typing) return;
  if (mod && e.key === '.') { e.preventDefault(); stopAll(); return; }
  if (mod && /^[1-9]$/.test(e.key) && state.show.lists[Number(e.key) - 1]) { e.preventDefault(); switchList(state.show.lists[Number(e.key) - 1].id); return; }
  if (!mod && LightUI.handleKey(e)) { e.preventDefault(); return; }
  if (LightUI.tab !== 'cues') return;
  if (!mod && Timeline.handleKey(e)) { e.preventDefault(); return; }
  if (!mod && !e.altKey && (e.key === '[' || e.key === ']')) { e.preventDefault(); controlBlocked('Standby') || setPlayhead(state.playhead + (e.key === ']' ? 1 : -1)); return; }
  if (e.key === 'Enter' && !mod && !e.altKey) { e.preventDefault(); standbyToSelected(); return; }
  if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); moveCue(1); return; }
  if (e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); moveCue(-1); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); state.mode === 'show' ? (controlBlocked('Standby') || setPlayhead(state.playhead + 1)) : moveSelection(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); state.mode === 'show' ? (controlBlocked('Standby') || setPlayhead(state.playhead - 1)) : moveSelection(-1); return; }
  if ((e.key === 'Backspace' || e.key === 'Delete') && mod) { e.preventDefault(); deleteCue(); return; }
  if (mod && !e.shiftKey && !e.altKey && ['c', 'x', 'v'].includes(e.key.toLowerCase()) && cueClipboardActive()) { if (clipOp({ c: 'copy', x: 'cut', v: 'paste' }[e.key.toLowerCase()])) e.preventDefault(); return; }
  if (e.key.toLowerCase() === 'p' && !mod) { togglePauseAll(); return; }
});

// ---------------- menu & external commands ----------------
async function cmdOpen() {
  if (state.dirty && !confirm('Discard unsaved changes to this show?')) return;
  if (state.dirty) window.api.recoveryClear(state.showPath);
  const r = await window.api.openShow();
  if (r) loadShow(r.data, r.path);
}
async function openPath(p) {
  if (state.dirty && !confirm('Discard unsaved changes to this show?')) return;
  if (state.dirty) window.api.recoveryClear(state.showPath);
  const r = await window.api.openShowPath(p);
  if (r && !r.error) loadShow(r.data, r.path); else if (r) alert('Could not open show: ' + r.error);
}
window.api.onMenu(async (cmd) => {
  switch (cmd) {
    case 'new': if (!state.dirty || confirm('Discard unsaved changes?')) { if (state.dirty) window.api.recoveryClear(state.showPath); Safety.newShow(); } break;
    case 'template-new': Safety.chooseTemplate(); break;
    case 'template-save': Safety.saveTemplate(); break;
    case 'bundle': Safety.bundle(); break;
    case 'backups': Safety.backups(); break;
    case 'recover': Safety.offerRecovery(true); break;
    case 'preshow': Preshow.open(); break;
    case 'media-check': MediaCheck.open(); break;
    case 'list-new': addList(); break;
    case 'open': cmdOpen(); break;
    case 'save': save(false); break;
    case 'save-as': save(true); break;
    case 'save-then-quit': if (await save(false)) window.api.quitAfterSave(); break;
    case 'relink': relinkMedia(); break;
    case 'duplicate': duplicateCue(); break;
    case 'duplicate-linked': CueLib.duplicateLinked(); break;
    case 'paste-linked': pasteCue({ linked: true }); break;
    case 'cue-library': CueLib.open(); break;
    case 'standby-selected': standbyToSelected(); break;
    case 'standby-next': if (!controlBlocked('Standby')) setPlayhead(state.playhead + 1); break;
    case 'standby-prev': if (!controlBlocked('Standby')) setPlayhead(state.playhead - 1); break;
    case 'standby-follow': setStandbyFollows(!standbyFollows()); break;
    case 'layout-reset': Layout.resetAll(); log('Panel sizes reset'); break;
    case 'toggle-mode': setMode(state.mode === 'show' ? 'edit' : 'show'); break;
    case 'settings': openSettings(); break;
    case 'open-output': for (const [i, o] of videoOutputs().entries()) if (o.enabled !== false) openOutput(i + 1); break;
    case 'help-osc': oscHelp(); break;
    case 'edit-buttons': editButtons(); break;
    case 'undo': case 'redo': {
      const a = document.activeElement, tag = (a && a.tagName || '').toLowerCase();
      if (['input', 'textarea'].includes(tag) && a.type !== 'checkbox' && a.type !== 'range') document.execCommand(cmd);
      else if (!modalOpen() && state.mode === 'edit') cmd === 'undo' ? undo() : redo();
      break;
    }
  }
});
window.api.onOpenPath(openPath);
window.api.onOscInStatus((s) => { state.oscIn = s; renderPills(); });
window.api.onDisplaysChanged(() => log('Display connected/disconnected'));

// ---------------- remote control: cue enable/disable, lighting programming ----------------
// Enable (arm) or disable cues by number; on = null toggles. Every cue with that number changes.
function setCueEnabled(num, on) {
  const t = String(num).trim().toLowerCase();
  const hits = allCues().filter((c) => String(c.number || '').trim().toLowerCase() === t);
  if (!hits.length) { log(`No cue numbered ${num}`, 'err'); return; }
  const want = on === null ? hits.every((c) => c.disabled) : on;
  for (const c of hits) c.disabled = !want;
  markDirty(); renderList(); if (state.mode === 'edit') renderInspector();
  log(`Cue ${num} ${want ? 'enabled' : 'disabled'}`, 'in');
}
// find a group / palette / FX by id, name or number
function findLightThing(list, key, numKey = 'number') {
  const k = decodeURIComponent(String(key ?? '')).trim().toLowerCase();
  return list.find((x) => x.id === key) || list.find((x) => String(x.name || '').trim().toLowerCase() === k) || (/^\d+$/.test(k) ? list.find((x) => String(x[numKey] ?? '') === k) || (numKey === 'index' ? list[Number(k) - 1] : null) : null) || null;
}
// "1-4,7" → fixture ids by fixture number
function fixturesByNumbers(text) {
  const want = new Set();
  for (const part of String(text || '').split(/[,\s]+/)) {
    const r = /^(\d+)(?:[-–](\d+))?$/.exec(part); if (!r) continue;
    const a = Number(r[1]), b = r[2] ? Number(r[2]) : a;
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) want.add(n);
  }
  return lighting.L.fixtures.filter((f) => want.has(Number(f.fid))).map((f) => f.id);
}
function remoteLight(cmd, args) {
  const parts = cmd.split('/').map((x) => decodeURIComponent(x));
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Number(v) : d);
  const L = lighting.L, sel = lighting.selection;
  const needSel = (what) => { if (!sel.length) { log(`${what}: no fixtures selected`, 'err'); return false; } return true; };
  switch (parts[0]) {
    case 'record': LightUI.quickRecord({ forceNew: parts[1] === 'new', fade: args[0], name: args[1] }); break;
    case 'update': LightUI.quickUpdate(); break;
    case 'clear': if (parts[1] === 'all') { lighting.select([]); lighting.progClear(); log('Programmer cleared (remote)'); } else LightUI.clearPress('remote'); break;
    case 'select': {
      if (parts[1] === 'none') lighting.select([]);
      else if (parts[1] === 'all') lighting.select(L.fixtures.map((f) => f.id));
      else if (parts[1] === 'group') { const g = findLightThing(L.groups.map((x, i) => ({ ...x, index: i + 1 })), parts[2] ?? args[0], 'index'); if (g) lighting.select(g.fixtures, args[1] === 'add' ? 'add' : 'set'); else log(`No group ${parts[2] ?? args[0]}`, 'err'); }
      else if (parts[1] === 'fixture' || parts[1] === 'fixtures') { const ids = fixturesByNumbers(parts[2] ?? args[0]); if (ids.length) lighting.select(ids, args[1] === 'add' ? 'add' : 'set'); else log(`No fixtures ${parts[2] ?? args[0]}`, 'err'); }
      else if (parts[1] === 'next' || parts[1] === 'previous') { if (window.LightUI && LightUI.stepSel) LightUI.stepSel(parts[1] === 'next' ? 1 : -1); }
      break;
    }
    case 'intensity': if (needSel('Intensity')) lighting.progSet({ dimmer: Math.max(0, Math.min(1, num(args[0], 100) / 100)) }); break;
    case 'palette': {
      const kind = parts[1], key = parts[2] ?? args[0];
      const pal = findLightThing(L.palettes.filter((p) => p.kind === kind), key);
      if (!pal) { log(`No ${kind} palette ${key}`, 'err'); break; }
      if (needSel('Palette')) lighting.progPalette(pal);
      break;
    }
    case 'fx': {
      if (parts[1] === 'stop') { lighting.progFxStop(null, sel.length ? sel : [...new Set([...lighting.progFx.keys()].map((k) => k.split('|')[0]))]); break; }
      const fx = findLightThing(L.fx, parts[1] ?? args[0]);
      if (!fx) { log(`No FX ${parts[1] ?? args[0]}`, 'err'); break; }
      if (needSel('FX')) lighting.progFxApply(fx.id, {});
      break;
    }
    case 'park':
      if (parts[1] === 'release') { lighting.parkRelease(); log('Released all parked fixtures'); }
      else if (needSel('Park')) { lighting.parkSet(sel, Math.max(0, Math.min(1, num(args[0], 100) / 100))); log(`Parked ${sel.length} fixture${sel.length === 1 ? '' : 's'}`); }
      break;
    case 'unpark': lighting.parkRelease(sel.length ? sel : undefined); log(sel.length ? `Unparked ${sel.length} fixture${sel.length === 1 ? '' : 's'}` : 'Released all parked fixtures'); break;
    case 'blind': lighting.blind = parts[1] === 'on' ? true : parts[1] === 'off' ? false : !lighting.blind; lighting.emit('programmer'); log(lighting.blind ? 'Blind ON' : 'Blind off'); break;
    case 'locate': if (needSel('Locate')) lighting.locate(); break;
    case 'grab': if (window.LightUI) LightUI.grabStage(); break;
    case 'gm': { lighting.gm = Math.max(0, Math.min(1, num(args[0], 100) / 100)); const g = $('#progGM'); if (g) { g.value = Math.round(lighting.gm * 100); const gv = $('#progGMv'); if (gv) gv.textContent = g.value + '%'; } break; }
    default: log(`Unknown lighting command /light/${cmd}`, 'err');
  }
}

window.api.onOscIn(({ address, args, from }) => {
  let a = address.replace(/^\/workspace\/[^/]+/, '');
  log(`OSC in ${address} ${args.join(' ')} (${from})`, 'in');
  if (!/^\/(panic|stop|hardStop|action\/panic)$/.test(a) && controlBlocked('OSC ' + a)) return;
  const lm = /^\/list\/([^/]+)\/(go|select|stop|playhead\/next|playhead\/previous)$/.exec(a);
  if (lm) {
    const L = findList(decodeURIComponent(lm[1]));
    if (!L) { log(`No cue list ${lm[1]}`, 'err'); return; }
    if (lm[2] === 'go') go({ listId: L.id });
    else if (lm[2] === 'select') switchList(L.id);
    else if (lm[2] === 'stop') { const ids = new Set(); walk(L.cues, (c) => ids.add(c.id)); engine.instances.filter((i) => i.live && !i.parent && ids.has(i.cue.id)).forEach((i) => stopCueUser(i.cue.id, 0.5)); }
    else {
      const d = lm[2].endsWith('next') ? 1 : -1;
      if (L === activeList()) setPlayhead(state.playhead + d);
      else { state.playheads[L.id] = Math.max(0, Math.min(L.cues.length, playheadOf(L) + d)); if (window.LinkCtl) LinkCtl.emit({ type: 'playhead', listId: L.id, idx: state.playheads[L.id] }); renderListTabs(); }
    }
    return;
  }
  const m = /^\/cue\/([^/]+)\/(\w+)$/.exec(a);
  const act = /^\/action\/([a-z-]+)(?:\/(on|off))?$/.exec(a);
  const bm = /^\/button\/(\d+)$/.exec(a);
  if (bm) { const b = showButtons().items[Number(bm[1]) - 1]; if (b) runAction(b); else log(`No button ${bm[1]}`, 'err'); return; }
  if (act) {
    const name = act[1], onoff = act[2];
    if (name === 'blackout' && onoff) { runAction({ action: 'blackout', value: onoff === 'on' }); return; }
    if (name === 'dmx' && onoff) { applySettings({ dmxEnabled: onoff === 'on' }); return; }
    if (ACTIONS.some(([v]) => v === name)) runAction({ action: name, fade: Number(args[0]) || 0 });
    else log(`Unknown action ${name}`, 'err');
    return;
  }
  if (a.startsWith('/light/')) { remoteLight(a.slice(7), args); return; }
  const mm = /^\/mode\/(show|edit|toggle)$/.exec(a);
  if (mm) { setMode(mm[1] === 'toggle' ? (state.mode === 'show' ? 'edit' : 'show') : mm[1], { quiet: true }); return; }
  if (a === '/save') { if (state.showPath) save(false); else log('Save from Stream Deck: save the show once in ShowCue first', 'err'); return; }
  // /stage/message "text" [1 = flash]
  if (a === '/stage/message') { StageFeed.setMessage(String(args[0] ?? ''), [1, true, '1', 'flash', 'true'].includes(args[1])); return; }
  if (a === '/stage/clear') { StageFeed.setMessage(''); return; }
  if (a === '/go') go();
  else if (a === '/panic') panic();
  else if (a === '/stop' || a === '/hardStop') stopAll();
  else if (a === '/pause') setPausedAll(true);
  else if (a === '/resume') setPausedAll(false);
  else if (a === '/togglepause' || a === '/togglePause') setPausedAll(!engine.paused);
  else if (a === '/playhead/next' || a === '/select/next') setPlayhead(state.playhead + 1);
  else if (a === '/playhead/previous' || a === '/select/previous') setPlayhead(state.playhead - 1);
  else if (a.startsWith('/playhead/') || a.startsWith('/select/')) {
    const n = decodeURIComponent(a.split('/')[2]).toLowerCase();
    const idx = state.show.cues.findIndex((c) => String(c.number).toLowerCase() === n);
    if (idx >= 0) setPlayhead(idx); else log(`No cue numbered ${n}`, 'err');
  } else if (m) {
    const num = decodeURIComponent(m[1]);
    if (m[2] === 'start') fireByNumber(num, false);
    else if (m[2] === 'toggle') runAction({ action: 'cue-toggle', cue: num, fade: Number(args[0]) || 0 });
    else if (m[2] === 'next') nextTrack(num);
    else if (m[2] === 'go') fireByNumber(num, true);
    else if (m[2] === 'enable' || m[2] === 'disable' || m[2] === 'armed') setCueEnabled(num, m[2] === 'enable' ? true : m[2] === 'disable' ? false : args.length ? !!Number(args[0]) || args[0] === true || args[0] === 'true' : null);
    else if (m[2] === 'stop' || m[2] === 'hardStop' || m[2] === 'panic') {
      const fade = m[2] === 'stop' ? 0.5 : m[2] === 'panic' ? 1.5 : 0;
      [...new Set(engine.instancesFor(num).map((i) => i.cue.id))].forEach((id) => stopCueUser(id, fade));
    }
  } else log(`Unknown OSC command ${address}`, 'err');
});

// ---------------- start-up ----------------
(async function init() {
  state.settings = await window.api.getSettings();
  const info = await window.api.appInfo();
  state.oscIn = info.oscIn;
  videoOutputs();
  state.show = ensureLists(defaultShow());
  applyAudioMap();
  relinkAudioByName();
  LightingEngine.ensureLighting(state.show);
  resetHistory();
  Layout.init();
  Monitor.init();
  $('#stageBtn').onclick = () => StageFeed.openDialog();
  Timeline.init();
  LightUI.init();
  lighting.rebuild();
  renderListTabs();
  renderAll();
  LinkCtl.init();
  Feedback.init();
  Safety.init();
  const pending = await window.api.pendingShow();
  const p = pending || state.settings.lastShowPath;
  if (p) {
    const r = await window.api.openShowPath(p);
    if (r && !r.error) await loadShow(r.data, r.path, { keepRecovery: true });
    else if (r && r.error) log(`Could not reopen ${baseName(p)}: ${r.error}`, 'err');
  } else if (!pending && state.settings.defaultTemplate) await Safety.newShow();
  if (info.rendererRestarts) log('ShowCue recovered from a program error and restarted this window.', 'err');
  else if (info.crashedLastTime) log('ShowCue did not close properly last time.', 'err');
  await Safety.offerRecovery(false, { auto: info.rendererRestarts > 0 });
  // open the video output automatically if a second screen was chosen before and is connected
  if (videoOutputs().some((o) => o.decklink)) { const dli0 = await window.api.decklinkInfo(); if (dli0.available) remapDecklinkIds(dli0.devices); }
  const displays = await window.api.listDisplays();
  for (const [i, o] of videoOutputs().entries()) {
    if (o.enabled !== false && o.displayId && displays.some((d) => String(d.id) === String(o.displayId) && !d.primary)) await openOutput(i + 1);
    else if (o.enabled !== false && o.decklink && o.decklink.mode) {
      const dli = await window.api.decklinkInfo();
      if (dli.available && dli.devices.some((d) => d.id === o.decklink.id)) await openOutput(i + 1);
      else log(`Screen ${i + 1} (${o.name}): DeckLink ${o.decklink.name || ''} isn’t connected`, 'err');
    }
  }
  if (state.settings.backupMode) log('Backup mode is ON – this machine will not send OSC', 'err');
})();
