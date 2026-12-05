'use strict';
// Fades between cues: audio "fade out other audio" (per output / all, timeline groups left alone),
// video transitions (crossfade, fade through black, cut, layer on top) and video fade-out at the end.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const A = (id, extra) => ({ id, number: id, name: id, type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none', ...extra });
  const V = (id, file, extra) => ({ id, number: id, name: id, type: 'video', file: path.join(M, file), screens: [1], preWait: 0, continueMode: 'none', fadeIn: 0.6, ...extra });
  const show = { format: 'showcue', version: 1, title: 'Fades', settings: { audioOutputs: [{ id: 'main', name: 'Main' }, { id: 'fold', name: 'Foldback' }] }, lists: [{ id: 'main', name: 'Main', cues: [
    A('a1'), A('a2', { output: 'fold' }), A('a3', { fadeOthers: 'output', fadeOthersTime: 0.5, fadeIn: 0.5 }), A('a4', { fadeOthers: 'all', fadeOthersTime: 0.4 }),
    { id: 'g', number: 'g', name: 'Song', type: 'group', preWait: 0, continueMode: 'none', children: [A('g1'), A('g2', { fadeOthers: 'all', fadeOthersTime: 0.3, preWait: 0.3 })] },
    V('v1', 'clip.mp4', { loop: true }), V('v2', 'slide.png', { transition: 'dissolve' }), V('v3', 'clip.mp4', { transition: 'black', loop: true }), V('v4', 'slide.png', { transition: 'cut' }), V('v5', 'clip.mp4', { transition: 'none', loop: true }),
    V('v6', 'clip.mp4', { transition: 'cut', fadeOut: 1.5 }),
    V('old', 'slide.png', { replace: false }) ] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 const inst=(id)=>engine.instances.filter(i=>i.cue.id===id).pop();
 const alive=(id)=>{const i=inst(id); return !!(i&&i.state!=='done');};
 const F=(id)=>fireCue(findCue(id).cue);
 // ---- audio ----
 F('a1'); F('a2'); await sleep(500);
 F('a3'); await sleep(200); R.a1Fading=alive('a1') && inst('a1').gain.gain.value < 0.9; await sleep(700);
 R.a1Gone=!alive('a1'); R.a2Kept=alive('a2'); R.a3Plays=alive('a3');
 F('a4'); await sleep(800); R.allGone=!alive('a2') && !alive('a3'); R.a4Plays=alive('a4');
 stopAll(); await sleep(300);
 // inside a timeline group, the song's own audio isn't faded by a sibling
 F('g'); await sleep(1200); R.groupKept=alive('g1') && alive('g2');
 stopAll(); await sleep(300);
 // ---- video ----
 await openOutput(1); await sleep(800);
 const bright=async()=>{const r=await window.api.monitorGrab({video:true,width:64}); const it=r.find(x=>x.n===1); if(!it||!it.img) return -1;
   const img=new Image(); img.src='data:image/jpeg;base64,'+it.img; await img.decode(); const c=document.createElement('canvas'); c.width=img.width; c.height=img.height; const g=c.getContext('2d'); g.drawImage(img,0,0);
   const d=g.getImageData(0,0,c.width,c.height).data; let s=0; for(let i=0;i<d.length;i+=4) s+=d[i]+d[i+1]+d[i+2]; return Math.round(s/(d.length/4)/3);};
 F('v1'); await sleep(1500); R.v1Bright=await bright();
 // crossfade: the old one goes, the new one starts straight away
 F('v2'); await sleep(150); R.dissolveBothLive=alive('v1')&&alive('v2'); R.v2Started=!!inst('v2').started; await sleep(900); R.dissolveOldGone=!alive('v1');
 // fade through black: old fades, a dark gap, then the new one
 F('v3'); await sleep(250); R.blackNotYet=!inst('v3').started; await sleep(450); R.gap=await bright(); await sleep(1200); R.blackStarted=!!inst('v3').started; R.v2Gone=!alive('v2'); R.after=await bright();
 // cut: instant
 F('v4'); await sleep(120); R.cutOldGone=!alive('v3'); R.cutStarted=!!inst('v4').started;
 // none: layers on top, old stays
 F('v5'); await sleep(800); R.layerKept=alive('v4')&&alive('v5');
 // fade out at the end of a video (6 s clip, 1.5 s fade)
 F('v6'); await sleep(3600); R.v6early=await bright(); await sleep(1700); R.v6faded=inst('v6').autoFaded; R.v6late=await bright();
 // a show saved before transitions: replace=false still layers
 R.oldMode=ShowEngine.videoTransition(findCue('old').cue);
 // inspector shows the new controls
 setMode('edit'); select('v2'); await sleep(100); R.trSel=[...document.querySelectorAll('#inspector select')].some(s=>[...s.options].some(o=>o.textContent==='Fade through black'));
 select('a3'); await sleep(100); R.foSel=[...document.querySelectorAll('#inspector select')].some(s=>[...s.options].some(o=>o.textContent==='Fade out other audio on this output'));
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('fades', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.a1Fading && R.a1Gone && R.a2Kept && R.a3Plays, 'audio: “fade out other audio on this output” fades only that output');
  h.check(R.allGone && R.a4Plays, 'audio: “fade out all other audio” fades every output');
  h.check(R.groupKept, 'audio: cues in the same timeline group are left alone');
  h.check(R.v1Bright > 40 && R.dissolveBothLive && R.v2Started && R.dissolveOldGone, 'video crossfade: new starts at once, old fades out');
  h.check(R.blackNotYet && R.gap < 25 && R.blackStarted && R.v2Gone && R.after > 40, `video fade through black: dark gap (${R.gap}) then the new one (${R.after})`);
  h.check(R.cutOldGone && R.cutStarted, 'video cut: instant');
  h.check(R.layerKept, 'video “none”: layers on top, old keeps going');
  h.check(R.v6faded && R.v6early > 40 && R.v6late < R.v6early * 0.6, `video fades out at the end (${R.v6early} → ${R.v6late})`);
  h.check(R.oldMode === 'none' && R.trSel && R.foSel, 'older shows keep their behaviour; inspector has the new controls');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
