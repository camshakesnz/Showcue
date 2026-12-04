'use strict';
// Test harness: launches ShowCue (under a virtual display on Linux), runs a script inside the
// main window, and collects what the script reports. Also makes test media and listens for
// the OSC / Art-Net / sACN that ShowCue sends.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');

const ROOT = path.resolve(__dirname, '..', '..');
const ELECTRON = require(path.join(ROOT, 'node_modules', 'electron'));

let failures = 0;
const results = [];
function check(cond, msg) {
  results.push({ ok: !!cond, msg });
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failures++;
  return !!cond;
}
const near = (a, b, tol) => Number.isFinite(a) && Math.abs(a - b) <= tol;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `showcue-${name}-`));
  return d;
}

// ---- media made with the bundled ffmpeg ----
let mediaDir = null;
function media() {
  if (mediaDir) return mediaDir;
  mediaDir = tmp('media');
  const ff = require(path.join(ROOT, 'node_modules', 'ffmpeg-static'));
  const run = (args) => execFileSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', path.join(mediaDir, 'song.wav')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', path.join(mediaDir, 'song2.wav')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=330:duration=20', '-ac', '2', '-c:a', 'pcm_s16le', path.join(mediaDir, 'long.wav')]);
  run(['-f', 'lavfi', '-i', 'sine=frequency=550:duration=4', path.join(mediaDir, 'tone.aiff')]);
  run(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(mediaDir, 'clip.mp4')]);
  run(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=3', '-c:v', 'prores_ks', '-profile:v', '3', path.join(mediaDir, 'clip_prores.mov')]);
  run(['-f', 'lavfi', '-i', 'color=c=blue:size=640x360', '-frames:v', '1', path.join(mediaDir, 'slide.png')]);
  return mediaDir;
}

// ---- launching ShowCue ----
// opts: { settings, show (object, saved and opened), js (script run in the main window), env, timeout }
// The script reports with console.log('T ' + ...) and should return when done; ShowCue then quits.
function launch(name, opts = {}) {
  const dir = tmp(name);
  const ud = path.join(dir, 'userdata');
  fs.mkdirSync(ud, { recursive: true });
  const settings = { autosaveMinutes: 0, oscInPort: 53100 + Math.floor(Math.random() * 400), controlPort: 53600 + Math.floor(Math.random() * 300), ...(opts.settings || {}) };
  if (opts.show) {
    const showPath = path.join(dir, `${name}.showcue`);
    fs.writeFileSync(showPath, JSON.stringify(opts.show, null, 1));
    settings.lastShowPath = showPath;
  }
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify(settings));
  const snap = path.join(dir, 'snap');
  fs.mkdirSync(snap, { recursive: true });
  const env = { ...process.env, SHOWCUE_USERDATA: ud, SHOWCUE_DEBUG: '1', SHOWCUE_TEST: '1', SHOWCUE_SNAPSHOT: snap, SHOWCUE_SNAPSHOT_JS: opts.js || '1', ELECTRON_DISABLE_SECURITY_WARNINGS: '1', ...(opts.env || {}) };
  let cmd = ELECTRON, args = ['--no-sandbox', ROOT];
  if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; args = ['-a', '-s', '-screen 0 1600x1000x24', ELECTRON, ...args]; }
  const child = spawn(cmd, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { dir, userData: ud, settings, snap, lines: [], t: [], logs: [], errors: [], child, marks: {} };
  const onLine = (line) => {
    out.lines.push(line);
    const m = /\] T (.*?)(?: \([^()]*:\d+\))?$/.exec(line) || /^T (.*)$/.exec(line);
    if (m && /\[renderer/.test(line)) {
      out.t.push(m[1]);
      const mk = /^MARK (\S+)/.exec(m[1]);
      if (mk) out.marks[mk[1]] = Date.now();
      if (opts.onT) opts.onT(m[1], out);
    }
    const lg = /\[log\] (.*?)(?: \([^()]*:\d+\))?$/.exec(line);
    if (lg) { out.logs.push(lg[1]); if (/^Program error/.test(lg[1])) out.errors.push(lg[1]); }
  };
  let buf = '';
  const feed = (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } };
  child.stdout.on('data', feed);
  child.stderr.on('data', feed);
  out.done = new Promise((resolve) => {
    const timer = setTimeout(() => { out.timedOut = true; kill(child); }, opts.timeout || 90000);
    child.on('exit', () => { clearTimeout(timer); resolve(out); });
  });
  // parsed JSON results the script reports as 'T JSON {...}'
  out.json = () => out.t.filter((x) => x.startsWith('JSON ')).map((x) => JSON.parse(x.slice(5)));
  return out;
}
function kill(child) { try { process.kill(-child.pid, 'SIGTERM'); } catch (e) { try { child.kill(); } catch (e2) {} } }

// ---- network listeners ----
function udpListen(port, address = '127.0.0.1') {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const packets = [];
  s.on('message', (d) => packets.push({ t: Date.now(), d }));
  s.bind(port, address);
  return { packets, close: () => s.close() };
}
function oscEncode(addr, args = []) {
  const str = (x) => { const b = Buffer.from(x + '\0'); return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]); };
  let tags = ',', parts = [];
  for (const a of args) { if (typeof a === 'number') { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(a); parts.push(b); } else { tags += 's'; parts.push(str(String(a))); } }
  return Buffer.concat([str(addr), str(tags), ...parts]);
}
function oscDecode(d) {
  const end = d.indexOf(0);
  const address = d.slice(0, end).toString();
  const strs = d.toString('latin1').split('\0').filter((x) => x && !x.startsWith(','));
  return { address, arg: strs[1] || '' };
}
function oscSend(port, addr, args) { const s = dgram.createSocket('udp4'); s.send(oscEncode(addr, args), port, '127.0.0.1', () => s.close()); }

function summary() { return { failures, results }; }

module.exports = { ROOT, check, near, sleep, tmp, media, launch, kill, udpListen, oscSend, oscDecode, summary };
