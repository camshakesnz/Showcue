'use strict';
// Smaller backlog fixes: PANIC fades lighting and says so, the RUNNING box shows the last cue fired
// and the live look, "Fire now" skips pre-wait, a fixture can be turned off, the timeline follows the
// running group in edit mode, and DeckLink screens saved by enumeration order move to a stable id.
module.exports = async function (h) {
  const show = { format: 'showcue', version: 1, title: 'Fixes', settings: { panicFade: 0.4 }, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; window.confirm=()=>false; await sleep(1500);
 const L=lighting.L; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 L.fixtures.push({id:'f1',fid:1,name:'Par 1',profile:'gen:drgb',mode:'4 channel',universe:1,address:1});
 L.fixtures.push({id:'f2',fid:2,name:'Par 2',profile:'gen:drgb',mode:'4 channel',universe:1,address:5});
 lighting.rebuild(); await sleep(100);
 const look=makeCue('light',{number:'5',name:'Warm',light:{groups:{},fixtures:{f1:{dimmer:1},f2:{dimmer:1}},fx:[],fade:0}});
 const late=makeCue('light',{number:'6',name:'Late',preWait:5,light:{groups:{},fixtures:{f1:{dimmer:0.5}},fx:[],fade:0}});
 const grp=makeCue('group',{number:'7',name:'Song',children:[makeCue('light',{name:'g1',preWait:0,light:{groups:{},fixtures:{f2:{dimmer:0.3}},fx:[],fade:0}}),makeCue('light',{name:'g2',preWait:3,light:{groups:{},fixtures:{f2:{dimmer:0.4}},fx:[],fade:0}})]});
 const after=makeCue('light',{number:'8',name:'After',light:{groups:{},fixtures:{},fx:[],fade:0}});
 state.show.cues.push(look,late,grp,after); renderAll();
 setPlayhead(0); go({noGuard:true}); await sleep(200);
 R.last=document.getElementById('nowLast').textContent;
 // PANIC fades the lights to defaults and says so
 panic(); await sleep(700);
 R.panic=[Math.round(lighting.current('f1','dimmer')*100), document.getElementById('nowLast').textContent];
 // Fire now skips the 5 s pre-wait
 const fw=findCue(late.id).cue; fireCue(fw,{now:true}); await sleep(200);
 R.fireNow=Math.round(lighting.current('f1','dimmer')*100);
 // turn a fixture off: its channels go to 0 whatever the programmer says
 lighting.select(['f2']); lighting.progSet({dimmer:1}); await sleep(100);
 const before=lighting.out.get(1)[4]; L.fixtures[1].disabled=true; await sleep(150); const off=lighting.out.get(1)[4];
 L.fixtures[1].disabled=false; await sleep(150); R.off=[before,off,lighting.out.get(1)[4]]; lighting.progClear();
 // edit mode: GO a group, the timeline shows it (not the next cue) while it runs
 Timeline.toggle(true); stopAll(); setPlayhead(2); go({noGuard:true}); await sleep(600);
 R.tl=[Timeline.ownerId===grp.id, state.show.cues[state.playhead].id===after.id];
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('fixes', { show, js, env: { SHOWCUE_DECKLINK_MOCK: '1' }, timeout: 60000,
    settings: { videoOutputs: [{ name: 'Projector', displayId: null, enabled: false }, { name: 'LED', displayId: null, enabled: false, decklink: { id: '0:UltraStudio Mock', name: 'UltraStudio Mock', mode: 'Hp25', modeName: '1080p25' } }] } });
  await app.done;
  const R = app.json()[0] || {};
  h.check(/LAST\s+5 Warm/.test(R.last || '') && /LIGHTS\s+5 Warm/.test(R.last || ''), `RUNNING box shows the last cue fired and the live look (${JSON.stringify(R.last)})`);
  h.check(R.panic && R.panic[0] === 0 && /PANIC/.test(R.panic[1]), `PANIC fades the lighting out and says so (${JSON.stringify(R.panic)})`);
  h.check(R.fireNow === 50, `Fire now skips the cue's pre-wait (${R.fireNow}%)`);
  h.check(JSON.stringify(R.off) === '[255,0,255]', `a fixture turned off sends 0, and comes back when turned on (${R.off})`);
  h.check(R.tl && R.tl[0] && R.tl[1], 'edit mode: the timeline follows the running group while standby moves on');
  const saved = JSON.parse(require('fs').readFileSync(require('path').join(app.userData, 'settings.json'), 'utf8'));
  h.check(saved.videoOutputs[1].decklink.id === 'p123', `a DeckLink screen saved by enumeration order moves to the device's persistent id (${saved.videoOutputs[1].decklink.id})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
