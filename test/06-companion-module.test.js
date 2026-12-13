'use strict';
// The Companion module's own tests, run against a live ShowCue with buttons and two cue lists.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const modDir = path.join(h.ROOT, 'companion-module');
  if (!fs.existsSync(path.join(modDir, 'node_modules', '@companion-module', 'base'))) { console.log('  – skipped (run npm install in companion-module first)'); return; }
  const M = h.media();
  const port = 54500 + Math.floor(Math.random() * 300);
  const show = { format: 'showcue', title: 'Module Test', settings: { oscDestinations: [] }, lists: [
    { id: 'main', name: 'Main', cues: [
      { id: 'q1', number: '1', name: 'Opening song', type: 'audio', file: M + '/long.wav', preWait: 0, continueMode: 'none' },
      { id: 'q2', number: '2', name: 'Second', type: 'audio', file: M + '/song.wav', preWait: 0, continueMode: 'none' },
      { id: 'lg', number: 'LOGO', name: 'Logo', type: 'audio', file: M + '/song2.wav', manualOnly: true, loop: true, preWait: 0, continueMode: 'none' } ] },
    { id: 'hz', name: 'Haze', cues: [{ id: 'h1', number: 'HZ', name: 'Haze', type: 'audio', file: M + '/song2.wav', preWait: 0, continueMode: 'none' }] } ],
    lighting: { fixtures: [{ id: 'f1', fid: 1, name: 'Par 1', profile: 'gen:drgb', mode: '4 channel', universe: 1, address: 1 }, { id: 'f2', fid: 2, name: 'Par 2', profile: 'gen:drgb', mode: '4 channel', universe: 1, address: 5 }], groups: [{ id: 'gA', name: 'Pars', fixtures: ['f1', 'f2'] }] },
    buttons: { cols: 4, items: [{ label: 'Logo', color: '#1d4ed8', action: 'cue-toggle', cue: 'LOGO' }, { label: 'PANIC', color: '#7f1d1d', action: 'panic' }] } };
  const app = h.launch('module', { show, js: 'new Promise(r=>setTimeout(r,30000))', settings: { controlPort: port }, timeout: 60000 });
  await h.sleep(9000);
  const r = spawnSync(process.execPath, ['test/test.js'], { cwd: modDir, env: { ...process.env, SHOWCUE_PORT: String(port) }, encoding: 'utf8', timeout: 60000 });
  h.kill(app.child); await app.done;
  const out = r.stdout || '';
  const fails = out.split('\n').filter((l) => l.includes('✗'));
  h.check(out.includes('Live ShowCue') && out.includes('All passed') && !fails.length, `module tests against live ShowCue: ${(out.match(/✓/g) || []).length} passed${fails.length ? ', failed: ' + fails.join(' | ') : ''}`);
};
