'use strict';
// Main + backup on one machine (Linux loopback 127.0.0.1 / 127.0.0.2). The backup starts late
// and must catch up mid-song, then follow standby, pause, other lists, clears, a show change,
// ignore its own GO, and report MAIN LOST when the main quits.
module.exports = async function (h) {
  if (process.platform !== 'linux') { console.log('  – skipped (needs Linux loopback addresses)'); return; }
  const M = h.media();
  const linkPort = 54100 + Math.floor(Math.random() * 300);
  const show = { format: 'showcue', version: 1, title: 'Link', settings: { oscDestinations: [] },
    lighting: { fixtures: [], groups: [], palettes: [], fx: [], profiles: {}, outputs: [], plot: { w: 1000, h: 600 } },
    lists: [
      { id: 'main', name: 'Main', cues: [
        { id: 'q1', number: '1', name: 'Song', type: 'audio', file: M + '/long.wav', preWait: 0, continueMode: 'none' },
        { id: 'q2', number: '2', name: 'Two', type: 'memo' }, { id: 'q3', number: '3', name: 'Three', type: 'memo' }, { id: 'q4', number: '4', name: 'Four', type: 'memo' } ] },
      { id: 'hz', name: 'Haze', cues: [{ id: 'h1', number: 'HZ', name: 'Haze', type: 'audio', file: M + '/song.wav', preWait: 0, continueMode: 'none' }] } ] };
  const mainJs = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
 await sleep(1500); go(); await sleep(9000);
 setPlayhead(3); await sleep(1500); setPausedAll(true); await sleep(1000); setPausedAll(false); await sleep(1000);
 fireByNumber('HZ',false); await sleep(1200); runAction({action:'clear-audio',fade:0}); await sleep(1200);
 state.show.title='Changed on main'; markDirty(); await sleep(1200); LinkCtl.sendShowToBackup(); await sleep(1500);
 stopAll(); await sleep(3000); console.log('T JSON '+JSON.stringify({peers:LinkCtl.peerState()})); return 1})()`;
  const backupJs = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); const S=[];
 for(let k=0;k<60;k++){ await sleep(500); if(k===8) go();
   S.push({k,alive:LinkCtl.mainAlive(),run:engine.instances.filter(i=>i.live&&!i.parent).map(i=>i.cue.number+'@'+i.position().toFixed(1)),sb:state.playhead,p:engine.paused,title:state.show.title,banner:($('#linkBanner').textContent||'').trim().slice(0,40)}); }
 console.log('T JSON '+JSON.stringify(S)); return 1})()`;
  const main = h.launch('link-main', { show, js: mainJs, timeout: 120000, settings: { linkPeers: '127.0.0.2', linkBind: '127.0.0.1', linkPort } });
  await h.sleep(7000);
  const backup = h.launch('link-backup', { show, js: backupJs, timeout: 120000, settings: { backupMode: true, linkBind: '127.0.0.2', linkPort } });
  await main.done; await backup.done;
  const S = backup.json()[0] || [];
  const L = backup.logs;
  const has = (f) => S.some(f);
  h.check(L.some((l) => /Caught up with the main: started 1/.test(l) || /↳ 1 Song/.test(l)), 'backup started late and caught up with the song already playing');
  const pos = S.map((s) => s.run.find((r) => r.startsWith('1@'))).filter(Boolean);
  h.check(pos.length > 0 && Number(pos[0].split('@')[1]) > 2, `…at the right point in the song (${pos[0]})`);
  h.check(L.some((l) => /GO ignored – following the main/.test(l)), 'backup ignores its own GO while the main is there');
  h.check(has((s) => s.sb === 3), 'standby move mirrored');
  h.check(has((s) => s.p === true) && S[S.length - 1].p === false, 'pause and resume mirrored');
  h.check(has((s) => s.run.some((r) => r.startsWith('HZ@'))), 'cue in another list mirrored');
  const iClear = S.findIndex((s, i) => i > 0 && S[i - 1].run.length && !s.run.length);
  h.check(iClear > 0, 'clear audio mirrored');
  h.check(S[S.length - 1].title === 'Changed on main', 'changed show copied from the main once nothing was playing');
  const last = S[S.length - 1];
  h.check(last.alive === false && /MAIN LOST/.test(last.banner), 'MAIN LOST shown after the main quits');
  const peers = (main.json()[0] || {}).peers || [];
  h.check(peers[0] && peers[0].alive && peers[0].same, 'main sees the backup linked with the same show');
  h.check(!main.errors.length && !backup.errors.length, `no program errors${[...main.errors, ...backup.errors].join(' | ')}`);
};
