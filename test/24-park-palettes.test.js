'use strict';
// Park holds fixtures at a level on the rig while programming, without touching cues; and you can
// see which palettes a cue uses, and which cues use a palette.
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
  const show = { format: 'showcue', version: 1, title: 'Park', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>true; await sleep(1200);
 try {
 RIG
 const front=lighting.L.groups.find(g=>g.id==='gFront').fixtures, back=lighting.L.groups.find(g=>g.id==='gBack').fixtures;
 const red=lighting.L.palettes.find(p=>p.kind==='colour'&&p.name==='Red');
 state.settings.dmxEnabled=true;
 const out=(fid)=>Math.round((lighting.last.get(fid)||{})._dim*100);
 const dmx=()=>{const b=lighting.out.get(1); return b?b[0]:-1;};
 // cue A: blue-out – front at 0, back 50% red. cue B: front full.
 lighting.select(front); lighting.progSet({dimmer:0}); lighting.select(back); lighting.progSet({dimmer:0.5}); lighting.progPalette(red);
 const A=makeCue('light',{number:'1',name:'Blue out',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(A);
 lighting.progClear(); lighting.select(front); lighting.progSet({dimmer:1});
 const B=makeCue('light',{number:'2',name:'Front up',light:{...lighting.progToLight(false),fade:0}}); state.show.cues.push(B);
 lighting.progClear(); lighting.select([]); renderAll();
 fireCue(A); await sleep(300); R.beforePark=[out('fr0'),dmx()];
 lighting.select(front); document.getElementById('progPark').click(); await sleep(50);
 document.getElementById('pkLevel').value='70'; document.getElementById('pkSet').click(); await sleep(300);
 R.parked=[out('fr0'),dmx(),lighting.park.size];
 R.banner=document.getElementById('alertBanner').textContent; R.btn=document.getElementById('progPark').textContent;
 R.cueA=lighting.expandLight(A.light).get('fr0').dimmer;
 // program while parked: record a new cue from the back wash only, and grab the front from stage
 lighting.select(back); lighting.progSet({dimmer:0.3}); const C=lighting.progToLight(false); R.recFront=!!(C.fixtures&&C.fixtures.fr0)||Object.values(C.groups||{}).length>1;
 lighting.progClear(); lighting.select(front); lighting.progGrabStage(front); R.grab=lighting.progValue('fr0','dimmer'); lighting.progClear(); lighting.select([]);
 fireCue(B); await sleep(300); R.cueBWhileParked=out('fr0');
 const P=Preshow; R.preshow=typeof P.open==='function';
 setMode('show'); await sleep(300); R.afterShow=[out('fr0'),dmx(),lighting.park.size]; R.bannerGone=!document.getElementById('alertBanner').textContent.includes('PARKED');
 setMode('edit');
 // palettes used
 R.summary=LightUI.lightSummary(A.light);
 select(A.id,{movePlayhead:false}); await sleep(50); R.chips=[...document.querySelectorAll('#inspector .lpal')].map(b=>b.textContent);
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`.replace('RIG', RIG);
  const app = h.launch('park', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  const P = R.parked || [];
  h.check((R.beforePark || [])[0] === 0, `the blue-out cue has the front light out (${R.beforePark})`);
  h.check(P[0] === 70 && Math.abs(P[1] - 179) <= 2 && P[2] === 6, `parking the front at 70% holds it up on the rig (${P})`);
  h.check(/PARKED/.test(R.banner || '') && /6 fixtures held at 70%/.test(R.banner) && /Parked \(6\)/.test(R.btn || ''), `a banner and the Park button show it (${(R.banner || '').slice(0, 60)}…)`);
  h.check(R.cueA === 0 && R.recFront === false && R.grab === 0, `the cue keeps its own 0%, recording leaves the front out, and Grab from stage gets the cue's value (${R.cueA}, ${R.grab})`);
  h.check(R.cueBWhileParked === 70, `a cue firing the front to full doesn't move it while parked (${R.cueBWhileParked}%)`);
  h.check((R.afterShow || [])[0] === 100 && R.afterShow[2] === 0 && R.bannerGone, `going into Show mode offers to release it, and the cue's level comes back (${R.afterShow})`);
  h.check(/^Red — /.test(R.summary || ''), `the cue list shows the palettes a cue uses (${R.summary})`);
  h.check(JSON.stringify(R.chips) === JSON.stringify(['Red']), `the inspector lists them (${R.chips})`);
};
