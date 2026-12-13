'use strict';
// Light cue inspector: double-click a light cue in edit mode to see its fixtures and palettes, open a
// palette (or some or all of the cue) in the programmer, save a palette change everywhere or just in
// this cue, and preview the cue's tracked look on stage, then put the stage back.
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
  const show = { format: 'showcue', version: 1, title: 'Insp', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1200);
 RIG
 const front=lighting.L.groups.find(g=>g.id==='gFront').fixtures, back=lighting.L.groups.find(g=>g.id==='gBack').fixtures;
 const red=lighting.L.palettes.find(p=>p.kind==='colour'&&p.name==='Red'), blue=lighting.L.palettes.find(p=>p.kind==='colour'&&p.name==='Blue');
 lighting.select(front); lighting.progSet({dimmer:0.8}); lighting.progPalette(red);
 const A=makeCue('light',{number:'10',name:'Opening',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(A);
 lighting.progClear(); lighting.select(back); lighting.progSet({dimmer:0.5}); lighting.progPalette(blue);
 const B=makeCue('light',{number:'11',name:'Verse',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(B);
 lighting.progClear(); lighting.select(front); lighting.progSet({dimmer:0.4}); lighting.progPalette(red);
 const C=makeCue('light',{number:'12',name:'Chorus',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(C);
 lighting.progClear(); lighting.select([]); renderAll(); await sleep(100);
 const redBefore=JSON.stringify(red.byFixture.fr0||red.hex);
 // double-click cue 10
 const dbl=(cue)=>{const row=document.querySelector('#cueBody tr[data-id="'+cue.id+'"]'); row.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));};
 dbl(A); await sleep(100);
 const box=document.querySelector('#modalBody .cueinsp');
 R.open=!!box; R.rows=box?box.querySelectorAll('tr[data-fid]').length:0;
 R.palText=box?box.querySelector('.ci-table').textContent:'';
 // edit Red from the inspector, change it, save for just this cue
 box.querySelector('[data-editpal="'+red.id+'"]').click(); await sleep(100);
 R.session=!!(LightUI.tab==='programmer'&&document.querySelector('.palsession'));
 R.sessionText=(document.querySelector('.palsession')||{}).textContent||'';
 lighting.progColour('#00ff00', front); await sleep(50);
 [...document.querySelectorAll('.palsession button')].find(b=>b.textContent==='Just this cue').click(); await sleep(100);
 const exA=lighting.expandLight(A.light), exC=lighting.expandLight(C.light);
 const resA=lighting.resolveSpec('fr0',exA.get('fr0')), resC=lighting.resolveSpec('fr0',exC.get('fr0'));
 R.justCue=[Math.round((resA.green||0)*100),Math.round((resA.red||0)*100),Math.round((resC.red||0)*100), JSON.stringify(red.byFixture.fr0||red.hex)===redBefore, Math.round(resA.dimmer*100)];
 R.reopened=!!document.querySelector('#modalBody .cueinsp');
 closeModal();
 // cue 12: edit Red and update it everywhere
 dbl(C); await sleep(100);
 document.querySelector('#modalBody [data-editpal="'+red.id+'"]').click(); await sleep(100);
 lighting.progColour('#0000ff', front); await sleep(50);
 [...document.querySelectorAll('.palsession button')].find(b=>/everywhere/.test(b.textContent)).click(); await sleep(100);
 const pv=lighting.paletteValuesFor(red,'fr0'); R.everywhere=[Math.round((pv.blue||0)*100),Math.round((pv.red||0)*100)];
 const resA2=lighting.resolveSpec('fr0',lighting.expandLight(A.light).get('fr0')); R.aKept=Math.round((resA2.green||0)*100);
 closeModal();
 // preview cue 11 on stage: tracked from the top (front from 10, back from 11), then put it back
 lighting.stage.clear(); lighting.setStage('bk0','dimmer',0.2,0);
 dbl(B); await sleep(100); document.getElementById('ciPreview').click(); await sleep(100);
 R.prev=[Math.round(lighting.current('fr0','dimmer')*100),Math.round(lighting.current('bk0','dimmer')*100),(document.getElementById('alertBanner').textContent||'').includes('PREVIEWING')];
 document.getElementById('ciPreview').click(); await sleep(800);
 R.back=[Math.round(lighting.current('fr0','dimmer')*100),Math.round(lighting.current('bk0','dimmer')*100),!(document.getElementById('alertBanner').textContent||'').includes('PREVIEWING')];
 closeModal();
 // open two fixtures of cue 10 in the programmer
 dbl(A); await sleep(100);
 const trs=[...document.querySelectorAll('#modalBody tr[data-fid]')]; trs[0].click(); trs[1].click(); await sleep(20);
 R.someText=document.getElementById('ciSome').textContent; document.getElementById('ciSome').click(); await sleep(100);
 R.some=[lighting.prog.size, LightUI.editCue&&LightUI.editCue.id===A.id, LightUI.tab];
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('cueinsp', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.open && R.rows === 6, `double-click a light cue in edit mode opens the inspector with its fixtures (${R.rows})`);
  h.check(/Red/.test(R.palText || '') && /used in 2 cues/.test(R.palText || ''), 'it lists the palettes used and how many cues use each');
  h.check(R.session && /Update palette everywhere \(2 cues\)/.test(R.sessionText || '') && /Just this cue/.test(R.sessionText || ''), 'Edit in programmer opens the palette with “everywhere” or “just this cue”');
  h.check(JSON.stringify(R.justCue) === '[100,0,100,true,80]' && R.reopened, `Just this cue: cue 10 goes green, cue 12 and the palette stay red, level kept (${R.justCue})`);
  h.check(JSON.stringify(R.everywhere) === '[100,0]' && R.aKept === 100, `Update everywhere changes the palette; cue 10 keeps its own values (${R.everywhere}, ${R.aKept})`);
  h.check(JSON.stringify(R.prev) === '[80,50,true]', `Preview puts the tracked look on stage (${R.prev})`);
  h.check(JSON.stringify(R.back) === '[0,20,true]', `Put the stage back restores what was there (${R.back})`);
  h.check(/Open 2 fixtures/.test(R.someText || '') && R.some[0] === 2 && R.some[1] && R.some[2] === 'programmer', `open selected fixtures of the cue in the programmer (${R.some} / ${R.someText})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
