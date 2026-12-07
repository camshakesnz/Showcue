'use strict';
// A playlist keeps going when one of its files won't play (damaged file, or a format this computer can't decode).
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const dir = h.tmp('badtrack');
  fs.copyFileSync(path.join(M, 'song2.wav'), path.join(dir, '01 Good.wav'));
  fs.writeFileSync(path.join(dir, '02 Broken.wav'), Buffer.alloc(40000, 7));
  fs.copyFileSync(path.join(M, 'song2.wav'), path.join(dir, '03 Good.wav'));
  fs.writeFileSync(path.join(dir, '00 Broken first.mp3'), Buffer.from('not audio at all'));
  const P = (id, extra) => ({ id, number: id, name: 'PL ' + id, type: 'audio', playlist: true, file: dir, preWait: 0, continueMode: 'none', ...extra });
  const show = { format: 'showcue', version: 1, title: 'Bad', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [P('p1', { loop: true }), P('p2', { trackXfade: 0.5, fadeIn: 0.5 })] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 const inst=(id)=>engine.instances.filter(i=>i.cue.id===id).pop();
 fireCue(findCue('p1').cue); await sleep(800); const i1=inst('p1');
 R.first=i1.trackName; R.live1=i1.state; const seen=new Set([i1.trackName]);
 for(let k=0;k<5;k++){ i1.next(); await sleep(500); seen.add(i1.trackName); }
 R.seen=[...seen].sort(); R.stillRunning=i1.state==='running'; R.left=i1.playlist.length;
 stopAll(); await sleep(300);
 fireCue(findCue('p2').cue); await sleep(900); const i2=inst('p2'); R.t2a=i2.trackName;
 await sleep(1700); R.t2b=i2.trackName; R.lvl=engine.router.levels(['main']).main[0][1]; R.p2state=i2.state;
 R.logs=[...document.querySelectorAll('#log div')].map(d=>d.textContent).filter(t=>/skipped/.test(t)).length;
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('badtrack', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.first === '01 Good' && R.live1 === 'running', `a broken first file is skipped and the next one plays (${R.first})`);
  h.check(R.stillRunning && R.left === 2 && JSON.stringify(R.seen) === JSON.stringify(['01 Good', '03 Good']), `Next track and looping skip the broken files (${(R.seen || []).join(', ')})`);
  h.check(R.lvl > 0.02 && R.t2a === '01 Good' && R.t2b === '03 Good' && R.p2state === 'running', `with fade-in and crossfade it still plays and moves on (${R.t2a} → ${R.t2b}, level ${R.lvl && R.lvl.toFixed(3)})`);
  h.check(R.logs >= 2, `skips are logged (${R.logs})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
