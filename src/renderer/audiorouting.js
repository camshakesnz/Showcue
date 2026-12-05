'use strict';
/* Audio output routing shared by the main window and the video output windows.
   An "output" is a named destination: an audio device plus a stereo pair (or mono channel) on it.
   One AudioContext per device; outputs are wired into the device's channels with a channel merger. */
(function () {
  class AudioRouter {
    constructor() {
      this.devices = new Map(); this.buses = new Map(); this.map = {};
      this.fallback = 'silent'; // what a lost interface's outputs do: 'silent' (keep time, no sound) or 'default' (computer's own output)
      this.onChange = null;     // called with { lost: [{key,label}], back: [...] }
      this.watching = false;
    }
    // map: { busId: { deviceId, ch (1-based first channel), mono } }
    configure(map) {
      this.map = map || {};
      for (const b of this.buses.values()) { try { b.node.disconnect(); } catch (e) {} }
      this.buses.clear();
    }
    device(deviceId) {
      const key = !deviceId || deviceId === 'default' ? '' : deviceId;
      let d = this.devices.get(key);
      if (d) return d;
      let ctx;
      try { ctx = new AudioContext({ latencyHint: 'interactive', sinkId: key }); }
      catch (e) { ctx = new AudioContext({ latencyHint: 'interactive' }); if (key && ctx.setSinkId) ctx.setSinkId(key).catch(() => {}); }
      const n = Math.max(2, ctx.destination.maxChannelCount || 2);
      ctx.destination.channelCount = n;
      ctx.destination.channelCountMode = 'explicit';
      ctx.destination.channelInterpretation = 'discrete';
      const merger = ctx.createChannelMerger(n);
      merger.connect(ctx.destination);
      d = { ctx, merger, channels: n, key, lost: false, label: '' };
      this.devices.set(key, d);
      // the OS can suspend/interrupt a context (sleep, device switch): bring it back unless we're closing
      ctx.onstatechange = () => { if ((ctx.state === 'suspended' || ctx.state === 'interrupted') && !d.closing) setTimeout(() => ctx.resume().catch(() => {}), 200); };
      try { ctx.onerror = () => this.checkDevices(); } catch (e) {}
      if (key) this.watch();
      return d;
    }
    // Returns { ctx, node } – connect a source/gain into node.
    bus(busId) {
      const id = busId && this.map[busId] ? busId : 'main';
      let b = this.buses.get(id);
      if (b) return b;
      const cfg = this.map[id] || { deviceId: 'default', ch: 1 };
      const d = this.device(cfg.deviceId);
      const first = Math.max(1, Math.min(d.channels, Number(cfg.ch) || 1)) - 1;
      const node = d.ctx.createGain();
      if (cfg.mono) {
        node.channelCount = 1; node.channelCountMode = 'explicit'; node.channelInterpretation = 'speakers'; // fold to mono
        node.connect(d.merger, 0, first);
      } else {
        node.channelCount = 2; node.channelCountMode = 'explicit'; node.channelInterpretation = 'speakers';
        const split = d.ctx.createChannelSplitter(2);
        node.connect(split);
        split.connect(d.merger, 0, first);
        split.connect(d.merger, 1, Math.min(d.channels - 1, first + 1));
      }
      b = { ctx: d.ctx, node, id };
      this.buses.set(id, b);
      return b;
    }
    // For the video windows: a bus straight from a route description.
    busFor(cfg) {
      const key = `${cfg && cfg.deviceId || 'default'}|${cfg && cfg.ch || 1}|${cfg && cfg.mono ? 1 : 0}`;
      if (!this.map[key]) this.map[key] = cfg || { deviceId: 'default', ch: 1 };
      return this.bus(key);
    }
    // Levels for the monitor: { busId: [[peak, rms] per channel] }, linear 0..1. The analysers are only
    // added to a bus the first time something asks, so nothing is spent on meters nobody is looking at.
    levels(ids) {
      const out = {};
      for (const id of ids || [...this.buses.keys()]) {
        const b = ids ? this.bus(id) : this.buses.get(id);
        if (!b) continue;
        if (!b.meter) b.meter = this.makeMeter(b);
        out[id] = b.meter();
      }
      return out;
    }
    makeMeter(b) {
      const ctx = b.ctx, n = b.node.channelCount === 1 ? 1 : 2;
      const split = ctx.createChannelSplitter(n);
      b.node.connect(split);
      const ans = [];
      for (let i = 0; i < n; i++) { const a = ctx.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0; split.connect(a, i); ans.push(a); }
      const buf = new Float32Array(1024);
      return () => ans.map((a) => {
        a.getFloatTimeDomainData(buf);
        let pk = 0, sq = 0;
        for (let k = 0; k < buf.length; k++) { const v = buf[k] < 0 ? -buf[k] : buf[k]; if (v > pk) pk = v; sq += v * v; }
        return [pk, Math.sqrt(sq / buf.length)];
      });
    }
    resumeAll() { for (const d of this.devices.values()) if (d.ctx.state !== 'running') d.ctx.resume().catch(() => {}); }

    // ---- interface unplugged / plugged back in ----
    watch() {
      if (this.watching || !navigator.mediaDevices) return;
      this.watching = true;
      navigator.mediaDevices.addEventListener('devicechange', () => this.checkDevices());
      setInterval(() => this.checkDevices(), 3000); // belt and braces: devicechange isn't always fired
    }
    async outputDevices() {
      try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch (e) { return null; }
    }
    async checkDevices() {
      if (this._checking) return;
      this._checking = true;
      try {
        const list = await this.outputDevices();
        if (!list) return;
        const lost = [], back = [];
        for (const d of this.devices.values()) {
          if (!d.key) continue; // the system default always exists
          const dev = list.find((x) => x.deviceId === d.key);
          if (dev && dev.label) d.label = dev.label;
          if (!dev && !d.lost) {
            d.lost = true; lost.push({ key: d.key, label: d.label });
            // keep the clock running so cues stay in time; where the sound goes meanwhile:
            const to = this.fallback === 'default' ? '' : { type: 'none' };
            if (d.ctx.setSinkId) d.ctx.setSinkId(to).catch(() => d.ctx.setSinkId('').catch(() => {}));
          } else if (dev && d.lost) {
            d.lost = false; back.push({ key: d.key, label: d.label });
            if (d.ctx.setSinkId) {
              try { await d.ctx.setSinkId(d.key); } catch (e) { d.lost = true; back.pop(); continue; }
              try { d.ctx.destination.channelCount = Math.min(d.channels, d.ctx.destination.maxChannelCount || d.channels); } catch (e) {}
            }
            d.ctx.resume().catch(() => {});
          }
        }
        if ((lost.length || back.length) && this.onChange) this.onChange({ lost, back });
      } finally { this._checking = false; }
    }
    lostDevices() { return [...this.devices.values()].filter((d) => d.lost).map((d) => ({ key: d.key, label: d.label })); }
    static async channelCount(deviceId) {
      const key = !deviceId || deviceId === 'default' ? '' : deviceId;
      let ctx;
      try { ctx = new AudioContext({ sinkId: key }); } catch (e) { ctx = new AudioContext(); }
      const n = ctx.destination.maxChannelCount || 2;
      ctx.close();
      return n;
    }
  }
  window.AudioRouter = AudioRouter;
})();
