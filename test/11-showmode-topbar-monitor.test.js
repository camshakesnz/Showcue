'use strict';
// Show mode group expand, the top bar fitting long names / scrolling notes / resizing, the active cue
// type labels, and the monitor (audio meters, screen pictures).
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const long = 'Act two finale – everybody on stage for the big company number with confetti cannons and the full band';
  const notes = Array.from({ length: 14 }, (_, i) => `Note line ${i + 1}: check the stage manager's cue light before going`).join('\n');
  const show = { format: 'showcue', version: 1, title: 'Top', settings: { audioOutputs: [{ id: 'main', name: 'Main PA' }, { id: 'fold', name: 'Foldback' }] }, lists: [{ id: 'main', name: 'Main', cues: [
    { id: 'g1', number: '1', name: long, notes, type: 'group', preWait: 0, continueMode: 'none', children: [
      { id: 'g1a', number: '', name: 'Song', type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none' },
      { id: 'g1b', number: '', name: 'Light change', type: 'memo', preWait: 2, continueMode: 'none' } ] },
    { id: 'q2', number: '2', name: 'Short', type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none' },
    { id: 'q3', number: '3', name: 'Slide', type: 'video', file: path.join(M, 'slide.png'), screens: [1], preWait: 0, continueMode: 'none' } ] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 // show mode: the group's arrow opens it
 setMode('show'); setPlayhead(0); await sleep(100);
 const kids=()=>[...document.querySelectorAll('#cueBody tr.child')].filter(r=>r.offsetParent!==null).length;
 R.kids0=kids(); document.querySelector('#cueBody [data-twist="g1"]').click(); await sleep(50); R.kids1=kids();
 document.querySelector('#cueBody [data-twist="g1"]').click(); await sleep(50); R.kids2=kids();
 // top bar: a long name fits (shrinks, then wraps), notes scroll
 await sleep(200);
 const nm=document.getElementById('standbyName'), nt=document.getElementById('standbyNotes');
 R.nameFont=parseFloat(nm.style.fontSize); R.nameFits=nm.scrollHeight<=nm.clientHeight+2 || !!nm.title; R.nameLines=Math.round(nm.clientHeight/(R.nameFont*1.15));
 R.notesScroll=getComputedStyle(nt).overflowY; R.notesOverflow=nt.scrollHeight>nt.clientHeight;
 // short name: bigger font; dragging the bar below the top bar makes it bigger still
 setPlayhead(1); await sleep(200); R.shortFont=parseFloat(nm.style.fontSize);
 const bar=document.querySelector('.splitter[data-split="gobar"]'); const br=bar.getBoundingClientRect(); const h0=document.getElementById('gobar').getBoundingClientRect().height;
 bar.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,clientX:br.left+50,clientY:br.top+2}));
 window.dispatchEvent(new MouseEvent('mousemove',{clientX:br.left+50,clientY:br.top+62})); window.dispatchEvent(new MouseEvent('mouseup',{}));
 await sleep(300); R.barGrow=Math.round(document.getElementById('gobar').getBoundingClientRect().height-h0); R.bigFont=parseFloat(nm.style.fontSize);
 // active cues: type label and where it goes
 setMode('edit'); fireCue(findCue('q2').cue); await sleep(500);
 R.kb=document.querySelector('#activeList .kb')&&document.querySelector('#activeList .kb').textContent; R.dest=document.querySelector('#activeList .adest')&&document.querySelector('#activeList .adest').textContent;
 // monitor: open by default, a meter per output, and it moves with sound
 R.monOpen=!document.getElementById('monitor').classList.contains('hidden');
 R.outs=[...document.querySelectorAll('#monitor .mon-name')].map(x=>x.textContent);
 await sleep(600);
 const mask=document.querySelector('#monitor .mbar[data-k="a:main|0"] .mmask'); R.mainLevel=100-parseFloat(mask.style.width||'100');
 const fmask=document.querySelector('#monitor .mbar[data-k="a:fold|0"] .mmask'); R.foldLevel=100-parseFloat(fmask.style.width||'100');
 stopAll(); await sleep(200);
 // a screen picture once a screen is open
 await openOutput(1); await sleep(800); fireCue(findCue('q3').cue); await sleep(2500);
 const img=document.querySelector('#monitor .mon-scr[data-n="1"] img'); R.pic=(img.src||'').slice(0,22); R.picLen=(img.src||'').length; R.closed=document.querySelector('#monitor .mon-scr[data-n="1"]').classList.contains('closed');
 // pictures can be turned off; hiding the monitor
 Monitor.setPictures(false); await sleep(100); R.nopic=!!document.querySelector('#monitor .mon-pic.nopic'); Monitor.setPictures(true);
 document.getElementById('monToggle').click(); R.hidden=document.getElementById('monitor').classList.contains('hidden'); document.getElementById('monToggle').click();
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('topbar', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.kids0 === 0 && R.kids1 === 2 && R.kids2 === 0, `show mode: the group arrow opens and closes it (${R.kids0} → ${R.kids1} → ${R.kids2})`);
  h.check(R.nameFits && R.nameFont < 40 && R.nameLines <= 2, `long standby name fits (${R.nameFont}px, ${R.nameLines} lines)`);
  h.check(R.notesScroll === 'auto' && R.notesOverflow, 'long notes scroll');
  h.check(R.shortFont > R.nameFont && R.barGrow === 60 && R.bigFont > R.shortFont, `top bar resizes (+${R.barGrow}px) and the name grows with it (${R.shortFont} → ${R.bigFont}px)`);
  h.check(R.kb === 'AUDIO' && R.dest === '→ Main PA', `active cue shows its kind and output (${R.kb} ${R.dest})`);
  h.check(R.monOpen && JSON.stringify(R.outs) === '["Main PA","Foldback"]', `monitor has a meter per output (${R.outs})`);
  h.check(R.mainLevel > 30 && R.foldLevel === 0, `meters move with the sound on Main PA (${Math.round(R.mainLevel)}%) and not on Foldback (${R.foldLevel}%)`);
  h.check(R.pic === 'data:image/jpeg;base64' && R.picLen > 500 && !R.closed, 'monitor shows a picture of the open screen');
  h.check(R.nopic && R.hidden, 'pictures can be turned off, and the monitor hidden');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
