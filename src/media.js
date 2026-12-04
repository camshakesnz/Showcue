'use strict';
// Media inspection and conversion with ffmpeg (bundled via ffmpeg-static, or the system's own).
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

let cached;
function works(bin) {
  try { return spawnSync(bin, ['-hide_banner', '-version'], { timeout: 5000, windowsHide: true }).status === 0; } catch (e) { return false; }
}
function ffmpegPath() {
  if (cached !== undefined) return cached;
  const candidates = [];
  try {
    let p = require('ffmpeg-static');
    if (p) candidates.push(p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep));
  } catch (e) {}
  candidates.push('ffmpeg');
  if (process.platform === 'darwin') candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  if (process.platform === 'win32') candidates.push('C:\\ffmpeg\\bin\\ffmpeg.exe');
  cached = candidates.find((c) => (c === 'ffmpeg' || fs.existsSync(c)) && works(c)) || null;
  return cached;
}
let encodersCache = null;
function hasEncoder(name) {
  const bin = ffmpegPath();
  if (!bin) return false;
  if (encodersCache === null) {
    try { encodersCache = spawnSync(bin, ['-hide_banner', '-encoders'], { timeout: 8000, windowsHide: true }).stdout.toString(); } catch (e) { encodersCache = ''; }
  }
  return encodersCache.includes(' ' + name + ' ');
}

// Read codec details from ffmpeg's banner.
function probe(file) {
  return new Promise((resolve) => {
    const bin = ffmpegPath();
    if (!bin) { resolve({ error: 'ffmpeg not found' }); return; }
    const p = spawn(bin, ['-hide_banner', '-i', file], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; if (err.length > 200000) p.kill(); });
    p.on('error', (e) => resolve({ error: String(e.message || e) }));
    p.on('close', () => {
      const out = {};
      const dm = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
      if (dm) out.duration = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
      const vm = /Stream #[^\n]*?Video: ([^\n]+)/.exec(err);
      if (vm) {
        const s = vm[1];
        const codec = s.split(/[ ,]/)[0];
        const pix = (/, (yuva?[0-9a-z_]+|rgba?\w*|argb|bgra|gbrap?\w*|gray\w*)[(,]/.exec(s) || [])[1] || '';
        const size = /, (\d{2,5})x(\d{2,5})/.exec(s);
        out.video = { codec, detail: s.split(',')[0], pix, alpha: /yuva|rgba|argb|bgra|gbrap/.test(pix) || /4444/.test(s), width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0 };
        if (/attached pic/.test(s)) out.video.attachedPic = true;
      }
      const am = /Stream #[^\n]*?Audio: ([^\n]+)/.exec(err);
      if (am) {
        const a = am[1];
        out.audio = { codec: a.split(/[ ,]/)[0], detail: a.split(',').slice(0, 3).join(','), rate: Number((/(\d+) Hz/.exec(a) || [])[1]) || 0, channels: ((/Hz, ([^,]+)/.exec(a) || [])[1] || '').trim(), bits: ((/, (s16|s24|s32|flt|fltp|s16p|s32p|dbl)\b/.exec(a) || [])[1] || '') };
      }
      if (out.video) out.video.fps = Number((/, ([\d.]+) fps/.exec(vm[1]) || [])[1]) || 0;
      const br = /bitrate: (\d+) kb\/s/.exec(err); if (br) out.kbps = Number(br[1]);
      resolve(out);
    });
  });
}

const jobs = new Map();
let jobSeq = 0;
// kind: 'video' | 'audio' | 'image'. Returns { id, promise }.
function convert(file, kind, info, onProgress) {
  const bin = ffmpegPath();
  if (!bin) return { id: null, promise: Promise.resolve({ ok: false, error: 'ffmpeg not found' }) };
  const dir = path.dirname(file), stem = path.basename(file, path.extname(file));
  let args, ext;
  if (kind === 'audio') {
    ext = 'wav';
    args = ['-vn', '-c:a', 'pcm_s24le'];
  } else if (kind === 'image') {
    ext = 'png';
    args = ['-frames:v', '1'];
  } else if (info && info.video && info.video.alpha && hasEncoder('libvpx-vp9')) {
    // keep transparency: VP9 with alpha plays in ShowCue
    ext = 'webm';
    args = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '20', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '256k'];
  } else {
    ext = 'mp4';
    args = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart'];
  }
  const out = path.join(dir, `${stem} (ShowCue).${ext}`);
  const id = ++jobSeq;
  const duration = info && info.duration;
  const promise = new Promise((resolve) => {
    const p = spawn(bin, ['-hide_banner', '-y', '-i', file, ...args, out], { windowsHide: true });
    jobs.set(id, p);
    let tail = '';
    p.stderr.on('data', (d) => {
      const s = d.toString();
      tail = (tail + s).slice(-4000);
      const m = /time=(\d+):(\d+):([\d.]+)/.exec(s);
      if (m && duration) onProgress(Math.min(1, (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / duration));
    });
    p.on('error', (e) => { jobs.delete(id); resolve({ ok: false, error: String(e.message || e) }); });
    p.on('close', (code, sig) => {
      jobs.delete(id);
      if (code === 0) { onProgress(1); resolve({ ok: true, out }); }
      else { fs.unlink(out, () => {}); resolve({ ok: false, error: sig ? 'cancelled' : (tail.trim().split('\n').pop() || `ffmpeg exited ${code}`) }); }
    });
  });
  return { id, promise, out };
}
function cancel(id) { const p = jobs.get(id); if (p) p.kill(); }

module.exports = { ffmpegPath, probe, convert, cancel };
