'use strict';
// Claude connection: a small MCP server (Streamable HTTP, JSON responses) on 127.0.0.1 only.
// Claude Code / Claude Desktop connect with a bearer token from Settings › Control. Every tool call is
// handed to the main window (onCall), which reads the show or – for an edit – asks the operator to
// Commit or Reject it first. Nothing here touches the show itself.
const http = require('http');
const crypto = require('crypto');

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const cueRef = { type: 'string', description: 'Cue number (e.g. "12" or "12.5") or cue id. Numbers are looked up in `list` if given, otherwise in every list.' };
const listRef = { type: 'string', description: 'Cue list name, number (1 = first) or id. Optional.' };
const CUE_TYPES = ['audio', 'video', 'light', 'osc', 'group', 'fade', 'stop', 'memo'];
const lookItem = {
  type: 'object',
  description: 'One line of a look: which fixtures, and what to set on them.',
  properties: {
    fixtures: { type: 'string', description: 'Fixture numbers, e.g. "1-4, 7". Use this or group.' },
    group: { type: 'string', description: 'Group name or number. Use this or fixtures.' },
    intensity: { type: 'number', description: 'Intensity 0–100 (%).' },
    colour: { type: 'string', description: 'Colour as #rrggbb (mixed on RGB/RGBW fixtures).' },
    palettes: { type: 'array', items: { type: 'string' }, description: 'Palette names or numbers to reference (colour / position / beam / intensity palettes). A palette reference follows later edits to the palette.' },
    attributes: { type: 'object', description: 'Raw attribute values 0–1, e.g. {"pan":0.5,"tilt":0.3,"zoom":0.8}. Names as get_lighting lists them.', additionalProperties: { type: 'number' } }
  }
};

const EDIT_TOOLS = new Set(['add_cue', 'update_cue', 'move_cue', 'delete_cue', 'set_cue_enabled', 'set_light_look', 'batch_edit']);
const TOOLS = [
  { name: 'get_show', description: 'Overview of the open ShowCue show: title, file, cue lists with cue counts, lighting patch size, show settings, the app mode (edit/show) and whether Claude edits are allowed right now.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_cues', description: 'The cues in a cue list, in order (groups include their children, indented by depth). Each row: id, number, name, type, target/file, pre-wait, continue mode, duration, disabled.', inputSchema: { type: 'object', properties: { list: listRef } } },
  { name: 'get_cue', description: 'Every field of one cue, as stored in the show (media paths are absolute). Light cues also come back as a readable look: fixture numbers, intensities, palettes.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef }, required: ['cue'] } },
  { name: 'get_state', description: 'What ShowCue is doing now: mode, standby cue, cues running (with position and time left), the last cue fired, the live lighting look, programmer/parked fixture counts, unsaved changes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_lighting', description: 'Lighting patch: fixtures (number, name, type, universe/address, attributes they have, off), groups, palettes (by kind) and FX.', inputSchema: { type: 'object', properties: {} } },
  { name: 'find_media', description: 'Media files (audio, video, images) in the show’s folder and its subfolders, or in `folder`. Use the paths you get for the `file` of an audio or video cue.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words to match in the file name. Optional.' }, folder: { type: 'string', description: 'Absolute folder to search instead of the show folder. Optional.' } } } },
  { name: 'get_log', description: 'The most recent lines of ShowCue’s log (newest first).', inputSchema: { type: 'object', properties: { lines: { type: 'number', description: 'How many lines (default 40, at most 300).' } } } },

  { name: 'add_cue', description: 'Propose a new cue. The operator sees it and presses Commit or Reject before anything changes; edits only work in edit mode with "Allow Claude to edit" switched on. `fields` holds any other cue field (see get_cue for names), e.g. audio: {file, level (dB), fadeIn, fadeOut, start, end, loop}; video: {file, screens:[1], fit}; osc: {destination, address, args}; fade: {target, level, duration, stopWhenDone}; stop: {target, fade}. Light cues: give `look` (see set_light_look).', inputSchema: { type: 'object', properties: {
    type: { type: 'string', enum: CUE_TYPES }, number: { type: 'string' }, name: { type: 'string' }, list: listRef,
    after: { type: 'string', description: 'Put it after this cue (number or id), or "top". Default: end of the list.' },
    into_group: { type: 'string', description: 'Put it inside this group cue (number or id), at the end.' },
    fields: { type: 'object', description: 'Other cue fields.' },
    look: { type: 'array', items: lookItem, description: 'Light cues only: the look to record.' },
    fade: { type: 'number', description: 'Light cues only: fade time in seconds (default 2).' }
  }, required: ['type'] } },
  { name: 'update_cue', description: 'Propose changes to one cue’s fields (name, number, notes, preWait, continueMode "none"/"auto-continue"/"auto-follow", level, fadeIn, file, target, colour, …). The operator must Commit first. Use set_light_look for a light cue’s look and move_cue to move it.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef, changes: { type: 'object', description: 'Field → new value.' } }, required: ['cue', 'changes'] } },
  { name: 'move_cue', description: 'Propose moving a cue: after another cue, to the top, or into a group. The operator must Commit first.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef, after: { type: 'string', description: 'Cue number/id to put it after, or "top".' }, into_group: { type: 'string', description: 'Group cue to move it into (at the end).' }, to_list: listRef }, required: ['cue'] } },
  { name: 'delete_cue', description: 'Propose deleting a cue (and the cues inside it, for a group). The operator must Commit first; Undo brings it back.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef }, required: ['cue'] } },
  { name: 'set_cue_enabled', description: 'Propose turning a cue on or off (a disabled cue is skipped by GO). The operator must Commit first.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef, enabled: { type: 'boolean' } }, required: ['cue', 'enabled'] } },
  { name: 'set_light_look', description: 'Propose the look of a light cue: lines of fixtures or groups with intensity, colour, palettes and raw attributes. replace (default true) replaces the cue’s look; false merges into it. The operator must Commit first.', inputSchema: { type: 'object', properties: { cue: cueRef, list: listRef, look: { type: 'array', items: lookItem }, fade: { type: 'number', description: 'Fade time (s).' }, replace: { type: 'boolean' } }, required: ['cue', 'look'] } },
  { name: 'batch_edit', description: 'Propose several edits at once for one Commit/Reject (and one Undo). operations: [{tool:"add_cue", args:{…}}, {tool:"update_cue", args:{…}}, …] using the edit tools above. Cues added earlier in the batch can be referred to by number later in it.', inputSchema: { type: 'object', properties: { summary: { type: 'string', description: 'One line saying what the batch does, shown to the operator.' }, operations: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool', 'args'] } } }, required: ['operations'] } }
];

const INSTRUCTIONS = 'You are connected to ShowCue, a show control app (audio, video and lighting cues) that may be running a live show. ' +
  'Read freely. Edits are proposals: each one is shown to the operator, who presses Commit or Reject; they only work in edit mode with "Allow Claude to edit" on. ' +
  'Group related changes into one batch_edit. Never assume a change was made unless the tool result says it was committed. There are no tools to fire cues.';

class McpServer {
  constructor({ onCall, onStatus, log, info }) {
    this.onCall = onCall;               // (tool, args, client) => Promise<{ text, isError }>
    this.onStatus = onStatus || (() => {});
    this.log = log || (() => {});
    this.info = info || (() => ({}));
    this.server = null;
    this.status = { port: null, ok: false, error: 'disabled' };
    this.token = '';
    this.sessions = new Map();          // session id -> { client, last }
    this.lastSeen = 0;
    this.client = '';
    this.timer = null;
  }
  start(port, enabled, token) {
    this.stop();
    this.token = token || '';
    this.status = { port, ok: false, error: enabled ? null : 'disabled' };
    if (!enabled) { this.emit(); return; }
    const srv = http.createServer((req, res) => this.handle(req, res).catch((e) => { this.log('Claude connection: ' + (e && e.message || e)); try { res.writeHead(500); res.end(); } catch (e2) {} }));
    srv.on('error', (e) => { this.status.ok = false; this.status.error = e.code || String(e); this.log(`Claude connection port ${port}: ${this.status.error}`); this.emit(); });
    srv.on('listening', () => { this.status.ok = true; this.status.error = null; this.emit(); });
    srv.listen(port, '127.0.0.1');
    this.server = srv;
    // "connected" means a request in the last 90 s (MCP over HTTP has no open socket to watch)
    this.timer = setInterval(() => { if (this.connected() !== this._was) this.emit(); }, 5000);
  }
  stop() {
    clearInterval(this.timer); this.timer = null;
    if (this.server) { try { this.server.close(); } catch (e) {} this.server = null; }
    this.sessions.clear();
  }
  connected() { return !!this.lastSeen && Date.now() - this.lastSeen < 90000; }
  state() { return { ...this.status, connected: this.connected(), client: this.client }; }
  emit() { this._was = this.connected(); this.onStatus(this.state()); }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (code, obj, headers = {}) => {
      const body = obj === undefined ? '' : JSON.stringify(obj);
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
      res.end(body);
    };
    // only this computer, and never a web page (DNS rebinding / drive-by requests)
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return send(403, { error: 'forbidden host' });
    if (req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) return send(403, { error: 'forbidden origin' });
    if (url.pathname !== '/mcp') return send(404, { error: 'not found – use /mcp' });
    const auth = String(req.headers.authorization || '');
    const given = auth.replace(/^Bearer\s+/i, '');
    if (!this.token || !given || given.length !== this.token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(this.token))) {
      return send(401, { error: 'ShowCue needs the token from Settings › Control › Claude' }, { 'WWW-Authenticate': 'Bearer realm="ShowCue"' });
    }
    if (req.method === 'GET') return send(405, undefined, { Allow: 'POST, DELETE' }); // no server-sent stream
    if (req.method === 'DELETE') { this.sessions.delete(String(req.headers['mcp-session-id'] || '')); return send(200, {}); }
    if (req.method !== 'POST') return send(405, undefined, { Allow: 'POST, DELETE' });

    const raw = await new Promise((resolve, reject) => {
      let b = ''; req.setEncoding('utf8');
      req.on('data', (d) => { b += d; if (b.length > 2e6) { reject(new Error('request too large')); req.destroy(); } });
      req.on('end', () => resolve(b)); req.on('error', reject);
    });
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    this.lastSeen = Date.now();
    if (!this._was) this.emit();
    const batch = Array.isArray(msg);
    const out = [];
    let sessionHeader = {};
    for (const m of batch ? msg : [msg]) {
      const r = await this.dispatch(m, req, sessionHeader);
      if (r) out.push(r);
    }
    if (!out.length) return send(202, undefined, sessionHeader);
    return send(200, batch ? out : out[0], sessionHeader);
  }

  async dispatch(m, req, sessionHeader) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
      return m && m.id !== undefined ? { jsonrpc: '2.0', id: m.id, error: { code: -32600, message: 'Invalid request' } } : null;
    }
    const reply = (result) => (m.id === undefined ? null : { jsonrpc: '2.0', id: m.id, result });
    const fail = (code, message) => (m.id === undefined ? null : { jsonrpc: '2.0', id: m.id, error: { code, message } });
    const sid = String(req.headers['mcp-session-id'] || '');
    switch (m.method) {
      case 'initialize': {
        const p = m.params || {};
        const want = p.protocolVersion;
        const id = crypto.randomUUID();
        const ci = p.clientInfo || {};
        this.client = [ci.name, ci.version].filter(Boolean).join(' ') || 'Claude';
        this.sessions.set(id, { client: this.client, last: Date.now() });
        sessionHeader['Mcp-Session-Id'] = id;
        this.log(`Claude connected (${this.client})`);
        this.emit();
        const inf = this.info();
        return reply({
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'showcue', title: 'ShowCue', version: inf.version || '0' },
          instructions: INSTRUCTIONS
        });
      }
      case 'notifications/initialized': case 'notifications/cancelled': return null;
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const p = m.params || {};
        const tool = TOOLS.find((t) => t.name === p.name);
        if (!tool) return fail(-32602, `Unknown tool: ${p.name}`);
        const s = this.sessions.get(sid);
        let r;
        try { r = await this.onCall(p.name, p.arguments && typeof p.arguments === 'object' ? p.arguments : {}, (s && s.client) || this.client || 'Claude'); }
        catch (e) { r = { text: 'ShowCue error: ' + (e && e.message || e), isError: true }; }
        r = r || { text: 'No answer from ShowCue', isError: true };
        return reply({ content: [{ type: 'text', text: typeof r.text === 'string' ? r.text : JSON.stringify(r.text, null, 1) }], isError: !!r.isError });
      }
      case 'resources/list': return reply({ resources: [] });
      case 'prompts/list': return reply({ prompts: [] });
      default: return fail(-32601, `Method not found: ${m.method}`);
    }
  }
}
const newToken = () => crypto.randomBytes(24).toString('base64url');
module.exports = { McpServer, TOOLS, EDIT_TOOLS, newToken };
