'use strict';
// Claude connection: a local MCP server with a token. Reads answer straight away; edits only in edit
// mode with "Allow Claude to edit" on, and only after the operator presses Commit. One Undo reverts one.
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
module.exports = async function (h) {
  const port = 54100 + Math.floor(Math.random() * 300);
  const token = 'test-token-' + Math.random().toString(36).slice(2);
  const media = h.media();
  const show = { format: 'showcue', version: 1, title: 'Claude test', settings: {}, lists: [{ id: 'main', name: 'Main', cues: [
    { id: 'c1', number: '1', name: 'Preshow', type: 'memo', preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false },
    { id: 'c2', number: '2', name: 'Look', type: 'light', preWait: 0, continueMode: 'none', notes: '', color: '', disabled: false, light: { groups: {}, fixtures: {}, fx: [], fade: 2 } }
  ] }, { id: 'l2', name: 'Band', cues: [] }] };
  // the window: patch two fixtures, then answer Commit/Reject cards in order and obey test OSC commands
  const js = `(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); window.confirm=()=>true; await sleep(1200);
 const L=lighting.L; L.profiles['gen:drgb']=JSON.parse(JSON.stringify(Fixtures.GENERIC.find(g=>g.key==='gen:drgb')));
 L.fixtures.push({id:'f1',fid:1,name:'Par 1',profile:'gen:drgb',mode:'4 channel',universe:1,address:1});
 L.fixtures.push({id:'f2',fid:2,name:'Par 2',profile:'gen:drgb',mode:'4 channel',universe:1,address:5});
 L.groups.push({id:'g1',name:'Front',fixtures:['f1','f2']});
 L.palettes.push({id:'p1',number:1,name:'Red',kind:'colour',hex:'#ff0000'});
 lighting.rebuild();
 const answers=[true,false,true,true]; let quit=false;
 window.api.onOscIn((m)=>{ if(m.address==='/test/edits') Claude.setAllowEdits(!!Number(m.args[0])); if(m.address==='/test/undo') undo(); if(m.address==='/test/quit') quit=true; if(m.address==='/test/fire') fireCue(findCue(state.show.cues.find(c=>c.number==='1.5').id).cue); if(m.address==='/test/stop') stopAll(); if(m.address==='/test/edit') setMode('edit',{quiet:true}); });
 console.log('T READY');
 while(!quit){ await sleep(100); const box=document.querySelector('#claudeAsk'); if(box){ await sleep(250); console.log('T JSON '+JSON.stringify({ask:box.innerText})); Claude.answer(answers.shift()); } }
 console.log('T JSON '+JSON.stringify({pill:document.getElementById('pillClaude').textContent, log:logText().split('\\n').filter(l=>/Claude/.test(l))}));
 return 1})()`;
  let ready;
  const readyP = new Promise((r) => { ready = r; });
  const app = h.launch('claude', { show, js, timeout: 90000, settings: { claudeEnabled: true, claudePort: port, claudeToken: token }, onT: (t) => { if (t === 'READY') ready(); } });
  const osc = (a, args) => h.oscSend(app.settings.oscInPort, a, args);

  let session = '';
  const post = (body, opts = {}) => new Promise((resolve) => {
    const b = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Host: opts.host || `127.0.0.1:${port}`,
      ...(opts.noAuth ? {} : { Authorization: 'Bearer ' + (opts.token || token) }), ...(session ? { 'Mcp-Session-Id': session } : {}), 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let d = ''; res.on('data', (x) => { d += x; }); res.on('end', () => { if (res.headers['mcp-session-id']) session = res.headers['mcp-session-id']; let j = null; try { j = JSON.parse(d); } catch (e) {} resolve({ code: res.statusCode, body: j }); });
    });
    req.on('error', (e) => resolve({ code: 0, error: e.code }));
    req.end(b);
  });
  let rid = 1;
  const call = async (name, args = {}) => {
    const r = await post({ jsonrpc: '2.0', id: rid++, method: 'tools/call', params: { name, arguments: args } });
    const res = r.body && r.body.result; if (!res) return { error: true, text: JSON.stringify(r.body) };
    const text = res.content[0].text; let json = null; try { json = JSON.parse(text); } catch (e) {}
    return { error: !!res.isError, text, json };
  };

  await Promise.race([readyP, h.sleep(30000)]);
  h.check((await post({ jsonrpc: '2.0', id: 0, method: 'ping' }, { noAuth: true })).code === 401, 'without the token ShowCue refuses the connection');
  h.check((await post({ jsonrpc: '2.0', id: 0, method: 'ping' }, { token: token.replace(/.$/, 'x') })).code === 401, 'a wrong token is refused');
  h.check((await post({ jsonrpc: '2.0', id: 0, method: 'ping' }, { host: 'evil.example' })).code === 403, 'requests addressed to another host name are refused (no web page can reach it)');
  const init = await post({ jsonrpc: '2.0', id: rid++, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-client', version: '1' } } });
  h.check(init.body && init.body.result && init.body.result.protocolVersion === '2025-06-18' && init.body.result.serverInfo.name === 'showcue' && !!session, 'MCP initialize answers with the protocol and a session');
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const tl = await post({ jsonrpc: '2.0', id: rid++, method: 'tools/list' });
  const names = ((tl.body && tl.body.result && tl.body.result.tools) || []).map((t) => t.name);
  h.check(names.includes('get_show') && names.includes('batch_edit') && !names.some((n) => /fire|go\b/.test(n)), `tools listed, none of them fire cues (${names.length})`);

  const gs = await call('get_show');
  h.check(gs.json && gs.json.title === 'Claude test' && gs.json.lists.length === 2 && gs.json.mode === 'edit' && gs.json.claudeEditsAllowed === false, 'get_show: title, lists, mode, edits off');
  const gl = await call('get_lighting');
  h.check(gl.json && gl.json.fixtures.length === 2 && gl.json.groups[0].name === 'Front' && gl.json.palettes[0].name === 'Red', 'get_lighting: fixtures, groups and palettes');
  const fm = await call('find_media', { folder: media, query: 'song' });
  h.check(fm.json && fm.json.files.some((f) => /song\.wav$/.test(f.path)), 'find_media finds files by name');

  const off = await call('add_cue', { type: 'memo', name: 'Nope' });
  h.check(off.error && /switched off/.test(off.text), 'with “Allow Claude to edit” off, edits are refused');
  osc('/test/edits', [1]); await h.sleep(400);
  const bad = await call('update_cue', { cue: '1', changes: { colourz: 'red' } });
  h.check(bad.error && /no field/.test(bad.text), 'an unknown field is refused without asking the operator');
  const missing = await call('add_cue', { type: 'audio', fields: { file: '/nowhere/x.wav' } });
  h.check(missing.error && /not found/.test(missing.text), 'a media file that doesn’t exist is refused');

  const add = await call('add_cue', { type: 'audio', number: '1.5', name: 'Walk-in', after: '1', fields: { file: path.join(media, 'song.wav'), level: -6, fadeIn: 2 } });
  h.check(add.json && add.json.committed && add.json.added[0].number === '1.5', `Commit adds the cue (${add.text.slice(0, 120)})`);
  const rej = await call('update_cue', { cue: '1.5', changes: { name: 'Renamed' } });
  h.check(rej.error && /Reject/.test(rej.text), 'Reject leaves the show alone');
  const look = await call('set_light_look', { cue: '2', look: [{ group: 'Front', intensity: 80 }, { fixtures: '2', colour: '#00ff00' }, { fixtures: '1', palettes: ['Red'] }], fade: 3 });
  const lc = await call('get_cue', { cue: '2' });
  const lk = lc.json && lc.json.look;
  h.check(look.json && look.json.committed && lk && lk.fade === 3 && lk.groups[0].intensity === '80%' && lk.fixtures.some((f) => f.fixture === 2 && f.green === 1) && lk.fixtures.some((f) => f.fixture === 1 && f['colour palette'] === 'Red'), `set_light_look records groups, colours and palettes (${JSON.stringify(lk)})`);
  const lc1 = await call('list_cues');
  const batch = await call('batch_edit', { summary: 'Tidy up', operations: [
    { tool: 'add_cue', args: { type: 'memo', number: '3', name: 'Interval' } },
    { tool: 'move_cue', args: { cue: '3', to_list: 'Band' } },
    { tool: 'set_cue_enabled', args: { cue: '1', enabled: false } },
    { tool: 'update_cue', args: { cue: '1.5', changes: { continueMode: 'auto-follow', preWait: 1 } } }
  ] });
  const bandAfter = await call('list_cues', { list: 'Band' });
  const mainAfter = await call('list_cues', { list: 'Main' });
  h.check(batch.json && batch.json.committed && batch.json.changes.length === 4 && bandAfter.json.cues.length === 1 && mainAfter.json.cues[0].disabled && mainAfter.json.cues[1].continue === 'auto-follow', 'batch_edit: several changes for one Commit');
  osc('/test/undo'); await h.sleep(500);
  const undone = await call('list_cues', { list: 'Main' });
  const bandUndone = await call('list_cues', { list: 'Band' });
  h.check(JSON.stringify(undone.json.cues) === JSON.stringify(lc1.json.cues) && bandUndone.json.cues.length === 0, 'one Undo reverts the whole batch');

  osc('/test/fire'); await h.sleep(500);
  const busy = await call('update_cue', { cue: '1.5', changes: { name: 'While playing' } });
  h.check(busy.error && /running/.test(busy.text), 'a cue that is running can’t be changed');
  osc('/test/stop'); await h.sleep(600);
  osc('/mode/show'); await h.sleep(400);
  const inShow = await call('delete_cue', { cue: '1.5' });
  h.check(inShow.error && /show mode/.test(inShow.text), 'in show mode Claude can’t change anything');
  const st = await call('get_state');
  h.check(st.json && st.json.mode === 'show' && st.json.standby && st.json.standby.number === '1', 'get_state works in show mode');

  // Claude Desktop's stdio bridge: ShowCue's executable as Node, token from the settings file
  const ELECTRON = require(path.join(h.ROOT, 'node_modules', 'electron'));
  const br = spawn(ELECTRON, [path.join(h.ROOT, 'src', 'mcp-stdio.js')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SHOWCUE_SETTINGS: path.join(app.userData, 'settings.json') }, stdio: ['pipe', 'pipe', 'pipe'] });
  const got = [];
  let bb = ''; br.stdout.on('data', (d) => { bb += d; let i; while ((i = bb.indexOf('\n')) >= 0) { try { got.push(JSON.parse(bb.slice(0, i))); } catch (e) {} bb = bb.slice(i + 1); } });
  br.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bridge-test' } } }) + '\n');
  br.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  br.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_show', arguments: {} } }) + '\n');
  for (let i = 0; i < 50 && got.length < 2; i++) await h.sleep(100);
  br.stdin.end(); setTimeout(() => { try { br.kill(); } catch (e) {} }, 500);
  const g2 = got.find((m) => m.id === 2);
  h.check(got.find((m) => m.id === 1 && m.result) && g2 && /Claude test/.test(g2.result.content[0].text), 'the stdio bridge for Claude Desktop reaches ShowCue');

  osc('/test/quit');
  await app.done;
  const R = app.json();
  const asks = R.filter((x) => x.ask).map((x) => x.ask);
  h.check(asks.length === 4 && /Add audio cue 1\.5 “Walk-in” after cue 1/.test(asks[0]) && /Commit/.test(asks[0]) && /Tidy up/.test(asks[3]), `the operator sees what each change does (${JSON.stringify(asks[0])})`);
  const fin = R.find((x) => x.pill) || {};
  h.check(/Claude: connected/.test(fin.pill || '') && (fin.log || []).some((l) => /Claude: Add audio cue/.test(l)) && (fin.log || []).some((l) => /rejected/.test(l)), `pill shows the connection, log records Claude’s changes (${fin.pill})`);
  h.check(!app.errors.length, `no program errors${app.errors.length ? ': ' + app.errors.join(' | ') : ''}`);
};
