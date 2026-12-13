'use strict';
// stdio bridge for MCP clients that start a local program (Claude Desktop's claude_desktop_config.json).
// Run with ShowCue's own executable and ELECTRON_RUN_AS_NODE=1 (Settings › Control › Claude shows the
// exact config). Reads JSON-RPC lines on stdin and passes them to the Claude connection in the running
// ShowCue at http://127.0.0.1:<port>/mcp, with the token from ShowCue's settings file.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

function settingsFile() {
  if (process.env.SHOWCUE_SETTINGS) return process.env.SHOWCUE_SETTINGS;
  const home = os.homedir();
  const base = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? (process.env.APPDATA || path.join(home, 'AppData', 'Roaming'))
    : (process.env.XDG_CONFIG_HOME || path.join(home, '.config'));
  return path.join(base, 'ShowCue', 'settings.json');
}
function conn() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) {}
  return { port: Number(process.env.SHOWCUE_MCP_PORT || s.claudePort) || 53020, token: process.env.SHOWCUE_MCP_TOKEN || s.claudeToken || '' };
}

let session = '';
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
function post(body) {
  const { port, token } = conn();
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + token,
      'Content-Length': Buffer.byteLength(body), ...(session ? { 'Mcp-Session-Id': session } : {}) } }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (d) => { b += d; });
      res.on('end', () => {
        if (res.headers['mcp-session-id']) session = String(res.headers['mcp-session-id']);
        resolve({ code: res.statusCode, body: b });
      });
    });
    req.on('error', (e) => resolve({ code: 0, error: e.code || String(e) }));
    req.setTimeout(10 * 60 * 1000, () => req.destroy(new Error('timeout'))); // an edit waits for Commit/Reject
    req.end(body);
  });
}

let chain = Promise.resolve();
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (e) { continue; }
    chain = chain.then(async () => {
      const r = await post(line);
      const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id !== undefined).map((m) => m.id);
      const err = (text) => ids.forEach((id) => out({ jsonrpc: '2.0', id, error: { code: -32000, message: text } }));
      if (r.code === 0) return err(r.error === 'ECONNREFUSED' ? 'ShowCue isn’t open, or its Claude connection is off (Settings › Control › Claude).' : 'Can’t reach ShowCue: ' + r.error);
      if (r.code === 401) return err('ShowCue refused the token – copy the config again from Settings › Control › Claude.');
      if (r.code === 202 || !r.body) return;
      try { out(JSON.parse(r.body)); } catch (e) { err('Unexpected answer from ShowCue (' + r.code + ')'); }
    });
  }
});
process.stdin.on('end', () => chain.then(() => process.exit(0)));
