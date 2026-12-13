'use strict';
// Edit station link (TCP, wired network). An edit station pulls the show and its media from the main,
// copies new media to the main, and sends change sets that the main's operator reviews and applies.
//
// Wire format: a JSON header line; when the header has `bytes`, exactly that many raw bytes follow
// (media files). Requests carry an `id`; the reply has the same id.
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = 'SCE1';

// Splits a socket's stream into headers and binary bodies.
function framer(sock, onHeader) {
  let buf = Buffer.alloc(0);
  let body = null; // { left, sink(chunk), done() }
  sock.on('data', (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (buf.length) {
      if (body) {
        const n = Math.min(body.left, buf.length);
        const part = buf.subarray(0, n); buf = buf.subarray(n);
        body.left -= n;
        const ok = body.sink(part);
        if (ok === false) { sock.pause(); body.wait(() => sock.resume()); }
        if (!body.left) { const b = body; body = null; b.done(); sock.resume(); } // the end of a file never waits for 'drain'
        continue;
      }
      const i = buf.indexOf(10);
      if (i < 0) { if (buf.length > 4e6) sock.destroy(); return; }
      const line = buf.subarray(0, i).toString('utf8'); buf = buf.subarray(i + 1);
      if (!line.trim()) continue;
      let h; try { h = JSON.parse(line); } catch (e) { continue; }
      const b = onHeader(h);
      if (h.bytes > 0) body = { left: h.bytes, sink: (b && b.sink) || (() => true), wait: (b && b.wait) || ((fn) => fn()), done: (b && b.done) || (() => {}) };
      else if (b && b.done) b.done();
    }
  });
}
const send = (sock, obj) => { try { sock.write(JSON.stringify(obj) + '\n'); } catch (e) {} };
function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
// a relative media path, kept inside the show folder
function safeJoin(root, rel) {
  if (!root || typeof rel !== 'string' || !rel || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return null;
  const full = path.resolve(root, rel.replace(/\\/g, '/'));
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}
// a file arriving over the link: written next to its final name, checked, then renamed into place
function receiveFile(dest, size, sha, cb) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.sc-part';
  const ws = fs.createWriteStream(tmp);
  const h = crypto.createHash('sha256');
  let failed = null;
  ws.on('error', (e) => { failed = e; });
  return {
    sink: (chunk) => { h.update(chunk); return ws.write(chunk); },
    wait: (fn) => ws.once('drain', fn),
    done: () => ws.end(() => {
      const got = h.digest('hex');
      if (failed) { try { fs.unlinkSync(tmp); } catch (e) {} return cb(String(failed.code || failed)); }
      if (sha && got !== sha) { try { fs.unlinkSync(tmp); } catch (e) {} return cb('checksum mismatch'); }
      try { fs.renameSync(tmp, dest); } catch (e) { return cb(String(e.code || e)); }
      cb(null, got);
    })
  };
}

class EditLink {
  constructor({ log, onEvent, request, root }) {
    this.log = log || (() => {});
    this.onEvent = onEvent || (() => {});  // (type, data) to the window
    this.request = request;               // (what, data) => Promise – ask the window (main side)
    this.root = root || (() => null);      // main side: the show folder
    this.cfg = { role: 'off', port: 53030, allow: [], mainHost: '' };
    this.server = null; this.sock = null; this.clients = new Map();
    this.pending = new Map(); this.seq = 0; this.retry = null;
    this.error = null; this.connected = false; this.mainInfo = null;
  }
  configure(cfg) {
    const next = { role: cfg.role || 'off', port: Number(cfg.port) || 53030, allow: (cfg.allow || []).filter(Boolean), mainHost: String(cfg.mainHost || '').trim(), name: cfg.name || '' };
    const same = JSON.stringify(next) === JSON.stringify(this.cfg);
    this.cfg = next;
    if (!same || (next.role === 'main' && !this.server) || (next.role === 'station' && !this.sock)) { this.close(); this.open(); }
    return this.status();
  }
  open() {
    this.error = null;
    if (this.cfg.role === 'main') {
      const srv = net.createServer((s) => this.accept(s));
      srv.on('error', (e) => { this.error = e.code || String(e); this.log(`Edit station port ${this.cfg.port}: ${this.error}`); this.emitStatus(); });
      srv.listen(this.cfg.port);
      this.server = srv;
    } else if (this.cfg.role === 'station' && this.cfg.mainHost) this.connect();
    this.emitStatus();
  }
  close() {
    clearTimeout(this.retry); this.retry = null;
    if (this.server) { try { this.server.close(); } catch (e) {} this.server = null; }
    for (const s of this.clients.keys()) s.destroy();
    this.clients.clear();
    if (this.sock) { const s = this.sock; this.sock = null; s.destroy(); }
    this.connected = false;
    for (const p of this.pending.values()) p.resolve({ error: 'disconnected' });
    this.pending.clear();
  }
  status() {
    return { role: this.cfg.role, port: this.cfg.port, error: this.error, connected: this.connected, mainHost: this.cfg.mainHost, mainInfo: this.mainInfo,
      stations: [...this.clients.values()].map((c) => ({ addr: c.addr, name: c.name, wifi: c.wifi })) };
  }
  emitStatus() { this.onEvent('status', this.status()); }

  // ---------- main ----------
  accept(sock) {
    const addr = (sock.remoteAddress || '').replace(/^::ffff:/, '');
    if (this.cfg.allow.length && !this.cfg.allow.includes(addr)) { this.log(`Edit station ${addr} refused – not in the list of edit stations`); sock.destroy(); return; }
    sock.setNoDelay(true); sock.setKeepAlive(true, 5000);
    const info = { addr, name: '', wifi: false, streaming: false, later: [] };
    this.clients.set(sock, info);
    const root = () => this.root();
    framer(sock, (h) => {
      const reply = (o) => send(sock, { ...o, id: h.id });
      switch (h.t) {
        case 'hello':
          if (h.magic !== MAGIC) { sock.destroy(); return null; }
          info.name = String(h.name || addr); info.wifi = !!h.wifi;
          this.log(`Edit station connected: ${info.name} (${addr})${info.wifi ? ' – over Wi-Fi' : ''}`);
          this.emitStatus();
          this.request('hello', {}).then((r) => reply({ t: 'hello', ...r }));
          return null;
        case 'getShow': this.request('show', {}).then((r) => reply({ t: 'show', ...r })); return null;
        case 'hasFile': {
          const f = safeJoin(root(), h.rel);
          if (!f) { reply({ t: 'hasFile', error: root() ? 'bad path' : 'The main’s show isn’t saved yet' }); return null; }
          fs.stat(f, (err, st) => {
            if (err || !st.isFile() || st.size !== h.size) return reply({ t: 'hasFile', have: false, exists: !err });
            sha256File(f).then((sha) => reply({ t: 'hasFile', have: sha === h.sha, exists: true })).catch(() => reply({ t: 'hasFile', have: false }));
          });
          return null;
        }
        case 'putFile': {
          const f = safeJoin(root(), h.rel);
          if (!f) { reply({ t: 'putFile', error: root() ? 'bad path' : 'The main’s show isn’t saved yet' }); return { sink: () => true }; }
          return receiveFile(f, h.bytes, h.sha, (err) => {
            if (!err) this.log(`Edit station ${info.name}: copied ${h.rel}`);
            reply({ t: 'putFile', ok: !err, error: err || undefined, rel: h.rel });
          });
        }
        case 'getFile': {
          const f = safeJoin(root(), h.rel);
          fs.stat(f || '', (err, st) => {
            if (!f || err || !st.isFile()) return reply({ t: 'file', error: 'not found' });
            send(sock, { t: 'file', id: h.id, size: st.size, bytes: st.size });
            info.streaming = true;
            const rs = fs.createReadStream(f);
            rs.on('end', () => { info.streaming = false; for (const o of info.later.splice(0)) send(sock, o); });
            rs.on('error', () => sock.destroy());
            rs.pipe(sock, { end: false });
          });
          return null;
        }
        case 'changes':
          this.onEvent('changes', { set: h.set, from: info.name || addr, addr });
          reply({ t: 'changes', ok: true });
          return null;
      }
      return null;
    });
    const gone = () => { if (this.clients.delete(sock)) { this.log(`Edit station disconnected: ${info.name || addr}`); this.emitStatus(); } };
    sock.on('close', gone); sock.on('error', gone);
  }
  // tell every station something (e.g. which change sets were applied)
  notify(obj) { for (const [s, info] of this.clients) { if (info.streaming) info.later.push(obj); else send(s, obj); } }

  // ---------- station ----------
  connect() {
    if (this.cfg.role !== 'station' || !this.cfg.mainHost) return;
    const sock = net.connect(this.cfg.port, this.cfg.mainHost);
    this.sock = sock;
    sock.setNoDelay(true); sock.setKeepAlive(true, 5000);
    sock.setTimeout(8000, () => { if (!this.connected) sock.destroy(); });
    sock.on('connect', () => {
      sock.setTimeout(0);
      this.wifi = isWifi(sock.localAddress);
      this.req1({ t: 'hello', magic: MAGIC, name: this.cfg.name, wifi: this.wifi }).then((r) => {
        if (r.error) return;
        this.connected = true; this.error = null; this.mainInfo = r;
        this.log(`Edit station: connected to the main ${this.cfg.mainHost}${r.title ? ' – “' + r.title + '”' : ''}${this.wifi ? ' (over Wi-Fi – use a wired network for media)' : ''}`);
        this.emitStatus();
      });
    });
    framer(sock, (h) => {
      if (h.t === 'applied' || h.t === 'mainShow') { this.onEvent(h.t, h); return null; }
      const p = this.pending.get(h.id);
      if (!p) return null;
      if (h.bytes > 0 && p.into) { this.pending.delete(h.id); return receiveFile(p.into, h.bytes, null, (err, sha) => p.resolve({ ...h, ok: !err, error: err || undefined, sha })); }
      this.pending.delete(h.id);
      p.resolve(h);
      return null;
    });
    const down = (e) => {
      if (this.sock !== sock) return;
      if (e && e.code) this.error = e.code;
      const was = this.connected;
      this.connected = false; this.sock = null;
      for (const p of this.pending.values()) p.resolve({ error: 'disconnected' });
      this.pending.clear();
      if (was) this.log(`Edit station: lost the main ${this.cfg.mainHost}`);
      this.emitStatus();
      this.retry = setTimeout(() => this.connect(), 3000);
    };
    sock.on('error', down); sock.on('close', () => down());
  }
  // one request at a time, so a file's bytes never mix with another message
  req(msg, opts = {}) {
    const run = this.chain = (this.chain || Promise.resolve()).then(() => this.req1(msg, opts));
    return run;
  }
  req1(msg, opts = {}) {
    return new Promise((resolve) => {
      if (!this.sock) { resolve({ error: 'not connected to the main' }); return; }
      const id = ++this.seq;
      const timer = setTimeout(() => { if (this.pending.delete(id)) resolve({ error: 'timed out' }); }, opts.timeout || 30000);
      this.pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, into: opts.into });
      send(this.sock, { ...msg, id });
      if (opts.file) { const rs = fs.createReadStream(opts.file); rs.on('error', () => { if (this.sock) this.sock.destroy(); }); rs.pipe(this.sock, { end: false }); }
    });
  }
  async putFile(local, rel) {
    let st; try { st = fs.statSync(local); } catch (e) { return { error: 'not found: ' + local }; }
    const sha = await sha256File(local);
    const has = await this.req({ t: 'hasFile', rel, size: st.size, sha });
    if (has.error) return has;
    if (has.have) return { ok: true, rel, skipped: true };
    // a big file: allow 2 minutes plus 1 minute per 500 MB
    return this.req({ t: 'putFile', rel, size: st.size, sha, bytes: st.size }, { file: local, timeout: 120000 + (st.size / 5e8) * 60000 });
  }
  async getFile(rel, dest) {
    return this.req({ t: 'getFile', rel }, { into: dest, timeout: 30 * 60000 });
  }
}

// macOS: is this local address on a Wi-Fi interface? (media copies want a wired network)
function isWifi(localAddress) {
  try {
    const os = require('os');
    const name = Object.entries(os.networkInterfaces()).find(([, list]) => (list || []).some((a) => a.address === String(localAddress).replace(/^::ffff:/, '')));
    if (!name) return false;
    if (process.platform !== 'darwin') return /^(wl|wlan|wi-?fi)/i.test(name[0]);
    const out = require('child_process').execFileSync('/usr/sbin/networksetup', ['-listallhardwareports'], { encoding: 'utf8', timeout: 2000 });
    const blocks = out.split(/\n\n+/);
    return blocks.some((b) => /Hardware Port: (Wi-Fi|AirPort)/.test(b) && new RegExp('Device: ' + name[0] + '\\b').test(b));
  } catch (e) { return false; }
}

module.exports = { EditLink, safeJoin, sha256File };
