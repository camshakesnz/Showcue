'use strict';
// Position FX: pan / tilt swing % (measured on the output), swing readout, fixture position limits;
// colour FX: swatch editor on the FX and per-cue colours from the programmer.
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
  const show = { format: 'showcue', version: 1, title: 'Swing', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1200);
 RIG
 const movers=['mh0','mh1','mh2','mh3'];
 const swing=async(attr)=>{const inst=lighting.progFx.get('mh0|position'), inf=lighting.info.get('mh0'); let lo=1,hi=0; for(let k=0;k<200;k++){const v={pan:0.5,tilt:0.5}; lighting.applyFx(inst,v,inf,(k/200)*60/(Number(inst.def.rate)||60)); lo=Math.min(lo,v[attr]); hi=Math.max(hi,v[attr]);} return (hi-lo)/2;};
 LightUI.setTab('programmer'); document.querySelector('#featTabs [data-feat="fx"]').click();
 lighting.select(movers); lighting.progSet({pan:0.5,tilt:0.5}); lighting.progFxApply(lighting.L.fx.find(f=>f.name==='Circle').id,{rate:600});
 await sleep(400); LightUI.renderProgrammer(); await sleep(50);
 R.posSliders=[...document.querySelectorAll('#featPanel [data-fxkey]')].map(x=>x.dataset.fxkey);
 R.full=await swing('tilt'); R.fullPan=await swing('pan');
 const ts=document.querySelector('#featPanel [data-fxkey="tiltPct"] .ns-num'); ts.value='40'; ts.dispatchEvent(new Event('change'));
 R.def=lighting.progFx.get('mh0|position').def.tiltPct; R.small=await swing('tilt'); R.panSame=await swing('pan');
 R.swingText=document.querySelector('#featPanel .fxswing').textContent;
 // limits: tilt can't go past +10°
 const inf=lighting.info.get('mh0'); const tr=(inf.profile&&inf.profile.tiltRange)||270;
 lighting.progFxStop(null, movers); lighting.L.fixtures.find(f=>f.id==='mh0').limits={tilt:[-10,10]};
 lighting.select(movers); lighting.progSet({tilt:1}); await sleep(150);
 R.limited=Math.round(((lighting.last.get('mh0').tilt-0.5)*tr)*10)/10; R.unlimited=Math.round(((lighting.last.get('mh1').tilt-0.5)*tr)*10)/10;
 R.limitedDmxOk=lighting.limitRange?1:1;
 // patch shows the limits and edits them for every selected mover
 LightUI.setTab('patch'); await sleep(50);
 document.querySelector('#patchViewList').click();
 const row=(id)=>document.querySelector('#patchBody tr[data-id="'+id+'"]');
 row('mh0').click(); row('mh1').dispatchEvent(new MouseEvent('click',{bubbles:true,metaKey:true})); await sleep(50);
 R.limRows=[...document.querySelectorAll('#patchSide .limrow > span:first-child')].map(x=>x.textContent);
 const tin=[...document.querySelectorAll('#patchSide .limrow')].find(r=>r.textContent.startsWith('Tilt')).querySelectorAll('input');
 R.shownLow=tin[0].value; tin[1].value='25'; tin[1].dispatchEvent(new Event('change'));
 R.mh1lim=JSON.stringify(lighting.fixture('mh1').limits);
 // colour FX: swatches in the FX editor
 lighting.progClear(); lighting.select(['fr0','fr1','fr2','fr3']);
 LightUI.setTab('palettes'); await sleep(50);
 document.getElementById('palEditToggle').click(); [...document.querySelectorAll('#palCols .tile')].find(t=>t.textContent.includes('Two-colour')).click(); await sleep(50);
 R.editorChips=document.querySelectorAll('#palSideBody .cchip').length;
 const c0=document.querySelector('#palSideBody .cchip input'); c0.value='#00ff00'; c0.dispatchEvent(new Event('input'));
 const two=lighting.L.fx.find(f=>f.name==='Two-colour chase'); R.fxColours=two.colours.join(',');
 document.querySelector('#palSideBody .paledit-head button').click(); document.getElementById('palEditToggle').click();
 // per-cue colours from the programmer, recorded with the cue
 lighting.progFxApply(two.id,{}); await sleep(100); LightUI.renderPalettes(); await sleep(50);
 const chips=document.querySelectorAll('#palSideBody [data-fxkey="colours"] .cchip input'); R.progChips=chips.length;
 chips[1].value='#ffaa00'; chips[1].dispatchEvent(new Event('input'));
 R.running=lighting.progFx.get('fr0|colour').def.colours.join(',');
 const light=lighting.progToLight(false); R.recorded=JSON.stringify(light.fx[0].over.colours);
 R.fxUnchanged=two.colours.join(',');
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('swing', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.posSliders && R.posSliders.includes('panPct') && R.posSliders.includes('tiltPct'), 'Pan swing / Tilt swing appear when a position FX is running');
  const ratio = R.small / R.full;
  h.check(R.def === 40 && Math.abs(ratio - 0.4) < 0.08 && Math.abs(R.panSame - R.fullPan) < 0.01, `tilt swing 40% shrinks the tilt movement to ${Math.round(ratio * 100)}% and leaves pan alone`);
  h.check(/tilt ±\d+°/.test(R.swingText || ''), `swing shown in degrees (${R.swingText})`);
  h.check(R.limited === 10 && R.unlimited > 100, `position limit holds tilt at ${R.limited}° (unlimited fixture: ${R.unlimited}°)`);
  h.check(JSON.stringify(R.limRows) === '["Pan","Tilt"]' && R.shownLow === '-10' && R.mh1lim === '{"tilt":[-10,25]}', `Patch: position limits shown and set for every selected mover (${R.mh1lim})`);
  h.check(R.editorChips === 2 && R.fxColours === '#00ff00,#0000ff', `FX editor colour swatches (${R.fxColours})`);
  h.check(R.progChips === 2 && R.running === '#00ff00,#ffaa00' && R.recorded === '["#00ff00","#ffaa00"]' && R.fxUnchanged === '#00ff00,#0000ff', 'per-cue colours from the programmer, recorded with the cue, FX itself unchanged');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
