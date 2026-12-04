'use strict';
// Right-click menus, cue cut / copy / paste, resizable panels and columns, and the log panel
// (which no longer pops open by itself).
const fs = require('fs');
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const work = h.tmp('ui-media');
  fs.copyFileSync(path.join(M, 'long.wav'), path.join(work, 'long.wav'));
  const show = { format: 'showcue', version: 1, title: 'UI', settings: { panicFade: 0.2 }, lists: [
    { id: 'main', name: 'Main', cues: [
      { id: 'q1', number: '1', name: 'Song', type: 'audio', file: path.join(work, 'long.wav'), preWait: 0, continueMode: 'none' },
      { id: 'q2', number: '2', name: 'Memo', type: 'memo', preWait: 0, continueMode: 'none' } ] },
    { id: 'l2', name: 'Haze', cues: [] } ] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={};
 window.confirm=()=>true; await sleep(1500);
 const labels=()=>[...document.querySelectorAll('.cmenu')].map(m=>[...m.querySelectorAll('.cm-item')].map(d=>d.querySelector('.cm-label').textContent));
 const ctx=(el,x,y)=>{const r=el.getBoundingClientRect();const ev=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x??r.left+20,clientY:y??r.top+5,button:2});el.dispatchEvent(ev);return ev.defaultPrevented;};
 const clickItem=(label)=>{const d=[...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.querySelector('.cm-label').textContent===label);if(d)d.click();return !!d;};
 const row=(id)=>document.querySelector('#cueBody tr[data-id="'+id+'"]');
 // log: warnings and PANIC don't open it, they count on the Log button
 R.logOpen0=!document.getElementById('logPanel').classList.contains('hidden');
 log('test warning','err'); fireCue(findCue('q1').cue); await sleep(300); panic(); await sleep(400);
 R.logOpenAfterPanic=!document.getElementById('logPanel').classList.contains('hidden');
 R.badge=document.getElementById('logBadge').textContent; R.badgeShown=!document.getElementById('logBadge').classList.contains('hidden');
 document.getElementById('logToggle').click(); R.logOpenAfterClick=!document.getElementById('logPanel').classList.contains('hidden'); R.badgeAfterOpen=!document.getElementById('logBadge').classList.contains('hidden');
 // cue menu (edit mode)
 R.prevented=ctx(row('q2')); R.selected=state.selectedId; R.menu1=labels()[0];
 R.escKeptMenuSafe=true; fireCue(findCue('q1').cue); await sleep(300);
 document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); await sleep(300);
 R.menuClosedByEsc=!document.querySelector('.cmenu'); R.stillRunningAfterEsc=engine.isRunning('q1'); stopAll(); await sleep(200);
 // copy + paste via the menu, then cut
 ctx(row('q2')); clickItem('Copy'); R.clip=!!cueClip;
 ctx(row('q2')); clickItem('Paste “Memo” after'); R.afterPaste=state.show.cues.map(c=>c.number+':'+c.name);
 R.newId=state.show.cues[2].id!=='q2'; await sleep(600);
 select(state.show.cues[2].id); copyCue(true); R.afterCut=state.show.cues.length; await sleep(600);
 undo(); R.afterUndo=state.show.cues.length;
 // submenus: colour
 ctx(row('q2')); const colRow=[...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.textContent.includes('Colour')); colRow.dispatchEvent(new MouseEvent('mouseenter')); await sleep(250);
 R.levels=document.querySelectorAll('.cmenu').length; clickItem('Red'); R.colour=findCue('q2').cue.color;
 // move to another list
 ctx(row('q2')); const mv=[...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.textContent.includes('Move to cue list')); mv.click(); await sleep(50); clickItem('Haze');
 R.lists=state.show.lists.map(l=>l.name+':'+l.cues.length);
 // empty area, list tab, input fields
 ctx(document.getElementById('listWrap'),undefined,undefined); R.areaMenu=labels()[0]; ContextMenu.close();
 ctx(document.querySelector('.ltab[data-list]')); R.tabMenu=labels()[0]; ContextMenu.close();
 select('q1'); await sleep(100); R.inputPrevented=ctx(document.getElementById('insName'));
 // timeline marker/empty menu
 Timeline.toggle(true); Timeline.setOwner('q1'); await sleep(1200);
 const cv=document.getElementById('tlCanvas'); const cr=cv.getBoundingClientRect(); ctx(cv,cr.left+cr.width/2,cr.top+cr.height-20); R.tlMenu=labels()[0];
 clickItem('Add cue here'); await sleep(100); R.tlGroup=findCue(Timeline.ownerId).cue.type; R.tlKids=(findCue(Timeline.ownerId).cue.children||[]).length;
 // show mode: no editing items
 setMode('show'); ctx(row(state.show.cues[0].id)); R.showMenu=labels()[0]; ContextMenu.close(); setMode('edit');
 Layout.setLogOpen(false); await sleep(50);
 // resize the timeline by dragging its bar, then reset with a double-click
 const bar=document.querySelector('.splitter[data-split="timeline"]'); const br=bar.getBoundingClientRect(); const h0=document.getElementById('timeline').getBoundingClientRect().height;
 bar.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,clientX:br.left+50,clientY:br.top+2}));
 window.dispatchEvent(new MouseEvent('mousemove',{clientX:br.left+50,clientY:br.top-48})); window.dispatchEvent(new MouseEvent('mouseup',{}));
 R.tlGrow=Math.round(document.getElementById('timeline').getBoundingClientRect().height-h0);
 R.saved=JSON.parse(localStorage.getItem('showcue.layout')).panels.timeline;
 bar.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); R.tlReset=Math.round(document.getElementById('timeline').getBoundingClientRect().height);
 // a huge log can't squash the cue list
 Layout.set('log',3000); Layout.fit(); R.mainH=document.getElementById('main').clientHeight;
 // cue list column
 const th=document.querySelector('#cueTable th.c-target'); const g=th.querySelector('.col-grip'); const gr=g.getBoundingClientRect(); const w0=th.getBoundingClientRect().width;
 g.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,clientX:gr.left+3,clientY:gr.top+3}));
 window.dispatchEvent(new MouseEvent('mousemove',{clientX:gr.left-37,clientY:gr.top+3})); window.dispatchEvent(new MouseEvent('mouseup',{}));
 R.colGrow=Math.round(th.getBoundingClientRect().width-w0);
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('ui', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.logOpen0 === false && R.logOpenAfterPanic === false && R.badgeShown && Number(R.badge) >= 1, `log stays closed after a warning and PANIC; Log button shows ${R.badge}`);
  h.check(R.logOpenAfterClick === true && R.badgeAfterOpen === false, 'clicking Log opens it and clears the count');
  h.check(R.prevented && R.selected === 'q2' && ['Fire now', 'Cut', 'Copy', 'Duplicate', 'Colour', 'Delete', 'Insert cue after'].every((x) => (R.menu1 || []).includes(x)), `right-click on a cue selects it and shows its menu (${(R.menu1 || []).join(', ')})`);
  h.check(R.menuClosedByEsc && R.stillRunningAfterEsc, 'Esc closes the menu without triggering PANIC');
  h.check(R.clip && JSON.stringify(R.afterPaste) === '["1:Song","2:Memo",":Memo"]' && R.newId, `copy / paste a cue (${R.afterPaste})`);
  h.check(R.afterCut === 2 && R.afterUndo === 3, 'cut removes the cue and undo brings it back');
  h.check(R.levels === 2 && R.colour === '#ef4444', 'submenu: colour set from the menu');
  h.check(JSON.stringify(R.lists) === '["Main:2","Haze:1"]', `cue moved to another list from the menu (${R.lists})`);
  h.check((R.areaMenu || []).includes('Add cue') && (R.tabMenu || []).includes('Rename…'), 'empty list area and list tabs have menus');
  h.check(R.inputPrevented === false, 'text boxes keep the normal Cut / Copy / Paste menu');
  h.check((R.tlMenu || []).includes('Add cue here') && R.tlGroup === 'group' && R.tlKids === 2, `timeline right-click adds a cue at that point (${R.tlGroup}, ${R.tlKids} cues)`);
  h.check(R.showMenu && R.showMenu.includes('Fire now') && !R.showMenu.includes('Delete') && !R.showMenu.includes('Cut'), `show mode menu has no editing (${(R.showMenu || []).join(', ')})`);
  h.check(R.tlGrow === 50 && R.saved >= 300 && R.tlReset === 268, `timeline resized by dragging (+${R.tlGrow}px), kept, and reset by double-click (${R.tlReset}px)`);
  h.check(R.mainH >= 100, `cue list keeps its room when the log is made huge (${R.mainH}px)`);
  h.check(R.colGrow === 40, `cue list column resized (+${R.colGrow}px)`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
