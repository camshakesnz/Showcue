'use strict';
// PANIC shows that it is fading: the button counts down, a banner appears, and fading cues are marked.
const path = require('path');
module.exports = async function (h) {
  const M = h.media();
  const A = (id, file, extra) => ({ id, number: id, name: 'Cue ' + id, type: 'audio', file: path.join(M, file), preWait: 0, continueMode: 'none', loop: true, ...extra });
  const show = { format: 'showcue', version: 1, title: 'Panic', settings: { panicFade: 2 }, lists: [{ id: 'main', name: 'Main', cues: [A('a1', 'long.wav'), A('a2', 'song.wav')] }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 const snap=()=>{const b=document.getElementById('btnPanic'),n=document.getElementById('panicBanner');
   return {text:b.textContent, fading:b.classList.contains('panicking'), hard:b.classList.contains('panic-hard'), banner:!n.classList.contains('hidden'), bannerText:n.textContent,
     rows:document.querySelectorAll('#activeList .act').length, fadingRows:document.querySelectorAll('#activeList .act.fading').length};};
 fireCue(findCue('a1').cue); fireCue(findCue('a2').cue); await sleep(600);
 R.before=snap();
 panic(); await sleep(400); R.during=snap();
 await sleep(800); R.later=snap();
 await sleep(1500); R.after=snap();
 fireCue(findCue('a1').cue); await sleep(600);
 panic(); await sleep(200); panic(); await sleep(250); R.hard=snap();
 await sleep(1700); R.hardAfter=snap();
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('panicfb', { show, js, timeout: 60000 });
  await app.done;
  const R = app.json()[0] || {};
  const b = R.before || {}, d = R.during || {}, l = R.later || {}, a = R.after || {}, x = R.hard || {}, y = R.hardAfter || {};
  h.check(b.text === 'PANIC' && !b.banner && b.rows === 2 && b.fadingRows === 0, `before PANIC: normal button, no banner, nothing marked fading (${b.text})`);
  h.check(d.fading && /^FADING \d\.\ds$/.test(d.text) && d.banner && /fading everything out/.test(d.bannerText), `during the fade the button counts down and the banner shows (${d.text})`);
  h.check(d.fadingRows === 2, `both running cues are marked as fading (${d.fadingRows}/${d.rows})`);
  const n1 = parseFloat((d.text || '').slice(7)), n2 = parseFloat((l.text || '').slice(7));
  h.check(n2 < n1, `the countdown goes down (${d.text} → ${l.text})`);
  h.check(a.text === 'PANIC' && !a.banner && !a.fading && a.rows === 0, `when the fade ends it goes back to normal (${a.text}, ${a.rows} running)`);
  h.check(x.hard && x.text === 'STOPPED' && x.banner && /stopped/.test(x.bannerText) && x.rows === 0, `pressing twice shows STOPPED (${x.text})`);
  h.check(y.text === 'PANIC' && !y.banner, `and then clears (${y.text})`);
};
