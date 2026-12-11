'use strict';
// "Find missing media…" looks in every cue list, not only the one on screen, and names
// playlist cues whose folder is missing (the top-bar count includes them).
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', version: 1, title: 'Missing', settings: {}, lists: [
    { id: 'big', name: 'Big Show', cues: [{ id: 'b1', number: 'B1', name: 'Gone', type: 'audio', file: path.join(M, 'not-here.wav'), preWait: 0, continueMode: 'none' }] },
    { id: 'util', name: 'Utilities', cues: [{ id: 'u1', number: 'U1', name: 'Memo', type: 'memo', preWait: 0, continueMode: 'none' }] },
    { id: 'pl', name: 'Walk-in', cues: [{ id: 'p1', number: 'P1', name: 'Preshow music', type: 'audio', playlist: true, file: path.join(M, 'no-such-folder'), preWait: 0, continueMode: 'none' }] }
  ] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(2000);
 try {
 const alerts=[]; window.alert=(m)=>alerts.push(String(m)); 
 switchList('util'); await sleep(300);
 R.pill=document.getElementById('pillMissing').textContent;
 R.chose1=missingForRelink().missing.map(x=>x.c.number).join(','); R.alert1=alerts.slice();
 // fix the missing file: now only the playlist is left
 findCue('b1').cue.file=${JSON.stringify(path.join(M, 'long.wav'))}; await refreshMedia(); await sleep(300);
 R.chose2=missingForRelink().missing.length; await relinkMedia(); R.alert2=alerts.slice(R.alert1.length);
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('missing', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  h.check(/2 missing/.test(R.pill || ''), `the top bar counts both (${R.pill})`);
  h.check(R.chose1 === 'B1' && !(R.alert1 || []).length, `a missing file in another list is found (${R.chose1})`);
  h.check(R.chose2 === 0 && /Walk-in › P1 Preshow music/.test((R.alert2 || [])[0] || ''), `a missing playlist folder is named (${((R.alert2 || [])[0] || '').split('\n')[0]})`);
};
