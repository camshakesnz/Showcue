'use strict';
const { app, BrowserWindow, ipcMain, dialog, protocol, screen, Menu, powerSaveBlocker, powerMonitor, session, shell, nativeImage, clipboard } = require('electron');
const path = require('path');
const APP_ICON = path.join(__dirname, 'icon.png'); // window / taskbar icon (Windows, Linux)
const fs = require('fs');
const os = require('os');
const dgram = require('dgram');
const { Readable } = require('stream');
const osc = require('./osc');
const { DmxOutput, interfaces: netInterfaces } = require('./dmx');
const { readZipEntry } = require('./unzip');
const showfiles = require('./showfiles');
const media = require('./media');
const { AppLog } = require('./applog');
const { Link } = require('./link');
const decklink = require('./decklink');
const { ControlApi } = require('./controlapi');
const { McpServer, newToken: newClaudeToken } = require('./mcpserver');
const { EditLink } = require('./editlink');
const { StageDisplay } = require('./stagedisplay');
const { execFile } = require('child_process');
const dmx = new DmxOutput();

// Keep timers, audio and video running at full speed even when a window is
// hidden, covered or in the background – a show must never be throttled.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const SCHEME = 'showcue';
if (process.env.SHOWCUE_USERDATA) app.setPath('userData', process.env.SHOWCUE_USERDATA);
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let mainWin = null;
const outWins = new Map(); // screen number (1-3) -> BrowserWindow
let btnWin = null;
let isDirty = false;
let pendingOpenPath = null;
let appState = { mode: 'edit', running: false, showPath: null };
let applog = null, recovery = null, templates = null, link = null, control = null, claude = null, editLink = null;
let crashedLastTime = false, rendererRestarts = 0, sleepBlocker = null;
const lockFile = () => path.join(app.getPath('userData'), 'running.lock');
const logLine = (s) => { if (applog) applog.write(s); };
let oscIn = null;
let oscInStatus = { port: null, ok: false, error: null };
const oscOut = dgram.createSocket('udp4');
oscOut.on('error', () => {});
try { oscOut.bind(() => { try { oscOut.setBroadcast(true); } catch (e) {} }); } catch (e) {}

// ---------- settings (per machine, not in the show file) ----------
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const defaultSettings = {
  audioDeviceId: 'default',
  audioDeviceLabel: 'System default',
  videoDisplayId: null,
  oscInPort: 53000,
  oscInEnabled: true,
  backupMode: false,
  dmxEnabled: false,
  dmxIface: '',
  lastShowPath: null,
  recent: [],
  autosaveMinutes: 1,
  linkPort: 53010,
  linkPeers: '',
  linkAutoTakeover: false,
  linkCorrect: true,
  feedback: [],
  defaultTemplate: '',
  controlPort: 53001,
  controlEnabled: true,
  stageEnabled: false,
  stagePort: 53080,
  stagePictures: true,
  stageWindowDisplay: null,
  claudeEnabled: false,
  claudePort: 53020,
  claudeToken: '',
  editHostEnabled: false,
  editStation: false,
  editMainHost: '',
  editPort: 53030,
  editAllow: ''
};
function loadSettings() {
  try { return { ...defaultSettings, ...JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) }; }
  catch (e) { return { ...defaultSettings }; }
}
let settings = null;
function saveSettings() {
  try { fs.mkdirSync(path.dirname(settingsPath()), { recursive: true }); fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2)); } catch (e) {}
}

// ---------- media protocol (with byte ranges so seeking works) ----------
const MIME = {
  '.wav': 'audio/wav', '.wave': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json'
};
const mimeFor = (p) => MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';

function serveFile(filePath, request) {
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) { return new Response('Not found', { status: 404 }); }
  if (!stat.isFile()) return new Response('Not found', { status: 404 });
  const headers = { 'Content-Type': mimeFor(filePath), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const range = request.headers.get('range');
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m && (m[1] || m[2])) {
    let start, end;
    if (m[1] === '') { start = Math.max(0, stat.size - parseInt(m[2], 10)); end = stat.size - 1; }
    else { start = parseInt(m[1], 10); end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1; }
    if (start >= stat.size || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${stat.size}` } });
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    headers['Content-Length'] = String(end - start + 1);
    return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })), { status: 206, headers });
  }
  headers['Content-Length'] = String(stat.size);
  return new Response(Readable.toWeb(fs.createReadStream(filePath)), { status: 200, headers });
}

function registerProtocol() {
  const uiRoot = path.join(__dirname, 'renderer');
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.pathname === '/media') {
      const p = url.searchParams.get('p');
      return serveFile(p, request);
    }
    if (url.pathname.startsWith('/ui/')) {
      const rel = decodeURIComponent(url.pathname.slice(4));
      const full = path.normalize(path.join(uiRoot, rel));
      if (!full.startsWith(uiRoot)) return new Response('Forbidden', { status: 403 });
      return serveFile(full, request);
    }
    return new Response('Not found', { status: 404 });
  });
}

// ---------- OSC in (Companion etc.) ----------
function startOscIn() {
  if (oscIn) { try { oscIn.close(); } catch (e) {} oscIn = null; }
  oscInStatus = { port: settings.oscInPort, ok: false, error: null };
  if (!settings.oscInEnabled) { oscInStatus.error = 'disabled'; sendStatus(); return; }
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('message', (msg, rinfo) => {
    try {
      for (const m of osc.decode(msg)) {
        if (mainWin) mainWin.webContents.send('osc:in', { address: m.address, args: m.args, from: rinfo.address });
      }
    } catch (e) {}
  });
  sock.on('error', (err) => { oscInStatus.ok = false; oscInStatus.error = err.code || String(err); sendStatus(); });
  sock.on('listening', () => { oscInStatus.ok = true; oscInStatus.error = null; sendStatus(); });
  try { sock.bind(settings.oscInPort); } catch (e) { oscInStatus.error = String(e); }
  oscIn = sock;
}
function sendStatus() {
  if (mainWin) mainWin.webContents.send('status:oscIn', oscInStatus);
}

// a small JPEG of an output window (monitor, stage display)
async function grabScreen(w, width) {
  try {
    const img = await w.webContents.capturePage(undefined, { stayHidden: true });
    if (img.isEmpty()) return null;
    return img.resize({ width: Math.max(80, Math.min(640, width || 240)), quality: 'good' }).toJPEG(70);
  } catch (err) { return null; }
}
let stage = null, stageWin = null;
function startStage() {
  stage.start(Number(settings.stagePort) || 53080, !!settings.stageEnabled, { pictures: settings.stagePictures !== false });
  if (stageWin && !stageWin.isDestroyed() && settings.stageEnabled) setTimeout(() => { if (stageWin && !stageWin.isDestroyed()) stageWin.loadURL(`http://127.0.0.1:${Number(settings.stagePort) || 53080}/`); }, 300);
}
// the stage display full screen on a display attached to this computer (null closes it)
function openStageWindow(displayId) {
  if (stageWin && !stageWin.isDestroyed()) { stageWin.destroy(); }
  stageWin = null;
  settings.stageWindowDisplay = displayId || null; saveSettings();
  if (!displayId) return;
  const d = screen.getAllDisplays().find((x) => String(x.id) === String(displayId));
  if (!d) { logLine('Stage display: that display is not connected'); return; }
  stageWin = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, frame: false, backgroundColor: '#000000', show: false, title: 'ShowCue stage display', webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  stageWin.setMenuBarVisibility(false);
  stageWin.once('ready-to-show', () => { if (stageWin) { stageWin.showInactive(); if (process.platform !== 'linux') stageWin.setFullScreen(true); } });
  stageWin.on('closed', () => { stageWin = null; });
  stageWin.loadURL(`http://127.0.0.1:${Number(settings.stagePort) || 53080}/`);
  logLine(`Stage display window on ${d.label || 'display ' + d.id}`);
}

function localIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  }
  return out;
}

let dmxPrimed = false;
function applyDmxSettings() {
  // ask macOS for Local Network permission at launch rather than mid-show
  if (!dmxPrimed && process.platform === 'darwin' && !process.env.SHOWCUE_TEST) { dmxPrimed = true; setTimeout(() => dmx.primePermission(), 1500); }
  dmx.configure({ enabled: settings.dmxEnabled, blocked: settings.backupMode || settings.editStation, iface: settings.dmxIface || '', sourceName: `ShowCue (${os.hostname()})` });
}

// ---------- windows ----------
function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1100, minHeight: 680,
    backgroundColor: '#14161a', title: 'ShowCue', icon: APP_ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  mainWin.loadURL(`${SCHEME}://local/ui/index.html`);
  if (process.env.SHOWCUE_SNAPSHOT) {
    // test hook: SHOWCUE_SNAPSHOT=dir  SHOWCUE_SNAPSHOT_JS=<js to run first>
    setTimeout(async () => {
      try {
        if (process.env.SHOWCUE_SNAPSHOT_JS) await mainWin.webContents.executeJavaScript(process.env.SHOWCUE_SNAPSHOT_JS);
        for (const [name, js] of JSON.parse(process.env.SHOWCUE_SNAPSHOT_STEPS || '[]')) {
          await mainWin.webContents.executeJavaScript(js);
          await new Promise((r) => setTimeout(r, 1200));
          fs.writeFileSync(path.join(process.env.SHOWCUE_SNAPSHOT, name + '.png'), (await mainWin.webContents.capturePage()).toPNG());
        }
        await new Promise((r) => setTimeout(r, 2500));
        fs.writeFileSync(path.join(process.env.SHOWCUE_SNAPSHOT, 'main.png'), (await mainWin.webContents.capturePage()).toPNG());
        if (btnWin) fs.writeFileSync(path.join(process.env.SHOWCUE_SNAPSHOT, 'buttons.png'), (await btnWin.webContents.capturePage()).toPNG());
        const ad = decklink._addon();
        if (process.env.SHOWCUE_DECKLINK_MOCK && ad) for (let h = 1; h < 10; h++) { const o = ad._last(h); if (o && o.last) fs.writeFileSync(path.join(process.env.SHOWCUE_SNAPSHOT, `decklink${h}.png`), nativeImage.createFromBitmap(o.last, { width: o.w, height: o.h }).toPNG()); }
        for (const [n, w] of outWins) fs.writeFileSync(path.join(process.env.SHOWCUE_SNAPSHOT, `output${n}.png`), (await w.webContents.capturePage()).toPNG());
      } catch (e) { console.log('snapshot failed', e); }
      app.exit(0);
    }, 5000);
  }
  if (process.env.SHOWCUE_DEBUG) {
    mainWin.webContents.on('console-message', (e, level, message, line, source) => console.log(`[renderer:${level}] ${message} (${source}:${line})`));
  }
  mainWin.webContents.on('render-process-gone', (e, d) => {
    logLine(`MAIN WINDOW renderer gone: ${d.reason} (${d.exitCode})`);
    if (d.reason === 'clean-exit' || !mainWin) return;
    rendererRestarts++;
    setTimeout(() => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.reload(); }, 300);
  });
  // Text boxes and selected text get the usual Cut / Copy / Paste menu. Everything else that has a
  // menu (cues, lists, timeline, log…) is handled in the window, which then cancels this one.
  mainWin.webContents.on('context-menu', (e, p) => {
    let tpl = null;
    if (p.isEditable) tpl = [{ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' }];
    else if (p.selectionText && p.selectionText.trim()) tpl = [{ role: 'copy' }, { role: 'selectAll' }];
    if (tpl) Menu.buildFromTemplate(tpl).popup({ window: mainWin });
  });
  mainWin.webContents.on('unresponsive', () => logLine('MAIN WINDOW unresponsive'));
  mainWin.webContents.on('responsive', () => logLine('MAIN WINDOW responsive again'));
  // Reloading the page would stop the show, so Cmd+R / F5 are caught here.
  mainWin.webContents.on('before-input-event', (e, input) => {
    const k = (input.key || '').toLowerCase();
    if (input.type === 'keyDown' && (((input.meta || input.control) && k === 'r') || k === 'f5')) e.preventDefault();
  });
  mainWin.on('close', (e) => {
    if (appState.running || appState.mode === 'show') {
      const r = dialog.showMessageBoxSync(mainWin, { type: 'warning', buttons: ['Keep running', 'Quit'], defaultId: 0, cancelId: 0, message: appState.running ? 'Cues are running. Quit ShowCue anyway?' : 'ShowCue is in Show mode. Quit anyway?' });
      if (r === 0) { e.preventDefault(); return; }
      appState.running = false; appState.mode = 'edit';
    }
    if (isDirty) {
      const r = dialog.showMessageBoxSync(mainWin, { type: 'warning', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2, message: 'Save changes to this show before closing?' });
      if (r === 2) { e.preventDefault(); return; }
      if (r === 0) { e.preventDefault(); mainWin.webContents.send('menu', 'save-then-quit'); return; }
      if (r === 1 && recovery) recovery.clear(appState.showPath);
    }
  });
  mainWin.on('closed', () => { mainWin = null; for (const w of outWins.values()) w.close(); if (stageWin && !stageWin.isDestroyed()) stageWin.destroy(); });
}

function findDisplay(id) {
  const all = screen.getAllDisplays();
  return all.find((d) => String(d.id) === String(id)) || null;
}

function openDeckLinkOutput(screenNo, cfg) {
  const old = outWins.get(screenNo);
  if (old) { old.removeAllListeners('closed'); old.close(); outWins.delete(screenNo); }
  decklink.closeScreen(screenNo);
  let res;
  try {
    res = decklink.openScreen(screenNo, cfg, {
      preload: path.join(__dirname, 'preload.js'),
      url: `${SCHEME}://local/ui/output.html?screen=${screenNo}&decklink=1`,
      log: logLine,
      onClosed: () => { if (outWins.get(screenNo) === res.win) outWins.delete(screenNo); if (mainWin) mainWin.webContents.send('output:closed', screenNo); }
    });
  } catch (err) {
    logLine(`DeckLink screen ${screenNo} failed: ${err.message}`);
    return { screen: screenNo, error: String(err.message || err) };
  }
  outWins.set(screenNo, res.win);
  const i = res.info;
  return { screen: screenNo, id: 'decklink', decklink: true, label: `${cfg.name || 'DeckLink'} – ${cfg.modeName || cfg.mode} (${i.width}×${i.height}, ${i.pixelFormat})`, primary: false };
}

function openOutput(screenNo, displayId, dl) {
  screenNo = Number(screenNo) || 1;
  if (dl && dl.id && dl.mode) return openDeckLinkOutput(screenNo, dl);
  decklink.closeScreen(screenNo);
  const prim = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((x) => x.id !== prim.id);
  const d = findDisplay(displayId) || others[screenNo - 1] || others[0] || prim;
  const isPrimary = d.id === prim.id;
  const old = outWins.get(screenNo);
  if (old) { old.removeAllListeners('closed'); old.close(); outWins.delete(screenNo); }
  const win = new BrowserWindow({
    x: d.bounds.x + (isPrimary ? 40 * screenNo : 0), y: d.bounds.y + (isPrimary ? 40 * screenNo : 0),
    width: isPrimary ? 960 : d.bounds.width, height: isPrimary ? 540 : d.bounds.height,
    frame: isPrimary, backgroundColor: '#000000', title: `ShowCue Output ${screenNo}`, show: false,
    fullscreen: !isPrimary, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  win.setMenuBarVisibility(false);
  win.loadURL(`${SCHEME}://local/ui/output.html?screen=${screenNo}`);
  win.once('ready-to-show', () => { win.showInactive(); if (!isPrimary) win.setFullScreen(true); if (mainWin) mainWin.focus(); });
  win.on('closed', () => { if (outWins.get(screenNo) === win) outWins.delete(screenNo); if (mainWin) mainWin.webContents.send('output:closed', screenNo); });
  win.webContents.on('render-process-gone', (e, det) => {
    logLine(`SCREEN ${screenNo} renderer gone: ${det.reason}`);
    if (det.reason === 'clean-exit') return;
    setTimeout(() => { try { if (!win.isDestroyed()) win.webContents.reload(); } catch (err) {} if (mainWin) mainWin.webContents.send('output:restarted', screenNo); }, 300);
  });
  outWins.set(screenNo, win);
  outTarget.set(screenNo, { wantId: displayId ? String(displayId) : null, actualId: String(d.id), fallback: isPrimary, lost: false });
  return { screen: screenNo, id: d.id, label: d.label || `${d.bounds.width}×${d.bounds.height}`, primary: isPrimary };
}

// ---------- displays unplugged / plugged back in ----------
// A full-screen output whose display disappears is hidden (instead of landing on top of the
// operator's screen) and put back, still playing, when that display returns.
const outTarget = new Map(); // screen number -> { wantId, actualId, fallback, lost }
function onDisplayRemoved(old) {
  for (const [n, w] of outWins) {
    const t = outTarget.get(n);
    if (!t || t.lost || decklink.isOpen(n) || w.isDestroyed() || t.actualId !== String(old.id)) continue;
    t.lost = true;
    try { if (w.isFullScreen()) w.setFullScreen(false); w.hide(); } catch (e) {}
    logLine(`Screen ${n}: display ${old.id} disconnected – output hidden`);
    if (mainWin) mainWin.webContents.send('output:display', { screen: n, lost: true });
  }
}
function onDisplayAdded(nd) {
  const id = String(nd.id);
  const used = new Set([...outTarget.entries()].filter(([n, t]) => !t.lost && !t.fallback && outWins.has(n)).map(([, t]) => t.actualId));
  const lost = [...outTarget.entries()].filter(([n, t]) => t.lost && outWins.has(n));
  for (const [n, t] of outTarget) {
    const w = outWins.get(n);
    if (!w || w.isDestroyed()) continue;
    const mine = t.wantId === id || t.actualId === id;
    // same display back (or, if exactly one screen is missing, the new display takes its place)
    const takeOver = t.lost && !mine && lost.length === 1 && !used.has(id) && nd.id !== screen.getPrimaryDisplay().id;
    if (t.lost && (mine || takeOver)) {
      t.lost = false; t.actualId = id;
      try { w.setBounds(nd.bounds); w.showInactive(); setTimeout(() => { if (!w.isDestroyed()) { w.setBounds(nd.bounds); w.setFullScreen(true); } }, 250); } catch (e) {}
      logLine(`Screen ${n}: display ${id} back – output restored`);
      if (mainWin) { mainWin.webContents.send('output:display', { screen: n, lost: false, label: nd.label || `${nd.bounds.width}×${nd.bounds.height}` }); mainWin.focus(); }
    } else if (t.fallback && t.wantId === id && mainWin) {
      // the screen was opened as a window because its display was missing – reopen it properly
      mainWin.webContents.send('output:display', { screen: n, lost: false, reopen: true, label: nd.label });
    }
  }
}
function onDisplayMetrics(d) {
  for (const [n, t] of outTarget) {
    const w = outWins.get(n);
    if (w && !w.isDestroyed() && !t.lost && !t.fallback && t.actualId === String(d.id)) { try { w.setBounds(d.bounds); } catch (e) {} }
  }
}

function openButtons() {
  if (btnWin) { btnWin.show(); btnWin.focus(); return; }
  const b = settings.buttonsBounds || {};
  btnWin = new BrowserWindow({
    width: b.width || 520, height: b.height || 360, x: b.x, y: b.y, minWidth: 240, minHeight: 160,
    title: 'ShowCue Buttons', icon: APP_ICON, backgroundColor: '#14161a', alwaysOnTop: settings.buttonsOnTop !== false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, backgroundThrottling: false }
  });
  btnWin.setMenuBarVisibility(false);
  btnWin.loadURL(`${SCHEME}://local/ui/buttons.html`);
  const keep = () => { if (btnWin) { settings.buttonsBounds = btnWin.getBounds(); saveSettings(); } };
  btnWin.on('moved', keep); btnWin.on('resized', keep);
  btnWin.on('closed', () => { btnWin = null; });
}

// ---------- menu ----------
function buildMenu() {
  const send = (cmd) => () => mainWin && mainWin.webContents.send('menu', cmd);
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New Show', accelerator: 'CmdOrCtrl+N', click: send('new') },
      { label: 'Open Show…', accelerator: 'CmdOrCtrl+O', click: send('open') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-as') },
      { type: 'separator' },
      { label: 'New Show from Template…', click: send('template-new') },
      { label: 'Save as Template…', click: send('template-save') },
      { type: 'separator' },
      { label: 'Export Show Bundle (show + all media)…', click: send('bundle') },
      { label: 'Restore from Backup…', click: send('backups') },
      { label: 'Recover Unsaved Changes…', click: send('recover') },
      { type: 'separator' },
      { label: 'Find Missing Media in Folder…', click: send('relink') },
      { label: 'Check & Convert Media…', click: send('media-check') },
      { label: 'Show Log Folder', click: () => shell.openPath(path.join(app.getPath('userData'), 'Logs')) },
      ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }])
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') }, { label: 'Redo', accelerator: process.platform === 'darwin' ? 'Shift+Cmd+Z' : 'Ctrl+Y', click: send('redo') }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' },
      { label: 'Duplicate Cue', accelerator: 'CmdOrCtrl+D', click: send('duplicate') },
      { label: 'Duplicate as Linked Cue', accelerator: 'CmdOrCtrl+Shift+D', click: send('duplicate-linked') },
      { label: 'Paste as Linked Cue', click: send('paste-linked') },
      { label: 'Edit / Show Mode', accelerator: 'CmdOrCtrl+E', click: send('toggle-mode') }
    ] },
    { label: 'Show', submenu: [
      { label: 'Pre-show Check…', accelerator: 'CmdOrCtrl+K', click: send('preshow') },
      { label: 'Settings & Outputs…', accelerator: 'CmdOrCtrl+,', click: send('settings') },
      { label: 'New Cue List', click: send('list-new') },
      { label: 'Cue Library…', accelerator: 'CmdOrCtrl+L', click: send('cue-library') },
      { type: 'separator' },
      { label: 'Set Standby to Selected Cue   (Return)', click: send('standby-selected') },
      { label: 'Standby Next   (])', click: send('standby-next') },
      { label: 'Standby Previous   ([)', click: send('standby-prev') },
      { label: 'Standby Follows Selection (on / off)', click: send('standby-follow') },
      { type: 'separator' },
      { label: 'Open Video Output', accelerator: 'CmdOrCtrl+Shift+O', click: send('open-output') },
      { label: 'Button Panel', accelerator: 'CmdOrCtrl+B', click: () => openButtons() },
      { label: 'Edit Buttons…', click: send('edit-buttons') },
      { type: 'separator' },
      { label: 'Companion / OSC Commands…', click: send('help-osc') }
    ] },
    { label: 'View', submenu: [{ label: 'Reload Window (stops the show)', click: () => { if (mainWin && dialog.showMessageBoxSync(mainWin, { type: 'warning', buttons: ['Cancel', 'Reload'], defaultId: 0, cancelId: 0, message: 'Reloading stops everything that is playing. Reload?' }) === 1) mainWin.webContents.reload(); } }, { role: 'toggleDevTools' }, { type: 'separator' }, { label: 'Reset Panel Sizes', click: send('layout-reset') }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- Claude connection (MCP on 127.0.0.1) ----------
// Tool calls go to the main window, which answers reads and asks the operator to Commit/Reject edits.
const claudeCalls = new Map();
let claudeSeq = 0;
function startClaude() { if (claude) claude.start(Number(settings.claudePort) || 53020, !!settings.claudeEnabled, settings.claudeToken); }
function callClaudeTool(tool, args, client) {
  if (!mainWin || mainWin.isDestroyed()) return Promise.resolve({ text: 'ShowCue’s window isn’t open', isError: true });
  const id = ++claudeSeq;
  return new Promise((resolve) => {
    // edits can sit waiting for the operator; the window gives up on its own after 2 minutes
    const timer = setTimeout(() => { claudeCalls.delete(id); resolve({ text: 'ShowCue didn’t answer in time', isError: true }); }, 5 * 60 * 1000);
    claudeCalls.set(id, { resolve, timer });
    mainWin.webContents.send('claude:call', { id, tool, args, client });
  });
}
// how Claude Desktop starts the stdio bridge: ShowCue's own executable running as Node
function claudeBridge() {
  const script = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'src', 'mcp-stdio.js') : path.join(__dirname, 'mcp-stdio.js');
  return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

// ---------- edit station link ----------
// Requests from a station that the window answers (the show, hello) go through askWindow.
const winAsks = new Map();
let winAskSeq = 0;
function askWindow(what, data, ms = 15000) {
  if (!mainWin || mainWin.isDestroyed()) return Promise.resolve({ error: 'window not open' });
  const id = ++winAskSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { winAsks.delete(id); resolve({ error: 'no answer' }); }, ms);
    winAsks.set(id, { resolve, timer });
    mainWin.webContents.send('edit:ask', { id, what, data });
  });
}
function startEditLink() {
  if (!editLink) return;
  const role = settings.editStation ? 'station' : settings.editHostEnabled ? 'main' : 'off';
  editLink.configure({ role, port: Number(settings.editPort) || 53030, mainHost: settings.editMainHost, allow: String(settings.editAllow || '').split(/[\s,;]+/).filter(Boolean), name: os.hostname() });
}

// ---------- IPC ----------
const SHOW_FILTERS = [{ name: 'ShowCue Show', extensions: ['showcue', 'json'] }];
const MEDIA_EXT = ['wav', 'wave', 'mp3', 'm4a', 'aac', 'aif', 'aiff', 'flac', 'ogg', 'mp4', 'm4v', 'mov', 'webm', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

function readShow(p) {
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  settings.lastShowPath = p;
  settings.recent = [p, ...settings.recent.filter((x) => x !== p)].slice(0, 8);
  saveSettings();
  app.addRecentDocument && app.addRecentDocument(p);
  return { path: p, data };
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (e, patch) => {
    const before = { ...settings };
    settings = { ...settings, ...patch };
    saveSettings();
    if (before.oscInPort !== settings.oscInPort || before.oscInEnabled !== settings.oscInEnabled) startOscIn();
    if (before.controlPort !== settings.controlPort || before.controlEnabled !== settings.controlEnabled) control.start(Number(settings.controlPort) || 53001, settings.controlEnabled !== false);
    if (['editHostEnabled', 'editStation', 'editMainHost', 'editPort', 'editAllow'].some((k) => before[k] !== settings[k])) startEditLink();
    if (before.claudePort !== settings.claudePort || before.claudeEnabled !== settings.claudeEnabled || before.claudeToken !== settings.claudeToken) startClaude();
    if (before.stagePort !== settings.stagePort || before.stageEnabled !== settings.stageEnabled || before.stagePictures !== settings.stagePictures) startStage();
    applyDmxSettings();
    return settings;
  });
  ipcMain.handle('app:info', () => ({ platform: process.platform, version: app.getVersion(), ips: localIPs(), oscIn: oscInStatus, hostname: os.hostname(), crashedLastTime, rendererRestarts, ffmpeg: media.ffmpegPath() }));
  ipcMain.on('app:dirty', (e, v) => { isDirty = !!v; if (mainWin) mainWin.setDocumentEdited && mainWin.setDocumentEdited(isDirty); });
  ipcMain.on('app:title', (e, t) => { if (mainWin) mainWin.setTitle(t); });
  ipcMain.on('app:quit-after-save', () => { isDirty = false; if (mainWin) mainWin.close(); });

  ipcMain.handle('show:open', async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], filters: SHOW_FILTERS });
    if (r.canceled || !r.filePaths.length) return null;
    return readShow(r.filePaths[0]);
  });
  ipcMain.handle('show:openPath', (e, p) => { try { return readShow(p); } catch (err) { return { error: String(err.message || err) }; } });
  ipcMain.handle('show:pending', () => { const p = pendingOpenPath; pendingOpenPath = null; return p; });
  ipcMain.handle('show:save', async (e, { filePath, data, saveAs, auto, prevPath }) => {
    let p = filePath;
    if (!p || saveAs) {
      const r = await dialog.showSaveDialog(mainWin, { defaultPath: p || 'Untitled.showcue', filters: SHOW_FILTERS });
      if (r.canceled || !r.filePath) return null;
      p = r.filePath;
    }
    try { await showfiles.backupBefore(p, { auto }); } catch (err) { logLine('backup failed: ' + err.message); }
    try { await showfiles.writeAtomic(p, JSON.stringify(data, null, 2)); }
    catch (err) { logLine('SAVE FAILED ' + p + ': ' + err.message); return { error: String(err.message || err) }; }
    if (recovery) { recovery.clear(p); if (prevPath !== p) recovery.clear(prevPath); }
    logLine(`Saved ${p}${auto ? ' (autosave)' : ''}`);
    settings.lastShowPath = p;
    settings.recent = [p, ...settings.recent.filter((x) => x !== p)].slice(0, 8);
    saveSettings();
    return { path: p };
  });

  ipcMain.handle('show:readFile', async (e, p) => { try { return { data: JSON.parse(await fs.promises.readFile(p, 'utf8')) }; } catch (err) { return { error: String(err.message || err) }; } });
  ipcMain.handle('show:backups', (e, p) => showfiles.listBackups(p));
  ipcMain.handle('recovery:write', async (e, { originalPath, data }) => { try { await recovery.write(originalPath, data); return true; } catch (err) { return false; } });
  ipcMain.handle('recovery:clear', (e, p) => recovery.clear(p));
  ipcMain.handle('recovery:list', () => recovery.list());
  ipcMain.handle('templates:list', () => templates.list());
  ipcMain.handle('templates:save', (e, { name, data }) => templates.save(name, data));
  ipcMain.handle('templates:read', (e, name) => templates.read(name));
  ipcMain.handle('templates:remove', (e, name) => templates.remove(name));
  ipcMain.handle('show:bundle', async (e, data) => {
    const r = await dialog.showOpenDialog(mainWin, { title: 'Choose where to put the show bundle', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    try {
      let last = 0;
      const res = await showfiles.exportBundle(data, r.filePaths[0], (p) => { const now = Date.now(); if (now - last > 150 || p.done === p.total) { last = now; if (mainWin) mainWin.webContents.send('bundle:progress', p); } });
      logLine(`Exported bundle ${res.folder} (${res.files} files)`);
      return res;
    } catch (err) { return { error: String(err.message || err) }; }
  });
  ipcMain.handle('app:power', async (e, showPath) => {
    const out = { onBattery: powerMonitor.isOnBatteryPower ? powerMonitor.isOnBatteryPower() : false, sleepBlocked: sleepBlocker !== null && powerSaveBlocker.isStarted(sleepBlocker) };
    try { const sf = await fs.promises.statfs(showPath ? path.dirname(showPath) : app.getPath('home')); out.freeBytes = sf.bavail * sf.bsize; } catch (err) {}
    return out;
  });
  ipcMain.handle('net:ping', (e, host) => new Promise((resolve) => {
    if (!host) { resolve(false); return; }
    const args = process.platform === 'win32' ? ['-n', '1', '-w', '1000', host] : process.platform === 'darwin' ? ['-c', '1', '-t', '2', host] : ['-c', '1', '-W', '1', host];
    execFile('ping', args, { timeout: 4000, windowsHide: true }, (err) => resolve(!err));
  }));
  ipcMain.on('app:log', (e, lines) => { for (const l of lines) logLine(l); });
  ipcMain.on('app:state', (e, st) => { appState = { ...appState, ...st }; });
  // media checks & conversion
  ipcMain.handle('media:ffmpeg', () => media.ffmpegPath());
  ipcMain.handle('media:probe', async (e, file) => { const r = await media.probe(file); try { r.size = fs.statSync(file).size; } catch (err) {} return r; });
  const convJobs = new Map();
  ipcMain.handle('media:convert', async (e, { file, kind, info }) => {
    const job = media.convert(file, kind, info, (pct) => { if (mainWin) mainWin.webContents.send('media:progress', { file, pct }); });
    convJobs.set(file, job.id);
    const r = await job.promise;
    convJobs.delete(file);
    logLine(`Convert ${file}: ${r.ok ? 'ok → ' + r.out : r.error}`);
    return r;
  });
  ipcMain.on('media:cancel', (e, file) => { const id = convJobs.get(file); if (id) media.cancel(id); });
  // feedback to Companion etc. (sent even in backup mode – it's only status)
  ipcMain.on('osc:feedback', (e, msgs) => {
    for (const m of msgs) {
      try { oscOut.send(osc.encode(m.address, m.args || []), Number(m.port), m.host); } catch (err) {}
    }
  });
  // Companion module connection
  ipcMain.on('cmod:show', (e, show) => control.setShow(show));
  ipcMain.on('edit:reply', (e, r) => { const p = winAsks.get(r && r.id); if (p) { winAsks.delete(r.id); clearTimeout(p.timer); p.resolve(r.data || {}); } });
  ipcMain.handle('edit:status', () => editLink.status());
  ipcMain.handle('edit:req', (e, msg) => editLink.req(msg, { timeout: 60000 }));
  ipcMain.handle('edit:putFile', (e, { local, rel }) => editLink.putFile(local, rel));
  ipcMain.handle('edit:getFile', (e, { rel, dest }) => editLink.getFile(rel, dest));
  ipcMain.on('edit:notify', (e, obj) => editLink.notify(obj));
  ipcMain.on('claude:result', (e, r) => { const p = claudeCalls.get(r && r.id); if (p) { claudeCalls.delete(r.id); clearTimeout(p.timer); p.resolve(r); } });
  ipcMain.handle('claude:info', () => ({ ...claude.state(), token: settings.claudeToken, port: Number(settings.claudePort) || 53020, bridge: claudeBridge() }));
  ipcMain.handle('claude:newToken', () => { settings.claudeToken = newClaudeToken(); saveSettings(); startClaude(); return settings.claudeToken; });
  ipcMain.on('cmod:state', (e, values) => control.setState(values));
  ipcMain.handle('cmod:status', () => ({ ...control.status, clients: control.count() }));
  // main/backup link
  ipcMain.handle('link:configure', (e, cfg) => link.configure(cfg));
  ipcMain.on('link:send', (e, { msg, repeat }) => link.send(msg, repeat));
  ipcMain.on('link:setShow', (e, json) => link.setShow(json));
  ipcMain.handle('link:fetchShow', () => link.fetchShow());
  ipcMain.handle('link:status', () => link.status());

  ipcMain.handle('dialog:media', async (e, { multi }) => {
    const r = await dialog.showOpenDialog(mainWin, { properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: 'Media', extensions: MEDIA_EXT }, { name: 'All files', extensions: ['*'] }] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dialog:folder', async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('fs:exists', (e, paths) => paths.map((p) => { try { return !!p && fs.statSync(p).isFile(); } catch (err) { return false; } }));
  ipcMain.handle('media:scan', (e, folder) => {
    const out = [];
    const walk = (dir, depth) => {
      if (depth > 8 || out.length > 20000) return;
      let ents = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return; }
      for (const ent of ents) {
        if (ent.name.startsWith('.')) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full, depth + 1);
        else if (MEDIA_EXT.includes(path.extname(ent.name).slice(1).toLowerCase())) out.push(full);
      }
    };
    walk(folder, 0);
    return out;
  });
  ipcMain.handle('media:list-folder', (e, folder) => {
    try {
      const names = fs.readdirSync(folder).filter((n) => !n.startsWith('.') && ['wav', 'wave', 'mp3', 'm4a', 'aac', 'aif', 'aiff', 'flac', 'ogg'].includes(path.extname(n).slice(1).toLowerCase()));
      // a file converted by Check & Convert ("Song (ShowCue).wav") plays in place of its original
      const stem = (n) => n.slice(0, n.length - path.extname(n).length);
      const converted = new Set(names.filter((n) => / \(ShowCue\)$/.test(stem(n))).map((n) => stem(n).replace(/ \(ShowCue\)$/, '').toLowerCase()));
      return names.filter((n) => / \(ShowCue\)$/.test(stem(n)) || !converted.has(stem(n).toLowerCase()))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((n) => path.join(folder, n));
    } catch (err) { return []; }
  });
  ipcMain.on('shell:show', (e, p) => { if (p) shell.showItemInFolder(p); });
  ipcMain.on('shell:logs', () => shell.openPath(path.join(app.getPath('userData'), 'Logs')));
  ipcMain.on('clipboard:write', (e, t) => clipboard.writeText(String(t || '')));

  ipcMain.handle('osc:send', (e, { host, port, address, args }) => {
    if (settings.backupMode || settings.editStation) return { ok: false, blocked: true };
    return new Promise((resolve) => {
      let buf;
      try { buf = osc.encode(address, typeof args === 'string' ? osc.parseArgs(args) : (args || [])); }
      catch (err) { resolve({ ok: false, error: String(err.message || err) }); return; }
      oscOut.send(buf, Number(port), host, (err) => resolve(err ? { ok: false, error: err.code || String(err) } : { ok: true, bytes: buf.length }));
    });
  });
  ipcMain.handle('osc:parse', (e, text) => osc.parseArgs(text));

  // ----- lighting: DMX output -----
  ipcMain.on('dmx:frame', (e, { universe, data }) => dmx.setFrame(Number(universe), data));
  ipcMain.handle('dmx:outputs', (e, { outputs, sourceName }) => { dmx.configure({ outputs, sourceName }); return dmx.status(); });
  ipcMain.handle('dmx:status', () => dmx.status());
  ipcMain.handle('dmx:interfaces', () => netInterfaces());
  // macOS: open System Settings › Privacy & Security › Local Network
  ipcMain.on('dmx:privacy', () => { if (process.platform === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork'); });

  // ----- lighting: fixture library -----
  const libRoot = path.join(__dirname, 'fixtures');
  ipcMain.handle('fixtures:index', () => { try { return JSON.parse(fs.readFileSync(path.join(libRoot, 'index.json'), 'utf8')); } catch (err) { return { fixtures: [] }; } });
  ipcMain.handle('fixtures:read', (e, rel) => {
    const full = path.normalize(path.join(libRoot, rel));
    if (!full.startsWith(libRoot)) throw new Error('bad path');
    return fs.readFileSync(full, 'utf8');
  });
  ipcMain.handle('fixtures:import', async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Fixture files (QLC+, Open Fixture Library, GDTF)', extensions: ['qxf', 'json', 'gdtf'] }] });
    if (r.canceled) return [];
    return r.filePaths.map((p) => {
      const ext = path.extname(p).toLowerCase();
      try {
        if (ext === '.gdtf') return { name: path.basename(p), kind: 'gdtf', text: readZipEntry(fs.readFileSync(p), 'description.xml').toString('utf8') };
        return { name: path.basename(p), kind: ext === '.qxf' ? 'qxf' : 'ofl', text: fs.readFileSync(p, 'utf8') };
      } catch (err) { return { name: path.basename(p), error: String(err.message || err) }; }
    });
  });

  ipcMain.handle('displays:list', () => {
    const prim = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: `${d.label || 'Display ' + (i + 1)} – ${d.bounds.width}×${d.bounds.height}${d.id === prim ? ' (main screen)' : ''}`, primary: d.id === prim }));
  });
  ipcMain.handle('output:open', (e, { screen: n, displayId, decklink: dl }) => openOutput(n, displayId, dl));
  ipcMain.handle('decklink:info', () => decklink.info());
  ipcMain.handle('decklink:status', () => decklink.status());
  ipcMain.handle('output:close', (e, n) => { const w = outWins.get(Number(n) || 1); if (w) w.close(); return true; });
  ipcMain.handle('output:open-list', () => [...outWins.keys()]);
  // Monitor in the main window: a small picture of each open screen (only when asked, a few times a
  // second) and the audio levels of the video playing on it.
  ipcMain.handle('monitor:grab', async (e, opts = {}) => {
    const out = [];
    for (const [n, w] of outWins) {
      if (!w || w.isDestroyed()) continue;
      const item = { n };
      if (opts.video) { const jpeg = await grabScreen(w, opts.width || 240); if (jpeg) item.img = jpeg.toString('base64'); }
      try { item.levels = await w.webContents.executeJavaScript('typeof router !== "undefined" && router.levels ? router.levels() : null', true); } catch (err) {}
      out.push(item);
    }
    return out;
  });
  // stage display
  ipcMain.on('stage:state', (e, st) => { if (stage) stage.setState(st); });
  ipcMain.handle('stage:status', () => ({ ...stage.status, clients: stage.count(), urls: localIPs().map((a) => ({ name: a.name, url: `http://${a.address}:${stage.status.port}/` })), window: !!(stageWin && !stageWin.isDestroyed()) }));
  ipcMain.handle('stage:window', (e, displayId) => { openStageWindow(displayId); return !!(stageWin && !stageWin.isDestroyed()); });
  ipcMain.on('shell:url', (e, u) => { if (/^https?:\/\/(127\.0\.0\.1|localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?\//.test(String(u))) shell.openExternal(u); });
  // 'play' goes only to the screens the cue asks for; every other command goes to all screens
  // (each window ignores layers it doesn't have).
  ipcMain.on('output:cmd', (e, cmd) => {
    for (const [n, w] of outWins) {
      if (cmd.screens && !cmd.screens.includes(n)) continue;
      w.webContents.send('output:cmd', cmd);
    }
  });
  ipcMain.on('output:event', (e, ev) => { if (mainWin) mainWin.webContents.send('output:event', ev); });
  // button panel: layout/state from the main window, presses back to it
  ipcMain.on('buttons:open', () => openButtons());
  ipcMain.on('buttons:push', (e, data) => { if (btnWin) btnWin.webContents.send('buttons:data', data); });
  ipcMain.on('buttons:hello', () => { if (mainWin) mainWin.webContents.send('buttons:hello'); });
  ipcMain.on('buttons:press', (e, i) => { if (mainWin) mainWin.webContents.send('buttons:press', i); });
  ipcMain.on('buttons:edit', () => { if (mainWin) { mainWin.focus(); mainWin.webContents.send('menu', 'edit-buttons'); } });
  ipcMain.on('buttons:ontop', (e, v) => { settings.buttonsOnTop = !!v; saveSettings(); if (btnWin) btnWin.setAlwaysOnTop(!!v); });
}

// ---------- app lifecycle ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }
else {
  app.on('second-instance', (e, argv) => {
    const f = argv.find((a) => a.endsWith('.showcue'));
    if (f && mainWin) mainWin.webContents.send('open-path', f);
    if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
  });
  app.on('open-file', (e, p) => { e.preventDefault(); if (mainWin) mainWin.webContents.send('open-path', p); else pendingOpenPath = p; });
  const argFile = process.argv.find((a) => a.endsWith('.showcue'));
  if (argFile) pendingOpenPath = argFile;

  app.whenReady().then(() => {
    // packaged apps take their icon from the bundle; when run from source, show it in the Dock too
    if (process.platform === 'darwin' && !app.isPackaged && app.dock) { try { app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png')); } catch (e) {} }
    settings = loadSettings();
    applog = new AppLog(path.join(app.getPath('userData'), 'Logs'));
    recovery = new showfiles.Recovery(path.join(app.getPath('userData'), 'Recovery'));
    templates = new showfiles.Templates(path.join(app.getPath('userData'), 'Templates'));
    link = new Link({ onMessage: (msg, from) => { if (mainWin) mainWin.webContents.send('link:message', { msg, from }); }, onStatus: (st) => { if (mainWin) mainWin.webContents.send('link:status', st); } });
    control = new ControlApi({
      onCommand: (address, args, from) => { if (mainWin) mainWin.webContents.send('osc:in', { address, args, from: 'Companion ' + from }); },
      log: logLine,
      info: () => ({ version: app.getVersion(), hostname: os.hostname(), role: settings.backupMode ? 'backup' : 'main' })
    });
    if (!settings.claudeToken) { settings.claudeToken = newClaudeToken(); saveSettings(); }
    claude = new McpServer({
      onCall: (tool, args, client) => callClaudeTool(tool, args, client),
      onStatus: (st) => { if (mainWin) mainWin.webContents.send('claude:status', st); },
      log: logLine,
      info: () => ({ version: app.getVersion() })
    });
    editLink = new EditLink({
      log: logLine,
      onEvent: (type, data) => { if (mainWin) mainWin.webContents.send('edit:event', { type, data }); },
      request: (what, data) => askWindow(what, data),
      root: () => (appState.showPath ? path.dirname(appState.showPath) : null)
    });
    stage = new StageDisplay({ log: logLine, grab: async (width) => {
      const out = [];
      for (const [n, w] of outWins) if (w && !w.isDestroyed()) out.push({ n, jpeg: await grabScreen(w, width) });
      return out;
    } });
    crashedLastTime = fs.existsSync(lockFile());
    try { fs.writeFileSync(lockFile(), String(process.pid)); } catch (e) {}
    logLine(`---- ShowCue ${app.getVersion()} started on ${os.hostname()}${crashedLastTime ? ' (previous session did not close cleanly)' : ''}`);
    process.on('uncaughtException', (err) => { logLine('MAIN uncaught: ' + (err && err.stack || err)); });
    // Allow device labels for audio output selection without prompting for the mic.
    session.defaultSession.setPermissionCheckHandler((wc, permission) => ['media', 'speaker-selection', 'audioOutputDevices'].includes(permission) || permission === 'fullscreen');
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(['media', 'speaker-selection', 'fullscreen'].includes(permission)));
    registerProtocol();
    registerIpc();
    buildMenu();
    createMainWindow();
    startOscIn();
    control.start(Number(settings.controlPort) || 53001, settings.controlEnabled !== false);
    startClaude();
    startEditLink();
    startStage();
    if (settings.stageEnabled && settings.stageWindowDisplay) setTimeout(() => openStageWindow(settings.stageWindowDisplay), 1500);
    applyDmxSettings();
    // stop the computer and its displays sleeping while ShowCue is open
    sleepBlocker = powerSaveBlocker.start('prevent-display-sleep');
    // ask the OS for a little more priority for every ShowCue process (ignored where not allowed)
    const bump = () => { for (const m of app.getAppMetrics()) { try { os.setPriority(m.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch (e) {} } };
    setTimeout(bump, 4000); app.on('browser-window-created', () => setTimeout(bump, 3000));
    powerMonitor.on('on-battery', () => { logLine('Power: running on battery'); if (mainWin) mainWin.webContents.send('power:battery', true); });
    powerMonitor.on('on-ac', () => { logLine('Power: back on mains'); if (mainWin) mainWin.webContents.send('power:battery', false); });
    screen.on('display-added', (e, d) => { onDisplayAdded(d); if (mainWin) mainWin.webContents.send('displays:changed'); });
    screen.on('display-removed', (e, d) => { onDisplayRemoved(d); if (mainWin) mainWin.webContents.send('displays:changed'); });
    screen.on('display-metrics-changed', (e, d) => onDisplayMetrics(d));
    if (process.env.SHOWCUE_TEST) ipcMain.handle('test:display', (e, { kind, display }) => {
      if (kind === 'removed') onDisplayRemoved(display); else onDisplayAdded(display);
      return [...outTarget.entries()].map(([n, t]) => ({ n, ...t, visible: outWins.get(n) ? outWins.get(n).isVisible() : null }));
    });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { if (stage) stage.stop(); if (stageWin && !stageWin.isDestroyed()) stageWin.destroy(); decklink.closeAll(); logLine('---- ShowCue closed'); if (applog) applog.flushSync(); try { fs.unlinkSync(lockFile()); } catch (e) {} if (link) link.close(); if (claude) claude.stop(); if (editLink) editLink.close(); });
  app.on('child-process-gone', (e, d) => logLine(`process gone: ${d.type} ${d.reason}`));
}
