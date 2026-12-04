'use strict';
// Patch, programmer, palettes, light cue fades, FX chase, block cue – checked on the Art-Net and sACN wire.
module.exports = async function (h) {
  const art = h.udpListen(6454), sacn = h.udpListen(5568);
  const js = `(async()=>{
 const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); const mark=(m)=>console.log('T MARK '+m);
 await sleep(1500);
 const L=lighting.L;
 const idx=(await window.api.fixtureIndex()).fixtures;
 const e=idx.find(x=>x.p.includes('Intimidator-Beam-140SR-V2'));
 const mh=Fixtures.parseQxf(await window.api.fixtureRead(e.p),'qlc:'+e.p);
 L.profiles[mh.key]=mh; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 const pars=[],movers=[];
 for(let i=0;i<4;i++){const id='par'+i; L.fixtures.push({id,fid:1+i,name:'Par '+(i+1),profile:'gen:drgb',mode:'4 channel',universe:1,address:1+i*4}); pars.push(id);}
 for(let i=0;i<2;i++){const id='mh'+i; L.fixtures.push({id,fid:101+i,name:'Beam '+(i+1),profile:mh.key,mode:'14 Channel',universe:1,address:101+i*14}); movers.push(id);}
 L.groups.push({id:'gPars',name:'Pars',fixtures:pars},{id:'gMov',name:'Movers',fixtures:movers});
 L.outputs=[{id:'o1',universe:1,protocol:'artnet',dest:'unicast',ip:'127.0.0.1',artnet:0,enabled:true},{id:'o2',universe:1,protocol:'sacn',dest:'unicast',ip:'127.0.0.1',sacnUniverse:1,priority:100,enabled:true}];
 lighting.rebuild(); await sleep(300);
 lighting.select(pars); lighting.progSet({dimmer:1}); lighting.progColour('#ff0000');
 const red=lighting.recordPalette('colour','Red'); lighting.progPalette(red);
 lighting.select(movers); lighting.progSet({dimmer:0.5,pan:0.25,tilt:0.75}); lighting.progColour('#0000ff');
 const light=lighting.progToLight(false);
 const cue=makeCue('light',{number:'L1',name:'Red pars, blue beams',light:{...LightingEngine.emptyLight(),...light,fade:1,block:true}});
 state.show.cues.push(cue);
 lighting.progClear(); await sleep(400);
 mark('fire'); engine.fire(cue); await sleep(1600);
 mark('fx'); lighting.select(pars); lighting.progFxApply(L.fx.find(f=>f.name==='Chase').id,{rate:240}); await sleep(1500);
 lighting.progClear(); await sleep(200);
 const bo=makeCue('light',{name:'Blackout',light:{...LightingEngine.emptyLight(),block:true,fade:0}});
 mark('block'); engine.fire(bo); await sleep(400);
 console.log('T JSON '+JSON.stringify({groups:Object.keys(light.groups||{}), palRef:JSON.stringify(light).includes('"p":"'+(red&&red.id||red)+'"')}));
 return 1})()`;
  const app = h.launch('lighting', { settings: { dmxEnabled: true }, js });
  await app.done; art.close(); sacn.close();
  const A = art.packets, S = sacn.packets;
  h.check(A.length > 50 && S.length > 50, `Art-Net and sACN both sending (${A.length} / ${S.length} packets)`);
  const last = A[A.length - 1] && A[A.length - 1].d;
  h.check(last && last.slice(0, 8).toString('latin1') === 'Art-Net\0' && last.readUInt16LE(8) === 0x5000 && last.readUInt16BE(16) === 512, 'Art-Net packet header (ArtDmx, 512 channels)');
  const sl = S[S.length - 1] && S[S.length - 1].d;
  h.check(sl && sl.length === 638 && sl.slice(4, 16).toString('latin1') === 'ASC-E1.17\0\0\0' && sl.readUInt16BE(113) === 1, 'sACN packet (E1.31, universe 1, 638 bytes)');
  const at = (mark, dt) => { const t = app.marks[mark] + dt * 1000; const p = A.reduce((b, x) => (Math.abs(x.t - t) < Math.abs(b.t - t) ? x : b)); return p.d.slice(18); };
  const pars = (c) => [0, 1, 2, 3].map((i) => [...c.slice(i * 4, i * 4 + 4)]);
  const before = at('fire', -0.1), mid = at('fire', 0.5), full = at('fire', 1.3);
  h.check(pars(before).every((p) => p.every((v) => v === 0)), 'pars dark before the cue');
  h.check(pars(mid).every((p) => p[0] > 60 && p[0] < 200), `pars part-way through a 1 s fade at 0.5 s (dimmer ${pars(mid)[0][0]})`);
  h.check(pars(full).every((p) => p[0] === 255 && p[1] === 255 && p[2] === 0 && p[3] === 0), 'pars full red after the fade');
  h.check(full[100] === 64 && full[102] === 191, `mover pan 25% / tilt 75% (16-bit coarse ${full[100]} / ${full[102]})`);
  const fx = [0.6, 0.75, 0.9, 1.05].map((dt) => pars(at('fx', dt)).map((p) => p[0]));
  h.check(fx.every((row) => row.filter((v) => v > 200).length === 1) && new Set(fx.map((r) => r.indexOf(255))).size > 1, `chase FX moves one par at a time (${fx.map((r) => r.join('')).join(' ')})`);
  const bo = at('block', 0.3);
  h.check(pars(bo).every((p) => p.every((v) => v === 0)), 'block cue returns everything to defaults');
  const sAt = S.reduce((b, x) => (Math.abs(x.t - (app.marks.fire + 1300)) < Math.abs(b.t - (app.marks.fire + 1300)) ? x : b)).d.slice(126);
  h.check(Buffer.compare(full.slice(0, 120), sAt.slice(0, 120)) === 0, 'sACN carries the same levels as Art-Net');
  const j = app.json()[0] || {};
  h.check(j.groups && j.groups.includes('gPars') && j.palRef, 'recording stores values by group and references the palette');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
