'use strict';
// Lighting tracking when standby skips cues: GO catches the stage up to what the skipped cues set
// (forward skips replay them; the first GO part-way down a list rebuilds from the top), and the
// programmer holding values is called out in show mode.
module.exports = async function (h) {
  const show = { format: 'showcue', version: 1, title: 'Track', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>false; await sleep(1200);
 const L=lighting.L; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 for(let i=0;i<3;i++) L.fixtures.push({id:'f'+i,fid:1+i,name:'Front '+i,profile:'gen:drgb',mode:'4 channel',universe:1,address:1+i*4});
 for(let i=0;i<3;i++) L.fixtures.push({id:'b'+i,fid:11+i,name:'Back '+i,profile:'gen:drgb',mode:'4 channel',universe:1,address:21+i*4});
 L.fixtures.push({id:'s0',fid:21,name:'Special',profile:'gen:drgb',mode:'4 channel',universe:1,address:41});
 lighting.rebuild(); await sleep(200);
 const lc=(num,fix,v)=>makeCue('light',{number:num,name:'L'+num,light:{groups:{},fixtures:Object.fromEntries(fix.map(f=>[f,{dimmer:v}])),fx:[],fade:0}});
 const q1=lc('1',['f0','f1','f2'],0.8), q2=lc('2',['b0','b1','b2'],0.5);
 const grp=makeCue('group',{number:'3',name:'Song',children:[makeCue('light',{name:'in song',preWait:0.2,light:{groups:{},fixtures:{s0:{dimmer:0.6}},fx:[],fade:0}})]});
 const q4=lc('4',['f0'],0.3);
 state.show.cues.push(q1,q2,grp,q4); renderAll();
 const lv=(f)=>Math.round(lighting.current(f,'dimmer')*100);
 // GO 1, then skip 2 and the song, GO 4
 setPlayhead(0); go({noGuard:true}); await sleep(150);
 setPlayhead(3); go({noGuard:true}); await sleep(300);
 R.skip=[lv('f0'),lv('f1'),lv('b0'),lv('s0')];
 // fresh session: clear the stage, first GO part-way down rebuilds from the top
 stopAll(); lighting.stage.clear(); state.lightNext={}; await sleep(100);
 setPlayhead(3); go({noGuard:true}); await sleep(300);
 R.fresh=[lv('f0'),lv('f1'),lv('b0'),lv('s0')];
 // in sequence: no catch-up (a level changed between GOs stays)
 stopAll(); lighting.stage.clear(); state.lightNext={};
 setPlayhead(0); go({noGuard:true}); await sleep(100); lighting.setStage('f1','dimmer',0.1,0); go({noGuard:true}); await sleep(100);
 R.seq=lv('f1');
 // programmer banner in show mode
 lighting.select(['f2']); lighting.progSet({dimmer:1}); setMode('show'); await sleep(50);
 R.banner=(document.getElementById('alertBanner').textContent||'').includes('PROGRAMMER ACTIVE');
 document.querySelector('#alertBanner [data-prog]').click(); await sleep(50);
 R.cleared=lighting.prog.size===0 && !(document.getElementById('alertBanner').textContent||'').includes('PROGRAMMER ACTIVE');
 setMode('edit');
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('trackskip', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(JSON.stringify(R.skip) === '[30,80,50,60]', `skipping cue 2 and a song, GO 4: the stage has what they set (${R.skip})`);
  h.check(JSON.stringify(R.fresh) === '[30,80,50,60]', `first GO part-way down the list rebuilds the tracked look from the top (${R.fresh})`);
  h.check(R.seq === 10, `GO in sequence replays nothing extra (${R.seq}%)`);
  h.check(R.banner && R.cleared, 'show mode warns while the programmer holds values, with a Clear button');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
