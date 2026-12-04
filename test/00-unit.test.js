'use strict';
// Fast checks without launching the app: show files (atomic save, backups, recovery, bundles,
// templates), OSC encoding, and the DeckLink addon's pixel conversion if it's built.
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const sf = require(path.join(h.ROOT, 'src', 'showfiles.js'));
  const osc = require(path.join(h.ROOT, 'src', 'osc.js'));
  const M = h.media();
  const d = h.tmp('unit');
  const show = { format: 'showcue', title: 'Bundle: test/1', lists: [
    { id: 'main', name: 'Main', cues: [
      { id: 'a', type: 'audio', file: M + '/song.wav' },
      { id: 'g', type: 'group', children: [{ id: 'b', type: 'audio', file: M + '/song.wav' }, { id: 'v', type: 'video', file: M + '/clip.mp4' }] },
      { id: 'x', type: 'audio', file: '/nowhere/missing.wav' }] },
    { id: 'hz', name: 'Haze', cues: [{ id: 'i', type: 'video', file: M + '/slide.png' }] }] };
  const r = await sf.exportBundle(JSON.parse(JSON.stringify(show)), d);
  const saved = JSON.parse(fs.readFileSync(r.showPath, 'utf8'));
  const files = []; const w = (l) => l.forEach((c) => { if (c.file) files.push(c.file); if (c.children) w(c.children); }); saved.lists.forEach((l) => w(l.cues));
  h.check(r.files === 3 && r.missing.length === 1, `bundle copies each media file once (${r.files}) and reports the missing one`);
  h.check(files.includes('Media/Audio/song.wav') && files.includes('Media/Video/clip.mp4') && files.includes('Media/Images/slide.png') && fs.existsSync(path.join(r.folder, 'Media', 'Video', 'clip.mp4')), 'bundle rewrites paths into Media/…');
  const p = path.join(d, 'Show.showcue');
  await sf.writeAtomic(p, '{"v":1}');
  await sf.backupBefore(p); await sf.writeAtomic(p, '{"v":2}');
  h.check(fs.readFileSync(p, 'utf8') === '{"v":2}' && (await sf.listBackups(p)).length === 1 && !fs.readdirSync(d).some((f) => f.includes('.saving')), 'atomic save with a backup of the previous version');
  h.check((await sf.backupBefore(p, { auto: true })) === null, 'autosave doesn’t make a backup every time');
  const rec = new sf.Recovery(path.join(d, 'rec'));
  await rec.write(p, { title: 'x' }); await rec.write(null, { title: 'u' });
  h.check((await rec.list()).length === 2, 'recovery copies for a saved and an unsaved show');
  await rec.clear(p);
  h.check((await rec.list()).length === 1, 'recovery copy cleared after saving');
  const t = new sf.Templates(path.join(d, 'tpl')); await t.save('My/Rig', { a: 1 });
  h.check((await t.list())[0].name === 'My-Rig' && (await t.read('My-Rig')).a === 1, 'templates save and load');
  const enc = osc.encode('/hog/playback/go/0', osc.parseArgs('"501.1503" 1 0.5'));
  const dec = osc.decode(enc)[0];
  h.check(dec.address === '/hog/playback/go/0' && dec.args[0] === '501.1503' && dec.args[1] === 1 && Math.abs(dec.args[2] - 0.5) < 1e-6, 'OSC encode/decode (string, int, float)');
  let dl = null;
  try { dl = require(path.join(h.ROOT, 'node_modules', 'showcue-decklink')); } catch (e) {}
  if (!dl) { console.log('  – DeckLink addon not built here; pixel test skipped'); return; }
  const px = dl._convert(Buffer.from([255, 255, 255, 255, 0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]), 2, 2, 2, 2, true);
  h.check(px[1] === 235 && px[3] === 63 && px[5] === 16 && px[4] === 128, 'DeckLink YUV conversion (white 235, red 63, black 16)');
  const big = Buffer.alloc(3840 * 2160 * 4, 128);
  const out = dl._convert(big, 3840, 2160, 1920, 1080, false);
  h.check(out.length === 1920 * 1080 * 4 && out[0] === 128, 'DeckLink scales a 4K picture to 1080');
  h.check(typeof dl.info().driver === 'boolean', `DeckLink addon loads (driver ${dl.info().driver ? 'found' : 'not installed'})`);
};
