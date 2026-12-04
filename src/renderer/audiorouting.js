'use strict';
/* Audio output routing shared by the main window and the video output windows.
   An "output" is a named destination: an audio device plus a stereo pair (or mono channel) on it.
   One AudioContext per device; outputs are wired into the device's channels with a channel merger. */
(function () {
  class AudioRouter {
    constructor() { this.devices = new Map(); this.buses = new Map(); this.map = {}; }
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
      d = { ctx, merger, channels: n, key };
      this.devices.set(key, d);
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
    resumeAll() { for (const d of this.devices.values()) if (d.ctx.state !== 'running') d.ctx.resume(); }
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
