'use strict';
// GO over OSC, timeline OSC cues at the right times, auto-follow, panic.
module.exports = async function (h) {
  const M = h.media();
  const dest = 9200 + Math.floor(Math.random() * 300);
  const c = (o) => ({ number: '', name: '', preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false, ...o });
  const osc = (id, name, args, o = {}) => c({ id, type: 'osc', name, destination: 't', address: '/hog/playback/go/0', args, ...o });
  const show = {
    format: 'showcue', version: 1, title: 'Timing', settings: { goGuard: 0.3, panicFade: 1, oscDestinations: [{ id: 't', name: 'Test', host: '127.0.0.1', port: dest }] },
    lists: [{ id: 'main', name: 'Main', cues: [
      osc('q1s', 'standby', '"501.600"', { number: 'Q1S' }),
      c({ id: 'q1', type: 'group', number: 'Q1', name: 'dance', children: [
        c({ id: 'q1a', type: 'audio', name: 'song', file: M + '/song.wav' }),
        osc('q1b', 'look1', '"501.601"', { preWait: 1 }),
        osc('q1c', 'look2', '"501.602"', { preWait: 3.5 }),
        osc('q1d', 'blueout', '"501.699"', { atAudioEnd: true, endOffset: 0 }),
      ] }),
      c({ id: 'q2', type: 'audio', number: 'Q2', name: 'auto', file: M + '/song2.wav', level: -6, continueMode: 'auto-follow' }),
      osc('q3', 'after follow', '"501.9000"', { number: 'Q3' }),
      osc('q4', 'next standby', '"501.700"', { number: 'Q4' }),
    ] }],
  };
  const rx = h.udpListen(dest);
  const app = h.launch('timing', { show, js: 'new Promise(r=>setTimeout(r,24000))' });
  for (let i = 0; i < 100 && !app.logs.some((l) => l.startsWith('Opened')); i++) await h.sleep(200);
  await h.sleep(1500);
  const port = app.settings.oscInPort;
  const t0 = Date.now(); h.oscSend(port, '/go');
  await h.sleep(1000);
  const t1 = Date.now(); h.oscSend(port, '/go');
  await h.sleep(8000);
  const t2 = Date.now(); h.oscSend(port, '/go');
  await h.sleep(3500);
  h.oscSend(port, '/cue/Q4/start');
  await h.sleep(800);
  h.oscSend(port, '/panic');
  await h.sleep(1000);
  h.kill(app.child); await app.done; rx.close();
  const got = rx.packets.map((p) => ({ t: p.t, ...h.oscDecode(p.d) }));
  const at = (arg) => got.find((g) => g.arg === arg);
  const rel = (arg, ref) => (at(arg) ? (at(arg).t - ref) / 1000 : NaN);
  const tol = 0.12; // generous for shared CI machines; locally this is ~0.02
  h.check(h.near(rel('501.600', t0), 0, tol), `GO fires the standby OSC cue at once (+${rel('501.600', t0).toFixed(3)} s)`);
  h.check(h.near(rel('501.601', t1), 1.0, tol), `timeline cue at 1.0 s (+${rel('501.601', t1).toFixed(3)} s)`);
  h.check(h.near(rel('501.602', t1), 3.5, tol), `timeline cue at 3.5 s (+${rel('501.602', t1).toFixed(3)} s)`);
  h.check(h.near(rel('501.699', t1), 6.0, tol + 0.05), `“at song end” cue at 6.0 s (+${rel('501.699', t1).toFixed(3)} s)`);
  h.check(h.near(rel('501.9000', t2), 2.0, tol + 0.05), `auto-follow fires the next cue when a 2 s song ends (+${rel('501.9000', t2).toFixed(3)} s)`);
  h.check(!!at('501.700'), '/cue/Q4/start fires a cue by number');
  h.check(app.logs.some((l) => /PANIC/.test(l)), 'panic logged');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
