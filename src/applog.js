'use strict';
// Daily log files (userData/Logs) so there's a record of every show for later.
const fs = require('fs');
const path = require('path');

class AppLog {
  constructor(dir) {
    this.dir = dir;
    this.buf = [];
    this.timer = null;
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
    this.prune();
  }
  file() { return path.join(this.dir, `ShowCue ${new Date().toISOString().slice(0, 10)}.log`); }
  write(line) {
    this.buf.push(`${new Date().toISOString()}  ${line}`);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000);
  }
  flush() {
    this.timer = null;
    if (!this.buf.length) return;
    const s = this.buf.join('\n') + '\n';
    this.buf = [];
    fs.appendFile(this.file(), s, () => {});
  }
  flushSync() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.buf.length) return;
    try { fs.appendFileSync(this.file(), this.buf.join('\n') + '\n'); } catch (e) {}
    this.buf = [];
  }
  prune(keep = 60) {
    try {
      const files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.log')).sort();
      for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(this.dir, f));
    } catch (e) {}
  }
}
module.exports = { AppLog };
