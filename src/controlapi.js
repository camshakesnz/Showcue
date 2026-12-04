'use strict';
// Control connection for the ShowCue Companion module (and anything else that wants it):
// newline-delimited JSON over TCP. Clients send {cmd:'osc', address, args} – the same
// commands as OSC in – and receive {type:'hello'}, {type:'show'} (cue lists, cues, buttons)
// and {type:'state', values} (changes only; everything on connect).
const net = require('net');

class ControlApi {
  constructor({ onCommand, log, info }) {
    this.onCommand = onCommand;
    this.log = log || (() => {});
    this.info = info || (() => ({}));
    this.server = null;
    this.clients = new Set();
    this.show = null;
    this.state = {};
    this.status = { port: null, ok: false, error: null };
  }
  start(port, enabled) {
    this.stop();
    this.status = { port, ok: false, error: enabled ? null : 'disabled' };
    if (!enabled) return;
    const srv = net.createServer((sock) => this.accept(sock));
    srv.on('error', (e) => { this.status.ok = false; this.status.error = e.code || String(e); this.log(`Companion connection port ${port}: ${this.status.error}`); });
    srv.on('listening', () => { this.status.ok = true; this.status.error = null; });
    srv.listen(port);
    this.server = srv;
  }
  stop() {
    for (const s of this.clients) s.destroy();
    this.clients.clear();
    if (this.server) { try { this.server.close(); } catch (e) {} this.server = null; }
  }
  accept(sock) {
    sock.setNoDelay(true);
    sock.setKeepAlive(true, 5000);
    const from = (sock.remoteAddress || '').replace(/^::ffff:/, '');
    this.clients.add(sock);
    this.log(`Companion module connected from ${from}`);
    this.write(sock, { type: 'hello', app: 'ShowCue', ...this.info() });
    if (this.show) this.write(sock, this.show);
    this.write(sock, { type: 'state', values: this.state, full: true });
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      if (buf.length > 1e6) { sock.destroy(); return; }
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch (e) { continue; }
        if (msg.cmd === 'osc' && typeof msg.address === 'string') this.onCommand(msg.address, Array.isArray(msg.args) ? msg.args : [], from);
        else if (msg.cmd === 'ping') this.write(sock, { type: 'pong', t: msg.t });
      }
    });
    const gone = () => { if (this.clients.delete(sock)) this.log(`Companion module disconnected (${from})`); };
    sock.on('close', gone);
    sock.on('error', gone);
  }
  write(sock, obj) { try { sock.write(JSON.stringify(obj) + '\n'); } catch (e) {} }
  broadcast(obj) { if (this.clients.size) { const s = JSON.stringify(obj) + '\n'; for (const c of this.clients) { try { c.write(s); } catch (e) {} } } }
  setShow(show) { this.show = { type: 'show', ...show }; this.broadcast(this.show); }
  setState(values) { Object.assign(this.state, values); this.broadcast({ type: 'state', values }); }
  count() { return this.clients.size; }
}
module.exports = { ControlApi };
