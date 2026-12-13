'use strict';
// Edit station: a second ShowCue gets the show and media from the main, makes changes, copies new media
// to the main and sends a change set. The main applies it on Pull changes as one Undo; a field both
// changed keeps the main's value; a change to a running cue waits until it has finished.
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const media = h.media();
  const port = 54400 + Math.floor(Math.random() * 300);
  const mainDir = h.tmp('esmain');
  fs.mkdirSync(path.join(mainDir, 'Media'));
  fs.copyFileSync(path.join(media, 'song.wav'), path.join(mainDir, 'Media', 'song.wav'));
  const mainShowPath = path.join(mainDir, 'Main show.showcue');
  const cue = (id, number, name, type, extra = {}) => ({ id, number, name, type, preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false, ...extra });
  const mainShow = { format: 'showcue', version: 1, title: 'Main show', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [
    cue('a1', '1', 'Walk-in', 'audio', { file: 'Media/song.wav', level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: 0, loop: false, playlist: false }),
    cue('a2', '2', 'Welcome', 'memo'), cue('a3', '3', 'Old cue', 'memo'), cue('a4', '4', 'Both change me', 'memo'),
    cue('a5', '5', 'Long song', 'audio', { file: path.join(media, 'long.wav'), level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: 0, loop: false, playlist: false }),
    cue('a6', '6', 'End', 'memo')
  ] }] };
  fs.writeFileSync(mainShowPath, JSON.stringify(mainShow));

  const mainJs = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; const R={};
 for(let i=0;i<300&&!EditStation.sets().length;i++) await sleep(100);
 R.got=EditStation.sets().length?EditStation.sets()[0].ops.length:0;
 R.pill=document.getElementById('pillEdit').textContent;
 // the operator changed cue 4 here too, and cue 5 is playing
 findCue('a4').cue.name='Main name'; markDirty(); snapshotNow();
 fireCue(findCue('a5').cue); await sleep(500);
 const before=allCues().length;
 R.rows=EditStation.pullFinish((r)=>r.c.st!=='conflict');
 await sleep(200);
 const cs=allCues();
 R.after={n:cs.length, names:state.show.cues.map(c=>c.number+' '+c.name), a4:findCue('a4').cue.name, a5pre:findCue('a5').cue.preWait, held:EditStation.held().length,
   added:(cs.find(c=>c.name==='New song')||{}).file, groups:lighting.L.groups.map(g=>g.name), a3:!!findCue('a3')};
 R.fileHere=(await window.api.exists([R.after.added]))[0];
 stopAll(); await sleep(1500);
 R.afterStop={a5pre:findCue('a5').cue.preWait, held:EditStation.held().length};
 undo(); undo(); await sleep(100);
 R.undone={n:allCues().length, before, a2:findCue('a2').cue.name, a3:!!findCue('a3')};
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const main = h.launch('esmain', { js: mainJs, timeout: 90000, settings: { editHostEnabled: true, editPort: port, lastShowPath: mainShowPath } });

  const stJs = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; const R={};
 for(let i=0;i<150;i++){ const st=await window.api.editStatus(); if(st.connected) break; await sleep(100); }
 R.connected=(await window.api.editStatus()).connected; await sleep(400);
 R.pill1=document.getElementById('pillEdit').textContent;
 await EditStation.getShow(); await sleep(300);
 R.loaded=state.show.title+' '+allCues().length; R.base=EditStation.hasBase();
 await EditStation.copyMedia(); await sleep(200);
 R.media=(await window.api.exists([resolvePath(findCue('a1').cue.file)]))[0];
 // build on the station
 const L=state.show.cues;
 const nc=makeCue('audio',{number:'2.5',name:'New song',file:${JSON.stringify(path.join(media, 'song2.wav'))}});
 L.splice(2,0,nc);
 findCue('a2').cue.name='Welcome everyone';
 findCue('a4').cue.name='Station name';
 findCue('a5').cue.preWait=2;
 const i3=L.findIndex(c=>c.id==='a3'); L.splice(i3,1);
 const i6=L.findIndex(c=>c.id==='a6'); const six=L.splice(i6,1)[0]; L.splice(1,0,six);
 lighting.L.groups.push({id:'gS',name:'Station group',fixtures:[]});
 markDirty(); await sleep(700);
 R.unsent=EditStation.unsent();
 R.ops=EditStation.diff(JSON.parse(localStorage.getItem('showcue.editBase:'+state.showPath)), (()=>{const d=serialize(); return d;})()).map(o=>EditStation.describe(o));
 await EditStation.sendChanges(); await sleep(500);
 R.unsentAfter=EditStation.unsent();
 for(let i=0;i<200&&!/The main applied/.test(logText());i++) await sleep(100);
 R.applied=logText().split('\\n').filter(l=>/The main applied/.test(l));
 R.dmx=(await window.api.dmxStatus()).blocked;
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const stDir = h.tmp('esst');
  const stShowPath = path.join(stDir, 'Station copy.showcue');
  fs.writeFileSync(stShowPath, JSON.stringify({ format: 'showcue', version: 1, title: 'Empty', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] }));
  await h.sleep(2500);
  const st = h.launch('esst', { js: stJs, timeout: 90000, settings: { editStation: true, editMainHost: '127.0.0.1', editPort: port, lastShowPath: stShowPath, dmxEnabled: true } });
  await Promise.all([main.done, st.done]);
  const M = main.json()[0] || {}, S = st.json()[0] || {};
  h.check(S.connected && /EDIT STATION/.test(S.pill1 || ''), `the station connects to the main (${S.pill1})`);
  h.check(S.loaded === 'Main show 6' && S.base, `the station gets the main’s show (${S.loaded})`);
  h.check(S.media && fs.existsSync(path.join(stDir, 'Media', 'song.wav')), 'Copy media from main copies the show’s media next to the station’s copy');
  h.check(S.dmx === true, 'the station sends no DMX');
  h.check(S.unsent === 7 && S.unsentAfter === 0, `the station counts its changes, and none are left after sending (${S.unsent} → ${S.unsentAfter}: ${JSON.stringify(S.ops)})`);
  h.check(fs.existsSync(path.join(mainDir, 'Media', 'song2.wav')) && fs.statSync(path.join(mainDir, 'Media', 'song2.wav')).size === fs.statSync(path.join(media, 'song2.wav')).size, 'new media is copied into the main’s Media folder first');
  h.check(M.got === 7 && /Pull changes \(7\)/.test(M.pill || ''), `the main shows the changes waiting (${M.pill})`);
  const A = M.after || {};
  h.check(A.added === path.join(mainDir, 'Media', 'song2.wav') && M.fileHere, `the new cue plays the copied file on the main (${A.added})`);
  h.check(JSON.stringify(A.names) === JSON.stringify(['1 Walk-in', '6 End', '2 Welcome everyone', '2.5 New song', '4 Main name', '5 Long song']) && !A.a3, `adds, moves, renames and deletes land in the right places (${JSON.stringify(A.names)})`);
  h.check(A.a4 === 'Main name' && (M.rows || []).filter((r) => r.st === 'conflict').length === 1, 'a field both machines changed keeps the main’s value');
  h.check(A.groups && A.groups.includes('Station group'), 'lighting changes come across (new group)');
  h.check(A.a5pre === 0 && A.held === 1 && M.afterStop && M.afterStop.a5pre === 2 && M.afterStop.held === 0, `a change to the running cue waits until it has finished (${JSON.stringify([A.a5pre, A.held, M.afterStop])})`);
  h.check(M.undone && M.undone.n === M.undone.before && M.undone.a2 === 'Welcome' && M.undone.a3, `Undo takes the applied changes back out (${JSON.stringify(M.undone)})`);
  h.check((S.applied || []).length === 1, `the station hears what the main applied (${JSON.stringify(S.applied)})`);
  h.check(!main.errors.length && !st.errors.length, `no program errors${main.errors.concat(st.errors).length ? ': ' + main.errors.concat(st.errors).join(' | ') : ''}`);
};

