'use strict';
/* DMX output over Art-Net and sACN (E1.31). Runs in the main process so a busy UI can't stall output:
   the renderer sends frames when values change, and this module keeps streaming the last frame. */
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');

const ARTNET_PORT = 6454;
const SACN_PORT = 5568;

function artDmxPacket(portAddress, seq, data) {
  const len = 512;
  const buf = Buffer.alloc(18 + len);
  buf.write('Art-Net\0', 0, 'ascii');
  buf.writeUInt16LE(0x5000, 8);        // OpDmx
  buf.writeUInt16BE(14, 10);           // protocol version
  buf[12] = seq;                       // sequence (1-255, 0 = disabled)
  buf[13] = 0;                         // physical
  buf[14] = portAddress & 0xff;        // SubUni
  buf[15] = (portAddress >> 8) & 0x7f; // Net
  buf.writeUInt16BE(len, 16);
  data.copy(buf, 18, 0, len);
  return buf;
}

function sacnPacket(universe, seq, data, cid, sourceName, priority) {
  const buf = Buffer.alloc(638);
  // Root layer
  buf.writeUInt16BE(0x0010, 0);
  buf.writeUInt16BE(0x0000, 2);
  buf.write('ASC-E1.17\0\0\0', 4, 'ascii');
  buf.writeUInt16BE(0x7000 | (638 - 16), 16);
  buf.writeUInt32BE(0x00000004, 18);
  cid.copy(buf, 22, 0, 16);
  // Framing layer
  buf.writeUInt16BE(0x7000 | (638 - 38), 38);
  buf.writeUInt32BE(0x00000002, 40);
  buf.write(sourceName.slice(0, 63), 44, 'utf8');
  buf[108] = Math.max(0, Math.min(200, priority | 0));
  buf.writeUInt16BE(0, 109);           // sync address
  buf[111] = seq;
  buf[112] = 0;                        // options
  buf.writeUInt16BE(universe, 113);
  // DMP layer
  buf.writeUInt16BE(0x7000 | (638 - 115), 115);
  buf[117] = 0x02;
  buf[118] = 0xa1;
  buf.writeUInt16BE(0x0000, 119);      // first property address
  buf.writeUInt16BE(0x0001, 121);      // address increment
  buf.writeUInt16BE(513, 123);         // property value count
  buf[125] = 0;                        // start code
  data.copy(buf, 126, 0, 512);
  return buf;
}

function interfaces() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number), mask = (a.netmask || '255.255.255.0').split('.').map(Number);
      const bcast = ip.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join('.');
      out.push({ name, address: a.address, netmask: a.netmask, broadcast: bcast });
    }
  }
  return out;
}

class DmxOutput {
  constructor() {
    this.frames = new Map();     // universe (1-based) -> Buffer(512)
    this.outputs = [];           // [{universe, protocol, dest, ip, net (artnet port-address), sacnUniverse, priority}]
    this.enabled = false;        // off until switched on in Settings on this machine
    this.blocked = false;        // backup machine
    this.iface = '';             // local IPv4 to send from ('' = automatic)
    this.rate = 40;
    this.seq = { a: new Map(), s: new Map() };
    this.cid = crypto.randomBytes(16);
    this.sourceName = 'ShowCue';
    this.stats = { packets: 0, errors: 0, lastError: '' };
    this.sock = null;
    this.timer = null;
    // macOS Local Network privacy: sends fail with EHOSTUNREACH/EPERM/EACCES until the app is allowed.
    // We flag it, keep retrying on a fresh socket, and clear the flag as soon as a send gets through.
    this.netBlocked = false;
    this.blockedSince = 0;
    this.lastReopen = 0;
    this.platform = process.platform;
  }
  openSocket() {
    if (this.sock) { try { this.sock.close(); } catch (e) {} this.sock = null; }
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (e) => { this.stats.errors++; this.stats.lastError = e.code || String(e); });
    sock.bind({ address: this.iface || undefined, port: 0 }, () => {
      try { sock.setBroadcast(true); } catch (e) {}
      try { sock.setMulticastTTL(8); } catch (e) {}
      if (this.iface) { try { sock.setMulticastInterface(this.iface); } catch (e) {} }
    });
    this.sock = sock;
  }
  configure({ outputs, enabled, blocked, iface, rate, sourceName }) {
    if (outputs) this.outputs = outputs;
    if (enabled !== undefined) this.enabled = !!enabled;
    if (blocked !== undefined) this.blocked = !!blocked;
    if (sourceName) this.sourceName = sourceName;
    if (rate) this.rate = Math.max(1, Math.min(44, rate));
    if (iface !== undefined && iface !== this.iface) { this.iface = iface; this.sock = null; }
    if (!this.sock) this.openSocket();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.flush(), Math.round(1000 / this.rate));
  }
  setFrame(universe, data) {
    const buf = this.frames.get(universe) || Buffer.alloc(512);
    Buffer.from(data).copy(buf, 0, 0, 512);
    this.frames.set(universe, buf);
  }
  broadcastAddr() {
    const ifs = interfaces();
    const pick = this.iface ? ifs.find((i) => i.address === this.iface) : ifs[0];
    return pick ? pick.broadcast : '255.255.255.255';
  }
  flush() {
    if (!this.enabled || this.blocked || !this.sock) return;
    for (const o of this.outputs) {
      if (o.enabled === false) continue;
      const data = this.frames.get(Number(o.universe)) || Buffer.alloc(512);
      try {
        if (o.protocol === 'sacn') {
          const u = Math.max(1, Math.min(63999, Number(o.sacnUniverse) || Number(o.universe) || 1));
          const s = ((this.seq.s.get(u) || 0) + 1) & 0xff; this.seq.s.set(u, s);
          const host = o.dest === 'unicast' && o.ip ? o.ip : `239.255.${(u >> 8) & 0xff}.${u & 0xff}`;
          this.sock.send(sacnPacket(u, s, data, this.cid, this.sourceName, o.priority || 100), SACN_PORT, host, (e) => this.sent(e));
        } else {
          const pa = Math.max(0, Math.min(32767, Number(o.artnet) || 0));
          let s = ((this.seq.a.get(pa) || 0) % 255) + 1; this.seq.a.set(pa, s);
          const host = o.dest === 'unicast' && o.ip ? o.ip : o.dest === 'limited' ? '255.255.255.255' : this.broadcastAddr();
          this.sock.send(artDmxPacket(pa, s, data), ARTNET_PORT, host, (e) => this.sent(e));
        }
      } catch (e) { this.sent(e); }
    }
  }
  sent(e) {
    if (e) {
      this.stats.errors++;
      this.stats.lastError = e.code || String(e.message || e);
      if (DmxOutput.isPrivacyError(e, this.platform)) {
        if (!this.netBlocked) { this.netBlocked = true; this.blockedSince = Date.now(); }
        // a socket opened before permission was granted can stay refused: reopen it every few seconds
        if (Date.now() - this.lastReopen > 3000) { this.lastReopen = Date.now(); this.openSocket(); }
      }
    } else {
      this.stats.packets++;
      if (this.netBlocked) { this.netBlocked = false; this.blockedSince = 0; this.stats.lastError = ''; this.stats.errors = 0; }
    }
  }
  // On macOS, a send to the LAN that the OS refuses (no Local Network permission) fails with one of these.
  static isPrivacyError(e, platform = process.platform) {
    return platform === 'darwin' && /^(EHOSTUNREACH|EPERM|EACCES|ENETUNREACH)$/.test(String((e && e.code) || ''));
  }
  // Send one Art-Net ArtPoll to the broadcast address so macOS asks for Local Network permission at
  // startup (while someone is at the computer) instead of the first time a cue sends DMX.
  primePermission() {
    if (!this.sock) this.openSocket();
    const poll = Buffer.alloc(14);
    poll.write('Art-Net\0', 0, 'ascii');
    poll.writeUInt16LE(0x2000, 8);   // OpPoll
    poll.writeUInt16BE(14, 10);
    try { this.sock.send(poll, ARTNET_PORT, this.broadcastAddr(), (e) => { if (e && DmxOutput.isPrivacyError(e, this.platform) && !this.netBlocked) { this.netBlocked = true; this.blockedSince = Date.now(); } }); } catch (e) {}
  }
  status() { return { enabled: this.enabled, blocked: this.blocked, outputs: this.outputs.length, iface: this.iface, ...this.stats, netBlocked: this.netBlocked }; }
}

module.exports = { DmxOutput, interfaces, artDmxPacket, sacnPacket };
