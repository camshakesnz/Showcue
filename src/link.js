'use strict';
// Main <-> backup link. Small JSON messages over UDP (the main sends every
// event three times so one lost packet doesn't matter), plus a TCP server on
// the same port so a backup can pull the current show from the main.
const dgram = require('dgram');
const net = require('net');

const MAGIC = 'SCL1';

class Link {
  constructor({ onMessage, onStatus }) {
    this.onMessage = onMessage;
    this.onStatus = onStatus || (() => {});
    this.cfg = { role: 'off', port: 53010, peers: [] };
    this.udp = null; this.tcp = null;
    this.showJson = null;       // the main's current show, served to backups
    this.mainAddr = null;       // learned by a backup from heartbeats
    this.error = null;
  }
  configure(cfg) {
    const next = { role: cfg.role || 'off', port: Number(cfg.port) || 53010, peers: (cfg.peers || []).filter(Boolean), bind: cfg.bind || undefined };
    const rebind = next.port !== this.cfg.port || next.bind !== this.cfg.bind || (next.role === 'off') !== (this.cfg.role === 'off') || !this.udp;
    this.cfg = next;
    if (next.role === 'off') { this.close(); return this.status(); }
    if (rebind) this.open();
    return this.status();
  }
  open() {
    this.close();
    this.error = null;
    const u = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    u.on('message', (buf, rinfo) => {
      const s = buf.toString('utf8');
      if (!s.startsWith(MAGIC)) return;
      let msg; try { msg = JSON.parse(s.slice(MAGIC.length)); } catch (e) { return; }
      if (this.cfg.role === 'backup' && msg.t === 'hb') this.mainAddr = rinfo.address;
      this.onMessage(msg, rinfo.address);
    });
    u.on('error', (e) => { this.error = e.code || String(e); this.onStatus(this.status()); });
    try { u.bind(this.cfg.port, this.cfg.bind); } catch (e) { this.error = String(e); }
    this.udp = u;
    const t = net.createServer((sock) => {
      sock.setTimeout(10000, () => sock.destroy());
      let got = '';
      sock.on('data', (d) => {
        got += d;
        if (!got.includes('\n')) return;
        if (got.startsWith('GETSHOW') && this.showJson) sock.end(this.showJson);
        else sock.end('{"error":"no show"}');
      });
      sock.on('error', () => {});
    });
    t.on('error', (e) => { if (this.cfg.role === 'main') { this.error = 'TCP ' + (e.code || e); this.onStatus(this.status()); } });
    t.listen(this.cfg.port, this.cfg.bind);
    this.tcp = t;
  }
  close() {
    if (this.udp) { try { this.udp.close(); } catch (e) {} this.udp = null; }
    if (this.tcp) { try { this.tcp.close(); } catch (e) {} this.tcp = null; }
  }
  send(msg, repeat) {
    if (!this.udp || this.cfg.role === 'off') return;
    const buf = Buffer.from(MAGIC + JSON.stringify(msg));
    const targets = this.cfg.role === 'main' ? this.cfg.peers : (this.mainAddr ? [this.mainAddr] : []);
    const fire = () => { for (const h of targets) { try { this.udp.send(buf, this.cfg.port, h); } catch (e) {} } };
    fire();
    if (repeat) { setTimeout(fire, 15); setTimeout(fire, 60); }
  }
  setShow(json) { this.showJson = json; }
  fetchShow() {
    return new Promise((resolve) => {
      if (!this.mainAddr) { resolve({ error: 'Main not found yet' }); return; }
      const sock = net.connect(this.cfg.port, this.mainAddr);
      const chunks = [];
      sock.setTimeout(15000, () => { sock.destroy(); resolve({ error: 'timed out' }); });
      sock.on('connect', () => sock.write('GETSHOW\n'));
      sock.on('data', (d) => chunks.push(d));
      sock.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { resolve({ error: 'bad reply' }); } });
      sock.on('error', (e) => resolve({ error: e.code || String(e) }));
    });
  }
  status() { return { role: this.cfg.role, port: this.cfg.port, peers: this.cfg.peers, mainAddr: this.mainAddr, error: this.error, listening: !!this.udp }; }
}
module.exports = { Link };
