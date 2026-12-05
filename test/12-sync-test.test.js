'use strict';
// Audio / video sync test: started from Settings › Video, the screen flashes white and the audio
// output beeps on the same beat; the pill and Stop all stop it.
module.exports = async function (h) {
  const show = { format: 'showcue', version: 1, title: 'Sync', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 await openOutput(1); await sleep(1000);
 openSettings(); await sleep(800); document.querySelector('.set-tabs [data-set="video"]').click(); await sleep(300);
 const sec=document.getElementById('setSync'); R.section=!!sec && sec.textContent.includes('sync test');
 R.boxes=[...sec.querySelectorAll('[data-scr],[data-aud]')].map(c=>(c.dataset.scr?'s'+c.dataset.scr:'a:'+c.dataset.aud)+(c.checked?'*':''));
 sec.querySelector('[data-scr="1"]').checked=true; sec.querySelector('[data-aud="main"]').checked=true; sec.querySelector('#syncPer').value='2';
 sec.querySelector('#syncGo').click(); await sleep(50); R.on=SyncTest.on; R.btn=sec.querySelector('#syncGo').textContent; closeModal();
 R.pill=getComputedStyle(document.getElementById('pillSync')).display!=='none';
 const t0=SyncTest.t0, P=SyncTest.period*1000; const ph=(e)=>{let p=((e-t0)%P+P)%P; return p>P/2?p-P:p;};
 const ep=()=>performance.timeOrigin+performance.now();
 // audio: when does the main output beep? (the long beep is on the flash, every 2 s)
 const loud=[]; const tEnd=ep()+4500; let was=false;
 while(ep()<tEnd){const lv=engine.router.levels(['main']).main[0][0]; const on=lv>0.05; if(on&&!was) loud.push(ep()); was=on; await sleep(4);}
 R.beepPhases=loud.map(e=>Math.round(((e-t0)%1000+1000)%1000>500?((e-t0)%1000+1000)%1000-1000:((e-t0)%1000+1000)%1000));
 R.beeps=loud.length;
 // video: grab the screen near a flash and between flashes
 const bright=async()=>{const r=await window.api.monitorGrab({video:true,width:64}); const it=r.find(x=>x.n===1); if(!it||!it.img) return -1;
   const img=new Image(); img.src='data:image/jpeg;base64,'+it.img; await img.decode(); const c=document.createElement('canvas'); c.width=img.width; c.height=img.height; const g=c.getContext('2d'); g.drawImage(img,0,0);
   const d=g.getImageData(0,0,c.width,c.height).data; let s=0; for(let i=0;i<d.length;i+=4) s+=d[i]; return s/(d.length/4);};
 const samples=[]; const vEnd=ep()+4500;
 while(ep()<vEnd){const a=ep(); const b=await bright(); samples.push([Math.round(ph(a)),Math.round(b)]); await sleep(5);}
 R.brightNearFlash=samples.filter(([p,b])=>b>200).map(([p])=>p);
 R.darkMid=samples.filter(([p,b])=>Math.abs(p)>300).every(([p,b])=>b<120);
 // Stop all stops it
 stopAll(); await sleep(300); R.offAfterStop=!SyncTest.on; R.pillGone=getComputedStyle(document.getElementById('pillSync')).display==='none';
 await sleep(300); R.brightAfter=await bright();
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('sync', { show, js, timeout: 90000 });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.section && (R.boxes || []).some((b) => b.startsWith('s1')) && (R.boxes || []).some((b) => b.startsWith('a:main')), 'Settings › Video has the sync test with screens and audio outputs');
  h.check(R.on && R.btn === 'Stop sync test' && R.pill, 'starts from Settings; top bar shows it is running');
  const ph = R.beepPhases || [];
  // the meter hears a beep slightly early: it's sent ahead by the interface's own delay so it reaches the speakers on the beat
  h.check(R.beeps >= 2 && ph.every((p) => p > -90 && p < 40), `beeps land on the beat (${ph.join(', ')} ms before it reaches the output, the interface delay)`);
  const fl = R.brightNearFlash || [];
  h.check(fl.length >= 1 && fl.every((p) => p > -40 && p < 180) && R.darkMid, `screen flashes white at zero (${fl.join(', ')} ms) and is dark in between`);
  h.check(R.offAfterStop && R.pillGone && R.brightAfter >= 0 && R.brightAfter < 40, 'Stop all stops it and clears the screen');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
