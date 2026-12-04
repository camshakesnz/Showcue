'use strict';
// Show file safety: atomic saves, timestamped backups, crash-recovery copies,
// show bundles (show + all media in one folder) and templates.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const BACKUP_DIR = 'ShowCue Backups';
const KEEP_BACKUPS = 30;

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};
const safeName = (s) => String(s || 'Show').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Show';

// Write to a temp file, flush it to disk, then rename over the old file,
// so a crash or power cut mid-save can never leave a half-written show.
async function writeAtomic(p, text) {
  const tmp = `${p}.saving-${process.pid}`;
  const fh = await fsp.open(tmp, 'w');
  try { await fh.writeFile(text, 'utf8'); await fh.sync(); } finally { await fh.close(); }
  await fsp.rename(tmp, p);
}

const lastBackup = new Map(); // show path -> time of last backup made by an autosave
async function backupBefore(p, { auto } = {}) {
  try { await fsp.access(p); } catch (e) { return null; }
  if (auto && Date.now() - (lastBackup.get(p) || 0) < 10 * 60 * 1000) return null;
  const dir = path.join(path.dirname(p), BACKUP_DIR);
  await fsp.mkdir(dir, { recursive: true });
  const stem = path.basename(p).replace(/\.showcue$/i, '');
  const dest = path.join(dir, `${stem} ${stamp()}.showcue`);
  await fsp.copyFile(p, dest);
  lastBackup.set(p, Date.now());
  // keep the newest KEEP_BACKUPS for this show
  const mine = (await fsp.readdir(dir)).filter((f) => f.startsWith(stem + ' ') && f.endsWith('.showcue')).sort();
  for (const f of mine.slice(0, Math.max(0, mine.length - KEEP_BACKUPS))) await fsp.unlink(path.join(dir, f)).catch(() => {});
  return dest;
}

async function listBackups(p) {
  if (!p) return [];
  const dir = path.join(path.dirname(p), BACKUP_DIR);
  const stem = path.basename(p).replace(/\.showcue$/i, '');
  try {
    const files = (await fsp.readdir(dir)).filter((f) => f.startsWith(stem + ' ') && f.endsWith('.showcue')).sort().reverse();
    return files.map((f) => ({ name: f.slice(stem.length + 1).replace(/\.showcue$/i, ''), file: path.join(dir, f) }));
  } catch (e) { return []; }
}

// ---------- crash recovery ----------
class Recovery {
  constructor(dir) { this.dir = dir; try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {} }
  key(originalPath) { return crypto.createHash('sha1').update(originalPath || 'untitled').digest('hex').slice(0, 16); }
  file(originalPath) { return path.join(this.dir, this.key(originalPath) + '.json'); }
  async write(originalPath, data) {
    await writeAtomic(this.file(originalPath), JSON.stringify({ format: 'showcue-recovery', originalPath: originalPath || null, savedAt: Date.now(), data }));
  }
  async clear(originalPath) { await fsp.unlink(this.file(originalPath)).catch(() => {}); }
  async list() {
    const out = [];
    let files = [];
    try { files = await fsp.readdir(this.dir); } catch (e) { return out; }
    for (const f of files.filter((x) => x.endsWith('.json'))) {
      try {
        const r = JSON.parse(await fsp.readFile(path.join(this.dir, f), 'utf8'));
        if (r.format !== 'showcue-recovery') continue;
        let originalSaved = 0;
        if (r.originalPath) { try { originalSaved = (await fsp.stat(r.originalPath)).mtimeMs; } catch (e) {} }
        if (r.savedAt > originalSaved) out.push({ originalPath: r.originalPath, savedAt: r.savedAt, title: r.data && r.data.title, data: r.data });
        else await fsp.unlink(path.join(this.dir, f)).catch(() => {});
      } catch (e) {}
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }
}

// ---------- bundles ----------
function walkCues(data, fn) {
  const walk = (list) => (list || []).forEach((c) => { fn(c); if (c.children) walk(c.children); });
  if (Array.isArray(data.lists)) data.lists.forEach((l) => walk(l.cues));
  else walk(data.cues);
}
const AUDIO = /\.(wav|wave|mp3|m4a|aac|aif|aiff|flac|ogg|opus)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

// data: a serialized show whose cues carry absolute paths in c.file.
// Copies the show and every media file it uses into destDir/<title>/ and rewrites the paths.
async function exportBundle(data, destDir, onProgress = () => {}) {
  const title = safeName(data.title);
  let folder = path.join(destDir, title);
  for (let n = 2; fs.existsSync(folder); n++) folder = path.join(destDir, `${title} ${n}`);
  const jobs = [];          // { src, rel }
  const byPath = new Map(); // src -> rel (each file copied once)
  const used = new Set();
  const missing = [];
  const relFor = (src, sub) => {
    if (byPath.has(src)) return byPath.get(src);
    const ext = path.extname(src), stem = path.basename(src, ext);
    let rel = `Media/${sub}/${stem}${ext}`;
    for (let n = 2; used.has(rel.toLowerCase()); n++) rel = `Media/${sub}/${stem} ${n}${ext}`;
    used.add(rel.toLowerCase());
    byPath.set(src, rel);
    jobs.push({ src, rel });
    return rel;
  };
  const cues = [];
  walkCues(data, (c) => { if (c.file) cues.push(c); });
  for (const c of cues) {
    const src = c.file;
    if (c.playlist) {
      let files = [];
      try { files = fs.readdirSync(src).filter((f) => AUDIO.test(f) && !f.startsWith('.')); } catch (e) { missing.push(src); continue; }
      const sub = `Playlists/${safeName(path.basename(src))}`;
      let relDir = `Media/${sub}`;
      for (let n = 2; used.has(relDir.toLowerCase()) && !byPath.has(src); n++) relDir = `Media/${sub} ${n}`;
      used.add(relDir.toLowerCase());
      if (!byPath.has(src)) { byPath.set(src, relDir); for (const f of files) jobs.push({ src: path.join(src, f), rel: `${relDir}/${f}` }); }
      c.file = byPath.get(src);
    } else {
      try { fs.statSync(src); } catch (e) { missing.push(src); continue; }
      c.file = relFor(src, AUDIO.test(src) ? 'Audio' : IMAGE.test(src) ? 'Images' : 'Video');
    }
    delete c.fileAbs;
  }
  // space check
  let total = 0;
  for (const j of jobs) { try { j.size = fs.statSync(j.src).size; total += j.size; } catch (e) { j.size = 0; } }
  try {
    const sf = await fsp.statfs(destDir);
    if (sf.bavail * sf.bsize < total + 50e6) throw new Error(`Not enough space: needs ${(total / 1e9).toFixed(2)} GB, ${(sf.bavail * sf.bsize / 1e9).toFixed(2)} GB free.`);
  } catch (e) { if (/Not enough space/.test(e.message)) throw e; }
  await fsp.mkdir(folder, { recursive: true });
  let done = 0;
  for (const j of jobs) {
    const dest = path.join(folder, ...j.rel.split('/'));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(j.src, dest);
    done += j.size;
    onProgress({ done, total, file: path.basename(j.src) });
  }
  const showPath = path.join(folder, `${title}.showcue`);
  await writeAtomic(showPath, JSON.stringify(data, null, 2));
  return { folder, showPath, files: jobs.length, bytes: total, missing };
}

// ---------- templates ----------
class Templates {
  constructor(dir) { this.dir = dir; try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {} }
  file(name) { return path.join(this.dir, safeName(name) + '.showcue-template'); }
  async list() {
    try {
      const files = (await fsp.readdir(this.dir)).filter((f) => f.endsWith('.showcue-template'));
      const out = [];
      for (const f of files) { const st = await fsp.stat(path.join(this.dir, f)); out.push({ name: f.replace(/\.showcue-template$/, ''), modified: st.mtimeMs }); }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) { return []; }
  }
  async save(name, data) { await writeAtomic(this.file(name), JSON.stringify(data, null, 2)); return safeName(name); }
  async read(name) { return JSON.parse(await fsp.readFile(this.file(name), 'utf8')); }
  async remove(name) { await fsp.unlink(this.file(name)).catch(() => {}); }
}

module.exports = { writeAtomic, backupBefore, listBackups, Recovery, exportBundle, Templates, safeName, stamp };
