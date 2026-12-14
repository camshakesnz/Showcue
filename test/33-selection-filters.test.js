'use strict';
// Groups by fixture type, and selection filters (odd, even, left, right…) that narrow whatever is selected.
module.exports = async function (h) {
  const show = { format: 'showcue', version: 1, title: 'Filters', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; await sleep(1200); const R={};
 const L=lighting.L; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 // 8 pars across the stage (fixture 1 stage left … 8 stage right), the even ones upstage; 2 dimmers
 for(let i=1;i<=8;i++) L.fixtures.push({id:'p'+i,fid:i,name:'Par '+i,profile:'gen:drgb',mode:'4 channel',universe:1,address:1+(i-1)*4,x:100*i,y:i%2?400:100});
 L.profiles['gen:dim']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:dimmer')));
 L.fixtures.push({id:'d1',fid:11,name:'Dim 1',profile:'gen:dim',mode:(L.profiles['gen:dim'].modes||[{}])[0].name,universe:1,address:100,x:50,y:50});
 L.fixtures.push({id:'d2',fid:12,name:'Dim 2',profile:'gen:dim',mode:(L.profiles['gen:dim'].modes||[{}])[0].name,universe:1,address:101,x:60,y:50});
 // groups an older version made, one of them used by a cue
 L.groups.push({id:'gOdd',name:'Par odd',fixtures:['p1','p3','p5','p7'],auto:true},{id:'gLeft',name:'Par left',fixtures:['p1','p2','p3','p4'],auto:true});
 state.show.cues.push(makeCue('light',{number:'1',name:'Uses left',light:{groups:{gLeft:{dimmer:1}},fixtures:{},fx:[],fade:0}}));
 lighting.rebuild(); renderAll();
 const fid=()=>lighting.selection.map(id=>L.fixtures.find(f=>f.id===id).fid).sort((a,b)=>a-b);
 const all=['p1','p2','p3','p4','p5','p6','p7','p8'];
 lighting.select(all); LightUI.selFilter('odd'); R.odd=fid();
 LightUI.selFilter('left'); R.oddLeft=fid();
 LightUI.selFilter('back'); R.back1=fid(); LightUI.selFilter('back'); R.back2=fid();
 lighting.select(all); LightUI.selFilter('even'); R.even=fid();
 lighting.select(all); LightUI.selFilter('right'); R.right=fid();
 lighting.select(all); LightUI.selFilter('upstage'); R.up=fid();
 lighting.select(all); LightUI.selFilter('outside'); R.out=fid();
 lighting.select(all); LightUI.selFilter('third'); R.third=fid();
 lighting.select(['p1','p2']); LightUI.selFilter('invert'); R.invert=fid();
 // ◀ ▶ step through the filtered set
 lighting.select(all); LightUI.selFilter('odd'); LightUI.stepSel(1); R.step1=fid(); LightUI.stepSel(1); R.step2=fid();
 // keys on the Programmer tab
 LightUI.setTab('programmer'); await sleep(200);
 lighting.select(all); document.dispatchEvent(new KeyboardEvent('keydown',{key:'e',bubbles:true})); R.keyE=fid();
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',shiftKey:true,bubbles:true})); R.keyLeft=fid();
 R.bar=[...document.querySelectorAll('#selFilters button')].map(b=>b.textContent);
 // OSC / Companion
 lighting.select(all); remoteLight('select/filter/odd',[]); R.osc=fid();
 // auto setup: a group per fixture type, old unused odd/even/left/right groups removed
 const made=lighting.autoSetup({groups:true,removeOld:true});
 R.groups=L.groups.map(g=>g.name).sort(); R.made=made;
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('filters', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  h.check(eq(R.odd, [1, 3, 5, 7]) && eq(R.even, [2, 4, 6, 8]), `odd / even by fixture number (${R.odd} | ${R.even})`);
  h.check(eq(R.oddLeft, [1, 3]), `filters stack: odd, then left (${R.oddLeft})`);
  h.check(eq(R.back1, [1, 3, 5, 7]) && eq(R.back2, [1, 2, 3, 4, 5, 6, 7, 8]), 'back undoes one filter at a time');
  h.check(eq(R.right, [5, 6, 7, 8]) && eq(R.up, [2, 4, 6, 8]) && eq(R.out, [1, 2, 7, 8]) && eq(R.third, [1, 4, 7]), `left/right/upstage/outside from the stage plot, 1 in 3 by number (${R.right} | ${R.up} | ${R.out} | ${R.third})`);
  h.check(eq(R.invert, [3, 4, 5, 6, 7, 8]), `invert swaps to the other fixtures of the same type (${R.invert})`);
  h.check(eq(R.step1, [1]) && eq(R.step2, [3]), `▶ steps through the filtered fixtures (${R.step1}, ${R.step2})`);
  h.check(eq(R.keyE, [2, 4, 6, 8]) && eq(R.keyLeft, [2, 4]), `keys: E even, Shift+← left (${R.keyE} | ${R.keyLeft})`);
  h.check((R.bar || []).includes('Odd') && (R.bar || []).includes('Invert'), `filter buttons under the plot (${(R.bar || []).join(' ')})`);
  h.check(eq(R.osc, [1, 3, 5, 7]), 'OSC /light/select/filter/odd');
  h.check(R.groups && R.groups.some((g) => /^All /.test(g)) && !R.groups.includes('Par odd') && R.groups.includes('Par left') && !R.groups.some((g) => / (even|right)$/.test(g)) && R.made.removed === 1, `auto setup: a group per fixture type; old odd group removed, the one a cue uses kept (${JSON.stringify(R.groups)})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
