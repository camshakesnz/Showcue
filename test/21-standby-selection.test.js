'use strict';
// Standby can follow the selection (default) or stay put while the operator clicks ahead.
module.exports = async function (h) {
  const M = (id) => ({ id, number: id, name: 'Memo ' + id, type: 'memo', preWait: 0, continueMode: 'none' });
  const show = { format: 'showcue', version: 1, title: 'Standby', settings: {}, lists: [{ id: 'main', name: 'Main', cues: ['1', '2', '3', '4', '5', '6'].map(M) }] };
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));const R={}; await sleep(1500);
 try {
 const sb=()=>state.show.cues[state.playhead]&&state.show.cues[state.playhead].number;
 const sel=()=>selected()&&selected().cue.number;
 const click=(n)=>document.querySelector('#cueBody tr[data-id="'+n+'"]').click();
 const key=(k)=>document.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}));
 click('3'); R.followOn=[sb(),sel()];
 document.querySelector('#listTabs .lfollow').click(); await sleep(50);
 R.chip=document.querySelector('#listTabs .lfollow').textContent; R.setting=state.show.settings.standbyFollowsSelection;
 click('5'); R.clickOff=[sb(),sel()];
 R.rows=[document.querySelector('#cueBody tr.playhead').dataset.id, document.querySelector('#cueBody tr.selected').dataset.id];
 go(); await sleep(400); R.afterGo=[sb(),sel()];
 key(']'); R.next=[sb(),sel()]; key('['); key('['); R.prev=[sb(),sel()];
 key('Enter'); R.enter=[sb(),sel()];
 click('2'); go(); await sleep(400); R.goParked=[sb(),sel()];
 setStandbyFollows(true); click('1'); R.followAgain=[sb(),sel()];
 } catch(e){R.err=String(e.stack||e)}
 console.log('T JSON '+JSON.stringify(R)); return 1})()`;
  const app = h.launch('standby', { show, js, timeout: 40000 });
  await app.done;
  const R = app.json()[0] || {};
  if (R.err) console.log(R.err);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  h.check(eq(R.followOn, ['3', '3']), `by default clicking a cue makes it standby (${R.followOn})`);
  h.check(R.setting === false && /fixed/.test(R.chip || ''), `the chip turns following off (${R.chip})`);
  h.check(eq(R.clickOff, ['3', '5']) && eq(R.rows, ['3', '5']), `with it off, clicking selects without moving standby (${R.clickOff})`);
  h.check(eq(R.afterGo, ['4', '5']), `GO fires standby and moves it on, leaving the selection where it was (${R.afterGo})`);
  h.check(eq(R.next, ['5', '5']) && eq(R.prev, ['3', '5']), `] and [ move standby (${R.next} / ${R.prev})`);
  h.check(eq(R.enter, ['5', '5']), `Return makes the selected cue standby (${R.enter})`);
  h.check(eq(R.goParked, ['6', '2']), `GO again fires standby, not the clicked cue (${R.goParked})`);
  h.check(eq(R.followAgain, ['1', '1']), `turning it back on: clicking sets standby again (${R.followAgain})`);
};
