'use strict';
// Stage display: a read-only web page for backstage (stage manager, band, presenters) on any
// phone, tablet or computer on the show network – or full-screen on a spare display attached
// to this computer. Shows the clock, what's running with up and down timers, what's next with
// its notes, pictures of the video screens and a message from the operator.
//   GET /           the page (stage/stage.html)
//   GET /events     live updates (Server-Sent Events: one JSON "state" message whenever it changes)
//   GET /screen/N   the latest small picture of video screen N (JPEG)
// Nothing here can control the show.
const http = require('http');
const fs = require('fs');
const path = require('path');

class StageDisplay {
  constructor({ log, grab }) {
    this.log = log || (() => {});
    this.grab = grab; // async (width) => [{ n, jpeg: Buffer }]
    this.server = null;
    this.clients = new Set();
    this.state = null; // last JSON string sent
    this.pics = new Map(); // screen n -> { jpeg, t }
    this.picTimer = null;
    this.status = { port: null, ok: false, error: null };
    this.pictures = true;
  }
  start(port, enabled, opts = {}) {
    this.stop();
    this.pictures = opts.pictures !== false;
    this.status = { port, ok: false, error: enabled ? null : 'disabled' };
    if (!enabled) return;
    const srv = http.createServer((req, res) => this.handle(req, res));
    srv.on('error', (e) => { this.status.ok = false; this.status.error = e.code || String(e); this.log(`Stage display port ${port}: ${this.status.error}`); });
    srv.on('listening', () => { this.status.ok = true; this.status.error = null; this.log(`Stage display on port ${port}`); });
    srv.listen(port);
    this.server = srv;
    this.ping = setInterval(() => { for (const c of this.clients) c.write(': ping\n\n'); }, 15000);
  }
  stop() {
    clearInterval(this.ping); clearInterval(this.picTimer); this.picTimer = null;
    for (const c of this.clients) { try { c.end(); } catch (e) {} }
    this.clients.clear();
    if (this.server) { try { this.server.close(); } catch (e) {} this.server = null; }
    this.status.ok = false;
  }
  count() { return this.clients.size; }
  handle(req, res) {
    const url = new URL(req.url, 'http://x');
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      fs.readFile(path.join(__dirname, 'stage', 'stage.html'), (err, buf) => {
        if (err) { res.writeHead(500); res.end('Stage display page missing'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
      return;
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 1500\n\n');
      if (this.state) res.write(`data: ${this.state}\n\n`);
      this.clients.add(res);
      const from = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      this.log(`Stage display opened from ${from} (${this.clients.size} open)`);
      req.on('close', () => { this.clients.delete(res); this.picsNeeded(); });
      this.picsNeeded();
      return;
    }
    const m = /^\/screen\/(\d+)/.exec(url.pathname);
    if (m) {
      const p = this.pics.get(Number(m[1]));
      if (!p) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Length': p.jpeg.length });
      res.end(p.jpeg);
      return;
    }
    if (url.pathname === '/status') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ app: 'ShowCue', clients: this.clients.size })); return; }
    res.writeHead(404); res.end();
  }
  // state from the main window; screen picture times are added so the page knows to reload them
  setState(st) {
    if (!this.server) return;
    st.pics = [...this.pics].map(([n, p]) => [n, p.t]);
    const json = JSON.stringify(st);
    if (json === this.state) return;
    this.state = json;
    for (const c of this.clients) c.write(`data: ${json}\n\n`);
  }
  // pictures only while someone is watching (twice a second, small)
  picsNeeded() {
    const want = this.pictures && this.clients.size > 0 && this.grab;
    if (want && !this.picTimer) {
      let busy = false;
      this.picTimer = setInterval(async () => {
        if (busy) return; busy = true;
        try {
          const got = await this.grab(320);
          const seen = new Set();
          for (const g of got) { seen.add(g.n); if (g.jpeg) this.pics.set(g.n, { jpeg: g.jpeg, t: Date.now() }); }
          for (const n of [...this.pics.keys()]) if (!seen.has(n)) this.pics.delete(n);
        } catch (e) {} finally { busy = false; }
      }, 500);
    } else if (!want && this.picTimer) { clearInterval(this.picTimer); this.picTimer = null; this.pics.clear(); }
  }
}
module.exports = { StageDisplay };
