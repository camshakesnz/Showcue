'use strict';
// Editing an existing light cue: Edit in programmer → adjust → Update cue (merge / replace), the
// Record dialog defaulting to that cue, and Grab from stage (tracked values and running FX).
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
  const show = { format: 'showcue', version: 1, title: 'Edit', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1200);
 RIG
 const front=lighting.L.groups.find(g=>g.id==='gFront').fixtures, back=lighting.L.groups.find(g=>g.id==='gBack').fixtures;
 const red=lighting.L.palettes.find(p=>p.kind==='colour'&&p.name==='Red'), blue=lighting.L.palettes.find(p=>p.kind==='colour'&&p.name==='Blue');
 const circle=lighting.L.fx.find(f=>f.name==='Circle');
 // cue A: front red 80% + movers circling; cue B: back wash blue 50% (front tracks through)
 lighting.select(front); lighting.progSet({dimmer:0.8}); lighting.progPalette(red);
 lighting.select(['mh0','mh1','mh2','mh3']); lighting.progSet({dimmer:1}); lighting.progFxApply(circle.id,{});
 const A=makeCue('light',{number:'10',name:'Opening',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(A);
 lighting.progClear(); lighting.select(back); lighting.progSet({dimmer:0.5}); lighting.progPalette(blue);
 const B=makeCue('light',{number:'11',name:'Verse',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(B);
 lighting.progClear(); lighting.select([]); renderAll();
 // --- edit cue A from its right-click menu ---
 const row=document.querySelector('#cueBody tr[data-id="'+A.id+'"]'); const rr=row.getBoundingClientRect();
 row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:rr.left+100,clientY:rr.top+5}));
 const item=[...document.querySelectorAll('.cmenu .cm-item')].find(d=>d.textContent.includes('Edit in programmer')); R.menuItem=!!item; item.click(); await sleep(100);
 R.tab=LightUI.tab; R.editing=LightUI.editCue&&LightUI.editCue.id===A.id;
 R.loaded=Math.round(lighting.progValue('fr0','dimmer')*100); R.loadedFx=lighting.progFx.has('mh0|position');
 const ub=document.getElementById('progUpdate'); R.btnShown=!ub.classList.contains('hidden'); R.btnText=ub.textContent;
 // adjust and update (merge)
 lighting.select(front); lighting.progSet({dimmer:0.55}); ub.click(); await sleep(50);
 const ex=lighting.expandLight(A.light); R.after=Math.round((ex.get('fr0').dimmer)*100); R.keptColour=!!ex.get('fr0')['@colour']; R.keptFx=(A.light.fx||[]).length;
 R.toast=(document.getElementById('toast')||{}).textContent;
 // the Record dialog offers to update the same cue
 document.getElementById('progRecord').click(); await sleep(100);
 R.dlgTo=(document.querySelector('input[name="rcTo"]:checked')||{}).value; R.dlgCue=document.getElementById('rcCue').value===A.id; closeModal();
 // Clear twice forgets the cue
 document.getElementById('progClear').click(); document.getElementById('progClear').click(); await sleep(50);
 R.forgot=!LightUI.editCue && document.getElementById('progUpdate').classList.contains('hidden');
 // --- grab from stage: play A then B; front's level tracks from A, back's comes from B, movers' circle is running ---
 lighting.fireCue(A.light); lighting.fireCue(B.light); await sleep(200);
 lighting.select([...front.slice(0,2), back[0], 'mh0']); document.getElementById('progGrab').click(); await sleep(50);
 R.gFront=Math.round(lighting.progValue('fr0','dimmer')*100); R.gBack=Math.round(lighting.progValue('bk0','dimmer')*100); R.gFx=lighting.progFx.has('mh0|position');
 R.gNotSel=lighting.prog.has('fr5');
 const rec=lighting.progToLight(false); R.recFx=(rec.fx||[]).length;
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('editcue', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.menuItem && R.tab === 'programmer' && R.editing && R.loaded === 80 && R.loadedFx, 'right-click a light cue › Edit in programmer loads it (values and FX)');
  h.check(R.btnShown && /Update 10 “Opening”/.test(R.btnText || ''), `Update button names the cue (${R.btnText})`);
  h.check(R.after === 55 && R.keptColour && R.keptFx === 1 && /Updated “10 Opening”/.test(R.toast || ''), `Update merges the change, keeps the rest (${R.after}%, colour and FX kept)`);
  h.check(R.dlgTo === 'update' && R.dlgCue, 'Record dialog defaults to updating the cue being edited');
  h.check(R.forgot, 'clearing the programmer stops editing the cue');
  h.check(R.gFront === 55 && R.gBack === 50 && R.gFx && !R.gNotSel && R.recFx === 1, `Grab from stage: tracked ${R.gFront}% from cue 10, ${R.gBack}% from cue 11, the running circle, selected fixtures only`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
