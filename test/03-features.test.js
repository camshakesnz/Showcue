'use strict';
// Cue lists (incl. an old single-list show), saving, backups, recovery copies, templates,
// media check + convert, pre-show check, Companion feedback over OSC.
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const work = h.tmp('feat-media');
  for (const f of ['song.wav', 'song2.wav', 'long.wav', 'clip.mp4', 'clip_prores.mov', 'tone.aiff']) fs.copyFileSync(path.join(M, f), path.join(work, f));
  // an old-format show: plain "cues", no lists
  const show = { format: 'showcue', version: 1, title: 'Features', settings: { oscDestinations: [{ id: 'lx', name: 'Console', host: '127.0.0.1', port: 9000 }] }, cues: [
    { id: 'q1', number: '1', name: 'Song', type: 'audio', file: path.join(work, 'long.wav'), preWait: 0, continueMode: 'none' },
    { id: 'q2', number: '2', name: 'ProRes', type: 'video', file: path.join(work, 'clip_prores.mov'), screens: [1], preWait: 0, continueMode: 'none' },
    { id: 'q3', number: '3', name: 'AIFF', type: 'audio', file: path.join(work, 'tone.aiff'), preWait: 0, continueMode: 'none' },
    { id: 'q4', number: '4', name: 'H264', type: 'video', file: path.join(work, 'clip.mp4'), screens: [1], preWait: 0, continueMode: 'none' } ] };
  const fbPort = 53900 + Math.floor(Math.random() * 90);
  const fb = h.udpListen(fbPort);
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={};
 await sleep(1500);
 R.lists=state.show.lists.map(l=>l.name+':'+l.cues.length); R.keys=Object.keys(serialize());
 addList(); closeModal(); activeList().name='Haze';
 const hz=makeCue('audio',{number:'HZ',name:'Haze loop',file:${JSON.stringify(path.join(work, 'song2.wav'))}}); activeList().cues.push(hz);
 switchList('main');
 go(); await sleep(400); go({listId:state.show.lists[1].id,noGuard:true}); await sleep(400);
 R.running=engine.instances.filter(i=>i.live).map(i=>i.cue.number).sort(); R.ph=[state.playhead,playheadOf(state.show.lists[1])];
 for(let i=0;i<400;i++) activeList().cues.push(makeCue('memo',{number:'M'+i}));
 renderList(); setMode('show'); let t0=performance.now(); for(let i=0;i<40;i++) setPlayhead(10+i); R.standbyMs=(performance.now()-t0)/40; setMode('edit');
 activeList().cues.splice(4); renderAll(); setPlayhead(0); stopAll();
 markDirty(); await save(false); markDirty(); state.show.title='Features 2'; await save(false);
 R.backups=(await window.api.listBackups(state.showPath)).length; R.dirtyAfterSave=state.dirty;
 markDirty(); Safety.lastRecovery=0; Safety.tick(); await sleep(500); R.recovery=(await window.api.recoveryList()).map(r=>r.title);
 await save(false); await sleep(200); R.recoveryAfterSave=(await window.api.recoveryList()).length;
 await window.api.templateSave('Rig', Safety.templateData(false)); const t=await window.api.templateRead('Rig'); R.template=t.lists.map(l=>l.name+':'+l.cues.length);
 await sleep(2500); await MediaCheck.checkCues(); R.unplayable=[...state.unplayable].map(([p,r])=>baseName(p)+'='+r);
 R.conv=[await MediaCheck.convert(${JSON.stringify(path.join(work, 'clip_prores.mov'))},()=>{}), await MediaCheck.convert(${JSON.stringify(path.join(work, 'tone.aiff'))},()=>{})];
 R.files=allCues().filter(c=>c.file).map(c=>c.number+'='+baseName(c.file)); R.unplayableAfter=state.unplayable.size;
 const items=await Preshow.run(); R.preshow=items.map(i=>i.status+' '+i.title);
 await applySettings({feedback:[{enabled:true,host:'127.0.0.1',port:${fbPort},mode:'companion',prefix:'showcue_'}]}); fireCue(findCue('q1').cue); await sleep(1500);
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('features', { show, js, timeout: 150000 });
  await app.done; fb.close();
  const R = app.json()[0] || {};
  h.check(JSON.stringify(R.lists) === '["Main:4"]' && R.keys.includes('lists') && !R.keys.includes('cues'), `old single-list show opens as list “Main” and saves as lists (${R.lists})`);
  h.check(JSON.stringify(R.running) === '["1","HZ"]', `GO runs the list on screen; GO on the Haze list runs its standby (${R.running})`);
  h.check(JSON.stringify(R.ph) === '[1,1]', 'each list keeps its own standby');
  h.check(R.standbyMs < 25, `moving standby on a 400-cue list takes ${R.standbyMs && R.standbyMs.toFixed(1)} ms`);
  // two saves straddling a clock second make two backups (one per second): either is right
  h.check(R.backups >= 1 && R.backups <= 2 && R.dirtyAfterSave === false, `saving over a show keeps a backup (${R.backups})`);
  h.check(JSON.stringify(R.recovery) === '["Features 2"]' && R.recoveryAfterSave === 0, 'unsaved changes get a recovery copy; saving clears it');
  h.check(JSON.stringify(R.template) === '["Main:0","Haze:0"]', 'template keeps list names without cues');
  h.check(R.unplayable && R.unplayable.length === 2 && R.unplayable.some((x) => x.startsWith('clip_prores.mov')) && R.unplayable.some((x) => x.startsWith('tone.aiff')), `ProRes and AIFF detected as unplayable (${R.unplayable})`);
  h.check(JSON.stringify(R.conv) === '[true,true]' && R.unplayableAfter === 0 && R.files.includes('2=clip_prores (ShowCue).mp4') && R.files.includes('3=tone (ShowCue).wav'), 'converted to H.264 and WAV, cues relinked');
  h.check(R.preshow && R.preshow.some((x) => x === 'ok All media plays on this computer') && R.preshow.some((x) => /^bad Screen 1/.test(x)), 'pre-show check runs and flags the unassigned screen');
  const vars = new Map(fb.packets.map((p) => { const s = p.d.toString('latin1').split('\0').filter(Boolean); return [s[0], s[s.length - 1]]; }));
  h.check(vars.get('/custom-variable/showcue_running_number/value') === '1' && /^-0:1\d$/.test(vars.get('/custom-variable/showcue_remaining/value') || ''), `Companion variables sent (running ${vars.get('/custom-variable/showcue_running_number/value')}, remaining ${vars.get('/custom-variable/showcue_remaining/value')})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
