'use strict';
// Stage display: the page, live state over Server-Sent Events (running cues with timers, next cue
// with notes, screens, message), screen pictures, OSC /stage/message, and the full-screen window.
const http = require('http');
const dgram = require('dgram');
const path = require('path');
const PORT = 53381, OSC = 53382;

function get(p, binary) {
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
      const parts = []; res.on('data', (d) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: binary ? Buffer.concat(parts) : Buffer.concat(parts).toString() }));
    }).on('error', () => resolve({ status: 0 }));
  });
}
// listen to /events and keep the latest state
function listen() {
  const s = { latest: null, count: 0, req: null };
  s.req = http.get({ host: '127.0.0.1', port: PORT, path: '/events' }, (res) => {
    let buf = '';
    res.on('data', (d) => {
      buf += d.toString();
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); const line = ev.split('\n').find((l) => l.startsWith('data: ')); if (line) { try { s.latest = JSON.parse(line.slice(6)); s.count++; } catch (e) {} } }
    });
  });
  s.req.on('error', () => {});
  return s;
}
function oscMsg(address, args) {
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const str = (t) => pad(Buffer.from(t + '\0').subarray(0, Buffer.byteLength(t) + 1));
  const tags = ',' + args.map((a) => (typeof a === 'number' ? 'i' : 's')).join('');
  const parts = [str(address), str(tags)];
  for (const a of args) { if (typeof a === 'number') { const b = Buffer.alloc(4); b.writeInt32BE(a); parts.push(b); } else parts.push(str(a)); }
  return Buffer.concat(parts);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function (h) {
  const M = h.media();
  const show = { format: 'showcue', version: 1, title: 'VPC Big Show', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [
    { id: 'q1', number: '1', name: 'Walk in', type: 'audio', file: path.join(M, 'long.wav'), preWait: 0, continueMode: 'none' },
    { id: 'q2', number: '2', name: 'Slide', type: 'video', file: path.join(M, 'slide.png'), screens: [1], preWait: 0, continueMode: 'none' },
    { id: 'q3', number: '3', name: 'Opening number', notes: 'Wait for the MC', type: 'audio', file: path.join(M, 'song.wav'), preWait: 0, continueMode: 'none' } ] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1200);
 await openOutput(1); await sleep(600);
 fireCue(findCue('q1').cue); fireCue(findCue('q2').cue); setPlayhead(2);
 // the Stage window sends a message
 document.getElementById('stageBtn').click(); await sleep(300);
 R.dlgUrls=document.querySelectorAll('.modal a[data-url]').length; R.dlgCount=/open now/.test(document.querySelector('.modal').textContent);
 document.getElementById('sdMsg').value='5 minutes'; document.getElementById('sdSend').click();
 R.btnOn=document.getElementById('stageBtn').classList.contains('on');
 await sleep(4500);  // the test reads the stage display meanwhile
 // settings section
 openSettings(); await sleep(600); document.querySelector('.set-tabs [data-set="control"]').click(); await sleep(800);
 R.setSec=/Stage display/.test(document.getElementById('setStage').textContent) && document.getElementById('sdOn').checked;
 // full-screen window on a display
 const ds=await window.api.listDisplays(); R.win=await window.api.stageWindow(ds[0].id);
 let st={}; for(let k=0;k<40;k++){ await sleep(250); st=await window.api.stageStatus(); if(st.clients>=2&&st.window) break; } // the window can take a few seconds to connect on a busy machine
 R.clients=st.clients; R.winOpen=st.window;
 await window.api.stageWindow(null); closeModal();
 await sleep(4000); // OSC message arrives meanwhile
 R.oscMsg=StageFeed.message;
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('stage', { show, js, timeout: 60000, settings: { stageEnabled: true, stagePort: PORT, oscInEnabled: true, oscInPort: OSC } });
  for (let k = 0; k < 60; k++) { const r = await get('/status'); if (r.status === 200) break; await sleep(250); }
  const page = await get('/');
  const s = listen();
  const waitFor = async (fn, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (fn()) return true; } catch (e) {} await sleep(100); } return false; };
  await waitFor(() => s.latest && s.latest.message === '5 minutes' && s.latest.running.length >= 2 && (s.latest.pics || []).length && s.latest.screens.some((x) => x.n === 1 && x.open));
  const st1 = s.latest;
  const pic = await get('/screen/1', true);
  const sock = dgram.createSocket('udp4');
  // the app sends the settings check and stage window next; then the OSC message
  await sleep(4000);
  sock.send(oscMsg('/stage/message', ['Hold please', 1]), OSC, '127.0.0.1');
  await waitFor(() => s.latest && s.latest.message === 'Hold please', 5000);
  const st2 = s.latest;
  sock.close();
  await app.done;
  s.req.destroy();
  const R = app.json()[0] || {};
  h.check(page.status === 200 && /ShowCue stage display/.test(page.body || ''), 'serves the stage display page');
  const run = (st1 && st1.running) || [];
  const walk = run.find((r) => r.name === 'Walk in');
  h.check(walk && walk.kind === 'AUDIO' && walk.dest && walk.elapsed > 0 && walk.duration > 5 && run.some((r) => r.kind === 'STILL' && /Screen 1/.test(r.dest)), `live state: running cues with timers (${run.map((r) => `${r.kind} ${r.name} ${r.elapsed}/${r.duration}`).join(', ')})`);
  h.check(st1 && st1.next && st1.next.name === 'Opening number' && st1.next.notes === 'Wait for the MC' && st1.show === 'VPC Big Show', `next cue and its notes (${st1 && st1.next && st1.next.name})`);
  h.check(st1 && st1.message === '5 minutes' && R.btnOn && R.dlgUrls >= 1, 'message from the Stage window reaches the display');
  h.check(st1 && (st1.screens || []).some((x) => x.n === 1 && x.open) && pic.status === 200 && /jpeg/.test(pic.type || '') && pic.body.length > 500, `screen picture served (${pic.body && pic.body.length} bytes)`);
  h.check(st2 && st2.message === 'Hold please' && st2.flash === true && R.oscMsg === 'Hold please', 'OSC /stage/message sets a flashing message');
  h.check(R.setSec && R.win && R.winOpen && R.clients >= 2, `settings section; full-screen stage window opens (${R.clients} watching)`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
