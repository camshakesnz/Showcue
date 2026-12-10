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
    // Old buses stay wired up, so anything already playing keeps sounding; the engine moves running
    // cues onto the new buses (see Engine.setAudioMap).
    configure(map) {
      this.map = map || {};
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
      ctx.onstatechange = () => {
        const st = ctx.state;
        if (this.onState && !d.closing && (st !== 'running' || d.wasDown)) this.onState({ key, label: d.label, state: st });
        d.wasDown = st !== 'running';
        if ((ctx.state === 'suspended' || ctx.state === 'interrupted') && !d.closing) setTimeout(() => ctx.resume().catch(() => {}), 200);
      };
      try { ctx.onerror = () => this.checkDevices(); } catch (e) {}
      if (key) this.watch();
      this.startWatchdog();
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

    // ---- an audio device that stops running (macOS switching devices, a Dante / network change,
    // a busy or vanished interface) ----
    // A stalled AudioContext freezes every sound on it, and every video whose sound goes through it,
    // and nothing started on it afterwards moves either. If one won't run again within a couple of
    // seconds, it is moved onto a silent virtual output so the show keeps going in time; then the
    // real device is tried again every so often, and the sound comes back when it works.
    startWatchdog() {
      if (this._watchdog) return;
      this._watchdog = setInterval(() => this.watchdog(), 500);
    }
    async watchdog() {
      if (this._dogBusy) return;
      this._dogBusy = true;
      try {
        const now = performance.now();
        for (const d of this.devices.values()) {
          if (d.closing) continue;
          const st = d.ctx.state;
          if (d.probing) {
            if (st === 'running') { d.probing = false; d.rescued = false; d.lost = false; d.stuckSince = 0; d.backoff = 0; this.kickLater(d); this.report({ back: [{ key: d.key, label: d.label }] }); }
            else if (now - d.probeAt > 2500) { d.probing = false; await this.rescue(d, now); }
            continue;
          }
          if (d.rescued) {
            if (st !== 'running') d.ctx.resume().catch(() => {});
            if (now >= d.retryAt && (!d.key || await this.present(d.key))) {
              d.probing = true; d.probeAt = now;
              try { await d.ctx.setSinkId(d.key); } catch (e) { d.probing = false; d.retryAt = now + this.nextBackoff(d); continue; }
              d.ctx.resume().catch(() => {});
            }
            continue;
          }
          if (st === 'running' || st === 'closed') { d.stuckSince = 0; continue; }
          d.ctx.resume().catch(() => {});
          // macOS suspends a context for a moment now and then (another app or window opening the same
          // device, a device change). That's only a stall if something is playing on it and it stays
          // stopped for a while; an idle context is just resumed and left alone.
          const busy = this.isBusy ? !!this.isBusy(d.ctx) : true;
          if (!busy) { d.stuckSince = 0; continue; }
          if (!d.stuckSince) d.stuckSince = now;
          if (now - d.stuckSince > 6000 && d.ctx.setSinkId) await this.rescue(d, now);
        }
      } catch (e) {} finally { this._dogBusy = false; }
    }
    // Media that was playing into a device while it was away can stay stalled once it's back. Nudging
    // it (pause, then play) gets it moving again. this.kick(ctx) is set by whoever owns the media.
    kickLater(d) {
      if (!this.kick) return;
      const ctx = d.ctx;
      setTimeout(() => { try { if (ctx.state !== 'running') ctx.resume().catch(() => {}); this.kick(ctx); } catch (e) {} }, 300);
    }
    nextBackoff(d) { d.backoff = Math.min(60000, (d.backoff || 2500) * 2); return d.backoff; }
    async present(key) { const list = await this.outputDevices(); return !list || list.some((x) => x.deviceId === key); }
    async rescue(d, now) {
      const first = !d.rescued;
      d.rescued = true; d.lost = true; d.stuckSince = 0;
      d.retryAt = now + this.nextBackoff(d);
      try { await d.ctx.setSinkId({ type: 'none' }); } catch (e) {}
      d.ctx.resume().catch(() => {});
      if (first) this.report({ lost: [{ key: d.key, label: d.label, stalled: true }] });
    }
    report(ev) { if (this.onChange) { try { this.onChange({ lost: [], back: [], ...ev }); } catch (e) {} } }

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
          if (!d.key || d.rescued) continue; // the system default always exists; the watchdog handles stalled ones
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
        for (const b of back) { const d = this.devices.get(b.key); if (d) this.kickLater(d); }
        if ((lost.length || back.length) && this.onChange) this.onChange({ lost, back });
      } finally { this._checking = false; }
    }
    lostDevices() { return [...this.devices.values()].filter((d) => d.lost).map((d) => ({ key: d.key, label: d.label })); }
    static async channelCount(deviceId) {
      const key = !deviceId || deviceId === 'default' ? '' : deviceId;
      AudioRouter._chCache = AudioRouter._chCache || new Map();
      if (AudioRouter._chCache.has(key)) return AudioRouter._chCache.get(key);
      let ctx;
      try { ctx = new AudioContext({ sinkId: key }); } catch (e) { ctx = new AudioContext(); }
      const n = ctx.destination.maxChannelCount || 2;
      ctx.close();
      AudioRouter._chCache.set(key, n);
      return n;
    }
  }
  window.AudioRouter = AudioRouter;
})();
