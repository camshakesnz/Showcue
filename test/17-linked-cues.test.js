'use strict';
// Linked cues (cue library): make linked, duplicate / paste as linked, edits copied to every use while
// number / pre-wait / notes stay each cue's own, groups (timeline children), unlink, remove from library,
// save + reopen, undo, inspector banner, list badge and the library window.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', version: 1, title: 'Linked', settings: {}, lists: [
    { id: 'main', name: 'Main', cues: [
      { id: 'a1', number: '1', name: 'Walk-in', type: 'audio', file: path.join(M, 'song.wav'), level: 0, fadeIn: 0, fadeOut: 0, start: 0, end: 0, preWait: 0, continueMode: 'none', notes: 'first' },
      { id: 'l1', number: '2', name: 'Blue wash', type: 'light', light: { values: {} }, preWait: 0, continueMode: 'none', notes: '' },
      { id: 'g1', number: '3', name: 'Song A', type: 'group', preWait: 0, continueMode: 'none', notes: '', children: [
        { id: 'g1a', number: '', name: 'Song', type: 'audio', file: path.join(M, 'song.wav'), level: 0, preWait: 0, continueMode: 'none' },
        { id: 'g1b', number: '3.1', name: 'Hit', type: 'osc', address: '/x', args: '', preWait: 1, continueMode: 'none' }] },
      { id: 'm1', number: '9', name: 'End', type: 'memo', preWait: 0, continueMode: 'none', notes: '' }] },
    { id: 'int', name: 'Interval', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1200);
 try{
 setMode('edit');
 const C=(id)=>findCue(id).cue;
 // make linked + duplicate as linked
 select('a1',{movePlayhead:false}); const e=CueLib.makeLinked(C('a1')); R.tag=CueLib.tag(e);
 CueLib.duplicateLinked(); const d=selected().cue; R.dupLinked=d.link===e.id && d.id!=='a1' && d.number==='' && d.file===C('a1').file;
 d.number='5'; d.preWait=2; d.notes='second'; markDirty();
 R.ownKept=C('a1').number==='1' && C('a1').preWait===0 && C('a1').notes==='first';
 // edit content on the copy -> the original follows
 d.level=-6; d.fadeIn=1.5; d.name='Walk-in music'; markDirty();
 R.contentFollows=C('a1').level===-6 && C('a1').fadeIn===1.5 && C('a1').name==='Walk-in music' && e.cue.level===-6;
 // edit through the inspector of the original
 select('a1',{movePlayhead:false}); await sleep(50);
 R.banner=(document.querySelector('#inspector .linkbanner')||{}).textContent||'';
 const nameIn=document.getElementById('insName'); nameIn.value='Walk-in loop'; nameIn.dispatchEvent(new Event('input'));
 R.inspectorFollows=d.name==='Walk-in loop';
 await sleep(200); R.badges=document.querySelectorAll('#cueBody .link-badge').length;
 // paste: copy pastes as its own cue, Paste as linked keeps the link (into another list)
 select('a1',{movePlayhead:false}); copyCue(false);
 select('m1',{movePlayhead:false}); pasteCue(); R.plainPaste=!selected().cue.link;
 switchList('int'); state.selectedId=null; pasteCue({linked:true}); const p=selected().cue; R.pasteLinked=p.link===e.id;
 R.uses=CueLib.uses(e.id).length; R.usesText=CueLib.usesText(e.id);
 // linked light cue
 switchList('main'); select('l1',{movePlayhead:false}); CueLib.duplicateLinked(); const l2=selected().cue;
 l2.light={values:{f1:{dimmer:80}}}; markDirty(); R.lightFollows=JSON.stringify(C('l1').light)===JSON.stringify(l2.light);
 // linked group: add a timeline cue to one use, it appears in the other with its own id
 select('g1',{movePlayhead:false}); CueLib.duplicateLinked(); const g2=selected().cue;
 g2.children.push({id:newId(),number:'',name:'Flash',type:'osc',address:'/flash',args:'',preWait:2.5,continueMode:'none'}); markDirty();
 const g1=C('g1'); R.groupChild=g1.children.length===3 && g1.children[2].name==='Flash' && g1.children[2].id!==g2.children[2].id;
 R.groupChildIdsKept=g1.children[0].id==='g1a' && g1.children[1].id==='g1b' && g1.children[1].number==='3.1' && g2.children[1].number==='';
 snapshotNow(); g1.children[1].preWait=1.25; markDirty(); R.groupTiming=g2.children[1].preWait===1.25;
 select('g1b',{movePlayhead:false}); await sleep(30); R.childBanner=/Inside linked group/.test(document.getElementById('inspector').textContent);
 // undo the timing change: both go back
 snapshotNow(); undo(); await sleep(50); R.undo=findCue('g1').cue.children[1].preWait===1 && findCue(g2.id).cue.children[1].preWait===1;
 redo(); await sleep(50);
 // save + reopen: library and links survive, paths still work
 const data=serialize(); R.savedLib=data.library.length; await loadShow(JSON.parse(JSON.stringify(data)), state.showPath); await sleep(300);
 const e2=CueLib.entry(e.id); R.reopened=!!e2 && CueLib.uses(e.id).length===3 && findCue('a1').cue.link===e.id && findCue('a1').cue.file===data.lists[0].cues[0].file || (!!e2 && CueLib.uses(e.id).length===3 && /song\\.wav$/.test(findCue('a1').cue.file));
 R.reopenedGroup=CueLib.uses(findCue('g1').cue.link).length===2;
 // reopened cue still edits every use
 findCue('a1').cue.level=-12; markDirty(); R.afterReopen=CueLib.uses(e.id).every(u=>u.cue.level===-12);
 // a fired instance plays
 fireCue(findCue('a1').cue); await sleep(400); R.plays=engine.instances.some(i=>i.cue.id==='a1'&&i.state!=='done'); stopAll(); await sleep(200);
 // unlink one use: edits no longer cross
 const two=CueLib.uses(e.id)[1].cue; CueLib.unlink(two); two.level=-3; markDirty(); R.unlinked=!two.link && findCue('a1').cue.level===-12;
 // library window
 CueLib.open(e.id); await sleep(50); R.libRows=document.querySelectorAll('.libtable tbody tr').length; R.libFocus=!!document.querySelector('.libtable tr.focus'); closeModal();
 // remove from the library: cues stay, unlinked
 const gl=findCue('g1').cue.link; const ge=CueLib.entry(gl); window.confirm=()=>true; CueLib.removeEntry(ge);
 R.removed=!CueLib.entry(gl) && !findCue('g1').cue.link && findCue('g1').cue.children.length===3;
 // right-click menu has the linked items
 const m=cueMenu('a1'); R.menu=JSON.stringify(m.map(x=>x&&x.label));
 }catch(err){R.err=String(err&&err.stack||err);}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('linked', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.tag === 'L1' && R.dupLinked, `make linked (${R.tag}) and Duplicate as linked`);
  h.check(R.ownKept, 'number, pre-wait and notes stay each cue’s own');
  h.check(R.contentFollows && R.inspectorFollows, 'content edits (level, fade, name – also from the inspector) change every use');
  h.check(/Linked cue L1/.test(R.banner || '') && R.badges >= 2, `inspector banner and list badges (${R.badges})`);
  h.check(R.plainPaste && R.pasteLinked && R.uses === 3, `Paste is its own cue; Paste as linked links, across lists (${R.usesText})`);
  h.check(R.lightFollows, 'linked light cue: lighting edits follow');
  h.check(R.groupChild && R.groupChildIdsKept && R.groupTiming, 'linked group: added and retimed timeline cues follow, each use keeps its own child ids and numbers');
  h.check(R.childBanner, 'a cue inside a linked group says so');
  h.check(R.undo, 'undo puts every use back');
  h.check(R.savedLib === 3 && R.reopened && R.reopenedGroup && R.afterReopen, 'save + reopen keeps the library and links');
  h.check(R.plays, 'a linked cue plays');
  h.check(R.unlinked, 'Unlink: that cue stops following');
  h.check(R.libRows === 3 && R.libFocus, `library window lists the entries (${R.libRows})`);
  h.check(R.removed, 'remove from library: its cues stay, unlinked');
  h.check(/Linked cue L1/.test(R.menu || '') && /Duplicate as linked/.test(R.menu || '') && /Paste as linked/.test(R.menu || ''), 'right-click menu has the linked-cue items');
  h.check(!R.err, 'test script ran' + (R.err ? ': ' + R.err : ''));
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
