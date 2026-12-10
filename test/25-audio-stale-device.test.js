'use strict';
// An output saved with a device that isn't connected any more: the banner names it, Settings shows it
// as not connected (not as the first device in the list), choosing another device clears the banner,
// and a device that only changed its ID (same name) is relinked by itself.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', version: 1, title: 'Stale', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [{ id: 'a1', number: '1', name: 'Song', type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none', loop: true }] }] };
  const settings = { audioMap: { main: { deviceId: 'gone-device-id', label: 'Dante Virtual Soundcard', ch: 1 } }, audioDeviceId: 'gone-device-id', audioDeviceLabel: 'Dante Virtual Soundcard' };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 try {
 const banner=()=>document.getElementById('alertBanner').textContent, pill=()=>document.getElementById('pillAudio').textContent;
 fireCue(findCue('a1').cue); await sleep(4500);
 R.banner1=banner(); R.pill1=pill();
 openSettings(); await sleep(300); document.querySelector('[data-set="audio"]').click(); await sleep(800);
 const sel=document.querySelector('#setAudioOuts select.ad'); R.shown=sel.selectedOptions[0].textContent;
 // pick the computer's own output
 const other=[...sel.options].find(o=>!o.textContent.includes('not connected')); sel.value=other.value; sel.dispatchEvent(new Event('change')); await sleep(800);
 closeModal(); await sleep(300);
 R.banner2=banner(); R.pill2=pill();
 // same device, new ID: relinked by name
 const real=navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
 navigator.mediaDevices.enumerateDevices=async()=>[...(await real()), {kind:'audiooutput',deviceId:'new-id-for-speakers',label:'MacBook Air Speakers (Built-in)',groupId:'x'}];
 await applySettings({audioMap:{main:{deviceId:'old-id-for-speakers',label:'MacBook Air Speakers (Built-in)',ch:1}}});
 await relinkAudioByName(); await sleep(200);
 R.relinked=state.settings.audioMap.main.deviceId;
 navigator.mediaDevices.enumerateDevices=real;
 R.log=[...document.querySelectorAll('#log div')].map(d=>d.textContent).some(t=>/new device ID/.test(t));
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('stale', { show, js, settings, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  h.check(/DISCONNECTED/.test(R.banner1 || '') && /Dante Virtual Soundcard/.test(R.banner1), `the banner names the missing device (${(R.banner1 || '').slice(0, 80)})`);
  h.check(/Dante Virtual Soundcard \(not connected\)/.test(R.shown || ''), `Settings shows it as not connected (${R.shown})`);
  h.check(!/DISCONNECTED/.test(R.banner2 || '') && !/DISCONNECTED/.test(R.pill2 || ''), `choosing another device clears the banner and the pill (${R.pill2})`);
  h.check(R.relinked === 'new-id-for-speakers' && R.log, `a device with a new ID but the same name is relinked by itself (${R.relinked})`);
};
