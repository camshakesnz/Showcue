'use strict';
// Console-style selection and Clear, FX fanning (even spacing, fan over, blocks, mixed selections),
// the Record dialog's destinations and the Looks library, the patch grid, the Audio / Video / Lighting
// tabs and the tabbed Settings.
const fs = require('fs');
const path = require('path');
const RIG = `const L=lighting.L;
 const idx=(await window.api.fixtureIndex()).fixtures;
 const e=idx.find(x=>x.p.includes('Intimidator-Beam-140SR-V2'));
 const mh=Fixtures.parseQxf(await window.api.fixtureRead(e.p),'qlc:'+e.p);
 L.profiles[mh.key]=mh; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 const names=['Front L','Front LC','Front C','Front RC','Front R','Front far R'];
 for(let i=0;i<6;i++) L.fixtures.push({id:'fr'+i,fid:1+i,name:names[i],profile:'gen:drgb',mode:'4 channel',universe:1,address:1+i*4,x:0.1+i*0.16,y:0.78});
 for(let i=0;i<6;i++) L.fixtures.push({id:'bk'+i,fid:11+i,name:'Back wash '+(i+1),profile:'gen:drgb',mode:'4 channel',universe:1,address:31+i*4,x:0.1+i*0.16,y:0.18});
 for(let i=0;i<4;i++) L.fixtures.push({id:'mh'+i,fid:101+i,name:'Beam '+(i+1),profile:mh.key,mode:'14 Channel',universe:1,address:101+i*14,x:0.2+i*0.2,y:0.45});
 lighting.rebuild();
 lighting.autoSetup({groups:true,intensity:true,colours:true,colourList:[['Red','#ff0000'],['Amber','#ffaa00'],['Green','#00ff00'],['Blue','#0050ff'],['Magenta','#ff00ff'],['Cyan','#00ffff'],['Lavender','#b48cff'],['Warm White','#ffd9a0'],['White','#ffffff']],beam:true,position:true,fx:true});
 L.groups.unshift({id:'gFront',name:'Front',fixtures:['fr0','fr1','fr2','fr3','fr4','fr5']},{id:'gBack',name:'Back wash',fixtures:['bk0','bk1','bk2','bk3','bk4','bk5']});
 lighting.rebuild(); await sleep(300);`;
module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', version: 1, title: 'More', settings: {}, lists: [
    { id: 'main', name: 'Main', cues: [
      { id: 'a1', number: '1', name: 'Walk in', type: 'audio', file: path.join(M, 'song.wav'), preWait: 0, continueMode: 'none' },
      { id: 'a2', number: '2', name: 'Bow music', type: 'audio', file: path.join(M, 'song.wav'), preWait: 0, continueMode: 'none' },
      { id: 'a3', number: '3', name: 'Lost', type: 'audio', file: path.join(M, 'nope.wav'), preWait: 0, continueMode: 'none' },
      { id: 'v1', number: '4', name: 'Clip', type: 'video', file: path.join(M, 'clip.mp4'), screens: [1], preWait: 0, continueMode: 'none' },
      { id: 'v2', number: '5', name: 'Slide', type: 'video', file: path.join(M, 'slide.png'), screens: [1], preWait: 0, continueMode: 'none' } ] },
    { id: 'l2', name: 'Lighting', cues: [] } ] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1500);
 RIG
 // ---- tabs ----
 R.topTabs=[...document.querySelectorAll('#tabs > [data-tab]')].map(b=>b.textContent);
 document.querySelector('#tabs > [data-tab="lighting"]').click(); R.lightTab=LightUI.tab; R.subVisible=!document.getElementById('subtabs').classList.contains('hidden');
 document.querySelector('#subtabs [data-tab="patch"]').click(); document.querySelector('#tabs > [data-tab="cues"]').click(); R.subHidden=document.getElementById('subtabs').classList.contains('hidden');
 document.querySelector('#tabs > [data-tab="lighting"]').click(); R.backToPatch=LightUI.tab; R.lightingOn=document.querySelector('#tabs > [data-tab="lighting"]').classList.contains('on');
 // ---- console-style selection on the plot ----
 LightUI.setTab('programmer'); await sleep(200);
 const cv=document.getElementById('plotCanvas'); const cr=cv.getBoundingClientRect(); const W=cv.clientWidth,H=cv.clientHeight; const nn=lighting.L.fixtures.length; const rr=Math.max(9,Math.min(22,Math.sqrt(W*H/nn)/4)); const pad=rr+8, padB=pad+16+10;
 const at=(id)=>{const f=lighting.L.fixtures.find(x=>x.id===id); return [cr.left+pad+f.x*(W-2*pad), cr.top+pad+f.y*(H-pad-padB)];};
 const click=(id)=>{const [x,y]=at(id); cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,pointerId:1})); cv.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,pointerId:1}));};
 lighting.select([]); click('fr0'); click('fr2'); click('bk1'); R.multi=lighting.selection.join(','); click('fr2'); R.toggledOff=lighting.selection.join(',');
 // box adds, click on empty space keeps the selection
 const [x0,y0]=at('mh0'), [x1,y1]=at('mh1');
 cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x0-30,clientY:y0-30,pointerId:1})); cv.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:x1+30,clientY:y1+30,pointerId:1})); cv.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x1+30,clientY:y1+30,pointerId:1}));
 R.boxAdded=lighting.selection.join(',');
 cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:cr.left+5,clientY:cr.top+5,pointerId:1})); cv.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:cr.left+5,clientY:cr.top+5,pointerId:1}));
 R.emptyKeeps=lighting.selection.length;
 const [dx,dy]=at('bk3'); cv.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:dx,clientY:dy})); R.dblOnly=lighting.selection.join(',');
 R.grpbarMax=getComputedStyle(document.getElementById('grpBar')).maxHeight;
 // ---- Clear: deselect first, then the programmer; a quick double press clears everything ----
 lighting.select(['fr0','fr1']); lighting.progSet({dimmer:0.7});
 document.getElementById('progClear').click(); R.c1sel=lighting.selection.length; R.c1prog=lighting.prog.size;
 await sleep(600); lighting.select(['fr0']); document.getElementById('progClear').click(); document.getElementById('progClear').click(); R.dblSel=lighting.selection.length; R.dblProg=lighting.prog.size;
 // ---- FX fanning ----
 const FS=LightingEngine.fanStep; const ph=(n,d)=>Array.from({length:n},(_,i)=>{const r=FS(i,n,d);return Math.round(r.idx/r.nEff*360)});
 R.fan4=ph(4,{}); R.fanOver4=ph(8,{groups:4}); R.blocks2=ph(8,{blocks:2}); R.wings2=ph(8,{wings:2});
 // a circle on 6 pars + 4 movers spaces only the movers
 const circle=lighting.L.fx.find(f=>f.name==='Circle – fanned');
 lighting.select(['fr0','fr1','fr2','fr3','fr4','fr5','mh0','mh1','mh2','mh3']); lighting.progFxApply(circle.id,{});
 R.moverSteps=['mh0','mh1','mh2','mh3'].map(f=>{const i=lighting.progFx.get(f+'|position');return i?i.i+'/'+i.n:'-'}); R.parsInFx=lighting.progFx.has('fr0|position');
 lighting.progClear();
 // ---- record dialog: choose the list ----
 lighting.select(['fr0','fr1']); lighting.progSet({dimmer:0.6});
 LightUI.setTab('palettes'); await sleep(100);
 document.getElementById('palRecord').click(); await sleep(100);
 R.dests=[...document.querySelectorAll('input[name="rcTo"]')].map(i=>i.value);
 const ls=document.getElementById('rcList'); ls.value='l2'; ls.dispatchEvent(new Event('change')); R.posAfterDisabled=document.getElementById('rcPos').options[0].disabled;
 document.getElementById('rcName').value='Haze look'; document.getElementById('rcOk').click(); await sleep(100);
 R.l2=listById('l2').cues.map(c=>c.name); R.mainCount=listById('main').cues.length;
 // update an existing light cue (replace)
 lighting.progSet({dimmer:0.2});
 document.getElementById('palRecord').click(); await sleep(100);
 R.updateOpts=[...document.querySelectorAll('#rcCue option')].map(o=>o.textContent);
 const cueSel=document.getElementById('rcCue'); cueSel.value=listById('l2').cues[0].id; cueSel.dispatchEvent(new Event('change'));
 document.getElementById('rcHow').value='replace'; document.getElementById('rcOk').click(); await sleep(100);
 const upd=listById('l2').cues[0].light; R.updated=JSON.stringify(upd).includes('0.2'); R.l2count=listById('l2').cues.length;
 // store in the Looks library, load it back, add it to the cue list
 document.getElementById('palRecord').click(); await sleep(100);
 document.querySelector('input[name="rcTo"][value="look"]').checked=true; document.getElementById('rcName').value='Front warm'; document.getElementById('rcOk').click(); await sleep(100);
 R.looks=lighting.L.looks.map(l=>l.name);
 const lookTile=[...document.querySelectorAll('#palCols .tile.look')].find(t=>t.textContent.includes('Front warm')); R.lookTile=!!lookTile;
 lighting.progClear(); lighting.select([]); lookTile.click(); await sleep(50);
 R.lookLoaded=Math.round((lighting.progValue('fr0','dimmer')||0)*100); R.lookSel=lighting.selection.join(',');
 lookTile.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:200,clientY:200}));
 R.lookMenu=[...document.querySelectorAll('.cmenu .cm-item .cm-label')].map(x=>x.textContent);
 [...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.textContent.includes('Add to the cue list')).click(); await sleep(50);
 R.lookCue=activeList().cues.some(c=>c.type==='light'&&c.name==='Front warm');
 // ---- patch grid ----
 LightUI.setTab('patch'); await sleep(50); document.getElementById('patchViewGrid').click(); await sleep(50);
 R.gridShown=!document.getElementById('patchGrid').classList.contains('hidden') && document.getElementById('patchTable').classList.contains('hidden');
 R.gridUnis=document.querySelectorAll('.pg-uni').length; R.gridUsed=document.querySelectorAll('.pg-uni .pg-cell.used').length;
 const fr0cell=document.querySelector('.pg-cell.used.start[data-id="fr0"]'); R.fr0at=fr0cell&&fr0cell.dataset.a; fr0cell.click(); R.gridSel=document.querySelectorAll('.pg-cell.used.sel').length;
 const free=document.querySelector('.pg-cell.free[data-a="300"]'); free.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:300}));
 [...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.textContent.startsWith('Move')).click(); await sleep(100);
 R.moved=lighting.fixture('fr0').address; document.getElementById('patchViewList').click();
 // ---- Audio and Video tabs ----
 LightUI.setTab('audio'); await sleep(1500);
 const arows=[...document.querySelectorAll('#tab-audio tr[data-path]')]; R.audioRows=arows.length;
 const song=arows.find(r=>r.dataset.path.endsWith('song.wav')); R.songCues=song.querySelector('.mt-cues').textContent; R.songFmt=song.querySelector('.mt-fmt').textContent; R.songLen=song.querySelectorAll('td.tnum')[0].textContent;
 R.missingSt=arows.find(r=>r.dataset.path.endsWith('nope.wav')).querySelector('.mt-st').textContent;
 R.devs=document.querySelectorAll('#tab-audio .mt-dev option').length;
 song.querySelector('.mt-pv').click(); await sleep(600); R.playing=MediaTab.playing&&MediaTab.playing.endsWith('song.wav'); MediaTab.stop();
 LightUI.setTab('video'); await sleep(1500);
 const vrows=[...document.querySelectorAll('#tab-video tr[data-path]')]; R.videoRows=vrows.length;
 const clip=vrows.find(r=>r.dataset.path.endsWith('clip.mp4')); R.clipFmt=clip.querySelector('.mt-fmt').textContent;
 clip.querySelector('.mt-file').click(); await sleep(100); R.preview=!!document.querySelector('#tab-video .mt-preview video');
 clip.querySelector('.mt-cues a').click(); R.jumped=LightUI.tab+':'+state.selectedId;
 // ---- settings tabs ----
 openSettings(); await sleep(800);
 R.setTabs=[...document.querySelectorAll('.set-tabs [data-set]')].map(b=>b.textContent);
 const visPanes=()=>[...document.querySelectorAll('.set-pane')].filter(p=>!p.classList.contains('hidden')).map(p=>p.dataset.pane);
 R.pane0=visPanes(); document.querySelector('.set-tabs [data-set="lighting"]').click(); R.pane1=visPanes(); R.lightingSettings=document.querySelector('.set-pane[data-pane="lighting"]').textContent.length>50;
 closeModal();
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('more', { show, js, timeout: 120000 });
  await app.done;
  const R = app.json()[0] || {};
  const J = (x) => JSON.stringify(x);
  h.check(J(R.topTabs) === '["Cues","Audio","Video","Lighting"]' && R.lightTab === 'programmer' && R.subVisible && R.subHidden && R.backToPatch === 'patch' && R.lightingOn, `top tabs Cues / Audio / Video / Lighting; Lighting remembers its section (${R.backToPatch})`);
  h.check(R.multi === 'fr0,fr2,bk1' && R.toggledOff === 'fr0,bk1', `plot clicks build up the selection and toggle (${R.multi} → ${R.toggledOff})`);
  h.check(R.boxAdded === 'fr0,bk1,mh0,mh1' && R.emptyKeeps === 4 && R.dblOnly === 'bk3', `box adds (${R.boxAdded}), empty click keeps it, double-click selects one (${R.dblOnly})`);
  h.check(R.grpbarMax === '112px', 'group buttons scroll after three rows');
  h.check(R.c1sel === 0 && R.c1prog === 2 && R.dblSel === 0 && R.dblProg === 0, 'Clear: first press deselects, a double press clears the programmer');
  h.check(J(R.fan4) === '[0,90,180,270]' && J(R.fanOver4) === '[0,90,180,270,0,90,180,270]' && J(R.blocks2) === '[0,0,90,90,180,180,270,270]' && J(R.wings2) === '[0,90,180,270,270,180,90,0]', `fanning: 4 = ${R.fan4}; fan over 4 = ${R.fanOver4}; blocks 2; wings 2`);
  h.check(J(R.moverSteps) === '["0/4","1/4","2/4","3/4"]' && R.parsInFx === false, `a circle on pars + movers spaces just the 4 movers (${R.moverSteps})`);
  h.check(J(R.dests) === '["new","update","look"]' || J(R.dests) === '["new","look"]', `record destinations (${R.dests})`);
  h.check(R.posAfterDisabled === true && J(R.l2) === '["Haze look"]' && R.mainCount === 5, `record into another cue list (${R.l2})`);
  h.check(R.updateOpts && R.updateOpts.includes('Haze look') && R.updated && R.l2count === 1, 'record over an existing light cue (replace)');
  h.check(J(R.looks) === '["Front warm"]' && R.lookTile && R.lookLoaded === 20 && R.lookSel === 'fr0,fr1', `Looks library: stored, shown, loads into the programmer (${R.lookLoaded}%)`);
  h.check(R.lookMenu && R.lookMenu.includes('Replace with the programmer') && R.lookCue, 'look right-click menu, and adding a look to the cue list');
  h.check(R.gridShown && R.gridUnis >= 1 && R.gridUsed > 100 && R.fr0at === '1' && R.gridSel === 4 && R.moved === 300, `patch grid: ${R.gridUsed} channels shown, select, move fixture to 300 (${R.moved})`);
  h.check(R.audioRows === 2 && /1 Walk in/.test(R.songCues) && /2 Bow music/.test(R.songCues) && /48 kHz/.test(R.songFmt) && /16-bit/.test(R.songFmt) && R.songLen === '0:06' && R.missingSt === 'Missing', `Audio tab: ${R.audioRows} files, ${R.songFmt}, ${R.songLen}, missing flagged`);
  h.check(R.devs >= 1 && R.playing, 'Audio tab: listen to a file');
  h.check(R.videoRows === 2 && /640×360/.test(R.clipFmt) && /H264/.test(R.clipFmt) && R.preview && R.jumped === 'cues:v1', `Video tab: ${R.clipFmt}; preview; jump to cue`);
  h.check(J(R.setTabs) === '["General","Audio","Video","Lighting","Control & OSC","Main & backup"]' && J(R.pane0) === '["general"]' && J(R.pane1) === '["lighting"]' && R.lightingSettings, 'Settings in tabs');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
