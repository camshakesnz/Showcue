'use strict';
// A playlist track ShowCue can't play shows up for converting, and once converted the playlist plays
// the converted copy instead of skipping the original.
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const dir = h.tmp('plconv');
  fs.copyFileSync(path.join(M, 'song2.wav'), path.join(dir, '01 Good.wav'));
  fs.copyFileSync(path.join(M, 'tone.aiff'), path.join(dir, '02 Tone.aiff'));
  const show = { format: 'showcue', version: 1, title: 'PL', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [{ id: 'p1', number: 'P1', name: 'Playlist', type: 'audio', playlist: true, file: dir, preWait: 0, continueMode: 'none' }] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 try {
 const dir=${JSON.stringify(dir)};
 R.before=(await window.api.listAudioInFolder(dir)).map(f=>f.split('/').pop());
 await MediaCheck.checkCues(); R.flagged=[...state.unplayable.keys()].map(f=>f.split('/').pop());
 R.pill=document.getElementById('pillUnplayable').textContent;
 const aiff=[...state.unplayable.keys()].find(f=>/aiff$/.test(f));
 R.converted=aiff ? await MediaCheck.convert(aiff, ()=>{}) : false;
 R.after=(await window.api.listAudioInFolder(dir)).map(f=>f.split('/').pop());
 R.unplayableAfter=state.unplayable.size;
 const inst=()=>engine.instances.filter(i=>i.cue.id==='p1'&&i.live).pop();
 fireCue(findCue('p1').cue); await sleep(800); inst().next(); await sleep(800); R.track2=inst()&&inst().trackName;
 R.skips=[...document.querySelectorAll('#log div')].map(d=>d.textContent).filter(t=>/skipped/.test(t)).length;
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('plconv', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  h.check((R.flagged || []).includes('02 Tone.aiff') && /1/.test(R.pill || ''), `Check & Convert finds the AIFF inside the playlist folder (${R.flagged}; pill "${R.pill}")`);
  h.check(R.converted && JSON.stringify(R.after) === JSON.stringify(['01 Good.wav', '02 Tone (ShowCue).wav']), `after converting, the playlist lists the converted copy instead of the original (${R.after})`);
  h.check(R.unplayableAfter === 0, 'nothing is left to convert');
  h.check(R.track2 === '02 Tone (ShowCue)' && R.skips === 0, `the playlist plays it, with nothing skipped (${R.track2}, ${R.skips} skipped)`);
};
