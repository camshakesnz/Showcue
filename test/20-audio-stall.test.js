'use strict';
// An audio device that stops running (device switch, Dante / network change) must not freeze the show:
// ShowCue moves it to a silent output so cues keep moving, GO still works, and the sound comes back
// when the device works again. Changing audio outputs mid-show keeps running cues sounding.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const A = (id, extra) => ({ id, number: id, name: 'Cue ' + id, type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none', loop: true, ...extra });
  const show = { format: 'showcue', version: 1, title: 'Stall', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [A('a1'), A('a2')] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 try {
 const inst=(id)=>engine.instances.filter(i=>i.cue.id===id&&i.live).pop();
 const logs=()=>[...document.querySelectorAll('#log div')].map(d=>d.textContent);
 const lvl=()=>{const l=engine.router.levels(['main']).main; return Math.max(l[0][0], l[1][0]);};
 fireCue(findCue('a1').cue); await sleep(1200);
 R.lvlBefore=lvl();
 applyAudioMap(); await sleep(400);
 R.lvlAfterRemap=lvl();
 // simulate a device that stops: while 'broken', the context won't run on its real device
 // (this test computer has no real audio device to switch back to, so the sink is simulated)
 const d=engine.router.devices.get(''); const ctx=d.ctx;
 const oResume=ctx.resume.bind(ctx), oSuspend=ctx.suspend.bind(ctx), oSet=ctx.setSinkId.bind(ctx);
 let broken=true, sink='';
 Object.defineProperty(ctx,'sinkId',{get:()=>sink,configurable:true});
 ctx.setSinkId=async(x)=>{ if(typeof x==='object'){ await oSet(x); sink=x; return; } sink=x; if(broken) await oSuspend(); };
 ctx.resume=()=> (broken && typeof sink==='string') ? Promise.resolve() : oResume();
 await oSuspend();
 const p0=inst('a1').position(); await sleep(1000); R.stalledMove=inst('a1').position()-p0;
 await sleep(2500);
 R.rescued=!!d.rescued; R.state=ctx.state;
 const p1=inst('a1').position(); await sleep(1000); R.moveAfter=inst('a1').position()-p1;
 fireCue(findCue('a2').cue); await sleep(1200); R.a2pos=inst('a2')&&inst('a2').position();
 R.alert=document.getElementById('alertBanner').textContent.includes('AUDIO DEVICE STOPPED RESPONDING');
 R.logStalled=logs().some(t=>/STOPPED RESPONDING/.test(t));
 broken=false;
 const t0=Date.now(); while(Date.now()-t0<20000 && d.rescued) await sleep(250);
 R.backAfter=(Date.now()-t0)/1000; R.backRescued=!!d.rescued; R.backSink=typeof ctx.sinkId; R.backState=ctx.state;
 R.logBack=logs().some(t=>/working again/.test(t)); await sleep(600); R.kicked=logs().some(t=>/Restarted 2 sounds/.test(t));
 await sleep(300); R.alertGone=!document.getElementById('alertBanner').textContent.includes('AUDIO DEVICE STOPPED RESPONDING');
 const p2=inst('a1').position(); await sleep(800); R.moveEnd=inst('a1').position()-p2;
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('audiostall', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  h.check(R.lvlBefore > 0.01 && R.lvlAfterRemap > 0.01, `changing audio outputs mid-show keeps a running cue sounding (${(R.lvlBefore || 0).toFixed(3)} → ${(R.lvlAfterRemap || 0).toFixed(3)})`);
  h.check(R.stalledMove < 0.3, `a stalled audio device freezes playback at first (moved ${(R.stalledMove || 0).toFixed(2)} s in 1 s)`);
  h.check(R.rescued && R.state === 'running' && R.moveAfter > 0.7, `within a few seconds it is moved to a silent output and the cue moves again (${(R.moveAfter || 0).toFixed(2)} s in 1 s, ${R.state})`);
  h.check(R.a2pos > 0.7, `GO still works while the device is stalled (${(R.a2pos || 0).toFixed(2)} s)`);
  h.check(R.alert && R.logStalled, 'the operator is told (banner and log)');
  h.check(!R.backRescued && R.backSink === 'string' && R.backState === 'running' && R.logBack, `when the device works again the sound goes back to it (${(R.backAfter || 0).toFixed(1)} s)`);
  h.check(R.kicked, 'what was playing is restarted on the device by itself (no pause / resume needed)');
  h.check(R.alertGone && R.moveEnd > 0.5, 'the banner clears and playback carries on');
};
