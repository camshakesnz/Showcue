'use strict';
// DeckLink / UltraStudio screens. Each one is an invisible (offscreen) copy of the normal
// output window rendered at the card's resolution; every new picture is handed to the card,
// which shows the newest one on each of its own frame ticks.
const { BrowserWindow } = require('electron');
const path = require('path');

let addon = null, loadError = null;
if (process.env.SHOWCUE_DECKLINK_MOCK) addon = mockAddon();
else {
  try { addon = require('showcue-decklink'); }
  catch (e) { loadError = String(e.message || e).split('\n')[0]; }
}

const open = new Map(); // screen number -> { handle, win, cfg, info, frames }

function info() {
  if (!addon) return { available: false, reason: 'This copy of ShowCue was built without DeckLink support.', detail: loadError };
  let i;
  try { i = addon.info(); } catch (e) { return { available: false, reason: String(e.message || e) }; }
  if (!i.driver) return { available: false, reason: 'Blackmagic Desktop Video isn’t installed on this computer.', sdk: i.sdk };
  let devices = [];
  try { devices = addon.devices().filter((d) => d.output && d.modes.length); } catch (e) {}
  const tooOld = i.versionNumber && i.versionNumber < 0x10060000;
  return { available: true, version: i.version, sdk: i.sdk, devices, warning: tooOld ? `Desktop Video ${i.version} is older than 16.6 – update it if output doesn’t start.` : null };
}

// Opens screen n on a DeckLink device. Returns the window (for command routing) or throws.
function openScreen(n, cfg, { preload, url, onClosed, log }) {
  closeScreen(n);
  if (!addon) throw new Error('DeckLink support isn’t available in this build.');
  const o = addon.open(String(cfg.id), String(cfg.mode));
  const win = new BrowserWindow({
    show: false, width: o.width, height: o.height, useContentSize: true, frame: false, backgroundColor: '#000000',
    webPreferences: { offscreen: true, preload, contextIsolation: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  const entry = { handle: o.handle, win, cfg, info: o, frames: 0, lastSize: null };
  open.set(n, entry);
  win.webContents.setFrameRate(Math.max(1, Math.min(60, Math.round(o.fps))));
  win.webContents.on('paint', (e, dirty, image) => {
    const sz = image.getSize();
    if (!sz.width || !sz.height) return;
    try { addon.push(o.handle, image.toBitmap(), sz.width, sz.height, sz.width * 4); entry.frames++; entry.lastSize = sz; } catch (err) {}
  });
  win.webContents.on('render-process-gone', (e, det) => {
    log(`DECKLINK screen ${n} renderer gone: ${det.reason}`);
    if (det.reason !== 'clean-exit') setTimeout(() => { try { if (!win.isDestroyed()) win.webContents.reload(); } catch (err) {} }, 300);
  });
  win.on('closed', () => {
    if (open.get(n) === entry) { try { addon.close(o.handle); } catch (err) {} open.delete(n); }
    onClosed();
  });
  win.loadURL(url);
  log(`DeckLink screen ${n}: ${cfg.name || cfg.id} ${o.width}×${o.height} ${o.fps.toFixed(2)} fps, ${o.pixelFormat}`);
  return { win, info: o };
}

function closeScreen(n) {
  const e = open.get(n);
  if (!e) return;
  open.delete(n);
  try { addon.close(e.handle); } catch (err) {}
  if (!e.win.isDestroyed()) e.win.close();
}

function status() {
  const out = {};
  for (const [n, e] of open) {
    let st = null;
    try { st = addon.status(e.handle); } catch (err) {}
    out[n] = { ...(st || {}), device: e.cfg.name || e.cfg.id, mode: e.cfg.modeName || e.cfg.mode, width: e.info.width, height: e.info.height, fps: e.info.fps, pixelFormat: e.info.pixelFormat, rendered: e.frames, renderSize: e.lastSize };
  }
  return out;
}

function closeAll() { for (const n of [...open.keys()]) closeScreen(n); }

// For testing without hardware: SHOWCUE_DECKLINK_MOCK=1 pretends there's one card.
function mockAddon() {
  const outs = new Map();
  let h = 0;
  const modes = [
    { id: 'Hp25', name: '1080p25', width: 1920, height: 1080, fps: 25, interlaced: false, bgra: true },
    { id: 'Hi50', name: '1080i50', width: 1920, height: 1080, fps: 25, interlaced: true, bgra: true },
    { id: 'Hp50', name: '1080p50', width: 1920, height: 1080, fps: 50, interlaced: false, bgra: true },
    { id: 'hp50', name: '720p50', width: 1280, height: 720, fps: 50, interlaced: false, bgra: false }
  ];
  return {
    info: () => ({ driver: true, version: '16.6.0', versionNumber: 0x10060000, sdk: '16.6' }),
    devices: () => [{ index: 0, id: 'p123', persistentId: 'p123', topologicalId: 't5.0', handle: 'hmock', legacyId: '0:UltraStudio Mock', name: 'UltraStudio Mock', model: 'UltraStudio HD Mini', output: true, modes }],
    open: (id, mode) => {
      if (!['p123', 't5.0', 'hmock', '0:UltraStudio Mock'].includes(id)) throw new Error('That DeckLink device isn’t connected.');
      const m = modes.find((x) => x.id === mode);
      if (!m) throw new Error('That video mode isn’t available on this device.');
      const o = { pushed: 0, last: null, w: 0, h: 0, t0: Date.now(), fps: m.fps };
      outs.set(++h, o);
      return { handle: h, width: m.width, height: m.height, fps: m.fps, pixelFormat: m.bgra ? '8-bit BGRA' : '8-bit YUV' };
    },
    push: (hd, buf, w, hh) => { const o = outs.get(hd); if (!o) return false; o.pushed++; o.last = Buffer.from(buf); o.w = w; o.h = hh; return true; },
    status: (hd) => { const o = outs.get(hd); if (!o) return null; return { running: true, frames: Math.floor((Date.now() - o.t0) / 1000 * o.fps), late: 0, dropped: 0, pushed: o.pushed, buffered: 3, lastW: o.w, lastH: o.h }; },
    close: (hd) => outs.delete(hd),
    _last: (hd) => outs.get(hd)
  };
}

module.exports = { info, openScreen, closeScreen, status, closeAll, isOpen: (n) => open.has(n), _addon: () => addon };
