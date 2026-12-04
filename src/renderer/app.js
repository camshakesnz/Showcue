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
  settings: {}, missing: new Set(), durations: new Map(), collapsed: new Set(), oscIn: null, lastGo: 0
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
    settings: { goGuard: 0.3, panicFade: 1.5, oscDestinations: [{ id: 'hog', name: 'Hog 4 PC', host: '192.168.1.100', port: 7001 }] },
    cues: []
  };
}
function makeCue(type, extra = {}) {
  const base = { id: newId(), number: '', name: '', type, preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false };
  const byType = {
    audio: { file: '', level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: 0, loop: false, playlist: false },
    video: { file: '', level: 0, fadeIn: 0.5, fadeOut: 0, start: 0, end: 0, loop: false, fit: 'contain', holdLastFrame: false, imageDuration: 0, screens: [1], replace: true },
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
  walk(state.show.cues, (c, parent, list, index) => { if (c.id === id) r = { cue: c, parent, list, index }; });
  return r;
}
function allCues() { const out = []; walk(state.show.cues, (c) => out.push(c)); return out; }
function mapFiles(cues, fn) { walk(cues, (c) => { if (c.file !== undefined) fn(c); }); }

function serialize() {
  const data = JSON.parse(JSON.stringify(state.show));
  mapFiles(data.cues, (c) => {
    if (!c.file) { delete c.fileAbs; return; }
    const abs = resolvePath(c.file);
    c.fileAbs = abs;
    c.file = toRel(abs, state._savingTo || state.showPath);
  });
  return data;
}

async function loadShow(data, path) {
  if (!data || data.format !== 'showcue') { alert('That file is not a ShowCue show.'); return; }
  engine.stopAll(0);
  const show = { ...defaultShow(), ...data, settings: { ...defaultShow().settings, ...(data.settings || {}) } };
  // make every media path absolute in memory; fall back to the absolute path saved last time
  const list = [];
  mapFiles(show.cues, (c) => { if (c.file) list.push(c); });
  const rel = list.map((c) => toAbs(c.file, path));
  const okRel = await window.api.exists(rel);
  const abs = list.map((c) => c.fileAbs || '');
  const okAbs = await window.api.exists(abs);
  list.forEach((c, i) => { c.file = okRel[i] || !okAbs[i] ? rel[i] : abs[i]; delete c.fileAbs; });
  LightingEngine.ensureLighting(show);
  state.show = show; state.showPath = path; state.dirty = false; state.playhead = 0;
  lighting.progClear(); lighting.stage.clear(); lighting.stageFx.clear();
  lighting.rebuild();
  applyAudioMap();
  state.selectedId = show.cues[0] ? show.cues[0].id : null;
  state.durations.clear();
  state.collapsed = new Set(show.cues.filter((c) => c.type === 'group').map((c) => c.id));
  window.api.setDirty(false);
  resetHistory();
  renderAll();
  refreshMedia();
  log(`Opened ${path ? baseName(path) : 'new show'}`);
}

function markDirty() {
  if (!state.dirty) { state.dirty = true; window.api.setDirty(true); }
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
  state.show = JSON.parse(undoHist.list[i]);
  LightingEngine.ensureLighting(state.show);
  lighting.rebuild();
  if (state.selectedId && !findCue(state.selectedId)) state.selectedId = state.show.cues[0] ? state.show.cues[0].id : null;
  state.playhead = Math.min(state.playhead, state.show.cues.length);
  if (!state.dirty) { state.dirty = true; window.api.setDirty(true); }
  updateTitle(); renderAll(); scheduleMediaRefresh();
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

async function save(saveAs) {
  let target = state.showPath;
  if (!target || saveAs) {
    const r = await window.api.saveShow({ filePath: state.showPath || (state.show.title || 'Show') + '.showcue', data: serialize(), saveAs: true });
    if (!r) return false;
    // re-save with paths relative to the new location
    state._savingTo = r.path;
    await window.api.saveShow({ filePath: r.path, data: serialize() });
    state._savingTo = null;
    state.showPath = r.path;
  } else {
    await window.api.saveShow({ filePath: target, data: serialize() });
  }
  state.dirty = false; window.api.setDirty(false); updateTitle();
  log(`Saved ${baseName(state.showPath)}`);
  return true;
}

// ---------------- engine host ----------------
const lighting = new LightingEngine.Lighting({ getShow: () => state.show });
const engine = new Engine({
  lighting,
  getCues: () => state.show.cues,
  audioRoute,
  resolvePath,
  destination: (id) => { const d = state.show.settings.oscDestinations || []; return d.find((x) => x.id === id) || d[0] || null; },
  ensureOutput,
  log: (m, cls) => log(m, cls),
  changed: () => { scheduleRowState(); if (window.Timeline) Timeline.requestDraw(); }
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
function applyAudioMap() {
  const m = audioMap();
  const map = {};
  for (const o of showAudioOutputs()) map[o.id] = m[o.id] || m.main;
  engine.setAudioMap(map);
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
const outputWaiters = new Map();
async function ensureOutput(screens = [1]) {
  const open = await window.api.openOutputs();
  for (const n of screens) if (!open.includes(n)) await openOutput(n);
}
async function openOutput(n = 1) {
  const cfg = videoOutputs()[n - 1] || {};
  const ready = new Promise((res) => { outputWaiters.set(n, res); setTimeout(res, 3000); });
  const r = await window.api.openOutput(n, cfg.displayId);
  await ready;
  window.api.outputCmd({ op: 'sink', sinkId: state.settings.audioDeviceId });
  state.outputsOpen = await window.api.openOutputs();
  log(`Screen ${n} (${cfg.name || 'output'}) open on ${r.label}${r.primary ? ' – as a window on the main screen (that display isn’t connected)' : ''}`);
  renderPills();
}
window.api.onOutputEvent((ev) => { if (ev.type === 'ready') { const w = outputWaiters.get(ev.screen || 1); if (w) { w(); outputWaiters.delete(ev.screen || 1); } } });
window.api.onOutputClosed(async () => { state.outputsOpen = await window.api.openOutputs(); renderPills(); });

// ---------------- logging ----------------
function log(msg, cls = '') {
  const el = $('#log');
  const d = new Date();
  console.log('[log] ' + msg);
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `${d.toTimeString().slice(0, 8)}  ${msg}`;
  el.prepend(line);
  while (el.childNodes.length > 400) el.lastChild.remove();
  if (cls === 'err') { $('#log').classList.remove('hidden'); }
}
$('#logToggle').onclick = () => $('#log').classList.toggle('hidden');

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
}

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
      <td class="c-name-cell">${twist}${color}${esc(c.name)}${c.manualOnly ? '<span class="btn-badge" title="Button only – GO skips it">BUTTON</span>' : ''}${c.notes ? ' <span style="color:#f59e0b">✱</span>' : ''}</td>
      <td class="c-target-cell" title="${esc(targetText(c))}">${state.missing.has(c.id) ? '⚠ ' : ''}${esc(targetText(c))}</td>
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
  }, 50);
}

function renderStandby() {
  const c = state.show.cues[state.playhead];
  $('#standbyName').textContent = c ? `${c.number ? c.number + '  ' : ''}${c.name}` : '— end of list —';
  $('#standbyNotes').textContent = c && c.notes ? c.notes : '';
}

function renderPills() {
  const s = state.settings;
  $('#pillBackup').classList.toggle('hidden', !s.backupMode);
  const am = audioMap();
  $('#pillAudio').textContent = 'Audio: ' + (am.main.label || 'System default') + (showAudioOutputs().length > 1 ? ` +${showAudioOutputs().length - 1}` : '');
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
    pd.textContent = !ds.enabled ? 'DMX: off' : ds.blocked ? 'DMX: backup (not sending)' : `DMX: ${ds.outputs} out${ds.errors ? ' · errors' : ''}`;
    pd.classList.toggle('ok', ds.enabled && !ds.blocked && !ds.errors);
    pd.classList.toggle('bad', !!(ds.enabled && ds.errors && ds.lastError));
  }
  const pm = $('#pillMissing');
  pm.textContent = `${state.missing.size} missing file${state.missing.size === 1 ? '' : 's'}`;
  pm.classList.toggle('hidden', state.missing.size === 0);
}

// ---------------- active cues panel ----------------
function renderActive() {
  const list = engine.instances.filter((i) => i.live && !['osc', 'memo', 'stop'].includes(i.cue.type) && !(i.parent && i.cue.type !== 'audio' && i.cue.type !== 'video'));
  const html = list.map((i) => {
    const pos = i.state === 'prewait' ? i.clock.now() : i.position();
    const dur = i.state === 'prewait' ? i.preWait : i.duration;
    const pct = Number.isFinite(dur) && dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
    const label = (i.parent ? (i.parent.number ? i.parent.number + ' › ' : '› ') : '') + (i.cue.name || '');
    const rem = Number.isFinite(dur) ? '-' + fmt(Math.max(0, dur - pos)) : '';
    return `<div class="act k-${i.kind} ${i.state === 'prewait' ? 'prewait' : ''} ${i.paused ? 'paused' : ''}">
      <div class="an">${esc(i.parent ? i.parent.cue.number : i.cue.number)}</div>
      <div class="aname">${esc(label)}${i.state === 'prewait' ? ' (pre-wait)' : ''}</div>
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
  $('#btnPause').textContent = engine.paused ? 'Resume all' : 'Pause all';
  $('#clock').textContent = new Date().toTimeString().slice(0, 8);
}
setInterval(renderActive, 100);
setInterval(async () => { state.dmx = await window.api.dmxStatus(); renderPills(); }, 2000);
$('#pillDmx').onclick = () => openSettings();
$('#activeList').addEventListener('click', (e) => {
  const id = e.target.dataset.stop;
  if (!id) return;
  const inst = engine.instances.find((i) => i.id === id);
  if (inst) { inst.cancelled = true; inst.stop(inst.kind === 'audio' || inst.kind === 'video' ? 1 : 0); }
});

// ---------------- selection & playhead ----------------
function selected() { return state.selectedId ? findCue(state.selectedId) : null; }
function select(id, opts = {}) {
  state.selectedId = id;
  const f = id && findCue(id);
  if (f && f.parent) state.collapsed.delete(f.parent.id);
  if (f && opts.movePlayhead !== false) {
    const top = f.parent ? f.parent : f.cue;
    const idx = state.show.cues.indexOf(top);
    if (idx >= 0) state.playhead = idx;
  }
  renderList(); renderInspector(); prepareAround();
  Timeline.setOwnerFromSelection();
  const tr = document.querySelector(`#cueBody tr[data-id="${id}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
}
function setPlayhead(idx) {
  const n = state.show.cues.length;
  state.playhead = Math.max(0, Math.min(n, idx));
  const c = state.show.cues[state.playhead];
  state.selectedId = c ? c.id : state.selectedId;
  renderList(); renderInspector(); prepareAround();
  if (state.mode === 'edit') Timeline.setOwnerFromSelection();
  const tr = c && document.querySelector(`#cueBody tr[data-id="${c.id}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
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
function go() {
  const now = performance.now();
  const guard = (Number(state.show.settings.goGuard) || 0) * 1000;
  if (now - state.lastGo < guard) { log('GO ignored (double-press guard)'); return; }
  state.lastGo = now;
  const cues = state.show.cues;
  let i = state.playhead;
  while (i < cues.length && (cues[i].disabled || cues[i].manualOnly)) i++;
  if (i >= cues.length) { log('GO: end of cue list'); return; }
  const cue = cues[i];
  engine.fire(cue);
  log(`GO ${cue.number || ''} ${cue.name}`, 'in');
  // move the playhead past any cues this one will trigger automatically
  let next = i + 1;
  while (next < cues.length && (cues[next - 1].continueMode !== 'none' || cues[next].disabled || cues[next].manualOnly)) next++;
  setPlayhead(next);
  const b = $('#btnGo'); b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 150);
}
function fireByNumber(num, moveAndGo) {
  const t = String(num).trim().toLowerCase();
  const idx = state.show.cues.findIndex((c) => String(c.number).trim().toLowerCase() === t);
  if (idx >= 0) {
    if (moveAndGo) { state.lastGo = 0; setPlayhead(idx); go(); } else { engine.fire(state.show.cues[idx]); log(`Start ${num}`, 'in'); }
    return true;
  }
  const f = allCues().find((c) => String(c.number).trim().toLowerCase() === t);
  if (f) { engine.fire(f); log(`Start ${num}`, 'in'); return true; }
  log(`No cue numbered ${num}`, 'err');
  return false;
}
function panic() { engine.panic(Number(state.show.settings.panicFade) || 1.5); }
function stopAll() { engine.stopAll(0); log('Stop all', 'err'); }

$('#btnGo').onclick = go;
$('#btnPanic').onclick = panic;
$('#btnStop').onclick = stopAll;
$('#btnPause').onclick = () => log(engine.togglePause() ? 'Paused all' : 'Resumed all');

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
  select(cue.id, { movePlayhead: true });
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
function deleteCue() {
  const sel = selected();
  if (!sel || state.mode === 'show') return;
  const n = sel.cue.type === 'group' ? ` and the ${(sel.cue.children || []).length} cues inside it` : '';
  if (!confirm(`Delete cue ${sel.cue.number || ''} “${sel.cue.name}”${n}?`)) return;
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
  sel.list.splice(sel.index + 1, 0, copy);
  markDirty();
  select(copy.id);
}
$('#btnUp').onclick = () => moveCue(-1);
$('#btnDown').onclick = () => moveCue(1);
$('#btnDel').onclick = deleteCue;
$('#btnDup').onclick = duplicateCue;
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

  const r1 = el('<div class="row2"></div>');
  r1.appendChild(field('Number', bindInput(c, 'number', { placeholder: 'e.g. B06' })));
  if (inGroup && c.type !== 'audio') {
    if (!c.atAudioEnd) { const ti = bindInput(c, 'preWait', { type: 'number', step: '0.1', after: () => Timeline.requestDraw() }); ti.id = 'insTime'; r1.appendChild(field('Time in song (s)', ti)); }
    else r1.appendChild(field('Before song end (s)', bindInput(c, 'endOffset', { type: 'number', step: '0.1' })));
  } else r1.appendChild(field(inGroup ? 'Start at (s)' : 'Pre-wait (s)', bindInput(c, 'preWait', { type: 'number', step: '0.1' })));
  ins.appendChild(r1);
  ins.appendChild(field('Name', bindInput(c, 'name')));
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
  const br = el('<div class="btnrow"></div>');
  const test = el('<button>▶ Fire this cue now</button>'); test.onclick = () => { engine.fire(c); log(`Test fire ${c.number || ''} ${c.name}`, 'in'); };
  const stopB = el('<button>■ Stop it</button>'); stopB.onclick = () => engine.stopCue(c.id, 0.5);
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
  if (!c.playlist) {
    ins.appendChild(el('<h4>Trim</h4>'));
    const t = el('<div class="row2"></div>');
    t.appendChild(field('Start at (s)', bindInput(c, 'start', { type: 'number', step: '0.1', after: renderInspectorDurations })));
    t.appendChild(field('End at (s, 0 = end of file)', bindInput(c, 'end', { type: 'number', step: '0.1', after: renderInspectorDurations })));
    ins.appendChild(t);
  }
  ins.appendChild(bindInput(c, 'loop', { type: 'checkbox', label: c.playlist ? 'Loop the playlist' : 'Loop' }));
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
  ins.appendChild(bindInput(c, 'replace', { type: 'checkbox', label: 'Replace what’s already on these screens (crossfades over the fade-in time)' }));
  ins.appendChild(field('Fit', bindInput(c, 'fit', { type: 'select', options: [['contain', 'Fit (letterbox)'], ['cover', 'Fill (crop)'], ['stretch', 'Stretch']] })));
  const r = el('<div class="row2"></div>');
  r.appendChild(field('Fade in (s)', bindInput(c, 'fadeIn', { type: 'number', step: '0.1' })));
  r.appendChild(field(isImg ? 'Fade out when timed out (s)' : 'Level (dB, max 0)', isImg ? bindInput(c, 'fadeOut', { type: 'number', step: '0.1' }) : bindInput(c, 'level', { type: 'number', step: '0.5' })));
  ins.appendChild(r);
  if (isImg) ins.appendChild(field('Show for (s, 0 = until stopped)', bindInput(c, 'imageDuration', { type: 'number', step: '1' })));
  else {
    const t = el('<div class="row2"></div>');
    t.appendChild(field('Start at (s)', bindInput(c, 'start', { type: 'number', step: '0.1' })));
    t.appendChild(field('End at (s, 0 = end)', bindInput(c, 'end', { type: 'number', step: '0.1' })));
    ins.appendChild(t);
    ins.appendChild(bindInput(c, 'loop', { type: 'checkbox', label: 'Loop' }));
    ins.appendChild(bindInput(c, 'holdLastFrame', { type: 'checkbox', label: 'Hold last frame when it ends' }));
  }
  ins.appendChild(el(`<div class="help">${isImg ? 'Stills stay up until they’re replaced, stopped or timed out.' : 'Videos clear when they finish unless Loop or Hold last frame is on.'} Without “Replace”, a new cue layers on top of what’s there. To clear the screens, use a Stop cue set to “All video & slides”.</div>`));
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
  ['blackout', 'Lights: blackout on/off'], ['release-lights', 'Lights: release to defaults'], ['dmx-toggle', 'Lights: DMX output on/off']
];
const ACTION_NEEDS_CUE = new Set(['cue-start', 'cue-toggle', 'cue-stop']);
function liveByNumber(num) {
  const t = String(num || '').trim().toLowerCase();
  return engine.instances.filter((i) => i.live && String(i.cue.number || '').trim().toLowerCase() === t);
}
function runAction(a) {
  const fade = Number(a.fade) || 0;
  const stopKind = (T) => engine.instances.filter((i) => i.live && i instanceof T).forEach((i) => { i.cancelled = true; i.stop(fade); });
  switch (a.action) {
    case 'go': go(); break;
    case 'cue-start': fireByNumber(a.cue, false); break;
    case 'cue-stop': liveByNumber(a.cue).forEach((i) => { i.cancelled = true; i.stop(fade); }); break;
    case 'cue-toggle': { const live = liveByNumber(a.cue); if (live.length) live.forEach((i) => { i.cancelled = true; i.stop(fade); }); else fireByNumber(a.cue, false); break; }
    case 'playhead-next': setPlayhead(state.playhead + 1); break;
    case 'playhead-prev': setPlayhead(state.playhead - 1); break;
    case 'clear-audio': stopKind(AudioInstance); log('Cleared audio'); break;
    case 'clear-video': stopKind(VideoInstance); window.api.outputCmd({ op: 'stopAll', fade }); log('Cleared video & slides'); break;
    case 'clear-all': stopKind(AudioInstance); stopKind(VideoInstance); window.api.outputCmd({ op: 'stopAll', fade }); log('Cleared audio and video'); break;
    case 'pause': log(engine.togglePause() ? 'Paused all' : 'Resumed all'); break;
    case 'panic': panic(); break;
    case 'blackout': lighting.blackout = !lighting.blackout; log(lighting.blackout ? 'Lights: BLACKOUT' : 'Lights: blackout off', 'err'); break;
    case 'release-lights': lighting.releaseAll(fade); log('Lights released'); break;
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
  const B = showButtons();
  const data = { title: state.show.title, cols: B.cols, onTop: state.settings.buttonsOnTop !== false,
    items: B.items.map((b) => ({ label: b.label, color: b.color, sub: buttonSub(b) })),
    active: B.items.map((b, i) => (buttonActive(b) ? i : -1)).filter((i) => i >= 0) };
  const j = JSON.stringify(data);
  if (force || j !== lastButtonsJson) { lastButtonsJson = j; window.api.buttonsPush(data); }
}
setInterval(() => pushButtons(false), 300);
window.api.onButtonsHello(() => pushButtons(true));
window.api.onButtonsPress((i) => { const b = showButtons().items[i]; if (b) { log(`Button: ${b.label}`, 'in'); runAction(b); setTimeout(() => pushButtons(true), 50); } });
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
  const s = state.settings;
  const sh = state.show.settings;
  const ips = info.ips.map((i) => `<code>${esc(i.address)}</code> (${esc(i.name)})`).join(', ') || 'no network';
  openModal(`
    <h2>Settings & outputs</h2>
    <h4>This computer</h4>
    <div class="field"><label>Audio outputs (names belong to the show; the device and channels are set on each computer)</label><div id="setAudioOuts"></div><button id="setAudioAdd">+ Add output</button>
    <div class="help">Each audio or video cue picks one of these. E.g. <i>Main</i> → TF USB 1–2, <i>Video sound</i> → 3–4, <i>MC sting</i> → 5 (mono). Channel pairs beyond 1–2 need a multichannel interface.</div></div>
    <div class="field"><label>Video / slide screens (video cues choose which of these they go to)</label><div id="setScreens"></div></div>
    <div class="check"><input type="checkbox" id="setBackup" ${s.backupMode ? 'checked' : ''}><label for="setBackup"><b>Backup machine</b> – play audio and video but never send OSC (so the Hog only gets cues from the main machine)</label></div>
    <div class="row2">
      <div class="field"><label>OSC in port (Companion → ShowCue)</label><input id="setOscPort" type="number" value="${s.oscInPort}"></div>
      <div class="field"><label>&nbsp;</label><div class="check"><input type="checkbox" id="setOscOn" ${s.oscInEnabled ? 'checked' : ''}><label for="setOscOn">Listen for OSC commands</label></div></div>
    </div>
    <div class="help">This computer’s address: ${ips}. In Companion, add a <b>Generic OSC</b> connection to that address and port. <span class="link" id="setOscHelp">List of commands</span></div>
    <h4>This show</h4>
    <div class="field"><label>Show title</label><input id="setTitle" value="${esc(state.show.title)}"></div>
    <div class="row2">
      <div class="field"><label>GO double-press guard (s)</label><input id="setGuard" type="number" step="0.1" value="${sh.goGuard}"></div>
      <div class="field"><label>Panic fade (s)</label><input id="setPanic" type="number" step="0.1" value="${sh.panicFade}"></div>
    </div>
    <div class="field"><label>OSC destinations (name · IP address · port)</label><div id="destList"></div><button id="destAdd">+ Add destination</button>
      <div class="help">Hog 4 PC: turn on OSC input in Setup › Network (or Control Panel › Network), set the port (7001 here), and put the Hog PC’s IP address above.</div></div>
    <div id="setLighting"></div>
    <div class="modal-actions"><button class="primary" id="setDone">Done</button></div>`, (root) => {
    LightUI.settingsSection($('#setLighting', root));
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
    $('#setAudioAdd', root).onclick = () => { showAudioOutputs().push({ id: newId(), name: 'Output ' + (showAudioOutputs().length + 1) }); markDirty(); applyAudioMap(); renderAudioOuts(); };
    const outs = videoOutputs();
    const sc = $('#setScreens', root);
    const saveOuts = () => applySettings({ videoOutputs: outs, videoDisplayId: outs[0].displayId });
    outs.forEach((o, i) => {
      const n = i + 1;
      const row = el(`<div class="screen-row"><input type="checkbox" title="Use this screen"><span class="snum">${n}</span><input class="sname" placeholder="Name"><select class="sdisp"><option value="">Choose a display…</option>${displays.map((d) => `<option value="${d.id}">${esc(d.label)}</option>`).join('')}</select><button>Open</button><button>Close</button><button>Identify</button></div>`);
      const [en, , nm, disp, openB, closeB, idB] = row.children;
      en.checked = o.enabled !== false; nm.value = o.name || `Screen ${n}`; disp.value = o.displayId ? String(o.displayId) : '';
      en.onchange = () => { o.enabled = en.checked; saveOuts(); };
      nm.oninput = () => { o.name = nm.value; saveOuts(); };
      disp.onchange = () => { o.displayId = disp.value || null; saveOuts(); };
      openB.onclick = async () => { await saveOuts(); await openOutput(n); };
      closeB.onclick = () => window.api.closeOutput(n);
      idB.onclick = async () => { await ensureOutput([n]); window.api.outputCmd({ op: 'ident', on: true, screen: n, names: outs.map((x) => x.name) }); setTimeout(() => window.api.outputCmd({ op: 'ident', on: false, screen: n }), 4000); };
      sc.appendChild(row);
    });
    $('#setBackup', root).onchange = (e) => applySettings({ backupMode: e.target.checked });
    $('#setOscPort', root).onchange = (e) => applySettings({ oscInPort: Number(e.target.value) || 53000 });
    $('#setOscOn', root).onchange = (e) => applySettings({ oscInEnabled: e.target.checked });
    $('#setTitle', root).oninput = (e) => { state.show.title = e.target.value; markDirty(); };
    $('#setGuard', root).oninput = (e) => { sh.goGuard = Number(e.target.value) || 0; markDirty(); };
    $('#setPanic', root).oninput = (e) => { sh.panicFade = Number(e.target.value) || 0; markDirty(); };
    $('#setOscHelp', root).onclick = oscHelp;
    $('#setDone', root).onclick = () => { closeModal(); renderAll(); };
  });
}

async function applySettings(patch) {
  state.settings = await window.api.setSettings(patch);
  if ('audioMap' in patch || 'audioDeviceId' in patch) { applyAudioMap(); window.api.outputCmd({ op: 'sink', sinkId: state.settings.audioDeviceId }); log('Audio outputs updated'); }
  if ('backupMode' in patch) log(state.settings.backupMode ? 'Backup mode ON – OSC will not be sent' : 'Backup mode off – OSC will be sent', 'err');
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
    <tr><td><code>/action/clear-audio</code> · <code>/action/clear-video</code> · <code>/action/clear-all</code></td><td>Clear audio, video & slides, or both (optional fade in seconds as an argument)</td></tr>
    <tr><td><code>/action/blackout</code> (toggle) · <code>/action/blackout/on</code> · <code>/action/blackout/off</code></td><td>Lighting blackout</td></tr>
    <tr><td><code>/action/release-lights</code> · <code>/action/dmx/on</code> · <code>/action/dmx/off</code></td><td>Release lighting to defaults; DMX output on/off</td></tr>
  </table>
  <div class="help" style="margin-top:10px">QLab-style addresses that start with <code>/workspace/…</code> also work, so most QLab Companion buttons can be pointed here.</div>
  <div class="modal-actions"><button class="primary" id="ohDone">Close</button></div>`, (root) => { $('#ohDone', root).onclick = closeModal; });
}

// ---------------- relink ----------------
const tokens = (s) => String(s || '').toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-z0-9]+/).filter((t) => t && (t.length > 1 || /\d/.test(t)));
async function relinkMedia() {
  if (state.mode === 'show') return;
  const missing = [];
  walk(state.show.cues, (c, parent) => { if (state.missing.has(c.id) && !c.playlist) missing.push({ c, parent }); });
  if (!missing.length) { alert('No missing media files.'); return; }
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
function setMode(m) {
  state.mode = m;
  document.body.classList.toggle('mode-show', m === 'show');
  document.body.classList.toggle('mode-edit', m === 'edit');
  $('#btnMode').textContent = m === 'show' ? 'SHOW MODE' : 'Edit mode';
  renderList();
  if (m === 'edit') Timeline.setOwnerFromSelection();
  Timeline.requestDraw();
}
$('#btnMode').onclick = () => setMode(state.mode === 'show' ? 'edit' : 'show');
$('#btnSettings').onclick = openSettings;

// ---------------- keyboard ----------------
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = ['input', 'textarea', 'select'].includes(tag) && e.target.type !== 'checkbox' && e.target.type !== 'range';
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape') { if (modalOpen()) { closeModal(); return; } if (typing) { e.target.blur(); return; } e.preventDefault(); panic(); return; }
  if (modalOpen()) return;
  if (e.code === 'Space' && (!typing || state.mode === 'show')) { e.preventDefault(); if (!e.repeat) go(); return; }
  if (typing) return;
  if (mod && e.key === '.') { e.preventDefault(); stopAll(); return; }
  if (!mod && LightUI.handleKey(e)) { e.preventDefault(); return; }
  if (LightUI.tab !== 'cues') return;
  if (!mod && Timeline.handleKey(e)) { e.preventDefault(); return; }
  if (e.key === 'ArrowDown' && e.altKey) { e.preventDefault(); moveCue(1); return; }
  if (e.key === 'ArrowUp' && e.altKey) { e.preventDefault(); moveCue(-1); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); state.mode === 'show' ? setPlayhead(state.playhead + 1) : moveSelection(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); state.mode === 'show' ? setPlayhead(state.playhead - 1) : moveSelection(-1); return; }
  if ((e.key === 'Backspace' || e.key === 'Delete') && mod) { e.preventDefault(); deleteCue(); return; }
  if (e.key.toLowerCase() === 'p' && !mod) { log(engine.togglePause() ? 'Paused all' : 'Resumed all'); return; }
});

// ---------------- menu & external commands ----------------
async function cmdOpen() {
  if (state.dirty && !confirm('Discard unsaved changes to this show?')) return;
  const r = await window.api.openShow();
  if (r) loadShow(r.data, r.path);
}
async function openPath(p) {
  if (state.dirty && !confirm('Discard unsaved changes to this show?')) return;
  const r = await window.api.openShowPath(p);
  if (r && !r.error) loadShow(r.data, r.path); else if (r) alert('Could not open show: ' + r.error);
}
window.api.onMenu(async (cmd) => {
  switch (cmd) {
    case 'new': if (!state.dirty || confirm('Discard unsaved changes?')) { loadShow(defaultShow(), null); } break;
    case 'open': cmdOpen(); break;
    case 'save': save(false); break;
    case 'save-as': save(true); break;
    case 'save-then-quit': if (await save(false)) window.api.quitAfterSave(); break;
    case 'relink': relinkMedia(); break;
    case 'duplicate': duplicateCue(); break;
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

window.api.onOscIn(({ address, args, from }) => {
  let a = address.replace(/^\/workspace\/[^/]+/, '');
  log(`OSC in ${address} ${args.join(' ')} (${from})`, 'in');
  const m = /^\/cue\/([^/]+)\/(\w+)$/.exec(a);
  const act = /^\/action\/([a-z-]+)(?:\/(on|off))?$/.exec(a);
  const bm = /^\/button\/(\d+)$/.exec(a);
  if (bm) { const b = showButtons().items[Number(bm[1]) - 1]; if (b) runAction(b); else log(`No button ${bm[1]}`, 'err'); return; }
  if (act) {
    const name = act[1], onoff = act[2];
    if (name === 'blackout' && onoff) { lighting.blackout = onoff === 'on'; return; }
    if (name === 'dmx' && onoff) { applySettings({ dmxEnabled: onoff === 'on' }); return; }
    if (ACTIONS.some(([v]) => v === name)) runAction({ action: name, fade: Number(args[0]) || 0 });
    else log(`Unknown action ${name}`, 'err');
    return;
  }
  if (a === '/go') go();
  else if (a === '/panic') panic();
  else if (a === '/stop' || a === '/hardStop') stopAll();
  else if (a === '/pause') { if (!engine.paused) engine.togglePause(); }
  else if (a === '/resume') { if (engine.paused) engine.togglePause(); }
  else if (a === '/togglepause' || a === '/togglePause') engine.togglePause();
  else if (a === '/playhead/next' || a === '/select/next') setPlayhead(state.playhead + 1);
  else if (a === '/playhead/previous' || a === '/select/previous') setPlayhead(state.playhead - 1);
  else if (a.startsWith('/playhead/') || a.startsWith('/select/')) {
    const n = decodeURIComponent(a.split('/')[2]).toLowerCase();
    const idx = state.show.cues.findIndex((c) => String(c.number).toLowerCase() === n);
    if (idx >= 0) setPlayhead(idx); else log(`No cue numbered ${n}`, 'err');
  } else if (m) {
    const num = decodeURIComponent(m[1]);
    if (m[2] === 'start') fireByNumber(num, false);
    else if (m[2] === 'go') fireByNumber(num, true);
    else if (m[2] === 'stop' || m[2] === 'hardStop') { const t = engine.instancesFor(num); t.forEach((i) => { i.cancelled = true; i.stop(m[2] === 'stop' ? 0.5 : 0); }); }
    else if (m[2] === 'panic') { engine.instancesFor(num).forEach((i) => { i.cancelled = true; i.stop(1.5); }); }
  } else log(`Unknown OSC command ${address}`, 'err');
});

// ---------------- start-up ----------------
(async function init() {
  state.settings = await window.api.getSettings();
  const info = await window.api.appInfo();
  state.oscIn = info.oscIn;
  videoOutputs();
  state.show = defaultShow();
  applyAudioMap();
  LightingEngine.ensureLighting(state.show);
  resetHistory();
  Timeline.init();
  LightUI.init();
  lighting.rebuild();
  renderAll();
  const pending = await window.api.pendingShow();
  const p = pending || state.settings.lastShowPath;
  if (p) {
    const r = await window.api.openShowPath(p);
    if (r && !r.error) await loadShow(r.data, r.path);
  }
  // open the video output automatically if a second screen was chosen before and is connected
  const displays = await window.api.listDisplays();
  for (const [i, o] of videoOutputs().entries()) {
    if (o.enabled !== false && o.displayId && displays.some((d) => String(d.id) === String(o.displayId) && !d.primary)) await openOutput(i + 1);
  }
  if (state.settings.backupMode) log('Backup mode is ON – this machine will not send OSC', 'err');
})();
