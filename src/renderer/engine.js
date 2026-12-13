'use strict';
/* ShowCue playback engine: audio (Web Audio), video/slides (output window), OSC, timeline groups, fades, stops. */

const mediaURL = (p) => 'showcue://local/media?p=' + encodeURIComponent(p);
const dbToGain = (db) => (db === null || db === undefined || db <= -60 ? 0 : Math.pow(10, db / 20));
const gainToDb = (g) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'];
const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv'];
const AUDIO_EXT = ['wav', 'wave', 'mp3', 'm4a', 'aac', 'aif', 'aiff', 'flac', 'ogg', 'opus'];
const extOf = (p) => (String(p || '').split(/[\\/]/).pop().split('.').pop() || '').toLowerCase();
const kindOfFile = (p) => (IMAGE_EXT.includes(extOf(p)) ? 'image' : VIDEO_EXT.includes(extOf(p)) ? 'video' : AUDIO_EXT.includes(extOf(p)) ? 'audio' : null);
let _uid = 0;
const uid = () => 'i' + (++_uid) + '_' + Date.now().toString(36);

class Clock {
  constructor() { this.t0 = performance.now(); this.pausedAt = null; this.pausedTotal = 0; }
  now() { const n = this.pausedAt !== null ? this.pausedAt : performance.now(); return (n - this.t0 - this.pausedTotal) / 1000; }
  pause() { if (this.pausedAt === null) this.pausedAt = performance.now(); }
  resume() { if (this.pausedAt !== null) { this.pausedTotal += performance.now() - this.pausedAt; this.pausedAt = null; } }
}

class Instance {
  constructor(engine, cue, parent) {
    this.engine = engine; this.cue = cue; this.parent = parent || null;
    this.id = uid(); this.state = 'prewait'; this.clock = new Clock();
    this.preWait = parent ? 0 : Math.max(0, Number(cue.preWait) || 0);
    this.duration = NaN; this.pos = 0; this.paused = false; this.kind = cue.type;
    this.startedAt = 0;
  }
  get label() { return (this.cue.number ? this.cue.number + ' ' : '') + (this.cue.name || ''); }
  get live() { return this.state !== 'done'; }
  begin() {
    this.state = 'running'; this.clock = new Clock(); this.startedAt = performance.now();
    try { this.start(); } catch (e) { this.engine.log(`Error in ${this.label}: ${e.message}`, 'err'); this.finish(); }
    this.engine.actionStarted(this);
  }
  start() { this.finish(); }
  tick() {}
  position() { return this.clock.now(); }
  pause() { this.paused = true; this.clock.pause(); }
  resume() { this.paused = false; this.clock.resume(); }
  stop() { this.finish(); }
  finish() {
    if (this.state === 'done') return;
    this.state = 'done';
    this.engine.instanceDone(this);
  }
}

// a video cue's transition; shows saved before transitions existed used the Replace tick-box
function videoTransition(c) { return ['none', 'dissolve', 'black', 'cut'].includes(c.transition) ? c.transition : c.replace ? 'dissolve' : 'none'; }

// ---------------- Audio ----------------
class AudioInstance extends Instance {
  start() {
    const c = this.cue;
    this.kind = 'audio';
    this.level = Number.isFinite(Number(c.level)) ? Number(c.level) : 0;
    this.trimStart = Math.max(0, Number(c.start) || 0);
    this.trimEnd = Math.max(0, Number(c.end) || 0);
    this.autoFaded = false;
    this.fadeOthers();
    if (c.playlist) {
      const folder = this.engine.host.resolvePath(c.file);
      window.api.listAudioInFolder(folder).then((files) => {
        if (this.state === 'done') return;
        if (!files.length) { this.engine.log(`${this.label}: no audio files in playlist folder`, 'err'); this.finish(); return; }
        this.files = files;
        this.playlist = this.order(files); this.plIndex = 0;
        this.load(this.playlist[0], true); // shuffled: the first song is random too
      });
      return;
    }
    const path = this.engine.host.resolvePath(c.file);
    if (!c.file) { this.engine.log(`${this.label}: no file chosen`, 'err'); this.finish(); return; }
    this.load(path, true);
  }
  // "When this starts, fade out other audio": every other running audio cue (on this output, or on
  // all of them) fades out and stops over the time set. Cues in the same timeline group are left alone.
  fadeOthers() {
    const c = this.cue, mode = c.fadeOthers;
    if (!mode || mode === 'none') return;
    const t = Number.isFinite(Number(c.fadeOthersTime)) ? Math.max(0, Number(c.fadeOthersTime)) : 2;
    const out = c.output || 'main';
    for (const i of this.engine.instances) {
      if (i === this || !i.live || i.kind !== 'audio' || i.state === 'done' || i.stopping) continue;
      if (this.parent && (i.parent === this.parent || i === this.parent)) continue;
      if (mode === 'output' && (i.cue.output || 'main') !== out) continue;
      i.stopping = true;
      i.stop(t);
    }
  }
  // playlist order: name order, or shuffled (a new order each time round, never the same song twice in a row)
  order(files, last) {
    if (!this.cue.shuffle) return [...files];
    const a = [...files];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    if (last && a.length > 1 && a[0] === last) [a[0], a[1]] = [a[1], a[0]];
    return a;
  }
  nextIndex() { // the next track, or -1 at the end of a playlist that doesn't loop
    if (this.plIndex + 1 < this.playlist.length) return this.plIndex + 1;
    if (!this.cue.loop) return -1;
    this.playlist = this.order(this.files || this.playlist, this.playlist[this.plIndex]);
    this.plIndex = -1;
    return 0;
  }
  xfadeTime() { const x = Number(this.cue.trackXfade); return this.cue.playlist && Number.isFinite(x) && x > 0 ? x : 0; }
  // equal-power crossfade between two playlist tracks
  rampTrack(tg, up, sec) {
    const n = 32, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const k = i / (n - 1); curve[i] = up ? Math.sin((k * Math.PI) / 2) : Math.cos((k * Math.PI) / 2); }
    const p = tg.gain, now = this.ctx.currentTime;
    try { p.cancelScheduledValues(now); p.setValueCurveAtTime(curve, now + 0.005, Math.max(0.05, sec)); } catch (e) { p.setValueAtTime(up ? 1 : 0, now); }
  }
  crossfadeNext(sec) {
    const i = this.nextIndex();
    if (i < 0) return false;
    // the outgoing track keeps playing on its own while it fades
    const out = { el: this.el, src: this.src, tg: this.trackGain };
    if (out.el) { out.el.onended = null; out.el.onerror = null; }
    this.outgoing = this.outgoing || new Set();
    this.outgoing.add(out);
    if (out.tg) this.rampTrack(out.tg, false, sec);
    out.timer = setTimeout(() => this.dropOutgoing(out), sec * 1000 + 150);
    this.el = null; this.src = null; this.trackGain = null;
    this.plIndex = i;
    this.load(this.playlist[i], false, { xfadeIn: sec });
    return true;
  }
  dropOutgoing(out) {
    clearTimeout(out.timer);
    try { out.el.pause(); out.el.removeAttribute('src'); out.el.load(); } catch (e) {}
    try { if (out.src) out.src.disconnect(); } catch (e) {}
    try { if (out.tg) out.tg.disconnect(); } catch (e) {}
    if (this.outgoing) this.outgoing.delete(out);
  }
  // skip to the next track of a playlist (crossfading if it's set to)
  next() {
    if (!this.cue.playlist || !this.playlist || this.state === 'done') return;
    const x = this.xfadeTime();
    if (x > 0) { if (!this.crossfadeNext(Math.min(x, 3))) this.stop(Math.min(x, 3)); return; }
    const i = this.nextIndex();
    if (i < 0) { this.finish(); return; }
    this.plIndex = i; this.load(this.playlist[i], false);
  }
  load(path, first, opts = {}) {
    const eng = this.engine;
    this.trackName = String(path).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
    this.xfading = false;
    let el = null;
    const prep = first && !this.cue.playlist ? eng.takePrepared(this.cue.id, path) : null;
    if (prep) el = prep;
    else {
      el = new Audio();
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.src = mediaURL(path);
    }
    if (!this.gain) {
      const bus = eng.router.bus(this.cue.output);
      this.ctx = bus.ctx;
      this.gain = this.ctx.createGain();
      this.gain.connect(bus.node);
      const fadeIn = Number(this.cue.fadeIn) || 0;
      this.gain.gain.value = fadeIn > 0 && first ? 0 : dbToGain(this.level);
    }
    if (this.trackGain && !opts.xfadeIn) { try { this.trackGain.disconnect(); } catch (e) {} this.trackGain = null; }
    if (this.el) this.teardownEl();
    this.el = el;
    try {
      this.src = this.ctx.createMediaElementSource(el);
      if (this.cue.playlist) { // each track has its own gain, for crossfades between tracks
        this.trackGain = this.ctx.createGain();
        this.trackGain.gain.value = opts.xfadeIn ? 0 : 1;
        this.src.connect(this.trackGain); this.trackGain.connect(this.gain);
      } else this.src.connect(this.gain);
    } catch (e) { eng.log(`${this.label}: audio routing error ${e.message}`, 'err'); }
    el.loop = !!this.cue.loop && !this.trimEnd && !this.trimStart && !this.cue.playlist;
    el.onended = () => this.onEnded();
    el.onerror = () => { if (!this.skipBadTrack(path, first, opts, 'can’t play')) { eng.log(`${this.label}: can't play ${path.split(/[\\/]/).pop()}`, 'err'); this.finish(); } };
    const offset = first ? Math.max(0, Number(this.startOffset) || 0) : 0;
    if (offset > 0 && this.gain) this.gain.gain.value = dbToGain(this.level); // no fade-in when starting part-way
    const go = () => {
      if (this.state === 'done') return;
      if ((this.trimStart || offset) && !this.cue.playlist) { try { el.currentTime = this.trimStart + offset; } catch (e) {} }
      if (Number.isFinite(el.duration)) this.duration = this.cue.playlist ? el.duration : (this.trimEnd || el.duration) - this.trimStart;
      if (this.paused) return;
      el.play().then(() => {
        this.played = true;
        if (opts.xfadeIn && this.trackGain) this.rampTrack(this.trackGain, true, opts.xfadeIn);
        if (first && !offset && (Number(this.cue.fadeIn) || 0) > 0) this.fadeTo(this.level, Number(this.cue.fadeIn));
      }).catch((e) => { if (this.el !== el || this.state === 'done') return; if (!this.skipBadTrack(path, first, opts, 'play failed: ' + e.message)) { eng.log(`${this.label}: play failed (${e.message})`, 'err'); this.finish(); } });
    };
    if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true });
  }
  // A playlist track that won't play (a format this computer can't decode, a damaged file) is skipped
  // and left out for the rest of this run, so one bad file never stops the music.
  skipBadTrack(path, first, opts, why) {
    if (!this.cue.playlist || !this.playlist || this.state === 'done') return false;
    const name = String(path).split(/[\\/]/).pop();
    this.badTracks = this.badTracks || new Set();
    this.badTracks.add(path);
    this.engine.log(`${this.label}: skipped ${name} (${why})${/can.t play/.test(why) ? ' – convert it with File › Check & Convert Media' : ''}`, 'err');
    if (this.engine.host.unplayable) { try { this.engine.host.unplayable(path, why); } catch (e) {} }
    const at = this.plIndex;
    this.files = (this.files || this.playlist).filter((f) => !this.badTracks.has(f));
    this.playlist = this.playlist.filter((f) => !this.badTracks.has(f));
    if (!this.files.length || !this.playlist.length) { this.engine.log(`${this.label}: no playable tracks left`, 'err'); this.finish(); return true; }
    this.plIndex = Math.min(at, this.playlist.length) - 1; // so the next track is the one after the bad one
    const i = this.nextIndex();
    if (i < 0) { this.finish(); return true; }
    this.plIndex = i;
    this.load(this.playlist[i], first, opts.xfadeIn ? { xfadeIn: opts.xfadeIn } : {});
    return true;
  }
  onEnded() {
    if (this.state === 'done') return;
    if (this.cue.playlist && this.playlist) {
      const i = this.nextIndex();
      if (i < 0) { this.finish(); return; }
      this.plIndex = i;
      this.load(this.playlist[i], false);
      return;
    }
    if (this.cue.loop) { this.el.currentTime = this.trimStart; this.el.play(); return; }
    this.finish();
  }
  tick() {
    if (!this.el || this.state !== 'running') return;
    const el = this.el;
    const x = this.xfadeTime();
    if (x > 0 && !this.paused && !this.xfading && Number.isFinite(el.duration) && el.duration > 0 && el.currentTime > 0) {
      const sec = Math.min(x, el.duration / 2);
      if (el.duration - el.currentTime <= sec) { this.xfading = true; if (!this.crossfadeNext(Math.max(0.05, el.duration - el.currentTime))) this.xfading = true; }
    }
    if (!this.cue.playlist && this.trimEnd && el.currentTime >= this.trimEnd) {
      if (this.cue.loop) el.currentTime = this.trimStart; else { this.finish(); return; }
    }
    const fo = Number(this.cue.fadeOut) || 0;
    if (fo > 0 && !this.autoFaded && !this.cue.loop && !this.cue.playlist && Number.isFinite(this.duration)) {
      const remaining = this.duration - this.position();
      if (remaining <= fo && remaining > 0) { this.autoFaded = true; this.fadeTo(-60, remaining, false); }
    }
  }
  position() {
    if (!this.el) return 0;
    return this.cue.playlist ? this.el.currentTime : Math.max(0, this.el.currentTime - this.trimStart);
  }
  hasStarted() { return !!this.el && this.el.currentTime > 0; }
  seek(t) {
    if (!this.el || this.cue.playlist) return;
    this.autoFaded = false;
    try { this.el.currentTime = this.trimStart + Math.max(0, t); } catch (e) {}
    if (this.gain && !this.fadeTimer) { const p = this.gain.gain; const now = this.ctx.currentTime; p.cancelScheduledValues(now); p.setValueAtTime(dbToGain(this.level), now); }
  }
  currentDb() { return this.gain ? gainToDb(this.gain.gain.value) : this.level; }
  fadeTo(db, seconds, stopAfter) {
    if (stopAfter) this.fadingOut = true;
    if (!this.gain) { if (stopAfter) this.finish(); return; }
    const ctx = this.ctx;
    const p = this.gain.gain;
    const now = ctx.currentTime;
    const fromG = p.value;
    const toG = dbToGain(db);
    if (this.fadeTimer) { clearTimeout(this.fadeTimer); this.fadeTimer = null; }
    try { if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now); else p.cancelScheduledValues(now); } catch (e) { p.cancelScheduledValues(now); }
    if (!seconds || seconds <= 0) {
      p.setValueAtTime(toG, now);
    } else {
      // Fade along a dB curve so it sounds even, ending at true silence for -inf.
      const n = 64, curve = new Float32Array(n);
      const a = Math.max(-60, gainToDb(fromG)), b = Math.max(-60, db);
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        curve[i] = dbToGain(a + (b - a) * k);
      }
      curve[0] = fromG;
      curve[n - 1] = toG;
      try { p.setValueCurveAtTime(curve, now + 0.005, seconds); }
      catch (e) { p.setValueAtTime(fromG, now); p.linearRampToValueAtTime(toG, now + seconds); }
    }
    if (stopAfter) this.fadeTimer = setTimeout(() => this.finish(), (seconds || 0) * 1000 + 30);
  }
  pause() { super.pause(); if (this.el) this.el.pause(); for (const o of this.outgoing || []) { try { o.el.pause(); } catch (e) {} } }
  resume() { super.resume(); if (this.el && this.state === 'running') this.el.play().catch(() => {}); for (const o of this.outgoing || []) { try { o.el.play().catch(() => {}); } catch (e) {} } }
  stop(fade) { if (fade > 0 && this.state === 'running') { this.stopping = true; this.fadeTo(-60, fade, true); } else this.finish(); }
  teardownEl() {
    try { this.el.onended = null; this.el.onerror = null; this.el.pause(); } catch (e) {}
    try { if (this.src) this.src.disconnect(); } catch (e) {}
    try { this.el.removeAttribute('src'); this.el.load(); } catch (e) {}
    this.src = null;
  }
  finish() {
    if (this.state === 'done') return;
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    for (const o of [...(this.outgoing || [])]) this.dropOutgoing(o);
    if (this.el) this.teardownEl();
    try { if (this.trackGain) this.trackGain.disconnect(); } catch (e) {}
    if (this.gain) { try { this.gain.disconnect(); } catch (e) {} }
    super.finish();
  }
}

// ---------------- Video / image (rendered in the output window) ----------------
class VideoInstance extends Instance {
  start() {
    const c = this.cue;
    if (!c.file) { this.engine.log(`${this.label}: no file chosen`, 'err'); this.finish(); return; }
    const path = this.engine.host.resolvePath(c.file);
    this.kind = kindOfFile(path) === 'image' ? 'image' : 'video';
    this.screens = (Array.isArray(c.screens) && c.screens.length ? c.screens : [1]).map(Number).sort();
    this.audioScreen = this.screens[0];
    this.engine.videos.set(this.id, this);
    // Transition from whatever is already on these screens (picture and its sound):
    //   none     – layer on top of it
    //   dissolve – crossfade: it fades out while this fades in, over this cue's fade-in time
    //   black    – fade through black: it fades out over the fade-in time, then this fades in
    //   cut      – it goes, this appears, instantly
    const tr = videoTransition(c);
    const fadeIn = Math.max(0, Number(c.fadeIn) || 0);
    let delay = 0, myFade = Number(this.startOffset) > 0 ? 0 : fadeIn;
    if (tr !== 'none') {
      const f = tr === 'cut' ? 0 : Math.max(0.05, fadeIn);
      let replaced = 0;
      for (const v of this.engine.videos.values()) {
        if (v === this || !v.live || !v.screens) continue;
        const overlap = v.screens.filter((n) => this.screens.includes(n));
        if (!overlap.length) continue;
        replaced++;
        if (overlap.length === v.screens.length) { v.cancelled = true; v.stop(f); }
        else { // keep it on its other screens
          window.api.outputCmd({ op: 'stop', id: v.id, fade: f, screens: overlap });
          v.screens = v.screens.filter((n) => !overlap.includes(n));
          if (!v.screens.includes(v.audioScreen)) v.audioScreen = v.screens[0];
        }
      }
      if (tr === 'cut') myFade = 0;
      if (tr === 'black' && replaced) delay = f * 1000;
    }
    this.transitionDelay = delay;
    const show = () => this.engine.host.ensureOutput(this.screens).then(() => {
      if (this.state === 'done') return;
      window.api.outputCmd({
        op: 'play', id: this.id, kind: this.kind, src: mediaURL(path), screens: this.screens, audioScreen: this.audioScreen, audio: this.engine.host.audioRoute(c.output),
        volume: dbToGain(Math.min(0, Number(c.level) || 0)), opacity: 1,
        fadeIn: myFade, loop: !!c.loop, start: Number(c.start) || 0, end: Number(c.end) || 0,
        offset: Math.max(0, Number(this.startOffset) || 0),
        fit: c.fit || 'contain', holdLastFrame: !!c.holdLastFrame
      });
    });
    if (delay) this.delayTimer = setTimeout(show, delay); else show();
    if (this.kind === 'image') this.duration = Number(c.imageDuration) > 0 ? Number(c.imageDuration) : NaN;
    else this.pos = Math.max(0, Number(this.startOffset) || 0);
  }
  onEvent(ev) {
    if (ev.screen && this.audioScreen && ev.screen !== this.audioScreen) { // other screens: only report problems
      if (ev.type === 'error') this.engine.log(`${this.label} (screen ${ev.screen}): ${ev.message}`, 'err');
      return;
    }
    if (ev.type === 'started') { this.started = true; this.played = true; this.lastTimeAt = performance.now(); if (this.kind === 'video') this.duration = ev.duration; }
    else if (ev.type === 'time') { this.pos = ev.t; this.lastTimeAt = performance.now(); this.outPaused = !!ev.paused; }
    else if (ev.type === 'error') { this.engine.log(`${this.label}: ${ev.message}`, 'err'); this.finish(true); }
    else if (ev.type === 'ended') this.finish(true);
  }
  tick() {
    if (this.kind === 'image' && Number.isFinite(this.duration) && !this.stopping && this.clock.now() >= this.duration) this.stop(Number(this.cue.fadeOut) || 0);
    // videos: fade out over the last few seconds (sound only when holding the last frame)
    const fo = Number(this.cue.fadeOut) || 0;
    if (this.kind === 'video' && fo > 0 && !this.autoFaded && !this.stopping && !this.cue.loop && this.started && Number.isFinite(this.duration)) {
      const remaining = this.duration - this.position();
      if (remaining <= fo && remaining > 0) { this.autoFaded = true; this.fadeTo(-60, remaining, false, this.cue.holdLastFrame ? undefined : 0); }
    }
  }
  hasStarted() { return !!this.started; }
  position() {
    if (this.kind === 'image') return this.clock.now();
    // interpolate between the output window's time reports for smooth, accurate sync
    if (!this.started || this.paused || this.outPaused || !this.lastTimeAt) return this.pos;
    const t = this.pos + (performance.now() - this.lastTimeAt) / 1000;
    return Number.isFinite(this.duration) ? Math.min(t, this.duration) : t;
  }
  seek(t) {
    if (this.kind !== 'video') return;
    this.pos = Math.max(0, t); this.lastTimeAt = performance.now();
    window.api.outputCmd({ op: 'seek', id: this.id, t: this.pos });
  }
  pause() { super.pause(); window.api.outputCmd({ op: 'pause', id: this.id }); }
  resume() { super.resume(); window.api.outputCmd({ op: 'resume', id: this.id }); }
  fadeTo(db, seconds, stopAfter, opacity) {
    if (stopAfter) this.fadingOut = true;
    const cmd = { op: 'fade', id: this.id, duration: seconds, stopAfter: !!stopAfter };
    if (db !== undefined && db !== null) cmd.volume = dbToGain(Math.min(0, db));
    if (opacity !== undefined && opacity !== null) cmd.opacity = opacity;
    else if (stopAfter) cmd.opacity = 0;
    window.api.outputCmd(cmd);
    if (stopAfter) this.armStopTimeout(seconds);
  }
  stop(fade) {
    if (this.stopping) { if (!(fade > 0)) { window.api.outputCmd({ op: 'stop', id: this.id, fade: 0 }); this.finish(true); } return; }
    this.stopping = true;
    window.api.outputCmd({ op: 'stop', id: this.id, fade: fade || 0 });
    if (!(fade > 0)) this.finish(true); else this.armStopTimeout(fade);
  }
  armStopTimeout(sec) { clearTimeout(this.stopTO); this.stopTO = setTimeout(() => this.finish(true), (sec || 0) * 1000 + 1500); }
  finish(fromOutput) {
    if (this.state === 'done') return;
    clearTimeout(this.stopTO); clearTimeout(this.delayTimer);
    if (!fromOutput) window.api.outputCmd({ op: 'stop', id: this.id, fade: 0 });
    this.engine.videos.delete(this.id);
    super.finish();
  }
}

// ---------------- OSC ----------------
class OscInstance extends Instance {
  start() {
    const c = this.cue;
    const dest = this.engine.host.destination(c.destination);
    const host = dest ? dest.host : c.host;
    const port = dest ? dest.port : c.port;
    const label = this.label;
    if (!c.address) { this.engine.log(`${label}: no OSC address`, 'err'); this.finish(); return; }
    if (!host || !port) { this.engine.log(`${label}: no OSC destination`, 'err'); this.finish(); return; }
    const t0 = performance.now();
    window.api.oscSend({ host, port: Number(port), address: c.address, args: c.args || '' }).then((r) => {
      if (r && r.blocked) this.engine.log(`OSC (backup, not sent) ${c.address} ${c.args || ''}`, 'osc');
      else if (r && r.ok) this.engine.log(`OSC → ${dest ? dest.name : host + ':' + port}  ${c.address} ${c.args || ''}  [${label}]`, 'osc');
      else this.engine.log(`OSC FAILED ${c.address} → ${host}:${port}: ${r && r.error}`, 'err');
    });
    this.finish();
  }
}

// ---------------- Timeline group ----------------
class GroupInstance extends Instance {
  start() {
    this.kind = 'group';
    this.children = (this.cue.children || []).filter((ch) => !ch.disabled);
    this.fired = new Set();
    this.firedAt = new Map();
    this.childInst = [];
    this.master = null;
    this.masterEnd = null;
    this.timeline = new Clock();
    this.tOffset = 0;
    const T = Math.max(0, Number(this.startAt) || 0);
    // fire the master audio/video first so the lighting follows the media clock
    const masterCue = findMasterCue(this.cue, this.engine.host.resolvePath);
    if (masterCue && !masterCue.disabled) this.master = this.fireChild(masterCue, T);
    if (T > 0) { this.tOffset = T; this.skipTo(T, this.chase !== false); }
    this.tick();
  }
  fireChild(ch, offset, opts) {
    this.fired.add(ch.id);
    this.firedAt.set(ch.id, performance.now());
    const inst = this.engine.spawn(ch, this);
    if (offset) inst.startOffset = offset;
    if (opts && opts.snap) inst.snap = true;
    this.childInst.push(inst);
    inst.begin();
    return inst;
  }
  // Mark cues before time T as done (seeking forward) or not done (seeking back).
  // With chase, the last lighting cue before T fires now so the stage matches the song.
  skipTo(T, chase) {
    let last = null;
    const skippedLight = [];
    for (const ch of this.children) {
      if (ch === (this.master && this.master.cue) || ch.atAudioEnd) continue;
      const t = Number(ch.preWait) || 0;
      if (t < T - 0.001) {
        if (ch.type === 'light') skippedLight.push(ch); // lights track: replay all of them, even ones already played
        if (!this.fired.has(ch.id)) {
          this.fired.add(ch.id);
          if (ch.type === 'osc' && (!last || t >= (Number(last.preWait) || 0))) last = ch;
        }
      } else { this.fired.delete(ch.id); this.firedAt.delete(ch.id); }
    }
    if (chase && last) { this.fired.delete(last.id); this.fireChild(last); }
    // Light cues track, so replay every skipped one instantly, in time order, to rebuild the stage state.
    if (chase) skippedLight.sort((a, b) => (Number(a.preWait) || 0) - (Number(b.preWait) || 0)).forEach((ch) => this.fireChild(ch, 0, { snap: true }));
  }
  seek(T, chase = true) {
    if (this.state !== 'running') return;
    T = Math.max(0, T);
    if (this.master && this.master.live) this.master.seek(T);
    else if (!this.master) this.tOffset = T - this.timeline.now();
    else return; // song already ended
    // allow end-of-song cues to fire again if we jumped back before the end
    for (const ch of this.children) if (ch.atAudioEnd) { this.fired.delete(ch.id); this.firedAt.delete(ch.id); }
    this.masterEnd = null;
    this.skipTo(T, chase);
    this.engine.host.changed();
  }
  timelineTime() {
    const m = this.master;
    if (m) {
      if (m.state !== 'done') {
        if (m.hasStarted()) return m.position();
        // Wait for the media to actually start before counting, but if it never starts,
        // fall back to the wall clock after 2 s so the lighting still runs.
        const w = this.timeline.now();
        return w > 2 ? w + this.tOffset : 0;
      }
      // the media failed before it ever played: run on the wall clock from the start point
      if (!m.played) return this.timeline.now() + this.tOffset;
      if (this.masterEnd === null) this.masterEnd = { at: this.timeline.now(), t: Number.isFinite(m.duration) ? m.duration : m.position() };
      return this.masterEnd.t + (this.timeline.now() - this.masterEnd.at);
    }
    return this.timeline.now() + this.tOffset;
  }
  masterEnded() { return this.master && this.master.state === 'done'; }
  tick() {
    if (this.state !== 'running' || this.paused) return;
    const t = this.timelineTime();
    if (!this.master) this.duration = NaN; else this.duration = this.master.duration;
    for (const ch of this.children) {
      if (this.fired.has(ch.id)) continue;
      if (ch.atAudioEnd) {
        const off = Number(ch.endOffset) || 0;
        if (!this.master) { if (t >= (Number(ch.preWait) || 0)) this.fireChild(ch); continue; }
        const d = this.master.duration;
        if (this.masterEnded() || (Number.isFinite(d) && t >= d - off - 0.02)) this.fireChild(ch);
      } else if (t >= (Number(ch.preWait) || 0)) this.fireChild(ch);
    }
    if (this.fired.size >= this.children.length && this.childInst.every((i) => i.state === 'done')) this.finish();
  }
  position() { return this.timelineTime(); }
  pause() { super.pause(); this.timeline.pause(); this.childInst.forEach((i) => i.live && i.pause()); }
  resume() { super.resume(); this.timeline.resume(); this.childInst.forEach((i) => i.live && i.resume()); }
  stop(fade) { if (fade > 0) this.stopping = true; this.fired = new Set(this.children.map((c) => c.id)); this.childInst.forEach((i) => i.live && i.stop(fade)); if (!(fade > 0)) this.finish(); }
  finish() {
    if (this.state === 'done') return;
    if (this.childInst) this.childInst.forEach((i) => i.live && i.stop(0));
    super.finish();
  }
}

// The cue a group's timeline follows: the first audio (or video) inside it that starts at 0.
function findMasterCue(groupCue, resolve) {
  return (groupCue.children || []).find((ch) => !ch.disabled && !ch.atAudioEnd && !(Number(ch.preWait) > 0) && (
    (ch.type === 'audio' && !ch.playlist && ch.file) ||
    (ch.type === 'video' && ch.file && kindOfFile(resolve ? resolve(ch.file) : ch.file) === 'video'))) || null;
}

// ---------------- Lighting ----------------
class LightInstance extends Instance {
  start() {
    const lt = this.engine.host.lighting;
    if (!lt) { this.finish(); return; }
    this.kind = 'light';
    this.duration = lt.fireCue(this.cue.light, { snap: !!this.snap });
    // the look that's live, for the RUNNING box ("Lights: …")
    const top = this.parent ? this.parent.cue : null;
    lt.liveLook = { label: `${top ? (top.number || top.name || '') + ' › ' : ''}${this.cue.number ? this.cue.number + ' ' : ''}${this.cue.name || 'Light cue'}`.trim(), at: Date.now() };
    if (!(this.duration > 0)) this.finish();
  }
  tick() { if (this.state === 'running' && this.clock.now() >= this.duration) this.finish(); }
  stop() { this.finish(); } // stopping a light cue leaves the stage as it is
}

// ---------------- Fade / Stop / Memo ----------------
class FadeInstance extends Instance {
  start() {
    const c = this.cue;
    const targets = this.engine.instancesFor(c.target);
    const dur = Math.max(0, Number(c.duration) || 0);
    this.duration = dur;
    if (!targets.length) this.engine.log(`${this.label}: nothing playing for cue ${c.target || '?'}`, '');
    const level = c.level === '' || c.level === null || c.level === undefined || !Number.isFinite(Number(c.level)) ? -60 : Number(c.level);
    const opacity = c.opacity === '' || c.opacity === undefined || c.opacity === null || !Number.isFinite(Number(c.opacity)) ? undefined : Number(c.opacity);
    for (const t of targets) {
      const fadeAudio = (inst) => {
        if (inst instanceof AudioInstance) inst.fadeTo(level, dur, !!c.stopWhenDone);
        else if (inst instanceof VideoInstance) inst.fadeTo(level, dur, !!c.stopWhenDone, opacity);
        else if (inst instanceof GroupInstance) inst.childInst.filter((i) => i.live).forEach(fadeAudio);
      };
      fadeAudio(t);
    }
    if (!(dur > 0)) this.finish();
  }
  tick() { if (this.state === 'running' && this.clock.now() >= this.duration) this.finish(); }
}
class StopInstance extends Instance {
  start() {
    const c = this.cue;
    const fade = Math.max(0, Number(c.fade) || 0);
    if (c.scope === 'video' || c.scope === 'audio') {
      const T = c.scope === 'video' ? VideoInstance : AudioInstance;
      this.engine.instances.filter((i) => i.live && i instanceof T && i !== this).forEach((i) => { i.cancelled = true; i.stop(fade); });
      if (c.scope === 'video') window.api.outputCmd({ op: 'stopAll', fade });
    } else if (!c.target) this.engine.stopAll(fade, this);
    else {
      const t = this.engine.instancesFor(c.target);
      if (!t.length) this.engine.log(`${this.label}: nothing playing for cue ${c.target}`, '');
      t.forEach((i) => i.stop(fade));
    }
    this.finish();
  }
}

// ---------------- Engine ----------------
class Engine {
  constructor(host) {
    this.host = host; // { getCues, resolvePath, destination, ensureOutput, log, changed }
    this.router = new AudioRouter();
    // an audio device came back: restart whatever was playing into it, so nobody has to pause and resume
    // something audible is playing through this context (for the stall watchdog)
    this.router.isBusy = (ctx) => this.instances.some((i) => i.live && i.state === 'running' && !i.paused && i.ctx === ctx && i.el && !i.el.paused);
    this.router.kick = (ctx) => {
      let n = 0;
      for (const i of this.instances) {
        if (!i.live || i.state !== 'running' || i.paused || i.ctx !== ctx || !i.el) continue;
        try { i.el.pause(); i.el.play().catch(() => {}); for (const o of i.outgoing || []) { o.el.pause(); o.el.play().catch(() => {}); } n++; } catch (e) {}
      }
      if (n) this.log(`Restarted ${n} sound${n === 1 ? '' : 's'} on the reconnected audio device`);
    };
    this.instances = [];
    this.videos = new Map();
    this.prepared = new Map();
    this.paused = false;
    this.lastPanic = 0;
    setInterval(() => this.tick(), 8);
    window.api.onOutputEvent((ev) => { const v = this.videos.get(ev.id); if (v) v.onEvent(ev); });
  }
  log(msg, cls) { this.host.log(msg, cls); }
  // map: { outputId: { deviceId, ch, mono } } – where each named audio output goes on this computer
  setAudioMap(map) {
    this.router.configure(map);
    // move running sounds onto their (new) outputs; a sound can't move to a different interface
    // while it plays, so one whose output moved to another device finishes where it is
    for (const i of this.instances) {
      if (!i.live || !i.gain || !i.ctx) continue;
      try {
        const bus = this.router.bus(i.cue.output || 'main');
        if (bus.ctx !== i.ctx) continue;
        i.gain.disconnect(); i.gain.connect(bus.node); i.bus = bus;
      } catch (e) {}
    }
  }
  spawn(cue, parent) {
    const T = { audio: AudioInstance, video: VideoInstance, osc: OscInstance, group: GroupInstance, fade: FadeInstance, stop: StopInstance, light: LightInstance }[cue.type] || Instance;
    const inst = new T(this, cue, parent);
    this.instances.push(inst);
    return inst;
  }
  // opts.now: start straight away, ignoring the cue's pre-wait ("Fire now")
  fire(cue, opts = {}) {
    if (!cue || cue.disabled) return null;
    this.router.resumeAll();
    let inst = null;
    try {
      inst = this.spawn(cue, null);
      if (opts.now) inst.preWait = 0;
      if (inst.preWait <= 0) inst.begin();
    } catch (e) {
      // one broken cue must never stop the show
      this.log(`Cue ${cue.number || cue.name || ''} failed to start: ${e.message}`, 'err');
      if (inst) { try { inst.finish(); } catch (e2) {} inst.state = 'done'; }
      inst = null;
    }
    this.host.changed();
    return inst;
  }
  actionStarted(inst) {
    if (!inst.parent && !inst.noFollow && inst.cue.continueMode === 'auto-continue') this.fireNext(inst.cue);
    this.host.changed();
  }
  instanceDone(inst) {
    if (!inst.parent && !inst.noFollow && inst.cue.continueMode === 'auto-follow' && !inst.cancelled) this.fireNext(inst.cue);
    this.host.changed();
  }
  fireNext(cue) {
    const cues = this.host.listOf ? this.host.listOf(cue) : this.host.getCues();
    const i = cues.findIndex((c) => c.id === cue.id);
    for (let j = i + 1; j < cues.length; j++) { if (!cues[j].disabled && !cues[j].manualOnly) { this.fire(cues[j]); return; } }
  }
  instancesFor(target) {
    if (!target) return [];
    const t = String(target).trim().toLowerCase();
    return this.instances.filter((i) => i.live && String(i.cue.number || '').trim().toLowerCase() === t);
  }
  tick() {
    let removed = false;
    for (const inst of this.instances) {
      try {
        if (inst.state === 'prewait') { if (!inst.paused && inst.clock.now() >= inst.preWait) inst.begin(); }
        else if (inst.state === 'running' && !inst.paused) inst.tick();
      } catch (e) {
        this.log(`Cue ${inst.cue.number || inst.cue.name || ''} error: ${e.message}`, 'err');
        try { inst.finish(); } catch (e2) {}
        inst.state = 'done';
      }
    }
    if (this.instances.some((i) => i.state === 'done')) { this.instances = this.instances.filter((i) => i.state !== 'done'); removed = true; }
    if (removed) this.host.changed();
  }
  stopAll(fade, except) {
    for (const inst of [...this.instances]) {
      if (inst === except || inst.parent) continue;
      inst.cancelled = true;
      if (inst.state === 'prewait') inst.finish(); else inst.stop(fade);
    }
    if (!(fade > 0)) window.api.outputCmd({ op: 'stopAll', fade: 0 });
    this.paused = false;
    this.host.changed();
  }
  panic(fade) {
    const now = performance.now();
    const hard = now - this.lastPanic < (fade * 1000 + 300);
    this.lastPanic = now;
    // what the UI shows while a panic fade runs (and briefly after a hard stop)
    this.panicInfo = hard || !(fade > 0) ? { hard: true, start: now, end: now + 1500, fade: 0 } : { hard: false, start: now, end: now + fade * 1000, fade };
    this.stopAll(hard ? 0 : fade);
    this.log(hard ? 'PANIC – hard stop' : `PANIC – fading out over ${fade}s`, 'err');
  }
  // { hard, fade, remaining (s), progress 0–1 } while a panic is fading out, else null
  panicStatus() {
    const p = this.panicInfo;
    if (!p) return null;
    const now = performance.now();
    if (now >= p.end) { this.panicInfo = null; return null; }
    if (!p.hard && !this.instances.some((i) => i.live && !i.parent && i.stopping)) { this.panicInfo = null; return null; }
    return { hard: p.hard, fade: p.fade, remaining: (p.end - now) / 1000, progress: p.hard ? 1 : Math.min(1, (now - p.start) / (p.end - p.start)) };
  }
  togglePause() {
    this.paused = !this.paused;
    for (const inst of this.instances) { if (inst.parent) continue; this.paused ? inst.pause() : inst.resume(); }
    this.host.changed();
    return this.paused;
  }
  // Start a cue part-way through (rehearsal / timeline editing).
  playFrom(cue, T, chase = true) {
    if (!cue) return null;
    this.router.resumeAll();
    const inst = this.spawn(cue, null);
    inst.preWait = 0; inst.startAt = T; inst.startOffset = T; inst.chase = chase; inst.noFollow = true;
    inst.begin();
    this.host.changed();
    return inst;
  }
  liveInstance(cueId) { for (let i = this.instances.length - 1; i >= 0; i--) { const x = this.instances[i]; if (x.live && x.cue.id === cueId && !x.parent) return x; } return null; }
  stopCue(cueId, fade) { this.instances.filter((i) => i.cue.id === cueId && i.live).forEach((i) => { i.cancelled = true; i.stop(fade); }); }
  isRunning(cueId) { return this.instances.some((i) => i.live && i.cue.id === cueId); }

  // Preload audio files for the cues around the playhead so GO is instant.
  prepare(cues) {
    const want = new Map();
    const add = (c) => {
      if (!c || c.disabled) return;
      if (c.type === 'audio' && c.file && !c.playlist) want.set(c.id, this.host.resolvePath(c.file));
      if (c.type === 'group') (c.children || []).forEach(add);
    };
    cues.forEach(add);
    for (const [id, p] of this.prepared) {
      if (want.get(id) !== p.path) { try { p.el.removeAttribute('src'); p.el.load(); } catch (e) {} this.prepared.delete(id); }
    }
    for (const [id, path] of want) {
      if (this.prepared.has(id)) continue;
      const el = new Audio();
      el.crossOrigin = 'anonymous'; el.preload = 'auto'; el.src = mediaURL(path);
      el.load();
      this.prepared.set(id, { el, path });
    }
  }
  takePrepared(id, path) {
    const p = this.prepared.get(id);
    if (p && p.path === path) { this.prepared.delete(id); return p.el; }
    return null;
  }
}

// Probe a media file's duration (seconds) for display.
function probeDuration(path) {
  return new Promise((resolve) => {
    const k = kindOfFile(path);
    if (k === 'image' || !k) { resolve(null); return; }
    const el = document.createElement(k === 'video' ? 'video' : 'audio');
    el.preload = 'metadata';
    const done = (v) => { el.removeAttribute('src'); try { el.load(); } catch (e) {} resolve(v); };
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    el.src = mediaURL(path);
  });
}

window.ShowEngine = { Engine, videoTransition, findMasterCue, probeDuration, kindOfFile, dbToGain, gainToDb, mediaURL, AUDIO_EXT, VIDEO_EXT, IMAGE_EXT };
