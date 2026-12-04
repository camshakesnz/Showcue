'use strict';
// DeckLink pipeline with a simulated card; audio interface and display unplug/replug.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', title: 'DeckLink', settings: { oscDestinations: [] }, lists: [{ id: 'main', name: 'Main', cues: [
    { id: 'v1', number: 'V1', name: 'Clip', type: 'video', file: M + '/clip.mp4', screens: [2], replace: true, fit: 'contain', fadeIn: 0, preWait: 0, continueMode: 'none' } ] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={};
 await sleep(2500);
 R.info=await window.api.decklinkInfo(); R.open=await window.api.openOutputs();
 fireCue(findCue('v1').cue); await sleep(1500); let st=await window.api.decklinkStatus(); const p1=st[2]&&st[2].pushed; await sleep(2000); st=await window.api.decklinkStatus();
 R.fps=(st[2].pushed-p1)/2; R.size=st[2].renderSize; R.bad=await window.api.openOutput(3,null,{id:'nope',mode:'Hp25'});
 // audio interface unplugged and back
 const calls=[]; let present=true;
 engine.router.devices.set('iface',{ctx:{state:'running',setSinkId:(x)=>{calls.push(typeof x==='string'?x:'none');return Promise.resolve()},resume:()=>Promise.resolve(),destination:{maxChannelCount:8,channelCount:8}},channels:8,key:'iface',lost:false,label:'Interface'});
 await applySettings({audioMap:{main:{deviceId:'iface',label:'Interface',ch:1}}});
 navigator.mediaDevices.enumerateDevices=async()=>[{kind:'audiooutput',deviceId:'default',label:'Default'},...(present?[{kind:'audiooutput',deviceId:'iface',label:'Interface'}]:[])];
 await engine.router.checkDevices(); present=false; await engine.router.checkDevices(); await sleep(100);
 R.lostBanner=$('#alertBanner').textContent.trim(); R.lostPill=$('#pillAudio').textContent;
 present=true; await engine.router.checkDevices(); await sleep(100); R.sink=calls; R.backBanner=!$('#alertBanner').classList.contains('hidden');
 // display unplugged and back (screen 1 on the only display)
 const prim=(await window.api.listDisplays())[0]; videoOutputs()[0].displayId=prim.id; await applySettings({videoOutputs:videoOutputs()});
 await openOutput(1); await sleep(1000);
 R.dRemoved=(await window.api.testDisplay('removed',{id:prim.id})).find(x=>x.n===1); await sleep(200); R.dBanner=$('#alertBanner').textContent.trim();
 R.dAdded=(await window.api.testDisplay('added',{id:prim.id,bounds:{x:0,y:0,width:1600,height:1000}})).find(x=>x.n===1); await sleep(500); R.dBannerAfter=!$('#alertBanner').classList.contains('hidden');
 fireCue(findCue('v1').cue); await sleep(1000);
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('decklink', { show, js, env: { SHOWCUE_DECKLINK_MOCK: '1' }, timeout: 90000,
    settings: { videoOutputs: [{ name: 'Projector', displayId: null, enabled: true }, { name: 'LED', displayId: null, enabled: true, decklink: { id: 'p123', name: 'UltraStudio Mock', mode: 'Hp25', modeName: '1080p25' } }, { name: 'Screen 3', enabled: false }] } });
  await app.done;
  const R = app.json()[0] || {};
  h.check(R.info && R.info.available && R.info.devices.length === 1, 'DeckLink device listed');
  h.check(JSON.stringify(R.open) === '[2]', 'DeckLink screen reopened at launch');
  h.check(R.fps >= 20 && R.fps <= 30 && R.size && R.size.width === 1920 && R.size.height === 1080, `video reaches the card at ${R.fps} fps, ${R.size && R.size.width}×${R.size && R.size.height}`);
  h.check(R.bad && /isn’t connected/.test(R.bad.error), 'missing device gives a clear error');
  const fs = require('fs');
  const png = fs.readdirSync(app.snap).find((f) => f.startsWith('decklink'));
  if (png) {
    const buf = fs.readFileSync(path.join(app.snap, png));
    h.check(buf.length > 20000, `last frame sent to the card has a picture (${(buf.length / 1024).toFixed(0)} KB PNG)`);
  } else h.check(false, 'last DeckLink frame captured');
  h.check(/AUDIO INTERFACE DISCONNECTED/.test(R.lostBanner || '') && /DISCONNECTED/.test(R.lostPill || ''), 'unplugged audio interface: red banner and pill');
  h.check(JSON.stringify(R.sink) === '["none","iface"]' && R.backBanner === false, 'its outputs go silent, then back to the interface when it returns');
  h.check(R.dRemoved && R.dRemoved.lost && R.dRemoved.visible === false && /DISPLAY DISCONNECTED/.test(R.dBanner || ''), 'unplugged display: output hidden, banner shown');
  h.check(R.dAdded && !R.dAdded.lost && R.dAdded.visible === true && R.dBannerAfter === false, 'display back: output shown again, banner cleared');
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
