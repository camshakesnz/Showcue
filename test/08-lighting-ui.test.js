'use strict';
// Palettes & FX page (group tiles, quick intensity, FX speed controls, record / clear), FX sliders with
// typed numbers and tap tempo, live FX retuning without a phase jump, and the plot's names and levels.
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
  const show = { format: 'showcue', version: 1, title: 'Lighting UI', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1200);
 RIG
 LightUI.setTab('palettes'); await sleep(200);
 const gt=[...document.querySelectorAll('#palGroups .gtile')]; R.groupTiles=gt.map(t=>t.querySelector('.tname').textContent).slice(0,3);
 gt.find(t=>t.textContent.includes('Front')).click(); await sleep(200);
 R.sel=lighting.selection.join(','); R.tileOn=document.querySelector('#palGroups .gtile.on .tname').textContent;
 // a colour palette, then the intensity box (typed)
 [...document.querySelectorAll('#palCols .tile')].find(t=>t.querySelector('.tname')&&t.querySelector('.tname').textContent==='Red').click(); await sleep(100);
 const ib=document.querySelector('#palSideBody [data-quick="intensity"] .ns-num'); ib.value='65'; ib.dispatchEvent(new Event('change')); await sleep(300);
 R.dim=Math.round(lighting.progValue('fr0','dimmer')*100); R.red=lighting.prog.get('fr0')['@colour']?1:0;
 // record a cue from this page: stays on the page and shows a confirmation
 document.getElementById('palRecord').click(); await sleep(100); document.getElementById('rcOk').click(); await sleep(200);
 R.cues=state.show.cues.length; R.tab=LightUI.tab; R.toast=(document.getElementById('toast')||{}).textContent;
 // Clear
 document.getElementById('palClear').click(); R.selAfterClear1=lighting.selection.length; R.progAfterClear1=lighting.prog.size; document.getElementById('palClear').click(); R.progAfterClear=lighting.prog.size;
 // FX: run Circle on the movers, then type a new speed: it changes without a jump in phase
 const circle=lighting.L.fx.find(f=>f.name==='Circle');
 lighting.select(['mh0','mh1','mh2','mh3']); lighting.progFxApply(circle.id, {}); await sleep(400);
 LightUI.renderPalettes(); await sleep(100);
 const inst=()=>lighting.progFx.get('mh0|position');
 const phase=(i)=>{const t=(performance.now()-i.t0)/1000; return t*(Number(i.def.rate)||60)/60+(Number(i.def.offset)||0);};
 const sp=()=>document.querySelector('#palSideBody [data-fxkey="rate"]');
 R.rate0=inst().def.rate; R.rateShown=sp().querySelector('.ns-num').value; R.unset=sp().classList.contains('unset');
 const p0=phase(inst()); const n=sp().querySelector('.ns-num'); n.value='40'; n.dispatchEvent(new Event('change')); const p1=phase(inst());
 R.rate1=inst().def.rate; R.phaseJump=Math.abs(p1-p0);
 // slider drag
 const rg=sp().querySelector('.ns-range'); rg.value='1000'; rg.dispatchEvent(new Event('input')); R.rateMax=inst().def.rate;
 // reset back to the FX's own speed
 sp().querySelector('.ns-reset').click(); R.rateReset=inst().def.rate; R.resetShown=sp().querySelector('.ns-num').value;
 // tap tempo: four taps half a second apart = 120 BPM
 const tap=sp().querySelector('.ns-tap'); for(let i=0;i<4;i++){tap.click(); await sleep(500);} R.tapRate=inst().def.rate;
 sp().querySelector('.ns-reset').click();
 // editing the FX itself (Edit mode) changes the running effect straight away
 document.getElementById('palEditToggle').click(); [...document.querySelectorAll('#palCols .tile')].find(t=>t.textContent.includes('Circle')&&!t.textContent.includes('fanned')).click(); await sleep(100);
 const ed=[...document.querySelectorAll('#palSideBody .nslider')].find(x=>x.querySelector('.ls-label').textContent==='Speed');
 const en=ed.querySelector('.ns-num'); en.value='33'; en.dispatchEvent(new Event('change'));
 R.fxSaved=circle.rate; R.fxLive=inst().def.rate; R.editing=document.getElementById('palEditor').classList.contains('editing');
 document.querySelector('#palSideBody .paledit-head button').click(); document.getElementById('palEditToggle').click();
 // C on this page clears the programmer too
 for(let k=0;k<2;k++){document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'c',bubbles:true,cancelable:true})); await sleep(50);} R.clearKey=lighting.progFx.size+lighting.prog.size;
 // Programmer tab FX panel has the same controls
 LightUI.setTab('programmer'); document.querySelector('#featTabs [data-feat="fx"]').click(); await sleep(100);
 R.progFxSliders=document.querySelectorAll('#featPanel .nslider').length;
 // plot: names on, hit-testing still lands on the right fixture
 R.namesBtn=document.getElementById('plotLabels').classList.contains('on');
 const cv=document.getElementById('plotCanvas'); const r=cv.getBoundingClientRect(); const W=cv.clientWidth,H=cv.clientHeight;
 const f=lighting.L.fixtures.find(x=>x.id==='bk2'); const nn=lighting.L.fixtures.length; const rr=Math.max(9,Math.min(22,Math.sqrt(W*H/nn)/4)); const pad=rr+8, padB=pad+16+10;
 const x=pad+f.x*(W-2*pad), y=pad+f.y*(H-pad-padB);
 cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+x,clientY:r.top+y,pointerId:1})); cv.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:r.left+x,clientY:r.top+y,pointerId:1}));
 R.hit=lighting.selection.join(',');
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('lightui', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(JSON.stringify(R.groupTiles) === '["All","Front","Back wash"]' && R.sel === 'fr0,fr1,fr2,fr3,fr4,fr5' && R.tileOn === 'Front', `group tiles on the Palettes page select their fixtures (${R.groupTiles})`);
  h.check(R.dim === 65 && R.red === 1, `palette + typed intensity applied to the group (${R.dim}%)`);
  h.check(R.cues === 1 && R.tab === 'palettes' && /Recorded “Look 1” in Main/.test(R.toast || ''), `Record cue from the Palettes page, stays on the page (${R.toast})`);
  h.check(R.selAfterClear1 === 0 && R.progAfterClear1 > 0 && R.progAfterClear === 0, `Clear: first press deselects (programmer kept: ${R.progAfterClear1} fixtures), second empties the programmer`);
  h.check(R.rate0 === 20 && R.rateShown === '20' && R.unset, 'FX speed shows the running FX’s own value until changed');
  h.check(R.rate1 === 40 && R.phaseJump < 0.002, `typed speed applies live without a jump (phase moved ${R.phaseJump})`);
  h.check(R.rateMax === 600 && R.rateReset === 20 && R.resetShown === '20', `slider drag (${R.rateMax}) and ↺ back to the FX’s own speed (${R.rateReset})`);
  h.check(Math.abs(R.tapRate - 120) < 8, `tap tempo sets the speed (${R.tapRate} BPM)`);
  h.check(R.fxSaved === 33 && R.fxLive === 33 && R.editing, 'editing the FX tile changes the running effect straight away');
  h.check(R.clearKey === 0, 'C twice clears the programmer on the Palettes page');
  h.check(R.progFxSliders === 6, 'Programmer FX panel has the speed / size / spread / wings / fan over / blocks sliders');
  h.check(R.namesBtn && R.hit === 'bk2', `plot names on, and clicking a fixture still selects it (${R.hit})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
