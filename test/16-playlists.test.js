'use strict';
// Playlists: shuffle (new order each time and each loop, no immediate repeat), crossfade between
// tracks (no gap), Next track (menu / OSC), the track name in Active cues, ending without loop.
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const dir = h.tmp('vibes');
  for (const n of ['01 Alpha', '02 Bravo', '03 Charlie', '04 Delta']) fs.copyFileSync(path.join(M, 'song2.wav'), path.join(dir, n + '.wav'));
  const P = (id, extra) => ({ id, number: id, name: 'Pre-show ' + id, type: 'audio', playlist: true, file: dir, preWait: 0, continueMode: 'none', ...extra });
  const show = { format: 'showcue', version: 1, title: 'Vibes', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [
    P('p1', { shuffle: true }), P('p2', { trackXfade: 0.8 }), P('p3', {}), P('p4', { shuffle: true, loop: true }) ] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 const inst=(id)=>engine.instances.filter(i=>i.cue.id===id).pop();
 const names=(i)=>i.playlist.map(p=>p.split(/[\\\\/]/).pop().slice(0,2));
 // shuffle: different orders across plays
 const orders=new Set(), firsts=new Set(); for(let k=0;k<6;k++){ fireCue(findCue('p1').cue); await sleep(250); orders.add(names(inst('p1')).join('')); firsts.add(inst('p1').trackName); R.firstIsPlaylist0=(R.firstIsPlaylist0!==false)&&inst('p1').trackName===inst('p1').playlist[0].split(/[\\\\/]/).pop().replace(/\\.[^.]+$/,''); stopAll(); await sleep(100); }
 R.orders=orders.size; R.firsts=firsts.size; R.nameOrder=[...orders].some(o=>o==='01020304');
 // crossfade: two tracks overlap, no gap in the sound
 fireCue(findCue('p2').cue); await sleep(300);
 const i2=inst('p2'); R.t1=i2.trackName;
 let minLevel=1, overlap=false, t2=null; const t0=performance.now();
 while(performance.now()-t0<2600){ const lv=engine.router.levels(['main']).main[0][1]; if(performance.now()-t0>200) minLevel=Math.min(minLevel,lv); if(i2.outgoing&&i2.outgoing.size) overlap=true; if(i2.trackName!==R.t1&&!t2) t2=i2.trackName; await sleep(15); }
 R.overlap=overlap; R.t2=t2; R.minLevel=Math.round(minLevel*1000)/1000;
 // active cues show the song
 renderActive(); R.active=document.querySelector('#activeList .adest').textContent;
 // Next track (crossfading) from OSC-style command
 const before=i2.trackName; nextTrack('p2'); await sleep(100); R.skipped=i2.trackName!==before; R.skipOverlap=!!(i2.outgoing&&i2.outgoing.size);
 stopAll(); await sleep(300);
 // no crossfade: plays through in order and ends after the last track
 fireCue(findCue('p3').cue); await sleep(200); const i3=inst('p3'); R.p3order=names(i3).join(''); 
 nextTrack('p3'); await sleep(100); R.p3second=i3.trackName;
 await sleep(7000); R.p3done=i3.state==='done';
 // shuffle + loop: a new order on each loop, never the same song twice in a row
 fireCue(findCue('p4').cue); await sleep(200); const i4=inst('p4'); const firstOrder=names(i4).join('');
 let repeats=0, loops=0; const seq=[i4.trackName]; for(let k=0;k<12;k++){ const last=i4.trackName; i4.next(); await sleep(60); seq.push(i4.trackName+"@"+i4.plIndex); if(i4.trackName===last) repeats++; if(i4.plIndex===0) loops++; }
 R.loopRepeats=repeats; R.loops=loops; R.seq=seq.join(",");
 stopAll(); await sleep(200);
 // inspector options
 setMode('edit'); select('p2'); await sleep(100); R.ins=/Shuffle/.test(document.getElementById('inspector').textContent) && /Crossfade between tracks/.test(document.getElementById('inspector').textContent);
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('playlists', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.orders >= 3 && R.firsts >= 2 && R.firstIsPlaylist0, `shuffle: ${R.orders} different orders and ${R.firsts} different first songs in 6 plays`);
  h.check(R.overlap && R.t2 && R.t2 !== R.t1 && R.minLevel > 0.02, `crossfade: tracks overlap (${R.t1} → ${R.t2}) with no gap (lowest level ${R.minLevel})`);
  h.check(/♪/.test(R.active || ''), `Active cues show the song (${R.active})`);
  h.check(R.skipped && R.skipOverlap, 'Next track skips, crossfading');
  h.check(R.p3order === '01020304' && R.p3second === '02 Bravo' && R.p3done, 'without shuffle: name order; Next track; ends after the last track');
  h.check(R.loopRepeats === 0 && R.loops >= 2, `shuffle + loop: ${R.loops} loops, no song twice in a row (${R.seq})`);
  h.check(R.ins, 'inspector has Shuffle and Crossfade between tracks');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
